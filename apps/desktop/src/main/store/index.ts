import { SecretStore, type Encryptor } from "../secrets";
import { LocalDb } from "./db";
import { EnvironmentsRepo } from "./environments";
import { HistoryRepo } from "./history";
import { ItemsRepo } from "./items";
import { KvRepo } from "./kv";

export type LocalStore = {
  db: LocalDb;
  items: ItemsRepo;
  environments: EnvironmentsRepo;
  history: HistoryRepo;
  kv: KvRepo;
  secrets: SecretStore;
};

/** Used when no encryptor is given (tests): secrets live only for the session. */
const NO_ENCRYPTION: Encryptor = {
  isEncryptionAvailable: () => false,
  encryptString: () => {
    throw new Error("Encryption is not available.");
  },
  decryptString: () => {
    throw new Error("Encryption is not available.");
  },
};

/** Open the local database (`null` = in memory, for tests) and its repositories. */
export async function openLocalStore(
  filePath: string | null,
  encryptor: Encryptor = NO_ENCRYPTION,
): Promise<LocalStore> {
  const db = await LocalDb.open(filePath);
  const kv = new KvRepo(db);
  const secrets = new SecretStore(kv, encryptor);
  return {
    db,
    items: new ItemsRepo(db),
    environments: new EnvironmentsRepo(db, kv, secrets),
    history: new HistoryRepo(db),
    kv,
    secrets,
  };
}

export { LocalDb } from "./db";
