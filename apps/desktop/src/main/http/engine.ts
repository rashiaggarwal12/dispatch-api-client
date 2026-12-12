import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { basename } from "node:path";
import type { Socket } from "node:net";
import { performance } from "node:perf_hooks";
import zlib from "node:zlib";
import type { Readable } from "node:stream";
import {
  authParts,
  buildRequestUrl,
  encodeFormUrlencoded,
  encodeQueryComponent,
  graphqlPayload,
  resolveAuth,
  type Auth,
  type ExecutionResult,
  type MultipartField,
  type RequestDef,
  type Timing,
} from "@dispatch/shared";
import { EngineError, toEngineError } from "./errors.js";

/** Maximum response body kept in memory. Beyond this the body is cut and marked truncated. */
export const MAX_BODY_BYTES = 50 * 1024 * 1024;
const BODY_PREVIEW_BYTES = 10 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type EngineOptions = {
  /** App version, used for the default `User-Agent: Dispatch/<version>`. */
  version: string;
};

/** Context that comes from outside the request itself. */
export type ExecuteContext = {
  /** Auth of the parent folders and collection, nearest first, used by `inherit`. */
  parentAuths?: (Auth | undefined)[];
};

type PreparedRequest = {
  method: string;
  url: URL;
  headers: [string, string][];
  body: Buffer | null;
};

type HopResult = {
  status: number;
  statusText: string;
  headers: [string, string][];
  headerBytes: number;
  body: Buffer;
  bodyCompressed: number | undefined;
  truncated: boolean;
  timing: Omit<Timing, "total">;
};

function hasHeader(headers: [string, string][], name: string): boolean {
  const lower = name.toLowerCase();
  return headers.some(([k]) => k.toLowerCase() === lower);
}

function parseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new EngineError("INVALID_URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new EngineError("INVALID_URL", "Only http:// and https:// URLs are supported.");
  }
  return url;
}

async function multipartBody(
  fields: MultipartField[],
): Promise<{ body: Buffer; contentType: string }> {
  const form = new FormData();
  for (const f of fields) {
    if (!f.enabled || f.key === "") continue;
    if (f.kind === "file") {
      if (!f.filePath) continue;
      let data: Buffer;
      try {
        data = await readFile(f.filePath);
      } catch (err) {
        const code = (err as { code?: string }).code ?? "error";
        throw new EngineError("UNKNOWN", `Could not read the file for field "${f.key}" (${code}).`);
      }
      form.append(f.key, new Blob([new Uint8Array(data)]), basename(f.filePath));
    } else {
      form.append(f.key, f.value);
    }
  }
  // Let the platform encode the form, so the boundary and escaping follow the standard.
  const encoded = new Response(form);
  const contentType = encoded.headers.get("content-type") ?? "multipart/form-data";
  return { body: Buffer.from(await encoded.arrayBuffer()), contentType };
}

async function buildBody(def: RequestDef, headers: [string, string][]): Promise<Buffer | null> {
  const body = def.body;
  const setType = (type: string): void => {
    if (!hasHeader(headers, "content-type")) headers.push(["Content-Type", type]);
  };
  switch (body.type) {
    case "none":
      return null;
    case "json":
      setType("application/json");
      return Buffer.from(body.text, "utf8");
    case "text":
      setType(body.contentType ?? "text/plain");
      return Buffer.from(body.text, "utf8");
    case "form-urlencoded":
      setType("application/x-www-form-urlencoded");
      return Buffer.from(encodeFormUrlencoded(body.fields), "utf8");
    case "multipart": {
      const { body: buf, contentType } = await multipartBody(body.fields);
      setType(contentType);
      return buf;
    }
    case "graphql":
      setType("application/json");
      return Buffer.from(graphqlPayload(body), "utf8");
  }
}

export async function prepareRequest(
  def: RequestDef,
  opts: EngineOptions,
  ctx: ExecuteContext = {},
): Promise<PreparedRequest> {
  const auth = authParts(resolveAuth(def.auth, ctx.parentAuths));
  let rawUrl = buildRequestUrl(def.url, def.params);
  if (auth.query.length > 0) {
    const hashIndex = rawUrl.indexOf("#");
    const hash = hashIndex === -1 ? "" : rawUrl.slice(hashIndex);
    const noHash = hashIndex === -1 ? rawUrl : rawUrl.slice(0, hashIndex);
    const extra = auth.query
      .map(([k, v]) => `${encodeQueryComponent(k)}=${encodeQueryComponent(v)}`)
      .join("&");
    rawUrl = `${noHash}${noHash.includes("?") ? "&" : "?"}${extra}${hash}`;
  }
  const url = parseUrl(rawUrl);
  const headers: [string, string][] = def.headers
    .filter((h) => h.enabled && h.key.trim() !== "")
    .map((h) => [h.key.trim(), h.value]);
  // A header the user typed in the headers table wins over the one auth would add.
  for (const [k, v] of auth.headers) if (!hasHeader(headers, k)) headers.push([k, v]);
  const body = await buildBody(def, headers);
  if (!hasHeader(headers, "user-agent")) headers.push(["User-Agent", `Dispatch/${opts.version}`]);
  if (!hasHeader(headers, "accept")) headers.push(["Accept", "*/*"]);
  if (!hasHeader(headers, "accept-encoding")) {
    headers.push(["Accept-Encoding", "gzip, deflate, br"]);
  }
  return { method: def.method, url, headers, body };
}

