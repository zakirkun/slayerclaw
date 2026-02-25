import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

// ============================================================
// Config Schema
// ============================================================

const ChannelTelegramSchema = z.object({
  botToken: z.string().optional(),
  allowFrom: z.array(z.string()).optional(),
});

const ChannelDiscordSchema = z.object({
  token: z.string().optional(),
  allowFrom: z.array(z.string()).optional(),
  guildIds: z.array(z.string()).optional(),
  // Set true only after enabling "MESSAGE CONTENT INTENT" in Discord Developer Portal
  messageContentIntent: z.boolean().default(false),
});

const AgentSchema = z.object({
  model: z.string().default("anthropic/claude-sonnet-4-5"),
  systemPrompt: z.string().optional(),
  maxTokens: z.number().default(8192),
  temperature: z.number().default(0.7),
  workspace: z.string().optional(),
});

const GatewaySchema = z.object({
  port: z.number().default(18789),
  host: z.string().default("127.0.0.1"),
  logLevel: z
    .enum(["silly", "trace", "debug", "info", "warn", "error", "fatal"])
    .default("info"),
});

const ChannelsSchema = z.object({
  telegram: ChannelTelegramSchema.optional(),
  discord: ChannelDiscordSchema.optional(),
});

export const SlayerClawConfigSchema = z.object({
  agent: AgentSchema.default({}),
  gateway: GatewaySchema.default({}),
  channels: ChannelsSchema.default({}),
});

export type SlayerClawConfig = z.infer<typeof SlayerClawConfigSchema>;
export type AgentConfig = z.infer<typeof AgentSchema>;
export type GatewayConfig = z.infer<typeof GatewaySchema>;
export type ChannelsConfig = z.infer<typeof ChannelsSchema>;

// ============================================================
// Config Paths
// ============================================================

export function getConfigDir(): string {
  return join(homedir(), ".slayerclaw");
}

export function getConfigPath(): string {
  return join(getConfigDir(), "slayerclaw.json");
}

export function getWorkspaceDir(): string {
  return join(getConfigDir(), "workspace");
}

export function getSkillsDir(): string {
  return join(getWorkspaceDir(), "skills");
}

export function getCredentialsDir(): string {
  return join(getConfigDir(), "credentials");
}

// ============================================================
// Config Loader
// ============================================================

let cachedConfig: SlayerClawConfig | null = null;

export function loadConfig(forceReload = false): SlayerClawConfig {
  if (cachedConfig && !forceReload) return cachedConfig;

  const configPath = getConfigPath();
  let rawConfig: Record<string, unknown> = {};

  if (existsSync(configPath)) {
    try {
      const content = readFileSync(configPath, "utf-8");
      // Support both JSON and YAML
      rawConfig = configPath.endsWith(".yaml") || configPath.endsWith(".yml")
        ? (parseYaml(content) as Record<string, unknown>)
        : JSON.parse(content);
    } catch (err) {
      console.error(`[SlayerClaw] Error reading config at ${configPath}:`, err);
    }
  }

  // Override with environment variables
  applyEnvOverrides(rawConfig);

  const result = SlayerClawConfigSchema.safeParse(rawConfig);
  if (!result.success) {
    console.warn(
      "[SlayerClaw] Config validation warnings:",
      result.error.issues
    );
    cachedConfig = SlayerClawConfigSchema.parse({});
  } else {
    cachedConfig = result.data;
  }

  // Apply workspace default
  if (!cachedConfig.agent.workspace) {
    cachedConfig = {
      ...cachedConfig,
      agent: {
        ...cachedConfig.agent,
        workspace: getWorkspaceDir(),
      },
    };
  }

  return cachedConfig;
}

function applyEnvOverrides(config: Record<string, unknown>): void {
  // AI provider keys are picked up automatically by @ai-sdk packages via env
  // But we can still apply gateway/channel token overrides

  if (process.env.SLAYERCLAW_GATEWAY_PORT) {
    const gateway = (config.gateway as Record<string, unknown>) ?? {};
    gateway.port = parseInt(process.env.SLAYERCLAW_GATEWAY_PORT, 10);
    config.gateway = gateway;
  }

  if (process.env.SLAYERCLAW_GATEWAY_HOST) {
    const gateway = (config.gateway as Record<string, unknown>) ?? {};
    gateway.host = process.env.SLAYERCLAW_GATEWAY_HOST;
    config.gateway = gateway;
  }

  if (process.env.SLAYERCLAW_LOG_LEVEL) {
    const gateway = (config.gateway as Record<string, unknown>) ?? {};
    gateway.logLevel = process.env.SLAYERCLAW_LOG_LEVEL;
    config.gateway = gateway;
  }

  if (process.env.SLAYERCLAW_MODEL) {
    const agent = (config.agent as Record<string, unknown>) ?? {};
    agent.model = process.env.SLAYERCLAW_MODEL;
    config.agent = agent;
  }

  if (process.env.TELEGRAM_BOT_TOKEN) {
    const channels = (config.channels as Record<string, unknown>) ?? {};
    const telegram = (channels.telegram as Record<string, unknown>) ?? {};
    telegram.botToken = process.env.TELEGRAM_BOT_TOKEN;
    channels.telegram = telegram;
    config.channels = channels;
  }

  if (process.env.DISCORD_BOT_TOKEN) {
    const channels = (config.channels as Record<string, unknown>) ?? {};
    const discord = (channels.discord as Record<string, unknown>) ?? {};
    discord.token = process.env.DISCORD_BOT_TOKEN;
    channels.discord = discord;
    config.channels = channels;
  }
}

// ============================================================
// Config Writer
// ============================================================

export function saveConfig(config: Partial<SlayerClawConfig>): void {
  const configDir = getConfigDir();
  if (!existsSync(configDir)) {
    mkdirSync(configDir, { recursive: true });
  }

  const current = loadConfig();
  const merged = deepMerge(current, config);
  const configPath = getConfigPath();
  writeFileSync(configPath, JSON.stringify(merged, null, 2), "utf-8");
  cachedConfig = null; // Reset cache
}

// ============================================================
// Ensure directories exist
// ============================================================

export function ensureDirectories(): void {
  const dirs = [
    getConfigDir(),
    getWorkspaceDir(),
    getSkillsDir(),
    getCredentialsDir(),
  ];
  for (const dir of dirs) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }
}

// ============================================================
// Helpers
// ============================================================

function deepMerge<T extends Record<string, unknown>>(
  target: T,
  source: Partial<T>
): T {
  const result = { ...target };
  for (const key in source) {
    const val = source[key];
    if (
      val !== null &&
      typeof val === "object" &&
      !Array.isArray(val) &&
      typeof result[key] === "object" &&
      result[key] !== null
    ) {
      result[key] = deepMerge(
        result[key] as Record<string, unknown>,
        val as Record<string, unknown>
      ) as T[typeof key];
    } else if (val !== undefined) {
      result[key] = val as T[typeof key];
    }
  }
  return result;
}
