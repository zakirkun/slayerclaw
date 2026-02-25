import { randomUUID } from "crypto";
import type { WebSocket } from "ws";

// ============================================================
// Session Types
// ============================================================

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: number;
}

export interface Session {
  id: string;
  channel: string;
  userId?: string;
  metadata: Record<string, unknown>;
  history: ChatMessage[];
  createdAt: number;
  lastActivityAt: number;
  ws?: WebSocket; // Only for WebChat sessions
}

// ============================================================
// Session Manager
// ============================================================

export class SessionManager {
  private sessions = new Map<string, Session>();
  private readonly maxHistoryLength: number;
  private readonly sessionTtlMs: number;
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor(
    options: { maxHistoryLength?: number; sessionTtlMs?: number } = {}
  ) {
    this.maxHistoryLength = options.maxHistoryLength ?? 100;
    this.sessionTtlMs = options.sessionTtlMs ?? 24 * 60 * 60 * 1000; // 24 hours
    this.startCleanup();
  }

  // ---- CRUD ----

  create(options: {
    sessionId?: string;
    channel: string;
    userId?: string;
    metadata?: Record<string, unknown>;
    ws?: WebSocket;
  }): Session {
    const id = options.sessionId ?? randomUUID();
    const session: Session = {
      id,
      channel: options.channel,
      userId: options.userId,
      metadata: options.metadata ?? {},
      history: [],
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      ws: options.ws,
    };
    this.sessions.set(id, session);
    return session;
  }

  get(sessionId: string): Session | undefined {
    return this.sessions.get(sessionId);
  }

  getOrCreate(options: {
    sessionId?: string;
    channel: string;
    userId?: string;
    metadata?: Record<string, unknown>;
    ws?: WebSocket;
  }): Session {
    if (options.sessionId) {
      const existing = this.sessions.get(options.sessionId);
      if (existing) {
        existing.lastActivityAt = Date.now();
        if (options.ws) existing.ws = options.ws;
        return existing;
      }
    }
    return this.create(options);
  }

  delete(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }

  reset(sessionId: string): Session | undefined {
    const session = this.sessions.get(sessionId);
    if (!session) return undefined;
    session.history = [];
    session.lastActivityAt = Date.now();
    return session;
  }

  list(): Session[] {
    return Array.from(this.sessions.values());
  }

  count(): number {
    return this.sessions.size;
  }

  // ---- History ----

  addMessage(sessionId: string, message: Omit<ChatMessage, "timestamp">): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    session.history.push({ ...message, timestamp: Date.now() });
    session.lastActivityAt = Date.now();

    // Trim history if too long (keep system messages + recent)
    if (session.history.length > this.maxHistoryLength) {
      const systemMessages = session.history.filter(
        (m) => m.role === "system"
      );
      const nonSystem = session.history
        .filter((m) => m.role !== "system")
        .slice(-this.maxHistoryLength + systemMessages.length);
      session.history = [...systemMessages, ...nonSystem];
    }
  }

  getHistory(sessionId: string): ChatMessage[] {
    return this.sessions.get(sessionId)?.history ?? [];
  }

  // ---- Cleanup ----

  private startCleanup(): void {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [id, session] of this.sessions) {
        if (now - session.lastActivityAt > this.sessionTtlMs) {
          this.sessions.delete(id);
        }
      }
    }, 60 * 60 * 1000); // Check every hour

    // Don't keep process alive just for cleanup
    if (this.cleanupInterval.unref) {
      this.cleanupInterval.unref();
    }
  }

  destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
  }
}
