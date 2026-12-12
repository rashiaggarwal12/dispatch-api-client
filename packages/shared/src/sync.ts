import { z } from "zod";
import {
  AuthSchema,
  EnvVariableSchema,
  ItemKindSchema,
  KeyValueSchema,
  RequestDefSchema,
  type EnvVariable,
} from "./schemas.js";

/** Most changes one push may carry. */
export const MAX_PUSH_CHANGES = 500;
/** Default and largest page size of a pull. */
export const DEFAULT_PULL_LIMIT = 1000;

/** The synced part of an item: everything except version, seq and the tombstone flag. */
export const SyncItemDataSchema = z.object({
  workspaceId: z.string().uuid(),
  parentId: z.string().uuid().nullable(),
  kind: ItemKindSchema,
  name: z.string().min(1).max(200),
  sortOrder: z.number().finite(),
  request: RequestDefSchema.optional(),
  auth: AuthSchema.optional(),
  variables: z.array(KeyValueSchema).optional(),
  description: z.string().max(10_000).optional(),
});
export type SyncItemData = z.infer<typeof SyncItemDataSchema>;

/** The synced part of an environment. Secret variables always travel with an empty value. */
export const SyncEnvironmentDataSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().min(1).max(200),
  variables: z.array(EnvVariableSchema).max(1000),
});
export type SyncEnvironmentData = z.infer<typeof SyncEnvironmentDataSchema>;

const ChangeBase = {
  id: z.string().uuid(),
  /** The server version the client last saw; 0 for a row the server has never seen. */
  baseVersion: z.number().int().min(0),
  deleted: z.boolean(),
};

export const SyncChangeSchema = z.discriminatedUnion("entity", [
  z.object({ entity: z.literal("item"), ...ChangeBase, data: SyncItemDataSchema }),
  z.object({ entity: z.literal("environment"), ...ChangeBase, data: SyncEnvironmentDataSchema }),
]);
export type SyncChange = z.infer<typeof SyncChangeSchema>;
export type SyncEntity = SyncChange["entity"];

export const PushRequestSchema = z.object({
  workspaceId: z.string().uuid(),
  changes: z.array(SyncChangeSchema).min(1).max(MAX_PUSH_CHANGES),
});
export type PushRequest = z.infer<typeof PushRequestSchema>;

/** A row as the server stores it. */
export type ServerRow =
  | (ServerRowBase & { entity: "item"; data: SyncItemData })
  | (ServerRowBase & { entity: "environment"; data: SyncEnvironmentData });

type ServerRowBase = {
  id: string;
  version: number;
  seq: number;
  deleted: boolean;
  updatedAt: string;
  updatedBy: string | null;
};

export type PushResponse = {
  applied: { id: string; entity: SyncEntity; version: number; seq: number }[];
  conflicts: { id: string; entity: SyncEntity; server: ServerRow }[];
};

export const PullQuerySchema = z.object({
  workspaceId: z.string().uuid(),
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(DEFAULT_PULL_LIMIT).default(DEFAULT_PULL_LIMIT),
});
export type PullQuery = z.infer<typeof PullQuerySchema>;

export type PullResponse = {
  /** Items and environments with `seq > since`, oldest first, tombstones included. */
  changes: ServerRow[];
  /** Pass as `since` next time. */
  nextSince: number;
  hasMore: boolean;
};

/** Variables as they may leave the device: every secret value replaced by "". */
export function stripSecretValues(variables: EnvVariable[]): EnvVariable[] {
  return variables.map((v) => (v.secret && v.value !== "" ? { ...v, value: "" } : v));
}

/** Put local secret values back into variables that came from the server, by variable id. */
export function mergeSecretValues(remote: EnvVariable[], local: EnvVariable[]): EnvVariable[] {
  const secrets = new Map(local.filter((v) => v.secret).map((v) => [v.id, v.value]));
  return remote.map((v) =>
    v.secret && secrets.has(v.id) ? { ...v, value: secrets.get(v.id) ?? "" } : v,
  );
}
