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
    response = {
      ...response,
      ...(masked !== text ? { bodyBase64: Buffer.from(masked, "utf8").toString("base64") } : {}),
      // A secret in the URL comes back in the final URL and any redirect URLs.
      finalUrl: maskText(response.finalUrl, secrets),
      redirects: response.redirects.map((r) => ({ ...r, url: maskText(r.url, secrets) })),
      // e.g. a Location header pointing at the URL with the secret in it
      headers: response.headers.map(([k, v]): [string, string] => [k, maskText(v, secrets)]),
    };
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
