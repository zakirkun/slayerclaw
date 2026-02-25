import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { createLogger } from "../utils/logger.js";
import { getConfigDir } from "../config/config.js";
import type { ChatMessage } from "../gateway/sessions.js";

const logger = createLogger("agent:memory");

// ============================================================
// Types
// ============================================================

export interface MemoryFact {
  key: string;
  value: string;
  timestamp: number;
  sessionId?: string; // undefined = global, string = session-scoped
}

export interface ConversationSummary {
  summary: string;
  messageCount: number;
  lastSummarizedAt: number;
  fromTimestamp: number;
  toTimestamp: number;
}

export interface SessionMemory {
  sessionId: string;
  facts: MemoryFact[];
  summary: ConversationSummary | null;
  userProfile: UserProfile;
  lastUpdated: number;
}

export interface UserProfile {
  preferredLanguage?: string;      // "id" | "en" | etc.
  expertiseLevel?: "beginner" | "intermediate" | "expert";
  name?: string;
  timezone?: string;
  topics: string[];                // Topics discussed
  preferences: Record<string, string>; // Custom preferences
}

// ============================================================
// Memory Manager
// ============================================================

const SUMMARY_THRESHOLD = 20;       // Summarize after N messages
const SUMMARY_KEEP_RECENT = 6;      // Keep last N messages after summarization
const MAX_FACTS = 50;               // Max facts per session

export class MemoryManager {
  private sessions = new Map<string, SessionMemory>();
  private memoryDir: string;

  constructor() {
    this.memoryDir = join(getConfigDir(), "memory");
    if (!existsSync(this.memoryDir)) {
      mkdirSync(this.memoryDir, { recursive: true });
    }
  }

  // ---- Load / Save ----

  private getMemoryPath(sessionId: string): string {
    const safe = sessionId.replace(/[^a-z0-9_-]/gi, "_");
    return join(this.memoryDir, `${safe}.json`);
  }

  load(sessionId: string): SessionMemory {
    if (this.sessions.has(sessionId)) {
      return this.sessions.get(sessionId)!;
    }

    const path = this.getMemoryPath(sessionId);
    if (existsSync(path)) {
      try {
        const data = JSON.parse(readFileSync(path, "utf-8")) as SessionMemory;
        this.sessions.set(sessionId, data);
        return data;
      } catch (e) {
        logger.warn(`Failed to load memory for ${sessionId}:`, e);
      }
    }

    const fresh: SessionMemory = {
      sessionId,
      facts: [],
      summary: null,
      userProfile: { topics: [], preferences: {} },
      lastUpdated: Date.now(),
    };
    this.sessions.set(sessionId, fresh);
    return fresh;
  }

  private save(memory: SessionMemory): void {
    memory.lastUpdated = Date.now();
    this.sessions.set(memory.sessionId, memory);
    try {
      writeFileSync(
        this.getMemoryPath(memory.sessionId),
        JSON.stringify(memory, null, 2),
        "utf-8"
      );
    } catch (e) {
      logger.warn(`Failed to save memory for ${memory.sessionId}:`, e);
    }
  }

  // ---- Facts ----

  rememberFact(sessionId: string, key: string, value: string): void {
    const memory = this.load(sessionId);
    const existing = memory.facts.findIndex(
      (f) => f.key.toLowerCase() === key.toLowerCase()
    );

    if (existing >= 0) {
      memory.facts[existing] = { key, value, timestamp: Date.now(), sessionId };
    } else {
      memory.facts.push({ key, value, timestamp: Date.now(), sessionId });
      // Trim if too many
      if (memory.facts.length > MAX_FACTS) {
        memory.facts.sort((a, b) => a.timestamp - b.timestamp);
        memory.facts = memory.facts.slice(-MAX_FACTS);
      }
    }
    this.save(memory);
    logger.debug(`Memory: stored fact [${sessionId}] "${key}" = "${value}"`);
  }

