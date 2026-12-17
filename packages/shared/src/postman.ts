import { z } from "zod";
import { newId, newKeyValue, newRequestDef } from "./factories.js";
import { parseQuery } from "./params.js";
import {
  DEFAULT_REQUEST_SETTINGS,
  HTTP_METHODS,
  type Auth,
  type HttpMethod,
  type Item,
  type KeyValue,
  type RequestBody,
  type RequestDef,
} from "./schemas.js";

export const POSTMAN_SCHEMA_V21 =
  "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";

// Lenient shapes: real exports carry many fields we don't use.
const PmKv = z
  .object({
    key: z.string().optional(),
    value: z.unknown().optional(),
    disabled: z.boolean().optional(),
    description: z.unknown().optional(),
    type: z.string().optional(),
    src: z.unknown().optional(),
  })
  .passthrough();
type PmKv = z.infer<typeof PmKv>;

const PmAuth = z.object({ type: z.string() }).catchall(z.unknown());
type PmAuth = z.infer<typeof PmAuth>;

const PmUrl = z.union([
  z.string(),
  z
    .object({
      raw: z.string().optional(),
      protocol: z.string().optional(),
      host: z.union([z.string(), z.array(z.string())]).optional(),
      port: z.string().optional(),
      path: z.union([z.string(), z.array(z.unknown())]).optional(),
      query: z.array(PmKv).optional(),
    })
    .passthrough(),
]);

const PmBody = z
  .object({
    mode: z.string().optional(),
    raw: z.string().optional(),
    options: z
      .object({ raw: z.object({ language: z.string().optional() }).passthrough().optional() })
      .passthrough()
      .optional(),
    urlencoded: z.array(PmKv).optional(),
    formdata: z.array(PmKv).optional(),
    graphql: z
      .object({ query: z.string().optional(), variables: z.string().optional() })
      .passthrough()
      .optional(),
    disabled: z.boolean().optional(),
  })
  .passthrough();

const PmRequest = z.union([
  z.string(),
  z
    .object({
      method: z.string().optional(),
      header: z.union([z.array(PmKv), z.string()]).optional(),
      body: PmBody.nullable().optional(),
      url: PmUrl.optional(),
      auth: PmAuth.nullable().optional(),
      description: z.unknown().optional(),
    })
    .passthrough(),
]);

type PmItem = {
  name?: string;
  item?: PmItem[];
  request?: z.infer<typeof PmRequest>;
  auth?: PmAuth | null;
  event?: unknown[];
  description?: unknown;
  protocolProfileBehavior?: Record<string, unknown>;
};

const PmItemSchema: z.ZodType<PmItem> = z.lazy(() =>
  z
    .object({
      name: z.string().optional(),
      item: z.array(PmItemSchema).optional(),
      request: PmRequest.optional(),
      auth: PmAuth.nullable().optional(),
      event: z.array(z.unknown()).optional(),
      description: z.unknown().optional(),
      protocolProfileBehavior: z.record(z.string(), z.unknown()).optional(),
    })
    .passthrough(),
);

const PmCollection = z
  .object({
    info: z
      .object({
        name: z.string(),
        schema: z.string().optional(),
        description: z.unknown().optional(),
      })
      .passthrough(),
    item: z.array(PmItemSchema),
    auth: PmAuth.nullable().optional(),
    variable: z.array(PmKv).optional(),
    event: z.array(z.unknown()).optional(),
  })
  .passthrough();

export type PostmanCollection = z.infer<typeof PmCollection>;

export type ImportReport = {
  collectionName: string;
  requests: number;
  folders: number;
  /** Parts that were not imported, e.g. scripts. */
  skipped: string[];
};

export type ImportResult = { items: Item[]; report: ImportReport };

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportError";
  }
}

function text(v: unknown): string {
  if (typeof v === "string") return v;
  if (v === undefined || v === null) return "";
  if (
    typeof v === "object" &&
    "content" in v &&
    typeof (v as { content: unknown }).content === "string"
  ) {
    return (v as { content: string }).content;
  }
  return typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
}

