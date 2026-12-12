import type { FastifyInstance, FastifyRequest } from "fastify";
import mercurius, { type IResolvers, type MercuriusContext } from "mercurius";
import DataLoader from "dataloader";
import {
  GraphQLError,
  type ASTVisitor,
  type GraphQLFormattedError,
  type ValidationContext,
} from "graphql";
import { z } from "zod";
import type { AuthUser } from "../auth/verifier.js";
import type {
  CollectionCounts,
  CollectionSummary,
  Member,
  Profile,
  Repository,
  Role,
  SyncEvent,
  Workspace,
} from "../db/types.js";
import { AppError } from "../errors.js";
import "../request.js";
import { changeMemberRole, renameWorkspace } from "../services/workspaces.js";

export const typeDefs = /* GraphQL */ `
  type Query {
    me: User!
    workspace(id: ID!): Workspace
  }
  type User {
    id: ID!
    displayName: String!
    email: String!
  }
  type Workspace {
    id: ID!
    name: String!
    myRole: Role!
    createdAt: String!
    members: [Member!]!
    collections: [Collection!]!
    activity(limit: Int = 20, before: ID): [ActivityEvent!]!
    stats: WorkspaceStats!
  }
  type Member {
    user: User!
    role: Role!
    joinedAt: String!
  }
  type Collection {
    id: ID!
    name: String!
    requestCount: Int!
    folderCount: Int!
    updatedAt: String!
    updatedBy: User
  }
  type ActivityEvent {
    id: ID!
    actor: User
    summary: String!
    createdAt: String!
  }
  type WorkspaceStats {
    collections: Int!
    requests: Int!
    environments: Int!
    members: Int!
  }
  enum Role {
    OWNER
    EDITOR
    VIEWER
  }
  type Mutation {
    renameWorkspace(id: ID!, name: String!): Workspace!
    updateMemberRole(workspaceId: ID!, userId: ID!, role: Role!): Member!
  }
`;

/** Per-request batching, so a workspace overview costs a fixed number of queries. */
export function createLoaders(repo: Repository) {
  return {
    user: new DataLoader<string, Profile | null>(async (ids) => {
      const profiles = await repo.getProfiles(ids);
      const byId = new Map(profiles.map((p) => [p.id, p]));
      return ids.map((id) => byId.get(id) ?? null);
    }),
    counts: new DataLoader<string, CollectionCounts>(async (ids) => {
      const counts = await repo.collectionCounts(ids);
      return ids.map((id) => counts.get(id) ?? { requests: 0, folders: 0 });
    }),
  };
}

type Loaders = ReturnType<typeof createLoaders>;

declare module "mercurius" {
  interface MercuriusContext {
    user: AuthUser | null;
    authError: AppError | null;
    repo: Repository;
    loaders: Loaders;
  }
}

/** A workspace as resolved, with the caller's role attached. */
type WorkspaceNode = Workspace & { myRole: Role };

const toEnum = (role: Role): string => role.toUpperCase();
const fromEnum = (role: string): Role => role.toLowerCase() as Role;

const Uuid = z.string().uuid();

function userOf(ctx: MercuriusContext): AuthUser {
  if (ctx.user) return ctx.user;
  throw ctx.authError ?? new AppError("UNAUTHENTICATED", "Sign in to use the GraphQL API.");
}

function graphqlUser(p: Profile | null) {
  return p ? { id: p.id, displayName: p.displayName, email: p.email } : null;
}

