import { z } from "zod";
import { ROLES } from "../db/types.js";

/** Shared zod schemas for route inputs and outputs (also used for the OpenAPI document). */

export const RoleSchema = z.enum(ROLES);

export const ErrorSchema = z.object({
  error: z.object({
    code: z.enum([
      "VALIDATION_ERROR",
      "UNAUTHENTICATED",
      "FORBIDDEN",
      "NOT_FOUND",
      "CONFLICT",
      "RATE_LIMITED",
      "INTERNAL",
    ]),
    message: z.string(),
    field: z.string().optional(),
  }),
});

export const errorResponses = {
  400: ErrorSchema,
  401: ErrorSchema,
  403: ErrorSchema,
  404: ErrorSchema,
  409: ErrorSchema,
  429: ErrorSchema,
};

export const WorkspaceNameSchema = z
  .string()
  .trim()
  .min(1, "name must be 1–100 characters")
  .max(100, "name must be 1–100 characters");

export const WorkspaceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  ownerId: z.string().uuid(),
  createdAt: z.string(),
});

export const WorkspaceWithRoleSchema = WorkspaceSchema.extend({ role: RoleSchema });

export const ProfileSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  email: z.string(),
  createdAt: z.string(),
});

export const MemberSchema = z.object({
  workspaceId: z.string().uuid(),
  userId: z.string().uuid(),
  role: RoleSchema,
  joinedAt: z.string(),
});

export const IdParams = z.object({ id: z.string().uuid() });
