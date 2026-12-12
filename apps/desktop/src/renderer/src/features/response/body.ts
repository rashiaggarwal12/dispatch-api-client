export type BodyKind = "json" | "xml" | "html" | "text" | "image" | "binary";

/** Bodies above this size show raw text only (no JSON tree). */
export const PRETTY_LIMIT_BYTES = 5 * 1024 * 1024;

const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]);

/** Decide how to show a body from its content type, sniffing a little when it's missing. */
export function classifyBody(contentType: string | undefined, bytes: Uint8Array): BodyKind {
  const type = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (IMAGE_TYPES.has(type)) return "image";
  if (
    type === "application/json" ||
    type.endsWith("+json") ||
    type === "application/graphql-response+json"
  ) {
    return "json";
  }
  if (type === "text/html" || type === "application/xhtml+xml") return "html";
  if (type.endsWith("/xml") || type.endsWith("+xml")) return "xml";
  if (
    type.startsWith("text/") ||
    type === "application/javascript" ||
    type === "application/x-www-form-urlencoded" ||
    type === "application/graphql"
  ) {
    return "text";
  }
  if (type !== "" && type !== "application/octet-stream") return "binary";
  // No useful content type: treat it as text unless it contains NUL bytes.
  const sample = bytes.subarray(0, 4096);
  if (sample.includes(0)) return "binary";
  const first = String.fromCharCode(...sample.subarray(0, 64)).trimStart();
  if (first.startsWith("{") || first.startsWith("[")) return "json";
  return "text";
}

const EXTENSIONS: Record<BodyKind, string> = {
  json: "json",
  xml: "xml",
  html: "html",
  text: "txt",
  image: "",
  binary: "bin",
};

/** A file name to suggest when saving a body, from the URL and content type. */
export function suggestFileName(
  url: string,
  contentType: string | undefined,
  kind: BodyKind,
): string {
  let base = "response";
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop();
    if (last) base = decodeURIComponent(last).replace(/[\\/:*?"<>|]/g, "_");
  } catch {
    // keep the default
  }
  if (/\.[a-z0-9]{1,5}$/i.test(base)) return base;
  let ext = EXTENSIONS[kind];
  if (kind === "image") {
    const sub = (contentType ?? "").split(";")[0]?.split("/")[1] ?? "img";
    ext = sub === "svg+xml" ? "svg" : sub === "jpeg" ? "jpg" : sub;
  }
  return `${base}.${ext}`;
}

export type GraphqlError = { message: string; path?: string };

/** The `errors` of a GraphQL-style response body, if it has any. */
export function graphqlErrors(value: unknown): GraphqlError[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const errors = (value as { errors?: unknown }).errors;
  if (!Array.isArray(errors)) return [];
  return errors
    .filter((e): e is { message: string; path?: unknown } => {
      return (
        !!e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string"
      );
    })
    .map((e) => ({
      message: e.message,
      ...(Array.isArray(e.path) ? { path: e.path.join(".") } : {}),
    }));
}
