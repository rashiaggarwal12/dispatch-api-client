import { DEFAULT_REQUEST_SETTINGS, type KeyValue, type RequestDef } from "./schemas.js";

export function newId(): string {
  return globalThis.crypto.randomUUID();
}

export function newKeyValue(key = "", value = "", enabled = true): KeyValue {
  return { id: newId(), key, value, enabled };
}

export function newRequestDef(overrides: Partial<RequestDef> = {}): RequestDef {
  return {
    protocol: "http",
    method: "GET",
    url: "",
    params: [],
    headers: [],
    body: { type: "none" },
    auth: { type: "none" },
    assertions: [],
    captures: [],
    settings: { ...DEFAULT_REQUEST_SETTINGS },
    ...overrides,
  };
}
