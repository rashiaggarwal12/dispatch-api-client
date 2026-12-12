import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { requireUser } from "../request.js";
import type { Repository } from "../db/types.js";
import {
  acceptInvite,
  changeMemberRole,
  createInvite,
  deleteWorkspace,
  removeMember,
  renameWorkspace,
} from "../services/workspaces.js";
import {
  errorResponses,
  IdParams,
  MemberSchema,
  RoleSchema,
  WorkspaceNameSchema,
  WorkspaceSchema,
  WorkspaceWithRoleSchema,
} from "./schemas.js";

type Opts = { repo: Repository; inviteBaseUrl: string; inviteRateLimitPerMinute: number };

const MemberParams = z.object({ id: z.string().uuid(), userId: z.string().uuid() });

export const workspaceRoutes: FastifyPluginAsyncZod<Opts> = async (app, opts) => {
  const { repo } = opts;
  const inviteLimit = { rateLimit: { max: opts.inviteRateLimitPerMinute, timeWindow: "1 minute" } };

  app.post(
    "/workspaces",
    {
      schema: {
        tags: ["workspaces"],
        summary: "Create a workspace (you become its owner)",
        body: z.object({ name: WorkspaceNameSchema }),
        response: { 201: WorkspaceWithRoleSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const user = requireUser(req);
      const w = await repo.createWorkspace(req.body.name, user.id);
      return reply.status(201).send({ ...w, role: "owner" as const });
    },
  );

  app.get(
    "/workspaces",
    {
      schema: {
        tags: ["workspaces"],
        summary: "Your workspaces, with your role in each",
        response: { 200: z.array(WorkspaceWithRoleSchema), ...errorResponses },
      },
    },
    async (req) => {
      const user = requireUser(req);
      return (await repo.listMemberships(user.id)).map((m) => ({ ...m.workspace, role: m.role }));
    },
  );

  app.patch(
    "/workspaces/:id",
    {
      schema: {
        tags: ["workspaces"],
        summary: "Rename a workspace (owner)",
        params: IdParams,
        body: z.object({ name: WorkspaceNameSchema }),
        response: { 200: WorkspaceSchema, ...errorResponses },
      },
    },
    async (req) => renameWorkspace(repo, requireUser(req), req.params.id, req.body.name),
  );

  app.delete(
    "/workspaces/:id",
    {
      schema: {
        tags: ["workspaces"],
        summary: "Delete a workspace and everything in it (owner)",
        params: IdParams,
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (req, reply) => {
      await deleteWorkspace(repo, requireUser(req), req.params.id);
      return reply.status(204).send(null);
    },
  );

  app.post(
    "/workspaces/:id/invites",
    {
      config: inviteLimit,
      schema: {
        tags: ["invites"],
        summary: "Create an invite link valid for 7 days (owner)",
        params: IdParams,
        body: z.object({
          email: z.string().trim().email("email must be a valid email address").max(320),
          role: z.enum(["editor", "viewer"]),
        }),
        response: {
          201: z.object({ token: z.string(), inviteUrl: z.string(), expiresAt: z.string() }),
          ...errorResponses,
        },
      },
    },
    async (req, reply) => {
      const invite = await createInvite(
        repo,
        requireUser(req),
        req.params.id,
        req.body,
        opts.inviteBaseUrl,
      );
      return reply.status(201).send(invite);
    },
  );

  app.post(
    "/invites/:token/accept",
    {
      config: inviteLimit,
      schema: {
        tags: ["invites"],
        summary: "Join a workspace through an invite (your email must match)",
        params: z.object({ token: z.string().min(16).max(200) }),
        response: { 200: MemberSchema, ...errorResponses },
      },
    },
    async (req) => acceptInvite(repo, requireUser(req), req.params.token),
  );

  app.patch(
    "/workspaces/:id/members/:userId",
    {
      schema: {
        tags: ["members"],
        summary: "Change a member's role (owner)",
        params: MemberParams,
        body: z.object({ role: RoleSchema }),
        response: { 200: MemberSchema, ...errorResponses },
      },
    },
    async (req) =>
      changeMemberRole(repo, requireUser(req), req.params.id, req.params.userId, req.body.role),
  );

  app.delete(
    "/workspaces/:id/members/:userId",
    {
      schema: {
        tags: ["members"],
        summary: "Remove a member (owner), or leave (yourself)",
        params: MemberParams,
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (req, reply) => {
      await removeMember(repo, requireUser(req), req.params.id, req.params.userId);
      return reply.status(204).send(null);
    },
  );
};
