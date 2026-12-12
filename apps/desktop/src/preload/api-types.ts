import type { Environment, ExecutionResult, Item, SendRequestInput } from "@dispatch/shared";
import type { EventName } from "../common/ipc";
import type {
  CreateItemInput,
  EnvironmentsState,
  ExportInput,
  GraphqlSchemaResult,
  HistoryEntry,
  HistoryListInput,
  HistorySummary,
  ImportOutcome,
  MoveItemInput,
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
    /** Send the introspection query and cache the schema for the request's URL. */
    fetchSchema: (input: SendRequestInput) => Promise<GraphqlSchemaResult>;
    cachedSchema: (url: string) => Promise<GraphqlSchemaResult | null>;
  };
  items: {
    list: () => Promise<Item[]>;
    get: (id: string) => Promise<Item | null>;
    save: (item: Item) => Promise<Item>;
    createCollection: (name: string) => Promise<Item>;
    create: (input: CreateItemInput) => Promise<Item>;
    move: (input: MoveItemInput) => Promise<Item>;
    /** Delete an item and everything under it. Returns how many items were removed. */
    delete: (id: string) => Promise<number>;
    duplicate: (id: string) => Promise<Item>;
  };
  environments: {
    state: () => Promise<EnvironmentsState>;
    create: (name: string) => Promise<Environment>;
    save: (env: Environment) => Promise<Environment>;
    delete: (id: string) => Promise<void>;
    setActive: (id: string | null) => Promise<void>;
  };
  importExport: {
    /** Ask for a Postman or Dispatch file and import it. Null if the user cancels. */
    importFile: () => Promise<ImportOutcome | null>;
    /** Import a pasted cURL command or collection JSON. */
    importText: (text: string) => Promise<ImportOutcome>;
    /** Ask where to save and export a collection. False if the user cancels. */
    exportCollection: (input: ExportInput) => Promise<boolean>;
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
