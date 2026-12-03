// Capture the README screenshots from a running FuelWarden server.
//
//   npm run build && npx next start -p 3107 &
//   npm run screenshots              # or: node scripts/screenshots.mjs http://localhost:3107
//
// Uses the locally installed Google Chrome (override with CHROME_PATH).

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = process.argv[2] || process.env.BASE_URL || "http://localhost:3107";
const OUT = path.resolve("docs/screenshots");
const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : undefined);

const FINISHED = ':is([data-action="ALLOW"],[data-action="VERIFY"],[data-action="BLOCK_QR"])';
const caseCard = (ownerPrefix) => `#cases [data-owner^="${ownerPrefix}"]${FINISHED}`;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function clickButton(scope, pattern, { optional = false } = {}) {
  const button = scope.getByRole("button", { name: pattern }).first();
  if (!(await button.count())) {
    if (optional) return false;
    throw new Error(`Button not found: ${pattern}`);
  }
  await button.click();
  return true;
}

async function settle(page, ms = 600) {
  await page.waitForTimeout(ms);
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  await mkdir(OUT, { recursive: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
    locale: "id-ID",
    timezoneId: "Asia/Jakarta",
  });
  const page = await context.newPage();
  page.on("console", (m) => m.type() === "error" && console.error("[browser]", m.text()));
  page.on("pageerror", (e) => console.error("[pageerror]", e.message));

  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForSelector("#cases", { timeout: 30_000 });
  await clickButton(page, /10\s*×|10x/i, { optional: true });

  for (const label of ["Sindikat pelangsir", "QR dikloning", "Nelayan sah, beli jeriken", "Armada logistik resmi"]) {
    await clickButton(page, new RegExp(escape(label), "i"));
    await settle(page, 300);
  }
  for (const owner of ["O-RING", "O-CLN", "O-NLY", "O-FLT"]) {
    await page.waitForSelector(caseCard(owner), { timeout: 180_000 });
    console.log(`case ready: ${owner}`);
  }

  // An officer dismisses the fisherman and confirms the ring, so the risk memory shows rulings.
  const fisher = page.locator(caseCard("O-NLY")).first();
  await clickButton(fisher, /Tolak/i);
  const ring = page.locator(caseCard("O-RING")).first();
  await clickButton(ring, /Konfirmasi/i);

  // Freeze the stream so nothing moves while we capture.
  await clickButton(page, /jeda|pause/i, { optional: true });
  await settle(page, 1200);

  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);
  await page.screenshot({ path: path.join(OUT, "dashboard-overview.png") });
  await page.locator(caseCard("O-RING")).first().screenshot({ path: path.join(OUT, "case-block-evidence.png") });
  await page.locator(caseCard("O-CLN")).first().screenshot({ path: path.join(OUT, "case-clone-evidence.png") });
  await page.locator(caseCard("O-NLY")).first().screenshot({ path: path.join(OUT, "case-allow-evidence.png") });
  await page.locator("#risk-memory").screenshot({ path: path.join(OUT, "risk-memory.png") });

  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
    locale: "id-ID",
    timezoneId: "Asia/Jakarta",
  });
  const mobile = await phone.newPage();
  await mobile.goto(BASE, { waitUntil: "networkidle" });
  await mobile.waitForSelector("#cases", { timeout: 30_000 });
  await settle(mobile, 4000);
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 0) console.warn(`phone layout scrolls horizontally by ${overflow}px`);
  await mobile.screenshot({ path: path.join(OUT, "dashboard-phone.png") });

  console.log(`screenshots written to ${OUT}`);
} finally {
  await browser.close();
}
