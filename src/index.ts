#!/usr/bin/env node
import "dotenv/config";
import { createCLI } from "./cli/main.js";

const program = createCLI();
program.parseAsync(process.argv).catch((err: unknown) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