  recallFacts(sessionId: string): MemoryFact[] {
    return this.load(sessionId).facts;
  }

  forgetFact(sessionId: string, key: string): boolean {
    const memory = this.load(sessionId);
    const before = memory.facts.length;
    memory.facts = memory.facts.filter(
      (f) => f.key.toLowerCase() !== key.toLowerCase()
    );
    this.save(memory);
    return memory.facts.length < before;
  }

  clearFacts(sessionId: string): void {
    const memory = this.load(sessionId);
    memory.facts = [];
    this.save(memory);
  }

  // ---- User Profile ----

  updateProfile(sessionId: string, updates: Partial<UserProfile>): void {
    const memory = this.load(sessionId);
    memory.userProfile = { ...memory.userProfile, ...updates };
    if (updates.topics) {
      const combined = [...new Set([...memory.userProfile.topics, ...updates.topics])];
      memory.userProfile.topics = combined.slice(-20); // Keep last 20 topics
    }
    this.save(memory);
  }

  getProfile(sessionId: string): UserProfile {
    return this.load(sessionId).userProfile;
  }

  /**
   * Infer user profile from message content.
   * Called after each user message to update profile automatically.
   */
  inferFromMessage(sessionId: string, message: string): void {
    const memory = this.load(sessionId);
    const profile = memory.userProfile;
    let updated = false;

    // Detect language
    if (!profile.preferredLanguage) {
      const indonesianWords = /\b(saya|anda|kamu|tolong|bagaimana|apa|yang|ini|itu|dengan|untuk|tidak|dan|atau)\b/i;
      if (indonesianWords.test(message)) {
        profile.preferredLanguage = "id";
        updated = true;
      } else {
        profile.preferredLanguage = "en";
        updated = true;
      }
    }

    // Detect expertise level from vocabulary
    if (!profile.expertiseLevel) {
      const expertTerms = /\b(async|runtime|refactor|polymorphism|recursion|algorithm|complexity|idempotent|heuristic|paradigm)\b/i;
      const beginnerTerms = /\b(what is|how to|explain|beginner|tutorial|learning|understand)\b/i;
      if (expertTerms.test(message)) {
        profile.expertiseLevel = "expert";
        updated = true;
      } else if (beginnerTerms.test(message)) {
        profile.expertiseLevel = "beginner";
        updated = true;
      }
    }

    // Detect topics
    const topicMap: Record<string, string[]> = {
      coding: ["code", "programming", "function", "class", "api", "bug", "error", "typescript", "python", "javascript"],
      sysadmin: ["server", "nginx", "docker", "linux", "ssh", "deploy", "kubernetes", "bash"],
      data: ["database", "sql", "query", "pandas", "csv", "excel", "analytics"],
      security: ["security", "vulnerability", "hack", "password", "encryption", "ssl"],
      writing: ["write", "article", "email", "content", "blog", "copy"],
    };

    for (const [topic, keywords] of Object.entries(topicMap)) {
      if (keywords.some((kw) => message.toLowerCase().includes(kw))) {
        if (!profile.topics.includes(topic)) {
          profile.topics.push(topic);
          updated = true;
        }
      }
    }

    if (updated) this.save(memory);
  }

  // ---- Conversation Summarization ----

  getSummary(sessionId: string): ConversationSummary | null {
    return this.load(sessionId).summary;
  }

  /**
   * Check if conversation needs summarization.
   * Returns the messages to summarize (older ones), keeping recent messages intact.
   */
  needsSummarization(history: ChatMessage[]): {
    needed: boolean;
    toSummarize: ChatMessage[];
    toKeep: ChatMessage[];
  } {
    const nonSystem = history.filter((m) => m.role !== "system");
    if (nonSystem.length < SUMMARY_THRESHOLD) {
      return { needed: false, toSummarize: [], toKeep: history };
    }

    // Keep recent messages + all system messages
    const systemMessages = history.filter((m) => m.role === "system");
    const nonSystemMessages = history.filter((m) => m.role !== "system");
    const toSummarize = nonSystemMessages.slice(0, -SUMMARY_KEEP_RECENT);
    const toKeep = [...systemMessages, ...nonSystemMessages.slice(-SUMMARY_KEEP_RECENT)];

    return { needed: true, toSummarize, toKeep };
  }

