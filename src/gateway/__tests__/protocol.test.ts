import { describe, it, expect } from "vitest";
import { parseInbound, encodeOutbound } from "../protocol.js";

describe("Gateway Protocol", () => {
  describe("parseInbound", () => {
    it("should parse ping message", () => {
      const result = parseInbound(JSON.stringify({ type: "ping", ts: 123 }));
      expect(result).toEqual({ type: "ping", ts: 123 });
    });

    it("should parse session.create", () => {
      const result = parseInbound(
        JSON.stringify({
          type: "session.create",
          channel: "webchat",
        })
      );
      expect(result?.type).toBe("session.create");
    });

    it("should parse message.send with defaults", () => {
      const result = parseInbound(
        JSON.stringify({
          type: "message.send",
          sessionId: "abc123",
          content: "Hello",
        })
      );
      expect(result?.type).toBe("message.send");
      if (result?.type === "message.send") {
        expect(result.role).toBe("user");
      }
    });

    it("should return null for invalid JSON", () => {
      const result = parseInbound("not json");
      expect(result).toBeNull();
    });

    it("should return null for unknown type", () => {
      const result = parseInbound(JSON.stringify({ type: "unknown_type" }));
      expect(result).toBeNull();
    });
  });

  describe("encodeOutbound", () => {
    it("should serialize pong event", () => {
      const encoded = encodeOutbound({ type: "pong", ts: 999 });
      const decoded = JSON.parse(encoded) as { type: string; ts: number };
      expect(decoded.type).toBe("pong");
      expect(decoded.ts).toBe(999);
    });

    it("should serialize message.delta event", () => {
      const encoded = encodeOutbound({
        type: "message.delta",
        sessionId: "abc",
        messageId: "def",
        content: "Hello",
      });
      const decoded = JSON.parse(encoded) as {
        type: string;
        content: string;
      };
      expect(decoded.content).toBe("Hello");
    });
  });
});
