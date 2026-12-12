import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  new URL("../../src/renderer/src/styles/global.css", import.meta.url),
  "utf8",
);

/** The custom properties of the first `:root { … }` block after `from`. */
function palette(from: number): Record<string, string> {
  const start = css.indexOf(":root {", from);
  const body = css.slice(start, css.indexOf("}", start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[m[1]!] = m[2]!;
  return out;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = [
  "text",
  "text-muted",
  "accent",
  "status-2xx",
  "status-3xx",
  "status-4xx",
  "status-5xx",
  "danger",
  "syntax-key",
  "syntax-string",
  "syntax-number",
  "syntax-keyword",
];
const BACKGROUNDS = ["bg", "bg-elevated", "bg-input"];

const themes = {
  dark: palette(0),
  light: palette(css.indexOf("prefers-color-scheme: light")),
};

describe.each(Object.entries(themes))("%s theme", (_name, colors) => {
  it("defines every colour the checks use", () => {
    for (const key of [...TEXT, ...BACKGROUNDS, "accent-text"])
      expect(colors[key], key).toBeTruthy();
  });

  it.each(TEXT.flatMap((fg) => BACKGROUNDS.map((bg) => [fg, bg] as const)))(
    "%s on %s passes WCAG AA for text (4.5:1)",
    (fg, bg) => {
      expect(contrast(colors[fg]!, colors[bg]!)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("button text on the accent passes AA", () => {
    expect(contrast(colors["accent-text"]!, colors["accent"]!)).toBeGreaterThanOrEqual(4.5);
  });
});