function kv(rows: PmKv[] | undefined): KeyValue[] {
  return (rows ?? []).map((r) => ({
    ...newKeyValue(r.key ?? "", text(r.value), r.disabled !== true),
    ...(r.description !== undefined && text(r.description) !== ""
      ? { description: text(r.description) }
      : {}),
  }));
}

function authField(auth: PmAuth, key: string): string {
  const list = auth[auth.type];
  if (Array.isArray(list)) {
    const found = (list as { key?: string; value?: unknown }[]).find((e) => e.key === key);
    return text(found?.value);
  }
  if (list && typeof list === "object") return text((list as Record<string, unknown>)[key]);
  return "";
}

/** Map Postman auth. `undefined` input means "inherit" in Postman. */
function importAuth(
  auth: PmAuth | null | undefined,
  where: string,
  skipped: string[],
): Auth | undefined {
  if (auth === undefined || auth === null) return undefined;
  switch (auth.type) {
    case "noauth":
      return { type: "none" };
    case "bearer":
      return { type: "bearer", token: authField(auth, "token") };
    case "basic":
      return {
        type: "basic",
        username: authField(auth, "username"),
        password: authField(auth, "password"),
      };
    case "apikey":
      return {
        type: "apikey",
        key: authField(auth, "key"),
        value: authField(auth, "value"),
        in: authField(auth, "in") === "query" ? "query" : "header",
      };
    default:
      skipped.push(`${where}: "${auth.type}" auth isn't supported, so it was left out.`);
      return undefined;
  }
}

function urlString(url: z.infer<typeof PmUrl> | undefined): string {
  if (url === undefined) return "";
  if (typeof url === "string") return url;
  if (url.raw !== undefined) return url.raw;
  const host = Array.isArray(url.host) ? url.host.join(".") : (url.host ?? "");
  const path = Array.isArray(url.path) ? url.path.map(text).join("/") : (url.path ?? "");
  const query = (url.query ?? [])
    .filter((q) => q.disabled !== true)
    .map((q) => `${q.key ?? ""}=${text(q.value)}`)
    .join("&");
  return `${url.protocol ? `${url.protocol}://` : ""}${host}${url.port ? `:${url.port}` : ""}${path ? `/${path}` : ""}${query ? `?${query}` : ""}`;
}

function importBody(
  body: z.infer<typeof PmBody> | null | undefined,
  where: string,
  skipped: string[],
): RequestBody {
  if (!body || body.disabled) return { type: "none" };
  switch (body.mode) {
    case "raw": {
      const raw = body.raw ?? "";
      if (raw === "") return { type: "none" };
      return body.options?.raw?.language === "json"
        ? { type: "json", text: raw }
        : { type: "text", text: raw };
    }
    case "urlencoded":
      return { type: "form-urlencoded", fields: kv(body.urlencoded) };
    case "formdata":
      return {
        type: "multipart",
        fields: (body.formdata ?? []).map((f) => {
          const base = newKeyValue(f.key ?? "", "", f.disabled !== true);
          if (f.type === "file") {
            const src = Array.isArray(f.src) ? text(f.src[0]) : text(f.src);
            return {
              ...base,
              kind: "file" as const,
              value: src.split(/[\\/]/).pop() ?? "",
              ...(src ? { filePath: src } : {}),
            };
          }
          return { ...base, kind: "text" as const, value: text(f.value) };
        }),
      };
    case "graphql":
      return {
        type: "graphql",
        query: body.graphql?.query ?? "",
        variables: body.graphql?.variables ?? "",
      };
    case undefined:
      return { type: "none" };
    default:
      skipped.push(`${where}: "${body.mode}" bodies aren't supported, so the body was left out.`);
      return { type: "none" };
  }
}

function settingsFrom(behavior: Record<string, unknown> | undefined): RequestDef["settings"] {
  const s = { ...DEFAULT_REQUEST_SETTINGS };
  if (typeof behavior?.["followRedirects"] === "boolean")
    s.followRedirects = behavior["followRedirects"];
  if (typeof behavior?.["strictSSL"] === "boolean") s.verifyTls = behavior["strictSSL"];
  if (typeof behavior?.["maxRedirects"] === "number") {
    s.maxRedirects = Math.max(0, Math.min(50, Math.round(behavior["maxRedirects"])));
  }
  return s;
}

