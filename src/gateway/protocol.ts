import { z } from "zod";

// ============================================================
// Gateway Protocol Types
// ============================================================

export const MessageRoleSchema = z.enum(["user", "assistant", "system"]);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

// ---- Inbound (client → gateway) ----

export const SendMessageSchema = z.object({
  type: z.literal("message.send"),
  sessionId: z.string(),
  content: z.string(),
  role: MessageRoleSchema.default("user"),
});

export const SessionCreateSchema = z.object({
  type: z.literal("session.create"),
  sessionId: z.string().optional(),
  channel: z.string().default("webchat"),
  userId: z.string().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const SessionResetSchema = z.object({
  type: z.literal("session.reset"),
  sessionId: z.string(),
});

export const PingSchema = z.object({
  type: z.literal("ping"),
  ts: z.number().optional(),
});

export const InboundMessageSchema = z.discriminatedUnion("type", [
  SendMessageSchema,
  SessionCreateSchema,
  SessionResetSchema,
  PingSchema,
]);

export type InboundMessage = z.infer<typeof InboundMessageSchema>;

// ---- Outbound (gateway → client) ----

export interface MessageStartEvent {
  type: "message.start";
  sessionId: string;
  messageId: string;
}

export interface MessageDeltaEvent {
  type: "message.delta";
  sessionId: string;
  messageId: string;
  content: string;
}

export interface MessageDoneEvent {
  type: "message.done";
  sessionId: string;
  messageId: string;
  content: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
  };
}

export interface MessageErrorEvent {
  type: "message.error";
  sessionId: string;
  error: string;
}

export interface SessionCreatedEvent {
  type: "session.created";
  sessionId: string;
  channel: string;
}

export interface SessionResetEvent {
  type: "session.reset";
  sessionId: string;
}

export interface PongEvent {
  type: "pong";
  ts: number;
}

export interface StatusEvent {
  type: "status";
  gateway: string;
  version: string;
  sessions: number;
}

export type OutboundEvent =
  | MessageStartEvent
  | MessageDeltaEvent
  | MessageDoneEvent
  | MessageErrorEvent
  | SessionCreatedEvent
  | SessionResetEvent
  | PongEvent
  | StatusEvent;

// ============================================================
// Helpers
// ============================================================

export function parseInbound(raw: string): InboundMessage | null {
  try {
    const json = JSON.parse(raw) as unknown;
    return InboundMessageSchema.parse(json);
  } catch {
    return null;
  }
}

export function encodeOutbound(event: OutboundEvent): string {
  return JSON.stringify(event);
}
