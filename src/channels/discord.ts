import {
  Client,
  GatewayIntentBits,
  Events,
  type Message,
  REST,
  Routes,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Interaction,
  ActivityType,
  Partials,
} from "discord.js";
import type { ChannelsConfig } from "../config/config.js";
import { createLogger } from "../utils/logger.js";
import type { GatewayServer } from "../gateway/server.js";

const logger = createLogger("discord");

// ============================================================
// Discord Channel
// ============================================================

export class DiscordChannel {
  private client: Client | null = null;
  private gateway: GatewayServer;
  private config: NonNullable<ChannelsConfig["discord"]>;
  private running = false;

  constructor(
    gateway: GatewayServer,
    config: NonNullable<ChannelsConfig["discord"]>
  ) {
    this.gateway = gateway;
    this.config = config;
  }

  async start(): Promise<void> {
    const token = this.config.token ?? process.env.DISCORD_BOT_TOKEN;
    if (!token) {
      logger.warn(
        "Discord bot token not configured. Skipping Discord channel."
      );
      return;
    }

    // MessageContent is a Privileged Intent — must be enabled in the Discord
    // Developer Portal (Bot → Privileged Gateway Intents → MESSAGE CONTENT INTENT).
    // If not enabled, the bot will use Slash Commands only (recommended for most bots).
    const useMessageContent = this.config.messageContentIntent === true;

    const intents = [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
    ];

    if (useMessageContent) {
      intents.push(GatewayIntentBits.MessageContent);
    }

    this.client = new Client({
      intents,
      partials: [Partials.Channel, Partials.Message],
    });

    if (!useMessageContent) {
      logger.info(
        "Discord: MessageContent intent disabled. Bot will respond to Slash Commands only.\n" +
        "  → To also respond to @mentions/DMs: enable 'MESSAGE CONTENT INTENT' in\n" +
        "    https://discord.com/developers/applications → Your App → Bot → Privileged Gateway Intents\n" +
        "    then set channels.discord.messageContentIntent = true in your config."
      );
    }

    this.setupHandlers(token, useMessageContent);
    await this.client.login(token);
    this.running = true;
  }

  private setupHandlers(token: string, useMessageContent: boolean): void {
    if (!this.client) return;

    this.client.once(Events.ClientReady, async (client) => {
      logger.info(`Discord bot ready: ${client.user.tag}`);

      client.user.setActivity("⚔️ SlayerClaw", {
        type: ActivityType.Watching,
      });

      // Register slash commands
      await this.registerSlashCommands(token, client.application.id);
    });

    // Handle slash commands (always enabled)
    this.client.on(Events.InteractionCreate, async (interaction: Interaction) => {
      if (!interaction.isChatInputCommand()) return;
      await this.handleSlashCommand(interaction);
    });

    // Handle @mentions and DMs — only when MessageContent intent is enabled
    if (!useMessageContent) return;

    this.client.on(Events.MessageCreate, async (message: Message) => {
      if (message.author.bot) return;

      const isMentioned =
        this.client!.user && message.mentions.has(this.client!.user);
      const isDM = !message.guild;

      if (!isMentioned && !isDM) return;

      const userId = message.author.id;
      const username = message.author.username;

      if (!this.isAllowed(userId, username)) {
        await message.reply("⛔ Maaf, kamu tidak diizinkan menggunakan bot ini.");
        return;
      }

      // Clean up mention from message
      let content = message.content
        .replace(`<@${this.client!.user?.id}>`, "")
        .replace(`<@!${this.client!.user?.id}>`, "")
        .trim();

      if (!content) {
        await message.reply("⚔️ Halo! Ada yang bisa saya bantu?");
        return;
      }

      const sessionId = this.getSessionId(message);
      logger.debug(`Discord message from ${username}: ${content}`);

      // Typing indicator (guard against PartialGroupDMChannel)
      type SendableChannel = { sendTyping(): Promise<void>; send(text: string): Promise<unknown> };
      const ch = message.channel as Partial<SendableChannel>;
      if (ch.sendTyping) await ch.sendTyping();
      const typingInterval = setInterval(() => {
        if (ch.sendTyping) void ch.sendTyping();
      }, 8000);

      try {
        const response = await this.gateway.runAgentForChannel(
          sessionId,
          content,
          "discord"
        );
        clearInterval(typingInterval);

        // Discord max 2000 chars per message
        if (response.length <= 2000) {
          await message.reply(response);
        } else {
          const chunks = splitMessage(response, 1990);
          await message.reply(chunks[0]);
          for (const chunk of chunks.slice(1)) {
            if (ch.send) await ch.send(chunk);
          }
        }
      } catch (err) {
        clearInterval(typingInterval);
        logger.error("Error running agent for Discord:", err);
        await message.reply(
          "❌ Maaf, terjadi kesalahan. Silakan coba lagi."
        );
      }
    });

    this.client.on(Events.Error, (err) => {
      logger.error("Discord client error:", err.message);
    });
  }

