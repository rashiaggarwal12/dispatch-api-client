import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import {
  newId,
  newRequestDef,
  type ExecutionResult,
  type HttpMethod,
  type RequestDef,
} from "@dispatch/shared";

type ExecutionState = {
  request: RequestDef;
  runningId: string | null;
  result: ExecutionResult | null;
  /** Failure of the IPC call itself (not of the HTTP request). */
  bridgeError: string | null;
  setMethod: (method: HttpMethod) => void;
  setUrl: (url: string) => void;
  setBodyText: (text: string) => void;
  send: () => Promise<void>;
  cancel: () => Promise<void>;
};

export const useExecutionStore = create<ExecutionState>()(
  immer((set, get) => ({
    request: newRequestDef(),
    runningId: null,
    result: null,
    bridgeError: null,
    setMethod: (method) =>
      set((s) => {
        s.request.method = method;
      }),
    setUrl: (url) =>
      set((s) => {
        s.request.url = url;
      }),
    setBodyText: (text) =>
      set((s) => {
        s.request.body = text.trim() === "" ? { type: "none" } : { type: "json", text };
      }),
    send: async () => {
      if (get().runningId) return;
      const executionId = newId();
      set((s) => {
        s.runningId = executionId;
        s.bridgeError = null;
      });
      try {
        const result = await window.api.http.send({ executionId, request: get().request });
        set((s) => {
          if (s.runningId === executionId) s.result = result;
        });
      } catch (err) {
        set((s) => {
          s.bridgeError = err instanceof Error ? err.message : String(err);
        });
      } finally {
        set((s) => {
          if (s.runningId === executionId) s.runningId = null;
        });
      }
    },
    cancel: async () => {
      const id = get().runningId;
      if (id) await window.api.http.cancel(id);
    },
  })),
);
