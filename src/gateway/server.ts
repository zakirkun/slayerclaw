import { randomUUID } from "crypto";
import Fastify from "fastify";
import FastifyCors from "@fastify/cors";
import FastifyWebSocket from "@fastify/websocket";
import FastifyStatic from "@fastify/static";
import { existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import type { WebSocket } from "ws";
import type { GatewayConfig } from "../config/config.js";
import {
  encodeOutbound,
  parseInbound,
  type OutboundEvent,
} from "./protocol.js";
import { SessionManager } from "./sessions.js";
import { createLogger } from "../utils/logger.js";
import type { AgentRunner } from "../agent/agent.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_VERSION = "2026.2.25";

// ============================================================
// Gateway Server
// ============================================================

export interface GatewayServerOptions {
  config: GatewayConfig;
  agentRunner: AgentRunner;
}

export class GatewayServer {
  private app = Fastify({ logger: false });
  private sessions = new SessionManager();
  private logger = createLogger("gateway");
  private agentRunner: AgentRunner;
  private config: GatewayConfig;

  constructor(options: GatewayServerOptions) {
    this.config = options.config;
    this.agentRunner = options.agentRunner;
    this.setup();
  }

  private setup(): void {
    void this.app.register(FastifyCors, { origin: true });
    void this.app.register(FastifyWebSocket);

    // Serve Web UI static files if built
    const uiDistPath = join(__dirname, "..", "..", "ui", "dist");
    if (existsSync(uiDistPath)) {
      void this.app.register(FastifyStatic, {
        root: uiDistPath,
        prefix: "/",
      });
    }

    // REST endpoints
    this.app.get("/health", async () => ({
      status: "ok",
      version: PACKAGE_VERSION,
      sessions: this.sessions.count(),
      timestamp: new Date().toISOString(),
    }));

    this.app.get("/status", async () => ({
      gateway: "SlayerClaw",
      version: PACKAGE_VERSION,
      sessions: this.sessions.count(),
      channels: this.agentRunner.getActiveChannels(),
    }));

    // WebSocket endpoint
    this.app.register(async (fastify) => {
      fastify.get("/ws", { websocket: true }, (socket: WebSocket) => {
        this.handleWebSocketConnection(socket);
      });
    });
  }

  private handleWebSocketConnection(ws: WebSocket): void {
    const connId = randomUUID();
    this.logger.info(`WebSocket connected: ${connId}`);

    // Send status on connect
    this.send(ws, {
      type: "status",
      gateway: "SlayerClaw",
      version: PACKAGE_VERSION,
      sessions: this.sessions.count(),
    });

    ws.on("message", (raw: Buffer) => {
      const msg = parseInbound(raw.toString());
      if (!msg) {
        this.logger.warn(`Invalid message from ${connId}`);
        return;
      }

      switch (msg.type) {
        case "ping":
          this.send(ws, { type: "pong", ts: Date.now() });
          break;

        case "session.create": {
          const session = this.sessions.getOrCreate({
            sessionId: msg.sessionId,
            channel: msg.channel,
            userId: msg.userId,
            metadata: msg.metadata,
            ws,
          });
          this.send(ws, {
            type: "session.created",
            sessionId: session.id,
            channel: session.channel,
          });
          break;
        }

        case "session.reset": {
          const reset = this.sessions.reset(msg.sessionId);
          if (reset) {
            // Also reset memory summary (but keep facts + profile)
            this.agentRunner.resetMemory(msg.sessionId);
            this.send(ws, { type: "session.reset", sessionId: msg.sessionId });
          }
          break;
        }

        case "message.send": {
          void this.handleAgentMessage(ws, msg.sessionId, msg.content);
          break;
        }
      }
    });

    ws.on("close", () => {
      this.logger.info(`WebSocket disconnected: ${connId}`);
    });

    ws.on("error", (err: Error) => {
      this.logger.error(`WebSocket error ${connId}:`, err.message);
    });
  }

  private async handleAgentMessage(
    ws: WebSocket,
    sessionId: string,
    content: string
  ): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      this.send(ws, {
        type: "message.error",
        sessionId,
        error: "Session not found. Create a session first.",
      });
      return;
    }

    // Pre-process: RAG detection + user profile update
    const { documentAdded, documentName } = await this.agentRunner.preprocessMessage(sessionId, content);

    // Add user message to history
    this.sessions.addMessage(sessionId, { role: "user", content });

    const messageId = randomUUID();
    this.send(ws, { type: "message.start", sessionId, messageId });

    // Notify about auto-detected document
    if (documentAdded && documentName) {
      const notice = `📄 *Document detected and indexed: "${documentName}"*\n\n`;
      this.send(ws, { type: "message.delta", sessionId, messageId, content: notice });
    }

    try {
      let fullContent = documentAdded && documentName
        ? `📄 *Document detected and indexed: "${documentName}"*\n\n`
        : "";

      await this.agentRunner.runStreaming({
        sessionId,
        userMessage: content,
        history: this.sessions.getHistory(sessionId),
        onDelta: (delta) => {
          fullContent += delta;
          this.send(ws, { type: "message.delta", sessionId, messageId, content: delta });
        },
        onDone: (usage) => {
          this.sessions.addMessage(sessionId, { role: "assistant", content: fullContent });
          this.send(ws, { type: "message.done", sessionId, messageId, content: fullContent, usage });
        },
        onError: (err) => {
          this.send(ws, {
            type: "message.error",
            sessionId,
            error: (err as { toUserMessage?: () => string }).toUserMessage?.() ?? err.message,
          });
        },
      });
    } catch (err) {
      this.logger.error("Agent error:", err);
      const userMsg = (err as { toUserMessage?: () => string }).toUserMessage?.()
        ?? (err instanceof Error ? err.message : "Terjadi kesalahan saat memproses pesan.");
      this.send(ws, { type: "message.error", sessionId, error: userMsg });
    }
  }

  private send(ws: WebSocket, event: OutboundEvent): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(encodeOutbound(event));
    }
  }

  // ---- Public API for channel adapters ----

  getSessions(): SessionManager {
    return this.sessions;
  }

  async runAgentForChannel(
    sessionId: string,
    content: string,
    channel: string,
    onChunk?: (delta: string) => void
  ): Promise<string> {
    this.sessions.getOrCreate({ sessionId, channel });

    // Pre-process for RAG + profile
    await this.agentRunner.preprocessMessage(sessionId, content);
    this.sessions.addMessage(sessionId, { role: "user", content });

    let fullContent = "";

    await this.agentRunner.runStreaming({
      sessionId,
      userMessage: content,
      history: this.sessions.getHistory(sessionId),
      onDelta: (delta) => {
        fullContent += delta;
        onChunk?.(delta);
      },
      onDone: () => {
        this.sessions.addMessage(sessionId, {
          role: "assistant",
          content: fullContent,
        });
      },
      onError: (err) => {
        const userMsg = (err as { toUserMessage?: () => string }).toUserMessage?.() ?? err.message;
        fullContent = userMsg;
      },
    });

    // Guard: never return empty string to channels
    return fullContent.trim() || "⚔️ (Tidak ada respons dari AI. Coba lagi.)";
  }

  // ---- Lifecycle ----

  async start(): Promise<void> {
    const { host, port } = this.config;
    await this.app.listen({ host, port });
    this.logger.info(`Gateway listening on http://${host}:${port}`);
    this.logger.info(`WebSocket endpoint: ws://${host}:${port}/ws`);
    this.logger.info(`Health check: http://${host}:${port}/health`);
  }

  async stop(): Promise<void> {
    this.sessions.destroy();
    await this.app.close();
  }
}
