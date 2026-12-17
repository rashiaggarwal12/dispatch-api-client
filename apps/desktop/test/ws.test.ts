import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { MASK, newId, newKeyValue, newRequestDef, type RequestDef } from "@dispatch/shared";
import type { WsEvent } from "../src/common/websocket";
import { openLocalStore, type LocalStore } from "../src/main/store";
import { WsManager } from "../src/main/ws/manager";

let echo: EchoServer;
let wsUrl: string;
beforeAll(async () => {
  echo = await startEchoServer();
  wsUrl = echo.httpUrl.replace("http://", "ws://");
});
afterAll(async () => {
  await echo.close();
});

let managers: WsManager[] = [];
afterEach(() => {
  managers.forEach((m) => m.closeAll());
  managers = [];
});

async function setup(): Promise<{
  store: LocalStore;
  ws: WsManager;
  events: WsEvent[];
  secrets: string[];
}> {
  const store = await openLocalStore(null);
  const env = store.environments.create("Dev");
  store.environments.save({
    ...env,
    variables: [
      { ...newKeyValue("host", wsUrl.replace("ws://", "")), secret: false },
      { ...newKeyValue("token", "tok-ws-secret-1", true), secret: true },
    ],
  });
  store.environments.setActiveId(env.id);
  const events: WsEvent[] = [];
  const secrets: string[] = [];
  const ws = new WsManager({
    store,
    version: "9.9.9",
    emit: (batch) => events.push(...batch),
    onSecrets: (v) => secrets.push(...v),
  });
  managers.push(ws);
  return { store, ws, events, secrets };
}

