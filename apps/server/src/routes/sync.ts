import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { PullQuerySchema, PushRequestSchema } from "@dispatch/shared";
import { PUSH_BODY_LIMIT, requireUser } from "../request.js";
import type { Repository } from "../db/types.js";
import { pull } from "../sync/pull.js";
import { push } from "../sync/push.js";
import { errorResponses } from "./schemas.js";

// Rows are described loosely in the OpenAPI document; their full shape is the shared zod schema.
const RowSchema = z.object({
  entity: z.enum(["item", "environment"]),
  id: z.string().uuid(),
  version: z.number().int(),
  seq: z.number().int(),
  deleted: z.boolean(),
  updatedAt: z.string(),
  updatedBy: z.string().nullable(),
  data: z.record(z.string(), z.unknown()),
});

export const syncRoutes: FastifyPluginAsyncZod<{ repo: Repository }> = async (app, { repo }) => {
  app.post(
    "/sync/push",
    {
      bodyLimit: PUSH_BODY_LIMIT,
      schema: {
        tags: ["sync"],
        summary: "Send local changes (editor or owner)",
        body: PushRequestSchema,
        response: {
          200: z.object({
            applied: z.array(
              z.object({
                id: z.string(),
                entity: z.enum(["item", "environment"]),
                version: z.number().int(),
                seq: z.number().int(),
              }),
            ),
            conflicts: z.array(
              z.object({
                id: z.string(),
                entity: z.enum(["item", "environment"]),
                server: RowSchema,
              }),
            ),
          }),
          ...errorResponses,
        },
      },
    },
    async (req) => push(repo, requireUser(req), req.body),
  );

  app.get(
    "/sync/pull",
    {
      schema: {
        tags: ["sync"],
        summary: "Rows changed since a sequence number (any member)",
        querystring: PullQuerySchema,
        response: {
          200: z.object({
            changes: z.array(RowSchema),
            nextSince: z.number().int(),
            hasMore: z.boolean(),
          }),
          ...errorResponses,
        },
      },
    },
    async (req) => pull(repo, requireUser(req), req.query),
  );
};
