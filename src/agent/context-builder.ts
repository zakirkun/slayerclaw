import { generateText } from "ai";
import { createLogger } from "../utils/logger.js";
import type { MemoryManager } from "./memory.js";
import type { RagEngine } from "./rag.js";
import type { ChatMessage } from "../gateway/sessions.js";
import type { LanguageModel } from "ai";
import { buildSummarizationPrompt } from "./memory.js";

const logger = createLogger("agent:context");

// ============================================================
// Context Builder
// ============================================================
// Assembles the full context for each AI call:
//   1. Base system prompt
//   2. Long-term memory (facts + user profile)
//   3. Conversation summary (if history was compressed)
//   4. RAG chunks (if documents uploaded)
//   5. Current conversation window

export interface BuiltContext {
  systemPrompt: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  contextStats: {
    historyMessages: number;
    ragChunks: number;
    memoryFacts: number;
    hasSummary: boolean;
    estimatedTokens: number;
  };
}

export class ContextBuilder {
  private memoryManager: MemoryManager;
  private ragEngine: RagEngine;

  constructor(memoryManager: MemoryManager, ragEngine: RagEngine) {
    this.memoryManager = memoryManager;
    this.ragEngine = ragEngine;
  }

  // ============================================================
  // Build full context for an AI call
  // ============================================================

  async build(options: {
    sessionId: string;
    history: ChatMessage[];
    baseSystemPrompt: string;
    userMessage: string;
    model: LanguageModel;
  }): Promise<BuiltContext> {
    const { sessionId, history, baseSystemPrompt, userMessage, model } = options;

    // 1. Maybe compress history first
    const { processedHistory, didSummarize } = await this.maybeCompressHistory(
      sessionId,
      history,
      model
    );
    if (didSummarize) {
      logger.info(`Context: history compressed for session ${sessionId}`);
    }

    // 2. Get memory context
    const memoryContext = this.memoryManager.buildContextString(sessionId);
    const facts = this.memoryManager.recallFacts(sessionId);

    // 3. Get RAG context (if documents exist)
    let ragContext = "";
    let ragChunks = 0;
    if (this.ragEngine.hasDocuments(sessionId)) {
      const retrieved = this.ragEngine.retrieve(sessionId, userMessage);
      ragChunks = retrieved.length;
      if (retrieved.length > 0) {
        ragContext = this.ragEngine.buildRagContext(retrieved);
        logger.debug(`RAG: retrieved ${retrieved.length} chunks for query: "${userMessage.slice(0, 60)}"`);
      }
    }

    // 4. Assemble system prompt
    const systemPrompt = baseSystemPrompt + memoryContext + ragContext;

    // 5. Build message array (exclude system messages, they go in systemPrompt)
    const messages = processedHistory
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      }));

    // 6. Estimate tokens
    const estimatedTokens = Math.ceil(
      (systemPrompt.length + messages.reduce((s, m) => s + m.content.length, 0)) / 4
    );

    logger.info(
      `Context built [${sessionId}]: systemPrompt=${systemPrompt.length} chars, ` +
      `messages=${messages.length}, ragChunks=${ragChunks}, ` +
      `memFacts=${facts.length}, ~${estimatedTokens} tokens`
    );

    return {
      systemPrompt,
      messages,
      contextStats: {
        historyMessages: messages.length,
        ragChunks,
        memoryFacts: facts.length,
        hasSummary: !!this.memoryManager.getSummary(sessionId),
        estimatedTokens,
      },
    };
  }

  // ============================================================
  // Conversation Compression (Summarization)
  // ============================================================

  private async maybeCompressHistory(
    sessionId: string,
    history: ChatMessage[],
    model: LanguageModel
  ): Promise<{ processedHistory: ChatMessage[]; didSummarize: boolean }> {
    const { needed, toSummarize, toKeep } = this.memoryManager.needsSummarization(history);

    if (!needed) {
      return { processedHistory: history, didSummarize: false };
    }

    logger.info(`Context: summarizing ${toSummarize.length} messages for session ${sessionId}`);

    try {
      const prompt = buildSummarizationPrompt(toSummarize);
      const result = await generateText({
        model,
        prompt,
        maxTokens: 400,
        temperature: 0.3, // Deterministic for summaries
      });

      const summary = result.text.trim();
      this.memoryManager.storeSummary(sessionId, summary, toSummarize);

      // Add summary as a system message at the start of kept messages
      const summaryMessage: ChatMessage = {
        role: "system",
        content: `[Earlier conversation summary: ${summary}]`,
        timestamp: Date.now(),
      };

      return {
        processedHistory: [summaryMessage, ...toKeep],
        didSummarize: true,
      };
    } catch (err) {
      logger.warn(`Context: summarization failed, keeping full history:`, err);
      return { processedHistory: history, didSummarize: false };
    }
  }

  // ============================================================
  // Context-Aware User Profile Updates
  // ============================================================

  processUserMessage(sessionId: string, message: string): void {
    // Update user profile based on message content
    this.memoryManager.inferFromMessage(sessionId, message);
  }

  // ============================================================
  // Log context stats
  // ============================================================

  logStats(sessionId: string, stats: BuiltContext["contextStats"]): void {
    logger.debug(
      `Context [${sessionId}]: ${stats.historyMessages} msgs, ` +
      `${stats.ragChunks} RAG chunks, ${stats.memoryFacts} facts, ` +
      `~${stats.estimatedTokens} tokens` +
      (stats.hasSummary ? " [has summary]" : "")
    );
  }
}