/** Wait until an event matching `match` has arrived. */
async function waitFor(
  events: WsEvent[],
  match: (e: WsEvent) => boolean,
  timeoutMs = 5_000,
): Promise<WsEvent> {
  const started = Date.now();
  for (;;) {
    const found = events.find(match);
    if (found) return found;
    if (Date.now() - started > timeoutMs) throw new Error("timed out waiting for an event");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const incoming = (events: WsEvent[]) =>
  events.filter(
    (e): e is Extract<WsEvent, { kind: "message" }> => e.kind === "message" && e.direction === "in",
  );

function wsRequest(overrides: Partial<RequestDef> = {}): RequestDef {
  return newRequestDef({ protocol: "websocket", url: "ws://{{host}}/ws", ...overrides });
}

describe("WsManager", () => {
  it("connects with resolved variables, auth and headers, and echoes messages", async () => {
    const { ws, events, secrets } = await setup();
    const id = newId();
    ws.connect({
      connectionId: id,
      request: wsRequest({
        url: "{{host}}/ws?room=1", // no scheme: ws:// is added
        headers: [newKeyValue("X-Client", "dispatch-test")],
        auth: { type: "bearer", token: "{{token}}" },
      }),
    });
    expect(ws.size).toBe(1);
    const open = await waitFor(events, (e) => e.kind === "open");
    expect(open).toMatchObject({ connectionId: id, protocol: "" });
    expect(open.kind === "open" && open.handshake?.status).toBe(101);
    expect(open.kind === "open" && open.url).toBe(`${wsUrl}/ws?room=1`);
    expect(secrets).toContain("tok-ws-secret-1");

    await waitFor(events, () => incoming(events).length === 1);
    const welcome = JSON.parse(incoming(events)[0]?.text ?? "") as unknown;
    expect(welcome).toMatchObject({
      type: "welcome",
      url: "/ws?room=1",
      headers: {
        authorization: "Bearer tok-ws-secret-1",
        "x-client": "dispatch-test",
        "user-agent": "Dispatch/9.9.9",
      },
    });

    await ws.send({ connectionId: id, text: "hello {{token}}" });
    await waitFor(events, () => incoming(events).length === 2);
    // The server got the real value; the log shows it masked.
    expect(incoming(events)[1]?.text).toBe("hello tok-ws-secret-1");
    const out = events.find((e) => e.kind === "message" && e.direction === "out");
    expect(out).toMatchObject({ text: `hello ${MASK}`, size: 21, binary: false });

    ws.close({ connectionId: id });
    const closed = await waitFor(events, (e) => e.kind === "close");
    expect(closed).toMatchObject({ code: 1000, byUser: true });
    expect(ws.size).toBe(0);
  });

  it("negotiates a subprotocol and reports binary messages and server closes", async () => {
    const { ws, events } = await setup();
    const id = newId();
    ws.connect({
      connectionId: id,
      request: wsRequest({ headers: [newKeyValue("Sec-WebSocket-Protocol", "chat.v2, chat.v1")] }),
    });
    const open = await waitFor(events, (e) => e.kind === "open");
    expect(open).toMatchObject({ protocol: "chat.v2" });

    await ws.send({ connectionId: id, text: "binary" });
    const bin = await waitFor(events, (e) => e.kind === "message" && e.binary);
    expect(bin).toMatchObject({ base64: "AQID", size: 3, truncated: false });

    await ws.send({ connectionId: id, text: "close" });
    const closed = await waitFor(events, (e) => e.kind === "close");
    expect(closed).toMatchObject({ code: 4000, reason: "Closed by request", byUser: false });
    await expect(ws.send({ connectionId: id, text: "late" })).rejects.toThrow(/isn't open/);
  });

  it("batches a burst of messages into few events", async () => {
    const events: WsEvent[] = [];
    const batches: number[] = [];
    const store = await openLocalStore(null);
    const counted = new WsManager({
      store,
      version: "1",
      emit: (batch) => {
        batches.push(batch.length);
        events.push(...batch);
      },
    });
    managers.push(counted);
    const id = newId();
    counted.connect({ connectionId: id, request: wsRequest({ url: `${wsUrl}/ws` }) });
    await waitFor(events, (e) => e.kind === "open");
    await counted.send({ connectionId: id, text: "burst:2000" });
    await waitFor(events, () => incoming(events).length === 2001, 10_000);
    expect(incoming(events).at(-1)?.text).toBe("message 2000");
    expect(batches.length).toBeLessThan(100);
  });

  it("explains failed handshakes and refused connections", async () => {
    const { ws, events } = await setup();
    const rejected = newId();
    ws.connect({ connectionId: rejected, request: wsRequest({ url: `${wsUrl}/ws/reject` }) });
    const err = await waitFor(events, (e) => e.kind === "error" && e.connectionId === rejected);
    expect(err).toMatchObject({ status: 401 });
    expect(err.kind === "error" && err.message).toBe(
      "The server answered 401 Unauthorized instead of switching to WebSocket.",
    );
    await waitFor(events, (e) => e.kind === "close" && e.connectionId === rejected);

    const refused = newId();
    ws.connect({ connectionId: refused, request: wsRequest({ url: "ws://127.0.0.1:1/" }) });
    const e2 = await waitFor(events, (e) => e.kind === "error" && e.connectionId === refused);
    expect(e2.kind === "error" && e2.message).toMatch(/refused/);
    await waitFor(events, (e) => e.kind === "close" && e.connectionId === refused);
    expect(ws.size).toBe(0);
  });

  it("refuses URLs that aren't ws:// or wss://, and duplicate ids", async () => {
    const { ws } = await setup();
    expect(() =>
      ws.connect({ connectionId: newId(), request: wsRequest({ url: "http://example.com" }) }),
    ).toThrow(/ws:\/\/ or wss:\/\//);
    expect(() =>
      ws.connect({ connectionId: newId(), request: wsRequest({ url: "ws://exa mple" }) }),
    ).toThrow(/not valid/);
    const id = newId();
    ws.connect({ connectionId: id, request: wsRequest() });
    expect(() => ws.connect({ connectionId: id, request: wsRequest() })).toThrow(/already open/);
  });

  it("checks TLS unless turned off", async () => {
    const { ws, events } = await setup();
    const url = echo.httpsUrl.replace("https://", "wss://") + "/ws";
    const strict = newId();
    ws.connect({ connectionId: strict, request: wsRequest({ url }) });
    const err = await waitFor(events, (e) => e.kind === "error" && e.connectionId === strict);
    expect(err.kind === "error" && err.message).toMatch(/certificate/);

    const relaxed = newId();
    ws.connect({
      connectionId: relaxed,
      request: wsRequest({
        url,
        settings: { timeoutMs: 5_000, followRedirects: true, maxRedirects: 5, verifyTls: false },
      }),
    });
    await waitFor(events, (e) => e.kind === "open" && e.connectionId === relaxed);
  });

  it("stops a connection that is still opening without reporting an error", async () => {
    const { ws, events } = await setup();
    const id = newId();
    ws.connect({ connectionId: id, request: wsRequest() });
    ws.close({ connectionId: id });
    const closed = await waitFor(events, (e) => e.kind === "close");
    expect(closed).toMatchObject({ byUser: true });
    expect(events.some((e) => e.kind === "error")).toBe(false);
  });
});
