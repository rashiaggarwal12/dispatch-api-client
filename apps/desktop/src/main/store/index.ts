import { LocalDb } from "./db";
import { HistoryRepo } from "./history";
import { ItemsRepo } from "./items";
import { KvRepo } from "./kv";

export type LocalStore = {
  db: LocalDb;
  items: ItemsRepo;
  history: HistoryRepo;
  kv: KvRepo;
};

/** Open the local database (`null` = in memory, for tests) and its repositories. */
export async function openLocalStore(filePath: string | null): Promise<LocalStore> {
  const db = await LocalDb.open(filePath);
  return { db, items: new ItemsRepo(db), history: new HistoryRepo(db), kv: new KvRepo(db) };
}

export { LocalDb } from "./db";