function decoderFor(
  encoding: string | undefined,
): zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress | null {
  switch ((encoding ?? "").trim().toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return zlib.createGunzip();
    case "deflate":
      return zlib.createInflate();
    case "br":
      return zlib.createBrotliDecompress();
    default:
      return null;
  }
}

function pairs(raw: string[]): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) out.push([raw[i] as string, raw[i + 1] as string]);
  return out;
}

function headerBlockSize(res: http.IncomingMessage): number {
  let size = `HTTP/${res.httpVersion} ${res.statusCode ?? 0} ${res.statusMessage ?? ""}\r\n`.length;
  for (const [k, v] of pairs(res.rawHeaders)) size += Buffer.byteLength(`${k}: ${v}\r\n`);
  return size + 2;
}

function round(n: number): number {
  return Math.max(0, Math.round(n * 100) / 100);
}

/** Send one HTTP request (no redirect handling) and measure its timing. */
function sendOnce(req: PreparedRequest, def: RequestDef, signal: AbortSignal): Promise<HopResult> {
  return new Promise<HopResult>((resolve, reject) => {
    const start = performance.now();
    const marks: { lookup?: number; connect?: number; secure?: number; response?: number } = {};
    const isHttps = req.url.protocol === "https:";
    const transport = isHttps ? https : http;
    let settled = false;

    const fail = (err: unknown): void => {
      if (settled) return;
      settled = true;
      clientReq.destroy();
      reject(toEngineError(err));
    };

    const clientReq = transport.request(req.url, {
      method: req.method,
      agent: false, // a fresh socket per request, so every timing phase is measured
      signal,
      rejectUnauthorized: def.settings.verifyTls,
    });
    const grouped = new Map<string, { name: string; values: string[] }>();
    for (const [k, v] of req.headers) {
      const entry = grouped.get(k.toLowerCase()) ?? { name: k, values: [] };
      entry.values.push(v);
      grouped.set(k.toLowerCase(), entry);
    }
    for (const { name, values } of grouped.values()) {
      clientReq.setHeader(name, values.length === 1 ? (values[0] as string) : values);
    }

    clientReq.on("socket", (socket: Socket) => {
      socket.once("lookup", () => (marks.lookup = performance.now()));
      socket.once("connect", () => (marks.connect = performance.now()));
      socket.once("secureConnect", () => (marks.secure = performance.now()));
    });
    clientReq.on("error", fail);

    clientReq.on("response", (res) => {
      marks.response = performance.now();
      const decoder = decoderFor(res.headers["content-encoding"]);
      const chunks: Buffer[] = [];
      let kept = 0;
      let compressed = 0;
      let truncated = false;

      const finish = (): void => {
        if (settled) return;
        settled = true;
        const end = performance.now();
        const lookup = marks.lookup ?? start;
        const connect = marks.connect ?? lookup;
        const secure = marks.secure ?? connect;
        const response = marks.response ?? end;
        resolve({
          status: res.statusCode ?? 0,
          statusText: res.statusMessage ?? "",
          headers: pairs(res.rawHeaders),
          headerBytes: headerBlockSize(res),
          body: Buffer.concat(chunks),
          bodyCompressed: decoder ? compressed : undefined,
          truncated,
          timing: {
            dns: round(lookup - start),
            tcp: round(connect - lookup),
            tls: isHttps ? round(secure - connect) : 0,
            ttfb: round(response - secure),
            download: round(end - response),
          },
        });
        if (truncated) clientReq.destroy();
      };

      res.on("data", (chunk: Buffer) => (compressed += chunk.length));
      res.on("error", fail);
      const stream: Readable = decoder ? res.pipe(decoder) : res;
      if (decoder) decoder.on("error", fail);
      stream.on("data", (chunk: Buffer) => {
        if (settled) return;
        const room = MAX_BODY_BYTES - kept;
        if (chunk.length > room) {
          chunks.push(chunk.subarray(0, room));
          kept += room;
          truncated = true;
          finish();
          return;
        }
        chunks.push(chunk);
        kept += chunk.length;
      });
      stream.on("end", finish);
    });

    if (req.body) clientReq.end(req.body);
    else clientReq.end();
  });
}

