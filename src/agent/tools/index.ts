// ============================================================
// SlayerClaw Tool Registry
// ============================================================

export { baseTools } from "./base.js";
export { mcpTools, getActiveMcpTools } from "./mcp.js";
export { sshTools } from "./ssh.js";
export { ftpTools } from "./ftp.js";
export { imapTools } from "./imap.js";
export { createBrowserTools } from "./browser.js";
export { createMemoryTools, registerRagEngine } from "./memory.js";

import { baseTools } from "./base.js";
import { mcpTools } from "./mcp.js";
import { sshTools } from "./ssh.js";
import { ftpTools } from "./ftp.js";
import { imapTools } from "./imap.js";
import { createBrowserTools } from "./browser.js";
import { createMemoryTools } from "./memory.js";
import type { MemoryManager } from "../memory.js";

// ---- Static tools (not session-dependent) ----
export const allStaticTools = {
  ...baseTools,
  ...mcpTools,
  ...sshTools,
  ...ftpTools,
  ...imapTools,
} as const;

export type StaticToolName = keyof typeof allStaticTools;

// ---- Build full tool set for a given session (including session-scoped tools) ----
export function buildToolSet(sessionId: string, memoryManager?: MemoryManager) {
  return {
    ...allStaticTools,
    ...createBrowserTools(sessionId),
    ...(memoryManager ? createMemoryTools(sessionId, memoryManager) : {}),
  };
}
