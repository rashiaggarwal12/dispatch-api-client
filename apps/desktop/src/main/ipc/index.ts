import { z } from "zod";
import { CancelRequestInputSchema, SendRequestInputSchema } from "@dispatch/shared";
import { IPC } from "../../common/ipc";
import {
  CreateCollectionInputSchema,
  HistoryListInputSchema,
  IdInputSchema,
  SaveBodyInputSchema,
  SaveItemInputSchema,
  SessionSchema,
  type PickedFile,
  type Session,
} from "../../common/schemas";
import type { HttpEngine } from "../http/engine";
import { maskForHistory } from "../http/record";
import type { LocalStore } from "../store";
import type { ValidatedRegistrar } from "./validated";

export const SESSION_KEY = "session";

/** Native dialogs, behind an interface so handlers can be tested without Electron. */
export type Dialogs = {
  pickFile: () => Promise<PickedFile | null>;
  saveFile: (suggestedName: string, data: Buffer) => Promise<boolean>;
};

export type IpcDeps = {
  engine: HttpEngine;
  store: LocalStore;
  dialogs: Dialogs;
  appInfo: { version: string; platform: string };
  logger?: { warn: (...args: unknown[]) => void };
};

const EMPTY_SESSION: Session = { tabs: [], activeTabId: null };

export function registerIpcHandlers(handle: ValidatedRegistrar, deps: IpcDeps): void {
  const { engine, store, dialogs } = deps;

  handle(IPC.appInfo, z.undefined(), () => deps.appInfo);

  handle(IPC.httpSend, SendRequestInputSchema, async (input) => {
    const parentAuths = input.itemId ? store.items.parentAuths(input.itemId) : [];
    const result = await engine.execute(input.executionId, input.request, { parentAuths });
    if (!result.cancelled) {
      try {
        const masked = maskForHistory(input.request, result, parentAuths);
        store.history.add(masked.request, masked.result);
      } catch (err) {
        // A failed history write must not hide the response from the user.
        deps.logger?.warn("history: could not save entry", (err as Error).name);
      }
    }
    return result;
  });
  handle(IPC.httpCancel, CancelRequestInputSchema, (input) => engine.cancel(input.executionId));

  handle(IPC.itemsList, z.undefined(), () => store.items.list());
  handle(IPC.itemsGet, IdInputSchema, (input) => store.items.get(input.id) ?? null);
  handle(IPC.itemsSave, SaveItemInputSchema, (item) => store.items.save(item));
  handle(IPC.itemsCreateCollection, CreateCollectionInputSchema, (input) =>
    store.items.createCollection(input.name),
  );

  handle(IPC.historyList, HistoryListInputSchema, (input) => store.history.list(input));
  handle(IPC.historyGet, IdInputSchema, (input) => store.history.get(input.id) ?? null);
  handle(IPC.historyClear, z.undefined(), () => store.history.clear());

  handle(IPC.settingsGetSession, z.undefined(), () => {
    const parsed = SessionSchema.safeParse(store.kv.get(SESSION_KEY));
    return parsed.success ? parsed.data : EMPTY_SESSION;
  });
  handle(IPC.settingsSaveSession, SessionSchema, (session) => store.kv.set(SESSION_KEY, session));

  handle(IPC.dialogPickFile, z.undefined(), () => dialogs.pickFile());
  handle(IPC.dialogSaveBody, SaveBodyInputSchema, (input) =>
    dialogs.saveFile(input.suggestedName, Buffer.from(input.bodyBase64, "base64")),
  );
}
