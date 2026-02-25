import "dotenv/config";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { loadConfig, ensureDirectories, getSkillsDir } from "../config/config.js";
import { GatewayServer } from "../gateway/server.js";
import { AgentRunner } from "../agent/agent.js";
import { SkillsManager, seedBuiltinSkills } from "../agent/skills.js";
import { TelegramChannel } from "../channels/telegram.js";
import { DiscordChannel } from "../channels/discord.js";
import { WebChatChannel } from "../channels/webchat.js";
import { createLogger } from "../utils/logger.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

const logger = createLogger("gateway-cmd");

export interface GatewayCommandOptions {
  port?: number;
  host?: string;
  verbose?: boolean;
  skipChannels?: boolean;
}

export async function runGateway(options: GatewayCommandOptions = {}): Promise<void> {
  // Setup
  ensureDirectories();
  const config = loadConfig();

  // Override config with CLI options
  if (options.port) config.gateway.port = options.port;
  if (options.host) config.gateway.host = options.host;

  logger.info("⚔️  Starting SlayerClaw Gateway...");

  // Project's built-in skills directory (lives next to the source)
  const projectSkillsDir = join(__dirname, "..", "..", "skills");
  // User's personal skills directory (~/.slayerclaw/workspace/skills)
  const userSkillsDir = getSkillsDir();

  // Seed project skills → user dir (so they're available for editing)
  await seedBuiltinSkills(userSkillsDir);

  // Load from BOTH dirs: project skills (always present) + user skills (editable)
  const skillsManager = new SkillsManager([projectSkillsDir, userSkillsDir]);
  await skillsManager.load();

  // Initialize Agent Runner
  const agentRunner = new AgentRunner({
    config: config.agent,
    skillsManager,
  });

  // Initialize Gateway Server
  const gateway = new GatewayServer({
    config: config.gateway,
    agentRunner,
  });

  // Start channels (unless skipped)
  const skipChannels =
    options.skipChannels ??
    process.env.SLAYERCLAW_SKIP_CHANNELS === "1";

  if (!skipChannels) {
    // Telegram
    if (config.channels.telegram?.botToken || process.env.TELEGRAM_BOT_TOKEN) {
      const telegram = new TelegramChannel(
        gateway,
        config.channels.telegram ?? {}
      );
      agentRunner.registerChannel("telegram");
      await telegram.start();
    } else {
      logger.info("Telegram: not configured (set TELEGRAM_BOT_TOKEN to enable)");
    }

    // Discord
    if (config.channels.discord?.token || process.env.DISCORD_BOT_TOKEN) {
      const discord = new DiscordChannel(
        gateway,
        config.channels.discord ?? { messageContentIntent: false }
      );
      agentRunner.registerChannel("discord");
      await discord.start();
    } else {
      logger.info("Discord: not configured (set DISCORD_BOT_TOKEN to enable)");
    }

    // WebChat (always enabled)
    const webchat = new WebChatChannel(gateway, {
      port: config.gateway.port,
      host: config.gateway.host,
    });
    agentRunner.registerChannel("webchat");
    await webchat.start();
  }

  // Start Gateway
  await gateway.start();

  // Handle shutdown
  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down...`);
    await gateway.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  logger.info("⚔️  SlayerClaw Gateway is running! Press Ctrl+C to stop.");
}
