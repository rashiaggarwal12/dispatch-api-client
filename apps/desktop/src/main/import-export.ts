import {
  CurlParseError,
  exportDispatch,
  exportPostman,
  ImportError,
  importDispatch,
  importPostman,
  isDispatchExport,
  looksLikeCurl,
  parseCurl,
} from "@dispatch/shared";
import type { ExportInput, ImportOutcome } from "../common/schemas";
import type { Dialogs } from "./ipc";
import type { LocalStore } from "./store";

/** Thrown for problems the user should read, e.g. a file that isn't a collection. */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

function importJson(store: LocalStore, text: string, workspaceId: string | null): ImportOutcome {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new UserFacingError("This isn't valid JSON, or a cURL command.");
  }
  try {
    const result = isDispatchExport(json) ? importDispatch(json) : importPostman(json);
    const collection = store.items.importTree(result.items, workspaceId);
    return { kind: "collection", collection, report: result.report };
  } catch (err) {
    if (err instanceof ImportError) throw new UserFacingError(err.message);
    throw err;
  }
}

/**
 * Import pasted text: a cURL command becomes a request, JSON becomes a collection in
 * `workspaceId` (null = Personal).
 */
export function importText(
  store: LocalStore,
  text: string,
  workspaceId: string | null = null,
): ImportOutcome {
  if (looksLikeCurl(text)) {
    try {
      const { request, warnings } = parseCurl(text);
      return { kind: "request", request, warnings };
    } catch (err) {
      if (err instanceof CurlParseError) throw new UserFacingError(err.message);
      throw err;
    }
  }
  return importJson(store, text, workspaceId);
}

/** Ask for a Postman or Dispatch JSON file and import it as a new collection. */
export async function importFile(
  store: LocalStore,
  dialogs: Dialogs,
  workspaceId: string | null = null,
): Promise<ImportOutcome | null> {
  const file = await dialogs.openText();
  if (!file) return null;
  return importJson(store, file.text, workspaceId);
}

function fileName(name: string, suffix: string): string {
  const safe =
    [...name]
      .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? "_" : ch))
      .join("")
      .trim() || "collection";
  return `${safe}${suffix}`;
}

/** Export a collection as Dispatch or Postman v2.1 JSON to a file the user picks. */
export async function exportCollection(
  store: LocalStore,
  dialogs: Dialogs,
  input: ExportInput,
): Promise<boolean> {
  const collection = store.items.get(input.collectionId);
  if (!collection || collection.deleted || collection.kind !== "collection") {
    throw new UserFacingError("That collection doesn't exist.");
  }
  const items = store.items.subtree(collection.id);
  const doc =
    input.format === "dispatch"
      ? exportDispatch(collection.id, items)
      : exportPostman(collection.id, items);
  const suffix = input.format === "dispatch" ? ".dispatch.json" : ".postman_collection.json";
  return dialogs.saveText(fileName(collection.name, suffix), JSON.stringify(doc, null, 2));
}
