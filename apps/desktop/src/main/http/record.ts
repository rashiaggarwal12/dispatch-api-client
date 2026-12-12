import {
  authSecrets,
  maskHeaders,
  maskRequestDef,
  maskText,
  resolveAuth,
  type Auth,
  type ExecutionResult,
  type RequestDef,
} from "@dispatch/shared";

/**
 * Copies of a request and its result that are safe to keep in history: credentials, sensitive
 * headers and the given secret values are masked.
 */
export function maskForHistory(
  def: RequestDef,
  result: ExecutionResult,
  parentAuths: (Auth | undefined)[] = [],
  extraSecrets: readonly string[] = [],
): { request: RequestDef; result: ExecutionResult } {
  const secrets = [...extraSecrets, ...authSecrets(resolveAuth(def.auth, parentAuths))];
  return {
    request: maskRequestDef(def, secrets),
    result: {
      ...result,
      request: {
        ...result.request,
        url: maskText(result.request.url, secrets),
        headers: maskHeaders(result.request.headers, secrets),
        ...(result.request.bodyPreview !== undefined
          ? { bodyPreview: maskText(result.request.bodyPreview, secrets) }
          : {}),
      },
    },
  };
}
