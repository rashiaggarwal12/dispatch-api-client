import { authParts, resolveAuth } from "./auth.js";
import { encodeFormUrlencoded, graphqlPayload, RequestBuildError } from "./body.js";
import { maskText } from "./mask.js";
import { buildRequestUrl, encodeQueryComponent } from "./url.js";
import type { Auth, RequestDef } from "./schemas.js";

export const CODEGEN_LANGUAGES = [
  { id: "curl", label: "cURL" },
  { id: "fetch", label: "JavaScript fetch" },
  { id: "axios", label: "axios" },
  { id: "python", label: "Python requests" },
] as const;
export type CodegenLanguage = (typeof CODEGEN_LANGUAGES)[number]["id"];

type Body =
  | { kind: "none" }
  | { kind: "raw"; text: string }
  | { kind: "form"; fields: [string, string][] }
  | { kind: "multipart"; fields: { key: string; value: string; filePath?: string }[] };

/** A request reduced to what a snippet needs: final URL, headers and body. */
export type HttpParts = {
  method: string;
  url: string;
  headers: [string, string][];
  body: Body;
  followRedirects: boolean;
  verifyTls: boolean;
  timeoutMs: number;
};

export type CodegenOptions = {
  /** Auth of parent folders/collection, nearest first (for `inherit`). */
  parentAuths?: (Auth | undefined)[];
  /** Secret values to replace with the mask when `mask` is on. */
  secrets?: string[];
  mask?: boolean;
};

function has(headers: [string, string][], name: string): boolean {
  return headers.some(([k]) => k.toLowerCase() === name.toLowerCase());
}

/** Work out the parts of a request that a code snippet sends. */
export function toHttpParts(def: RequestDef, opts: CodegenOptions = {}): HttpParts {
  const auth = resolveAuth(def.auth, opts.parentAuths);
  const parts = authParts(auth);
  let url = buildRequestUrl(def.url, def.params);
  if (parts.query.length > 0) {
    const extra = parts.query
      .map(([k, v]) => `${encodeQueryComponent(k)}=${encodeQueryComponent(v)}`)
      .join("&");
    url = `${url}${url.includes("?") ? "&" : "?"}${extra}`;
  }
  const headers: [string, string][] = def.headers
    .filter((h) => h.enabled && h.key.trim() !== "")
    .map((h) => [h.key.trim(), h.value]);
  for (const [k, v] of parts.headers) if (!has(headers, k)) headers.push([k, v]);
  const setType = (t: string): void => {
    if (!has(headers, "content-type")) headers.push(["Content-Type", t]);
  };

  let body: Body = { kind: "none" };
  const b = def.body;
  switch (b.type) {
    case "json":
      setType("application/json");
      body = { kind: "raw", text: b.text };
      break;
    case "text":
      setType(b.contentType ?? "text/plain");
      body = { kind: "raw", text: b.text };
      break;
    case "form-urlencoded":
      setType("application/x-www-form-urlencoded");
      body = {
        kind: "form",
        fields: b.fields.filter((f) => f.enabled && f.key !== "").map((f) => [f.key, f.value]),
      };
      break;
    case "multipart":
      body = {
        kind: "multipart",
        fields: b.fields
          .filter((f) => f.enabled && f.key !== "" && (f.kind === "text" || f.filePath))
          .map((f) =>
            f.kind === "file"
              ? { key: f.key, value: f.value, filePath: f.filePath as string }
              : { key: f.key, value: f.value },
          ),
      };
      break;
    case "graphql": {
      setType("application/json");
      let text: string;
      try {
        text = graphqlPayload(b);
      } catch (err) {
        if (!(err instanceof RequestBuildError)) throw err;
        text = JSON.stringify({ query: b.query, variables: b.variables });
      }
      body = { kind: "raw", text };
      break;
    }
  }

  const result: HttpParts = {
    method: def.method,
    url,
    headers,
    body,
    followRedirects: def.settings.followRedirects,
    verifyTls: def.settings.verifyTls,
    timeoutMs: def.settings.timeoutMs,
  };
  if (!opts.mask) return result;
  // Values built from auth (e.g. a base64 Basic header) are credentials even if the raw
  // password never appears in them.
  const secrets = [
    ...(opts.secrets ?? []),
    ...parts.headers.map(([, v]) => v.replace(/^(?:Bearer|Basic)\s+/i, "")),
    ...parts.query.flatMap(([, v]) => [v, encodeQueryComponent(v)]),
  ].filter((s) => s !== "");
  if (secrets.length === 0) return result;
  const m = (s: string): string => maskText(s, secrets);
  return {
    ...result,
    url: m(result.url),
    headers: result.headers.map(([k, v]) => [k, m(v)]),
    body:
      body.kind === "raw"
        ? { kind: "raw", text: m(body.text) }
        : body.kind === "form"
          ? { kind: "form", fields: body.fields.map(([k, v]) => [k, m(v)]) }
          : body.kind === "multipart"
            ? { kind: "multipart", fields: body.fields.map((f) => ({ ...f, value: m(f.value) })) }
            : body,
  };
}

