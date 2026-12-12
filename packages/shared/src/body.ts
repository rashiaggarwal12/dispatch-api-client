import type { KeyValue, RequestBody } from "./schemas.js";

/** A request body that can't be built, for example GraphQL variables that aren't valid JSON. */
export class RequestBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RequestBuildError";
  }
}

/** Encode enabled fields as `application/x-www-form-urlencoded` (spaces become `+`). */
export function encodeFormUrlencoded(fields: KeyValue[]): string {
  const params = new URLSearchParams();
  for (const f of fields) {
    if (f.enabled && f.key !== "") params.append(f.key, f.value);
  }
  return params.toString();
}

/** The JSON payload for a GraphQL body: `{ query, variables, operationName? }`. */
export function graphqlPayload(body: Extract<RequestBody, { type: "graphql" }>): string {
  let variables: unknown = {};
  if (body.variables.trim() !== "") {
    try {
      variables = JSON.parse(body.variables);
    } catch {
      throw new RequestBuildError("GraphQL variables are not valid JSON.");
    }
    if (typeof variables !== "object" || variables === null || Array.isArray(variables)) {
      throw new RequestBuildError("GraphQL variables must be a JSON object.");
    }
  }
  const operationName = body.operationName?.trim();
  return JSON.stringify({
    query: body.query,
    variables,
    ...(operationName ? { operationName } : {}),
  });
}
