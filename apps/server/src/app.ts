import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import {
  createJsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import type { TokenVerifier } from "./auth/verifier.js";
import type { Repository } from "./db/types.js";
import { AppError, type ErrorBody } from "./errors.js";
import { registerGraphql } from "./graphql/index.js";
import { BODY_LIMIT } from "./request.js";
import { meRoutes } from "./routes/me.js";
import { syncRoutes } from "./routes/sync.js";
import { workspaceRoutes } from "./routes/workspaces.js";

export type AppOptions = {
  repo: Repository;
  verify: TokenVerifier;
  version: string;
  inviteBaseUrl: string;
  production: boolean;
  /** Pino options, or false to turn request logging off (tests). */
  logger?: boolean | Record<string, unknown>;
  /** Requests per minute per user (or per IP when signed out). */
  rateLimitPerMinute?: number;
  inviteRateLimitPerMinute?: number;
};

type ZodIssueLike = { path: (string | number)[]; message: string };

function isZodError(err: unknown): err is Error & { issues: ZodIssueLike[] } {
  return (
    err instanceof Error &&
    err.name === "ZodError" &&
    Array.isArray((err as { issues?: unknown }).issues)
  );
}

/** Map any error to the API's error format. Unknown errors become INTERNAL without details. */
export function toErrorBody(err: unknown): { status: number; body: ErrorBody } {
  if (err instanceof AppError) return { status: err.statusCode, body: err.toBody() };
  if (isZodError(err)) {
    const issue = err.issues[0];
    const field = issue?.path.join(".") || undefined;
    const message = issue ? `${field ? `${field}: ` : ""}${issue.message}` : "Invalid input.";
    return {
      status: 400,
      body: new AppError("VALIDATION_ERROR", message, field).toBody(),
    };
  }
  const fe = err as Partial<FastifyError>;
  // Route schemas (zod, through fastify-type-provider-zod) fail as FST_ERR_VALIDATION.
  const issue = fe.code === "FST_ERR_VALIDATION" ? fe.validation?.[0] : undefined;
  if (issue) {
    const field = issue.instancePath.split("/").filter(Boolean).join(".") || undefined;
    const message = `${field ? `${field}: ` : ""}${issue.message ?? "Invalid input."}`;
    return {
      status: 400,
      body: new AppError("VALIDATION_ERROR", message, field).toBody(),
    };
  }
  if (fe.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
    return {
      status: 400,
      body: new AppError("VALIDATION_ERROR", "The request body is too large.").toBody(),
    };
  }
  if (typeof fe.statusCode === "number" && fe.statusCode >= 400 && fe.statusCode < 500) {
    // Malformed JSON, unsupported content type and similar client mistakes.
    return {
      status: 400,
      body: new AppError("VALIDATION_ERROR", fe.message ?? "Invalid request.").toBody(),
    };
  }
  return {
    status: 500,
    body: new AppError("INTERNAL", "Something went wrong on the server.").toBody(),
  };
}

/** Request log line without headers, bodies or invite tokens. */
export function safeUrl(url: string): string {
  return url.replace(/\/invites\/[^/?]+/g, "/invites/:token");
}

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: BODY_LIMIT,
    disableRequestLogging: false,
  }).withTypeProvider<ZodTypeProvider>();

  app.decorateRequest("user", null);
  app.decorateRequest("authError", null);

  // Authenticate every request that carries a token; routes decide whether they need one.
  app.addHook("onRequest", async (req) => {
    const header = req.headers.authorization;
    if (!header) return;
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match?.[1]) {
      req.authError = new AppError(
        "UNAUTHENTICATED",
        "Use an Authorization: Bearer <token> header.",
      );
      return;
    }
    try {
      req.user = await opts.verify(match[1]);
    } catch (err) {
      req.authError =
        err instanceof AppError
          ? err
          : new AppError("UNAUTHENTICATED", "The access token is invalid.");
    }
  });

  app.setErrorHandler((err, req, reply) => {
    const { status, body } = toErrorBody(err);
    if (status >= 500) {
      const { name, message } =
        err instanceof Error ? err : { name: "Error", message: String(err) };
      req.log.error({ err: { name, message } }, "request failed");
    }
    void reply.status(status).send(body);
  });
  app.setNotFoundHandler((_req, reply) => {
    void reply.status(404).send(new AppError("NOT_FOUND", "No such endpoint.").toBody());
  });

  await app.register(helmet, { global: true });
  await app.register(rateLimit, {
    global: true,
    max: opts.rateLimitPerMinute ?? 100,
    timeWindow: "1 minute",
    keyGenerator: (req) => (req.user ? `user:${req.user.id}` : `ip:${req.ip}`),
    errorResponseBuilder: (_req, ctx) =>
      new AppError(
        "RATE_LIMITED",
        `Too many requests. Try again in ${Math.ceil(ctx.ttl / 1000)} s.`,
      ),
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: "Dispatch API",
        version: opts.version,
        description: "Workspaces, invites and sync for the Dispatch desktop app.",
      },
      components: {
        securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
      },
      security: [{ bearer: [] }],
    },
    transform: createJsonSchemaTransform({ skipList: ["/docs", "/docs/*", "/graphql"] }),
  });
  await app.register(swaggerUi, { routePrefix: "/docs", staticCSP: true });

  const deps = { repo: opts.repo, inviteBaseUrl: opts.inviteBaseUrl };
  await app.register(
    async (api) => {
      // Zod schemas only apply to the REST routes; plugins like mercurius use JSON Schema.
      api.setValidatorCompiler(validatorCompiler);
      api.setSerializerCompiler(serializerCompiler);
      api.get(
        "/health",
        {
          config: { rateLimit: false },
          schema: { tags: ["health"], summary: "Is the API up?", security: [] },
        },
        async () => ({ status: "ok", version: opts.version }),
      );
      await api.register(meRoutes, deps);
      await api.register(workspaceRoutes, {
        ...deps,
        inviteRateLimitPerMinute: opts.inviteRateLimitPerMinute ?? 10,
      });
      await api.register(syncRoutes, deps);
    },
    { prefix: "/api/v1" },
  );

  await registerGraphql(app, { repo: opts.repo, production: opts.production });
  return app;
}