const sq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
const js = (s: string): string => JSON.stringify(s);
const indent = (s: string, by: string): string => s.split("\n").join(`\n${by}`);

function headersObject(headers: [string, string][]): Map<string, string> {
  const map = new Map<string, string>();
  for (const [k, v] of headers) map.set(k, map.has(k) ? `${map.get(k)}, ${v}` : v);
  return map;
}

function curl(p: HttpParts): string {
  const lines = [`curl${p.method === "GET" ? "" : ` -X ${p.method}`} ${sq(p.url)}`];
  for (const [k, v] of p.headers) lines.push(`-H ${sq(`${k}: ${v}`)}`);
  if (p.body.kind === "raw") lines.push(`--data-raw ${sq(p.body.text)}`);
  if (p.body.kind === "form") {
    lines.push(
      `--data-raw ${sq(encodeFormUrlencoded(p.body.fields.map(([key, value]) => ({ id: "", key, value, enabled: true }))))}`,
    );
  }
  if (p.body.kind === "multipart") {
    for (const f of p.body.fields) {
      lines.push(
        `-F ${sq(f.filePath !== undefined ? `${f.key}=@${f.filePath}` : `${f.key}=${f.value}`)}`,
      );
    }
  }
  if (p.followRedirects) lines.push("-L");
  if (!p.verifyTls) lines.push("-k");
  return lines.join(" \\\n  ");
}

function jsHeaders(p: HttpParts, skipContentType: boolean): string {
  const entries = [...headersObject(p.headers)].filter(
    ([k]) => !(skipContentType && k.toLowerCase() === "content-type"),
  );
  if (entries.length === 0) return "{}";
  return `{\n${entries.map(([k, v]) => `  ${js(k)}: ${js(v)},`).join("\n")}\n}`;
}

function jsBodySetup(p: HttpParts): { setup: string[]; expr: string | null; imports: string[] } {
  if (p.body.kind === "raw") return { setup: [], expr: js(p.body.text), imports: [] };
  if (p.body.kind === "form") {
    const pairs = p.body.fields.map(([k, v]) => `  [${js(k)}, ${js(v)}],`).join("\n");
    return {
      setup: [`const body = new URLSearchParams([\n${pairs}\n]);`],
      expr: "body",
      imports: [],
    };
  }
  if (p.body.kind === "multipart") {
    const files = p.body.fields.some((f) => f.filePath !== undefined);
    const setup = ["const body = new FormData();"];
    for (const f of p.body.fields) {
      if (f.filePath !== undefined) {
        const name = f.filePath.split(/[\\/]/).pop() ?? "file";
        setup.push(`body.append(${js(f.key)}, await openAsBlob(${js(f.filePath)}), ${js(name)});`);
      } else {
        setup.push(`body.append(${js(f.key)}, ${js(f.value)});`);
      }
    }
    return { setup, expr: "body", imports: files ? ['import { openAsBlob } from "node:fs";'] : [] };
  }
  return { setup: [], expr: null, imports: [] };
}

