import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { ChatMessage, type Message } from "./components/ChatMessage.tsx";
import { StatusBar } from "./components/StatusBar.tsx";

// ============================================================
// WebSocket URL detection
// ============================================================
function getWsUrl(): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = window.location.host;
  return `${proto}//${host}/ws`;
}

// ============================================================
// ID generator
// ============================================================
function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

// ============================================================
// App
// ============================================================
export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isTyping, setIsTyping] = useState(false);
  const [disabled, setDisabled] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const streamingMsgIdRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);

  // ---- Scroll to bottom ----
  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
  }, []);

  // ---- WebSocket connect ----
  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    const ws = new WebSocket(getWsUrl());
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      setReconnecting(false);
      reconnectAttemptRef.current = 0;
      setReconnectAttempt(0);
      // Create session
      const sid = uid();
      ws.send(
        JSON.stringify({ type: "session.create", sessionId: sid, channel: "webchat" })
      );
    };

    ws.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data as string) as {
          type: string;
          sessionId?: string;
          messageId?: string;
          content?: string;
          error?: string;
          usage?: { inputTokens: number; outputTokens: number };
        };

        switch (data.type) {
          case "session.created":
            setSessionId(data.sessionId ?? null);
            break;

          case "message.start":
            setIsTyping(true);
            setDisabled(true);
            {
              const msgId = data.messageId ?? uid();
              streamingMsgIdRef.current = msgId;
              setMessages((prev) => [
                ...prev,
                {
                  id: msgId,
                  role: "assistant",
                  content: "",
                  timestamp: Date.now(),
                  streaming: true,
                },
              ]);
            }
            scrollToBottom();
            break;

          case "message.delta":
            if (streamingMsgIdRef.current) {
              const targetId = streamingMsgIdRef.current;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === targetId
                    ? { ...m, content: m.content + (data.content ?? "") }
                    : m
                )
              );
              scrollToBottom();
            }
            break;

          case "message.done":
            if (streamingMsgIdRef.current) {
              const targetId = streamingMsgIdRef.current;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === targetId
                    ? { ...m, streaming: false, content: data.content ?? m.content }
                    : m
                )
              );
              streamingMsgIdRef.current = null;
            }
            setIsTyping(false);
            setDisabled(false);
            scrollToBottom();
            break;

          case "message.error":
            setIsTyping(false);
            setDisabled(false);
            streamingMsgIdRef.current = null;
            setMessages((prev) => [
              ...prev,
              {
                id: uid(),
                role: "assistant",
                content: `❌ Error: ${data.error ?? "Unknown error"}`,
                timestamp: Date.now(),
              },
            ]);
            scrollToBottom();
            break;

          case "session.reset":
            setMessages([]);
            break;
        }
      } catch {
        // ignore parse errors
      }
    };

    ws.onclose = () => {
      setConnected(false);
      setIsTyping(false);
      setDisabled(false);
      // Exponential backoff reconnect: 2s, 4s, 8s, max 15s
      reconnectAttemptRef.current += 1;
      setReconnectAttempt(reconnectAttemptRef.current);
      setReconnecting(true);
      const delay = Math.min(2000 * Math.pow(1.5, reconnectAttemptRef.current - 1), 15000);
      reconnectTimerRef.current = setTimeout(connect, delay);
    };

    ws.onerror = () => {
      // Let onclose handle reconnect
      ws.close();
    };
  }, [scrollToBottom]);

  useEffect(() => {
    connect();
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [connect]);

  // ---- Send message ----
  const sendMessage = useCallback(() => {
    const text = input.trim();
    if (!text || !sessionId || disabled || !connected) return;

    const userMsg: Message = {
      id: uid(),
      role: "user",
      content: text,
      timestamp: Date.now(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    scrollToBottom();

    wsRef.current?.send(
      JSON.stringify({ type: "message.send", sessionId, content: text })
    );
  }, [input, sessionId, disabled, connected, scrollToBottom]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    },
    [sendMessage]
  );

  const onSubmit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      sendMessage();
    },
    [sendMessage]
  );

  const resetSession = useCallback(() => {
    if (!sessionId) return;
    wsRef.current?.send(
      JSON.stringify({ type: "session.reset", sessionId })
    );
    setMessages([]);
  }, [sessionId]);

  // ---- Render ----
  return (
    <div
      style={{
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        background: "var(--bg-primary)",
      }}
    >
      {/* Header */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.875rem 1.25rem",
          background: "var(--bg-secondary)",
          borderBottom: "1px solid var(--border)",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.625rem" }}>
          <span style={{ fontSize: "1.5rem" }}>⚔️</span>
          <div>
            <div
              style={{
                fontSize: "1.05rem",
                fontWeight: 700,
                color: "var(--text-primary)",
                letterSpacing: "-0.01em",
              }}
            >
              SlayerClaw
            </div>
            <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
              Personal AI Assistant
            </div>
          </div>
        </div>

        <button
          onClick={resetSession}
          disabled={!connected || messages.length === 0}
          title="Mulai percakapan baru"
          style={{
            background: "var(--bg-tertiary)",
            border: "1px solid var(--border)",
            color: "var(--text-secondary)",
            borderRadius: "var(--radius-sm)",
            padding: "0.375rem 0.75rem",
            fontSize: "0.8rem",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: "0.3rem",
            transition: "all 0.15s",
          }}
        >
          ↺ Baru
        </button>
      </header>

      {/* Status bar */}
      <StatusBar
        connected={connected}
        reconnecting={reconnecting}
        reconnectAttempt={reconnectAttempt}
        sessionId={sessionId}
        isTyping={isTyping}
      />

      {/* Messages */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "1rem 0",
        }}
      >
        {messages.length === 0 && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              height: "100%",
              color: "var(--text-muted)",
              gap: "0.75rem",
              padding: "2rem",
              textAlign: "center",
            }}
          >
            <div style={{ fontSize: "3rem" }}>⚔️</div>
            <div style={{ fontSize: "1.25rem", fontWeight: 600, color: "var(--text-secondary)" }}>
              Halo! Saya SlayerClaw
            </div>
            <div style={{ fontSize: "0.9rem", maxWidth: 400 }}>
              Asisten AI pribadi Anda. Tanyakan apa saja — saya siap membantu!
            </div>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.5rem",
                justifyContent: "center",
                marginTop: "0.5rem",
              }}
            >
              {[
                "Jelaskan konsep machine learning",
                "Tulis kode Python hello world",
                "Apa itu TypeScript?",
                "Hitung 15% dari 250.000",
              ].map((suggestion) => (
                <button
                  key={suggestion}
                  onClick={() => {
                    setInput(suggestion);
                  }}
                  style={{
                    background: "var(--bg-tertiary)",
                    border: "1px solid var(--border)",
                    color: "var(--text-secondary)",
                    borderRadius: "var(--radius)",
                    padding: "0.4rem 0.75rem",
                    fontSize: "0.8rem",
                    cursor: "pointer",
                    transition: "all 0.15s",
                  }}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <ChatMessage key={msg.id} message={msg} />
        ))}
      </div>

      {/* Input area */}
      <form
        onSubmit={onSubmit}
        style={{
          padding: "0.875rem 1rem",
          borderTop: "1px solid var(--border)",
          background: "var(--bg-secondary)",
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: "flex",
            gap: "0.625rem",
            alignItems: "flex-end",
            maxWidth: 800,
            margin: "0 auto",
          }}
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={
              connected
                ? "Ketik pesan... (Enter untuk kirim, Shift+Enter untuk baris baru)"
                : reconnecting
                ? `Menghubungkan ke gateway... (percobaan ${reconnectAttempt})`
                : "Gateway tidak berjalan — jalankan: pnpm gateway"
            }
            disabled={disabled || !connected}
            rows={1}
            style={{
              flex: 1,
              resize: "none",
              background: "var(--bg-input)",
              border: `1px solid ${input.length > 0 ? "var(--border-focus)" : "var(--border)"}`,
              borderRadius: "var(--radius)",
              padding: "0.75rem 1rem",
              color: "var(--text-primary)",
              fontSize: "0.925rem",
              outline: "none",
              lineHeight: 1.5,
              maxHeight: "200px",
              overflowY: "auto",
              transition: "border-color 0.15s",
              fontFamily: "inherit",
            }}
            onInput={(e) => {
              const el = e.target as HTMLTextAreaElement;
              el.style.height = "auto";
              el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
            }}
          />
          <button
            type="submit"
            disabled={!input.trim() || disabled || !connected}
            style={{
              background:
                !input.trim() || disabled || !connected
                  ? "var(--bg-tertiary)"
                  : "var(--accent)",
              color:
                !input.trim() || disabled || !connected
                  ? "var(--text-muted)"
                  : "white",
              border: "none",
              borderRadius: "var(--radius)",
              padding: "0.75rem 1.25rem",
              fontSize: "0.925rem",
              fontWeight: 600,
              cursor:
                !input.trim() || disabled || !connected
                  ? "not-allowed"
                  : "pointer",
              transition: "all 0.15s",
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              gap: "0.375rem",
              height: "fit-content",
            }}
          >
            {isTyping ? "⏳" : "⚔️"} Kirim
          </button>
        </div>
        <div
          style={{
            textAlign: "center",
            fontSize: "0.7rem",
            color: "var(--text-muted)",
            marginTop: "0.5rem",
          }}
        >
          SlayerClaw bisa membuat kesalahan. Periksa informasi penting secara mandiri.
        </div>
      </form>

      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(6px); }
          to { opacity: 1; transform: translateY(0); }
        }
        button:hover:not(:disabled) {
          filter: brightness(1.1);
        }
        .markdown-body p { margin-bottom: 0.6rem; }
        .markdown-body p:last-child { margin-bottom: 0; }
        .markdown-body ul, .markdown-body ol { padding-left: 1.5rem; margin-bottom: 0.6rem; }
        .markdown-body li { margin-bottom: 0.2rem; }
        .markdown-body h1, .markdown-body h2, .markdown-body h3 {
          margin-bottom: 0.5rem;
          margin-top: 0.75rem;
          line-height: 1.3;
        }
        .markdown-body h1:first-child, .markdown-body h2:first-child, .markdown-body h3:first-child {
          margin-top: 0;
        }
        .markdown-body blockquote {
          border-left: 3px solid var(--accent);
          padding-left: 0.75rem;
          margin: 0.5rem 0;
          color: var(--text-secondary);
        }
        .markdown-body table {
          border-collapse: collapse;
          width: 100%;
          margin-bottom: 0.6rem;
          font-size: 0.875rem;
        }
        .markdown-body th, .markdown-body td {
          border: 1px solid var(--border);
          padding: 0.375rem 0.625rem;
          text-align: left;
        }
        .markdown-body th { background: var(--bg-tertiary); }
        .markdown-body a { color: var(--accent); }
        .markdown-body hr {
          border: none;
          border-top: 1px solid var(--border);
          margin: 0.75rem 0;
        }
      `}</style>
    </div>
  );
}
