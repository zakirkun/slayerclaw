import { describe, it, expect, beforeEach } from "vitest";
import { SlayerClawConfigSchema } from "../config.js";

describe("SlayerClawConfig schema", () => {
  it("should parse empty config with defaults", () => {
    const result = SlayerClawConfigSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.agent.model).toBe(
        "anthropic/claude-sonnet-4-5"
      );
      expect(result.data.gateway.port).toBe(18789);
      expect(result.data.gateway.host).toBe("127.0.0.1");
      expect(result.data.gateway.logLevel).toBe("info");
    }
  });

  it("should accept custom model", () => {
    const result = SlayerClawConfigSchema.safeParse({
      agent: { model: "openai/gpt-4o" },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.agent.model).toBe("openai/gpt-4o");
    }
  });

  it("should accept telegram config", () => {
    const result = SlayerClawConfigSchema.safeParse({
      channels: {
        telegram: { botToken: "123456:ABCDEF" },
      },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.channels.telegram?.botToken).toBe("123456:ABCDEF");
    }
  });

  it("should accept discord config", () => {
    const result = SlayerClawConfigSchema.safeParse({
      channels: {
        discord: { token: "MTI...", guildIds: ["12345"] },
      },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.channels.discord?.guildIds).toEqual(["12345"]);
    }
  });

  it("should reject invalid log level", () => {
    const result = SlayerClawConfigSchema.safeParse({
      gateway: { logLevel: "invalid" },
    });
    expect(result.success).toBe(false);
  });

  it("should accept custom gateway port", () => {
    const result = SlayerClawConfigSchema.safeParse({
      gateway: { port: 3000 },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.gateway.port).toBe(3000);
    }
  });
});
