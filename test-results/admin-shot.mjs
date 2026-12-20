import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'test-results');
const base = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
const dirs = fs.existsSync(base) ? fs.readdirSync(base).filter((d) => /^chromium_headless_shell-/.test(d)).sort().reverse() : [];
let exe;
for (const d of dirs) {
  const p = path.join(base, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
  if (fs.existsSync(p)) { exe = p; break; }
}
const browser = await chromium.launch({ executablePath: exe });
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await context.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
const url = pathToFileURL(path.join(ROOT, 'upload', '58c8a0476f.html')).href + '#admin';
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => { const a = window.__brandynx.adminState(); return a.link.length > 100 && !a.busy; }, null, { timeout: 8000 });
await page.fill('#admClientLegalName', 'Nova Cafe LLP');
await page.fill('#admClientEmail', 'owner@novacafe.example');
await page.selectOption('#admPackage', 'essential');
await page.waitForFunction(() => { const a = window.__brandynx.adminState(); return !a.busy && a.link.length > 100; }, null, { timeout: 8000 });
await page.waitForTimeout(250);
await page.screenshot({ path: path.join(OUT, 'admin-view.png'), fullPage: true });
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(200);
const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
await page.screenshot({ path: path.join(OUT, 'admin-mobile.png'), fullPage: true });
console.log('admin screenshots ok; mobile overflow', ov, 'px; errors', errs.length, errs.join(' | '));
await browser.close();
