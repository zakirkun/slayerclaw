import { tool } from "ai";
import { z } from "zod";
import { createLogger } from "../../utils/logger.js";

const logger = createLogger("tools:imap");

// ============================================================
// IMAP / SMTP (Email) Tools
// ============================================================
// IMAP reading: imapflow
// SMTP sending: nodemailer

import type { ImapFlow } from "imapflow";

interface ImapConnection {
  client: ImapFlow;
  host: string;
  username: string;
  connectedAt: number;
}

const imapConnections = new Map<string, ImapConnection>();

async function getImapFlow(): Promise<typeof import("imapflow")> {
  try {
    return await import("imapflow");
  } catch {
    throw new Error("imapflow is not installed. Run: pnpm add imapflow");
  }
}

async function getNodemailer(): Promise<typeof import("nodemailer")> {
  try {
    return await import("nodemailer");
  } catch {
    throw new Error("nodemailer is not installed. Run: pnpm add nodemailer");
  }
}

// ============================================================
// IMAP Tools
// ============================================================

export const imapConnectTool = tool({
  description:
    "Connect to an IMAP email server. Returns a connection ID for use with other IMAP tools.",
  parameters: z.object({
    connectionId: z
      .string()
      .default("default")
      .describe("Unique name for this IMAP connection, e.g. 'gmail', 'work-email'"),
    host: z.string().describe("IMAP server hostname, e.g. 'imap.gmail.com', 'outlook.office365.com'"),
    port: z.number().default(993).describe("IMAP port (default: 993 for TLS, 143 for STARTTLS)"),
    username: z.string().describe("Email address / IMAP username"),
    password: z
      .string()
      .describe("IMAP password or App Password (for Gmail, use App Password)"),
    tls: z
      .boolean()
      .default(true)
      .describe("Use TLS (recommended, default: true)"),
    rejectUnauthorized: z
      .boolean()
      .default(true)
      .describe("Reject invalid TLS certificates (set false for self-signed certs)"),
  }),
  execute: async ({ connectionId, host, port, username, password, tls, rejectUnauthorized }) => {
    try {
      if (imapConnections.has(connectionId)) {
        return {
          success: true,
          connectionId,
          message: `Already connected as ${username}@${host}`,
        };
      }

      const { ImapFlow } = await getImapFlow();

      const client = new ImapFlow({
        host,
        port,
        secure: tls,
        auth: { user: username, pass: password },
        tls: { rejectUnauthorized },
        logger: false,
      });

      logger.info(`IMAP connecting to ${username}@${host}:${port} (id: ${connectionId})`);
      await client.connect();

      imapConnections.set(connectionId, { client, host, username, connectedAt: Date.now() });
      logger.info(`IMAP connected: ${connectionId}`);

      return {
        success: true,
        connectionId,
        message: `Connected to IMAP as ${username}@${host}`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, connectionId, message: msg };
    }
  },
});

export const imapListMailboxesTool = tool({
  description: "List all mailboxes/folders in the connected IMAP account.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("IMAP connection ID"),
  }),
  execute: async ({ connectionId }) => {
    const conn = imapConnections.get(connectionId);
    if (!conn) {
      return {
        success: false,
        mailboxes: [],
        error: `IMAP connection '${connectionId}' not found. Use imapConnect first.`,
      };
    }

    try {
      const rawList = await conn.client.list();
      const mailboxes = rawList.map((mailbox) => ({
        path: mailbox.path,
        name: mailbox.name,
        delimiter: mailbox.delimiter,
        flags: [...(mailbox.flags ?? [])],
      }));
      return { success: true, count: mailboxes.length, mailboxes, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, mailboxes: [], error: msg };
    }
  },
});

