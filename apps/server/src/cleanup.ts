import type { Repository } from "./db/types.js";

export const EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Delete activity events older than 30 days now, then every 24 h. Returns a stop function. */
export function scheduleEventCleanup(
  repo: Repository,
  log: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void },
): () => void {
  const run = async (): Promise<void> => {
    try {
      const deleted = await repo.deleteEventsBefore(new Date(Date.now() - EVENT_RETENTION_MS));
      log.info({ deleted }, "cleaned up old sync events");
    } catch (err) {
      log.warn({ err: (err as Error).message }, "sync event cleanup failed");
    }
  };
  void run();
  const timer = setInterval(() => void run(), DAY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
