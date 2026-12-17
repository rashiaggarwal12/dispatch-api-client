import { z } from "zod";

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export const HttpMethodSchema = z.enum(HTTP_METHODS);
export type HttpMethod = z.infer<typeof HttpMethodSchema>;

export const KeyValueSchema = z.object({
  id: z.string().min(1),
  key: z.string(),
  value: z.string(),
  enabled: z.boolean(),
  description: z.string().optional(),
});
export type KeyValue = z.infer<typeof KeyValueSchema>;

export const MultipartFieldSchema = KeyValueSchema.extend({
  kind: z.enum(["text", "file"]),
  filePath: z.string().optional(),
});
export type MultipartField = z.infer<typeof MultipartFieldSchema>;

export const RequestBodySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("json"), text: z.string() }),
  z.object({ type: z.literal("text"), text: z.string(), contentType: z.string().optional() }),
  z.object({ type: z.literal("form-urlencoded"), fields: z.array(KeyValueSchema) }),
  z.object({ type: z.literal("multipart"), fields: z.array(MultipartFieldSchema) }),
  z.object({
    type: z.literal("graphql"),
    query: z.string(),
    variables: z.string(),
    operationName: z.string().optional(),
  }),
]);
export type RequestBody = z.infer<typeof RequestBodySchema>;

export const AuthSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("inherit") }),
  z.object({ type: z.literal("bearer"), token: z.string() }),
  z.object({ type: z.literal("basic"), username: z.string(), password: z.string() }),
  z.object({
    type: z.literal("apikey"),
    key: z.string(),
    value: z.string(),
    in: z.enum(["header", "query"]),
  }),
]);
export type Auth = z.infer<typeof AuthSchema>;

export const ASSERTION_SOURCES = [
  "status",
  "header",
  "jsonpath",
  "body_text",
  "response_time_ms",
  "size_bytes",
] as const;
export const ASSERTION_OPERATORS = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "not_contains",
  "exists",
  "not_exists",
  "matches_regex",
  "is_type",
] as const;

export const AssertionSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean(),
  source: z.enum(ASSERTION_SOURCES),
  path: z.string().optional(),
  operator: z.enum(ASSERTION_OPERATORS),
  expected: z.string().optional(),
});
export type Assertion = z.infer<typeof AssertionSchema>;

export const CAPTURE_SOURCES = ["jsonpath", "header", "status", "body_text"] as const;

/** Save a value from the response into a variable after each send (request chaining). */
export const CaptureSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean(),
  source: z.enum(CAPTURE_SOURCES),
  /** The JSONPath or header name. */
  path: z.string().optional(),
  /** The variable to set, without braces. */
  variable: z.string().max(200),
  /** Create the variable as a secret when it doesn't exist yet. */
  secret: z.boolean().optional(),
});
export type Capture = z.infer<typeof CaptureSchema>;

export const RequestSettingsSchema = z.object({
  timeoutMs: z.number().int().min(0).max(600_000),
  followRedirects: z.boolean(),
  maxRedirects: z.number().int().min(0).max(50),
  verifyTls: z.boolean(),
});
export type RequestSettings = z.infer<typeof RequestSettingsSchema>;

export const DEFAULT_REQUEST_SETTINGS: RequestSettings = {
  timeoutMs: 30_000,
  followRedirects: true,
  maxRedirects: 10,
  verifyTls: true,
};

export const REQUEST_PROTOCOLS = ["http", "websocket"] as const;
export type RequestProtocol = (typeof REQUEST_PROTOCOLS)[number];

export const RequestDefSchema = z.object({
  /** A WebSocket request uses the URL, params, headers, auth and settings for its handshake. */
  protocol: z.enum(REQUEST_PROTOCOLS).default("http"),
  method: HttpMethodSchema,
  url: z.string().max(65_536),
  params: z.array(KeyValueSchema),
  headers: z.array(KeyValueSchema),
  body: RequestBodySchema,
  auth: AuthSchema,
  assertions: z.array(AssertionSchema),
  /** Older data has no captures. */
  captures: z.array(CaptureSchema).default(() => []),
  settings: RequestSettingsSchema,
});
export type RequestDef = z.infer<typeof RequestDefSchema>;

export const ItemKindSchema = z.enum(["collection", "folder", "request"]);
export type ItemKind = z.infer<typeof ItemKindSchema>;

export const ItemSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid().nullable(),
  parentId: z.string().uuid().nullable(),
  kind: ItemKindSchema,
  name: z.string().min(1).max(200),
  sortOrder: z.number(),
  request: RequestDefSchema.optional(),
  auth: AuthSchema.optional(),
  variables: z.array(KeyValueSchema).optional(),
  description: z.string().max(10_000).optional(),
  version: z.number().int().min(0),
  updatedAt: z.string(),
  deleted: z.boolean(),
});
export type Item = z.infer<typeof ItemSchema>;

export const EnvVariableSchema = KeyValueSchema.extend({ secret: z.boolean() });
export type EnvVariable = z.infer<typeof EnvVariableSchema>;

export const EnvironmentSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid().nullable(),
  name: z.string().min(1).max(200),
  variables: z.array(EnvVariableSchema),
  version: z.number().int().min(0),
  updatedAt: z.string(),
  deleted: z.boolean(),
});
export type Environment = z.infer<typeof EnvironmentSchema>;

export const ERROR_CODES = [
  "ENOTFOUND",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "CERT_INVALID",
  "TOO_MANY_REDIRECTS",
  "INVALID_URL",
  "CANCELLED",
  "UNKNOWN",
] as const;
export type ExecutionErrorCode = (typeof ERROR_CODES)[number];

export type Timing = {
  dns: number;
  tcp: number;
  tls: number;
  ttfb: number;
  download: number;
  total: number;
};

export type ExecutionResult = {
  executionId: string;
  ok: boolean;
  /** true when the request was cancelled by the user */
  cancelled?: boolean;
  error?: { code: ExecutionErrorCode; message: string };
  request: { method: string; url: string; headers: [string, string][]; bodyPreview?: string };
  response?: {
    status: number;
    statusText: string;
    headers: [string, string][];
    bodyBase64: string;
    contentType?: string;
    sizeBytes: { headers: number; body: number; bodyCompressed?: number };
    truncated: boolean;
    finalUrl: string;
    redirects: { status: number; url: string }[];
  };
  timing?: Timing;
  assertions: { id: string; passed: boolean; actual?: string; message: string }[];
  /** Values saved into variables after the response arrived. */
  captures?: CaptureResult[];
  unresolvedVariables: string[];
};

export type CaptureResult = {
  id: string;
  variable: string;
  /** The value was found and saved. */
  saved: boolean;
  /** The saved value, shortened; masked when the variable is secret. */
  value?: string;
  message: string;
};

/** Input to `http.send` over IPC. */
export const SendRequestInputSchema = z.object({
  executionId: z.string().uuid(),
  request: RequestDefSchema,
  /** The saved request this came from, so `inherit` auth can use its folders and collection. */
  itemId: z.string().uuid().nullable().optional(),
});
export type SendRequestInput = z.infer<typeof SendRequestInputSchema>;

export const CancelRequestInputSchema = z.object({ executionId: z.string().uuid() });
export type CancelRequestInput = z.infer<typeof CancelRequestInputSchema>;
