import type { ExecutionResult, Item, SendRequestInput } from "@dispatch/shared";
import type { EventName } from "../common/ipc";
import type {
  HistoryEntry,
  HistoryListInput,
  HistorySummary,
  PickedFile,
  Session,
} from "../common/schemas";

export type AppInfo = { version: string; platform: string };

/** The typed bridge exposed on `window.api` by the preload script. */
export type DispatchApi = {
  app: {
    info: () => Promise<AppInfo>;
  };
  http: {
    send: (input: SendRequestInput) => Promise<ExecutionResult>;
    cancel: (executionId: string) => Promise<boolean>;
  };
  items: {
    list: () => Promise<Item[]>;
    get: (id: string) => Promise<Item | null>;
    save: (item: Item) => Promise<Item>;
    createCollection: (name: string) => Promise<Item>;
  };
  history: {
    list: (input?: HistoryListInput) => Promise<HistorySummary[]>;
    get: (id: string) => Promise<HistoryEntry | null>;
    clear: () => Promise<void>;
  };
  settings: {
    getSession: () => Promise<Session>;
    saveSession: (session: Session) => Promise<void>;
  };
  dialog: {
    /** Ask the user for a file (for multipart fields). Returns null if they cancel. */
    pickFile: () => Promise<PickedFile | null>;
    /** Ask where to save a response body and write it. Returns false if they cancel. */
    saveBody: (suggestedName: string, bodyBase64: string) => Promise<boolean>;
  };
  /** Subscribe to a main-process event. Returns an unsubscribe function. */
  on: (event: EventName, cb: (payload: unknown) => void) => () => void;
};
