import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { newId, type SyncChange } from "@dispatch/shared";
import { buildApp, type AppOptions } from "../src/app.js";
import { createVerifier } from "../src/auth/verifier.js";
import { MemoryRepository } from "../src/db/memory.js";
import type { Profile } from "../src/db/types.js";

export const ISSUER = "https://project.supabase.test/auth/v1";

/** A signing key and a verifier that trusts it, standing in for Supabase's JWKS. */
export async function testAuth() {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "test", alg: "ES256" };
  const verify = createVerifier({ issuer: ISSUER, keys: createLocalJWKSet({ keys: [jwk] }) });
  const sign = (
    user: { id: string; email: string },
    overrides: { issuer?: string; audience?: string; expiresIn?: string } = {},
  ) =>
    new SignJWT({ email: user.email, role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "test" })
      .setSubject(user.id)
      .setIssuer(overrides.issuer ?? ISSUER)
      .setAudience(overrides.audience ?? "authenticated")
      .setIssuedAt()
      .setExpirationTime(overrides.expiresIn ?? "1h")
      .sign(privateKey);
  return { verify, sign };
}

export type TestContext = {
  app: FastifyInstance;
  repo: MemoryRepository;
  /** Make a user and return a helper that calls the API as them. */
  user: (email: string) => Promise<TestUser>;
  sign: Awaited<ReturnType<typeof testAuth>>["sign"];
};

export type TestUser = Profile & {
  token: string;
  call: (method: string, url: string, payload?: unknown) => Promise<LightMyRequestResponse>;
  gql: (query: string, variables?: Record<string, unknown>) => Promise<GqlResult>;
};

export type GqlResult = {
  data: Record<string, unknown> | null;
  errors?: { message: string; extensions?: { code?: string } }[];
};

export async function setup(overrides: Partial<AppOptions> = {}): Promise<TestContext> {
  const repo = new MemoryRepository();
  const { verify, sign } = await testAuth();
  const app = await buildApp({
    repo,
    verify,
    version: "9.9.9",
    inviteBaseUrl: "dispatch://invite",
    production: false,
    logger: false,
    rateLimitPerMinute: 1000,
    inviteRateLimitPerMinute: 1000,
    ...overrides,
  });
  const user = async (email: string): Promise<TestUser> => {
    const profile = repo.addUser(email);
    const token = await sign(profile);
    const call: TestUser["call"] = (method, url, payload) =>
      app.inject({
        method: method as "GET",
        url,
        headers: { authorization: `Bearer ${token}` },
        ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
      });
    const gql: TestUser["gql"] = async (query, variables) => {
      const res = await call("POST", "/graphql", { query, ...(variables ? { variables } : {}) });
      return res.json() as GqlResult;
    };
    return { ...profile, token, call, gql };
  };
  return { app, repo, user, sign };
}

export function collectionChange(
  workspaceId: string,
  name = "Collection",
  id = newId(),
): SyncChange {
  return {
    entity: "item",
    id,
    baseVersion: 0,
    deleted: false,
    data: { workspaceId, parentId: null, kind: "collection", name, sortOrder: 1 },
  };
}

export function requestChange(
  workspaceId: string,
  parentId: string,
  name = "List users",
  id = newId(),
): SyncChange {
  return {
    entity: "item",
    id,
    baseVersion: 0,
    deleted: false,
    data: {
      workspaceId,
      parentId,
      kind: "request",
      name,
      sortOrder: 1,
      request: {
        protocol: "http",
        method: "GET",
        url: "{{baseUrl}}/users",
        params: [],
        headers: [],
        body: { type: "none" },
        auth: { type: "inherit" },
        assertions: [],
        captures: [],
        settings: { timeoutMs: 30000, followRedirects: true, maxRedirects: 10, verifyTls: true },
      },
    },
  };
}
