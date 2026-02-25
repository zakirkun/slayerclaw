import { tool } from "ai";
import { z } from "zod";
import { createLogger } from "../../utils/logger.js";

const logger = createLogger("tools:memory");

// ============================================================
// Memory Tools
// ============================================================
// Give the AI explicit ability to remember, recall, and forget
// facts about the user across the session.
// These tools are session-scoped via closure.

export function createMemoryTools(
  sessionId: string,
  memoryManager: import("../memory.js").MemoryManager
) {
  return {
    rememberFact: tool({
      description:
        "Store an important fact about the user or the current context. Use this when the user tells you something they want remembered (name, preference, project context, etc.) or when you learn something important to retain.",
      parameters: z.object({
        key: z
          .string()
          .describe("Short descriptive key for this fact, e.g. 'user_name', 'project_stack', 'preferred_language'"),
        value: z
          .string()
          .describe("The value to remember, e.g. 'Budi', 'TypeScript + PostgreSQL', 'Indonesian'"),
        reason: z
          .string()
          .optional()
          .describe("Why this fact is worth remembering (optional, for logging)"),
      }),
      execute: async ({ key, value, reason }) => {
        memoryManager.rememberFact(sessionId, key, value);
        logger.debug(`Memory: remembered "${key}" = "${value}"${reason ? ` (${reason})` : ""}`);
        return {
          success: true,
          key,
          value,
          message: `Remembered: ${key} = ${value}`,
        };
      },
    }),

    recallFacts: tool({
      description:
        "Recall all stored facts and user preferences for this session. Use this when the user asks what you remember, or when you need context from previous interactions.",
      parameters: z.object({}),
      execute: async () => {
        const facts = memoryManager.recallFacts(sessionId);
        const profile = memoryManager.getProfile(sessionId);
        const summary = memoryManager.getSummary(sessionId);

        return {
          factCount: facts.length,
          facts: facts.map((f) => ({ key: f.key, value: f.value })),
          userProfile: profile,
          hasSummary: !!summary,
          summaryPreview: summary
            ? summary.summary.slice(0, 200) + (summary.summary.length > 200 ? "..." : "")
            : null,
        };
      },
    }),

    forgetFact: tool({
      description:
        "Delete a specific stored fact by key. Use when the user asks you to forget something or when information becomes outdated.",
      parameters: z.object({
        key: z.string().describe("The key of the fact to forget"),
      }),
      execute: async ({ key }) => {
        const removed = memoryManager.forgetFact(sessionId, key);
        logger.debug(`Memory: forgot "${key}" for session ${sessionId}`);
        return {
          success: removed,
          key,
          message: removed ? `Forgot: ${key}` : `No fact found with key "${key}"`,
        };
      },
    }),

    updateProfile: tool({
      description:
        "Update the user's profile information (name, language preference, expertise level, timezone).",
      parameters: z.object({
        name: z.string().optional().describe("User's name"),
        preferredLanguage: z
          .enum(["id", "en", "es", "fr", "de", "ja", "zh", "ar", "pt", "ko"])
          .optional()
          .describe("Preferred language code"),
        expertiseLevel: z
          .enum(["beginner", "intermediate", "expert"])
          .optional()
          .describe("Technical expertise level"),
        timezone: z.string().optional().describe("User's timezone, e.g. 'Asia/Jakarta'"),
        preferences: z
          .record(z.string())
          .optional()
          .describe("Custom preferences as key-value pairs"),
      }),
      execute: async ({ name, preferredLanguage, expertiseLevel, timezone, preferences }) => {
        memoryManager.updateProfile(sessionId, {
          name,
          preferredLanguage,
          expertiseLevel,
          timezone,
          preferences: preferences ?? {},
        });
        const updated: string[] = [];
        if (name) updated.push(`name: ${name}`);
        if (preferredLanguage) updated.push(`language: ${preferredLanguage}`);
        if (expertiseLevel) updated.push(`expertise: ${expertiseLevel}`);
        if (timezone) updated.push(`timezone: ${timezone}`);
        if (preferences) updated.push(`preferences: ${JSON.stringify(preferences)}`);
        return {
          success: true,
          updated,
          message: `Profile updated: ${updated.join(", ")}`,
        };
      },
    }),

    listDocuments: tool({
      description:
        "List all documents that have been loaded into the current session for RAG retrieval.",
      parameters: z.object({}),
      execute: async () => {
        const { RagEngine } = await import("../rag.js") as typeof import("../rag.js");
        // Get the singleton instance — use global registry
        const engine = getRagEngineForSession(sessionId);
        const docs = engine?.listDocuments(sessionId) ?? [];
        return {
          count: docs.length,
          documents: docs.map((d) => ({
            id: d.id,
            name: d.name,
            source: d.source,
            chunks: d.chunkCount,
            addedAt: new Date(d.addedAt).toISOString(),
          })),
        };
      },
    }),

    removeDocument: tool({
      description: "Remove a document from the RAG context by its ID.",
      parameters: z.object({
        docId: z.string().describe("Document ID from listDocuments"),
      }),
      execute: async ({ docId }) => {
        const engine = getRagEngineForSession(sessionId);
        if (!engine) return { success: false, message: "No RAG engine available" };
        const removed = engine.removeDocument(sessionId, docId);
        return {
          success: removed,
          message: removed ? `Document ${docId} removed` : `Document ${docId} not found`,
        };
      },
    }),
  } as const;
}

// ---- Global RAG engine registry ----
// Allows memory tools to access the RagEngine without circular deps.

let _globalRagEngine: import("../rag.js").RagEngine | null = null;

export function registerRagEngine(engine: import("../rag.js").RagEngine): void {
  _globalRagEngine = engine;
}

function getRagEngineForSession(_sessionId: string): import("../rag.js").RagEngine | null {
  return _globalRagEngine;
}