const resolvers: IResolvers = {
  Query: {
    me: async (_root, _args, ctx) => {
      const user = userOf(ctx);
      const profile = await ctx.loaders.user.load(user.id);
      if (!profile) throw new AppError("NOT_FOUND", "Profile not found.");
      return graphqlUser(profile);
    },
    workspace: async (_root, args: { id: string }, ctx): Promise<WorkspaceNode | null> => {
      const user = userOf(ctx);
      if (!Uuid.safeParse(args.id).success) return null;
      const member = await ctx.repo.getMember(args.id, user.id);
      if (!member) return null;
      const workspace = await ctx.repo.getWorkspace(args.id);
      return workspace ? { ...workspace, myRole: member.role } : null;
    },
  },
  Mutation: {
    renameWorkspace: async (
      _root,
      args: { id: string; name: string },
      ctx,
    ): Promise<WorkspaceNode> => {
      const user = userOf(ctx);
      const name = args.name.trim();
      if (name.length < 1 || name.length > 100) {
        throw new AppError("VALIDATION_ERROR", "name must be 1–100 characters", "name");
      }
      if (!Uuid.safeParse(args.id).success) throw new AppError("NOT_FOUND", "Workspace not found.");
      const w = await renameWorkspace(ctx.repo, user, args.id, name);
      return { ...w, myRole: "owner" };
    },
    updateMemberRole: async (
      _root,
      args: { workspaceId: string; userId: string; role: string },
      ctx,
    ): Promise<Member> => {
      const user = userOf(ctx);
      if (!Uuid.safeParse(args.workspaceId).success || !Uuid.safeParse(args.userId).success) {
        throw new AppError("NOT_FOUND", "Member not found.");
      }
      return changeMemberRole(ctx.repo, user, args.workspaceId, args.userId, fromEnum(args.role));
    },
  },
  Workspace: {
    myRole: (w: WorkspaceNode) => toEnum(w.myRole),
    members: (w: WorkspaceNode, _args, ctx) => ctx.repo.listMembers(w.id),
    collections: (w: WorkspaceNode, _args, ctx) => ctx.repo.listCollections(w.id),
    activity: (w: WorkspaceNode, args: { limit?: number; before?: string | null }, ctx) => {
      const limit = Math.min(Math.max(args.limit ?? 20, 1), 100);
      const before = args.before && /^\d+$/.test(args.before) ? args.before : undefined;
      return ctx.repo.listActivity(w.id, limit, before);
    },
    stats: (w: WorkspaceNode, _args, ctx) => ctx.repo.workspaceStats(w.id),
  },
  Member: {
    user: async (m: Member, _args, ctx) => {
      const p = await ctx.loaders.user.load(m.userId);
      // A profile can only be missing if the user was deleted mid-request.
      return graphqlUser(p) ?? { id: m.userId, displayName: "Deleted user", email: "" };
    },
    role: (m: Member) => toEnum(m.role),
  },
  Collection: {
    requestCount: async (c: CollectionSummary, _args, ctx) =>
      (await ctx.loaders.counts.load(c.id)).requests,
    folderCount: async (c: CollectionSummary, _args, ctx) =>
      (await ctx.loaders.counts.load(c.id)).folders,
    updatedBy: async (c: CollectionSummary, _args, ctx) =>
      c.updatedBy ? graphqlUser(await ctx.loaders.user.load(c.updatedBy)) : null,
  },
  ActivityEvent: {
    actor: async (e: SyncEvent, _args, ctx) =>
      e.actorId ? graphqlUser(await ctx.loaders.user.load(e.actorId)) : null,
  },
};

/**
 * Rejects __schema and __type. graphql's own NoSchemaIntrospectionCustomRule checks types with
 * instanceof, which fails when this module and mercurius load different copies (ESM vs CJS).
 */
function noIntrospection(context: ValidationContext): ASTVisitor {
  return {
    Field(node) {
      if (node.name.value === "__schema" || node.name.value === "__type") {
        context.reportError(
          new GraphQLError("GraphQL introspection is disabled.", { nodes: node }),
        );
      }
    },
  };
}

export async function registerGraphql(
  app: FastifyInstance,
  opts: { repo: Repository; production: boolean },
): Promise<void> {
  await app.register(mercurius, {
    schema: typeDefs,
    resolvers,
    path: "/graphql",
    graphiql: false,
    queryDepth: 6,
    // Introspection is only available outside production.
    validationRules: opts.production ? [noIntrospection] : [],
    context: (req: FastifyRequest) => ({
      user: req.user,
      authError: req.authError,
      repo: opts.repo,
      loaders: createLoaders(opts.repo),
    }),
    errorFormatter: (execution, ctx) => {
      const formatted = mercurius.defaultErrorFormatter(execution, ctx);
      const errors = (execution.errors ?? []).flatMap((e): GraphQLFormattedError[] => {
        const original = e.originalError;
        // Mercurius wraps query validation and depth errors; their inner errors are safe to show.
        const wrapped = (original as { code?: unknown; errors?: unknown } | undefined) ?? {};
        if (
          typeof wrapped.code === "string" &&
          wrapped.code.startsWith("MER_ERR_GQL_") &&
          Array.isArray(wrapped.errors)
        ) {
          return (wrapped.errors as Error[]).map((inner) => ({
            message: inner.message,
            extensions: { code: "VALIDATION_ERROR" },
          }));
        }
        if (original instanceof AppError) {
          return [
            {
              message: original.message,
              ...(e.locations ? { locations: e.locations } : {}),
              ...(e.path ? { path: e.path } : {}),
              extensions: {
                code: original.code,
                ...(original.field ? { field: original.field } : {}),
              },
            },
          ];
        }
        if (original && !(original as { extensions?: unknown }).extensions) {
          // Don't leak internal error details.
          return [
            {
              message: "Something went wrong on the server.",
              ...(e.locations ? { locations: e.locations } : {}),
              ...(e.path ? { path: e.path } : {}),
              extensions: { code: "INTERNAL" },
            },
          ];
        }
        return [e.toJSON()];
      });
      return {
        statusCode: formatted.statusCode,
        response: { data: execution.data ?? null, errors },
      };
    },
  });
}
