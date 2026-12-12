import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function fixture<T = unknown>(path: string): T {
  const url = new URL(`../../../tests/fixtures/${path}`, import.meta.url);
  return JSON.parse(readFileSync(fileURLToPath(url), "utf8")) as T;
}
