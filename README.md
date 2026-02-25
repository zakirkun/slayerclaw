# ⚔️ SlayerClaw — Personal AI Assistant

SlayerClaw adalah asisten AI pribadi yang bisa kamu jalankan di device sendiri. Mendukung **Telegram**, **Discord**, dan **Web Chat**, ditenagai AI dari Anthropic atau OpenAI.

---

## Fitur Utama

- **Gateway WebSocket** — control plane terpusat untuk semua channel
- **Multi-channel** — Telegram, Discord, Web Chat
- **AI Streaming** — response streaming real-time via Vercel AI SDK
- **Session Management** — histori percakapan per user/channel
- **Skills System** — tambah kemampuan AI dengan file SKILL.md
- **CLI** — perintah `slayerclaw` untuk semua operasi
- **Web UI** — antarmuka chat modern berbasis React
- **Browser Automation** — kontrol browser Chromium via Playwright
- **MCP Client** — connect ke MCP servers (stdio/SSE) dan gunakan tools-nya
- **SSH Tools** — remote exec, SFTP read/write/list
- **FTP Tools** — list, upload, download file via FTP/FTPS
- **IMAP/SMTP Tools** — baca, cari email, kirim email

---

## Prerequisites

- **Node.js >= 22**
- **pnpm** (`npm install -g pnpm`)

---

## Instalasi

```bash
# Clone repo
git clone https://github.com/zakirkun/slayerclaw.git
cd slayerclaw

# Install dependencies
pnpm install

# Install UI dependencies
pnpm ui:install
```

---

## Konfigurasi Cepat (Wizard)

```bash
# Jalankan wizard setup interaktif
npx tsx src/index.ts onboard
```

Wizard akan menanyakan:
1. AI provider (Anthropic / OpenAI)
2. Model yang ingin digunakan
3. Token Telegram / Discord (opsional)
4. Port Gateway

---

## Konfigurasi Manual

### 1. Buat file `.env`

```bash
cp .env.example .env
```

Edit `.env`:

```env
# Wajib: minimal salah satu
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...

# Opsional: channel tokens
TELEGRAM_BOT_TOKEN=1234567890:ABC...
DISCORD_BOT_TOKEN=MTI...

# Gateway (default: 18789)
SLAYERCLAW_GATEWAY_PORT=18789
```

### 2. Buat config `~/.slayerclaw/slayerclaw.json` (opsional)

```json
{
  "agent": {
    "model": "anthropic/claude-sonnet-4-5",
    "systemPrompt": "Kamu adalah asisten AI pribadi yang membantu dan ramah."
  },
  "gateway": {
    "port": 18789,
    "host": "127.0.0.1"
  },
  "channels": {
    "telegram": {
      "botToken": "...",
      "allowFrom": ["your_user_id"]
    },
    "discord": {
      "token": "...",
      "guildIds": ["your_guild_id"]
    }
  }
}
```

---

## Menjalankan SlayerClaw

### Development (dengan hot-reload)

```bash
# Jalankan gateway (semua channel)
pnpm gateway

# Atau dengan tsx watch untuk auto-reload
pnpm gateway:watch
```

### Production

```bash
# Build
pnpm build
pnpm ui:build

# Jalankan
node dist/index.js gateway
```

### Web UI (Development)

```bash
# Terminal 1: jalankan gateway
pnpm gateway

# Terminal 2: jalankan UI dev server
pnpm ui:dev
```