export const imapSearchEmailsTool = tool({
  description:
    "Search emails in an IMAP mailbox by various criteria. Returns message summaries.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("IMAP connection ID"),
    mailbox: z.string().default("INBOX").describe("Mailbox to search in"),
    from: z.string().optional().describe("Filter by sender email address"),
    subject: z.string().optional().describe("Filter by subject (partial match)"),
    since: z
      .string()
      .optional()
      .describe("ISO date string — only messages newer than this, e.g. '2024-01-01'"),
    before: z
      .string()
      .optional()
      .describe("ISO date string — only messages older than this"),
    unseen: z.boolean().optional().describe("Only unseen/unread messages"),
    limit: z.number().default(20).describe("Maximum number of messages to return"),
  }),
  execute: async ({
    connectionId, mailbox, from, subject, since, before, unseen, limit,
  }) => {
    const conn = imapConnections.get(connectionId);
    if (!conn) {
      return { success: false, messages: [], error: `IMAP '${connectionId}' not found.` };
    }

    try {
      const lock = await conn.client.getMailboxLock(mailbox);
      try {
        const searchQuery: Record<string, unknown> = {};
        if (from) searchQuery.from = from;
        if (subject) searchQuery.subject = subject;
        if (since) searchQuery.since = new Date(since);
        if (before) searchQuery.before = new Date(before);
        if (unseen) searchQuery.seen = false;

        const messages = [];
        let count = 0;

        for await (const msg of conn.client.fetch(searchQuery, {
          envelope: true,
          flags: true,
          uid: true,
        })) {
          if (count >= limit) break;
          messages.push({
            uid: msg.uid,
            subject: msg.envelope?.subject ?? "(no subject)",
            from: msg.envelope?.from?.map((a) => `${a.name ?? ""} <${a.address ?? ""}>`.trim()) ?? [],
            to: msg.envelope?.to?.map((a) => `${a.name ?? ""} <${a.address ?? ""}>`.trim()) ?? [],
            date: msg.envelope?.date?.toISOString() ?? null,
            seen: msg.flags?.has("\\Seen") ?? false,
            flagged: msg.flags?.has("\\Flagged") ?? false,
          });
          count++;
        }

        return {
          success: true,
          mailbox,
          count: messages.length,
          messages,
          error: null,
        };
      } finally {
        lock.release();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, messages: [], error: msg };
    }
  },
});

export const imapReadEmailTool = tool({
  description: "Read the full content of an email by its UID.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("IMAP connection ID"),
    mailbox: z.string().default("INBOX").describe("Mailbox containing the message"),
    uid: z.number().describe("UID of the message (from imapSearchEmails)"),
    markAsRead: z
      .boolean()
      .default(false)
      .describe("Mark the email as read after fetching"),
    maxBodyBytes: z
      .number()
      .default(10000)
      .describe("Maximum body text bytes to return (default 10000)"),
  }),
  execute: async ({ connectionId, mailbox, uid, markAsRead, maxBodyBytes }) => {
    const conn = imapConnections.get(connectionId);
    if (!conn) {
      return { success: false, email: null, error: `IMAP '${connectionId}' not found.` };
    }

    try {
      const lock = await conn.client.getMailboxLock(mailbox);
      try {
        let email: {
          uid: number;
          subject: string | null;
          from: string[];
          to: string[];
          cc: string[];
          date: string | null;
          bodyText: string | null;
          bodyHtml: string | null;
          truncated: boolean;
        } | null = null;

        for await (const msg of conn.client.fetch(
          { uid },
          { envelope: true, source: true, bodyStructure: true },
          { uid: true }
        )) {
          const source = (msg as { source?: Buffer }).source;
          let bodyText = source ? source.toString("utf-8").slice(0, maxBodyBytes) : null;
          const truncated = source ? source.length > maxBodyBytes : false;

          email = {
            uid: msg.uid,
            subject: msg.envelope?.subject ?? null,
            from: msg.envelope?.from?.map((a) => `${a.name ?? ""} <${a.address ?? ""}>`.trim()) ?? [],
            to: msg.envelope?.to?.map((a) => a.address ?? "").filter(Boolean) ?? [],
            cc: msg.envelope?.cc?.map((a) => a.address ?? "").filter(Boolean) ?? [],
            date: msg.envelope?.date?.toISOString() ?? null,
            bodyText,
            bodyHtml: null,
            truncated,
          };
          break;
        }

        if (markAsRead && email) {
          await conn.client.messageFlagsAdd({ uid }, ["\\Seen"], { uid: true });
        }

        return { success: true, email, error: null };
      } finally {
        lock.release();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, email: null, error: msg };
    }
  },
});

