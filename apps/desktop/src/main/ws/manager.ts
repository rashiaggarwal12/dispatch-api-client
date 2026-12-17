import WebSocket, { type RawData } from "ws";
import type { IncomingMessage } from "node:http";
import {
  authParts,
  buildRequestUrl,
  encodeQueryComponent,
  maskText,
  resolveAuth,
  resolveString,
} from "@dispatch/shared";
import {
  MAX_WS_MESSAGE_BYTES,
  WS_MESSAGE_PREVIEW_BYTES,
  type WsCloseInput,
  type WsConnectInput,
  type WsEvent,
  type WsHandshake,
  type WsSendInput,
} from "../../common/websocket";
import { toEngineError } from "../http/errors";
import { prepareSend, variableContext } from "../http/send";
import type { LocalStore } from "../store";

/** Events are sent to the renderer at most this often, so a chatty server can't flood it. */
const FLUSH_MS = 30;
/** How long a close handshake may take before the socket is dropped. */
const CLOSE_TIMEOUT_MS = 3_000;

export type WsDeps = {
  store: LocalStore;
  /** App version, for the default User-Agent. */
  version: string;
  /** Sends a batch of events to the renderer. */
  emit: (events: WsEvent[]) => void;
  /** Told about secret values in use, so logs can mask them. */
  onSecrets?: (values: string[]) => void;
};

type Connection = {
  socket: WebSocket;
  itemId: string | null;
  /** Secret values used in the handshake or in sent messages. */
  secrets: string[];
  closingByUser: boolean;
  /** No more events once the connection has finished. */
  done: boolean;
  handshake: WsHandshake | null;
  closeTimer?: ReturnType<typeof setTimeout>;
};

function hasHeader(headers: [string, string][], name: string): boolean {
  const lower = name.toLowerCase();
  return headers.some(([k]) => k.toLowerCase() === lower);
}

/** Add `ws://` when the scheme is left out. */
function withWsScheme(url: string): string {
  const trimmed = url.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || trimmed === "" ? trimmed : `ws://${trimmed}`;
}

