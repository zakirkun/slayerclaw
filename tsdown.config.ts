import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node22",
  outDir: "dist",
  dts: true,
  clean: true,
  sourcemap: true,
  treeshake: true,
  external: [
    "discord.js",
    "grammy",
    "@ai-sdk/anthropic",
    "@ai-sdk/openai",
    "ai",
  ],
});
