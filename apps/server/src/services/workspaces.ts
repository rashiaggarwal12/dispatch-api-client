import { randomBytes } from "node:crypto";
import { AppError, forbidden, notFound } from "../errors.js";
import {
  ROLE_RANK,
  type Invite,
  type Member,
  type Repository,
  type Role,
  type Workspace,
} from "../db/types.js";
import type { AuthUser } from "../auth/verifier.js";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The caller's membership, if their role is at least `min`. Non-members get NOT_FOUND, so the
 * API never reveals whether a workspace exists.
 */
export async function requireRole(
  repo: Repository,
  workspaceId: string,
  userId: string,
  min: Role,
): Promise<Member> {
  const member = await repo.getMember(workspaceId, userId);
  if (!member) throw notFound("Workspace");
  if (ROLE_RANK[member.role] < ROLE_RANK[min]) {
    throw forbidden(`This needs the ${min} role; you are a ${member.role}.`);
  }
  return member;
}

export async function renameWorkspace(
  repo: Repository,
  user: AuthUser,
  id: string,
  name: string,
): Promise<Workspace> {
  await requireRole(repo, id, user.id, "owner");
  const w = await repo.renameWorkspace(id, name);
  if (!w) throw notFound("Workspace");
  return w;
}

export async function deleteWorkspace(repo: Repository, user: AuthUser, id: string): Promise<void> {
  await requireRole(repo, id, user.id, "owner");
  if (!(await repo.deleteWorkspace(id))) throw notFound("Workspace");
}

export async function changeMemberRole(
  repo: Repository,
  user: AuthUser,
  workspaceId: string,
  targetId: string,
  role: Role,
): Promise<Member> {
  await requireRole(repo, workspaceId, user.id, "owner");
  if (targetId === user.id && role !== "owner") {
    throw forbidden("Owners can't demote themselves.");
  }
  const member = await repo.setMemberRole(workspaceId, targetId, role);
  if (!member) throw notFound("Member");
  return member;
}

/** Remove a member (owner) or leave (the member themselves). */
export async function removeMember(
  repo: Repository,
  user: AuthUser,
  workspaceId: string,
  targetId: string,
): Promise<void> {
  const self = targetId === user.id;
  const me = await requireRole(repo, workspaceId, user.id, self ? "viewer" : "owner");
  if (self && me.role === "owner") {
    const owners = (await repo.listMembers(workspaceId)).filter((m) => m.role === "owner");
    if (owners.length <= 1) {
      throw new AppError(
        "CONFLICT",
        "You are the only owner. Make someone else an owner or delete the workspace.",
      );
    }
  }
  if (!(await repo.removeMember(workspaceId, targetId))) throw notFound("Member");
}

export async function createInvite(
  repo: Repository,
  user: AuthUser,
  workspaceId: string,
  input: { email: string; role: Invite["role"] },
  inviteBaseUrl: string,
  now = new Date(),
): Promise<{ token: string; inviteUrl: string; expiresAt: string }> {
  await requireRole(repo, workspaceId, user.id, "owner");
  const invite: Invite = {
    token: randomBytes(32).toString("base64url"),
    workspaceId,
    email: input.email.trim().toLowerCase(),
    role: input.role,
    createdBy: user.id,
    expiresAt: new Date(now.getTime() + INVITE_TTL_MS).toISOString(),
    acceptedAt: null,
  };
  await repo.createInvite(invite);
  return {
    token: invite.token,
    inviteUrl: `${inviteBaseUrl.replace(/\/+$/, "")}/${invite.token}`,
    expiresAt: invite.expiresAt,
  };
}

/** Join a workspace through an invite. The signed-in email must match the invite's. */
export async function acceptInvite(
  repo: Repository,
  user: AuthUser,
  token: string,
  now = new Date(),
): Promise<Member> {
  const invite = await repo.getInvite(token);
  if (!invite) throw notFound("Invite");
  if (invite.acceptedAt) throw new AppError("CONFLICT", "This invite has already been used.");
  if (new Date(invite.expiresAt).getTime() <= now.getTime()) {
    throw new AppError("CONFLICT", "This invite has expired. Ask for a new one.");
  }
  if (invite.email !== user.email.trim().toLowerCase()) {
    throw forbidden("This invite is for a different email address.");
  }
  return repo.acceptInvite(token, user.id, now.toISOString());
}
