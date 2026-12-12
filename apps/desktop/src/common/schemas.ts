import { z } from "zod";
import {
  HttpMethodSchema,
  ItemSchema,
  RequestDefSchema,
  type ExecutionResult,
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
