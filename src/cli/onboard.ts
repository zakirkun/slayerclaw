import * as p from "@clack/prompts";
import chalk from "chalk";
import { existsSync } from "fs";
import {
  ensureDirectories,
  getConfigPath,
  loadConfig,
  saveConfig,
} from "../config/config.js";

export async function runOnboard(): Promise<void> {
  console.log(
    chalk.bold.cyan(`
⚔️  Welcome to SlayerClaw Onboarding Wizard ⚔️
`)
  );

  p.intro(chalk.bgCyan(chalk.black(" SlayerClaw Setup ")));

  ensureDirectories();

  const configPath = getConfigPath();
  const hasExistingConfig = existsSync(configPath);

  if (hasExistingConfig) {
    const overwrite = await p.confirm({
      message: `Config sudah ada di ${configPath}. Lanjutkan dan update?`,
      initialValue: true,
    });
    if (p.isCancel(overwrite) || !overwrite) {
      p.cancel("Setup dibatalkan.");
      return;
    }
  }

  // ---- AI Provider ----
  p.log.step("1. Konfigurasi AI Provider");

  const aiProvider = await p.select({
    message: "Pilih AI provider:",
    options: [
      { value: "anthropic", label: "Anthropic (Claude) — Direkomendasikan" },
      { value: "openai", label: "OpenAI (GPT-4o)" },
    ],
  });

  if (p.isCancel(aiProvider)) {
    p.cancel("Setup dibatalkan.");
    return;
  }

  let modelStr = "anthropic/claude-sonnet-4-5";
  let apiKeyEnvVar = "ANTHROPIC_API_KEY";

  if (aiProvider === "anthropic") {
    const model = await p.select({
      message: "Pilih model Anthropic:",
      options: [
        {
          value: "anthropic/claude-sonnet-4-5",
          label: "Claude Sonnet 4.5 (cepat, cerdas) — Direkomendasikan",
        },
        {
          value: "anthropic/claude-opus-4-5",
          label: "Claude Opus 4.5 (sangat cerdas, lebih lambat)",
        },
        {
          value: "anthropic/claude-opus-4-6",
          label: "Claude Opus 4.6 (terbaik, konteks panjang)",
        },
      ],
    });
    if (p.isCancel(model)) {
      p.cancel("Setup dibatalkan.");
      return;
    }
    modelStr = model as string;
    apiKeyEnvVar = "ANTHROPIC_API_KEY";
  } else {
    const model = await p.select({
      message: "Pilih model OpenAI:",
      options: [
        { value: "openai/gpt-4o", label: "GPT-4o (terbaik)" },
        { value: "openai/gpt-4o-mini", label: "GPT-4o Mini (lebih cepat)" },
        { value: "openai/gpt-4-turbo", label: "GPT-4 Turbo" },
      ],
    });
    if (p.isCancel(model)) {
      p.cancel("Setup dibatalkan.");
      return;
    }
    modelStr = model as string;
    apiKeyEnvVar = "OPENAI_API_KEY";
  }

  p.log.info(
    `Set environment variable: ${chalk.yellow(`${apiKeyEnvVar}=your_key_here`)}`
  );
  p.log.info(`Or add to your .env file`);

  // ---- Channels ----
  p.log.step("2. Konfigurasi Channel");

  const channels = await p.multiselect({
    message: "Pilih channel yang ingin diaktifkan:",
    options: [
      { value: "telegram", label: "Telegram" },
      { value: "discord", label: "Discord" },
      { value: "webchat", label: "Web Chat (selalu aktif)" },
    ],
    initialValues: ["webchat"],
    required: false,
  });

  if (p.isCancel(channels)) {
    p.cancel("Setup dibatalkan.");
    return;
  }

  const config: ReturnType<typeof loadConfig> = loadConfig();
  config.agent.model = modelStr;

  // Telegram setup
  if ((channels as string[]).includes("telegram")) {
    const telegramToken = await p.text({
      message: "Masukkan Telegram Bot Token:",
      placeholder: "1234567890:ABCDEFabcdef...",
      validate: (v) => (v.length < 10 ? "Token terlalu pendek" : undefined),
    });
    if (!p.isCancel(telegramToken)) {
      config.channels.telegram = { botToken: telegramToken as string };
    }
  }

  // Discord setup
  if ((channels as string[]).includes("discord")) {
    const discordToken = await p.text({
      message: "Masukkan Discord Bot Token:",
      placeholder: "MTIzNDU2Nzg5...",
      validate: (v) => (v.length < 10 ? "Token terlalu pendek" : undefined),
    });
    if (!p.isCancel(discordToken)) {
      config.channels.discord = {
        token: discordToken as string,
        messageContentIntent: false,
      };
    }
  }

  // ---- Gateway Port ----
  p.log.step("3. Konfigurasi Gateway");

  const port = await p.text({
    message: "Gateway port:",
    placeholder: "18789",
    defaultValue: "18789",
    validate: (v) => {
      const n = parseInt(v, 10);
      if (isNaN(n) || n < 1 || n > 65535) return "Port tidak valid";
      return undefined;
    },
  });

  if (!p.isCancel(port)) {
    config.gateway.port = parseInt(port as string, 10);
  }

  // ---- Save ----
  saveConfig(config);

  p.outro(
    chalk.green(
      `✅ Setup selesai! Config disimpan di: ${chalk.bold(configPath)}`
    )
  );

  console.log(`
${chalk.bold("Langkah selanjutnya:")}
1. Set API key di environment: ${chalk.yellow(`export ${apiKeyEnvVar}=your_key`)}
   Atau buat file .env: ${chalk.yellow(`cp .env.example .env`)}
2. Jalankan gateway: ${chalk.cyan("slayerclaw gateway")}
3. Buka Web Chat: ${chalk.cyan(`http://localhost:${config.gateway.port}`)}

${chalk.gray("Dokumentasi: https://github.com/zakirkun/slayerclaw")}
`);
}
