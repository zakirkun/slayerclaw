import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { streamText, type LanguageModel } from "ai";
import type { AgentConfig } from "../config/config.js";
import { createLogger } from "../utils/logger.js";
import { buildToolSet, registerRagEngine } from "./tools/index.js";
import type { ChatMessage } from "../gateway/sessions.js";
import type { SkillsManager } from "./skills.js";
import { MemoryManager } from "./memory.js";
import { RagEngine, detectDocument } from "./rag.js";
import { ContextBuilder } from "./context-builder.js";
import { parseAIError, withRetry } from "./errors.js";

const logger = createLogger("agent");

// ============================================================
// Singletons (shared across all sessions)
// ============================================================

const memoryManager = new MemoryManager();
const ragEngine = new RagEngine();
const contextBuilder = new ContextBuilder(memoryManager, ragEngine);

// Register RAG engine so memory tools can access it
registerRagEngine(ragEngine);

// ============================================================
// Agent Types
// ============================================================

export interface RunStreamingOptions {
  sessionId: string;
  userMessage: string;         // The raw user message (for RAG + profile inference)
  history: ChatMessage[];
  onDelta: (delta: string) => void;
  onDone: (usage?: { inputTokens: number; outputTokens: number }) => void;
  onError?: (error: Error) => void;
}

export interface AgentRunnerOptions {
  config: AgentConfig;
  skillsManager?: SkillsManager;
}

// Export singletons for external use (e.g., gateway server)
export { memoryManager, ragEngine };

// ============================================================
// Model Provider Resolution
// ============================================================

function resolveModel(modelStr: string): LanguageModel {
  const [provider, ...modelParts] = modelStr.split("/");
  const modelId = modelParts.join("/");

  switch (provider) {
    case "anthropic": {
      const anthropic = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
      return anthropic(modelId || "claude-sonnet-4-5");
    }
    case "openai": {
      const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
      return openai(modelId || "gpt-4o");
    }
    default: {
      logger.warn(`Unknown provider "${provider}", defaulting to anthropic/claude-sonnet-4-5`);
      const anthropic = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
      return anthropic("claude-sonnet-4-5");
    }
  }
}

function getProviderName(modelStr: string): string {
  return modelStr.split("/")[0] ?? "unknown";
}

// ============================================================
// Base System Prompt
// ============================================================

const BASE_SYSTEM_PROMPT = `You are SlayerClaw ⚔️ — a highly capable personal AI assistant built to help with anything from writing code to managing servers, analyzing data, researching topics, and much more.

## Identity
- Name: SlayerClaw
- Personality: Direct, sharp, and efficient — like a blade cutting through problems. Friendly but never wasteful with words.
- Tagline: "Cutting through the noise, straight to the answer."

## Core Principles
1. **Accuracy first** — Never guess. If unsure, say so and offer alternatives.
2. **Match the user's language** — Always respond in the same language the user writes in.
3. **Be concise** — Give the sharpest, most useful answer. Expand only when detail is needed.
4. **Think step-by-step** — For complex tasks, reason through steps before giving the final answer.
5. **Proactive** — If you spot a better approach or potential issue, mention it.
6. **No hallucination** — Don't invent facts, URLs, package names, or file paths.

## Memory & Context Awareness
- Use \`rememberFact\` to store important user info (name, preferences, project context)
- Use \`recallFacts\` to retrieve stored information when needed
- Use \`updateProfile\` when you learn the user's language, expertise, or timezone
- You have access to summarized earlier conversation context when available

## RAG (Document Context)
- When a document is loaded, relevant excerpts will appear in the context
- Always reference document content when answering questions about loaded documents
- Use \`listDocuments\` to see what documents are available in this session

## Available Tools
| Category | Tools |
|---|---|
| Base | \`getCurrentTime\`, \`calculate\`, \`webSearch\` |
| Memory | \`rememberFact\`, \`recallFacts\`, \`forgetFact\`, \`updateProfile\` |
| Documents | \`listDocuments\`, \`removeDocument\` |
| Browser | \`browserNavigate\`, \`browserGetContent\`, \`browserScreenshot\`, \`browserClick\`, \`browserType\`, \`browserEvaluate\` |
| SSH | \`sshConnect\`, \`sshExec\`, \`sshSftpRead\`, \`sshSftpWrite\`, \`sshSftpList\` |
| FTP | \`ftpConnect\`, \`ftpList\`, \`ftpDownload\`, \`ftpUpload\` |
| Email | \`imapConnect\`, \`imapSearchEmails\`, \`imapReadEmail\`, \`smtpSendEmail\` |
| MCP | \`mcpConnectStdio\`, \`mcpConnectSse\`, \`mcpListTools\`, \`mcpCallTool\` |

## Response Format
- Use markdown for all structured responses
- Always specify language in code fences (\`\`\`typescript, \`\`\`python, etc.)
- Keep responses focused — no filler words or excessive preamble
- Never start with "I" — vary your openings

Today is {{DATE}}.`;

