import { z } from "zod";
import {
  EnvironmentSchema,
  HttpMethodSchema,
  ItemSchema,
  RequestDefSchema,
  SendRequestInputSchema,
  type Environment,
  type ExecutionResult,
  type ImportReport,
  type Item,
  type RequestDef,
} from "@dispatch/shared";

/** One open tab. `itemId` is null for a scratch request that hasn't been saved. */
export const TabSchema = z.object({
  id: z.string().uuid(),
  itemId: z.string().uuid().nullable(),
  name: z.string().min(1).max(200),
  draft: RequestDefSchema,
  dirty: z.boolean(),
});
export type Tab = z.infer<typeof TabSchema>;

/** Open tabs, restored when the app starts. */
export const SessionSchema = z.object({
  tabs: z.array(TabSchema).max(100),
  activeTabId: z.string().uuid().nullable(),
});
export type Session = z.infer<typeof SessionSchema>;

export type HistorySummary = {
  id: string;
  executedAt: string;
  method: string;
  url: string;
  status: number | null;
  durationMs: number | null;
};

/** A history entry: the request as sent (secrets masked) and the result, body capped at 1 MB. */
export type HistoryEntry = HistorySummary & {
  request: z.infer<typeof RequestDefSchema>;
  result: ExecutionResult & { bodyCutForHistory?: boolean };
};

export const HistoryListInputSchema = z
  .object({
    query: z.string().max(500).optional(),
    method: HttpMethodSchema.optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  })
  .optional();
export type HistoryListInput = z.infer<typeof HistoryListInputSchema>;

export const IdInputSchema = z.object({ id: z.string().uuid() });

export const SaveItemInputSchema = ItemSchema;

export const CreateCollectionInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
});

export const SaveBodyInputSchema = z.object({
  suggestedName: z.string().max(200),
  bodyBase64: z.string().max(70 * 1024 * 1024),
});

export type PickedFile = { path: string; name: string; sizeBytes: number };

export const CreateItemInputSchema = z.object({
  parentId: z.string().uuid(),
  kind: z.enum(["folder", "request"]),
  name: z.string().trim().min(1).max(200),
  request: RequestDefSchema.optional(),
});
export type CreateItemInput = z.infer<typeof CreateItemInputSchema>;

/** Move `id` under `parentId` (null = top level, collections only), before `beforeId` or last. */
export const MoveItemInputSchema = z.object({
  id: z.string().uuid(),
  parentId: z.string().uuid().nullable(),
  beforeId: z.string().uuid().nullable(),
});
export type MoveItemInput = z.infer<typeof MoveItemInputSchema>;

export const SaveEnvironmentInputSchema = EnvironmentSchema;

export const CreateEnvironmentInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
});

export const SetActiveEnvironmentInputSchema = z.object({ id: z.string().uuid().nullable() });

export type EnvironmentsState = {
  environments: Environment[];
  globalsId: string;
  activeId: string | null;
  /** False when the OS can't encrypt: secrets then last only until the app closes. */
  secretsPersistent: boolean;
};

export const ImportTextInputSchema = z.object({
  text: z
    .string()
    .min(1)
    .max(50 * 1024 * 1024),
});

export type ImportOutcome =
  | { kind: "collection"; collection: Item; report: ImportReport }
  | { kind: "request"; request: RequestDef; warnings: string[] };

export const ExportInputSchema = z.object({
  collectionId: z.string().uuid(),
  format: z.enum(["dispatch", "postman"]),
});
export type ExportInput = z.infer<typeof ExportInputSchema>;

/** A collection run report the renderer built, to save as CSV or JSON. */
export const ExportRunReportInputSchema = z.object({
  suggestedName: z.string().min(1).max(200),
  format: z.enum(["csv", "json"]),
  text: z.string().max(50 * 1024 * 1024),
});
export type ExportRunReportInput = z.infer<typeof ExportRunReportInputSchema>;

export const FetchSchemaInputSchema = SendRequestInputSchema;

export const CachedSchemaInputSchema = z.object({ url: z.string().max(10_000) });

export type GraphqlSchemaResult =
  { ok: true; fetchedAt: string; introspection: unknown } | { ok: false; message: string };

const Email = z.string().trim().toLowerCase().email().max(320);
const Uuid = z.string().uuid();
const WorkspaceName = z.string().trim().min(1, "name must be 1–100 characters").max(100);

export const SignInInputSchema = z.object({ email: Email, password: z.string().min(1).max(200) });
export const SignUpInputSchema = z.object({
  email: Email,
  password: z.string().min(8, "Use at least 8 characters.").max(200),
});
export const SendCodeInputSchema = z.object({ email: Email });
export const VerifyCodeInputSchema = z.object({
  email: Email,
  code: z
    .string()
    .trim()
    .regex(/^\d{6,10}$/, "Enter the code from the email."),
});
export const SetActiveWorkspaceInputSchema = z.object({ id: Uuid.nullable() });
export const CreateWorkspaceInputSchema = z.object({ name: WorkspaceName });
export const RenameWorkspaceInputSchema = z.object({ id: Uuid, name: WorkspaceName });
export const InviteInputSchema = z.object({
  workspaceId: Uuid,
  email: Email,
  role: z.enum(["editor", "viewer"]),
});
export const AcceptInviteInputSchema = z.object({ link: z.string().trim().min(1).max(2000) });
export const SetRoleInputSchema = z.object({
  workspaceId: Uuid,
  userId: Uuid,
  role: z.enum(["owner", "editor", "viewer"]),
});
export const MemberInputSchema = z.object({ workspaceId: Uuid, userId: Uuid });
export const MoveCollectionInputSchema = z.object({ collectionId: Uuid, workspaceId: Uuid });
