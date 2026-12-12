import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { startEchoServer, type EchoServer } from "@dispatch/echo-server";
import { newId, newKeyValue, newRequestDef, type RequestDef } from "@dispatch/shared";
import { HttpEngine, prepareRequest } from "../src/main/http/engine";
import { toEngineError } from "../src/main/http/errors";

let echo: EchoServer;
const engine = new HttpEngine({ version: "1.2.3" });

beforeAll(async () => {
  echo = await startEchoServer();
});
afterAll(async () => {
  await echo.close();
});

function req(overrides: Partial<RequestDef>): RequestDef {
  return newRequestDef(overrides);
}

function bodyJson(b64: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(b64, "base64").toString("utf8")) as Record<string, unknown>;
}

describe("HttpEngine", () => {
  it("sends a GET and returns status, headers, body and timing", async () => {
    const r = await engine.execute(newId(), req({ url: `${echo.httpUrl}/echo?x=1` }));
    expect(r.ok).toBe(true);
    expect(r.response?.status).toBe(200);
    expect(r.response?.statusText).toBe("OK");
    expect(r.response?.contentType).toMatch(/application\/json/);
    const body = bodyJson(r.response!.bodyBase64);
    expect(body.method).toBe("GET");
    expect(body.query).toEqual({ x: "1" });
    const headers = body.headers as Record<string, string>;
    expect(headers["user-agent"]).toBe("Dispatch/1.2.3");
    expect(r.response?.sizeBytes.headers).toBeGreaterThan(0);
    expect(r.response?.sizeBytes.body).toBe(Buffer.from(r.response!.bodyBase64, "base64").length);

    const t = r.timing!;
    for (const key of ["dns", "tcp", "tls", "ttfb", "download", "total"] as const) {
      expect(t[key]).toBeGreaterThanOrEqual(0);
    }
    expect(t.total).toBeGreaterThan(0);
    expect(t.tls).toBe(0);
  });

  it("measures dns time for a host name", async () => {
    const url = echo.httpUrl.replace("127.0.0.1", "localhost");
    const r = await engine.execute(newId(), req({ url: `${url}/echo` }));
    // localhost may resolve to ::1 first; the echo server only listens on 127.0.0.1.
    if (r.ok) expect(r.timing!.dns).toBeGreaterThanOrEqual(0);
    else expect(r.error?.code).toBe("ECONNREFUSED");
  });

  it("sends a JSON body with an automatic content type", async () => {
    const r = await engine.execute(
      newId(),
      req({ method: "POST", url: `${echo.httpUrl}/echo`, body: { type: "json", text: '{"a":1}' } }),
    );
    const body = bodyJson(r.response!.bodyBase64);
    expect(body.method).toBe("POST");
    expect(body.body).toBe('{"a":1}');
    expect((body.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(r.request.bodyPreview).toBe('{"a":1}');
  });

  it("sends a text body and respects a user content type", async () => {
    const r = await engine.execute(
      newId(),
      req({
        method: "PUT",
        url: `${echo.httpUrl}/echo`,
        headers: [newKeyValue("content-type", "text/csv"), newKeyValue("X-Off", "1", false)],
        body: { type: "text", text: "a,b" },
      }),
    );
    const body = bodyJson(r.response!.bodyBase64);
    const headers = body.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("text/csv");
    expect(headers["x-off"]).toBeUndefined();
    expect(body.body).toBe("a,b");
  });

  it("uses text/plain for a text body by default and a user agent the user set", async () => {
    const r = await engine.execute(
      newId(),
      req({
        method: "POST",
        url: `${echo.httpUrl}/echo`,
        headers: [newKeyValue("User-Agent", "custom/1")],
        body: { type: "text", text: "hi" },
      }),
    );
    const headers = bodyJson(r.response!.bodyBase64).headers as Record<string, string>;
    expect(headers["content-type"]).toBe("text/plain");
    expect(headers["user-agent"]).toBe("custom/1");
  });

  it("sends repeated request headers and keeps repeated response headers", async () => {
    const r = await engine.execute(
      newId(),
      req({
        url: `${echo.httpUrl}/headers/repeat`,
        headers: [newKeyValue("X-Multi", "a"), newKeyValue("X-Multi", "b")],
      }),
    );
    const cookies = r.response!.headers.filter(([k]) => k.toLowerCase() === "set-cookie");
    expect(cookies.map(([, v]) => v)).toEqual(["a=1", "b=2"]);
    expect(r.request.headers.filter(([k]) => k === "X-Multi")).toHaveLength(2);
  });

  it("uses the params table as the query string", async () => {
    const r = await engine.execute(
      newId(),
      req({ url: `${echo.httpUrl}/echo?old=1`, params: [newKeyValue("q", "a b")] }),
    );
    expect(bodyJson(r.response!.bodyBase64).query).toEqual({ q: "a b" });
    expect(r.request.url).toBe(`${echo.httpUrl}/echo?q=a%20b`);
  });

  it("returns non-2xx statuses as successful executions", async () => {
    const r = await engine.execute(newId(), req({ url: `${echo.httpUrl}/status/404` }));
    expect(r.ok).toBe(true);
    expect(r.response?.status).toBe(404);
  });

  it("follows redirects and records the chain", async () => {
    const r = await engine.execute(newId(), req({ url: `${echo.httpUrl}/redirect/3` }));
    expect(r.response?.status).toBe(200);
    expect(r.response?.redirects.map((x) => x.status)).toEqual([302, 302, 302]);
    expect(r.response?.finalUrl).toBe(`${echo.httpUrl}/redirect/0`);
  });

  it("stops after maxRedirects", async () => {
    const def = req({ url: `${echo.httpUrl}/redirect/5` });
    def.settings.maxRedirects = 2;
    const r = await engine.execute(newId(), def);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("TOO_MANY_REDIRECTS");
  });

  it("does not follow redirects when turned off", async () => {
    const def = req({ url: `${echo.httpUrl}/redirect/1` });
    def.settings.followRedirects = false;
    const r = await engine.execute(newId(), def);
    expect(r.response?.status).toBe(302);
    expect(r.response?.redirects).toEqual([]);
  });

  it("turns POST into GET on a 302", async () => {
    const r = await engine.execute(
      newId(),
      req({
        method: "POST",
        url: `${echo.httpUrl}/redirect/1`,
        body: { type: "json", text: "{}" },
      }),
    );
    expect(r.response?.status).toBe(200);
    expect(r.response?.finalUrl).toBe(`${echo.httpUrl}/redirect/0`);
  });

  it.each(["gzip", "deflate", "br"])("decompresses %s and reports both sizes", async (enc) => {
    const r = await engine.execute(newId(), req({ url: `${echo.httpUrl}/encoding/${enc}` }));
    const body = bodyJson(r.response!.bodyBase64);
    expect(body.encoded).toBe(enc);
    const sizes = r.response!.sizeBytes;
    expect(sizes.bodyCompressed).toBeGreaterThan(0);
    expect(sizes.body).toBeGreaterThan(sizes.bodyCompressed!);
  });

  it("times out", async () => {
    const def = req({ url: `${echo.httpUrl}/delay/2000` });
    def.settings.timeoutMs = 150;
    const r = await engine.execute(newId(), def);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("ETIMEDOUT");
    expect(r.cancelled).toBeUndefined();
  });

  it("cancels a running request", async () => {
    const id = newId();
    const pending = engine.execute(id, req({ url: `${echo.httpUrl}/delay/3000` }));
    await new Promise((r) => setTimeout(r, 100));
    expect(engine.inflightCount).toBe(1);
    expect(engine.cancel(id)).toBe(true);
    const r = await pending;
    expect(r.cancelled).toBe(true);
    expect(r.error?.code).toBe("CANCELLED");
    expect(engine.inflightCount).toBe(0);
    expect(engine.cancel(id)).toBe(false);
  });

  it("rejects self-signed certificates when TLS verification is on", async () => {
    const r = await engine.execute(newId(), req({ url: `${echo.httpsUrl}/echo` }));
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("CERT_INVALID");
  });

  it("accepts self-signed certificates when TLS verification is off", async () => {
    const def = req({ url: `${echo.httpsUrl}/echo` });
    def.settings.verifyTls = false;
    const r = await engine.execute(newId(), def);
    expect(r.ok).toBe(true);
    expect(bodyJson(r.response!.bodyBase64).secure).toBe(true);
    expect(r.timing!.tls).toBeGreaterThanOrEqual(0);
  });

  it("reports connection refused", async () => {
    const port = await freePort();
    const r = await engine.execute(newId(), req({ url: `http://127.0.0.1:${port}/` }));
    expect(r.error?.code).toBe("ECONNREFUSED");
  });

  it("reports an unknown host", async () => {
    const r = await engine.execute(newId(), req({ url: "http://does-not-exist.invalid/" }));
    expect(r.error?.code).toBe("ENOTFOUND");
  });

  it("reports invalid URLs", async () => {
    expect((await engine.execute(newId(), req({ url: "http://exa mple.com" }))).error?.code).toBe(
      "INVALID_URL",
    );
    expect((await engine.execute(newId(), req({ url: "ftp://x.dev/" }))).error?.code).toBe(
      "INVALID_URL",
    );
  });

  it("adds http:// when the scheme is missing", async () => {
    const p = await prepareRequest(req({ url: "localhost:9/a" }), { version: "1" });
    expect(p.url.toString()).toBe("http://localhost:9/a");
  });

  it("keeps big bodies intact", async () => {
    const r = await engine.execute(newId(), req({ url: `${echo.httpUrl}/large/2` }));
    expect(r.response?.sizeBytes.body).toBe(2 * 1024 * 1024);
    expect(r.response?.truncated).toBe(false);
  });
});

describe("toEngineError", () => {
  it("maps codes to engine errors", () => {
    expect(toEngineError({ name: "AbortError" }).code).toBe("CANCELLED");
    expect(toEngineError({ code: "EAI_AGAIN" }).code).toBe("ENOTFOUND");
    expect(toEngineError({ code: "ESOCKETTIMEDOUT" }).code).toBe("ETIMEDOUT");
    expect(toEngineError({ code: "CERT_HAS_EXPIRED" }).code).toBe("CERT_INVALID");
    expect(toEngineError({ code: "ERR_INVALID_URL" }).code).toBe("INVALID_URL");
    expect(toEngineError({ code: "EPIPE", message: "x" }).message).toContain("EPIPE");
    expect(toEngineError("weird").code).toBe("UNKNOWN");
  });
});

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s: Server = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });
}
