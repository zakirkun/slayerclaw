import { createLogger } from "../utils/logger.js";

const logger = createLogger("agent:errors");

// ============================================================
// AI Provider Error Types
// ============================================================

export enum AIErrorCode {
  // Auth
  INVALID_API_KEY = "INVALID_API_KEY",
  PERMISSION_DENIED = "PERMISSION_DENIED",
  // Rate limits
  RATE_LIMITED = "RATE_LIMITED",
  QUOTA_EXCEEDED = "QUOTA_EXCEEDED",
  // Context
  CONTEXT_TOO_LONG = "CONTEXT_TOO_LONG",
  MAX_TOKENS_EXCEEDED = "MAX_TOKENS_EXCEEDED",
  // Server
  PROVIDER_SERVER_ERROR = "PROVIDER_SERVER_ERROR",
  PROVIDER_OVERLOADED = "PROVIDER_OVERLOADED",
  // Network
  NETWORK_ERROR = "NETWORK_ERROR",
  TIMEOUT = "TIMEOUT",
  // Content
  CONTENT_FILTERED = "CONTENT_FILTERED",
  // Generic
  UNKNOWN = "UNKNOWN",
}

export class AIProviderError extends Error {
  readonly code: AIErrorCode;
  readonly statusCode?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly provider?: string;
  readonly originalError?: unknown;

  constructor(options: {
    code: AIErrorCode;
    message: string;
    statusCode?: number;
    retryable: boolean;
    retryAfterMs?: number;
    provider?: string;
    originalError?: unknown;
  }) {
    super(options.message);
    this.name = "AIProviderError";
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable;
    this.retryAfterMs = options.retryAfterMs;
    this.provider = options.provider;
    this.originalError = options.originalError;
  }

  toUserMessage(): string {
    switch (this.code) {
      case AIErrorCode.INVALID_API_KEY:
        return "❌ API key tidak valid. Periksa ANTHROPIC_API_KEY atau OPENAI_API_KEY di file .env kamu.";
      case AIErrorCode.PERMISSION_DENIED:
        return "❌ Akses ditolak oleh AI provider. Periksa permission API key kamu.";
      case AIErrorCode.RATE_LIMITED:
        return `⏳ Terlalu banyak permintaan. Coba lagi dalam ${Math.ceil((this.retryAfterMs ?? 5000) / 1000)} detik.`;
      case AIErrorCode.QUOTA_EXCEEDED:
        return "💳 Kuota API habis. Periksa billing di dashboard provider kamu.";
      case AIErrorCode.CONTEXT_TOO_LONG:
        return "📄 Percakapan terlalu panjang. Gunakan perintah /new untuk memulai sesi baru.";
      case AIErrorCode.MAX_TOKENS_EXCEEDED:
        return "📝 Respons terlalu panjang. Coba bagi pertanyaan menjadi bagian yang lebih kecil.";
      case AIErrorCode.PROVIDER_SERVER_ERROR:
        return `🔧 Server ${this.provider ?? "AI"} sedang bermasalah. Mencoba ulang...`;
      case AIErrorCode.PROVIDER_OVERLOADED:
        return `🔄 Server ${this.provider ?? "AI"} sedang kelebihan beban. Mencoba ulang...`;
      case AIErrorCode.NETWORK_ERROR:
        return "🌐 Koneksi jaringan bermasalah. Periksa koneksi internet kamu.";
      case AIErrorCode.TIMEOUT:
        return "⏱️ Permintaan timeout. Server AI membutuhkan waktu terlalu lama.";
      case AIErrorCode.CONTENT_FILTERED:
        return "🚫 Konten diblokir oleh filter AI provider. Coba reformulasi pertanyaan kamu.";
      default:
        return `❌ Terjadi kesalahan: ${this.message}`;
    }
  }
}

// ============================================================
// Error Parser — convert raw errors to AIProviderError
// ============================================================

