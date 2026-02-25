import { tool } from "ai";
import { z } from "zod";
import { createLogger } from "../../utils/logger.js";

const logger = createLogger("tools:mcp");

// ============================================================
// MCP (Model Context Protocol) Tools
// ============================================================
// Uses Vercel AI SDK's experimental MCP client to connect to
// MCP servers and expose their tools dynamically.

interface McpClientEntry {
  client: Awaited<ReturnType<typeof createMcpClient>>;
  serverName: string;
  connectedAt: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type McpToolsMap = Record<string, any>;

// Global MCP connections map (serverName → client)
const mcpConnections = new Map<string, McpClientEntry>();
// Cached tools per server
const mcpToolsCache = new Map<string, McpToolsMap>();

async function createMcpClient(transport: {
  type: "stdio";
  command: string;
  args: string[];
  env?: Record<string, string>;
} | {
  type: "sse";
  url: string;
  headers?: Record<string, string>;
}) {
  const { experimental_createMCPClient: createMCPClient } = await import("ai");

  if (transport.type === "stdio") {
    const { Experimental_StdioMCPTransport: StdioMCPTransport } = await import("ai/mcp-stdio");
    return createMCPClient({
      transport: new StdioMCPTransport({
        command: transport.command,
        args: transport.args,
        env: transport.env,
      }),
    });
  } else {
    return createMCPClient({
      transport: {
        type: "sse",
        url: transport.url,
        headers: transport.headers,
      },
    });
  }
}

// ============================================================
// MCP Tool Definitions
// ============================================================

export const mcpConnectStdioTool = tool({
  description:
    "Connect to an MCP (Model Context Protocol) server via stdio (subprocess). After connecting, you can use mcpListTools and mcpCallTool.",
  parameters: z.object({
    serverName: z
      .string()
      .describe("A unique name to identify this MCP server connection, e.g. 'filesystem', 'github'"),
    command: z
      .string()
      .describe("Command to launch the MCP server, e.g. 'npx', 'node'"),
    args: z
      .array(z.string())
      .describe("Arguments for the command, e.g. ['-y', '@modelcontextprotocol/server-filesystem', '/path']"),
    env: z
      .record(z.string())
      .optional()
      .describe("Optional environment variables to pass to the server process"),
  }),
  execute: async ({ serverName, command, args, env }) => {
    try {
      if (mcpConnections.has(serverName)) {
        return { success: true, serverName, message: `Already connected to '${serverName}'` };
      }

      logger.info(`Connecting to MCP server '${serverName}' via stdio: ${command} ${args.join(" ")}`);

      const client = await createMcpClient({
        type: "stdio",
        command,
        args,
        env,
      });

      mcpConnections.set(serverName, { client, serverName, connectedAt: Date.now() });

      // Pre-fetch tools and cache them
      const tools = await client.tools() as McpToolsMap;
      mcpToolsCache.set(serverName, tools);
      const toolNames = Object.keys(tools);

      logger.info(`MCP '${serverName}': ${toolNames.length} tools available`);

      return {
        success: true,
        serverName,
        toolCount: toolNames.length,
        tools: toolNames,
        message: `Connected to MCP server '${serverName}'`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`MCP connect failed for '${serverName}':`, msg);
      return { success: false, serverName, toolCount: 0, tools: [], message: msg };
    }
  },
});

export const mcpConnectSseTool = tool({
  description:
    "Connect to an MCP (Model Context Protocol) server via SSE (HTTP). Use for remote MCP servers.",
  parameters: z.object({
    serverName: z
      .string()
      .describe("Unique name for this MCP server, e.g. 'remote-tools'"),
    url: z
      .string()
      .describe("SSE endpoint URL, e.g. 'http://localhost:3001/sse'"),
    headers: z
      .record(z.string())
      .optional()
      .describe("Optional HTTP headers, e.g. for authentication"),
  }),
  execute: async ({ serverName, url, headers }) => {
    try {
      if (mcpConnections.has(serverName)) {
        return { success: true, serverName, message: `Already connected to '${serverName}'` };
      }

      logger.info(`Connecting to MCP server '${serverName}' via SSE: ${url}`);

      const client = await createMcpClient({ type: "sse", url, headers });
      mcpConnections.set(serverName, { client, serverName, connectedAt: Date.now() });

      const tools = await client.tools() as McpToolsMap;
      mcpToolsCache.set(serverName, tools);
      const toolNames = Object.keys(tools);

      return {
        success: true,
        serverName,
        toolCount: toolNames.length,
        tools: toolNames,
        message: `Connected to MCP server '${serverName}' via SSE`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, serverName, toolCount: 0, tools: [], message: msg };
    }
  },
});

export const mcpListToolsTool = tool({
  description:
    "List all available tools from a connected MCP server, including their names and descriptions.",
  parameters: z.object({
    serverName: z
      .string()
      .optional()
      .describe("Name of the MCP server. If omitted, lists tools from all connected servers."),
  }),
  execute: async ({ serverName }) => {
    if (mcpConnections.size === 0) {
      return {
        success: false,
        servers: [],
        message: "No MCP servers connected. Use mcpConnectStdio or mcpConnectSse first.",
      };
    }

    const targets = serverName
      ? (mcpConnections.has(serverName) ? [serverName] : [])
      : Array.from(mcpConnections.keys());

    const result = [];

    for (const name of targets) {
      const entry = mcpConnections.get(name);
      if (!entry) continue;

      try {
        const tools = await entry.client.tools() as McpToolsMap;
        mcpToolsCache.set(name, tools);
        result.push({
          serverName: name,
          tools: Object.entries(tools).map(([toolName, toolDef]) => ({
            name: toolName,
            description: (toolDef as { description?: string }).description ?? "(no description)",
          })),
        });
      } catch (err) {
        result.push({ serverName: name, tools: [], error: String(err) });
      }
    }

    return { success: true, servers: result };
  },
});

export const mcpCallToolTool = tool({
  description:
    "Call a specific tool on a connected MCP server with given arguments.",
  parameters: z.object({
    serverName: z
      .string()
      .describe("Name of the connected MCP server to call the tool on"),
    toolName: z
      .string()
      .describe("Name of the tool to call (get from mcpListTools)"),
    args: z
      .record(z.unknown())
      .default({})
      .describe("Arguments to pass to the tool as a JSON object"),
  }),
  execute: async ({ serverName, toolName, args }) => {
    const entry = mcpConnections.get(serverName);
    if (!entry) {
      return {
        success: false,
        result: null,
        error: `MCP server '${serverName}' not connected. Use mcpConnectStdio first.`,
      };
    }

    try {
      logger.debug(`MCP call: ${serverName}.${toolName}(${JSON.stringify(args)})`);

      const tools = mcpToolsCache.get(serverName) ?? await entry.client.tools() as McpToolsMap;
      mcpToolsCache.set(serverName, tools);

      const toolFn = tools[toolName] as { execute?: (args: Record<string, unknown>) => Promise<unknown> } | undefined;
      if (!toolFn) {
        const available = Object.keys(tools).join(", ");
        return {
          success: false,
          result: null,
          error: `Tool '${toolName}' not found. Available: ${available}`,
        };
      }

      const result = await toolFn.execute?.(args as Record<string, unknown>);
      return { success: true, result, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`MCP call failed ${serverName}.${toolName}:`, msg);
      return { success: false, result: null, error: msg };
    }
  },
});

export const mcpDisconnectTool = tool({
  description: "Disconnect from an MCP server and free resources.",
  parameters: z.object({
    serverName: z.string().describe("Name of the MCP server to disconnect from"),
  }),
  execute: async ({ serverName }) => {
    const entry = mcpConnections.get(serverName);
    if (!entry) {
      return { success: false, message: `No connection to '${serverName}'` };
    }

    try {
      await entry.client.close();
      mcpConnections.delete(serverName);
      mcpToolsCache.delete(serverName);
      logger.info(`Disconnected from MCP server '${serverName}'`);
      return { success: true, message: `Disconnected from '${serverName}'` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, message: msg };
    }
  },
});

export const mcpListServersTool = tool({
  description: "List all currently connected MCP servers.",
  parameters: z.object({}),
  execute: async () => {
    const servers = Array.from(mcpConnections.entries()).map(([name, entry]) => ({
      name,
      connectedAt: new Date(entry.connectedAt).toISOString(),
      toolCount: mcpToolsCache.get(name)
        ? Object.keys(mcpToolsCache.get(name)!).length
        : "unknown",
    }));
    return { count: servers.length, servers };
  },
});

export const mcpTools = {
  mcpConnectStdio: mcpConnectStdioTool,
  mcpConnectSse: mcpConnectSseTool,
  mcpListTools: mcpListToolsTool,
  mcpCallTool: mcpCallToolTool,
  mcpDisconnect: mcpDisconnectTool,
  mcpListServers: mcpListServersTool,
} as const;

// ---- Export active connections for agent to merge dynamic MCP tools ----
export function getActiveMcpTools(): McpToolsMap {
  const result: McpToolsMap = {};
  for (const [, cached] of mcpToolsCache) {
    Object.assign(result, cached);
  }
  return result;
}
