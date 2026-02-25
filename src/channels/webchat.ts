/**
 * WebChat channel is built into the Gateway server itself.
 * This module provides the WebChat manager that tracks active webchat clients
 * and provides utilities for broadcasting messages.
 *
 * WebSocket endpoint: ws://host:port/ws
 * Web UI served at: http://host:port/
 */

import { createLogger } from "../utils/logger.js";
import type { GatewayServer } from "../gateway/server.js";

const logger = createLogger("webchat");

// ============================================================
// WebChat Channel
// ============================================================

export class WebChatChannel {
  private gateway: GatewayServer;
  private gatewayPort: number;
  private gatewayHost: string;

  constructor(
    gateway: GatewayServer,
    options: { port: number; host: string }
  ) {
    this.gateway = gateway;
    this.gatewayPort = options.port;
    this.gatewayHost = options.host;
  }

  async start(): Promise<void> {
    logger.info(
      `WebChat ready at http://${this.gatewayHost}:${this.gatewayPort}`
    );
    logger.info(
      `WebSocket endpoint: ws://${this.gatewayHost}:${this.gatewayPort}/ws`
    );
  }

  getWebSocketUrl(): string {
    return `ws://${this.gatewayHost}:${this.gatewayPort}/ws`;
  }

  getWebUrl(): string {
    return `http://${this.gatewayHost}:${this.gatewayPort}`;
  }

  async stop(): Promise<void> {
    logger.info("WebChat channel stopped.");
  }
}
