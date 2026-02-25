import { Bot, GrammyError, HttpError, type Context } from "grammy";
import type { ChannelsConfig } from "../config/config.js";
import { createLogger } from "../utils/logger.js";
import type { GatewayServer } from "../gateway/server.js";

const logger = createLogger("telegram");

// ============================================================
// Telegram Channel
// ============================================================

export class TelegramChannel {
  private bot: Bot | null = null;
  private gateway: GatewayServer;
  private config: NonNullable<ChannelsConfig["telegram"]>;
  private running = false;

  constructor(
    gateway: GatewayServer,
    config: NonNullable<ChannelsConfig["telegram"]>
  ) {
    this.gateway = gateway;
    this.config = config;
  }

  async start(): Promise<void> {
    const token = this.config.botToken ?? process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      logger.warn(
        "Telegram bot token not configured. Skipping Telegram channel."
      );
      return;
    }

    this.bot = new Bot(token);
    this.setupHandlers();

    logger.info("Starting Telegram bot...");
    this.running = true;

    // Start polling (non-blocking)
    this.bot.start({
      onStart: (info) => {
        logger.info(
          `Telegram bot started: @${info.username} (${info.first_name})`
        );
      },
    }).catch((err: unknown) => {
      if (err instanceof GrammyError) {
        logger.error("Telegram API error:", err.message);
      } else if (err instanceof HttpError) {
        logger.error("Telegram HTTP error:", err.message);
      } else {
        logger.error("Telegram unexpected error:", err);
      }
    });
  }

  private setupHandlers(): void {
    if (!this.bot) return;

    // /start command
    this.bot.command("start", async (ctx) => {
      await ctx.reply(
        "⚔️ *Halo! Saya SlayerClaw*, asisten AI pribadi Anda.\n\n" +
        "Kirim pesan apa saja dan saya akan membantu Anda!\n\n" +
        "Perintah tersedia:\n" +
        "/new - Mulai percakapan baru\n" +
        "/status - Lihat status bot\n" +
        "/help - Tampilkan bantuan",
        { parse_mode: "Markdown" }
      );
    });

    // /help command
    this.bot.command("help", async (ctx) => {
      await ctx.reply(
        "⚔️ *SlayerClaw Help*\n\n" +
        "*Perintah:*\n" +
        "/start - Mulai menggunakan bot\n" +
        "/new atau /reset - Reset percakapan\n" +
        "/status - Status bot dan sesi\n" +
        "/help - Tampilkan bantuan ini\n\n" +
        "*Cara pakai:*\n" +
        "Cukup kirim pesan teks dan saya akan menjawab!",
        { parse_mode: "Markdown" }
      );
    });

    // /new and /reset commands
    this.bot.command(["new", "reset"], async (ctx) => {
      const sessionId = this.getSessionId(ctx);
      this.gateway.getSessions().reset(sessionId);
      await ctx.reply("✅ Percakapan baru dimulai! Apa yang ingin Anda bahas?");
    });

    // /status command
    this.bot.command("status", async (ctx) => {
      const sessions = this.gateway.getSessions().count();
      await ctx.reply(
        `⚔️ *SlayerClaw Status*\n\n` +
        `🟢 Status: Online\n` +
        `💬 Sesi aktif: ${sessions}\n` +
        `🤖 Channel: Telegram`,
        { parse_mode: "Markdown" }
      );
    });

    // Handle text messages
    this.bot.on("message:text", async (ctx) => {
      const userId = String(ctx.from?.id ?? "unknown");
      const username = ctx.from?.username ?? ctx.from?.first_name ?? "user";

      // Check allow list
      if (!this.isAllowed(userId, username)) {
        await ctx.reply("⛔ Maaf, Anda tidak diizinkan menggunakan bot ini.");
        return;
      }

      const sessionId = this.getSessionId(ctx);
      const userMessage = ctx.message.text;

      logger.debug(`Telegram message from ${username}: ${userMessage}`);

      // Show typing indicator
      await ctx.replyWithChatAction("typing");

      try {
        // Run agent and collect full response first (Telegram doesn't stream well)
        let fullResponse = "";
        const typingInterval = setInterval(() => {
          void ctx.replyWithChatAction("typing");
        }, 4000);

        fullResponse = await this.gateway.runAgentForChannel(
          sessionId,
          userMessage,
          "telegram"
        );

        clearInterval(typingInterval);

        // Guard: skip sending if somehow still empty
        if (!fullResponse.trim()) {
          logger.warn("Agent returned empty response, skipping reply.");
          return;
        }

        // Send response — try HTML mode first, fallback to plain text
        const chunks = fullResponse.length <= 4096
          ? [fullResponse]
          : splitMessage(fullResponse, 4000);

        for (const chunk of chunks) {
          await sendSafe(ctx, chunk);
        }
      } catch (err) {
        logger.error("Error running agent for Telegram:", err);
        await ctx.reply(
          "❌ Maaf, terjadi kesalahan saat memproses pesan Anda. Silakan coba lagi."
        );
      }
    });

    // Error handler
    this.bot.catch((err) => {
      logger.error("Telegram bot error:", err.message);
    });
  }

  private getSessionId(ctx: Context): string {
    const chatId = ctx.chat?.id ?? 0;
    return `telegram:${chatId}`;
  }

  private isAllowed(userId: string, username: string): boolean {
    const allowFrom = this.config.allowFrom;
    if (!allowFrom || allowFrom.length === 0) return true; // Open by default
    if (allowFrom.includes("*")) return true;
    return allowFrom.includes(userId) || allowFrom.includes(`@${username}`);
  }

  async stop(): Promise<void> {
    if (this.bot && this.running) {
      await this.bot.stop();
      this.running = false;
      logger.info("Telegram bot stopped.");
    }
  }
}

// ============================================================
// Helpers
// ============================================================

/**
 * Send a message to Telegram with smart fallback:
 * 1. Try MarkdownV2
 * 2. If that fails, try plain text
 * This avoids the "message text is empty" or "can't parse entities" errors.
 */
async function sendSafe(ctx: Context, text: string): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return; // Never send empty

  // Try plain text first (safest, no parsing issues)
  try {
    await ctx.reply(trimmed);
    return;
  } catch (err) {
    const e = err as { error_code?: number; description?: string };
    // If it's genuinely an empty message issue, skip
    if (e.description?.includes("message text is empty")) {
      logger.warn("Empty message skipped after trim.");
      return;
    }
    // Otherwise log and rethrow
    throw err;
  }
}

function splitMessage(text: string, maxLen: number): string[] {
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    if (remaining.length <= maxLen) {
      chunks.push(remaining);
      break;
    }
    // Try to split at newline
    let splitAt = remaining.lastIndexOf("\n", maxLen);
    if (splitAt <= 0) splitAt = maxLen;
    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).trimStart();
  }
  return chunks;
}
