import { describe, it, expect, vi } from "vitest";
import {
  parseAIError,
  AIErrorCode,
  AIProviderError,
  withRetry,
} from "../errors.js";

describe("parseAIError", () => {
  it("should already parsed AIProviderError pass through", () => {
    const err = new AIProviderError({
      code: AIErrorCode.RATE_LIMITED,
      message: "rate limited",
      retryable: true,
    });
    const parsed = parseAIError(err);
    expect(parsed).toBe(err);
  });

  it("should detect 401 as INVALID_API_KEY", () => {
    const raw = { message: "Unauthorized access", statusCode: 401 };
    const err = parseAIError(raw, "anthropic");
    expect(err.code).toBe(AIErrorCode.INVALID_API_KEY);
    expect(err.retryable).toBe(false);
    expect(err.provider).toBe("anthropic");
  });

  it("should detect 429 as RATE_LIMITED (retryable)", () => {
    const raw = new Error("Rate limit exceeded: too many requests");
    (raw as unknown as Record<string, unknown>).statusCode = 429;
    const err = parseAIError(raw, "openai");
    expect(err.code).toBe(AIErrorCode.RATE_LIMITED);
    expect(err.retryable).toBe(true);
  });

  it("should detect 500 as PROVIDER_SERVER_ERROR (retryable)", () => {
    const raw = { message: "Internal server error", statusCode: 500 };
    const err = parseAIError(raw);
    expect(err.code).toBe(AIErrorCode.PROVIDER_SERVER_ERROR);
    expect(err.retryable).toBe(true);
  });

  it("should detect context_length_exceeded", () => {
    const raw = new Error("context_length_exceeded: maximum context");
    const err = parseAIError(raw);
    expect(err.code).toBe(AIErrorCode.CONTEXT_TOO_LONG);
    expect(err.retryable).toBe(false);
  });

  it("should detect quota exceeded", () => {
    const raw = new Error("insufficient_quota: you have exceeded your quota");
    const err = parseAIError(raw);
    expect(err.code).toBe(AIErrorCode.QUOTA_EXCEEDED);
    expect(err.retryable).toBe(false);
  });

  it("should detect overloaded", () => {
    const raw = { message: "Model is overloaded", statusCode: 529 };
    const err = parseAIError(raw);
    expect(err.code).toBe(AIErrorCode.PROVIDER_OVERLOADED);
    expect(err.retryable).toBe(true);
  });

  it("should produce user-friendly messages", () => {
    const keyErr = parseAIError({ message: "Invalid API key", statusCode: 401 });
    expect(keyErr.toUserMessage()).toContain("API key");

    const rateErr = parseAIError({ message: "Rate limited", statusCode: 429 });
    expect(rateErr.toUserMessage()).toContain("Coba lagi");

    const quotaErr = parseAIError(new Error("quota exceeded"));
    expect(quotaErr.toUserMessage()).toContain("Kuota");
  });
});

describe("withRetry", () => {
  it("should succeed on first try without retrying", async () => {
    const fn = vi.fn().mockResolvedValue("success");
    const result = await withRetry(fn, "test", { maxAttempts: 3 });
    expect(result).toBe("success");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("should retry on retryable error and succeed", async () => {
    let calls = 0;
    const fn = vi.fn().mockImplementation(async () => {
      calls++;
      if (calls < 3) {
        const err = Object.assign(new Error("Server error"), { statusCode: 500 });
        throw err;
      }
      return "eventually succeeded";
    });

    const result = await withRetry(fn, "test", {
      maxAttempts: 3,
      baseDelayMs: 1, // Fast for testing
      maxDelayMs: 5,
      jitter: false,
    });
    expect(result).toBe("eventually succeeded");
    expect(fn).toHaveBeenCalledTimes(3);
  }, 15000);

  it("should NOT retry on non-retryable error", async () => {
    const fn = vi.fn().mockRejectedValue(
      Object.assign(new Error("Unauthorized"), { statusCode: 401 })
    );

    await expect(withRetry(fn, "test", { maxAttempts: 3, baseDelayMs: 1 }))
      .rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("should throw after max attempts", async () => {
    const fn = vi.fn().mockRejectedValue(
      Object.assign(new Error("Server overloaded"), { statusCode: 529 })
    );

    await expect(
      withRetry(fn, "test", { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 5, jitter: false })
    ).rejects.toBeInstanceOf(AIProviderError);
    expect(fn).toHaveBeenCalledTimes(2);
  }, 15000);
});
