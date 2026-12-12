import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newId } from "@dispatch/shared";
import { encryptsSecurely, type Encryptor } from "../src/main/secrets";
import { openLocalStore } from "../src/main/store";

/** A stand-in for safeStorage: reversible, but the stored bytes never equal the plain text. */
const fakeEncryptor: Encryptor = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(Buffer.from(`enc:${plain}`, "utf8").map((b) => b ^ 0x5a)),
  decryptString: (blob) => {
    const text = Buffer.from(blob.map((b) => b ^ 0x5a)).toString("utf8");
    if (!text.startsWith("enc:")) throw new Error("bad blob");
    return text.slice(4);
  },
};

function tmpFile(): string {
  return join(mkdtempSync(join(tmpdir(), "dispatch-secrets-")), "dispatch.db");
}

describe("SecretStore", () => {
  it("stores values encrypted under the secret: prefix and reads them back", async () => {
    const store = await openLocalStore(null, fakeEncryptor);
    store.secrets.set("token", "s3cret-value");
    expect(store.secrets.persistent).toBe(true);
    expect(store.secrets.get("token")).toBe("s3cret-value");
    const raw = store.db.get<{ value: string }>("SELECT value FROM kv WHERE key = 'secret:token'");
    expect(raw?.value).toBeDefined();
    expect(raw?.value).not.toContain("s3cret-value");
    store.secrets.delete("token");
    expect(store.secrets.get("token")).toBeUndefined();
  });

  it("treats a blob it can't decrypt as missing", async () => {
    const store = await openLocalStore(null, fakeEncryptor);
    store.kv.set("secret:x", Buffer.from("garbage").toString("base64"));
    expect(store.secrets.get("x")).toBeUndefined();
  });

  it("keeps secrets in memory only when encryption isn't available", async () => {
    const file = tmpFile();
    const store = await openLocalStore(file);
    expect(store.secrets.persistent).toBe(false);
    store.secrets.set("token", "s3cret-value");
    expect(store.secrets.get("token")).toBe("s3cret-value");
    expect(store.kv.keys("secret:")).toEqual([]);
    store.db.close();
    const reopened = await openLocalStore(file);
    expect(reopened.secrets.get("token")).toBeUndefined();
  });

  it("treats Linux's basic_text fallback (a built-in password) as no encryption", async () => {
    const store = await openLocalStore(null, {
      ...fakeEncryptor,
      getSelectedStorageBackend: () => "basic_text",
    });
    expect(store.secrets.persistent).toBe(false);
    store.secrets.set("token", "s3cret-value");
    expect(store.kv.keys("secret:")).toEqual([]);
  });

  it("uses a real keyring backend, and platforms without the backend check", () => {
    const keyring = { ...fakeEncryptor, getSelectedStorageBackend: () => "gnome_libsecret" };
    expect(encryptsSecurely(keyring)).toBe(true);
    const throws = {
      ...fakeEncryptor,
      getSelectedStorageBackend: (): string => {
        throw new Error("not supported on this platform");
      },
    };
    expect(encryptsSecurely(throws)).toBe(true);
    expect(encryptsSecurely(fakeEncryptor)).toBe(true);
    expect(encryptsSecurely({ ...fakeEncryptor, isEncryptionAvailable: () => false })).toBe(false);
  });

  it("deletes by prefix, keeping the listed keys", async () => {
    const store = await openLocalStore(null, fakeEncryptor);
    store.secrets.set("env:a:1", "x1x");
    store.secrets.set("env:a:2", "x2x");
    store.secrets.set("env:b:1", "y1y");
    store.secrets.deleteByPrefix("env:a:", new Set(["env:a:2"]));
    expect(store.secrets.get("env:a:1")).toBeUndefined();
    expect(store.secrets.get("env:a:2")).toBe("x2x");
    expect(store.secrets.get("env:b:1")).toBe("y1y");
  });
});

describe("EnvironmentsRepo", () => {
  it("never writes secret values into the environments table", async () => {
    const file = tmpFile();
    const store = await openLocalStore(file, fakeEncryptor);
    const env = store.environments.create("Dev");
    store.environments.save({
      ...env,
      variables: [
        { id: newId(), key: "baseUrl", value: "http://localhost", enabled: true, secret: false },
        { id: newId(), key: "token", value: "tok-123456", enabled: true, secret: true },
      ],
    });
    const row = store.db.get<{ data: string }>("SELECT data FROM environments WHERE id = ?", [
      env.id,
    ]);
    expect(row?.data).toContain("http://localhost");
    expect(row?.data).not.toContain("tok-123456");
    store.db.close();

    const reopened = await openLocalStore(file, fakeEncryptor);
    const vars = reopened.environments.get(env.id)?.variables;
    expect(vars?.map((v) => v.value)).toEqual(["http://localhost", "tok-123456"]);
  });

  it("drops a secret when the variable is removed or made plain", async () => {
    const store = await openLocalStore(null, fakeEncryptor);
    const env = store.environments.create("Dev");
    const v = { id: newId(), key: "token", value: "tok-123456", enabled: true, secret: true };
    store.environments.save({ ...env, variables: [v] });
    store.environments.save({ ...env, variables: [{ ...v, secret: false }] });
    expect(store.kv.keys("secret:")).toEqual([]);
    expect(store.environments.get(env.id)?.variables[0]?.value).toBe("tok-123456");
  });

  it("creates Globals once, lists it first and protects it", async () => {
    const store = await openLocalStore(null);
    store.environments.create("Alpha");
    const globals = store.environments.globals();
    expect(store.environments.globals().id).toBe(globals.id);
    expect(store.environments.list().map((e) => e.name)).toEqual(["Globals", "Alpha"]);
    expect(() => store.environments.save({ ...globals, name: "Other" })).toThrow(/Globals/);
    expect(() => store.environments.setActiveId(globals.id)).toThrow(/always active/);
  });

  it("tracks the active environment and clears it on delete", async () => {
    const store = await openLocalStore(null, fakeEncryptor);
    const env = store.environments.create("Dev");
    store.environments.save({
      ...env,
      variables: [{ id: newId(), key: "t", value: "secret-v", enabled: true, secret: true }],
    });
    store.environments.setActiveId(env.id);
    expect(store.environments.getActiveId()).toBe(env.id);
    store.environments.delete(env.id);
    expect(store.environments.getActiveId()).toBeNull();
    expect(store.environments.list().map((e) => e.name)).toEqual([]);
    expect(store.environments.get(env.id)?.deleted).toBe(true);
    expect(store.kv.keys("secret:")).toEqual([]);
    expect(() => store.environments.setActiveId(env.id)).toThrow(/doesn't exist/);
    store.environments.setActiveId(null);
  });
});
