import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // WebSocket proxy to gateway
      "/ws": {
        target: "ws://localhost:18789",
        ws: true,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on("error", (err) => {
            // Gateway not running or restarted — frontend handles reconnect automatically.
            // Suppress noisy ECONNREFUSED / ECONNABORTED from vite terminal.
            const msg = err.message ?? "";
            if (
              msg.includes("ECONNREFUSED") ||
              msg.includes("ECONNABORTED") ||
              msg.includes("ECONNRESET") ||
              msg.includes("socket hang up")
            ) {
              return;
            }
            console.error("[vite:ws-proxy]", msg);
          });
          proxy.on("proxyReqWs", (_proxyReq, _req, socket) => {
            socket.on("error", (err) => {
              const msg = err.message ?? "";
              if (msg.includes("ECONNABORTED") || msg.includes("ECONNRESET")) return;
              console.error("[vite:ws-socket]", msg);
            });
          });
        },
      },
      // HTTP proxy to gateway
      "/health": {
        target: "http://localhost:18789",
        changeOrigin: true,
      },
      "/status": {
        target: "http://localhost:18789",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
