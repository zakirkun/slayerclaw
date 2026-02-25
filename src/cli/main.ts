import { Command } from "commander";
import chalk from "chalk";
import { runGateway } from "./gateway.js";
import { runOnboard } from "./onboard.js";
import { runMessageSend } from "./message.js";

const BANNER = chalk.bold.cyan(`
⚔️  SlayerClaw — Your Personal AI Assistant ⚔️
`);

export function createCLI(): Command {
  const program = new Command();

  program
    .name("slayerclaw")
    .description("SlayerClaw — Personal AI Assistant")
    .version("2026.2.25")
    .addHelpText("before", BANNER);

  // ---- gateway command ----
  program
    .command("gateway")
    .alias("g")
    .description("Start the SlayerClaw Gateway server")
    .option("-p, --port <number>", "Gateway port", "18789")
    .option("-H, --host <string>", "Gateway host", "127.0.0.1")
    .option("-v, --verbose", "Enable verbose logging")
    .option("--skip-channels", "Start gateway without connecting channels")
    .action(async (options: {
      port: string;
      host: string;
      verbose: boolean;
      skipChannels: boolean;
    }) => {
      const { runGateway: run } = await import("./gateway.js");
      await run({
        port: parseInt(options.port, 10),
        host: options.host,
        verbose: options.verbose,
        skipChannels: options.skipChannels,
      });
    });

  // ---- onboard command ----
  program
    .command("onboard")
    .alias("setup")
    .description("Interactive setup wizard for SlayerClaw")
    .action(async () => {
      await runOnboard();
    });

  // ---- agent command ----
  program
    .command("agent")
    .alias("a")
    .description("Send a one-shot message to the AI agent")
    .option("-m, --message <text>", "Message to send")
    .option("-s, --session <id>", "Session ID to use", "cli:default")
    .option("--stream", "Stream the response", false)
    .action(async (options: {
      message?: string;
      session: string;
      stream: boolean;
    }) => {
      if (!options.message) {
        console.error(chalk.red("Error: --message is required"));
        process.exit(1);
      }
      await runMessageSend({
        message: options.message,
        sessionId: options.session,
        stream: options.stream,
      });
    });

  // ---- message send command ----
  const messageCmd = program
    .command("message")
    .description("Message utilities");

  messageCmd
    .command("send")
    .description("Send a message to the AI agent")
    .requiredOption("-m, --message <text>", "Message to send")
    .option("-s, --session <id>", "Session ID", "cli:default")
    .option("--stream", "Stream the response", false)
    .action(async (options: {
      message: string;
      session: string;
      stream: boolean;
    }) => {
      await runMessageSend({
        message: options.message,
        sessionId: options.session,
        stream: options.stream,
      });
    });

  // ---- status command ----
  program
    .command("status")
    .description("Check SlayerClaw status")
    .option("-p, --port <number>", "Gateway port", "18789")
    .option("-H, --host <string>", "Gateway host", "127.0.0.1")
    .action(async (options: { port: string; host: string }) => {
      const url = `http://${options.host}:${options.port}/health`;
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json() as {
          status: string;
          version: string;
          sessions: number;
          timestamp: string;
        };
        console.log(chalk.bold("\n⚔️  SlayerClaw Status\n"));
        console.log(`  Status:   ${chalk.green(data.status)}`);
        console.log(`  Version:  ${chalk.cyan(data.version)}`);
        console.log(`  Sessions: ${chalk.yellow(String(data.sessions))}`);
        console.log(`  Time:     ${chalk.gray(data.timestamp)}`);
        console.log();
      } catch {
        console.log(
          chalk.red(`Gateway is not running at ${url}.\nStart it with: slayerclaw gateway`)
        );
        process.exit(1);
      }
    });

  // ---- config command ----
  program
    .command("config")
    .description("Show current configuration")
    .action(async () => {
      const { loadConfig, getConfigPath } = await import("../config/config.js");
      const config = loadConfig();
      const path = getConfigPath();
      console.log(chalk.bold(`\n⚔️  SlayerClaw Config (${path})\n`));
      console.log(JSON.stringify(config, null, 2));
    });

  return program;
}
