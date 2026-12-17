import { describe, expect, it } from "vitest";
import {
  exportDispatch,
  exportPostman,
  importDispatch,
  importPostman,
  ImportError,
  isDispatchExport,
  newRequestDef,
  type Item,
} from "../src/index.js";
import { fixture } from "./fixtures.js";

/** Strip ids and timestamps so two imports can be compared structurally. */
function shape(items: Item[]): unknown {
  const byId = new Map(items.map((i) => [i.id, i]));
  const pathOf = (i: Item): string =>
    i.parentId ? `${pathOf(byId.get(i.parentId)!)}/${i.name}` : i.name;
  const clean = (rows: { id: string }[] | undefined) => rows?.map(({ id: _id, ...rest }) => rest);
  return items
    .map((i) => ({
      path: pathOf(i),
      kind: i.kind,
      sortOrder: i.sortOrder,
      auth: i.auth,
      variables: clean(i.variables),
      description: i.description,
      request: i.request && {
        ...i.request,
        params: clean(i.request.params),
        headers: clean(i.request.headers),
        body:
          i.request.body.type === "form-urlencoded" || i.request.body.type === "multipart"
            ? { ...i.request.body, fields: clean(i.request.body.fields) }
            : i.request.body,
      },
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

describe("importPostman", () => {
  const { items, report } = importPostman(fixture("postman/petstore.postman_collection.json"));
  const byName = (name: string) => items.find((i) => i.name === name)!;

  it("creates the collection, folders and requests", () => {
    expect(report).toMatchObject({ collectionName: "Petstore", requests: 9, folders: 2 });
    expect(items[0]).toMatchObject({ kind: "collection", parentId: null, name: "Petstore" });
    expect(byName("Pets").parentId).toBe(items[0]!.id);
    expect(byName("List pets").parentId).toBe(byName("Pets").id);
    expect(byName("Pets").description).toBe("Pet endpoints");
    expect(items[0]!.description).toBe("Sample API for import tests");
  });

  it("imports collection auth and variables", () => {
    expect(items[0]!.auth).toEqual({ type: "bearer", token: "{{token}}" });
    expect(items[0]!.variables!.map((v) => [v.key, v.value, v.enabled])).toEqual([
      ["baseUrl", "https://petstore.example.test/v2", true],
      ["unused", "x", false],
    ]);
  });

  it("imports headers, query params and disabled rows", () => {
    const r = byName("List pets").request!;
    expect(r.url).toBe("{{baseUrl}}/pets?limit=10&status=available");
    expect(r.params.map((p) => [p.key, p.value, p.enabled])).toEqual([
      ["limit", "10", true],
      ["status", "available", true],
      ["sort", "name", false],
    ]);
    expect(r.headers.map((h) => [h.key, h.enabled])).toEqual([
      ["Accept", true],
      ["X-Debug", false],
    ]);
    expect(r.auth).toEqual({ type: "inherit" });
  });

  it("imports every supported body type", () => {
    expect(byName("Create pet").request!.body).toEqual({
      type: "json",
      text: '{\n  "name": "Rex"\n}',
    });
    const mp = byName("Upload photo").request!.body;
    expect(
      mp.type === "multipart" && mp.fields.map((f) => [f.key, f.kind, f.value, f.filePath]),
    ).toEqual([
      ["caption", "text", "cute", undefined],
      ["file", "file", "rex.png", "/tmp/rex.png"],
    ]);
    const form = byName("Login").request!.body;
    expect(
      form.type === "form-urlencoded" && form.fields.map((f) => [f.key, f.value, f.enabled]),
    ).toEqual([
      ["grant_type", "password", true],
      ["scope", "read write", false],
    ]);
    expect(byName("GraphQL search").request!.body).toEqual({
      type: "graphql",
      query: "query { pets { id } }",
      variables: '{"n": 1}',
    });
    expect(byName("Plain text").request!.body).toEqual({ type: "text", text: "hello" });
    expect(byName("Binary upload").request!.body).toEqual({ type: "none" });
  });

  it("imports auth types and request settings", () => {
    expect(byName("Auth").auth).toEqual({ type: "none" });
    expect(byName("Login").request!.auth).toEqual({
      type: "basic",
      username: "admin",
      password: "{{password}}",
    });
    expect(byName("Key auth").request!.auth).toEqual({
      type: "apikey",
      key: "api_key",
      value: "{{apiKey}}",
      in: "query",
    });
    expect(byName("OAuth thing").request!.auth).toEqual({ type: "inherit" });
    expect(byName("Login").request!.settings).toMatchObject({
      followRedirects: false,
      verifyTls: false,
    });
  });

  it("lists everything it skipped", () => {
    expect(report.skipped).toEqual([
      "Petstore: scripts were skipped (Dispatch doesn't run scripts).",
      "Petstore / Pets / Create pet: scripts were skipped (Dispatch doesn't run scripts).",
      'Petstore / Auth / OAuth thing: "oauth2" auth isn\'t supported, so it was left out.',
      'Petstore / Binary upload: "file" bodies aren\'t supported, so the body was left out.',
    ]);
  });

  it("handles string requests and URLs built from parts", () => {
    const min = importPostman(fixture("postman/minimal.postman_collection.json"));
    const [, ping, built] = min.items;
    expect(ping!.request).toMatchObject({ method: "GET", url: "https://example.test/ping" });
    expect(built!.request).toMatchObject({
      method: "DELETE",
      url: "https://api.example.test:8443/items/42?force=true",
    });
    expect(min.items[0]!.auth).toEqual({ type: "none" });
  });

  it("rejects files that aren't v2.1 collections", () => {
    expect(() => importPostman({ hello: 1 })).toThrow(ImportError);
    expect(() =>
      importPostman({
        info: {
          name: "Old",
          schema: "https://schema.getpostman.com/json/collection/v1.0.0/collection.json",
        },
        item: [],
      }),
    ).toThrow("Only Postman Collection v2.1");
  });

  it("falls back for odd names, methods, auth shapes and descriptions", () => {
    const { items: odd, report: r } = importPostman({
      info: { name: "  ", description: { content: "From object" } },
      item: [
        {
          name: "",
          description: 5,
          request: {
            method: "TRACE",
            url: { host: "x.test" },
            body: { mode: "raw", raw: "" },
            header: [{ key: "A", value: 1, description: "num" }],
            auth: { type: "bearer", bearer: { token: "obj-style" } },
          },
        },
        {
          name: "Disabled body",
          request: { url: "x", body: { mode: "raw", raw: "x", disabled: true } },
        },
        { name: "No mode", request: { url: "x", body: {} } },
        { name: "Null auth", request: { url: "x", auth: null } },
      ],
    });
    expect(odd[0]!.name).toBe("Imported collection");
    expect(odd[0]!.description).toBe("From object");
    expect(odd[1]).toMatchObject({ name: "Untitled", description: "5" });
    expect(odd[1]!.request).toMatchObject({ method: "GET", url: "x.test", body: { type: "none" } });
    expect(odd[1]!.request!.headers[0]).toMatchObject({ key: "A", value: "1", description: "num" });
    expect(odd[1]!.request!.auth).toEqual({ type: "bearer", token: "obj-style" });
    expect(odd[2]!.request!.body).toEqual({ type: "none" });
    expect(odd[3]!.request!.body).toEqual({ type: "none" });
    expect(odd[4]!.request!.auth).toEqual({ type: "inherit" });
    expect(r.skipped).toEqual([
      " / Untitled: method TRACE isn't supported; GET was used.".replace(
        " / ",
        "Imported collection / ",
      ),
    ]);
  });
});

describe("Postman round trip", () => {
  it.each(["postman/petstore.postman_collection.json", "postman/minimal.postman_collection.json"])(
    "import → export → import keeps %s the same",
    (path) => {
      const first = importPostman(fixture(path));
      const exported = exportPostman(first.items[0]!.id, first.items);
      const second = importPostman(JSON.parse(JSON.stringify(exported)));
      expect(shape(second.items)).toEqual(shape(first.items));
      expect(exported["info"]).toMatchObject({ schema: expect.stringContaining("v2.1.0") });
    },
  );

  it("exports text bodies, settings and leaves deleted items out", () => {
    const first = importPostman(fixture("postman/minimal.postman_collection.json"));
    const [col, ping] = first.items;
    const items: Item[] = [
      col!,
      {
        ...ping!,
        request: newRequestDef({
          url: "x",
          body: { type: "text", text: "t" },
          settings: { timeoutMs: 1, followRedirects: true, maxRedirects: 3, verifyTls: true },
        }),
      },
      { ...ping!, id: "00000000-0000-4000-8000-00000000dead", name: "Gone", deleted: true },
      {
        ...ping!,
        id: "00000000-0000-4000-8000-0000000000aa",
        name: "No request",
        request: undefined,
      },
      // Postman v2.1 has no WebSocket requests, so this one is left out.
      {
        ...ping!,
        id: "00000000-0000-4000-8000-0000000000bb",
        name: "Socket",
        request: newRequestDef({ protocol: "websocket", url: "ws://x" }),
      },
    ];
    const out = exportPostman(col!.id, items) as {
      item: { name: string; protocolProfileBehavior?: unknown; request: { body?: unknown } }[];
    };
    expect(out.item.map((i) => i.name)).toEqual(["Ping", "No request"]);
    expect(out.item[0]!.protocolProfileBehavior).toEqual({ maxRedirects: 3 });
    expect(out.item[0]!.request.body).toEqual({
      mode: "raw",
      raw: "t",
      options: { raw: { language: "text" } },
    });
    expect(() => exportPostman("missing", items)).toThrow("Collection not found");
  });
});

describe("Dispatch format", () => {
  const { items } = importPostman(fixture("postman/petstore.postman_collection.json"));

  it("exports a versioned file and imports it with fresh ids", () => {
    const file = exportDispatch(items[0]!.id, [
      ...items,
      { ...items[1]!, id: "00000000-0000-4000-8000-00000000dead", deleted: true },
    ]);
    expect(file.dispatchVersion).toBe(1);
    expect(file.items).toHaveLength(items.length);
    expect(isDispatchExport(file)).toBe(true);
    expect(isDispatchExport({ info: {} })).toBe(false);
    const again = importDispatch(JSON.parse(JSON.stringify(file)));
    expect(shape(again.items)).toEqual(shape(items));
    expect(again.items.some((i) => items.some((o) => o.id === i.id))).toBe(false);
    expect(again.report).toMatchObject({
      collectionName: "Petstore",
      requests: 9,
      folders: 2,
      skipped: [],
    });
  });

  it("rejects bad files with clear messages", () => {
    expect(() => importDispatch({ dispatchVersion: 2, exportedAt: "", items: [] })).toThrow(
      "version 2",
    );
    expect(() => importDispatch({ nope: true })).toThrow("isn't a valid Dispatch export");
    const file = exportDispatch(items[0]!.id, items);
    expect(() => importDispatch({ ...file, items: file.items.slice(1) })).toThrow(
      "exactly one collection",
    );
    const orphan = {
      ...file,
      items: [
        file.items[0]!,
        { ...file.items[2]!, parentId: "00000000-0000-4000-8000-0000000000ff" },
      ],
    };
    expect(() => importDispatch(orphan)).toThrow("points to a parent");
    expect(() => exportDispatch("missing", items)).toThrow("Collection not found");
  });
});
