import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import { newId, type ExecutionResult } from "@dispatch/shared";
import { useEnvStore } from "./useEnvStore";
import { useHistoryStore } from "./useHistoryStore";
import { useTabsStore } from "./useTabsStore";
import { useWsStore } from "./useWsStore";

type TabExecution = {
  runningId: string | null;
  result: ExecutionResult | null;
  /** Failure of the IPC call itself (not of the HTTP request). */
  bridgeError: string | null;
  /** The result came from history rather than a live send. */
  fromHistory?: boolean;
};

type ExecutionState = {
  byTab: Record<string, TabExecution>;
  send: (tabId: string) => Promise<void>;
  cancel: (tabId: string) => Promise<void>;
  showResult: (tabId: string, result: ExecutionResult, fromHistory?: boolean) => void;
  forget: (tabId: string) => void;
};

const EMPTY: TabExecution = { runningId: null, result: null, bridgeError: null };

export const useExecutionStore = create<ExecutionState>()(
  immer((set, get) => ({
    byTab: {},

    send: async (tabId) => {
      const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId);
      if (!tab || get().byTab[tabId]?.runningId) return;
      // Send (Ctrl+Enter) on a WebSocket tab connects it, or sends the message when connected.
      if (tab.draft.protocol === "websocket") {
        await useWsStore.getState().primary(tabId);
        return;
      }
      const executionId = newId();
      set((s) => {
        s.byTab[tabId] = {
          ...(s.byTab[tabId] ?? EMPTY),
          runningId: executionId,
          bridgeError: null,
        };
      });
      try {
        const result = await window.api.http.send({
          executionId,
          request: tab.draft,
          itemId: tab.itemId,
        });
        // Captured values changed an environment: show them in the editor and the URL bar.
        if (result.captures?.some((c) => c.saved)) void useEnvStore.getState().load();
        set((s) => {
          const ex = s.byTab[tabId];
          if (ex?.runningId === executionId) {
            ex.result = result;
            ex.fromHistory = false;
          }
        });
      } catch (err) {
        set((s) => {
          const ex = s.byTab[tabId];
          if (ex) ex.bridgeError = err instanceof Error ? err.message : String(err);
        });
      } finally {
        set((s) => {
          const ex = s.byTab[tabId];
          if (ex?.runningId === executionId) ex.runningId = null;
        });
        void useHistoryStore.getState().load();
      }
    },

    cancel: async (tabId) => {
      const id = get().byTab[tabId]?.runningId;
      if (id) await window.api.http.cancel(id);
    },

    showResult: (tabId, result, fromHistory = false) =>
      set((s) => {
        s.byTab[tabId] = { ...EMPTY, result, fromHistory };
      }),

    forget: (tabId) =>
      set((s) => {
        s.byTab = Object.fromEntries(Object.entries(s.byTab).filter(([id]) => id !== tabId));
      }),
  })),
);

export function useTabExecution(tabId: string | null | undefined): TabExecution {
  return useExecutionStore((s) => (tabId ? s.byTab[tabId] : undefined) ?? EMPTY);
}
