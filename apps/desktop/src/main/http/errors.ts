import { RequestBuildError, type ExecutionErrorCode } from "@dispatch/shared";

export class EngineError extends Error {
  constructor(
    readonly code: ExecutionErrorCode,
    message?: string,
  ) {
    super(message ?? FRIENDLY_MESSAGES[code]);
    this.name = "EngineError";
  }
}

export const FRIENDLY_MESSAGES: Record<ExecutionErrorCode, string> = {
  ENOTFOUND: "Could not resolve the host name. Check the URL and your network connection.",
  ECONNREFUSED: "The connection was refused. Is the server running on that host and port?",
  ETIMEDOUT: "The request timed out.",
  CERT_INVALID:
    "The server's TLS certificate could not be verified. Turn off TLS verification for this request if you trust the server.",
  TOO_MANY_REDIRECTS: "Too many redirects.",
  INVALID_URL: "The URL is not valid.",
  CANCELLED: "The request was cancelled.",
  UNKNOWN: "The request failed.",
};

const CERT_ERROR_CODES = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_UNTRUSTED",
  "CERT_REVOKED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "HOSTNAME_MISMATCH",
]);

/** Map a Node/network error to one of the engine's error codes with a friendly message. */
export function toEngineError(err: unknown): EngineError {
  if (err instanceof EngineError) return err;
  if (err instanceof RequestBuildError) return new EngineError("UNKNOWN", err.message);
  const e = err as { code?: unknown; name?: unknown; message?: unknown } | null;
  const code = typeof e?.code === "string" ? e.code : "";
  const name = typeof e?.name === "string" ? e.name : "";
  const detail = typeof e?.message === "string" ? e.message : String(err);

  if (name === "AbortError" || code === "ABORT_ERR") return new EngineError("CANCELLED");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return new EngineError("ENOTFOUND");
  if (code === "ECONNREFUSED") return new EngineError("ECONNREFUSED");
  if (code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT") return new EngineError("ETIMEDOUT");
  if (CERT_ERROR_CODES.has(code)) {
    return new EngineError("CERT_INVALID", `${FRIENDLY_MESSAGES.CERT_INVALID} (${code})`);
  }
  if (code === "ERR_INVALID_URL") return new EngineError("INVALID_URL");
  return new EngineError(
    "UNKNOWN",
    code ? `${FRIENDLY_MESSAGES.UNKNOWN} (${code}: ${detail})` : detail,
  );
}