  private async handleSlashCommand(
    interaction: ChatInputCommandInteraction
  ): Promise<void> {
    const userId = interaction.user.id;
    const username = interaction.user.username;

    switch (interaction.commandName) {
      case "chat": {
        if (!this.isAllowed(userId, username)) {
          await interaction.reply({
            content: "⛔ Kamu tidak diizinkan menggunakan bot ini.",
            ephemeral: true,
          });
          return;
        }

        const message = interaction.options.getString("message", true);
        const sessionId = `discord:${interaction.channelId}:${userId}`;

        await interaction.deferReply();

        try {
          const response = await this.gateway.runAgentForChannel(
            sessionId,
            message,
            "discord"
          );

          const truncated =
            response.length > 2000
              ? response.slice(0, 1997) + "..."
              : response;
          await interaction.editReply(truncated);
        } catch (err) {
          logger.error("Discord slash command error:", err);
          await interaction.editReply("❌ Terjadi kesalahan. Silakan coba lagi.");
        }
        break;
      }

      case "new": {
        const sessionId = `discord:${interaction.channelId}:${userId}`;
        this.gateway.getSessions().reset(sessionId);
        await interaction.reply("✅ Percakapan baru dimulai!");
        break;
      }

      case "status": {
        const sessions = this.gateway.getSessions().count();
        await interaction.reply({
          content:
            `⚔️ **SlayerClaw Status**\n\n` +
            `🟢 Status: Online\n` +
            `💬 Sesi aktif: ${sessions}\n` +
            `🤖 Channel: Discord`,
          ephemeral: true,
        });
        break;
      }
    }
  }

  private async registerSlashCommands(
    token: string,
    applicationId: string
  ): Promise<void> {
    const commands = [
      new SlashCommandBuilder()
        .setName("chat")
        .setDescription("Chat dengan SlayerClaw AI")
        .addStringOption((opt) =>
          opt
            .setName("message")
            .setDescription("Pesan yang ingin kamu kirim")
            .setRequired(true)
        ),
      new SlashCommandBuilder()
        .setName("new")
        .setDescription("Mulai percakapan baru"),
      new SlashCommandBuilder()
        .setName("status")
        .setDescription("Lihat status SlayerClaw"),
    ].map((cmd) => cmd.toJSON());

    const rest = new REST({ version: "10" }).setToken(token);

    try {
      if (this.config.guildIds && this.config.guildIds.length > 0) {
        // Register to specific guilds (faster for development)
        for (const guildId of this.config.guildIds) {
          await rest.put(
            Routes.applicationGuildCommands(applicationId, guildId),
            { body: commands }
          );
          logger.debug(`Slash commands registered for guild: ${guildId}`);
        }
      } else {
        // Register globally
        await rest.put(Routes.applicationCommands(applicationId), {
          body: commands,
        });
        logger.info("Slash commands registered globally (may take ~1 hour)");
      }
    } catch (err) {
      logger.error("Failed to register slash commands:", err);
    }
  }

  private getSessionId(message: Message): string {
    const channelId = message.channel.id;
    const userId = message.author.id;
    return `discord:${channelId}:${userId}`;
  }

  private isAllowed(userId: string, username: string): boolean {
    const allowFrom = this.config.allowFrom;
    if (!allowFrom || allowFrom.length === 0) return true;
    if (allowFrom.includes("*")) return true;
    return allowFrom.includes(userId) || allowFrom.includes(username);
  }

  async stop(): Promise<void> {
    if (this.client && this.running) {
      this.client.destroy();
      this.running = false;
      logger.info("Discord bot stopped.");
    }
  }
}

// ============================================================
// Helpers
// ============================================================

function splitMessage(text: string, maxLen: number): string[] {
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    if (remaining.length <= maxLen) {
      chunks.push(remaining);
      break;
    }
    let splitAt = remaining.lastIndexOf("\n", maxLen);
    if (splitAt <= 0) splitAt = maxLen;
    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).trimStart();
  }
  return chunks;
}
