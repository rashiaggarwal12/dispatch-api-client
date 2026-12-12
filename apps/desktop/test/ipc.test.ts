import { describe, expect, it, vi } from "vitest";
import { newId, newRequestDef } from "@dispatch/shared";
import { IPC, isEventName } from "../src/common/ipc";
import { registerIpcHandlers } from "../src/main/ipc";
import { createRegistrar, IpcValidationError, type IpcEventLike } from "../src/main/ipc/validated";
import { HttpEngine } from "../src/main/http/engine";

type Listener = (event: IpcEventLike, ...args: unknown[]) => unknown;

function setup() {
  const handlers = new Map<string, Listener>();
  const logger = { warn: vi.fn() };
  const ipcMain = { handle: (ch: string, fn: Listener) => void handlers.set(ch, fn) };
  const handle = createRegistrar(ipcMain, {
    isTrustedSender: (url) => url === "app://trusted",
    logger,
  });
  const engine = new HttpEngine({ version: "0.0.0" });
  const execute = vi.spyOn(engine, "execute").mockResolvedValue({
    executionId: "x",
    ok: true,
    request: { method: "GET", url: "", headers: [] },
    assertions: [],
    unresolvedVariables: [],
  });
  registerIpcHandlers(handle, { engine, appInfo: { version: "0.0.0", platform: "test" } });
  const invoke = (ch: string, payload: unknown, url = "app://trusted") =>
    Promise.resolve(handlers.get(ch)!({ senderFrame: { url } }, payload));
  return { invoke, logger, execute, handlers };
}

describe("IPC validation", () => {
  it("registers every channel", () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual(Object.values(IPC).sort());
  });

  it("passes valid input to the handler", async () => {
    const { invoke, execute } = setup();
    const input = { executionId: newId(), request: newRequestDef({ url: "http://x.dev" }) };
    await expect(invoke(IPC.httpSend, input)).resolves.toMatchObject({ ok: true });
    expect(execute).toHaveBeenCalledWith(input.executionId, input.request);
  });

  it.each([
    ["no payload", undefined],
    ["a string", "GET http://x"],
    ["a bad execution id", { executionId: "1", request: newRequestDef() }],
    ["a bad method", { executionId: newId(), request: { ...newRequestDef(), method: "HACK" } }],
    ["a missing request", { executionId: newId() }],
  ])("rejects %s and logs without the payload", async (_name, payload) => {
    const { invoke, logger, execute } = setup();
    await expect(invoke(IPC.httpSend, payload)).rejects.toBeInstanceOf(IpcValidationError);
    expect(execute).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(logger.warn.mock.calls);
    expect(logged).not.toContain("HACK");
    expect(logged).not.toContain("GET http://x");
  });

  it("rejects bad cancel input", async () => {
    const { invoke } = setup();
    await expect(invoke(IPC.httpCancel, { executionId: 42 })).rejects.toBeInstanceOf(
      IpcValidationError,
    );
    await expect(invoke(IPC.httpCancel, { executionId: newId() })).resolves.toBe(false);
  });

  it("refuses calls from untrusted frames", async () => {
    const { invoke, execute } = setup();
    const input = { executionId: newId(), request: newRequestDef() };
    await expect(invoke(IPC.httpSend, input, "https://evil.example")).rejects.toThrow(
      "Untrusted sender",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("only knows the fixed event names", () => {
    expect(isEventName("sync:status")).toBe(true);
    expect(isEventName("http:send")).toBe(false);
    expect(isEventName(5)).toBe(false);
  });
});
