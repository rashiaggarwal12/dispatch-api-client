import type { Environment, ExecutionResult, Item, SendRequestInput } from "@dispatch/shared";
import type { EventName } from "../common/ipc";
import type { WsCloseInput, WsConnectInput, WsSendInput } from "../common/websocket";
import type { AppSettings, SettingsUpdate } from "../common/settings";
import type {
  CloudState,
  InviteInfo,
  InviteResult,
  Role,
  SyncStatus,
  WorkspaceOverview,
} from "../common/cloud";
import type {
  CreateItemInput,
  EnvironmentsState,
  ExportInput,
  ExportRunReportInput,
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
    /** The version of a downloaded update waiting for a restart, if any. */
    pendingUpdate: () => Promise<string | null>;
    /** Restart into the downloaded update. */
    installUpdate: () => Promise<void>;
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
    get: () => Promise<AppSettings>;
    /** Change some settings; returns all of them. */
    update: (update: SettingsUpdate) => Promise<AppSettings>;
  };
  auth: {
    signIn: (email: string, password: string) => Promise<CloudState>;
    /** Create an account; if email confirmation is on, the user signs in after confirming. */
    signUp: (email: string, password: string) => Promise<{ needsConfirmation: boolean }>;
    sendCode: (email: string) => Promise<void>;
    verifyCode: (email: string, code: string) => Promise<CloudState>;
    signOut: () => Promise<CloudState>;
  };
  workspaces: {
    state: () => Promise<CloudState>;
    refresh: () => Promise<CloudState>;
    /** Show a workspace's collections and environments (null = Personal). */
    setActive: (id: string | null) => Promise<CloudState>;
    create: (name: string) => Promise<CloudState>;
    rename: (id: string, name: string) => Promise<CloudState>;
    delete: (id: string) => Promise<CloudState>;
    invite: (input: {
      workspaceId: string;
      email: string;
      role: "editor" | "viewer";
    }) => Promise<InviteInfo>;
    /** Join with a `dispatch://invite/…` link. */
    acceptInvite: (link: string) => Promise<InviteResult>;
    setRole: (input: { workspaceId: string; userId: string; role: Role }) => Promise<void>;
    removeMember: (input: { workspaceId: string; userId: string }) => Promise<CloudState>;
    /** Members, activity and stats, loaded through GraphQL. */
    overview: (id: string) => Promise<WorkspaceOverview>;
    /** Move a Personal collection into a workspace. */
    moveCollection: (input: { collectionId: string; workspaceId: string }) => Promise<void>;
  };
  sync: {
    status: () => Promise<SyncStatus>;
    now: () => Promise<void>;
  };
  dialog: {
    /** Ask the user for a file (for multipart fields). Returns null if they cancel. */
    pickFile: () => Promise<PickedFile | null>;
    /** Ask where to save a response body and write it. Returns false if they cancel. */
    saveBody: (suggestedName: string, bodyBase64: string) => Promise<boolean>;
  };
  runner: {
    /** Ask where to save a collection run report and write it. False if the user cancels. */
    exportReport: (input: ExportRunReportInput) => Promise<boolean>;
  };
  ws: {
    /** Open a connection; its activity arrives as `ws:events`. */
    connect: (input: WsConnectInput) => Promise<void>;
    send: (input: WsSendInput) => Promise<void>;
    close: (input: WsCloseInput) => Promise<void>;
  };
  /** Subscribe to a main-process event. Returns an unsubscribe function. */
  on: (event: EventName, cb: (payload: unknown) => void) => () => void;
};