function headersOf(res: IncomingMessage): [string, string][] {
  const out: [string, string][] = [];
  const raw = res.rawHeaders;
  for (let i = 0; i + 1 < raw.length; i += 2) out.push([raw[i] ?? "", raw[i + 1] ?? ""]);
  return out;
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

/** Open WebSocket connections, one per connection id. The renderer only ever sees events. */
export class WsManager {
  private readonly connections = new Map<string, Connection>();
  private queue: WsEvent[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: WsDeps) {}

  private push(event: WsEvent): void {
    this.queue.push(event);
    this.flushTimer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  /** Send everything queued now. */
  flush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (this.queue.length === 0) return;
    const batch = this.queue;
    this.queue = [];
    this.deps.emit(batch);
  }

  /** How many connections are open or opening. */
  get size(): number {
    return this.connections.size;
  }

  /**
   * Resolve the request's variables and open the connection. Errors about the request itself
   * (a bad URL) are thrown; everything after that arrives as events.
   */
  connect(input: WsConnectInput): void {
    const { connectionId } = input;
    if (this.connections.has(connectionId)) throw new Error("That connection is already open.");
    const itemId = input.itemId ?? null;
    const prepared = prepareSend(this.deps.store, input.request, itemId);
    const def = prepared.request;
    this.deps.onSecrets?.(prepared.secrets);

    const auth = authParts(resolveAuth(def.auth, prepared.parentAuths));
    let rawUrl = buildRequestUrl(withWsScheme(def.url), def.params);
    if (auth.query.length > 0) {
      const extra = auth.query
        .map(([k, v]) => `${encodeQueryComponent(k)}=${encodeQueryComponent(v)}`)
        .join("&");
      rawUrl = `${rawUrl}${rawUrl.includes("?") ? "&" : "?"}${extra}`;
    }
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new Error("The URL is not valid.");
    }
    if (url.protocol !== "ws:" && url.protocol !== "wss:") {
      throw new Error("WebSocket URLs start with ws:// or wss://.");
    }

    const headers: [string, string][] = def.headers
      .filter((h) => h.enabled && h.key.trim() !== "")
      .map((h) => [h.key.trim(), h.value]);
    for (const [k, v] of auth.headers) if (!hasHeader(headers, k)) headers.push([k, v]);
    if (!hasHeader(headers, "user-agent")) {
      headers.push(["User-Agent", `Dispatch/${this.deps.version}`]);
    }
    // Subprotocols go through the library, which checks the server's answer.
    const protocols = headers
      .filter(([k]) => k.toLowerCase() === "sec-websocket-protocol")
      .flatMap(([, v]) => v.split(","))
      .map((p) => p.trim())
      .filter(Boolean);
    const sent = headers.filter(([k]) => k.toLowerCase() !== "sec-websocket-protocol");

    const socket = new WebSocket(url, protocols, {
      headers: Object.fromEntries(sent),
      rejectUnauthorized: def.settings.verifyTls,
      followRedirects: def.settings.followRedirects,
      maxRedirects: def.settings.maxRedirects,
      ...(def.settings.timeoutMs > 0 ? { handshakeTimeout: def.settings.timeoutMs } : {}),
      maxPayload: MAX_WS_MESSAGE_BYTES,
    });
    const conn: Connection = {
      socket,
      itemId,
      secrets: [...prepared.secrets],
      closingByUser: false,
      done: false,
      handshake: null,
    };
    this.connections.set(connectionId, conn);
    const mask = (text: string): string => maskText(text, conn.secrets);
    const finish = (code: number, reason: string): void => {
      if (conn.done) return;
      conn.done = true;
      if (conn.closeTimer) clearTimeout(conn.closeTimer);
      this.connections.delete(connectionId);
      this.push({
        connectionId,
        kind: "close",
        at: Date.now(),
        code,
        reason: mask(reason),
        byUser: conn.closingByUser,
      });
      this.flush();
    };

    socket.on("upgrade", (res) => {
      conn.handshake = { status: res.statusCode ?? 101, headers: headersOf(res) };
    });
    socket.on("open", () => {
      this.push({
        connectionId,
        kind: "open",
        at: Date.now(),
        url: mask(url.toString()),
        protocol: socket.protocol,
        handshake: conn.handshake,
      });
    });
    socket.on("message", (data, isBinary) => {
      if (conn.done) return;
      const bytes = toBuffer(data);
      const cut = bytes.subarray(0, WS_MESSAGE_PREVIEW_BYTES);
      this.push({
        connectionId,
        kind: "message",
        at: Date.now(),
        direction: "in",
        binary: isBinary,
        ...(isBinary ? { base64: cut.toString("base64") } : { text: cut.toString("utf8") }),
        size: bytes.length,
        truncated: cut.length < bytes.length,
      });
    });
    socket.on("unexpected-response", (req, res) => {
      const status = res.statusCode ?? 0;
      const answer = res.statusMessage ? `${status} ${res.statusMessage}` : String(status);
      this.push({
        connectionId,
        kind: "error",
        at: Date.now(),
        status,
        message: `The server answered ${answer} instead of switching to WebSocket.`,
      });
      req.destroy();
      res.destroy();
      finish(1006, "");
    });
    socket.on("error", (err) => {
      // Stopping a connection that is still opening reports an error that isn't one.
      if (conn.done || conn.closingByUser) return;
      const message = /handshake timed out/i.test(err.message)
        ? "The handshake timed out."
        : toEngineError(err).message;
      this.push({ connectionId, kind: "error", at: Date.now(), message: mask(message) });
    });
    socket.on("close", (code, reason) => finish(code, reason.toString("utf8")));
  }

  /** Send a text message. Variables in it are resolved; secrets used are masked in the log. */
  send(input: WsSendInput): Promise<void> {
    const conn = this.connections.get(input.connectionId);
    if (!conn || conn.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("The connection isn't open."));
    }
    const track = { unresolved: new Set<string>(), secrets: new Set<string>() };
    const text = resolveString(input.text, variableContext(this.deps.store, conn.itemId), track);
    if (track.secrets.size > 0) {
      conn.secrets.push(...track.secrets);
      this.deps.onSecrets?.([...track.secrets]);
    }
    const size = Buffer.byteLength(text, "utf8");
    return new Promise((resolve, reject) => {
      conn.socket.send(text, (err) => {
        if (err) {
          reject(new Error(`The message wasn't sent: ${err.message}`));
          return;
        }
        const shown = maskText(text, conn.secrets);
        const cut = shown.length > WS_MESSAGE_PREVIEW_BYTES;
        this.push({
          connectionId: input.connectionId,
          kind: "message",
          at: Date.now(),
          direction: "out",
          binary: false,
          text: cut ? shown.slice(0, WS_MESSAGE_PREVIEW_BYTES) : shown,
          size,
          truncated: cut,
        });
        resolve();
      });
    });
  }

  /** Close a connection (or stop one that is still connecting). */
  close(input: WsCloseInput): void {
    const conn = this.connections.get(input.connectionId);
    if (!conn || conn.done) return;
    conn.closingByUser = true;
    if (conn.socket.readyState === WebSocket.CONNECTING) {
      conn.socket.terminate();
      return;
    }
    conn.socket.close(input.code ?? 1000, input.reason ?? "");
    // A server that never answers the close frame doesn't keep the socket around.
    conn.closeTimer = setTimeout(() => conn.socket.terminate(), CLOSE_TIMEOUT_MS);
  }

  /** Drop every connection, e.g. when the page reloads or the app quits. */
  closeAll(): void {
    for (const conn of this.connections.values()) {
      conn.closingByUser = true;
      conn.socket.terminate();
    }
  }
}
