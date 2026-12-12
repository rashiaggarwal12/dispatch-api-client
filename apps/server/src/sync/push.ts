import type { PushRequest, PushResponse, ServerRow, SyncChange } from "@dispatch/shared";
import { AppError } from "../errors.js";
import type { Repository, StoredRow } from "../db/types.js";
import type { AuthUser } from "../auth/verifier.js";
import { requireRole } from "../services/workspaces.js";

const invalid = (index: number, path: string, message: string): AppError =>
  new AppError("VALIDATION_ERROR", message, `changes.${index}.${path}`);

/** Checks that don't need the database. */
function validate(req: PushRequest): void {
  const seen = new Set<string>();
  req.changes.forEach((c, i) => {
    const k = `${c.entity}:${c.id}`;
    if (seen.has(k)) throw invalid(i, "id", "The same row appears twice in one push.");
    seen.add(k);
    if (c.data.workspaceId !== req.workspaceId) {
      throw invalid(i, "data.workspaceId", "workspaceId must match the push's workspaceId.");
    }
    if (c.entity === "environment") {
      const leaked = c.data.variables.findIndex((v) => v.secret && v.value !== "");
      if (leaked >= 0) {
        throw invalid(
          i,
          `data.variables.${leaked}.value`,
          "Secret variable values are never synced.",
        );
      }
    } else if ((c.data.kind === "collection") !== (c.data.parentId === null)) {
      throw invalid(
        i,
        "data.parentId",
        c.data.kind === "collection"
          ? "A collection can't have a parent."
          : "This item needs a parent.",
      );
    }
  });
}

function label(change: SyncChange): string {
  if (change.entity === "environment") return `environment ${change.data.name}`;
  const method = change.data.kind === "request" ? (change.data.request?.method ?? "GET") : null;
  return method ? `${method} ${change.data.name}` : change.data.name;
}

/** "Riya updated GET /users", or "Riya synced 3 changes". */
export function summarize(
  actor: string,
  applied: { change: SyncChange; created: boolean }[],
): string {
  if (applied.length !== 1) return `${actor} synced ${applied.length} changes`;
  const { change, created } = applied[0] as { change: SyncChange; created: boolean };
  const verb = change.deleted ? "deleted" : created ? "created" : "updated";
  return `${actor} ${verb} ${label(change)}`;
}

/**
 * Apply a push. New rows are inserted with version 1, rows whose version matches `baseVersion`
 * are updated, and mismatches come back as conflicts with the server's row. Everything accepted
 * is committed in one transaction, followed by one activity event.
 */
export async function push(
  repo: Repository,
  user: AuthUser,
  req: PushRequest,
): Promise<PushResponse> {
  const [, profiles] = await Promise.all([
    requireRole(repo, req.workspaceId, user.id, "editor"),
    repo.getProfiles([user.id]),
  ]);
  validate(req);
  const actor = profiles[0]?.displayName ?? user.email.split("@")[0] ?? "Someone";

  return repo.syncTransaction(req.workspaceId, async (tx) => {
    const itemIds = req.changes.filter((c) => c.entity === "item").map((c) => c.id);
    const envIds = req.changes.filter((c) => c.entity === "environment").map((c) => c.id);

    // Parents must be folders or collections of the same workspace, in this push or stored.
    const batchParents = new Map(
      req.changes.flatMap((c) => (c.entity === "item" && !c.deleted ? [[c.id, c.data.kind]] : [])),
    );
    const missing = [
      ...new Set(
        req.changes.flatMap((c) =>
          c.entity === "item" && c.data.parentId && !batchParents.has(c.data.parentId)
            ? [c.data.parentId]
            : [],
        ),
      ),
    ];
    // One round trip: the rows, the stored parents and enough seq numbers for every change.
    const [items, envs, seqs] = await Promise.all([
      tx.getRows("item", [...new Set([...itemIds, ...missing])]),
      tx.getRows("environment", envIds),
      tx.nextSeqs(req.changes.length),
    ]);
    const storedParents = items;

    req.changes.forEach((c, i) => {
      const existing = (c.entity === "item" ? items : envs).get(c.id);
      if (existing && existing.workspaceId !== req.workspaceId) {
        throw invalid(i, "id", "This id belongs to another workspace.");
      }
      // A change that will come back as a conflict isn't applied, so its parent doesn't matter.
      const conflicts = existing !== undefined && existing.version !== c.baseVersion;
      if (c.entity === "item" && c.data.parentId && !c.deleted && !conflicts) {
        const inBatch = batchParents.get(c.data.parentId);
        const stored = storedParents.get(c.data.parentId);
        const parentKind =
          inBatch ??
          (stored &&
          stored.entity === "item" &&
          stored.workspaceId === req.workspaceId &&
          !stored.deleted
            ? stored.data.kind
            : undefined);
        if (!parentKind || parentKind === "request") {
          throw invalid(
            i,
            "data.parentId",
            "The parent must be a collection or folder in this workspace.",
          );
        }
      }
    });

    const response: PushResponse = { applied: [], conflicts: [] };
    const done: { change: SyncChange; created: boolean }[] = [];
    const rows: ServerRow[] = [];
    let maxSeq = 0;
    for (const change of req.changes) {
      const existing: StoredRow | undefined = (change.entity === "item" ? items : envs).get(
        change.id,
      );
      // No row: insert. (A positive baseVersion with no row means the server lost it; the
      // client's copy is the best one left, so it is inserted too.)
      if (existing && existing.version !== change.baseVersion) {
        const { workspaceId: _ws, ...server } = existing;
        response.conflicts.push({
          id: change.id,
          entity: change.entity,
          server: server as ServerRow,
        });
        continue;
      }
      const seq = seqs.shift() as number;
      const version = (existing?.version ?? 0) + 1;
      const row = {
        entity: change.entity,
        id: change.id,
        version,
        seq,
        deleted: change.deleted,
        updatedAt: new Date().toISOString(),
        updatedBy: user.id,
        data: change.data,
      } as ServerRow;
      rows.push(row);
      response.applied.push({ id: change.id, entity: change.entity, version, seq });
      done.push({ change, created: !existing });
      maxSeq = Math.max(maxSeq, seq);
    }
    if (done.length > 0) {
      // The writes and the activity event share a round trip.
      await Promise.all([
        tx.writeRows(rows, user.id),
        tx.addEvent({
          workspaceId: req.workspaceId,
          seq: maxSeq,
          actorId: user.id,
          summary: summarize(actor, done),
        }),
      ]);
    }
    return response;
  });
}
