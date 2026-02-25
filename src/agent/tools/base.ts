import { tool } from "ai";
import { z } from "zod";
import { createLogger } from "../../utils/logger.js";

const logger = createLogger("tools:base");

// ============================================================
// Base Built-in Tools
// ============================================================

export const getCurrentTimeTool = tool({
  description: "Get the current date and time",
  parameters: z.object({}),
  execute: async () => {
    const now = new Date();
    return {
      date: now.toLocaleDateString("id-ID", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      }),
      time: now.toLocaleTimeString("id-ID"),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      iso: now.toISOString(),
    };
  },
});

export const calculateTool = tool({
  description:
    "Perform mathematical calculations. Supports basic arithmetic (+, -, *, /), powers (**), and Math functions like Math.sqrt(), Math.pow().",
  parameters: z.object({
    expression: z
      .string()
      .describe(
        "Mathematical expression to evaluate, e.g. '2 + 2', 'Math.sqrt(16)', '(100 * 1.15)'",
      ),
  }),
  execute: async ({ expression }) => {
    try {
      const result = new Function(
        "Math",
        `"use strict"; return (${expression});`,
      )(Math);
      logger.debug(`Calculate: ${expression} = ${String(result)}`);
      return { expression, result: String(result), error: null };
    } catch (err) {
      return {
        expression,
        result: null,
        error: err instanceof Error ? err.message : "Calculation failed",
      };
    }
  },
});

export const webSearchTool = tool({
  description:
    "Search the web for current information, news, and facts. Requires BRAVE_API_KEY or TAVILY_API_KEY environment variable.",
  parameters: z.object({
    query: z.string().describe("Search query"),
    count: z.number().default(5).describe("Number of results to return"),
  }),
  execute: async ({ query, count }) => {
    // Brave Search
    if (process.env.BRAVE_API_KEY) {
      try {
        const url = new URL("https://api.search.brave.com/res/v1/web/search");
        url.searchParams.set("q", query);
        url.searchParams.set("count", String(count));
        const res = await fetch(url.toString(), {
          headers: {
            "Accept": "application/json",
            "Accept-Encoding": "gzip",
            "X-Subscription-Token": process.env.BRAVE_API_KEY,
          },
        });
        if (res.ok) {
          const data = await res.json() as {
            web?: {
              results?: Array<{ title: string; url: string; description: string }>;
            };
          };
          return {
            query,
            provider: "brave",
            results: data.web?.results?.slice(0, count).map((r) => ({
              title: r.title,
              url: r.url,
              snippet: r.description,
            })) ?? [],
          };
        }
      } catch (err) {
        logger.warn("Brave search failed:", err);
      }
    }

    // Tavily Search
    if (process.env.TAVILY_API_KEY) {
      try {
        const res = await fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: process.env.TAVILY_API_KEY,
            query,
            max_results: count,
          }),
        });
        if (res.ok) {
          const data = await res.json() as {
            results?: Array<{ title: string; url: string; content: string }>;
          };
          return {
            query,
            provider: "tavily",
            results: data.results?.slice(0, count).map((r) => ({
              title: r.title,
              url: r.url,
              snippet: r.content,
            })) ?? [],
          };
        }
      } catch (err) {
        logger.warn("Tavily search failed:", err);
      }
    }

    return {
      query,
      provider: null,
      note: "Web search not configured. Set BRAVE_API_KEY or TAVILY_API_KEY to enable.",
      results: [],
    };
  },
});

export const baseTools = {
  getCurrentTime: getCurrentTimeTool,
  calculate: calculateTool,
  webSearch: webSearchTool,
} as const;