  /**
   * Store the generated summary in memory.
   */
  storeSummary(sessionId: string, summary: string, messages: ChatMessage[]): void {
    const memory = this.load(sessionId);
    const timestamps = messages.map((m) => m.timestamp);
    memory.summary = {
      summary,
      messageCount: messages.length,
      lastSummarizedAt: Date.now(),
      fromTimestamp: Math.min(...timestamps),
      toTimestamp: Math.max(...timestamps),
    };
    this.save(memory);
    logger.info(`Memory: stored summary for ${sessionId} (${messages.length} messages compressed)`);
  }

  // ---- Context Rendering ----

  /**
   * Build memory context string to inject into system prompt.
   */
  buildContextString(sessionId: string): string {
    const memory = this.load(sessionId);
    const parts: string[] = [];

    // User profile
    const profile = memory.userProfile;
    const profileParts: string[] = [];
    if (profile.name) profileParts.push(`Name: ${profile.name}`);
    if (profile.preferredLanguage) profileParts.push(`Language: ${profile.preferredLanguage === "id" ? "Indonesian" : "English"}`);
    if (profile.expertiseLevel) profileParts.push(`Expertise: ${profile.expertiseLevel}`);
    if (profile.timezone) profileParts.push(`Timezone: ${profile.timezone}`);
    if (profile.topics.length > 0) profileParts.push(`Topics of interest: ${profile.topics.join(", ")}`);
    if (Object.keys(profile.preferences).length > 0) {
      const prefs = Object.entries(profile.preferences).map(([k, v]) => `${k}: ${v}`).join(", ");
      profileParts.push(`Preferences: ${prefs}`);
    }

    if (profileParts.length > 0) {
      parts.push(`## User Profile\n${profileParts.join("\n")}`);
    }

    // Stored facts
    if (memory.facts.length > 0) {
      const factLines = memory.facts.map((f) => `- **${f.key}**: ${f.value}`).join("\n");
      parts.push(`## Remembered Facts\n${factLines}`);
    }

    // Conversation summary
    if (memory.summary) {
      parts.push(`## Previous Conversation Summary\n${memory.summary.summary}\n*(${memory.summary.messageCount} messages summarized)*`);
    }

    return parts.length > 0
      ? `\n\n---\n## Memory & Context\n${parts.join("\n\n")}\n---`
      : "";
  }

  // ---- Reset ----

  resetSession(sessionId: string): void {
    const memory = this.load(sessionId);
    memory.summary = null;
    // Keep facts and user profile across resets
    this.save(memory);
    logger.debug(`Memory: session reset (facts preserved) for ${sessionId}`);
  }

  clearAll(sessionId: string): void {
    const memory: SessionMemory = {
      sessionId,
      facts: [],
      summary: null,
      userProfile: { topics: [], preferences: {} },
      lastUpdated: Date.now(),
    };
    this.sessions.set(sessionId, memory);
    this.save(memory);
    logger.info(`Memory: full clear for ${sessionId}`);
  }
}

// ============================================================
// Prompt for summarization (used by agent.ts)
// ============================================================

export function buildSummarizationPrompt(messages: ChatMessage[]): string {
  const formatted = messages
    .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
    .join("\n\n");

  return `Summarize the following conversation concisely. Capture:
- Key topics discussed
- Important decisions or conclusions
- Specific facts, names, values, or preferences the user mentioned
- Any ongoing tasks or context the user expects to continue

Keep the summary under 300 words. Write in bullet points.

CONVERSATION:
${formatted}

SUMMARY:`;
}