/** Import a Postman Collection v2.1 export into Dispatch items (collection first). */
export function importPostman(input: unknown): ImportResult {
  const parsed = PmCollection.safeParse(input);
  if (!parsed.success) throw new ImportError("This isn't a Postman collection (v2.1) file.");
  const pm = parsed.data;
  if (pm.info.schema && !pm.info.schema.includes("v2.1") && !pm.info.schema.includes("v2.0")) {
    throw new ImportError("Only Postman Collection v2.1 files can be imported.");
  }
  const now = new Date().toISOString();
  const skipped: string[] = [];
  const items: Item[] = [];
  let requests = 0;
  let folders = 0;

  const scripts = (events: unknown[] | undefined, where: string): void => {
    if (events && events.length > 0)
      skipped.push(`${where}: scripts were skipped (Dispatch doesn't run scripts).`);
  };

  const collectionId = newId();
  const collectionName = pm.info.name.trim().slice(0, 200) || "Imported collection";
  const description = text(pm.info.description).slice(0, 10_000);
  items.push({
    id: collectionId,
    workspaceId: null,
    parentId: null,
    kind: "collection",
    name: collectionName,
    sortOrder: 1,
    auth: importAuth(pm.auth, collectionName, skipped) ?? { type: "none" },
    variables: kv(pm.variable),
    ...(description ? { description } : {}),
    version: 0,
    updatedAt: now,
    deleted: false,
  });
  scripts(pm.event, collectionName);

  const walk = (children: PmItem[], parentId: string, path: string): void => {
    children.forEach((child, index) => {
      const name = (child.name ?? "").trim().slice(0, 200) || "Untitled";
      const where = `${path} / ${name}`;
      scripts(child.event, where);
      const desc = text(child.description).slice(0, 10_000);
      if (child.item !== undefined && child.request === undefined) {
        folders++;
        const id = newId();
        const auth = importAuth(child.auth, where, skipped);
        items.push({
          id,
          workspaceId: null,
          parentId,
          kind: "folder",
          name,
          sortOrder: index + 1,
          ...(auth ? { auth } : {}),
          ...(desc ? { description: desc } : {}),
          version: 0,
          updatedAt: now,
          deleted: false,
        });
        walk(child.item, id, where);
        return;
      }
      requests++;
      const req =
        typeof child.request === "string" ? { url: child.request } : (child.request ?? {});
      const rawMethod = (("method" in req ? req.method : undefined) ?? "GET").toUpperCase();
      const method: HttpMethod = (HTTP_METHODS as readonly string[]).includes(rawMethod)
        ? (rawMethod as HttpMethod)
        : "GET";
      if (method !== rawMethod)
        skipped.push(`${where}: method ${rawMethod} isn't supported; GET was used.`);
      const url = urlString(req.url);
      const urlQuery = typeof req.url === "object" && req.url.query ? kv(req.url.query) : null;
      const headerRows = "header" in req && Array.isArray(req.header) ? kv(req.header) : [];
      const reqDesc = "description" in req ? text(req.description).slice(0, 10_000) : "";
      const request = newRequestDef({
        method,
        url,
        params: urlQuery ?? parseQuery(url).map(({ key, value }) => newKeyValue(key, value)),
        headers: headerRows,
        body: importBody("body" in req ? req.body : undefined, where, skipped),
        auth: importAuth("auth" in req ? req.auth : undefined, where, skipped) ?? {
          type: "inherit",
        },
        settings: settingsFrom(child.protocolProfileBehavior),
      });
      items.push({
        id: newId(),
        workspaceId: null,
        parentId,
        kind: "request",
        name,
        sortOrder: index + 1,
        request,
        ...(desc || reqDesc ? { description: desc || reqDesc } : {}),
        version: 0,
        updatedAt: now,
        deleted: false,
      });
    });
  };
  walk(pm.item, collectionId, collectionName);

  return { items, report: { collectionName, requests, folders, skipped } };
}

