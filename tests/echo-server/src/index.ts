import Fastify, { type FastifyInstance } from "fastify";
import mercurius from "mercurius";
import selfsigned from "selfsigned";
import { gzipSync, deflateSync, brotliCompressSync } from "node:zlib";
import type { AddressInfo } from "node:net";

/** 1x1 transparent PNG. */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const GRAPHQL_SCHEMA = `
  type User { id: ID!, name: String!, email: String! }
  type Query {
    hello(name: String): String!
    users: [User!]!
    user(id: ID!): User
  }
  type Mutation { echo(message: String!): String! }
`;

const USERS = [
  { id: "1", name: "Ada", email: "ada@example.test" },
  { id: "2", name: "Linus", email: "linus@example.test" },
];

const graphqlResolvers = {
  Query: {
    hello: (_: unknown, args: { name?: string | null }) => `Hello, ${args.name ?? "world"}!`,
    users: () => USERS,
    user: (_: unknown, args: { id: string }) => USERS.find((u) => u.id === args.id) ?? null,
  },
  Mutation: {
    echo: (_: unknown, args: { message: string }) => args.message,
  },
};

function buildApp(): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 60 * 1024 * 1024 });

  void app.register(mercurius, {
    schema: GRAPHQL_SCHEMA,
    resolvers: graphqlResolvers,
    path: "/graphql",
  });

  // Echo routes get raw bodies of any content type.
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

    scope.all("/echo", async (req) => {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      return {
        method: req.method,
        url: req.url,
        headers: req.headers,
        query: req.query,
        body: body.toString("utf8"),
        bodyLength: body.length,
      };
    });

    scope.all<{ Params: { code: string } }>("/status/:code", async (req, reply) => {
      const code = Number(req.params.code);
      return reply.code(code >= 100 && code <= 599 ? code : 400).send({ status: code });
    });

    scope.all<{ Params: { ms: string } }>("/delay/:ms", async (req) => {
      const ms = Math.min(Number(req.params.ms) || 0, 120_000);
      await new Promise((r) => setTimeout(r, ms));
      return { delayed: ms };
    });

    scope.all<{ Params: { n: string } }>("/redirect/:n", async (req, reply) => {
      const n = Number(req.params.n) || 0;
      if (n <= 0) return { redirected: true };
      return reply.redirect(`/redirect/${n - 1}`, 302);
    });

    scope.get<{ Params: { enc: string } }>("/encoding/:enc", async (req, reply) => {
      const payload = Buffer.from(
        JSON.stringify({ encoded: req.params.enc, data: "x".repeat(2000) }),
      );
      const encoders: Record<string, (b: Buffer) => Buffer> = {
        gzip: gzipSync,
        deflate: deflateSync,
        br: brotliCompressSync,
      };
      const encode = encoders[req.params.enc];
      if (!encode) return reply.code(400).send({ error: "unknown encoding" });
      return reply
        .header("content-type", "application/json")
        .header("content-encoding", req.params.enc)
        .send(encode(payload));
    });

    scope.get("/gzip", async (_req, reply) => reply.redirect("/encoding/gzip", 302));

    scope.get<{ Params: { mb: string } }>("/large/:mb", async (req, reply) => {
      const mb = Math.min(Number(req.params.mb) || 1, 200);
      return reply.header("content-type", "text/plain").send(Buffer.alloc(mb * 1024 * 1024, "a"));
    });

    scope.get("/image.png", async (_req, reply) =>
      reply.header("content-type", "image/png").send(PNG_1X1),
    );

    scope.get("/headers/repeat", async (_req, reply) => {
      reply.raw.setHeader("set-cookie", ["a=1", "b=2"]);
      return { ok: true };
    });
  });

  return app;
}

export type EchoServer = {
  httpUrl: string;
  httpsUrl: string;
  close: () => Promise<void>;
};

export async function startEchoServer(
  opts: { port?: number; httpsPort?: number; host?: string } = {},
): Promise<EchoServer> {
  const host = opts.host ?? "127.0.0.1";
  const http = buildApp();
  await http.listen({ port: opts.port ?? 0, host });

  const pems = selfsigned.generate([{ name: "commonName", value: "localhost" }], {
    days: 1,
    keySize: 2048,
  });
  const httpsApp = Fastify({ logger: false, https: { key: pems.private, cert: pems.cert } });
  void httpsApp.register(async (scope) => {
    scope.all("/echo", async (req) => ({ method: req.method, secure: true, url: req.url }));
  });
  await httpsApp.listen({ port: opts.httpsPort ?? 0, host });

  const httpPort = (http.server.address() as AddressInfo).port;
  const httpsPort = (httpsApp.server.address() as AddressInfo).port;
  return {
    httpUrl: `http://${host}:${httpPort}`,
    httpsUrl: `https://${host}:${httpsPort}`,
    close: async () => {
      await Promise.all([http.close(), httpsApp.close()]);
    },
  };
}
