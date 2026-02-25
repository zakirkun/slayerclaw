import { tool } from "ai";
import { z } from "zod";
import { createLogger } from "../../utils/logger.js";

const logger = createLogger("tools:ftp");

// ============================================================
// FTP / FTPS Tools (basic-ftp)
// ============================================================

import type { Client as FtpClient } from "basic-ftp";

interface FtpConnection {
  client: FtpClient;
  host: string;
  username: string;
  connectedAt: number;
}

const ftpConnections = new Map<string, FtpConnection>();

async function getBasicFtp(): Promise<typeof import("basic-ftp")> {
  try {
    return await import("basic-ftp");
  } catch {
    throw new Error("basic-ftp is not installed. Run: pnpm add basic-ftp");
  }
}

// ============================================================
// Tool Definitions
// ============================================================

export const ftpConnectTool = tool({
  description:
    "Connect to an FTP or FTPS server. Returns a connection ID for use with other FTP tools.",
  parameters: z.object({
    connectionId: z
      .string()
      .default("default")
      .describe("A unique name for this FTP connection, e.g. 'my-server'"),
    host: z.string().describe("FTP server hostname or IP"),
    port: z.number().default(21).describe("FTP port (default: 21)"),
    username: z.string().describe("FTP username"),
    password: z.string().describe("FTP password"),
    secure: z
      .boolean()
      .default(false)
      .describe("Use FTPS (FTP over TLS). Set true for secure connections."),
    passive: z
      .boolean()
      .default(true)
      .describe("Use passive mode (recommended for most firewalls)"),
  }),
  execute: async ({ connectionId, host, port, username, password, secure, passive }) => {
    try {
      if (ftpConnections.has(connectionId)) {
        const existing = ftpConnections.get(connectionId)!;
        return {
          success: true,
          connectionId,
          message: `Already connected to ${existing.username}@${existing.host}`,
        };
      }

      const { Client } = await getBasicFtp();
      const client = new Client(30_000);
      client.ftp.verbose = false;

      logger.info(`FTP connecting to ${username}@${host}:${port} (id: ${connectionId})`);

      await client.access({
        host,
        port,
        user: username,
        password,
        secure,
      });

      if (passive) {
        client.ftp.socket.setKeepAlive(true);
      }

      ftpConnections.set(connectionId, {
        client,
        host,
        username,
        connectedAt: Date.now(),
      });

      logger.info(`FTP connected: ${connectionId} → ${username}@${host}`);
      return {
        success: true,
        connectionId,
        message: `Connected to FTP ${username}@${host}:${port}`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, connectionId, message: msg };
    }
  },
});

export const ftpListTool = tool({
  description: "List files and directories in an FTP server path.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("FTP connection ID"),
    path: z.string().default("/").describe("Remote path to list, e.g. '/public_html'"),
  }),
  execute: async ({ connectionId, path }) => {
    const conn = ftpConnections.get(connectionId);
    if (!conn) {
      return {
        success: false,
        entries: [],
        error: `FTP connection '${connectionId}' not found. Use ftpConnect first.`,
      };
    }

    try {
      const list = await conn.client.list(path);
      const entries = list.map((item) => ({
        name: item.name,
        type: item.type === 2 ? "directory" : "file",
        size: item.size,
        modified: item.modifiedAt?.toISOString() ?? null,
        permissions: item.permissions?.toString() ?? null,
      }));

      return {
        success: true,
        path,
        entries,
        count: entries.length,
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, entries: [], error: msg };
    }
  },
});

export const ftpDownloadTool = tool({
  description: "Download a text file from an FTP server and return its content.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("FTP connection ID"),
    remotePath: z
      .string()
      .describe("Full remote file path, e.g. '/public_html/index.html'"),
    maxBytes: z
      .number()
      .default(100000)
      .describe("Maximum bytes to read (default 100000 = 100KB)"),
    encoding: z
      .enum(["utf-8", "latin1", "ascii"])
      .default("utf-8")
      .describe("File text encoding"),
  }),
  execute: async ({ connectionId, remotePath, maxBytes, encoding }) => {
    const conn = ftpConnections.get(connectionId);
    if (!conn) {
      return { success: false, content: null, error: `FTP '${connectionId}' not found.` };
    }

    try {
      const { Writable } = await import("stream");
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let limited = false;

      const writable = new Writable({
        write(chunk: Buffer, _enc, cb) {
          if (totalBytes < maxBytes) {
            const remaining = maxBytes - totalBytes;
            chunks.push(chunk.slice(0, remaining));
            totalBytes += Math.min(chunk.length, remaining);
            if (totalBytes >= maxBytes) limited = true;
          }
          cb();
        },
      });

      await conn.client.downloadTo(writable, remotePath);

      const content = Buffer.concat(chunks).toString(encoding);
      return {
        success: true,
        remotePath,
        content,
        bytes: totalBytes,
        truncated: limited,
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, content: null, error: msg };
    }
  },
});

