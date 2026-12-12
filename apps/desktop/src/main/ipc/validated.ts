import type { z } from "zod";

/** Minimal shape of `ipcMain` we depend on, so handlers can be tested without Electron. */
export type IpcMainLike = {
  handle: (channel: string, listener: (event: IpcEventLike, ...args: unknown[]) => unknown) => void;
};

export type IpcEventLike = { senderFrame?: { url: string } | null };

export type Logger = { warn: (...args: unknown[]) => void };

export class IpcValidationError extends Error {
  constructor(
    readonly channel: string,
    readonly issues: string[],
  ) {
    super(`Invalid input for ${channel}: ${issues.join("; ")}`);
    this.name = "IpcValidationError";
  }
}

export type ValidatedRegistrar = <S extends z.ZodTypeAny, R>(
  channel: string,
  schema: S,
  fn: (input: z.infer<S>) => R | Promise<R>,
) => void;

/**
 * Build a `handle` function that validates every payload with zod before calling the handler,
 * and refuses calls from frames that are not the app's own page. Invalid input is rejected and
 * logged without the payload.
 */
export function createRegistrar(
  ipcMain: IpcMainLike,
  opts: { isTrustedSender: (url: string) => boolean; logger: Logger },
): ValidatedRegistrar {
  return (channel, schema, fn) => {
    ipcMain.handle(channel, async (event, payload) => {
      const url = event.senderFrame?.url ?? "";
      if (!opts.isTrustedSender(url)) {
        opts.logger.warn(`ipc: refused ${channel} from untrusted sender`);
        throw new Error("Untrusted sender");
      }
      const parsed = schema.safeParse(payload);
      if (!parsed.success) {
        const issues = parsed.error.issues.map(
          (i) => `${i.path.join(".") || "(root)"}: ${i.message}`,
        );
        opts.logger.warn(`ipc: rejected invalid input on ${channel} (${issues.length} issues)`);
        throw new IpcValidationError(channel, issues);
      }
      return fn(parsed.data);
    });
  };
}