function fetchCode(p: HttpParts): string {
  const { setup, expr, imports } = jsBodySetup(p);
  const multipart = p.body.kind === "multipart";
  const opts = [
    `  method: ${js(p.method)},`,
    `  headers: ${indent(jsHeaders(p, multipart), "  ")},`,
  ];
  if (expr) opts.push(`  body: ${expr},`);
  if (!p.followRedirects) opts.push(`  redirect: "manual",`);
  const out = [
    ...imports,
    ...(imports.length ? [""] : []),
    ...setup,
    ...(setup.length ? [""] : []),
    `const response = await fetch(${js(p.url)}, {\n${opts.join("\n")}\n});`,
    "",
    "console.log(response.status, await response.text());",
  ];
  if (!p.verifyTls)
    out.unshift(
      "// TLS verification is off for this request; fetch has no per-request switch for it.",
    );
  return out.join("\n");
}

function axiosCode(p: HttpParts): string {
  const { setup, expr, imports } = jsBodySetup(p);
  const multipart = p.body.kind === "multipart";
  const opts = [
    `  method: ${js(p.method.toLowerCase())},`,
    `  url: ${js(p.url)},`,
    `  headers: ${indent(jsHeaders(p, multipart), "  ")},`,
  ];
  if (expr) opts.push(`  data: ${expr},`);
  if (!p.followRedirects) opts.push("  maxRedirects: 0,");
  if (p.timeoutMs > 0) opts.push(`  timeout: ${p.timeoutMs},`);
  if (!p.verifyTls) opts.push("  httpsAgent: new https.Agent({ rejectUnauthorized: false }),");
  const allImports = [
    'import axios from "axios";',
    ...(p.verifyTls ? [] : ['import https from "node:https";']),
    ...imports,
  ];
  return [
    ...allImports,
    "",
    ...setup,
    ...(setup.length ? [""] : []),
    `const response = await axios({\n${opts.join("\n")}\n});`,
    "",
    "console.log(response.status, response.data);",
  ].join("\n");
}

const py = (s: string): string => JSON.stringify(s);

function pythonCode(p: HttpParts): string {
  const lines = ["import requests", "", `url = ${py(p.url)}`];
  const headers = [...headersObject(p.headers)].filter(
    ([k]) => !(p.body.kind === "multipart" && k.toLowerCase() === "content-type"),
  );
  lines.push(
    headers.length
      ? `headers = {\n${headers.map(([k, v]) => `    ${py(k)}: ${py(v)},`).join("\n")}\n}`
      : "headers = {}",
  );
  const args = ["url", "headers=headers"];
  if (p.body.kind === "raw") {
    lines.push(`payload = ${py(p.body.text)}`);
    args.push("data=payload.encode()");
  } else if (p.body.kind === "form") {
    lines.push(
      `payload = [\n${p.body.fields.map(([k, v]) => `    (${py(k)}, ${py(v)}),`).join("\n")}\n]`,
    );
    args.push("data=payload");
  } else if (p.body.kind === "multipart") {
    const text = p.body.fields.filter((f) => f.filePath === undefined);
    const files = p.body.fields.filter((f) => f.filePath !== undefined);
    if (text.length) {
      lines.push(
        `data = [\n${text.map((f) => `    (${py(f.key)}, ${py(f.value)}),`).join("\n")}\n]`,
      );
      args.push("data=data");
    }
    if (files.length) {
      lines.push(
        `files = [\n${files.map((f) => `    (${py(f.key)}, open(${py(f.filePath as string)}, "rb")),`).join("\n")}\n]`,
      );
      args.push("files=files");
    }
  }
  if (!p.followRedirects) args.push("allow_redirects=False");
  if (!p.verifyTls) args.push("verify=False");
  if (p.timeoutMs > 0) args.push(`timeout=${p.timeoutMs / 1000}`);
  lines.push(
    "",
    `response = requests.request(${py(p.method)}, ${args.join(", ")})`,
    "",
    "print(response.status_code, response.text)",
  );
  return lines.join("\n");
}

/** Generate a code snippet for a request (variables should already be resolved). */
export function generateCode(
  language: CodegenLanguage,
  def: RequestDef,
  opts: CodegenOptions = {},
): string {
  const parts = toHttpParts(def, opts);
  switch (language) {
    case "curl":
      return curl(parts);
    case "fetch":
      return fetchCode(parts);
    case "axios":
      return axiosCode(parts);
    case "python":
      return pythonCode(parts);
  }
}
