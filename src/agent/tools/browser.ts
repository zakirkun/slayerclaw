import { tool } from "ai";
import { z } from "zod";
import { createLogger } from "../../utils/logger.js";

const logger = createLogger("tools:browser");

// ============================================================
// Browser Tools (Playwright)
// ============================================================
// Each tool accepts a sessionId to maintain browser context per session.

export function createBrowserTools(sessionId: string) {
  return {
    // ---- Navigate ----
    browserNavigate: tool({
      description:
        "Navigate the browser to a URL and wait for the page to load. Returns page title and current URL.",
      parameters: z.object({
        url: z.string().describe("URL to navigate to, e.g. 'https://example.com'"),
        waitFor: z
          .enum(["load", "domcontentloaded", "networkidle"])
          .default("domcontentloaded")
          .describe("Wait condition: load, domcontentloaded, or networkidle"),
      }),
      execute: async ({ url, waitFor }) => {
        try {
          const { getPage } = await import("../browser-manager.js");
          const page = await getPage(sessionId);
          await page.goto(url, { waitUntil: waitFor, timeout: 30_000 });
          const title = await page.title();
          const finalUrl = page.url();
          logger.debug(`Browser navigated to: ${finalUrl}`);
          return { success: true, title, url: finalUrl, error: null };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { success: false, title: null, url: null, error: msg };
        }
      },
    }),

    // ---- Get Content ----
    browserGetContent: tool({
      description:
        "Get the visible text content of the current page. Optionally target a specific CSS selector.",
      parameters: z.object({
        selector: z
          .string()
          .optional()
          .describe("CSS selector to extract text from. If omitted, gets full page body text."),
        includeHtml: z
          .boolean()
          .default(false)
          .describe("Return raw HTML instead of plain text"),
        maxLength: z
          .number()
          .default(5000)
          .describe("Maximum characters to return (default 5000)"),
      }),
      execute: async ({ selector, includeHtml, maxLength }) => {
        try {
          const { getPage } = await import("../browser-manager.js");
          const page = await getPage(sessionId);
          const url = page.url();

          let content: string;
          if (selector) {
            const el = page.locator(selector).first();
            content = includeHtml
              ? await el.innerHTML()
              : await el.innerText();
          } else {
            content = includeHtml
              ? await page.content()
              : await page.evaluate(() => (globalThis as { document?: { body?: { innerText?: string } } }).document?.body?.innerText ?? "");
          }

          const truncated = content.slice(0, maxLength);
          return {
            success: true,
            url,
            content: truncated,
            truncated: content.length > maxLength,
            totalLength: content.length,
            error: null,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { success: false, url: null, content: null, truncated: false, totalLength: 0, error: msg };
        }
      },
    }),

    // ---- Screenshot ----
    browserScreenshot: tool({
      description:
        "Take a screenshot of the current browser page and return a base64-encoded PNG image description.",
      parameters: z.object({
        fullPage: z
          .boolean()
          .default(false)
          .describe("Capture the full scrollable page (true) or just the viewport (false)"),
        selector: z
          .string()
          .optional()
          .describe("CSS selector to screenshot a specific element instead of the whole page"),
      }),
      execute: async ({ fullPage, selector }) => {
        try {
          const { getPage } = await import("../browser-manager.js");
          const page = await getPage(sessionId);
          const url = page.url();

          let buffer: Buffer;
          if (selector) {
            const el = page.locator(selector).first();
            buffer = await el.screenshot({ type: "png" }) as Buffer;
          } else {
            buffer = await page.screenshot({ type: "png", fullPage }) as Buffer;
          }

          const sizeKb = Math.round(buffer.length / 1024);
          logger.debug(`Screenshot taken: ${sizeKb}KB from ${url}`);

          return {
            success: true,
            url,
            sizeKb,
            base64: buffer.toString("base64"),
            mimeType: "image/png",
            error: null,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { success: false, url: null, sizeKb: 0, base64: null, mimeType: null, error: msg };
        }
      },
    }),

    // ---- Click ----
    browserClick: tool({
      description:
        "Click on an element identified by a CSS selector or text content.",
      parameters: z.object({
        selector: z
          .string()
          .optional()
          .describe("CSS selector to click, e.g. 'button#submit', '.menu-item'"),
        text: z
          .string()
          .optional()
          .describe("Click element containing this exact text (used if selector not provided)"),
        timeout: z
          .number()
          .default(10000)
          .describe("Timeout in milliseconds to wait for element"),
      }),
      execute: async ({ selector, text, timeout }) => {
        try {
          const { getPage } = await import("../browser-manager.js");
          const page = await getPage(sessionId);

          if (selector) {
            await page.locator(selector).first().click({ timeout });
          } else if (text) {
            await page.getByText(text, { exact: true }).first().click({ timeout });
          } else {
            return { success: false, error: "Provide either selector or text to click" };
          }

          await page.waitForTimeout(300);
          const newUrl = page.url();
          return { success: true, url: newUrl, error: null };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { success: false, url: null, error: msg };
        }
      },
    }),

    // ---- Type ----
    browserType: tool({
      description:
        "Type text into an input field or textarea. Clears the field first by default.",
      parameters: z.object({
        selector: z.string().describe("CSS selector for the input/textarea element"),
        text: z.string().describe("Text to type into the field"),
        clear: z
          .boolean()
          .default(true)
          .describe("Clear the field before typing (default true)"),
        pressEnter: z
          .boolean()
          .default(false)
          .describe("Press Enter after typing"),
      }),
      execute: async ({ selector, text, clear, pressEnter }) => {
        try {
          const { getPage } = await import("../browser-manager.js");
          const page = await getPage(sessionId);
          const el = page.locator(selector).first();

          if (clear) {
            await el.clear();
          }
          await el.type(text, { delay: 30 });
          if (pressEnter) {
            await el.press("Enter");
          }

          return { success: true, error: null };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { success: false, error: msg };
        }
      },
    }),

    // ---- Evaluate JS ----
    browserEvaluate: tool({
      description:
        "Execute JavaScript code in the browser page context and return the result.",
      parameters: z.object({
        script: z
          .string()
          .describe("JavaScript code to execute. Use `return` to return a value. E.g. 'return document.title'"),
      }),
      execute: async ({ script }) => {
        try {
          const { getPage } = await import("../browser-manager.js");
          const page = await getPage(sessionId);
          const result = await page.evaluate(
            new Function(script) as () => unknown
          );
          return {
            success: true,
            result: JSON.stringify(result),
            error: null,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { success: false, result: null, error: msg };
        }
      },
    }),

    // ---- Wait ----
    browserWait: tool({
      description: "Wait for a CSS selector to appear on the page, or wait for a fixed duration.",
      parameters: z.object({
        selector: z
          .string()
          .optional()
          .describe("CSS selector to wait for"),
        ms: z
          .number()
          .optional()
          .describe("Milliseconds to wait (used if no selector)"),
        timeout: z
          .number()
          .default(15000)
          .describe("Max timeout for selector wait"),
      }),
      execute: async ({ selector, ms, timeout }) => {
        try {
          const { getPage } = await import("../browser-manager.js");
          const page = await getPage(sessionId);

          if (selector) {
            await page.waitForSelector(selector, { timeout });
            return { success: true, waited: `selector: ${selector}`, error: null };
          } else if (ms) {
            await page.waitForTimeout(ms);
            return { success: true, waited: `${ms}ms`, error: null };
          }
          return { success: false, waited: null, error: "Provide selector or ms" };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { success: false, waited: null, error: msg };
        }
      },
    }),

    // ---- Close Browser ----
    browserClose: tool({
      description: "Close the browser session and release resources.",
      parameters: z.object({}),
      execute: async () => {
        try {
          const { closePage } = await import("../browser-manager.js");
          await closePage(sessionId);
          return { success: true, message: "Browser session closed." };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { success: false, message: msg };
        }
      },
    }),
  } as const;
}