export function parseAIError(err: unknown, provider = "unknown"): AIProviderError {
  // Already parsed
  if (err instanceof AIProviderError) return err;

  const message = err instanceof Error ? err.message : String(err);
  const lowerMsg = message.toLowerCase();

  // Try to extract HTTP status from AI SDK errors
  let statusCode: number | undefined;
  if (err && typeof err === "object") {
    const errObj = err as Record<string, unknown>;
    if (typeof errObj.statusCode === "number") statusCode = errObj.statusCode;
    if (typeof errObj.status === "number") statusCode = errObj.status;
  }

  // ---- Auth errors ----
  if (statusCode === 401 || lowerMsg.includes("api key") || lowerMsg.includes("authentication") || lowerMsg.includes("unauthorized")) {
    return new AIProviderError({
      code: AIErrorCode.INVALID_API_KEY,
      message,
      statusCode,
      retryable: false,
      provider,
      originalError: err,
    });
  }

  if (statusCode === 403 || lowerMsg.includes("permission denied") || lowerMsg.includes("forbidden")) {
    return new AIProviderError({
      code: AIErrorCode.PERMISSION_DENIED,
      message,
      statusCode,
      retryable: false,
      provider,
      originalError: err,
    });
  }

  // ---- Rate limit ----
  if (statusCode === 429 || lowerMsg.includes("rate limit") || lowerMsg.includes("too many requests")) {
    // Try to extract retry-after from headers
    let retryAfterMs = 5000;
    if (err && typeof err === "object") {
      const errObj = err as Record<string, unknown>;
      const headers = errObj.responseHeaders as Record<string, string> | undefined;
      if (headers?.["retry-after"]) {
        retryAfterMs = parseInt(headers["retry-after"], 10) * 1000;
      }
    }
    return new AIProviderError({
      code: AIErrorCode.RATE_LIMITED,
      message,
      statusCode,
      retryable: true,
      retryAfterMs,
      provider,
      originalError: err,
    });
  }

  // ---- Quota ----
  if (lowerMsg.includes("quota") || lowerMsg.includes("billing") || lowerMsg.includes("insufficient_quota")) {
    return new AIProviderError({
      code: AIErrorCode.QUOTA_EXCEEDED,
      message,
      statusCode,
      retryable: false,
      provider,
      originalError: err,
    });
  }

  // ---- Context length ----
  if (lowerMsg.includes("context length") || lowerMsg.includes("maximum context") || lowerMsg.includes("context_length_exceeded") || lowerMsg.includes("too long")) {
    return new AIProviderError({
      code: AIErrorCode.CONTEXT_TOO_LONG,
      message,
      statusCode,
      retryable: false,
      provider,
      originalError: err,
    });
  }

  // ---- Max tokens ----
  if (lowerMsg.includes("max_tokens") || lowerMsg.includes("maximum tokens") || statusCode === 413) {
    return new AIProviderError({
      code: AIErrorCode.MAX_TOKENS_EXCEEDED,
      message,
      statusCode,
      retryable: false,
      provider,
      originalError: err,
    });
  }

  // ---- Server errors (retryable) ----
  if (statusCode === 529 || lowerMsg.includes("overloaded") || lowerMsg.includes("overload")) {
    return new AIProviderError({
      code: AIErrorCode.PROVIDER_OVERLOADED,
      message,
      statusCode,
      retryable: true,
      retryAfterMs: 10000,
      provider,
      originalError: err,
    });
  }

  if (statusCode && statusCode >= 500) {
    return new AIProviderError({
      code: AIErrorCode.PROVIDER_SERVER_ERROR,
      message,
      statusCode,
      retryable: true,
      retryAfterMs: 5000,
      provider,
      originalError: err,
    });
  }

  // ---- Content filter ----
  if (lowerMsg.includes("content_filter") || lowerMsg.includes("content filter") || lowerMsg.includes("flagged")) {
    return new AIProviderError({
      code: AIErrorCode.CONTENT_FILTERED,
      message,
      statusCode,
      retryable: false,
      provider,
      originalError: err,
    });
  }

  // ---- Network / timeout ----
  if (lowerMsg.includes("timeout") || lowerMsg.includes("etimedout")) {
    return new AIProviderError({
      code: AIErrorCode.TIMEOUT,
      message,
      statusCode,
      retryable: true,
      retryAfterMs: 2000,
      provider,
      originalError: err,
    });
  }

  if (lowerMsg.includes("fetch") || lowerMsg.includes("network") || lowerMsg.includes("econnrefused") || lowerMsg.includes("enotfound")) {
    return new AIProviderError({
      code: AIErrorCode.NETWORK_ERROR,
      message,
      statusCode,
      retryable: true,
      retryAfterMs: 3000,
      provider,
      originalError: err,
    });
  }

  return new AIProviderError({
    code: AIErrorCode.UNKNOWN,
    message,
    statusCode,
    retryable: false,
    provider,
    originalError: err,
  });
}

// ============================================================
// Retry with Exponential Backoff
// ============================================================

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitter?: boolean;
  onRetry?: (attempt: number, error: AIProviderError, delayMs: number) => void;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  provider: string,
  options: RetryOptions = {}
): Promise<T> {
  const {
    maxAttempts = 3,
    baseDelayMs = 1000,
    maxDelayMs = 30000,
    jitter = true,
    onRetry,
  } = options;

  let lastError: AIProviderError | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (raw) {
      const err = parseAIError(raw, provider);
      lastError = err;

      // Non-retryable — fail immediately
      if (!err.retryable || attempt === maxAttempts) {
        logger.error(`AI error [${provider}] (attempt ${attempt}/${maxAttempts}): ${err.code} — ${err.message}`);
        throw err;
      }

      // Calculate delay
      let delayMs = Math.min(
        (err.retryAfterMs ?? baseDelayMs) * Math.pow(2, attempt - 1),
        maxDelayMs
      );
      if (jitter) {
        delayMs = delayMs * (0.5 + Math.random() * 0.5);
      }

      logger.warn(`AI error [${provider}] attempt ${attempt}/${maxAttempts}: ${err.code}. Retrying in ${Math.round(delayMs)}ms...`);
      onRetry?.(attempt, err, delayMs);

      await sleep(delayMs);
    }
  }

  throw lastError ?? new AIProviderError({
    code: AIErrorCode.UNKNOWN,
    message: "Max retry attempts exceeded",
    retryable: false,
    provider,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
