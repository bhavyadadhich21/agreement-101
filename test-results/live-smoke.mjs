import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const base = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
const dir = fs.readdirSync(base).find(d => d.startsWith('chromium_headless_shell-'));
const exe = path.join(base, dir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
const browser = await chromium.launch({ executablePath: exe });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
const errors = [], external = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));
page.on('request', r => { const u = r.url(); if (!u.startsWith('https://saharan7317.github.io/agreement-101/') && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u); });
const url = 'https://saharan7317.github.io/agreement-101/58c8a0476f.html';
const defaultCfg = JSON.parse(fs.readFileSync(new URL('../clients/default.json', import.meta.url), 'utf8'));
const resp = await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(800);
const info = await page.evaluate(() => ({
  title: document.title,
  robots: document.querySelector('meta[name="robots"]')?.content,
  hasApp: !!document.getElementById('appView') && !document.getElementById('appView').hidden,
  dlDisabled: document.getElementById('downloadBtn').disabled,
  shareDisabled: document.getElementById('shareBtn').disabled,
  hash: window.__BRANDYNX_CONFIG__?.accessHash,
  prefillAmt: window.__BRANDYNX_CONFIG__?.prefill?.packageAmount,
  legalClauses: (document.getElementById('legalDoc')?.textContent || '').length,
  overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  secure: window.isSecureContext,
  hasPK: !!window.PublicKeyCredential
}));
console.log('status', resp.status(), JSON.stringify(info, null, 1));
// quick gating: wrong code rejected, right code ok
await page.fill('#accessCode', 'WRONG-CODE-123'); await page.click('#codeBtn');
await page.waitForTimeout(150);
const wrong = await page.evaluate(() => getComputedStyle(document.getElementById('codeNotice')).display !== 'none' && document.getElementById('codeNotice').className.includes('err') && document.getElementById('codeNotice').textContent.includes('Incorrect'));
await page.fill('#accessCode', defaultCfg.accessCode); await page.click('#codeBtn');
await page.waitForTimeout(150);
const right = await page.evaluate(() => document.getElementById('codeNotice').className.includes('ok') && document.getElementById('codeNotice').textContent.includes('verified'));
console.log('wrong code warn:', wrong, '| right code accepted:', right);
const ui = await page.evaluate((editCode) => ({
  sigTabs: Array.from(document.querySelectorAll('.sig-tab')).map((b) => b.textContent.trim()).join('/'),
  typedRemoved: !document.getElementById('sigTabType'),
  lockedCount: document.querySelectorAll('#appView .locked').length,
  pkgAmountReadonly: document.getElementById('f_packageAmount').readOnly,
  pkgInfo: document.getElementById('packageInfo').textContent.slice(0, 90),
  editHash: window.__BRANDYNX_CONFIG__?.editHash?.slice(0, 12),
  plainEditCode: !!editCode && JSON.stringify(window.__BRANDYNX_CONFIG__).includes(editCode),
  approvalChannels: Array.from(document.getElementById('f_tlApprovalChannel').options).map((o) => o.value).join(','),
  discountTypes: Array.from(document.getElementById('f_discountType').options).map((o) => o.value).join(','),
  phoneCc: document.getElementById('f_clientPhone_cc')?.value,
  phoneCcCount: document.getElementById('f_clientPhone_cc')?.options.length,
  geoBtn: !!document.getElementById('geoBtn'),
  autoRef: document.getElementById('f_agreementRef')?.value,
  autoRefSynced: document.getElementById('f_relatedMsaRef')?.value === document.getElementById('f_agreementRef')?.value,
  fxRate: window.__BRANDYNX_CONFIG__?.fxRate
}), defaultCfg.editCode);
console.log('ui:', JSON.stringify(ui));
// edit password unlock on the live page
await page.fill('#editCodeInput', defaultCfg.editCode); await page.click('#editUnlockBtn');
await page.waitForTimeout(200);
const unlocked = await page.evaluate(() => window.__brandynx.isEditUnlocked() && !document.getElementById('f_packageAmount').readOnly);
await page.click('#editUnlockBtn');
await page.waitForTimeout(150);
const relocked = await page.evaluate(() => !window.__brandynx.isEditUnlocked() && document.getElementById('f_packageAmount').readOnly);
console.log('edit password unlock:', unlocked, '| lock again:', relocked);
console.log('console/page errors:', errors.length, errors.slice(0,3));
console.log('external requests:', external.length, external.slice(0,3));
await browser.close();
