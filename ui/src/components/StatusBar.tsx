interface StatusBarProps {
  connected: boolean;
  reconnecting: boolean;
  reconnectAttempt: number;
  sessionId: string | null;
  isTyping: boolean;
}

export function StatusBar({
  connected,
  reconnecting,
  reconnectAttempt,
  sessionId,
  isTyping,
}: StatusBarProps) {
  const dotColor = connected
    ? "var(--success)"
    : reconnecting
    ? "#f59e0b"
    : "var(--danger)";

  const dotShadow = connected
    ? "0 0 6px var(--success)"
    : reconnecting
    ? "0 0 6px #f59e0b"
    : "none";

  const statusText = connected
    ? "Terhubung"
    : reconnecting
    ? `Menghubungkan... (${reconnectAttempt})`
    : "Terputus — gateway tidak berjalan";

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        padding: "0.375rem 1rem",
        background: "var(--bg-tertiary)",
        borderBottom: "1px solid var(--border)",
        fontSize: "0.75rem",
        color: "var(--text-muted)",
      }}
    >
      {/* Connection dot */}
      <div
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: dotColor,
          flexShrink: 0,
          boxShadow: dotShadow,
          transition: "background 0.3s, box-shadow 0.3s",
        }}
      />
      <span style={{ color: connected ? "var(--text-muted)" : reconnecting ? "#f59e0b" : "var(--danger)" }}>
        {statusText}
      </span>

      {isTyping && connected && (
        <>
          <span style={{ color: "var(--border)" }}>·</span>
          <span style={{ color: "var(--accent)" }}>SlayerClaw sedang mengetik...</span>
        </>
      )}

      {!connected && !reconnecting && (
        <>
          <span style={{ color: "var(--border)" }}>·</span>
          <span style={{ color: "var(--text-muted)", fontSize: "0.7rem" }}>
            Jalankan: <code style={{ color: "var(--accent)" }}>pnpm gateway</code>
          </span>
        </>
      )}

      {sessionId && connected && (
        <span
          style={{
            marginLeft: "auto",
            color: "var(--text-muted)",
            fontFamily: "monospace",
            fontSize: "0.7rem",
          }}
        >
          {sessionId.slice(0, 8)}...
        </span>
      )}
    </div>
  );
}
