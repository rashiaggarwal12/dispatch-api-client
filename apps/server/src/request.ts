import type { FastifyRequest } from "fastify";
import type { AuthUser } from "./auth/verifier.js";
import { AppError } from "./errors.js";

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser | null;
    authError: AppError | null;
  }
}

export const BODY_LIMIT = 2 * 1024 * 1024;
export const PUSH_BODY_LIMIT = 5 * 1024 * 1024;

/** The signed-in user, or UNAUTHENTICATED. */
export function requireUser(req: FastifyRequest): AuthUser {
  if (req.user) return req.user;
  throw req.authError ?? new AppError("UNAUTHENTICATED", "Sign in to use this endpoint.");
}
