import { z } from "zod";
import { RequestDefSchema } from "@dispatch/shared";

/** The event main sends WebSocket activity on, in batches. */
export const WS_EVENTS = "ws:events";

/** Messages larger than this are refused by the client (the connection closes with 1009). */
export const MAX_WS_MESSAGE_BYTES = 16 * 1024 * 1024;
/** The renderer is sent at most this much of each message. */
export const WS_MESSAGE_PREVIEW_BYTES = 1024 * 1024;
/** Outgoing messages are limited to this size. */
export const MAX_WS_SEND_CHARS = 10 * 1024 * 1024;

export type WsHandshake = { status: number; headers: [string, string][] };

/** Something that happened on a connection. `at` is milliseconds since the epoch. */
export type WsEvent =
  | {
      connectionId: string;
      kind: "open";
      at: number;
      /** The URL connected to, with secret values masked. */
      url: string;
      /** The subprotocol the server picked, or "". */
      protocol: string;
      handshake: WsHandshake | null;
    }
  | {
      connectionId: string;
      kind: "message";
      at: number;
      direction: "in" | "out";
      binary: boolean;
      /** Text messages: the text (secrets masked in outgoing ones), cut at the preview size. */
      text?: string;
      /** Binary messages: the bytes, cut at the preview size. */
      base64?: string;
      size: number;
      truncated: boolean;
    }
  | {
      connectionId: string;
      kind: "error";
      at: number;
      message: string;
      /** The HTTP status when the server refused the handshake. */
      status?: number;
    }
  | {
      connectionId: string;
      kind: "close";
      at: number;
      code: number;
      reason: string;
      /** The user closed it (rather than the server or the network). */
      byUser: boolean;
    };

export const WsConnectInputSchema = z.object({
  connectionId: z.string().uuid(),
  request: RequestDefSchema,
  itemId: z.string().uuid().nullable().optional(),
});
export type WsConnectInput = z.infer<typeof WsConnectInputSchema>;

export const WsSendInputSchema = z.object({
  connectionId: z.string().uuid(),
  text: z.string().max(MAX_WS_SEND_CHARS),
});
export type WsSendInput = z.infer<typeof WsSendInputSchema>;

/** Close codes a client may send: 1000 (normal) or an application code 3000-4999. */
export const WsCloseInputSchema = z.object({
  connectionId: z.string().uuid(),
  code: z
    .number()
    .int()
    .refine((c) => c === 1000 || (c >= 3000 && c <= 4999), "Use 1000 or a code from 3000 to 4999.")
    .optional(),
  // The protocol allows 123 bytes of UTF-8.
  reason: z
    .string()
    .refine((r) => new TextEncoder().encode(r).length <= 123, "The reason is too long.")
    .optional(),
});
export type WsCloseInput = z.infer<typeof WsCloseInputSchema>;
