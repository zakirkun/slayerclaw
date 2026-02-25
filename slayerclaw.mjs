#!/usr/bin/env node
// SlayerClaw CLI entry point
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Try dist first (production), fall back to tsx (development)
const distEntry = join(__dirname, "dist", "index.js");

import(distEntry).catch(() => {
  console.error(
    "SlayerClaw not built. Run: pnpm build\nOr for development: pnpm dev"
  );
  process.exit(1);
});