export class HttpEngine {
  private readonly inflight = new Map<string, AbortController>();

  constructor(private readonly opts: EngineOptions) {}

  /** Cancel a running request. Returns false if no request with that id is running. */
  cancel(executionId: string): boolean {
    const controller = this.inflight.get(executionId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  get inflightCount(): number {
    return this.inflight.size;
  }

  async execute(
    executionId: string,
    def: RequestDef,
    ctx: ExecuteContext = {},
  ): Promise<ExecutionResult> {
    const base: ExecutionResult = {
      executionId,
      ok: false,
      request: { method: def.method, url: def.url, headers: [] },
      assertions: [],
      unresolvedVariables: [],
    };

    // Registered before the body is built, so a cancel during a slow file read still counts.
    const controller = new AbortController();
    this.inflight.set(executionId, controller);

    let prepared: PreparedRequest;
    try {
      prepared = await prepareRequest(def, this.opts, ctx);
      if (controller.signal.aborted) throw new EngineError("CANCELLED");
    } catch (err) {
      this.inflight.delete(executionId);
      const e = toEngineError(err);
      return {
        ...base,
        ...(e.code === "CANCELLED" ? { cancelled: true } : {}),
        error: { code: e.code, message: e.message },
      };
    }
    base.request = {
      method: prepared.method,
      url: prepared.url.toString(),
      headers: prepared.headers,
      ...(prepared.body
        ? { bodyPreview: prepared.body.subarray(0, BODY_PREVIEW_BYTES).toString("utf8") }
        : {}),
    };

    let timedOut = false;
    const timer =
      def.settings.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, def.settings.timeoutMs)
        : null;
    const start = performance.now();

    try {
      const redirects: { status: number; url: string }[] = [];
      let current = prepared;
      for (;;) {
        const hop = await sendOnce(current, def, controller.signal);
        const location = hop.headers.find(([k]) => k.toLowerCase() === "location")?.[1];
        if (def.settings.followRedirects && REDIRECT_STATUSES.has(hop.status) && location) {
          if (redirects.length >= def.settings.maxRedirects) {
            throw new EngineError(
              "TOO_MANY_REDIRECTS",
              `Stopped after ${redirects.length} redirects.`,
            );
          }
          const next = parseUrl(new URL(location, current.url).toString());
          redirects.push({ status: hop.status, url: next.toString() });
          current = nextHop(current, hop.status, next);
          continue;
        }
        const total = round(performance.now() - start);
        const contentType = hop.headers.find(([k]) => k.toLowerCase() === "content-type")?.[1];
        return {
          ...base,
          ok: true,
          response: {
            status: hop.status,
            statusText: hop.statusText,
            headers: hop.headers,
            bodyBase64: hop.body.toString("base64"),
            ...(contentType ? { contentType } : {}),
            sizeBytes: {
              headers: hop.headerBytes,
              body: hop.body.length,
              ...(hop.bodyCompressed !== undefined ? { bodyCompressed: hop.bodyCompressed } : {}),
            },
            truncated: hop.truncated,
            finalUrl: current.url.toString(),
            redirects,
          },
          timing: { ...hop.timing, total },
        };
      }
    } catch (err) {
      let e = toEngineError(err);
      if (e.code === "CANCELLED" && timedOut) {
        e = new EngineError(
          "ETIMEDOUT",
          `The request timed out after ${def.settings.timeoutMs} ms.`,
        );
      }
      return {
        ...base,
        ...(e.code === "CANCELLED" ? { cancelled: true } : {}),
        error: { code: e.code, message: e.message },
      };
    } finally {
      if (timer) clearTimeout(timer);
      this.inflight.delete(executionId);
    }
  }
}

/** Work out the next request in a redirect chain. */
function nextHop(prev: PreparedRequest, status: number, url: URL): PreparedRequest {
  // Browser behaviour: 303 turns anything but HEAD into GET; 301/302 turn POST into GET;
  // 307/308 keep the method and body.
  const toGet =
    (status === 303 && prev.method !== "HEAD") ||
    ((status === 301 || status === 302) && prev.method === "POST");
  const sameOrigin = url.origin === prev.url.origin;
  const headers = prev.headers.filter(([k]) => {
    const lower = k.toLowerCase();
    if (!sameOrigin && (lower === "authorization" || lower === "cookie")) return false;
    if (toGet && (lower === "content-type" || lower === "content-length")) return false;
    return true;
  });
  return {
    method: toGet ? "GET" : prev.method,
    url,
    headers,
    body: toGet ? null : prev.body,
  };
}