export const imapDisconnectTool = tool({
  description: "Close an IMAP connection.",
  parameters: z.object({
    connectionId: z.string().default("default").describe("IMAP connection ID to close"),
  }),
  execute: async ({ connectionId }) => {
    const conn = imapConnections.get(connectionId);
    if (!conn) return { success: false, message: `No IMAP connection '${connectionId}'` };

    await conn.client.logout();
    imapConnections.delete(connectionId);
    logger.info(`IMAP disconnected: ${connectionId}`);
    return { success: true, message: `IMAP connection '${connectionId}' closed.` };
  },
});

// ============================================================
// SMTP (Send Email) Tool
// ============================================================

export const smtpSendEmailTool = tool({
  description:
    "Send an email via SMTP (e.g. Gmail, Outlook, custom SMTP server).",
  parameters: z.object({
    host: z.string().describe("SMTP server hostname, e.g. 'smtp.gmail.com'"),
    port: z
      .number()
      .default(587)
      .describe("SMTP port — 587 (STARTTLS), 465 (SSL), or 25 (plain)"),
    username: z.string().describe("SMTP username (usually your email address)"),
    password: z
      .string()
      .describe("SMTP password or App Password"),
    secure: z
      .boolean()
      .default(false)
      .describe("Use SSL on connect (true for port 465, false for 587 STARTTLS)"),
    from: z
      .string()
      .describe("Sender email address, e.g. 'Your Name <you@gmail.com>'"),
    to: z
      .union([z.string(), z.array(z.string())])
      .describe("Recipient(s) — single email or array"),
    cc: z
      .union([z.string(), z.array(z.string())])
      .optional()
      .describe("CC recipient(s)"),
    bcc: z
      .union([z.string(), z.array(z.string())])
      .optional()
      .describe("BCC recipient(s)"),
    subject: z.string().describe("Email subject line"),
    text: z.string().optional().describe("Plain text body"),
    html: z.string().optional().describe("HTML body (takes precedence over text)"),
    replyTo: z.string().optional().describe("Reply-to address"),
  }),
  execute: async ({
    host, port, username, password, secure,
    from, to, cc, bcc, subject, text, html, replyTo,
  }) => {
    try {
      const nodemailer = await getNodemailer();

      const transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        auth: { user: username, pass: password },
        tls: { rejectUnauthorized: false },
      });

      const info = await transporter.sendMail({
        from,
        to: Array.isArray(to) ? to.join(", ") : to,
        cc: cc ? (Array.isArray(cc) ? cc.join(", ") : cc) : undefined,
        bcc: bcc ? (Array.isArray(bcc) ? bcc.join(", ") : bcc) : undefined,
        replyTo,
        subject,
        text,
        html,
      });

      logger.info(`Email sent: ${info.messageId} → ${JSON.stringify(to)}`);

      return {
        success: true,
        messageId: info.messageId,
        accepted: info.accepted,
        rejected: info.rejected,
        message: `Email sent successfully to ${JSON.stringify(to)}`,
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, messageId: null, accepted: [], rejected: [], message: msg, error: msg };
    }
  },
});

export const imapListConnectionsTool = tool({
  description: "List all active IMAP connections.",
  parameters: z.object({}),
  execute: async () => {
    const connections = Array.from(imapConnections.entries()).map(([id, conn]) => ({
      id,
      host: conn.host,
      username: conn.username,
      connectedAt: new Date(conn.connectedAt).toISOString(),
    }));
    return { count: connections.length, connections };
  },
});

export const imapTools = {
  imapConnect: imapConnectTool,
  imapListMailboxes: imapListMailboxesTool,
  imapSearchEmails: imapSearchEmailsTool,
  imapReadEmail: imapReadEmailTool,
  imapDisconnect: imapDisconnectTool,
  imapListConnections: imapListConnectionsTool,
  smtpSendEmail: smtpSendEmailTool,
} as const;
