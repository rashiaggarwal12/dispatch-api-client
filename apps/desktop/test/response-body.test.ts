import { describe, expect, it } from "vitest";
import { classifyBody, suggestFileName } from "../src/renderer/src/features/response/body";

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

describe("classifyBody", () => {
  it.each([
    ["application/json; charset=utf-8", "json"],
    ["application/problem+json", "json"],
    ["text/html", "html"],
    ["application/xhtml+xml", "html"],
    ["application/xml", "xml"],
    ["text/xml", "xml"],
    ["application/atom+xml", "xml"],
    ["text/plain", "text"],
    ["text/csv", "text"],
    ["application/javascript", "text"],
    ["image/png", "image"],
    ["image/svg+xml", "image"],
    ["application/pdf", "binary"],
    ["image/tiff", "binary"],
  ])("%s → %s", (type, kind) => {
    expect(classifyBody(type, bytes("x"))).toBe(kind);
  });

  it("sniffs bodies without a useful content type", () => {
    expect(classifyBody(undefined, bytes('  {"a":1}'))).toBe("json");
    expect(classifyBody("application/octet-stream", bytes("[1,2]"))).toBe("json");
    expect(classifyBody(undefined, bytes("hello"))).toBe("text");
    expect(classifyBody(undefined, new Uint8Array([0x89, 0x50, 0x00, 0x47]))).toBe("binary");
  });
});

describe("suggestFileName", () => {
  it("uses the last path segment and an extension from the type", () => {
    expect(suggestFileName("https://x.dev/api/users", "application/json", "json")).toBe(
      "users.json",
    );
    expect(suggestFileName("https://x.dev/files/report.pdf", "application/pdf", "binary")).toBe(
      "report.pdf",
    );
    expect(suggestFileName("https://x.dev/", "text/plain", "text")).toBe("response.txt");
    expect(suggestFileName("https://x.dev/a%3Ab", "text/html", "html")).toBe("a_b.html");
    expect(suggestFileName("not a url", undefined, "binary")).toBe("response.bin");
  });

  it("picks image extensions", () => {
    expect(suggestFileName("https://x.dev/pic", "image/jpeg", "image")).toBe("pic.jpg");
    expect(suggestFileName("https://x.dev/logo", "image/svg+xml", "image")).toBe("logo.svg");
    expect(suggestFileName("https://x.dev/i", "image/webp", "image")).toBe("i.webp");
  });
});