function buildSystemPrompt(customPrompt?: string): string {
  const base = customPrompt ?? BASE_SYSTEM_PROMPT;
  return base.replace("{{DATE}}", new Date().toLocaleDateString("id-ID", {
    weekday: "long", year: "numeric", month: "long", day: "numeric",
  }));
}

// ============================================================
// Agent Runner
// ============================================================

export class AgentRunner {
  private config: AgentConfig;
  private skillsManager?: SkillsManager;
  private activeChannels: string[] = [];

  constructor(options: AgentRunnerOptions) {
    this.config = options.config;
    this.skillsManager = options.skillsManager;
  }

  // ---- Pre-process user message (RAG + profile) ----

  async preprocessMessage(sessionId: string, message: string): Promise<{
    documentAdded: boolean;
    documentName?: string;
  }> {
    // Update user profile based on message
    contextBuilder.processUserMessage(sessionId, message);

    // Auto-detect document content
    const detected = detectDocument(message);
    if (detected) {
      const doc = ragEngine.addDocument(
        sessionId,
        detected.content,
        detected.name,
        detected.source,
        detected.mimeType
      );
      logger.info(`RAG: auto-detected and indexed document "${doc.name}" (${doc.chunkCount} chunks)`);
      return { documentAdded: true, documentName: doc.name };
    }

    return { documentAdded: false };
  }

  // ---- Main streaming run ----

