import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Dialogs } from "../src/main/ipc";
import {
  exportCollection,
  importFile,
  importText,
  UserFacingError,
} from "../src/main/import-export";
import { openLocalStore } from "../src/main/store";

const petstore = readFileSync(
  join(__dirname, "../../../tests/fixtures/postman/petstore.postman_collection.json"),
  "utf8",
);

function dialogs(text: string | null): Dialogs & { saved: string[] } {
  const saved: string[] = [];
  return {
    saved,
    pickFile: vi.fn(async () => null),
    saveFile: vi.fn(async () => true),
    openText: vi.fn(async () => (text === null ? null : { name: "c.json", text })),
    saveText: vi.fn(async (_name: string, t: string) => {
      saved.push(t);
      return true;
    }),
  };
}

describe("import and export", () => {
  it("imports a Postman file and exports it back in both formats", async () => {
    const store = await openLocalStore(null);
    const d = dialogs(petstore);
    const outcome = await importFile(store, d);
    expect(outcome?.kind).toBe("collection");
    if (outcome?.kind !== "collection") return;
    expect(outcome.report.requests).toBe(9);
    expect(store.items.subtree(outcome.collection.id).length).toBe(12);

    await expect(
      exportCollection(store, d, { collectionId: outcome.collection.id, format: "postman" }),
    ).resolves.toBe(true);
    expect(d.saveText).toHaveBeenLastCalledWith(
      expect.stringMatching(/\.postman_collection\.json$/),
      expect.any(String),
    );
    await exportCollection(store, d, { collectionId: outcome.collection.id, format: "dispatch" });
    const dispatchDoc = d.saved[1]!;
    expect(JSON.parse(dispatchDoc)).toMatchObject({ dispatchVersion: 1 });

    // A Dispatch export imports again as a separate collection.
    const again = importText(store, dispatchDoc);
    expect(again.kind).toBe("collection");
    expect(store.items.children(null)).toHaveLength(2);

    // And the Postman export imports with the same number of requests.
    const roundTrip = importText(store, d.saved[0]!);
    expect(roundTrip.kind === "collection" && roundTrip.report.requests).toBe(9);
  });

  it("turns a cURL command into a request without saving anything", async () => {
    const store = await openLocalStore(null);
    const out = importText(store, "curl -X POST https://api.example.test/u -d 'a=1'");
    expect(out).toMatchObject({ kind: "request", request: { method: "POST" } });
    expect(store.items.list()).toEqual([]);
  });

  it("reports readable errors", async () => {
    const store = await openLocalStore(null);
    expect(() => importText(store, "{nope")).toThrow(UserFacingError);
    expect(() => importText(store, '{"hello": 1}')).toThrow(UserFacingError);
    expect(() => importText(store, "curl")).toThrow(UserFacingError);
    await expect(importFile(store, dialogs(null))).resolves.toBeNull();
    await expect(
      exportCollection(store, dialogs(null), {
        collectionId: "6f1c7b0e-3a9e-4f7e-9a51-0b8d3c1e2f40",
        format: "dispatch",
      }),
    ).rejects.toThrow(/doesn't exist/);
  });
});
