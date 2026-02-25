import { Logger } from "tslog";
import { loadConfig } from "../config/config.js";

const levelMap: Record<string, number> = {
  silly: 0,
  trace: 1,
  debug: 2,
  info: 3,
  warn: 4,
  error: 5,
  fatal: 6,
};

function getMinLevel(): number {
  try {
    const config = loadConfig();
    return levelMap[config.gateway.logLevel] ?? 3;
  } catch {
    return 3; // info
  }
}

export function createLogger(name: string): Logger<object> {
  return new Logger({
    name,
    minLevel: getMinLevel(),
    type: "pretty",
    prettyLogTemplate:
      "{{yyyy}}-{{mm}}-{{dd}} {{hh}}:{{MM}}:{{ss}} {{logLevelName}} [{{name}}] ",
    stylePrettyLogs: true,
  });
}

export const rootLogger = createLogger("slayerclaw");
