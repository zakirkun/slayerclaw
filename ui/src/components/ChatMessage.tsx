import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export interface Message {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: number;
  streaming?: boolean;
}

interface ChatMessageProps {
  message: Message;
}

export function ChatMessage({ message }: ChatMessageProps) {
  const isUser = message.role === "user";
  const time = new Date(message.timestamp).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: isUser ? "flex-end" : "flex-start",
        marginBottom: "1rem",
        padding: "0 1rem",
        animation: "fadeIn 0.2s ease-in-out",
      }}
    >
      {/* Role label */}
      <div
        style={{
          fontSize: "0.7rem",
          color: "var(--text-muted)",
          marginBottom: "0.25rem",
          paddingLeft: isUser ? 0 : "0.5rem",
          paddingRight: isUser ? "0.5rem" : 0,
        }}
      >
        {isUser ? "Kamu" : "⚔️ SlayerClaw"} · {time}
      </div>

      {/* Message bubble */}
      <div
        style={{
          maxWidth: "min(680px, 85%)",
          background: isUser ? "var(--user-bubble)" : "var(--assistant-bubble)",
          color: "var(--text-primary)",
          borderRadius: isUser
            ? "var(--radius-lg) var(--radius-sm) var(--radius-lg) var(--radius-lg)"
            : "var(--radius-sm) var(--radius-lg) var(--radius-lg) var(--radius-lg)",
          padding: "0.75rem 1rem",
          border: isUser ? "none" : "1px solid var(--border)",
          lineHeight: 1.6,
          fontSize: "0.925rem",
        }}
      >
        {isUser ? (
          <span style={{ whiteSpace: "pre-wrap" }}>{message.content}</span>
        ) : (
          <div className="markdown-body">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {message.content + (message.streaming ? "▊" : "")}
            </ReactMarkdown>
          </div>
        )}
      </div>
    </div>
  );
}
