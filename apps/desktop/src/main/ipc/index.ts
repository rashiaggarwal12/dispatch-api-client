import { z } from "zod";
import { CancelRequestInputSchema, SendRequestInputSchema } from "@dispatch/shared";
import { IPC } from "../../common/ipc";
import type { HttpEngine } from "../http/engine";
import type { ValidatedRegistrar } from "./validated";

export type IpcDeps = {
  engine: HttpEngine;
  appInfo: { version: string; platform: string };
};

export function registerIpcHandlers(handle: ValidatedRegistrar, deps: IpcDeps): void {
  handle(IPC.appInfo, z.undefined(), () => deps.appInfo);
  handle(IPC.httpSend, SendRequestInputSchema, (input) =>
    deps.engine.execute(input.executionId, input.request),
  );
  handle(IPC.httpCancel, CancelRequestInputSchema, (input) =>
    deps.engine.cancel(input.executionId),
  );
}