export const ftpUploadTool = tool({
  description: "Upload text content as a file to an FTP server.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("FTP connection ID"),
    remotePath: z
      .string()
      .describe("Full remote destination path, e.g. '/public_html/index.html'"),
    content: z.string().describe("File content to upload"),
    encoding: z
      .enum(["utf-8", "latin1", "ascii"])
      .default("utf-8")
      .describe("Text encoding"),
  }),
  execute: async ({ connectionId, remotePath, content, encoding }) => {
    const conn = ftpConnections.get(connectionId);
    if (!conn) {
      return { success: false, error: `FTP '${connectionId}' not found.` };
    }

    try {
      const { Readable } = await import("stream");
      const buffer = Buffer.from(content, encoding);
      const readable = Readable.from([buffer]);

      await conn.client.uploadFrom(readable, remotePath);

      return {
        success: true,
        remotePath,
        bytes: buffer.length,
        message: `Uploaded ${buffer.length} bytes to ${remotePath}`,
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    }
  },
});

export const ftpDeleteTool = tool({
  description: "Delete a file on an FTP server.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("FTP connection ID"),
    remotePath: z.string().describe("Full remote path of file to delete"),
  }),
  execute: async ({ connectionId, remotePath }) => {
    const conn = ftpConnections.get(connectionId);
    if (!conn) return { success: false, error: `FTP '${connectionId}' not found.` };

    try {
      await conn.client.remove(remotePath);
      return { success: true, remotePath, message: `Deleted ${remotePath}`, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    }
  },
});

export const ftpMkdirTool = tool({
  description: "Create a directory on an FTP server.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("FTP connection ID"),
    remotePath: z.string().describe("Directory path to create"),
    recursive: z.boolean().default(true).describe("Create parent directories if needed"),
  }),
  execute: async ({ connectionId, remotePath, recursive }) => {
    const conn = ftpConnections.get(connectionId);
    if (!conn) return { success: false, error: `FTP '${connectionId}' not found.` };

    try {
      await conn.client.ensureDir(remotePath);
      if (!recursive) {
        await conn.client.cd("/");
      }
      return { success: true, remotePath, message: `Directory created: ${remotePath}`, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    }
  },
});

export const ftpRenameTool = tool({
  description: "Rename or move a file/directory on an FTP server.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("FTP connection ID"),
    oldPath: z.string().describe("Current remote path"),
    newPath: z.string().describe("New remote path"),
  }),
  execute: async ({ connectionId, oldPath, newPath }) => {
    const conn = ftpConnections.get(connectionId);
    if (!conn) return { success: false, error: `FTP '${connectionId}' not found.` };

    try {
      await conn.client.rename(oldPath, newPath);
      return {
        success: true,
        message: `Renamed ${oldPath} → ${newPath}`,
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    }
  },
});

export const ftpDisconnectTool = tool({
  description: "Close an FTP connection.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("FTP connection ID to close"),
  }),
  execute: async ({ connectionId }) => {
    const conn = ftpConnections.get(connectionId);
    if (!conn) return { success: false, message: `No FTP connection '${connectionId}'` };

    conn.client.close();
    ftpConnections.delete(connectionId);
    logger.info(`FTP disconnected: ${connectionId}`);
    return { success: true, message: `FTP connection '${connectionId}' closed.` };
  },
});

export const ftpListConnectionsTool = tool({
  description: "List all active FTP connections.",
  parameters: z.object({}),
  execute: async () => {
    const connections = Array.from(ftpConnections.entries()).map(([id, conn]) => ({
      id,
      host: conn.host,
      username: conn.username,
      connectedAt: new Date(conn.connectedAt).toISOString(),
    }));
    return { count: connections.length, connections };
  },
});

export const ftpTools = {
  ftpConnect: ftpConnectTool,
  ftpList: ftpListTool,
  ftpDownload: ftpDownloadTool,
  ftpUpload: ftpUploadTool,
  ftpDelete: ftpDeleteTool,
  ftpMkdir: ftpMkdirTool,
  ftpRename: ftpRenameTool,
  ftpDisconnect: ftpDisconnectTool,
  ftpListConnections: ftpListConnectionsTool,
} as const;