function exportAuth(auth: Auth | undefined): PmAuth | undefined {
  switch (auth?.type) {
    case "none":
      return { type: "noauth" };
    case "bearer":
      return { type: "bearer", bearer: [{ key: "token", value: auth.token, type: "string" }] };
    case "basic":
      return {
        type: "basic",
        basic: [
          { key: "username", value: auth.username, type: "string" },
          { key: "password", value: auth.password, type: "string" },
        ],
      };
    case "apikey":
      return {
        type: "apikey",
        apikey: [
          { key: "key", value: auth.key, type: "string" },
          { key: "value", value: auth.value, type: "string" },
          { key: "in", value: auth.in, type: "string" },
        ],
      };
    default:
      return undefined; // inherit
  }
}

function exportKv(rows: KeyValue[]): PmKv[] {
  return rows.map((r) => ({
    key: r.key,
    value: r.value,
    ...(r.enabled ? {} : { disabled: true }),
    ...(r.description ? { description: r.description } : {}),
  }));
}

function exportBody(body: RequestBody): Record<string, unknown> | undefined {
  switch (body.type) {
    case "none":
      return undefined;
    case "json":
      return { mode: "raw", raw: body.text, options: { raw: { language: "json" } } };
    case "text":
      return { mode: "raw", raw: body.text, options: { raw: { language: "text" } } };
    case "form-urlencoded":
      return { mode: "urlencoded", urlencoded: exportKv(body.fields) };
    case "multipart":
      return {
        mode: "formdata",
        formdata: body.fields.map((f) =>
          f.kind === "file"
            ? {
                key: f.key,
                type: "file",
                src: f.filePath ?? "",
                ...(f.enabled ? {} : { disabled: true }),
              }
            : {
                key: f.key,
                value: f.value,
                type: "text",
                ...(f.enabled ? {} : { disabled: true }),
              },
        ),
      };
    case "graphql":
      return { mode: "graphql", graphql: { query: body.query, variables: body.variables } };
  }
}

/** Export a collection (and everything inside it) as a Postman Collection v2.1 object. */
export function exportPostman(collectionId: string, all: Item[]): Record<string, unknown> {
  const live = all.filter((i) => !i.deleted);
  const collection = live.find((i) => i.id === collectionId && i.kind === "collection");
  if (!collection) throw new ImportError("Collection not found.");
  // Postman v2.1 has no WebSocket requests, so they are left out (Dispatch JSON keeps them).
  const children = (parentId: string): Item[] =>
    live
      .filter((i) => i.parentId === parentId && i.request?.protocol !== "websocket")
      .sort((a, b) => a.sortOrder - b.sortOrder);

  const toPm = (item: Item): Record<string, unknown> => {
    if (item.kind === "folder") {
      const auth = exportAuth(item.auth);
      return {
        name: item.name,
        ...(item.description ? { description: item.description } : {}),
        ...(auth ? { auth } : {}),
        item: children(item.id).map(toPm),
      };
    }
    const r = item.request ?? newRequestDef();
    const auth = exportAuth(r.auth);
    const body = exportBody(r.body);
    const behavior: Record<string, unknown> = {};
    if (r.settings.followRedirects !== DEFAULT_REQUEST_SETTINGS.followRedirects)
      behavior["followRedirects"] = r.settings.followRedirects;
    if (r.settings.verifyTls !== DEFAULT_REQUEST_SETTINGS.verifyTls)
      behavior["strictSSL"] = r.settings.verifyTls;
    if (r.settings.maxRedirects !== DEFAULT_REQUEST_SETTINGS.maxRedirects)
      behavior["maxRedirects"] = r.settings.maxRedirects;
    return {
      name: item.name,
      ...(Object.keys(behavior).length ? { protocolProfileBehavior: behavior } : {}),
      request: {
        method: r.method,
        header: exportKv(r.headers),
        ...(body ? { body } : {}),
        url: { raw: r.url, ...(r.params.length ? { query: exportKv(r.params) } : {}) },
        ...(auth ? { auth } : {}),
        ...(item.description ? { description: item.description } : {}),
      },
    };
  };

  const auth = exportAuth(collection.auth);
  return {
    info: {
      _postman_id: collection.id,
      name: collection.name,
      ...(collection.description ? { description: collection.description } : {}),
      schema: POSTMAN_SCHEMA_V21,
    },
    item: children(collection.id).map(toPm),
    ...(auth ? { auth } : {}),
    ...(collection.variables?.length ? { variable: exportKv(collection.variables) } : {}),
  };
}
