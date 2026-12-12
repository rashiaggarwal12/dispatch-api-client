import type { KvRepo } from "./store/kv";

/** The parts of Electron's `safeStorage` we use, so the store can be tested without Electron. */
export type Encryptor = {
  isEncryptionAvailable: () => boolean;
  encryptString: (plain: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
  /**
   * Linux only: the keyring backend in use. "basic_text" means no keyring was found and
   * Electron would encrypt with a fixed, built-in password.
   */
  getSelectedStorageBackend?: () => string;
};

/**
 * Whether values can be stored encrypted with a key only this OS user has. Linux's
 * "basic_text" fallback uses a hard-coded password, so it counts as no encryption.
 */
export function encryptsSecurely(encryptor: Encryptor): boolean {
  if (!encryptor.isEncryptionAvailable()) return false;
  let backend: string | undefined;
  try {
    backend = encryptor.getSelectedStorageBackend?.();
  } catch {
    backend = undefined; // not available on this platform
  }
  return backend !== "basic_text";
}

export const SECRET_PREFIX = "secret:";

/**
 * Secret values (secret variables, tokens) encrypted with the OS keychain and kept in the `kv`
 * table under `secret:<key>`. When encryption isn't available they are held in memory for this
 * session only and never written to disk.
 */
export class SecretStore {
  private readonly sessionOnly = new Map<string, string>();
  readonly persistent: boolean;

  constructor(
    private readonly kv: KvRepo,
    private readonly encryptor: Encryptor,
  ) {
    this.persistent = encryptsSecurely(encryptor);
  }

  get(key: string): string | undefined {
    if (!this.persistent) return this.sessionOnly.get(key);
    const blob = this.kv.get<string>(SECRET_PREFIX + key);
    if (typeof blob !== "string") return undefined;
    try {
      return this.encryptor.decryptString(Buffer.from(blob, "base64"));
    } catch {
      // A blob from another OS user or machine can't be decrypted; treat it as missing.
      return undefined;
    }
  }

  set(key: string, value: string): void {
    if (!this.persistent) {
      this.sessionOnly.set(key, value);
      return;
    }
    this.kv.set(SECRET_PREFIX + key, this.encryptor.encryptString(value).toString("base64"));
  }

  delete(key: string): void {
    this.sessionOnly.delete(key);
    this.kv.delete(SECRET_PREFIX + key);
  }

  /** Remove every secret whose key starts with `prefix`, keeping those in `keep`. */
  deleteByPrefix(prefix: string, keep: ReadonlySet<string> = new Set()): void {
    for (const key of [...this.sessionOnly.keys()]) {
      if (key.startsWith(prefix) && !keep.has(key)) this.sessionOnly.delete(key);
    }
    for (const full of this.kv.keys(SECRET_PREFIX + prefix)) {
      if (!keep.has(full.slice(SECRET_PREFIX.length))) this.kv.delete(full);
    }
  }
}
