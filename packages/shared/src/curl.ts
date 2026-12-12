import { newId, newKeyValue, newRequestDef } from "./factories.js";
import { parseQuery } from "./params.js";
import {
  HTTP_METHODS,
  type HttpMethod,
  type KeyValue,
  type MultipartField,
  type RequestDef,
} from "./schemas.js";

export class CurlParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CurlParseError";
  }
}

export type CurlImport = { request: RequestDef; warnings: string[] };

/** True when the text looks like a cURL command (used when pasting into the URL bar). */
export function looksLikeCurl(text: string): boolean {
  return /^\s*curl(\.exe)?\s/i.test(text);
}

/**
 * Split a command line like a POSIX shell: single quotes, double quotes with backslash escapes,
 * `$'…'` strings, and backslash-newline (or Windows `^`-newline) continuations.
 */
export function tokenize(input: string): string[] {
  const text = input.replace(/\\\r?\n/g, " ").replace(/\^\r?\n/g, " ");
  const tokens: string[] = [];
  let current = "";
  let inToken = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end === -1) throw new CurlParseError("A single quote is never closed.");
      current += text.slice(i + 1, end);
      inToken = true;
      i = end + 1;
    } else if (c === "$" && text[i + 1] === "'") {
      i += 2;
      inToken = true;
      while (i < text.length && text[i] !== "'") {
        if (text[i] === "\\" && i + 1 < text.length) {
          const n = text[i + 1] as string;
          current += n === "n" ? "\n" : n === "t" ? "\t" : n === "r" ? "\r" : n;
          i += 2;
        } else {
          current += text[i];
          i++;
        }
      }
      if (i >= text.length) throw new CurlParseError("A $'…' string is never closed.");
      i++;
    } else if (c === '"') {
      i++;
      inToken = true;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < text.length && '"\\$`'.includes(text[i + 1] as string)) {
          current += text[i + 1];
          i += 2;
        } else {
          current += text[i];
          i++;
        }
      }
      if (i >= text.length) throw new CurlParseError("A double quote is never closed.");
      i++;
    } else if (c === "\\" && i + 1 < text.length) {
      current += text[i + 1];
      inToken = true;
      i += 2;
    } else if (/\s/.test(c)) {
      if (inToken) tokens.push(current);
      current = "";
      inToken = false;
      i++;
    } else {
      current += c;
      inToken = true;
      i++;
    }
  }
  if (inToken) tokens.push(current);
  return tokens;
}

const DATA_FLAGS = new Set([
  "-d",
  "--data",
  "--data-raw",
  "--data-binary",
  "--data-ascii",
  "--data-urlencode",
]);
const VALUE_FLAGS = new Set([
  "-X",
  "--request",
  "-H",
  "--header",
  "-u",
  "--user",
  "-F",
  "--form",
  "--form-string",
  "--url",
  "-A",
  "--user-agent",
  "-b",
  "--cookie",
  "-e",
  "--referer",
  "-m",
  "--max-time",
  "--connect-timeout",
  "-o",
  "--output",
  "--max-redirs",
  "-x",
  "--proxy",
  "-w",
  "--write-out",
  "--retry",
  "-c",
  "--cookie-jar",
  "--cacert",
  "--cert",
  "--key",
  "-T",
  "--upload-file",
  ...DATA_FLAGS,
]);
const IGNORED_SWITCHES = new Set([
  "-s",
  "--silent",
  "-S",
  "--show-error",
  "-v",
  "--verbose",
  "-i",
  "--include",
  "-f",
  "--fail",
  "--http1.1",
  "--http2",
  "-#",
  "--progress-bar",
  "-N",
  "--no-buffer",
  "-g",
  "--globoff",
]);

function header(headers: KeyValue[], name: string): KeyValue | undefined {
  return headers.find((h) => h.key.toLowerCase() === name.toLowerCase());
}