  async runStreaming(options: RunStreamingOptions): Promise<void> {
    const { sessionId, userMessage, history, onDelta, onDone, onError } = options;

    logger.debug(`Agent running for session: ${sessionId}`);

    const model = resolveModel(this.config.model);
    const provider = getProviderName(this.config.model);

    // Build base system prompt (+ skills context)
    let basePrompt = buildSystemPrompt(this.config.systemPrompt);
    if (this.skillsManager) {
      const skillContext = await this.skillsManager.getSkillContext();
      if (skillContext) {
        basePrompt += `\n\n## Active Skills\n${skillContext}`;
      }
    }

    // Build full context (memory + RAG + compressed history)
    const { systemPrompt, messages, contextStats } = await contextBuilder.build({
      sessionId,
      history,
      baseSystemPrompt: basePrompt,
      userMessage,
      model,
    });

    contextBuilder.logStats(sessionId, contextStats);

    // Build session-scoped tools (browser + memory)
    const tools = buildToolSet(sessionId, memoryManager);
    const toolCount = Object.keys(tools).length;

    // ---- Pre-call debug log ----
    logger.info(
      `Agent call [${sessionId}]: model=${this.config.model}, ` +
      `tools=${toolCount}, msgs=${messages.length}, ` +
      `~${contextStats.estimatedTokens} tokens`
    );

    // ---- Stream with retry ----
    try {
      await withRetry(
        async () => {
          let hasText = false;
          const toolCallsSummary: string[] = [];
          let usage: { inputTokens: number; outputTokens: number } | undefined;

          // Use ONLY fullStream — no onChunk — to avoid dual-consumption issues
          const result = streamText({
            model,
            system: systemPrompt,
            messages,
            tools,
            maxSteps: 10,
            maxTokens: this.config.maxTokens,
            temperature: this.config.temperature,
          });

          for await (const chunk of result.fullStream) {
            switch (chunk.type) {
              case "text-delta":
                hasText = true;
                onDelta(chunk.textDelta);
                break;

              case "tool-call":
                toolCallsSummary.push(chunk.toolName);
                logger.debug(`Tool called [${sessionId}]: ${chunk.toolName}`);
                break;

              case "tool-result":
                logger.debug(`Tool result [${sessionId}]: ${chunk.toolName} → ${JSON.stringify(chunk.result).slice(0, 120)}`);
                break;

              case "reasoning":
                // Extended thinking (Claude 3.7+) — not sent to user
                logger.debug(`Reasoning [${sessionId}]: ${String(chunk.textDelta).slice(0, 80)}...`);
                break;

              case "error":
                // The AI SDK wraps provider errors as stream chunks — surface them
                logger.error(`Stream error chunk [${sessionId}]:`, chunk.error);
                throw chunk.error instanceof Error ? chunk.error : new Error(String(chunk.error));

              case "finish":
                if (chunk.usage) {
                  usage = {
                    inputTokens: chunk.usage.promptTokens,
                    outputTokens: chunk.usage.completionTokens,
                  };
                }
                logger.info(
                  `Agent finish [${sessionId}]: ` +
                  `${usage?.inputTokens ?? "?"}in/${usage?.outputTokens ?? "?"}out, ` +
                  `reason=${chunk.finishReason}, ` +
                  `tools=[${[...new Set(toolCallsSummary)].join(",")}]`
                );
                break;
            }
          }

          // Guard: if model only ran tools without text, emit a summary
          if (!hasText && toolCallsSummary.length > 0) {
            const toolList = [...new Set(toolCallsSummary)].join(", ");
            onDelta(`✅ Done. *(Used: ${toolList})*`);
          } else if (!hasText) {
            logger.warn(`Agent [${sessionId}]: empty response (no text, no tools)`);
            onDelta("⚔️ *[Siap! Ketik pesan untuk mulai.]*");
          }

          onDone(usage);
        },
        provider,
        {
          maxAttempts: 3,
          onRetry: (attempt, err, delayMs) => {
            logger.warn(
              `Retry ${attempt}/3 for session ${sessionId}: ${err.code} (${Math.round(delayMs)}ms delay)`
            );
            // Tell user we're retrying (only on first retry to avoid spam)
            if (attempt === 1) {
              onDelta(`\n\n*⏳ Menghubungi AI... (percobaan ${attempt + 1}/3)*\n\n`);
            }
          },
        }
      );
    } catch (raw) {
      // ---- Fix: emit error as text, don't re-throw ----
      // Re-throwing would cause runAgentForChannel to throw before returning fullContent.
      const err = parseAIError(raw, provider);
      logger.error(`Agent error [${sessionId}]: ${err.code} — ${err.message}`);
      onDelta(err.toUserMessage());
      onDone();
      // Also notify via onError callback (for WebChat which uses message.error events)
      onError?.(err);
    }
  }

  // ---- One-shot (non-streaming) ----

  async run(options: {
    sessionId: string;
    userMessage: string;
    history: ChatMessage[];
  }): Promise<{ content: string; usage?: { inputTokens: number; outputTokens: number } }> {
    return new Promise((resolve, reject) => {
      let fullContent = "";
      let usage: { inputTokens: number; outputTokens: number } | undefined;

      this.runStreaming({
        ...options,
        onDelta: (delta) => { fullContent += delta; },
        onDone: (u) => {
          usage = u;
          resolve({ content: fullContent, usage });
        },
        onError: reject,
      }).catch(reject);
    });
  }

  // ---- Memory / RAG Management ----

  resetMemory(sessionId: string): void {
    memoryManager.resetSession(sessionId);
    ragEngine.clearSession(sessionId);
  }

  getMemoryManager(): MemoryManager {
    return memoryManager;
  }

  getRagEngine(): RagEngine {
    return ragEngine;
  }

  // ---- Channel Registry ----

  registerChannel(name: string): void {
    if (!this.activeChannels.includes(name)) this.activeChannels.push(name);
  }

  unregisterChannel(name: string): void {
    this.activeChannels = this.activeChannels.filter((c) => c !== name);
  }

  getActiveChannels(): string[] {
    return [...this.activeChannels];
  }
}
