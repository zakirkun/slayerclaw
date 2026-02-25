import { tool } from "ai";
import { z } from "zod";
import { createLogger } from "../../utils/logger.js";

const logger = createLogger("tools:ssh");

// ============================================================
// SSH Tools
// ============================================================

// Connection pool: connectionId → SSH Client
import type { Client as SshClient } from "ssh2";

interface SshConnection {
  client: SshClient;
  host: string;
  username: string;
  connectedAt: number;
}

const sshConnections = new Map<string, SshConnection>();

async function getSsh2(): Promise<typeof import("ssh2")> {
  try {
    return await import("ssh2");
  } catch {
    throw new Error("ssh2 is not installed. Run: pnpm add ssh2");
  }
}

function connectSsh(opts: {
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
}): Promise<SshClient> {
  return new Promise(async (resolve, reject) => {
    const { Client } = await getSsh2();
    const client = new Client();

    client.on("ready", () => resolve(client));
    client.on("error", (err) => reject(err));

    const config: Parameters<typeof client.connect>[0] = {
      host: opts.host,
      port: opts.port,
      username: opts.username,
      readyTimeout: 20_000,
    };

    if (opts.privateKey) {
      config.privateKey = opts.privateKey;
      if (opts.passphrase) config.passphrase = opts.passphrase;
    } else if (opts.password) {
      config.password = opts.password;
    }

    client.connect(config);
  });
}

function execCommand(client: SshClient, command: string): Promise<{
  stdout: string;
  stderr: string;
  code: number | null;
}> {
  return new Promise((resolve, reject) => {
    client.exec(command, (err, stream) => {
      if (err) return reject(err);

      let stdout = "";
      let stderr = "";

      stream.on("data", (data: Buffer) => { stdout += data.toString(); });
      stream.stderr.on("data", (data: Buffer) => { stderr += data.toString(); });
      stream.on("close", (code: number | null) => {
        resolve({ stdout, stderr, code });
      });
      stream.on("error", reject);
    });
  });
}

// ============================================================
// Tool Definitions
// ============================================================

export const sshConnectTool = tool({
  description:
    "Connect to a remote server via SSH. Returns a connection ID to use with other SSH tools.",
  parameters: z.object({
    connectionId: z
      .string()
      .default("default")
      .describe("A unique name for this SSH connection, e.g. 'prod-server', 'dev'"),
    host: z.string().describe("SSH server hostname or IP address"),
    port: z.number().default(22).describe("SSH port (default: 22)"),
    username: z.string().describe("SSH username"),
    password: z
      .string()
      .optional()
      .describe("SSH password (use either password or privateKey)"),
    privateKey: z
      .string()
      .optional()
      .describe("Private key content (PEM format). Use instead of password for key-based auth."),
    passphrase: z
      .string()
      .optional()
      .describe("Passphrase for encrypted private key"),
  }),
  execute: async ({ connectionId, host, port, username, password, privateKey, passphrase }) => {
    try {
      if (sshConnections.has(connectionId)) {
        const existing = sshConnections.get(connectionId)!;
        return {
          success: true,
          connectionId,
          message: `Already connected to ${existing.username}@${existing.host}`,
        };
      }

      logger.info(`SSH connecting to ${username}@${host}:${port} (id: ${connectionId})`);
      const client = await connectSsh({ host, port, username, password, privateKey, passphrase });

      sshConnections.set(connectionId, { client, host, username, connectedAt: Date.now() });
      logger.info(`SSH connected: ${connectionId} → ${username}@${host}`);

      return {
        success: true,
        connectionId,
        message: `Connected to ${username}@${host}:${port}`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, connectionId, message: msg };
    }
  },
});

export const sshExecTool = tool({
  description:
    "Execute a command on a connected SSH server. Returns stdout, stderr, and exit code.",
  parameters: z.object({
    connectionId: z
      .string()
      .default("default")
      .describe("SSH connection ID (from sshConnect)"),
    command: z.string().describe("Shell command to execute on the remote server"),
    maxOutputBytes: z
      .number()
      .default(10000)
      .describe("Maximum output size in bytes (default 10000)"),
  }),
  execute: async ({ connectionId, command, maxOutputBytes }) => {
    const conn = sshConnections.get(connectionId);
    if (!conn) {
      return {
        success: false,
        stdout: "",
        stderr: "",
        code: null,
        error: `SSH connection '${connectionId}' not found. Use sshConnect first.`,
      };
    }

    try {
      logger.debug(`SSH exec [${connectionId}]: ${command}`);
      const result = await execCommand(conn.client, command);

      const stdout = result.stdout.slice(0, maxOutputBytes);
      const stderr = result.stderr.slice(0, maxOutputBytes);

      return {
        success: true,
        connectionId,
        command,
        stdout,
        stderr,
        code: result.code,
        truncated: result.stdout.length > maxOutputBytes,
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, stdout: "", stderr: "", code: null, error: msg };
    }
  },
});