/** Parse a cURL command into a request. Unknown options are skipped and listed as warnings. */
export function parseCurl(command: string): CurlImport {
  const tokens = tokenize(command.trim());
  if (tokens.length === 0 || !/^curl(\.exe)?$/i.test(tokens[0] as string)) {
    throw new CurlParseError("The command must start with curl.");
  }
  const warnings: string[] = [];
  const headers: KeyValue[] = [];
  const data: { value: string; urlencode: boolean }[] = [];
  const form: MultipartField[] = [];
  let method: string | null = null;
  let url: string | null = null;
  let user: string | null = null;
  let getMode = false;
  let insecure = false;
  let followRedirects: boolean | null = null;
  let maxRedirects: number | null = null;
  let timeoutMs: number | null = null;

  for (let i = 1; i < tokens.length; i++) {
    let tok = tokens[i] as string;
    let value: string | undefined;
    // --flag=value
    const eq = tok.startsWith("--") ? tok.indexOf("=") : -1;
    if (eq > 2) {
      value = tok.slice(eq + 1);
      tok = tok.slice(0, eq);
    } else if (/^-[XHduFAbemo]./.test(tok) && !tok.startsWith("--")) {
      // short flag glued to its value: -XPOST, -HAccept:x
      value = tok.slice(2);
      tok = tok.slice(0, 2);
    }
    const needsValue = VALUE_FLAGS.has(tok);
    if (needsValue && value === undefined) {
      if (i + 1 >= tokens.length) throw new CurlParseError(`${tok} needs a value.`);
      value = tokens[++i] as string;
    }

    switch (tok) {
      case "-X":
      case "--request":
        method = (value as string).toUpperCase();
        break;
      case "-H":
      case "--header": {
        const v = value as string;
        const colon = v.indexOf(":");
        if (colon === -1) {
          warnings.push(`Skipped a header without a colon: ${v}`);
          break;
        }
        const key = v.slice(0, colon).trim();
        const hv = v.slice(colon + 1).trim();
        headers.push(newKeyValue(key, hv));
        break;
      }
      case "-A":
      case "--user-agent":
        headers.push(newKeyValue("User-Agent", value as string));
        break;
      case "-b":
      case "--cookie":
        headers.push(newKeyValue("Cookie", value as string));
        break;
      case "-e":
      case "--referer":
        headers.push(newKeyValue("Referer", value as string));
        break;
      case "-u":
      case "--user":
        user = value as string;
        break;
      case "-F":
      case "--form":
      case "--form-string": {
        const v = value as string;
        const at = v.indexOf("=");
        if (at === -1) {
          warnings.push(`Skipped a form field without "=": ${v}`);
          break;
        }
        const key = v.slice(0, at);
        let fieldValue = v.slice(at + 1);
        if (tok !== "--form-string" && (fieldValue.startsWith("@") || fieldValue.startsWith("<"))) {
          const path = fieldValue.slice(1).split(";")[0] as string;
          form.push({
            id: newId(),
            key,
            value: path.split(/[\\/]/).pop() ?? path,
            enabled: true,
            kind: "file",
            filePath: path,
          });
        } else {
          if (fieldValue.startsWith('"') && fieldValue.endsWith('"'))
            fieldValue = fieldValue.slice(1, -1);
          form.push({ id: newId(), key, value: fieldValue, enabled: true, kind: "text" });
        }
        break;
      }
      case "--url":
        url = value as string;
        break;
      case "-G":
      case "--get":
        getMode = true;
        break;
      case "-k":
      case "--insecure":
        insecure = true;
        break;
      case "-L":
      case "--location":
        followRedirects = true;
        break;
      case "--max-redirs":
        maxRedirects = Math.max(0, Math.min(50, Number.parseInt(value as string, 10) || 0));
        break;
      case "-m":
      case "--max-time": {
        const seconds = Number(value);
        if (Number.isFinite(seconds) && seconds > 0)
          timeoutMs = Math.min(600_000, Math.round(seconds * 1000));
        break;
      }
      case "--compressed":
        // The engine always asks for compressed responses and decompresses them.
        break;
      case "-I":
      case "--head":
        method = "HEAD";
        break;
      default:
        if (DATA_FLAGS.has(tok)) {
          const v = value as string;
          if (v.startsWith("@") && tok !== "--data-raw") {
            warnings.push(`Data read from a file (${v}) can't be imported; add the body by hand.`);
          } else {
            data.push({ value: v, urlencode: tok === "--data-urlencode" });
          }
        } else if (tok.startsWith("-") && tok.length > 1) {
          if (!IGNORED_SWITCHES.has(tok)) warnings.push(`Skipped unsupported option ${tok}`);
        } else if (url === null) {
          url = tok;
        } else {
          warnings.push(`Skipped extra argument: ${tok}`);
        }
    }
  }

  if (!url) throw new CurlParseError("No URL found in the command.");

  const encodeData = (d: { value: string; urlencode: boolean }): string => {
    if (!d.urlencode) return d.value;
    const eqAt = d.value.indexOf("=");
    if (eqAt === -1) return encodeURIComponent(d.value);
    return `${d.value.slice(0, eqAt)}=${encodeURIComponent(d.value.slice(eqAt + 1))}`;
  };
  const joined = data.map(encodeData).join("&");

  if (getMode && data.length > 0) {
    url = `${url}${url.includes("?") ? "&" : "?"}${joined}`;
  }

  const finalMethod = (method ??
    (data.length > 0 && !getMode ? "POST" : form.length > 0 ? "POST" : "GET")) as string;
  if (!(HTTP_METHODS as readonly string[]).includes(finalMethod)) {
    throw new CurlParseError(`The method ${finalMethod} isn't supported.`);
  }

  const def = newRequestDef({
    method: finalMethod as HttpMethod,
    url,
    params: parseQuery(url).map(({ key, value }) => newKeyValue(key, value)),
    headers,
  });

  if (form.length > 0) {
    def.body = { type: "multipart", fields: form };
    const ct = header(headers, "content-type");
    if (ct && /multipart\/form-data/i.test(ct.value)) {
      // The engine sets its own boundary.
      def.headers = headers.filter((h) => h !== ct);
    }
  } else if (data.length > 0 && !getMode) {
    const ct = header(headers, "content-type")?.value.toLowerCase() ?? "";
    const trimmed = joined.trim();
    const isJsonText = (trimmed.startsWith("{") || trimmed.startsWith("[")) && isJson(trimmed);
    if (ct.includes("json") || (ct === "" && isJsonText)) {
      def.body = { type: "json", text: joined };
      if (ct.includes("application/json"))
        def.headers = headers.filter((h) => h.key.toLowerCase() !== "content-type");
    } else if (
      (ct === "" || ct.includes("x-www-form-urlencoded")) &&
      /^[^=&\s]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(trimmed)
    ) {
      def.body = {
        type: "form-urlencoded",
        fields: trimmed.split("&").map((pair) => {
          const at = pair.indexOf("=");
          return newKeyValue(safeDecode(pair.slice(0, at)), safeDecode(pair.slice(at + 1)));
        }),
      };
      def.headers = headers.filter((h) => h.key.toLowerCase() !== "content-type");
    } else {
      // curl sends -d data as form-urlencoded unless a Content-Type header says otherwise.
      def.body =
        ct === ""
          ? { type: "text", text: joined, contentType: "application/x-www-form-urlencoded" }
          : { type: "text", text: joined };
    }
  }

  if (user !== null) {
    const colon = user.indexOf(":");
    def.auth = {
      type: "basic",
      username: colon === -1 ? user : user.slice(0, colon),
      password: colon === -1 ? "" : user.slice(colon + 1),
    };
  }

  def.settings = {
    ...def.settings,
    verifyTls: !insecure,
    ...(followRedirects !== null ? { followRedirects } : {}),
    ...(maxRedirects !== null ? { maxRedirects } : {}),
    ...(timeoutMs !== null ? { timeoutMs } : {}),
  };
  return { request: def, warnings };
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}
