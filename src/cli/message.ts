import "dotenv/config";
import chalk from "chalk";
import { loadConfig, ensureDirectories } from "../config/config.js";
import { AgentRunner } from "../agent/agent.js";
import { SkillsManager } from "../agent/skills.js";
import { SessionManager } from "../gateway/sessions.js";

export interface MessageSendOptions {
  message: string;
  sessionId?: string;
  stream?: boolean;
}

export async function runMessageSend(options: MessageSendOptions): Promise<void> {
  ensureDirectories();
  const config = loadConfig();

  const skillsManager = new SkillsManager();
  await skillsManager.load();

  const agentRunner = new AgentRunner({
    config: config.agent,
    skillsManager,
  });

  const sessions = new SessionManager();
  const sessionId = options.sessionId ?? "cli:default";
  sessions.getOrCreate({ sessionId, channel: "cli" });
  sessions.addMessage(sessionId, {
    role: "user",
    content: options.message,
  });

  console.log(chalk.gray(`\nYou: ${options.message}`));
  console.log(chalk.cyan("\nSlayerClaw: "));

  if (options.stream) {
    let fullResponse = "";
    await agentRunner.runStreaming({
      sessionId,
      userMessage: options.message,
      history: sessions.getHistory(sessionId),
      onDelta: (delta) => {
        process.stdout.write(chalk.white(delta));
        fullResponse += delta;
      },
      onDone: (usage) => {
        console.log();
        if (usage) {
          console.log(
            chalk.gray(
              `\n[tokens: ${usage.inputTokens} in, ${usage.outputTokens} out]`
            )
          );
        }
        sessions.addMessage(sessionId, {
          role: "assistant",
          content: fullResponse,
        });
      },
    });
  } else {
    const result = await agentRunner.run({
      sessionId,
      userMessage: options.message,
      history: sessions.getHistory(sessionId),
    });
    console.log(chalk.white(result.content));
    if (result.usage) {
      console.log(
        chalk.gray(
          `\n[tokens: ${result.usage.inputTokens} in, ${result.usage.outputTokens} out]`
        )
      );
    }
    sessions.addMessage(sessionId, {
      role: "assistant",
      content: result.content,
    });
  }

  sessions.destroy();
}