export const sshSftpReadTool = tool({
  description: "Read a file from a remote server via SFTP.",
  parameters: z.object({
    connectionId: z
      .string()
      .default("default")
      .describe("SSH connection ID"),
    remotePath: z.string().describe("Full path to the remote file, e.g. '/etc/nginx/nginx.conf'"),
    maxBytes: z
      .number()
      .default(50000)
      .describe("Maximum bytes to read (default 50000)"),
  }),
  execute: async ({ connectionId, remotePath, maxBytes }) => {
    const conn = sshConnections.get(connectionId);
    if (!conn) {
      return { success: false, content: null, error: `SSH connection '${connectionId}' not found.` };
    }

    return new Promise((resolve) => {
      conn.client.sftp((err, sftp) => {
        if (err) {
          resolve({ success: false, content: null, error: err.message });
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const stream = sftp.createReadStream(remotePath);

        stream.on("data", (chunk: Buffer) => {
          const remaining = maxBytes - totalBytes;
          if (remaining <= 0) { stream.destroy(); return; }
          const slice = chunk.slice(0, remaining);
          chunks.push(slice);
          totalBytes += slice.length;
        });

        stream.on("end", () => {
          const content = Buffer.concat(chunks).toString("utf-8");
          resolve({
            success: true,
            remotePath,
            content,
            bytes: totalBytes,
            truncated: totalBytes >= maxBytes,
            error: null,
          });
        });

        stream.on("error", (e: Error) => {
          resolve({ success: false, content: null, error: e.message });
        });
      });
    });
  },
});

export const sshSftpWriteTool = tool({
  description: "Write content to a file on a remote server via SFTP.",
  parameters: z.object({
    connectionId: z
      .string()
      .default("default")
      .describe("SSH connection ID"),
    remotePath: z.string().describe("Full remote file path, e.g. '/tmp/deploy.sh'"),
    content: z.string().describe("File content to write"),
  }),
  execute: async ({ connectionId, remotePath, content }) => {
    const conn = sshConnections.get(connectionId);
    if (!conn) {
      return { success: false, error: `SSH connection '${connectionId}' not found.` };
    }

    return new Promise((resolve) => {
      conn.client.sftp((err, sftp) => {
        if (err) {
          resolve({ success: false, error: err.message });
          return;
        }

        const stream = sftp.createWriteStream(remotePath);
        stream.on("close", () => {
          resolve({ success: true, remotePath, bytes: Buffer.byteLength(content), error: null });
        });
        stream.on("error", (e: Error) => {
          resolve({ success: false, error: e.message });
        });
        stream.end(content, "utf-8");
      });
    });
  },
});

export const sshSftpListTool = tool({
  description: "List files and directories in a remote path via SFTP.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("SSH connection ID"),
    remotePath: z.string().default(".").describe("Remote directory path to list"),
  }),
  execute: async ({ connectionId, remotePath }) => {
    const conn = sshConnections.get(connectionId);
    if (!conn) {
      return { success: false, entries: [], error: `SSH connection '${connectionId}' not found.` };
    }

    return new Promise((resolve) => {
      conn.client.sftp((err, sftp) => {
        if (err) { resolve({ success: false, entries: [], error: err.message }); return; }

        sftp.readdir(remotePath, (e, list) => {
          if (e) { resolve({ success: false, entries: [], error: e.message }); return; }

          const entries = list.map((item) => ({
            name: item.filename,
            type: item.attrs.isDirectory() ? "directory" : "file",
            size: item.attrs.size,
            modified: new Date(item.attrs.mtime * 1000).toISOString(),
          }));

          resolve({ success: true, remotePath, entries, count: entries.length, error: null });
        });
      });
    });
  },
});

export const sshDisconnectTool = tool({
  description: "Close an SSH connection.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("SSH connection ID to close"),
  }),
  execute: async ({ connectionId }) => {
    const conn = sshConnections.get(connectionId);
    if (!conn) {
      return { success: false, message: `No SSH connection '${connectionId}'` };
    }

    conn.client.end();
    sshConnections.delete(connectionId);
    logger.info(`SSH disconnected: ${connectionId}`);
    return { success: true, message: `SSH connection '${connectionId}' closed.` };
  },
});

export const sshListConnectionsTool = tool({
  description: "List all active SSH connections.",
  parameters: z.object({}),
  execute: async () => {
    const connections = Array.from(sshConnections.entries()).map(([id, conn]) => ({
      id,
      host: conn.host,
      username: conn.username,
      connectedAt: new Date(conn.connectedAt).toISOString(),
    }));
    return { count: connections.length, connections };
  },
});

export const sshTools = {
  sshConnect: sshConnectTool,
  sshExec: sshExecTool,
  sshSftpRead: sshSftpReadTool,
  sshSftpWrite: sshSftpWriteTool,
  sshSftpList: sshSftpListTool,
  sshDisconnect: sshDisconnectTool,
  sshListConnections: sshListConnectionsTool,
} as const;
