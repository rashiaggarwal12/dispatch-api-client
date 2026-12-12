import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { requireUser } from "../request.js";
import type { Repository } from "../db/types.js";
import { AppError, notFound } from "../errors.js";
import { errorResponses, ProfileSchema, WorkspaceWithRoleSchema } from "./schemas.js";

const MeSchema = ProfileSchema.extend({ workspaces: z.array(WorkspaceWithRoleSchema) });

export const meRoutes: FastifyPluginAsyncZod<{ repo: Repository }> = async (app, { repo }) => {
  const loadMe = async (userId: string) => {
    const [profile] = await repo.getProfiles([userId]);
    if (!profile) throw notFound("Profile");
    const memberships = await repo.listMemberships(userId);
    return {
      ...profile,
      workspaces: memberships.map((m) => ({ ...m.workspace, role: m.role })),
    };
  };

  app.get(
    "/me",
    {
      schema: {
        tags: ["me"],
        summary: "Your profile and workspace memberships",
        response: { 200: MeSchema, ...errorResponses },
      },
    },
    async (req) => loadMe(requireUser(req).id),
  );

  app.patch(
    "/me",
    {
      schema: {
        tags: ["me"],
        summary: "Change your display name",
        body: z.object({
          displayName: z
            .string()
            .trim()
            .min(1, "displayName must be 1–100 characters")
            .max(100, "displayName must be 1–100 characters"),
        }),
        response: { 200: MeSchema, ...errorResponses },
      },
    },
    async (req) => {
      const user = requireUser(req);
      const updated = await repo.updateDisplayName(user.id, req.body.displayName);
      if (!updated) throw new AppError("NOT_FOUND", "Profile not found.");
      return loadMe(user.id);
    },
  );
};