Buka browser: [http://localhost:5173](http://localhost:5173)

Setelah production build, UI langsung tersedia di: [http://localhost:18789](http://localhost:18789)

---

## Perintah CLI

```bash
# Setup wizard
slayerclaw onboard

# Jalankan gateway
slayerclaw gateway
slayerclaw gateway --port 3000 --verbose

# Kirim pesan sekali (one-shot)
slayerclaw agent --message "Halo, apa kabar?"
slayerclaw agent --message "Jelaskan recursion" --stream

# Kirim pesan via subcommand
slayerclaw message send --message "Hitung 15% dari 500000"

# Cek status gateway
slayerclaw status

# Lihat konfigurasi
slayerclaw config
```

---

## Skills System

Skills menambahkan kemampuan dan konteks khusus ke AI.

### Struktur Skill

```
~/.slayerclaw/workspace/skills/
└── nama-skill/
    └── SKILL.md    ← instruksi untuk AI
```

### Contoh SKILL.md

```markdown
# Kalkulator Keuangan

Kamu ahli dalam perhitungan keuangan. Selalu tampilkan:
- Hasil perhitungan dengan format Rupiah (Rp)
- Penjelasan singkat cara menghitung
- Contoh penggunaan

## Tools
Gunakan tool `calculate` untuk perhitungan akurat.
```

### Menonaktifkan Skill

Ganti nama folder dengan prefix `_`:
```
_nama-skill/   ← dinonaktifkan
```

---

## Arsitektur

```
Browser/Telegram/Discord
         │
         ▼
    ┌────────────────────┐
    │   Gateway Server   │
    │  (Fastify + WS)    │
    │  port: 18789       │
    └────────┬───────────┘
             │
    ┌────────▼───────────┐
    │    Agent Runner    │
    │  (Vercel AI SDK)   │
    └────────┬───────────┘
             │
    ┌────────▼───────────┐
    │   AI Provider      │
    │ Anthropic / OpenAI │
    └────────────────────┘
```

---

## Model yang Didukung

| Provider  | Model                              | Kecepatan | Kualitas |
|-----------|------------------------------------|-----------|----------|
| Anthropic | `anthropic/claude-sonnet-4-5`      | ⚡⚡⚡    | ⭐⭐⭐⭐⭐ | Default — direkomendasikan |
| Anthropic | `anthropic/claude-opus-4-5`        | ⚡⚡       | ⭐⭐⭐⭐⭐ | Reasoning kuat |
| Anthropic | `anthropic/claude-opus-4-6`        | ⚡⚡       | ⭐⭐⭐⭐⭐ | Konteks panjang terbaik |
| OpenAI    | `openai/gpt-4o`                    | ⚡⚡⚡    | ⭐⭐⭐⭐  | Alternatif |
| OpenAI    | `openai/gpt-4o-mini`               | ⚡⚡⚡⚡  | ⭐⭐⭐    | Cepat & murah |

---

## Setup Telegram Bot

1. Chat dengan [@BotFather](https://t.me/BotFather) di Telegram
2. Buat bot baru: `/newbot`
3. Salin token dan set ke `TELEGRAM_BOT_TOKEN`
4. Mulai chat dengan bot-mu!

**Perintah bot Telegram:**
- `/start` — Salam pembuka
- `/new` atau `/reset` — Reset percakapan
- `/status` — Status bot
- `/help` — Bantuan

---

## Setup Discord Bot

1. Buka [Discord Developer Portal](https://discord.com/developers/applications)
2. Buat aplikasi baru → Bot → Reset Token
3. Aktifkan **Message Content Intent** di Bot settings
4. Set token ke `DISCORD_BOT_TOKEN`
5. Undang bot ke server dengan scope: `bot` + `applications.commands`

**Slash commands Discord:**
- `/chat <message>` — Chat dengan SlayerClaw
- `/new` — Reset percakapan
- `/status` — Status bot

---

## Tools Tersedia

### Browser (Playwright)

```
browserNavigate(url, waitFor?)       — Buka URL di browser
browserGetContent(selector?, ...)    — Ambil teks/HTML dari halaman
browserScreenshot(fullPage?)         — Screenshot halaman
browserClick(selector?, text?)       — Klik elemen
browserType(selector, text, ...)     — Ketik teks ke input
browserEvaluate(script)              — Jalankan JavaScript di browser
browserWait(selector?, ms?)          — Tunggu elemen atau durasi
browserClose()                       — Tutup sesi browser
```

> **Setup browser:** `npx playwright install chromium`

### MCP (Model Context Protocol)

```
mcpConnectStdio(serverName, command, args, env?)  — Sambung MCP server via stdio
mcpConnectSse(serverName, url, headers?)          — Sambung MCP server via SSE
mcpListTools(serverName?)                         — List tools dari MCP server
mcpCallTool(serverName, toolName, args)           — Panggil tool MCP server
mcpDisconnect(serverName)                         — Putus koneksi MCP
mcpListServers()                                  — List semua MCP yang tersambung
```

Contoh menghubungkan server MCP filesystem:
```
Sambungkan MCP server filesystem ke folder /my/project
→ AI: mcpConnectStdio("fs", "npx", ["-y", "@modelcontextprotocol/server-filesystem", "/my/project"])
```

### SSH

```
sshConnect(connectionId, host, port, username, password/privateKey) — Buat koneksi SSH
sshExec(connectionId, command)                                      — Jalankan perintah
sshSftpRead(connectionId, remotePath)                               — Baca file remote
sshSftpWrite(connectionId, remotePath, content)                     — Tulis file remote
sshSftpList(connectionId, remotePath?)                              — List direktori remote
sshDisconnect(connectionId)                                         — Tutup koneksi SSH
sshListConnections()                                                — List koneksi aktif
```

### FTP / FTPS

```
ftpConnect(connectionId, host, port, username, password, secure?)   — Buat koneksi FTP
ftpList(connectionId, path?)                                        — List file/folder
ftpDownload(connectionId, remotePath)                               — Download file
ftpUpload(connectionId, remotePath, content)                        — Upload file
ftpDelete(connectionId, remotePath)                                 — Hapus file
ftpMkdir(connectionId, remotePath)                                  — Buat folder
ftpRename(connectionId, oldPath, newPath)                           — Rename/pindah file
ftpDisconnect(connectionId)                                         — Tutup koneksi FTP
```

### IMAP / SMTP (Email)

```
imapConnect(connectionId, host, port, username, password, tls?)    — Sambung IMAP
imapListMailboxes(connectionId)                                    — List folder email
imapSearchEmails(connectionId, mailbox, from?, subject?, since?)   — Cari email
imapReadEmail(connectionId, mailbox, uid, markAsRead?)             — Baca email
imapDisconnect(connectionId)                                       — Putus IMAP
smtpSendEmail(host, port, username, password, from, to, subject, text/html)  — Kirim email
```

---

## Development

```bash
# Install dependencies
pnpm install

# Jalankan tests
pnpm test

# Jalankan tests dengan watch
pnpm test:watch

# Lint
pnpm lint

# Format
pnpm format
```

---

## Struktur Project

```
slayerclaw/
├── src/
│   ├── index.ts              # CLI entry point
│   ├── gateway/              # WebSocket Gateway
│   │   ├── server.ts         # Fastify server
│   │   ├── sessions.ts       # Session management
│   │   └── protocol.ts       # WS message types
│   ├── channels/             # Channel adapters
│   │   ├── telegram.ts       # grammy
│   │   ├── discord.ts        # discord.js
│   │   └── webchat.ts        # WebSocket webchat
│   ├── agent/                # AI runtime
│   │   ├── agent.ts          # AgentRunner
│   │   ├── tools.ts          # Built-in tools
│   │   └── skills.ts         # Skills loader
│   ├── ai/                   # Provider helpers
│   ├── config/               # Config system
│   ├── cli/                  # CLI commands
│   └── utils/                # Shared utilities
├── ui/                       # React Web Chat UI
├── skills/                   # Built-in skills
├── .env.example
└── package.json
```

---

## License

MIT — dibuat dengan ❤️ menggunakan TypeScript + Node.js

Terinspirasi dari [OpenClaw](https://github.com/openclaw/openclaw) 🦞
