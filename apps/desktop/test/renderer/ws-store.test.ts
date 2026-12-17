import { beforeEach, describe, expect, it } from "vitest";
import { newRequestDef } from "@dispatch/shared";
import type { WsEvent } from "../../src/common/websocket";
import {
  composedMessage,
  EMPTY_WS,
  MAX_LOG_ENTRIES,
  useWsStore,
} from "../../src/renderer/src/store/useWsStore";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function message(connectionId: string, i: number): WsEvent {
  return {
    connectionId,
    kind: "message",
    at: i,
    direction: "in",
    binary: false,
    text: `m${i}`,
    size: 2,
    truncated: false,
  };
}

beforeEach(() => {
  useWsStore.setState({
    byTab: {
      tab1: { ...EMPTY_WS, connectionId: A, state: "connecting" },
      tab2: { ...EMPTY_WS, connectionId: B, state: "open" },
    },
  });
});

describe("useWsStore.apply", () => {
  it("routes events to their tab and follows the connection state", () => {
    const { apply } = useWsStore.getState();
    apply([
      { connectionId: A, kind: "open", at: 1, url: "ws://x", protocol: "", handshake: null },
      message(A, 2),
      message(B, 3),
    ]);
    const { tab1, tab2 } = useWsStore.getState().byTab;
    expect(tab1?.state).toBe("open");
    expect(tab1?.log.map((e) => e.kind)).toEqual(["open", "message"]);
    expect(tab2?.log).toHaveLength(1);

    apply([{ connectionId: A, kind: "close", at: 4, code: 1000, reason: "", byUser: true }]);
    expect(useWsStore.getState().byTab.tab1?.state).toBe("closed");
    // Events for a connection no tab knows about are ignored.
    apply([message("33333333-3333-4333-8333-333333333333", 5)]);
    expect(useWsStore.getState().byTab.tab1?.log).toHaveLength(3);
  });

  it("keeps the log bounded and counts what it dropped", () => {
    const { apply } = useWsStore.getState();
    apply(Array.from({ length: MAX_LOG_ENTRIES + 250 }, (_, i) => message(B, i)));
    const tab2 = useWsStore.getState().byTab.tab2!;
    expect(tab2.log).toHaveLength(MAX_LOG_ENTRIES);
    expect(tab2.dropped).toBe(250);
    expect(tab2.log[0]).toMatchObject({ text: "m250" });
    // Ids stay unique, so React can key on them.
    expect(new Set(tab2.log.map((e) => e.id)).size).toBe(MAX_LOG_ENTRIES);
    useWsStore.getState().clear("tab2");
    expect(useWsStore.getState().byTab.tab2).toMatchObject({ log: [], dropped: 0 });
  });
});

describe("composedMessage", () => {
  it("reads the message from a text or JSON body", () => {
    expect(composedMessage(newRequestDef({ body: { type: "text", text: "hi" } }))).toBe("hi");
    expect(composedMessage(newRequestDef({ body: { type: "json", text: "{}" } }))).toBe("{}");
    expect(composedMessage(newRequestDef())).toBe("");
  });
});
