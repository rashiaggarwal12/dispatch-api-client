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
  const secrets = [...extraSecrets, ...authSecrets(resolveAuth(def.auth, parentAuths))].filter(
    (s) => s !== "",
  );
  let response = result.response;
  if (response && secrets.length > 0) {
    // A server that echoes the request back would otherwise leave the secret in history.
    const text = Buffer.from(response.bodyBase64, "base64").toString("utf8");
    const masked = maskText(text, secrets);
    if (masked !== text) {
      response = { ...response, bodyBase64: Buffer.from(masked, "utf8").toString("base64") };
    }
  }
  return {
    request: maskRequestDef(def, secrets),
    result: {
      ...result,
      ...(response ? { response } : {}),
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
