import { create } from "zustand";
import { newId, type RequestDef } from "@dispatch/shared";
import { WS_EVENTS, type WsEvent, type WsHandshake } from "../../../common/websocket";
import { errorMessage } from "../lib/errors";
import { useTabsStore } from "./useTabsStore";

/** The log keeps this many entries per tab; older ones are dropped. */
export const MAX_LOG_ENTRIES = 2_000;

export type WsState = "idle" | "connecting" | "open" | "closing" | "closed";

export type WsLogEntry = {
  id: number;
  at: number;
} & (
  | {
      kind: "message";
      direction: "in" | "out";
      binary: boolean;
      text?: string;
      base64?: string;
      size: number;
      truncated: boolean;
    }
  | { kind: "open"; url: string; protocol: string; handshake: WsHandshake | null }
  | { kind: "close"; code: number; reason: string; byUser: boolean }
  | { kind: "error"; message: string; status?: number }
);

export type TabWs = {
  connectionId: string | null;
  state: WsState;
  log: WsLogEntry[];
  /** Entries dropped from the start of the log to keep it bounded. */
  dropped: number;
};

type WsStore = {
  byTab: Record<string, TabWs>;
  connect: (tabId: string) => Promise<void>;
  disconnect: (tabId: string) => Promise<void>;
  /** Connect when closed, disconnect when open or opening. */
  toggle: (tabId: string) => Promise<void>;
  /** Ctrl+Enter: connect when closed, send the composed message when open. */
  primary: (tabId: string) => Promise<void>;
  send: (tabId: string, text: string) => Promise<void>;
  clear: (tabId: string) => void;
  /** The tab was closed: drop its connection and log. */
  forget: (tabId: string) => void;
  /** Apply a batch of events from main. */
  apply: (events: WsEvent[]) => void;
};

/** The message being written in a WebSocket tab, kept in the request's text or JSON body. */
export function composedMessage(def: RequestDef): string {
  return def.body.type === "json" || def.body.type === "text" ? def.body.text : "";
}

export const EMPTY_WS: TabWs = { connectionId: null, state: "idle", log: [], dropped: 0 };

let nextEntryId = 1;

function append(ws: TabWs, entries: WsLogEntry[]): Pick<TabWs, "log" | "dropped"> {
  const log = [...ws.log, ...entries];
  const over = log.length - MAX_LOG_ENTRIES;
  return over > 0
    ? { log: log.slice(over), dropped: ws.dropped + over }
    : { log, dropped: ws.dropped };
}

function toEntry(e: WsEvent): WsLogEntry {
  const id = nextEntryId++;
  switch (e.kind) {
    case "message":
      return {
        id,
        at: e.at,
        kind: "message",
        direction: e.direction,
        binary: e.binary,
        ...(e.text !== undefined ? { text: e.text } : {}),
        ...(e.base64 !== undefined ? { base64: e.base64 } : {}),
        size: e.size,
        truncated: e.truncated,
      };
    case "open":
      return {
        id,
        at: e.at,
        kind: "open",
        url: e.url,
        protocol: e.protocol,
        handshake: e.handshake,
      };
    case "close":
      return { id, at: e.at, kind: "close", code: e.code, reason: e.reason, byUser: e.byUser };
    case "error":
      return {
        id,
        at: e.at,
        kind: "error",
        message: e.message,
        ...(e.status !== undefined ? { status: e.status } : {}),
      };
  }
}

export const useWsStore = create<WsStore>()((set, get) => {
  const update = (tabId: string, fn: (ws: TabWs) => Partial<TabWs>): void =>
    set((s) => {
      const ws = s.byTab[tabId] ?? EMPTY_WS;
      return { byTab: { ...s.byTab, [tabId]: { ...ws, ...fn(ws) } } };
    });
  const local = (tabId: string, entry: Omit<Extract<WsLogEntry, { kind: "error" }>, "id">): void =>
    update(tabId, (ws) => ({ ...append(ws, [{ ...entry, id: nextEntryId++ }]) }));

  return {
    byTab: {},

    connect: async (tabId) => {
      const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId);
      const current = get().byTab[tabId];
      if (!tab || current?.state === "connecting" || current?.state === "open") return;
      const connectionId = newId();
      update(tabId, () => ({ connectionId, state: "connecting" }));
      try {
        await window.api.ws.connect({ connectionId, request: tab.draft, itemId: tab.itemId });
      } catch (err) {
        update(tabId, () => ({ connectionId: null, state: "closed" }));
        local(tabId, { kind: "error", at: Date.now(), message: errorMessage(err) });
      }
    },

    disconnect: async (tabId) => {
      const ws = get().byTab[tabId];
      if (!ws?.connectionId || (ws.state !== "open" && ws.state !== "connecting")) return;
      update(tabId, () => ({ state: "closing" }));
      await window.api.ws.close({ connectionId: ws.connectionId });
    },

    toggle: async (tabId) => {
      const state = get().byTab[tabId]?.state ?? "idle";
      if (state === "open" || state === "connecting") await get().disconnect(tabId);
      else if (state !== "closing") await get().connect(tabId);
    },

    primary: async (tabId) => {
      const state = get().byTab[tabId]?.state ?? "idle";
      if (state === "open") {
        const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId);
        const text = tab ? composedMessage(tab.draft) : "";
        if (text !== "") await get().send(tabId, text);
      } else if (state === "idle" || state === "closed") {
        await get().connect(tabId);
      }
    },

    send: async (tabId, text) => {
      const ws = get().byTab[tabId];
      if (!ws?.connectionId || ws.state !== "open") return;
      try {
        await window.api.ws.send({ connectionId: ws.connectionId, text });
      } catch (err) {
        local(tabId, { kind: "error", at: Date.now(), message: errorMessage(err) });
      }
    },

    clear: (tabId) => update(tabId, () => ({ log: [], dropped: 0 })),

    forget: (tabId) => {
      const ws = get().byTab[tabId];
      if (ws?.connectionId && (ws.state === "open" || ws.state === "connecting")) {
        void window.api.ws.close({ connectionId: ws.connectionId }).catch(() => undefined);
      }
      set((s) => ({
        byTab: Object.fromEntries(Object.entries(s.byTab).filter(([id]) => id !== tabId)),
      }));
    },

    apply: (events) => {
      const byConnection = new Map<string, WsEvent[]>();
      for (const e of events) {
        const list = byConnection.get(e.connectionId) ?? [];
        list.push(e);
        byConnection.set(e.connectionId, list);
      }
      set((s) => {
        const byTab = { ...s.byTab };
        for (const [tabId, ws] of Object.entries(s.byTab)) {
          const mine = ws.connectionId ? byConnection.get(ws.connectionId) : undefined;
          if (!mine) continue;
          let state = ws.state;
          for (const e of mine) {
            if (e.kind === "open") state = "open";
            else if (e.kind === "close") state = "closed";
          }
          byTab[tabId] = { ...ws, state, ...append(ws, mine.map(toEntry)) };
        }
        return { byTab };
      });
    },
  };
});

/** Listen for WebSocket events from main. Returns the unsubscribe function. */
export function startWebSockets(): () => void {
  return window.api.on(WS_EVENTS, (payload) => {
    if (Array.isArray(payload)) useWsStore.getState().apply(payload as WsEvent[]);
  });
}

export function useTabWs(tabId: string): TabWs {
  return useWsStore((s) => s.byTab[tabId] ?? EMPTY_WS);
}
