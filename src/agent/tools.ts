// Re-export everything from the new tools directory structure.
// This file is kept for backward compatibility.

export {
  baseTools as builtinTools,
  allStaticTools,
  buildToolSet,
  createBrowserTools,
  mcpTools,
  sshTools,
  ftpTools,
  imapTools,
} from "./tools/index.js";

export type { StaticToolName as ToolName } from "./tools/index.js";
