import type { ExecutionResult, SendRequestInput } from "@dispatch/shared";
import type { EventName } from "../common/ipc";

export type AppInfo = { version: string; platform: string };

/** The typed bridge exposed on `window.api` by the preload script. */
export type DispatchApi = {
  app: {
    info: () => Promise<AppInfo>;
  };
  http: {
    send: (input: SendRequestInput) => Promise<ExecutionResult>;
    cancel: (executionId: string) => Promise<boolean>;
  };
  /** Subscribe to a main-process event. Returns an unsubscribe function. */
  on: (event: EventName, cb: (payload: unknown) => void) => () => void;
};
