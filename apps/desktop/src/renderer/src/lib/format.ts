import type { RequestDef } from "@dispatch/shared";

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

export function statusClass(status: number): "s2xx" | "s3xx" | "s4xx" | "s5xx" | "sOther" {
  if (status >= 200 && status < 300) return "s2xx";
  if (status >= 300 && status < 400) return "s3xx";
  if (status >= 400 && status < 500) return "s4xx";
  if (status >= 500) return "s5xx";
  return "sOther";
}

export function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function decodeBase64Text(b64: string): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(decodeBase64Bytes(b64));
}

/** The badge shown for a request: its method, or WS for a WebSocket. */
export function methodBadge(def: RequestDef | undefined): string {
  return def?.protocol === "websocket" ? "WS" : (def?.method ?? "GET");
}
