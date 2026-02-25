import { createLogger } from "../utils/logger.js";

const logger = createLogger("browser-manager");

// ============================================================
// Browser Manager (Playwright)
// ============================================================
// Manages a singleton Playwright browser instance and per-session pages.

interface BrowserInstance {
  browser: import("playwright-core").Browser;
  pages: Map<string, import("playwright-core").Page>;
  lastUsed: number;
}

const IDLE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

let instance: BrowserInstance | null = null;
let cleanupTimer: NodeJS.Timeout | null = null;

async function getPlaywright() {
  try {
    const { chromium } = await import("playwright-core");
    return chromium;
  } catch {
    throw new Error(
      "playwright-core is not installed. Run: pnpm add playwright-core && npx playwright install chromium"
    );
  }
}

export async function getBrowserInstance(): Promise<BrowserInstance> {
  if (instance && instance.browser.isConnected()) {
    instance.lastUsed = Date.now();
    return instance;
  }

  logger.info("Launching Playwright browser (Chromium)...");
  const chromium = await getPlaywright();

  const browser = await chromium.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
    ],
  });

  instance = {
    browser,
    pages: new Map(),
    lastUsed: Date.now(),
  };

  logger.info("Browser launched.");
  startIdleCleanup();
  return instance;
}

export async function getPage(sessionId: string): Promise<import("playwright-core").Page> {
  const inst = await getBrowserInstance();

  const existing = inst.pages.get(sessionId);
  if (existing && !existing.isClosed()) {
    inst.lastUsed = Date.now();
    return existing;
  }

  const page = await inst.browser.newPage();
  await page.setExtraHTTPHeaders({
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
  });

  inst.pages.set(sessionId, page);
  inst.lastUsed = Date.now();
  return page;
}

export async function closePage(sessionId: string): Promise<void> {
  if (!instance) return;
  const page = instance.pages.get(sessionId);
  if (page && !page.isClosed()) {
    await page.close();
  }
  instance.pages.delete(sessionId);
}

export async function closeBrowser(): Promise<void> {
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
  if (instance) {
    await instance.browser.close();
    instance = null;
    logger.info("Browser closed.");
  }
}

function startIdleCleanup(): void {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(async () => {
    if (!instance) return;
    if (Date.now() - instance.lastUsed > IDLE_TIMEOUT_MS) {
      logger.info("Browser idle timeout, closing...");
      await closeBrowser();
    }
  }, 60_000);
  if (cleanupTimer.unref) cleanupTimer.unref();
}
