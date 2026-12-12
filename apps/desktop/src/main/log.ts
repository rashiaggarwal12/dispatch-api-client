import log from "electron-log/main";
import { LogMasker } from "./log-mask";

log.initialize();

export const logMasker = new LogMasker();

// Every log line passes through the masker before it reaches any transport.
log.hooks.push((message) => ({ ...message, data: message.data.map((d) => logMasker.mask(d)) }));

export { log };
