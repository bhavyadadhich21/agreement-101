// End-to-end tests for the built signing page (headless Chromium via Playwright + CDP virtual authenticator).
// Run: node tests/e2e.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist', '58c8a0476f.html');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'clients', 'default.json'), 'utf8'));
const OUT = path.join(ROOT, 'test-results');
fs.mkdirSync(OUT, { recursive: true });

const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

const failures = [];
let passed = 0;
function check(cond, msg, extra) {
  if (cond) { passed++; console.log('  ok  ' + msg); }
  else { failures.push(msg + (extra ? ' — ' + String(extra).slice(0, 300) : '')); console.log('  FAIL ' + msg + (extra ? ' — ' + String(extra).slice(0, 300) : '')); }
}
function section(t) { console.log('\n# ' + t); }

// ---- static server (http://localhost is a secure context) ----
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const file = path.join(ROOT, 'dist', path.basename(u.pathname));
  if (u.pathname === '/' || u.pathname === '/58c8a0476f.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(DIST));
    return;
  }
  res.writeHead(404); res.end('not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const URL_BASE = `http://localhost:${port}`;
const PAGE_URL = `${URL_BASE}/58c8a0476f.html`;

function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const base = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (fs.existsSync(base)) {
    const dirs = fs.readdirSync(base).filter((d) => /^chromium_headless_shell-/.test(d)).sort().reverse();
    for (const d of dirs) {
      const exe = path.join(base, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return undefined;
}

const browser = await chromium.launch({ executablePath: findChromium() });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const consoleErrors = [];
const pageErrors = [];
const externalRequests = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('request', (r) => {
  const u = r.url();
  if (/^(data:|blob:|about:)/.test(u)) return;
  try { if (new URL(u).origin !== URL_BASE) externalRequests.push(u); } catch (e) { externalRequests.push(u); }
});

async function waitPdf(timeout = 15000) {
  await page.waitForFunction(() => { const p = window.__brandynx && window.__brandynx.getPdf(); return !!p; }, null, { timeout });
  return page.evaluate(() => { const p = window.__brandynx.getPdf(); return { filename: p.filename, pages: p.pages, hash: p.hash, size: p.bytes.length, at: p.at }; });
}
async function waitPdfKeyChange(prevAt, timeout = 15000) {
  await page.waitForFunction((prev) => { const p = window.__brandynx && window.__brandynx.getPdf(); return !!p && p.at !== prev; }, prevAt, { timeout });
  return page.evaluate(() => { const p = window.__brandynx.getPdf(); return { filename: p.filename, pages: p.pages, hash: p.hash, size: p.bytes.length, at: p.at }; });
}
async function state() {
  return page.evaluate(() => {
    const s = window.__brandynx.evaluate();
    return { m1: s.m1, m2: s.m2, m3: s.m3, allOk: s.allOk, missing: s.missing.map((f) => f.id), t: s.t, codeOk: s.codeOk, passkeyOk: s.passkeyOk, sigOk: s.sigOk, consentOk: s.consentOk };
  });
}
const notice = (id) => page.evaluate((i) => { const el = document.getElementById(i); return { text: el.textContent, cls: el.className }; }, id);

try {
  /* ---------- 1. Load ---------- */
  section('Load & privacy');
  await page.goto(PAGE_URL, { waitUntil: 'load' });
  check((await page.title()).includes('Brandynx Sign'), 'page title is Brandynx Sign');
  check((await page.locator('meta[name="robots"]').getAttribute('content')).includes('noindex'), 'robots meta is noindex');
  check(await page.evaluate(() => typeof window.PDFLib === 'object' && typeof window.PDFLib.PDFDocument === 'function'), 'pdf-lib is inlined (no CDN)');
  check(await page.locator('#sec-msa').isVisible(), 'agreement form renders');
  check((await page.locator('#legalDoc h4').count()) === 15, '15 MSA clauses rendered on page');
  const legalText = await page.evaluate(() => document.getElementById('legalDoc').textContent);
  check(legalText.includes('not remedied within [15] days'), 'full clause 11 wording on page');
  check(legalText.includes('50% advance and 50% according to the agreed milestone'), 'full clause 4 wording on page');
  check(legalText.includes('return on ad spend is guaranteed'), 'full clause 7 wording on page');

  /* ---------- 2. SHA-256 ---------- */
  section('SHA-256 matches Node crypto');
  for (const s of ['', 'BRANDYNX', 'BX-SAMPLE-CODE-01', 'héllo · wörld — ₹', 'a'.repeat(1000), 'नमस्ते']) {
    const hex = await page.evaluate((x) => window.__brandynx.sha256Hex(x), s);
    check(hex === sha256(s), 'sha256(' + JSON.stringify(s.length > 20 ? s.slice(0, 20) + '…' : s) + ')');
  }

  /* ---------- 3. Initial gating ---------- */
  section('Initial gating');
  check(await page.locator('#downloadBtn').isDisabled(), 'download disabled initially');
  check(await page.locator('#shareBtn').isDisabled(), 'share disabled initially');
  check(await page.locator('#invoiceBtn').isDisabled(), 'invoice button disabled initially');
  let st = await state();
  check(!st.m1 && !st.m2 && !st.m3 && !st.allOk, '0 of 3 milestones initially');
  check((await page.locator('#progressText').innerText()) === '0 of 3 signing milestones complete', 'progress text 0 of 3');
  const lockedIdsInit = await page.evaluate(() => Array.from(document.querySelectorAll('.locked')).map((e) => e.dataset.field));
  const lockedSet = new Set(lockedIdsInit);
  check(lockedIdsInit.length === cfg.locked.length && cfg.locked.every((id) => lockedSet.has(id)), 'every essential listed in config is locked (' + lockedIdsInit.length + ' of ' + cfg.locked.length + ')');
  for (const id of ['providerLegalName', 'providerTradingName', 'providerSignatoryName', 'packageName', 'packageAmount', 'taxRate', 'advancePercent', 'paymentMethod', 'delReelsQty', 'sowPlatforms', 'tlFeedbackWindow', 'sowRevisionRounds', 'sowExtraRate', 'sowExcluded']) {
    check(lockedSet.has(id) && await page.locator('#f_' + id).getAttribute('readonly') !== null, 'essential field ' + id + ' is locked and read-only');
  }
  check(await page.locator('#f_providerLegalName').getAttribute('readonly') !== null && (await page.inputValue('#f_providerLegalName')) === 'Brandynx — legal contracting party to be confirmed', 'user legal name is prefilled and locked');
  check((await page.inputValue('#f_providerTradingName')) === 'Brandynx' && await page.locator('#f_providerTradingName').getAttribute('readonly') !== null, 'user trading name prefilled and locked');
  check((await page.inputValue('#f_providerSignatoryName')) === 'Authorised Signatory' && (await page.inputValue('#f_providerSignatoryCapacity')) === 'Brandynx', 'user signatory name and capacity prefilled');
  check(await page.locator('#f_providerSignatoryName').getAttribute('readonly') !== null, 'user signatory fields are locked');
  const editableByClient = ['clientLegalName', 'clientEmail', 'clientPhone', 'clientAddress', 'projectName', 'currency', 'additionalAmount', 'discountType', 'discountAmount', 'tlApprovalChannel', 'invoiceNumber', 'invoiceDate', 'invoiceDueDate', 'sowObjective', 'tlBriefDue', 'tlApprovalDetails'];
  for (const id of editableByClient) check(!lockedSet.has(id) && await page.locator('#f_' + id).getAttribute('readonly') === null && !(await page.locator('#f_' + id).isDisabled()), 'client-editable field ' + id + ' is not locked');
  const presetOpts = await page.evaluate(() => Array.from(document.getElementById('f_packagePreset').options).map((o) => o.value));
  check(presetOpts.join(',') === 'custom,essential,growth,premium,elite,enterprise', 'package options offered', presetOpts.join(','));
  check((await page.inputValue('#f_packagePreset')) === 'growth', 'Growth package preselected to match the default prefill');
  const pkgInfoInit = await page.locator('#packageInfo').evaluate((el) => el.textContent);
  check(await page.locator('#packageInfo').isVisible() && pkgInfoInit.includes('Package option · Growth'), 'package info box shown for the selected package', pkgInfoInit.slice(0, 80));
  check(pkgInfoInit.includes('INR 2,20,000.00') && pkgInfoInit.includes('18% GST = INR 2,59,600.00') && pkgInfoInit.includes('50% advance = INR 1,29,800.00'), 'package info shows price, GST and advance', pkgInfoInit);
  check(pkgInfoInit.includes('Platforms / channels: Up to 2 social media platforms') && pkgInfoInit.includes('Client feedback window: 2 business days') && pkgInfoInit.includes('Included revision rounds: 2'), 'package info shows process details', pkgInfoInit);
  check(pkgInfoInit.includes('Consistency with a stronger growth rhythm') && pkgInfoInit.includes('16 total videos per month (12 standard + 4 bonus)') && pkgInfoInit.includes('Priority communication and a monthly strategy review.'), 'package info shows catalogue details (ideal for, video value, service & support)', pkgInfoInit);
  const addonInfo = await page.evaluate(() => ({ hidden: document.getElementById('addonRef').hidden, count: document.querySelectorAll('#addonList .addon-item').length, text: document.getElementById('addonList').textContent }));
  check(!addonInfo.hidden && addonInfo.count === 9 && addonInfo.text.includes('Logo & brand identity') && addonInfo.text.includes('USD 1,500'), 'optional add-ons reference lists the 9 catalogue add-ons', JSON.stringify({ hidden: addonInfo.hidden, count: addonInfo.count }));
  const roleInPage = await page.evaluate(() => document.getElementById('appView').textContent);
  check(!/Service Provider|Service provider/i.test(roleInPage), 'no "Service Provider" role text remains in the signing view');
  const legalText2 = await page.evaluate(() => document.getElementById('legalDoc').textContent);
  check(/the User will perform only the services/i.test(legalText2) && !/Service Provider/i.test(legalText2), 'MSA clauses use the User / Client roles');
  check(await page.locator('#f_packageAmount').getAttribute('readonly') !== null, 'package amount is locked');
  check(!(await page.locator('#f_currency').isDisabled()), 'currency select is editable');
  const curOpts = await page.evaluate(() => Array.from(document.getElementById('f_currency').options).map((o) => o.value));
  check(curOpts.join(',') === 'INR,USD' && (await page.inputValue('#f_currency')) === 'INR', 'currency offers INR and USD with INR prefilled', curOpts.join(','));
  const chanOpts = await page.evaluate(() => Array.from(document.getElementById('f_tlApprovalChannel').options).map((o) => o.value));
  check(chanOpts.join(',') === 'Email,WhatsApp,Instagram,Facebook,TikTok,Project tool' && (await page.inputValue('#f_tlApprovalChannel')) === 'WhatsApp', 'approval channel offers Email, WhatsApp, Instagram, Facebook, TikTok, Project tool', chanOpts.join(','));
  const discTypeOpts = await page.evaluate(() => Array.from(document.getElementById('f_discountType').options).map((o) => o.value));
  check(discTypeOpts.join(',') === 'Amount,Percentage' && (await page.inputValue('#f_discountType')) === 'Amount', 'discount type offers Amount and Percentage with Amount default', discTypeOpts.join(','));
  const autoRefInit = await page.inputValue('#f_agreementRef');
  check(/^BRX\/MSA\/\d{4}\/001$/.test(autoRefInit), 'agreement reference is auto-generated serial-wise (BRX/MSA/<year>/001): ' + autoRefInit);
  check((await page.inputValue('#f_relatedMsaRef')) === autoRefInit, 'related MSA reference auto-synced from the generated serial');
  const initYear = new Date().getFullYear();
  const autoQuoteInit = await page.inputValue('#f_quoteNumber');
  const autoSowInit = await page.inputValue('#f_sowNumber');
  check(autoQuoteInit === 'BRX/Q/' + initYear + '/001 v1', 'quotation number/version auto-filled from the agreement serial: ' + autoQuoteInit);
  check(autoSowInit === 'BRX/SOW/' + initYear + '/001 v1', 'SOW number/version auto-filled from the agreement serial: ' + autoSowInit);
  check((await page.inputValue('#f_sowRelatedRefs')) === autoRefInit + ' / ' + autoQuoteInit, 'SOW related references show MSA + quotation number/version', await page.inputValue('#f_sowRelatedRefs'));
  check(await page.locator('#f_quoteNumber').getAttribute('readonly') === null && await page.locator('#f_sowNumber').getAttribute('readonly') === null, 'quotation and SOW number/version stay editable');
  await page.fill('#f_agreementRef', 'BRX/MSA/' + initYear + '/007');
  check((await page.inputValue('#f_quoteNumber')) === 'BRX/Q/' + initYear + '/007 v1' && (await page.inputValue('#f_sowNumber')) === 'BRX/SOW/' + initYear + '/007 v1', 'editing the agreement reference re-numbers quotation and SOW with the same serial and version');
  check((await page.inputValue('#f_sowRelatedRefs')) === 'BRX/MSA/' + initYear + '/007 / BRX/Q/' + initYear + '/007 v1', 'SOW related references follow the re-numbered quotation');
  await page.fill('#f_agreementRef', autoRefInit);
  check((await page.inputValue('#f_quoteNumber')) === autoQuoteInit && (await page.inputValue('#f_sowNumber')) === autoSowInit, 'restoring the agreement reference restores the auto quotation and SOW numbers');
  const dialInit = await page.evaluate(() => { const s = document.getElementById('f_clientPhone_cc'); return { val: s ? s.value : null, first: s ? s.options[0].textContent : '', count: s ? s.options.length : 0, uk: s ? Array.from(s.options).some((o) => o.value === '+44') : false, us: s ? Array.from(s.options).some((o) => o.value === '+1') : false }; });
  check(dialInit.val === '+91' && dialInit.first === '+91 India' && dialInit.count >= 30 && dialInit.uk && dialInit.us, 'client phone has a country code selector defaulting to +91 India with other countries', JSON.stringify(dialInit));
  check(await page.locator('#geoBtn').isVisible(), 'client address has a Use current location button');
  const hlInit = await page.evaluate(() => ({
    nameBlank: document.getElementById('f_clientLegalName').classList.contains('needs-fill'),
    nameWrap: !!document.getElementById('f_clientLegalName').closest('.field').classList.contains('missing-field'),
    refBlank: document.getElementById('f_agreementRef').classList.contains('needs-fill'),
    phoneBlank: document.getElementById('f_clientPhone').classList.contains('needs-fill'),
    count: document.querySelectorAll('#appView .needs-fill').length,
    legend: document.getElementById('missingLegendText').textContent,
    legendOk: document.getElementById('missingLegend').classList.contains('all-ok')
  }));
  check(hlInit.nameBlank && hlInit.nameWrap && hlInit.count > 0 && !hlInit.legendOk && /\d+ essential fields? (is|are) still blank/.test(hlInit.legend), 'blank essential fields are highlighted and counted in the legend', JSON.stringify(hlInit));
  check(!hlInit.refBlank && !hlInit.phoneBlank, 'auto-filled serial and optional phone are not highlighted');
  const hlStyle = await page.evaluate(() => { const c = getComputedStyle(document.getElementById('f_clientLegalName')); return { bg: c.backgroundColor, bc: c.borderTopColor }; });
  check(hlStyle.bg === 'rgb(246, 236, 225)' && hlStyle.bc === 'rgb(200, 162, 122)', 'blank essential field shows a light brown background and tan border', JSON.stringify(hlStyle));
  await page.fill('#f_clientLegalName', 'Acme Interiors Pvt Ltd');
  check(!(await page.evaluate(() => document.getElementById('f_clientLegalName').classList.contains('needs-fill'))), 'typing in a highlighted field clears the highlight');
  await page.fill('#f_clientLegalName', '');
  check(await page.evaluate(() => document.getElementById('f_clientLegalName').classList.contains('needs-fill')), 'clearing an essential field brings the light brown highlight back');
  for (const id of ['providerGstin', 'invoiceNumber', 'invoiceDate', 'invoiceDueDate']) {
    check(await page.locator('#f_' + id).count() === 1, 'field #f_' + id + ' exists');
  }
  check(await page.locator('#f_providerGstin').inputValue() === '', 'GSTIN slot is empty by default (not invented)');
  check(await page.locator('#sigTabType').count() === 0, 'typed signature option removed from the page');
  check(await page.locator('#sigTabDraw').getAttribute('aria-selected') === 'true' && await page.locator('#sigTabUpload').getAttribute('aria-selected') === 'false', 'signature offers Draw and Upload only, Draw default');
  check(await page.locator('#sigPaneDraw').isVisible() && await page.locator('#sigPaneUpload').isHidden(), 'draw pad visible by default, upload hidden');

  /* ---------- 4. Passkey before code ---------- */
  section('Passkey requires access code first');
  await page.click('#passkeyBtn');
  let pn = await notice('passkeyNotice');
  check(pn.cls.includes('warn') && /access code/i.test(pn.text), 'passkey before code shows warning', pn.text);
  st = await state();
  check(!st.passkeyOk, 'passkey not verified without code');

  /* ---------- 5. Access code ---------- */
  section('Access code');
  await page.fill('#accessCode', 'WRONG-CODE');
  await page.click('#codeBtn');
  let cn = await notice('codeNotice');
  check(cn.cls.includes('err'), 'wrong code rejected', cn.text);
  check(!(await state()).codeOk, 'codeOk false for wrong code');
  await page.fill('#accessCode', 'BRANDYNX');
  await page.click('#codeBtn');
  check(!(await state()).codeOk, 'old demo code BRANDYNX no longer accepted');
  await page.fill('#accessCode', cfg.accessCode);
  await page.click('#codeBtn');
  cn = await notice('codeNotice');
  check(cn.cls.includes('ok'), 'correct code accepted', cn.text);
  st = await state();
  check(st.codeOk && !st.m2, 'code ok but milestone 2 still pending without passkey');

  /* ---------- 6. Passkey with virtual authenticator ---------- */
  section('Passkey (CDP virtual authenticator)');
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true }
  });
  await page.click('#passkeyBtn');
  await page.waitForFunction(() => window.__brandynx.getState().passkey.ok === true, null, { timeout: 15000 });
  pn = await notice('passkeyNotice');
  check(pn.cls.includes('ok'), 'passkey create flow verified', pn.text);
  const pk1 = await page.evaluate(() => window.__brandynx.getState().passkey);
  check(pk1.method === 'registered', 'first passkey flow used create/registered', pk1.method);
  st = await state();
  check(st.passkeyOk && st.m2, 'milestone 2 complete after code + passkey');
  // second attempt exercises the in-memory credential assertion path (get)
  await page.click('#passkeyBtn');
  await page.waitForFunction(() => { const p = window.__brandynx.getState().passkey; return p.ok && p.method === 'assertion'; }, null, { timeout: 15000 });
  pn = await notice('passkeyNotice');
  const pk2 = await page.evaluate(() => window.__brandynx.getState().passkey);
  check(pk2.ok && pk2.method === 'assertion', 'second passkey flow used existing credential assertion', JSON.stringify(pk2));
  check(pn.cls.includes('ok'), 'second passkey notice ok', pn.text);

  /* ---------- 6b. Locked essentials + edit password ---------- */
  section('Locked essentials and edit password');
  check(await page.locator('#editCodeInput').isVisible() && (await page.locator('#editCodeInput').getAttribute('type')) === 'password', 'edit password input shown');
  await page.fill('#editCodeInput', 'WRONG-EDIT-PW');
  await page.click('#editUnlockBtn');
  let en = await notice('editNotice');
  check(en.cls.includes('err') && /Incorrect edit password/.test(en.text), 'wrong edit password rejected', en.text);
  check(!(await page.evaluate(() => window.__brandynx.isEditUnlocked())) && await page.locator('#f_packageAmount').getAttribute('readonly') !== null, 'fields stay locked after wrong password');
  await page.fill('#editCodeInput', cfg.editCode);
  await page.click('#editUnlockBtn');
  en = await notice('editNotice');
  check(en.cls.includes('ok') && await page.evaluate(() => window.__brandynx.isEditUnlocked()), 'correct edit password unlocks editing', en.text);
  check(await page.locator('#editUnlockBtn').innerText() === 'Lock again', 'unlock button switches to Lock again');
  check(await page.locator('#f_providerLegalName').getAttribute('readonly') === null && await page.locator('#f_packageAmount').getAttribute('readonly') === null && await page.locator('#f_sowPlatforms').getAttribute('readonly') === null, 'locked essentials become editable after unlock');
  const badgeTexts = await page.evaluate(() => Array.from(document.querySelectorAll('#appView .lock-badge:not(.soft)')).map((e) => e.textContent));
  check(badgeTexts.length >= 30 && badgeTexts.every((t) => t === 'Unlocked'), 'all lock badges show Unlocked', badgeTexts.slice(0, 3).join(','));
  await page.fill('#f_taxRate', '12');
  await page.waitForTimeout(150);
  check((await page.inputValue('#f_taxRate')) === '12', 'unlocked tax rate accepts a manual edit');
  await page.fill('#f_taxRate', '18');
  await page.fill('#f_packageAmount', '230000');
  await page.waitForTimeout(150);
  check((await page.inputValue('#f_packagePreset')) === 'custom' && await page.locator('#packageInfo').isHidden(), 'manual package edit switches to Custom and hides package info');
  await page.selectOption('#f_packagePreset', 'growth');
  check((await page.inputValue('#f_packageAmount')) === '220000' && await page.locator('#packageInfo').isVisible(), 'reselecting a package rewrites the locked amount');
  await page.click('#editUnlockBtn');
  en = await notice('editNotice');
  check(en.cls.includes('info') && !(await page.evaluate(() => window.__brandynx.isEditUnlocked())), 'Lock again locks the fields', en.text);
  check(await page.locator('#f_providerLegalName').getAttribute('readonly') !== null && await page.locator('#f_packageAmount').getAttribute('readonly') !== null && await page.locator('#f_taxRate').getAttribute('readonly') !== null, 'essentials read-only again after locking');
  check((await page.locator('#editUnlockBtn').innerText()) === 'Unlock editing', 'unlock button label restored');
  await page.fill('#editCodeInput', cfg.editCode);
  await page.click('#editUnlockBtn');
  check(await page.evaluate(() => window.__brandynx.isEditUnlocked()), 'edit password unlocks again in the same session');

  /* ---------- 7. Details validation ---------- */
  section('Details validation');
  const FILL = {
    agreementRef: 'BRX/MSA/2026/001',
    effectiveDate: '2026-12-19',
    clientLegalName: 'Acme Interiors Pvt Ltd',
    clientAddress: '12 MG Road, Indore, Madhya Pradesh 452001 — Contact: Priya Sharma',
    clientEmail: 'priya@acmeinteriors.example',
    clientPhone: '98765 43210',
    quoteNumber: 'BRX/Q/2026/001 v1',
    quoteIssueDate: '2026-12-19',
    quoteValidUntil: '2027-01-02',
    projectName: 'Instagram growth — Q1 2027',
    servicePeriodFrom: '2027-01-01',
    servicePeriodTo: '2027-03-31',
    sowNumber: 'BRX/SOW/2026/001 v1',
    sowStartDate: '2027-01-01',
    sowEndDate: '2027-03-31',
    sowContact: 'Priya Sharma, Marketing Head — priya@acmeinteriors.example',
    sowPlatforms: 'Instagram, Facebook, YouTube Shorts',
    sowObjective: 'Increase qualified interior design enquiries through consistent short-form content',
    tlBriefDue: '2026-12-26',
    tlFirstDraft: '2027-01-03',
    tlFeedbackWindow: '3 business days',
    tlFinalDelivery: '2027-01-10 onwards',
    tlApprovalDetails: 'Brandynx × Acme Instagram thread',
    sowExtraRate: 'INR 1,500 per extra revision or out-of-scope deliverable',
    sowClientAssets: 'Logo, product photographs, project photos and Instagram account access',
    sowClientApproval: 'Client reviews captions, claims and offers before publishing',
    providerGstin: '27ABCDE1234F1Z5',
    invoiceNumber: 'BRX/INV/2026/001',
    invoiceDate: '2026-12-19',
    invoiceDueDate: '2027-01-02'
  };
  await page.fill('#f_clientEmail', 'not-an-email');
  await page.locator('#f_clientEmail').dispatchEvent('input');
  const lockedIds = new Set(await page.evaluate(() => Array.from(document.querySelectorAll('.locked')).map((e) => e.dataset.field)));
  for (const [id, val] of Object.entries(FILL)) {
    if (id === 'clientEmail' || lockedIds.has(id)) continue;
    const el = page.locator('#f_' + id);
    await el.fill(val);
  }
  st = await state();
  check(!st.m1, 'invalid email keeps milestone 1 incomplete');
  await page.fill('#f_clientEmail', FILL.clientEmail);
  await page.waitForFunction(() => window.__brandynx.evaluate().m1 === true, null, { timeout: 5000 });
  st = await state();
  check(st.m1 && st.missing.length === 0, 'milestone 1 complete after all required fields + valid email');
  check(await page.locator('#ms1').evaluate((el) => el.classList.contains('done')), 'milestone 1 marked done');
  const hlAfter = await page.evaluate(() => ({ count: document.querySelectorAll('#appView .needs-fill').length, legend: document.getElementById('missingLegendText').textContent, ok: document.getElementById('missingLegend').classList.contains('all-ok') }));
  check(hlAfter.count === 0 && hlAfter.ok && hlAfter.legend === 'All essential fields are filled.', 'no highlights remain once all essential fields are filled', JSON.stringify(hlAfter));
  check((await page.inputValue('#f_quoteClientName')) === FILL.clientLegalName, 'quote client name auto-synced');
  check((await page.inputValue('#f_relatedMsaRef')) === FILL.agreementRef, 'related MSA ref auto-synced');
  check((await page.inputValue('#f_sowProject')) === FILL.projectName, 'SOW project auto-synced');
  check((await page.inputValue('#f_quoteClientContact')) === FILL.clientEmail, 'quote contact auto-synced');
  check((await page.inputValue('#f_sowRelatedRefs')) === FILL.agreementRef + ' / ' + FILL.quoteNumber, 'SOW related refs auto-synced', await page.inputValue('#f_sowRelatedRefs'));

  /* phone country code + approval channel */
  await page.selectOption('#f_tlApprovalChannel', 'Instagram');
  check((await page.inputValue('#f_tlApprovalChannel')) === 'Instagram', 'approval channel can be set to Instagram');
  check((await page.inputValue('#f_clientPhone_cc')) === '+91' && (await page.inputValue('#f_clientPhone')) === '98765 43210', 'client phone holds +91 India and the local number');
  check((await page.evaluate(() => window.__brandynx.values().clientPhone)) === '+91 98765 43210', 'phone value combines +91 and the number');
  await page.selectOption('#f_clientPhone_cc', '+44');
  check((await page.evaluate(() => window.__brandynx.values().clientPhone)) === '+44 98765 43210', 'changing the country code to UK (+44) updates the combined phone');
  await page.selectOption('#f_clientPhone_cc', '+91');
  check((await page.evaluate(() => window.__brandynx.values().clientPhone)) === '+91 98765 43210', 'switching back to +91 restores the Indian phone value');

  /* 7a. Client address: use current location */
  section('Client address: use current location');
  await page.evaluate(() => {
    window.__origFetch = window.fetch;
    window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ display_name: '12 MG Road, Indore, Madhya Pradesh, India' }) });
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (ok) => ok({ coords: { latitude: 22.719568, longitude: 75.857727 } }) } });
  });
  await page.click('#geoBtn');
  await page.waitForFunction(() => /GPS pin: 22\.719568, 75\.857727/.test(document.getElementById('f_clientAddress').value), null, { timeout: 5000 });
  const addrGeo = await page.inputValue('#f_clientAddress');
  check(addrGeo === '12 MG Road, Indore, Madhya Pradesh, India (GPS pin: 22.719568, 75.857727)', 'Use current location fills the looked-up address plus the GPS pin', addrGeo);
  const geoN = await notice('geoNotice');
  check(geoN.cls.includes('ok') && /current location/i.test(geoN.text), 'location notice confirms the address was filled', geoN.text);
  await page.evaluate(() => { window.fetch = () => Promise.reject(new Error('offline')); });
  await page.click('#geoBtn');
  await page.waitForFunction(() => /maps\?q=22\.719568,75\.857727/.test(document.getElementById('f_clientAddress').value), null, { timeout: 5000 });
  const addrGeoFallback = await page.inputValue('#f_clientAddress');
  check(addrGeoFallback.includes('GPS pin: 22.719568, 75.857727') && addrGeoFallback.includes('https://www.google.com/maps?q=22.719568,75.857727'), 'location falls back to GPS pin + map link when the lookup fails', addrGeoFallback);
  await page.evaluate(() => { Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (ok, err) => err({ code: 1 }) } }); });
  await page.click('#geoBtn');
  await page.waitForFunction(() => document.getElementById('geoNotice').className.includes('warn'), null, { timeout: 5000 });
  check((await notice('geoNotice')).text.includes('permission was denied'), 'denied location permission shows a clear warning', (await notice('geoNotice')).text);
  await page.evaluate(() => { window.fetch = window.__origFetch; });
  await page.fill('#f_clientAddress', FILL.clientAddress);
  check((await page.inputValue('#f_clientAddress')) === FILL.clientAddress, 'address remains editable after using the location button');

  /* ---------- 7b. Package preset options ---------- */
  section('Package options');
  check((await page.inputValue('#f_packagePreset')) === 'custom', 'filling editable process values switched the package option to Custom');
  await page.selectOption('#f_packagePreset', 'essential');
  check((await page.inputValue('#f_packageName')) === 'Essential — Monthly Social Media Retainer', 'Essential preset fills package name', await page.inputValue('#f_packageName'));
  check((await page.inputValue('#f_packageAmount')) === '132000', 'Essential preset fills package amount (USD 1,500 × 88)');
  check((await page.inputValue('#f_delReelsQty')) === '8 standard + 2 bonus = 10 / month' && (await page.inputValue('#f_delReportingQty')) === 'Monthly', 'Essential preset fills deliverables');
  check((await page.inputValue('#f_sowPlatforms')) === 'Instagram (1 platform)' && (await page.inputValue('#f_tlFeedbackWindow')) === '3 business days' && (await page.inputValue('#f_sowRevisionRounds')) === '2', 'Essential preset fills process fields (platforms, feedback window, revisions)', [await page.inputValue('#f_sowPlatforms'), await page.inputValue('#f_tlFeedbackWindow'), await page.inputValue('#f_sowRevisionRounds')].join(' | '));
  check((await page.inputValue('#f_tlFinalDelivery')).startsWith('Monthly retainer') && (await page.inputValue('#f_sowAssumptions')).startsWith('Monthly retainer. 10 total short-form videos'), 'Essential preset fills delivery cadence and assumptions');
  const pkgInfoEssential = await page.locator('#packageInfo').evaluate((el) => el.textContent);
  check(pkgInfoEssential.includes('Package option · Essential') && pkgInfoEssential.includes('INR 1,32,000.00 + 18% GST = INR 1,55,760.00 · 50% advance = INR 77,880.00'), 'package info updates to Essential price and advance', pkgInfoEssential);
  check(pkgInfoEssential.includes('Platforms / channels: Instagram (1 platform)') && pkgInfoEssential.includes('Included revision rounds: 2') && pkgInfoEssential.includes('10 total videos per month (8 standard + 2 bonus)'), 'package info updates to Essential process and video value');
  check(await page.evaluate(() => document.getElementById('tPkg').textContent === 'INR 1,32,000.00' && document.getElementById('tTotal').textContent === 'INR 1,55,760.00'), 'totals recompute for Essential (1,32,000 + 18% = 1,55,760)');
  await page.selectOption('#f_packagePreset', 'premium');
  check((await page.inputValue('#f_packageName')) === 'Premium — Monthly Social Media Retainer' && (await page.inputValue('#f_packageAmount')) === '352000', 'Premium preset fills name and amount');
  check((await page.inputValue('#f_delReelsQty')) === '16 standard + 6 bonus = 22 / month' && (await page.inputValue('#f_delStrategyQty')) === 'Monthly', 'Premium preset fills deliverables');
  check((await page.inputValue('#f_sowPlatforms')) === 'Up to 3 social media platforms' && (await page.inputValue('#f_tlFeedbackWindow')) === '1 business day' && (await page.inputValue('#f_sowRevisionRounds')) === '2', 'Premium preset fills process fields');
  check((await page.inputValue('#f_tlFinalDelivery')).startsWith('Monthly retainer') && (await page.inputValue('#f_sowAssumptions')).includes('22 total short-form videos per month (16 standard + 6 bonus)'), 'Premium preset fills delivery cadence and assumptions');
  const pkgInfoPremium = await page.locator('#packageInfo').evaluate((el) => el.textContent);
  check(pkgInfoPremium.includes('Package option · Premium') && pkgInfoPremium.includes('INR 3,52,000.00 + 18% GST = INR 4,15,360.00 · 50% advance = INR 2,07,680.00'), 'package info updates to Premium price', pkgInfoPremium);
  await page.selectOption('#f_packagePreset', 'elite');
  check((await page.inputValue('#f_packageName')) === 'Elite Brand Partner — Monthly Social Media Retainer' && (await page.inputValue('#f_packageAmount')) === '528000', 'Elite preset fills name and amount');
  check((await page.inputValue('#f_delReelsQty')) === '20 standard + 8 bonus = 28 / month' && (await page.inputValue('#f_delReportingQty')) === 'Weekly + monthly', 'Elite preset fills deliverables');
  check((await page.inputValue('#f_sowPlatforms')) === 'Up to 4 social media platforms' && (await page.inputValue('#f_tlFeedbackWindow')) === '1 business day' && (await page.inputValue('#f_sowRevisionRounds')) === '2', 'Elite preset fills process fields');
  const pkgInfoElite = await page.locator('#packageInfo').evaluate((el) => el.textContent);
  check(pkgInfoElite.includes('Package option · Elite Brand Partner') && pkgInfoElite.includes('INR 5,28,000.00 + 18% GST = INR 6,23,040.00 · 50% advance = INR 3,11,520.00') && pkgInfoElite.includes('28 total videos per month (20 standard + 8 bonus)'), 'package info updates to Elite price and video value', pkgInfoElite);
  await page.selectOption('#f_packagePreset', 'enterprise');
  check((await page.inputValue('#f_packageName')) === 'Enterprise — Custom Engagement (monthly, custom-scoped)' && (await page.inputValue('#f_packageAmount')) === '704000', 'Enterprise preset fills name and starting amount');
  check((await page.inputValue('#f_delReelsQty')) === 'Custom' && (await page.inputValue('#f_tlFeedbackWindow')) === 'As agreed in writing', 'Enterprise preset fills custom deliverables and feedback window');
  const pkgInfoEnterprise = await page.locator('#packageInfo').evaluate((el) => el.textContent);
  check(pkgInfoEnterprise.includes('Package option · Enterprise') && pkgInfoEnterprise.includes('INR 7,04,000.00 + 18% GST = INR 8,30,720.00 · 50% advance = INR 4,15,360.00') && pkgInfoEnterprise.includes('USD 8,000–USD 12,000'), 'package info shows Enterprise starting fee and indicative range', pkgInfoEnterprise);
  await page.selectOption('#f_packagePreset', 'growth');
  check((await page.inputValue('#f_packageAmount')) === '220000' && (await page.inputValue('#f_delReelsQty')) === '12 standard + 4 bonus = 16 / month' && (await page.inputValue('#f_delReportingNotes')) === 'Monthly analytics and monthly strategy review; priority communication', 'Growth preset restores the default package and deliverables');
  check((await page.inputValue('#f_sowPlatforms')) === 'Up to 2 social media platforms' && (await page.inputValue('#f_tlFeedbackWindow')) === '2 business days' && (await page.inputValue('#f_sowRevisionRounds')) === '2', 'Growth preset restores the process fields');
  check((await page.inputValue('#f_tlFinalDelivery')).startsWith('Monthly retainer') && (await page.inputValue('#f_sowAssumptions')).startsWith('Monthly retainer. 16 total short-form videos'), 'Growth preset restores delivery cadence and assumptions');
  const pkgInfoGrowth = await page.locator('#packageInfo').evaluate((el) => el.textContent);
  check(pkgInfoGrowth.includes('Package option · Growth') && pkgInfoGrowth.includes('INR 2,20,000.00 + 18% GST = INR 2,59,600.00 · 50% advance = INR 1,29,800.00'), 'package info back to Growth price', pkgInfoGrowth);
  await page.fill('#f_packageAmount', '230000');
  check((await page.inputValue('#f_packagePreset')) === 'custom' && await page.locator('#packageInfo').isHidden(), 'manual edit switches the package option to Custom');
  await page.fill('#f_tlFeedbackWindow', '5 business days');
  await page.selectOption('#f_packagePreset', 'growth');
  check((await page.inputValue('#f_packageAmount')) === '220000' && (await page.inputValue('#f_packagePreset')) === 'growth' && (await page.inputValue('#f_tlFeedbackWindow')) === '2 business days', 'reselecting Growth restores the preset values');
  await page.click('#editUnlockBtn');
  check(!(await page.evaluate(() => window.__brandynx.isEditUnlocked())) && await page.locator('#f_packageAmount').getAttribute('readonly') !== null && (await page.inputValue('#f_packageAmount')) === '220000' && await page.locator('#f_sowPlatforms').getAttribute('readonly') !== null, 'essentials locked again before signing, values kept');
  st = await state();
  check(st.m1 && st.allOk === false && st.missing.length === 0, 'preset changes keep milestone 1 valid');

  /* ---------- 8. Totals ---------- */
  section('Live totals');
  const totals = async () => page.evaluate(() => ['tPkg', 'tAdd', 'tDisc', 'tSub', 'tRate', 'tTax', 'tTotal', 'tAdv', 'tBal'].reduce((o, id) => { o[id] = document.getElementById(id).textContent; return o; }, {}));
  let t = await totals();
  check(t.tPkg === 'INR 2,20,000.00' && t.tTax === 'INR 39,600.00' && t.tTotal === 'INR 2,59,600.00', 'prefill totals: 2,20,000 + 18% = 2,59,600', JSON.stringify(t));
  check(t.tAdv === 'INR 1,29,800.00' && t.tBal === 'INR 1,29,800.00', 'advance 50% and balance computed');
  await page.fill('#f_additionalDesc', 'One-off brand shoot edit');
  await page.fill('#f_additionalAmount', '5000');
  await page.fill('#f_discountDesc', 'Annual commitment');
  await page.fill('#f_discountAmount', '2000');
  t = await totals();
  check(t.tSub === 'INR 2,23,000.00' && t.tTax === 'INR 40,140.00' && t.tTotal === 'INR 2,63,140.00', 'live total: 220000 + 5000 - 2000 = 223000, +18% = 263140', JSON.stringify(t));
  await page.selectOption('#f_discountType', 'Percentage');
  await page.fill('#f_discountAmount', '10');
  t = await totals();
  check(t.tDisc === '-INR 22,500.00 (10%)' && t.tSub === 'INR 2,02,500.00' && t.tTax === 'INR 36,450.00' && t.tTotal === 'INR 2,38,950.00', 'percentage discount: 10% of 225,000 = 22,500 off, total 238,950', JSON.stringify(t));
  await page.fill('#f_discountAmount', '150');
  st = await state();
  check(!st.m1 && (await notice('totalNotice')).text.includes('Discount percentage cannot exceed 100%'), 'discount percentage above 100 blocks milestone 1');
  await page.fill('#f_discountAmount', '260000');
  st = await state();
  check(!st.m1 && (await notice('totalNotice')).cls.includes('warn'), 'discount above subtotal blocks milestone 1 (amount mode)');
  await page.selectOption('#f_discountType', 'Amount');
  await page.fill('#f_additionalAmount', '0');
  await page.fill('#f_additionalAmount', '');
  await page.fill('#f_discountDesc', '');
  await page.fill('#f_discountAmount', '0');
  await page.locator('#f_discountAmount').fill('0');
  await page.locator('#f_additionalDesc').fill('');
  t = await totals();
  check(t.tTotal === 'INR 2,59,600.00', 'totals return to 2,59,600.00', JSON.stringify(t));

  /* ---------- 9. Consent & signature ---------- */
  section('Consent & signature');
  await page.fill('#signatoryName', 'Priya Sharma');
  await page.fill('#signatoryCapacity', 'Managing Director');
  st = await state();
  check(!st.sigOk && await page.locator('#downloadBtn').isDisabled(), 'download disabled: no signature yet');
  check(await page.locator('#sigTabDraw').getAttribute('aria-selected') === 'true' && await page.locator('#sigPaneDraw').isVisible() && await page.locator('#sigPaneUpload').isHidden(), 'draw pad shown by default (no typed option)');
  check((await page.locator('#sigMeta').innerText()).includes('Draw your signature'), 'preview meta prompts to draw');
  check(await page.locator('#sigPreviewImg').isHidden(), 'preview image hidden before signing');
  await page.check('#consentAge');
  await page.locator('#sigPad').scrollIntoViewIfNeeded();
  const padBox = await page.locator('#sigPad').boundingBox();
  check(!!padBox && padBox.width > 200 && padBox.height >= 140, 'draw pad has usable size (' + (padBox ? Math.round(padBox.width) + 'x' + Math.round(padBox.height) : 'none') + ')');
  await page.mouse.move(padBox.x + 40, padBox.y + padBox.height * 0.7);
  await page.mouse.down();
  for (let i = 1; i <= 14; i++) {
    const px = padBox.x + 40 + (padBox.width - 90) * (i / 14);
    const py = padBox.y + padBox.height * (0.55 + 0.22 * Math.sin(i * 1.1));
    await page.mouse.move(px, py, { steps: 2 });
  }
  await page.mouse.up();
  await page.waitForFunction(() => window.__brandynx.evaluate().sigOk === true, null, { timeout: 5000 });
  st = await state();
  check(st.sigOk && !st.m3 && await page.locator('#downloadBtn').isDisabled(), 'download still disabled: only one checkbox ticked');
  await page.check('#consentTerms');
  st = await state();
  check(st.sigOk && st.consentOk && st.m3 && st.allOk, 'milestone 3 complete (drawn signature + both consents)');
  check(!(await page.locator('#downloadBtn').isDisabled()), 'download enabled when all 3 milestones complete');
  check(!(await page.locator('#shareBtn').isDisabled()), 'share enabled when all 3 milestones complete');
  check(await page.locator('#sigPreviewImg').isVisible(), 'signature preview image shown');
  const sigMetaDraw0 = await page.locator('#sigMeta').innerText();
  check(/Hand-drawn signature/.test(sigMetaDraw0) && await page.locator('#sigMeta').evaluate((el) => el.className.includes('ok')), 'preview meta says hand-drawn', sigMetaDraw0);
  await page.uncheck('#consentTerms');
  check(await page.locator('#downloadBtn').isDisabled(), 'unchecking consent disables download again');
  await page.check('#consentTerms');
  st = await state();
  check(st.allOk, 'all ok again after restoring consent');
  check(await page.locator('#ms2').evaluate((el) => el.classList.contains('done')) && await page.locator('#ms3').evaluate((el) => el.classList.contains('done')), 'milestones 2 and 3 marked done');

  /* screenshots for visual review */
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, 'desktop-top.png') });
  await page.screenshot({ path: path.join(OUT, 'desktop-full.png'), fullPage: true });

  /* ---------- 10. PDF generation & download ---------- */
  section('PDF generation & download');
  let pdf = await waitPdf();
  check(pdf.pages >= 10, 'PDF has expected page count (' + pdf.pages + ')');
  check(/\.pdf$/.test(pdf.filename), 'filename ends with .pdf: ' + pdf.filename);
  check(/^[0-9a-f]{64}$/.test(pdf.hash), 'document hash is 64-char hex');
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#downloadBtn')]);
  const dlPath = path.join(OUT, 'downloaded.pdf');
  await download.saveAs(dlPath);
  const dlBytes = fs.readFileSync(dlPath);
  check(dlBytes.length > 20000, 'downloaded PDF size ' + (dlBytes.length / 1024).toFixed(1) + ' KB');
  check(dlBytes.slice(0, 5).toString() === '%PDF-', 'downloaded file has %PDF header');
  check(download.suggestedFilename() === pdf.filename, 'download filename matches: ' + download.suggestedFilename());
  check((await notice('pdfNotice')).cls.includes('ok'), 'download notice ok');

  const txtPath = path.join(OUT, 'downloaded.txt');
  execFileSync('pdftotext', ['-enc', 'UTF-8', '-layout', dlPath, txtPath]);
  const pdfText = fs.readFileSync(txtPath, 'utf8');
  const flatRaw = pdfText.replace(/\s+/g, ' ');
  const flat = flatRaw.replace(/--/g, '—'); // pdftotext renders the em dash as --
  const mustHave = [
    'BRANDYNX', 'CLIENT DOCUMENTATION SYSTEM', 'MASTER SERVICE AGREEMENT',
    'BRX/MSA/2026/001', 'Acme Interiors Pvt Ltd', 'priya@acmeinteriors.example',
    '1. Appointment and documents', '4. Fees, taxes and payment', '7. Advertising and platform outcomes',
    '11. Term, suspension and termination', 'not remedied within [15] days', '14. Entire agreement and order of precedence',
    '15. Signatures', 'Witness 1', 'Witness 2', 'SIGNED — USER', 'For the User', "User's full legal name",
    'User stamp / seal — affixed by Brandynx',
    'Electronically signed by the Client and the User — countersigned and stamped',
    'DIGITAL SIGNATURE CERTIFICATE', 'Certificate ID',
    'CLIENT QUOTATION', 'BRX/Q/2026/001 v1', 'Selected package and commercial details', 'Total payable',
    'INR 2,59,600.00', 'INR 1,29,800.00', 'Quotation acceptance', 'User acceptance',
    'SCOPE OF WORK', 'BRX/SOW/2026/001 v1', 'A. Deliverables', 'Short-form videos / reels', 'B. Timeline and workflow',
    'C. Revisions, exclusions and assumptions', 'D. Sign-off', 'User sign-off',
    'INVOICE & PAYMENT RECORD', 'Payment tracking', 'Internal completion checklist',
    'BRX/INV/2026/001', '27ABCDE1234F1Z5', '2 Jan 2027',
    'Audit Record', 'Execution timestamp (UTC)', 'DOCUMENT HASH (SHA-256, AGREEMENT PAGES)',
    'User agent', 'Consent — age & authority', 'Identity — device passkey'
  ];
  for (const needle of mustHave) check(flat.includes(needle), 'PDF contains "' + needle + '"');
  check(flat.includes('Priya Sharma, Managing Director'), 'signatory name and capacity printed');
  check(flat.includes('Approval channel') && flat.includes('Instagram — Brandynx × Acme Instagram thread'), 'Instagram approval channel and details printed');
  check(flat.includes('Client phone') && flat.includes('+91 98765 43210'), 'client phone printed with +91 country code');
  check(flat.includes('Hand-drawn signature — drawn on screen in the browser signature pad'), 'audit signature record describes the drawn signature');
  check(flat.includes('Method: Hand-drawn signature'), 'audit certificate records the hand-drawn method');
  check(!/Typed signature/.test(flat), 'no typed signature wording in the agreement PDF');
  // hash matches pdf.hash from page
  const hashMatch = await (async () => {
    const m = flatRaw.match(/DOCUMENT HASH \(SHA-256, AGREEMENT PAGES\)\s+([0-9a-f]{64})/);
    return m && m[1];
  })();
  check(hashMatch === pdf.hash, 'audit page hash equals generated document hash');
  check(/Date: 19 Dec 2026/.test(flat) || /19 Dec 2026/.test(flat), 'signature date printed');
  check(/Page 1 of \d+/.test(flat) && new RegExp('Page ' + pdf.pages + ' of ' + pdf.pages).test(flat), 'page numbering complete (' + pdf.pages + ' pages)');
  // fonts check: pdf-lib standard fonts are referenced by BaseFont name in the PDF
  const pdfLatin = dlBytes.toString('latin1');
  check(!/Times-Italic/.test(pdfLatin), 'typed-signature Times-Italic font is no longer embedded');
  check(/\/Helvetica\b/.test(pdfLatin), 'PDF uses Helvetica');
  let fontsOut = '';
  try { fontsOut = execFileSync('pdffonts', [dlPath], { encoding: 'utf8' }); } catch (e) { fontsOut = ''; }
  if (fontsOut) {
    check(!/Times-Italic/.test(fontsOut), 'pdffonts does not list Times-Italic');
    check(/Helvetica/.test(fontsOut), 'pdffonts lists Helvetica');
  }
  check(!/PENDING COUNTERSIGNATURE|PENDING USER SIGNATURE/.test(flat), 'user countersignature no longer pending (images configured)');
  check(!/Affix stamp here/.test(flat), 'placeholder stamp box replaced by the provider stamp image');
  check(flat.includes('Signed for the User · Brandynx ·'), 'user signature certificate line printed');
  check(!/Service Provider|Service provider|service provider/.test(flat), 'no Service Provider role remains in the agreement PDF');
  check((flat.match(/SIGNED — USER/g) || []).length === 3, 'all three user blocks show SIGNED — USER', (flat.match(/SIGNED — USER/g) || []).length);
  check(/^Brandynx_Agreement_.*_signed\.pdf$/.test(pdf.filename), 'agreement filename uses the brand name: ' + pdf.filename);
  const agreementImgs = (pdfLatin.match(/\/Subtype\s*\/Image/g) || []).length;
  check(agreementImgs >= 3, 'agreement PDF embeds provider signature + stamp + drawn client signature (' + agreementImgs + ' image objects)');

  /* ---------- 10b. Separate invoice PDF ---------- */
  section('Separate invoice PDF');
  check(!(await page.locator('#invoiceBtn').isDisabled()), 'invoice button enabled once all milestones complete');
  const [invDl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#invoiceBtn')]);
  const invPath = path.join(OUT, 'invoice.pdf');
  await invDl.saveAs(invPath);
  const invBytes = fs.readFileSync(invPath);
  const invName = invDl.suggestedFilename();
  check(/^Brandynx_Invoice_.*\.pdf$/.test(invName), 'invoice filename: ' + invName);
  check(invBytes.length > 9000 && invBytes.slice(0, 5).toString() === '%PDF-', 'invoice PDF downloaded (' + (invBytes.length / 1024).toFixed(1) + ' KB)');
  const invTxtPath = path.join(OUT, 'invoice.txt');
  execFileSync('pdftotext', ['-enc', 'UTF-8', '-layout', invPath, invTxtPath]);
  const invFlat = fs.readFileSync(invTxtPath, 'utf8').replace(/\s+/g, ' ').replace(/--/g, '—');
  const invMust = [
    'BRANDYNX', 'TAX INVOICE', 'Tax Invoice', 'BRX/INV/2026/001', '19 Dec 2026', '2 Jan 2027',
    'USER', 'BILL TO', 'Acme Interiors Pvt Ltd', '12 MG Road, Indore', '+91 98765 43210',
    '27ABCDE1234F1Z5', 'Brandynx — legal contracting party to be confirmed', 'Authorised signatory',
    'Services and charges', 'Monthly Social Media Retainer', 'GST / Tax', '18%',
    'INR 2,59,600.00', 'INR 1,29,800.00', 'Amount in words: Indian Rupees Two Lakh Fifty Nine Thousand Six Hundred Only',
    'Payment terms', 'Declaration & authorisation', 'For Brandynx',
    'Page 1 of'
  ];
  for (const needle of invMust) check(invFlat.includes(needle), 'invoice PDF contains "' + needle + '"');
  check(!/SERVICE PROVIDER|Service Provider|Service provider/.test(invFlat), 'no Service Provider role remains in the invoice PDF');
  check(/Page 1 of \d+/.test(invFlat), 'invoice page numbering present');
  const invImgs = (invBytes.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;
  check(invImgs >= 2, 'invoice PDF embeds provider signature + stamp images (' + invImgs + ' image objects)');
  check(invFlat.includes('Electronically signed'), 'invoice footer notes electronic signature');
  check(!invFlat.includes('MASTER SERVICE AGREEMENT'), 'invoice is a standalone document (no MSA body text)');
  check((await notice('pdfNotice')).cls.includes('ok'), 'invoice notice ok');
  check(pdf.hash === (await waitPdf()).hash, 'agreement PDF cache untouched by invoice generation');

  /* ---------- 11. Share to WhatsApp (stubbed Web Share API + fallback) ---------- */
  section('WhatsApp share');
  await page.evaluate(() => {
    window.__shared = null;
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d) => !!(d && d.files && d.files.length > 0) });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { window.__shared = { title: d.title, files: d.files.map((f) => ({ name: f.name, type: f.type, size: f.size })) }; } });
  });
  await page.click('#shareBtn');
  await page.waitForFunction(() => !!window.__shared, null, { timeout: 10000 });
  const shared = await page.evaluate(() => window.__shared);
  check(shared && shared.files.length === 1 && shared.files[0].type === 'application/pdf' && shared.files[0].size > 20000, 'navigator.share called with the PDF file', JSON.stringify(shared));
  check(shared.files[0].name === pdf.filename, 'shared file name matches');
  check((await notice('pdfNotice')).cls.includes('ok'), 'share notice ok');
  // fallback when Web Share API is unavailable
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  });
  const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#shareBtn')]);
  check(!!dl2 && /\.pdf$/.test(dl2.suggestedFilename()), 'share falls back to download when Web Share is unavailable');
  check((await notice('pdfNotice')).cls.includes('info'), 'fallback notice explains manual WhatsApp attach');

  /* ---------- 12. PDF invalidation + unicode sanitisation ---------- */
  section('PDF invalidation, unicode sanitisation, mobile layout');
  const prevAt = pdf.at;
  await page.fill('#f_clientLegalName', 'Acme इंटीरियर्स Pvt Ltd 🚀');
  const pdf2 = await waitPdfKeyChange(prevAt);
  check(pdf2.at !== prevAt && pdf2.hash !== pdf.hash, 'changing a field regenerates the PDF');
  const [dl3] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#downloadBtn')]);
  const dl3Path = path.join(OUT, 'downloaded-unicode.pdf');
  await dl3.saveAs(dl3Path);
  const txt3 = path.join(OUT, 'downloaded-unicode.txt');
  execFileSync('pdftotext', ['-enc', 'UTF-8', '-layout', dl3Path, txt3]);
  const t3 = fs.readFileSync(txt3, 'utf8').replace(/\s+/g, ' ');
  check(t3.includes('Acme ?????????? Pvt Ltd ?'), 'non-Latin characters replaced with ? in PDF', t3.match(/Acme[^,]{0,40}/));
  await page.fill('#f_clientLegalName', 'Acme Interiors Pvt Ltd');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, 'mobile-top.png') });
  await page.screenshot({ path: path.join(OUT, 'mobile-full.png'), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 1, 'no horizontal overflow on 390px mobile viewport (' + overflow + 'px)');

  /* ---------- 12b. Draw + upload signature modes, USD currency ---------- */
  section('Signature: draw on pad');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForFunction(() => !!window.__brandynx.getPdf(), null, { timeout: 15000 });
  const drawSnap0 = await waitPdf();
  check(!(await page.locator('#invoiceBtn').isDisabled()), 'invoice still enabled before redrawing');
  check(await page.locator('#sigPaneDraw').isVisible() && await page.locator('#sigPaneUpload').isHidden() && (await page.locator('#sigTabDraw').getAttribute('aria-selected')) === 'true', 'draw mode is still active (no typed tab)');
  await page.locator('#sigPad').scrollIntoViewIfNeeded();
  await page.click('#sigPadClear');
  st = await state();
  check(!st.sigOk && !st.m3 && (await page.locator('#downloadBtn').isDisabled()) && (await page.locator('#sigPreviewImg').isHidden()), 'clearing the pad clears the signature');
  const padBox2 = await page.locator('#sigPad').boundingBox();
  check(!!padBox2 && padBox2.width > 200 && padBox2.height >= 140, 'draw pad still has usable size after clearing');
  await page.mouse.move(padBox2.x + 50, padBox2.y + padBox2.height * 0.6);
  await page.mouse.down();
  for (let i = 1; i <= 14; i++) {
    const px = padBox2.x + 50 + (padBox2.width - 110) * (i / 14);
    const py = padBox2.y + padBox2.height * (0.5 + 0.25 * Math.sin(i * 1.1));
    await page.mouse.move(px, py, { steps: 2 });
  }
  await page.mouse.up();
  await page.waitForFunction(() => window.__brandynx.evaluate().sigOk === true, null, { timeout: 5000 });
  st = await state();
  check(st.sigOk && st.allOk && st.m3, 'redrawn signature satisfies milestone 3');
  check(await page.locator('#sigPreviewImg').isVisible(), 'redrawn signature preview image shown');
  const sigMetaDraw2 = await page.locator('#sigMeta').innerText();
  check(/Hand-drawn signature/.test(sigMetaDraw2), 'preview meta says hand-drawn', sigMetaDraw2);
  const pdfDraw = await waitPdfKeyChange(drawSnap0.at);
  check(pdfDraw.at !== drawSnap0.at && pdfDraw.hash !== drawSnap0.hash, 'redrawing a signature regenerates the PDF');
  const [dlDraw] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#downloadBtn')]);
  const drawPath = path.join(OUT, 'downloaded-drawn.pdf');
  await dlDraw.saveAs(drawPath);
  const drawBytes = fs.readFileSync(drawPath);
  const drawImgs = (drawBytes.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;
  check(drawImgs >= 3, 'drawn-signature PDF embeds provider sign, stamp and client signature (' + drawImgs + ' image object(s))');
  const drawTxt = path.join(OUT, 'downloaded-drawn.txt');
  execFileSync('pdftotext', ['-enc', 'UTF-8', '-layout', drawPath, drawTxt]);
  const drawFlat = fs.readFileSync(drawTxt, 'utf8').replace(/\s+/g, ' ').replace(/--/g, '—');
  check(drawFlat.includes('Method: Hand-drawn signature'), 'audit certificate records hand-drawn method');
  check(drawFlat.includes('Hand-drawn signature — drawn on screen'), 'audit signature record describes drawn signature');
  check(drawFlat.includes('DIGITAL SIGNATURE CERTIFICATE'), 'draw PDF has digital signature certificate');
  check(!/Typed signature/.test(drawFlat), 'typed signature record not used in draw mode');

  section('Signature: upload photo');
  const prevUploadAt = (await waitPdf()).at;
  await page.click('#sigTabUpload');
  check(await page.locator('#sigPaneUpload').isVisible() && await page.locator('#sigPaneDraw').isHidden(), 'upload pane shown');
  st = await state();
  check(!st.sigOk && (await page.locator('#downloadBtn').isDisabled()), 'switching to Upload clears the drawn signature until a file is chosen');
  const uploadPng = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 360; c.height = 140;
    const x = c.getContext('2d');
    x.fillStyle = '#f4efe6'; x.fillRect(0, 0, 360, 140);
    x.strokeStyle = '#1c1a17'; x.lineWidth = 5; x.lineCap = 'round';
    x.beginPath(); x.moveTo(30, 95); x.bezierCurveTo(80, 20, 120, 130, 170, 55); x.bezierCurveTo(210, 25, 250, 110, 320, 70); x.stroke();
    return c.toDataURL('image/png');
  });
  const uploadPath = path.join(OUT, 'sig-upload.png');
  fs.writeFileSync(uploadPath, Buffer.from(uploadPng.split(',')[1], 'base64'));
  await page.setInputFiles('#sigFile', uploadPath);
  await page.waitForFunction(() => { const s = window.__brandynx.evaluate(); const n = document.getElementById('sigFileNotice'); return s.sigOk && s.sigMode === 'upload' && n.className.includes('ok'); }, null, { timeout: 8000 });
  st = await state();
  check(st.sigOk && st.allOk, 'uploaded signature image satisfies milestone 3');
  const fileNotice = await notice('sigFileNotice');
  check(fileNotice.cls.includes('ok') && /background removed/i.test(fileNotice.text), 'upload processed notice shown', fileNotice.text);
  const sigMetaUp = await page.locator('#sigMeta').innerText();
  check(/Uploaded signature image/.test(sigMetaUp) && (await page.locator('#sigPreviewImg').isVisible()), 'uploaded preview image shown', sigMetaUp);
  const pdfUp = await waitPdfKeyChange(prevUploadAt);
  check(pdfUp.hash !== drawSnap0.hash, 'uploading a signature regenerates the PDF');
  const [dlUp] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#downloadBtn')]);
  const upPath = path.join(OUT, 'downloaded-uploaded.pdf');
  await dlUp.saveAs(upPath);
  const upBytes = fs.readFileSync(upPath);
  const upImgs = (upBytes.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;
  check(upImgs >= 3, 'uploaded-signature PDF embeds provider images + uploaded signature (' + upImgs + ' image object(s))');
  const upTxt = path.join(OUT, 'downloaded-uploaded.txt');
  execFileSync('pdftotext', ['-enc', 'UTF-8', '-layout', upPath, upTxt]);
  const upFlat = fs.readFileSync(upTxt, 'utf8').replace(/\s+/g, ' ').replace(/--/g, '—');
  check(upFlat.includes('Method: Uploaded signature image'), 'audit certificate records uploaded-image method');
  check(upFlat.includes('Uploaded signature image — photo/scan'), 'audit signature record describes uploaded signature');
  // same photo re-processed: background was removed, so processed image should be mostly transparent/ink-only
  const processed = await page.evaluate(() => new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let transparent = 0, ink = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 20) transparent++; else if (d[i + 3] > 150) ink++; }
      res({ w: img.width, h: img.height, transparent, ink, total: d.length / 4 });
    };
    img.src = document.getElementById('sigPreviewImg').src;
  }));
  check(processed.transparent > processed.ink && processed.ink > 100, 'uploaded photo background removed (transparent ' + processed.transparent + ', ink ' + processed.ink + ' of ' + processed.total + ')');

  section('USD currency');
  /* 12b. Currency auto-conversion + percentage discount */
  section('Currency auto-conversion & discount percentage');
  await page.fill('#editCodeInput', cfg.editCode);
  await page.click('#editUnlockBtn');
  await page.fill('#f_sowExtraRate', 'INR 1,500 per extra revision or out-of-scope deliverable');
  await page.click('#editUnlockBtn');
  await page.fill('#f_additionalDesc', 'One-off brand shoot edit');
  await page.fill('#f_additionalAmount', '8800');
  await page.fill('#f_discountDesc', 'Annual commitment');
  await page.fill('#f_discountAmount', '880');
  t = await totals();
  check(t.tSub === 'INR 2,27,920.00' && t.tTotal === 'INR 2,68,945.60', 'INR baseline before switch: 220000 + 8800 - 880 = 227920, +18% = 268945.60', JSON.stringify(t));
  await page.selectOption('#f_currency', 'USD');
  await page.waitForTimeout(150);
  check((await page.inputValue('#f_packageAmount')) === '2500', 'currency switch converts package amount INR 220000 → USD 2500', await page.inputValue('#f_packageAmount'));
  check((await page.inputValue('#f_additionalAmount')) === '100', 'currency switch converts additional amount INR 8800 → USD 100');
  check((await page.inputValue('#f_discountAmount')) === '10', 'currency switch converts amount discount INR 880 → USD 10');
  const extraUsd = await page.inputValue('#f_sowExtraRate');
  check(extraUsd.startsWith('USD 17.05 per extra revision'), 'currency switch converts the extra-revision rate text to USD', extraUsd);
  t = await totals();
  check(t.tPkg === 'USD 2,500.00' && t.tAdd === 'USD 100.00' && t.tDisc === '-USD 10.00' && t.tSub === 'USD 2,590.00' && t.tTax === 'USD 466.20' && t.tTotal === 'USD 3,056.20' && t.tAdv === 'USD 1,528.10', 'USD totals computed from converted amounts (no Indian grouping)', JSON.stringify(t));
  check((await page.inputValue('#f_packagePreset')) === 'growth', 'Growth preset stays selected after the currency switch');
  const pkgInfoUsd = await page.locator('#packageInfo').evaluate((el) => el.textContent);
  check(pkgInfoUsd.includes('USD 2,500.00 + 18% GST = USD 2,950.00 · 50% advance = USD 1,475.00'), 'package info price switches to the converted USD amount', pkgInfoUsd);
  await page.selectOption('#f_discountType', 'Percentage');
  await page.fill('#f_discountDesc', 'Launch offer');
  await page.fill('#f_discountAmount', '10');
  t = await totals();
  check(t.tDisc === '-USD 260.00 (10%)' && t.tSub === 'USD 2,340.00' && t.tTax === 'USD 421.20' && t.tTotal === 'USD 2,761.20' && t.tAdv === 'USD 1,380.60', 'USD percentage discount: 10% of 2600 = 260 off', JSON.stringify(t));
  await page.waitForFunction(() => { const p = window.__brandynx.getPdf(); return !!p && p.filename.endsWith('.pdf'); }, null, { timeout: 15000 });
  const [invUsd] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#invoiceBtn')]);
  const invUsdPath = path.join(OUT, 'invoice-usd.pdf');
  await invUsd.saveAs(invUsdPath);
  const invUsdTxt = path.join(OUT, 'invoice-usd.txt');
  execFileSync('pdftotext', ['-enc', 'UTF-8', '-layout', invUsdPath, invUsdTxt]);
  const invUsdFlat = fs.readFileSync(invUsdTxt, 'utf8').replace(/\s+/g, ' ').replace(/--/g, '—');
  check(invUsdFlat.includes('USD 2,761.20') && invUsdFlat.includes('US Dollars Two Thousand Seven Hundred Sixty One and 20 Cents Only'), 'USD invoice shows converted USD total and words');
  check(invUsdFlat.includes('10% — Launch offer') && invUsdFlat.includes('-USD 260.00'), 'USD invoice shows the percentage discount with reason and computed amount');
  await page.selectOption('#f_currency', 'INR');
  await page.waitForTimeout(150);
  check((await page.inputValue('#f_packageAmount')) === '220000', 'switching back to INR restores the exact original package amount');
  check((await page.inputValue('#f_additionalAmount')) === '8800', 'switching back to INR restores the exact original additional amount');
  check((await page.inputValue('#f_discountAmount')) === '10' && (await page.inputValue('#f_discountType')) === 'Percentage', 'percentage discount value is not converted by the currency switch');
  check((await page.inputValue('#f_sowExtraRate')) === 'INR 1,500 per extra revision or out-of-scope deliverable', 'switching back to INR restores the original INR rate text', await page.inputValue('#f_sowExtraRate'));
  t = await totals();
  check(t.tPkg === 'INR 2,20,000.00' && t.tDisc === '-INR 22,880.00 (10%)' && t.tSub === 'INR 2,05,920.00' && t.tTotal === 'INR 2,42,985.60', 'INR percentage discount: 10% of 228800 = 22880, taxable 205920, total 242985.60', JSON.stringify(t));
  await page.selectOption('#f_discountType', 'Amount');
  await page.fill('#f_discountDesc', '');
  await page.fill('#f_additionalDesc', '');
  await page.fill('#f_additionalAmount', '0');
  await page.locator('#f_additionalAmount').fill('');
  await page.fill('#f_discountAmount', '0');
  await page.locator('#f_discountAmount').fill('0');
  await page.waitForTimeout(300);

  /* ---------- 13. Admin panel: per-user code + private link ---------- */
  section('Admin panel (#admin): per-user code and private link');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(PAGE_URL + '#admin', { waitUntil: 'load' });
  await page.waitForSelector('#adminView:not([hidden])', { timeout: 5000 });
  check(await page.locator('#adminView').isVisible(), 'admin view visible with #admin');
  check(await page.locator('#appView').isHidden(), 'signing form hidden in admin mode');
  check((await page.title()).includes('Admin'), 'admin title set');
  const admOpts = await page.evaluate(() => Array.from(document.getElementById('admPackage').options).map((o) => o.value));
  check(admOpts.join(',') === 'essential,growth,premium,elite,enterprise', 'admin offers the configured packages', admOpts.join(','));
  check((await page.inputValue('#admPackage')) === 'growth', 'admin package defaults to the base prefill match');
  check((await page.inputValue('#admProviderLegalName')) === 'Brandynx — legal contracting party to be confirmed', 'admin user fields prefilled from the base prefill');
  await page.waitForFunction(() => { const a = window.__brandynx.adminState(); return a.code.length >= 8 && a.link.indexOf('#u=') > 0 && a.busy === false; }, null, { timeout: 5000 });
  const admState1 = await page.evaluate(() => window.__brandynx.adminState());
  const admCode1 = admState1.code;
  check(/^BX-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(admCode1), 'fresh access code generated automatically: ' + admCode1);
  check(admCode1 !== cfg.accessCode, 'admin code differs from the page default code');
  check(/^BX-EDIT-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(admState1.editCode), 'fresh edit password generated automatically: ' + admState1.editCode);
  check(admState1.editCode !== cfg.editCode, 'admin edit password differs from the page default edit password');
  check((await page.inputValue('#admEditCode')) === admState1.editCode, 'edit password shown in the admin panel');
  check(/^BRX\/MSA\/\d{4}\/001$/.test(admState1.agreementRef) && (await page.inputValue('#admAgreementRef')) === admState1.agreementRef, 'admin auto-generates the first agreement reference of the year: ' + admState1.agreementRef);
  const admDial = await page.evaluate(() => { const s = document.getElementById('admClientPhoneCc'); return { val: s.value, first: s.options[0].textContent, count: s.options.length, uk: Array.from(s.options).some((o) => o.value === '+44') }; });
  check(admDial.val === '+91' && admDial.first === '+91 India' && admDial.count >= 30 && admDial.uk, 'admin phone has a country code selector defaulting to +91 India', JSON.stringify(admDial));
  await page.fill('#admClientLegalName', 'Nova Cafe LLP');
  await page.fill('#admClientEmail', 'owner@novacafe.example');
  await page.fill('#admClientPhone', '90000 00000');
  await page.fill('#admClientAddress', '4 Link Road, Indore 452001 — Contact: Rhea Rao');
  await page.fill('#admProjectName', 'Cafe launch — Q1 2027');
  await page.selectOption('#admPackage', 'essential');
  await page.waitForFunction((c) => { const a = window.__brandynx.adminState(); return a.code === c && a.link.indexOf('#u=') > 0 && a.busy === false && a.link.length > 120; }, admCode1, { timeout: 5000 });
  const link1 = (await page.evaluate(() => window.__brandynx.adminState())).link;
  check(link1.startsWith(PAGE_URL + '#u=') && link1.length > PAGE_URL.length + 60, 'private signing link generated (' + link1.length + ' chars)');
  await page.click('#admNewCode');
  await page.waitForFunction((prev) => { const a = window.__brandynx.adminState(); return a.code !== prev && /^BX-/.test(a.code) && a.link.indexOf('#u=') > 0 && a.busy === false; }, admCode1, { timeout: 5000 });
  const admCode2 = (await page.evaluate(() => window.__brandynx.adminState())).code;
  const link2 = (await page.evaluate(() => window.__brandynx.adminState())).link;
  check(admCode2 !== admCode1, 'New code button generates a different code (' + admCode2 + ')');
  check(link2 !== link1, 'link is regenerated for the new code');
  await page.fill('#admCode', 'NOVA-CAFE-2027');
  await page.waitForFunction((prev) => { const a = window.__brandynx.adminState(); return a.code === 'NOVA-CAFE-2027' && a.link !== prev && a.link.indexOf('#u=') > 0 && a.busy === false; }, link2, { timeout: 5000 });
  const admState3 = await page.evaluate(() => window.__brandynx.adminState());
  const link3 = admState3.link;
  const admEdit3 = admState3.editCode;
  check(/^BX-EDIT-/.test(admEdit3) && admEdit3 !== cfg.editCode, 'link carries the admin edit password (' + admEdit3 + ')');
  check((await page.inputValue('#admClientLegalName')) === 'Nova Cafe LLP', 'admin client fields hold the entered values');

  // open the generated link in a fresh tab
  const page2 = await context.newPage();
  const page2Errors = [];
  const page2External = [];
  page2.on('pageerror', (e) => page2Errors.push(String(e)));
  page2.on('request', (r) => {
    const u = r.url();
    if (/^(data:|blob:|about:)/.test(u)) return;
    try { if (new URL(u).origin !== URL_BASE) page2External.push(u); } catch (e) { page2External.push(u); }
  });
  await page2.goto(link3, { waitUntil: 'load' });
  await page2.waitForFunction(() => { const el = document.getElementById('f_clientLegalName'); return !!el && el.value === 'Nova Cafe LLP'; }, null, { timeout: 8000 });
  check((await page2.inputValue('#f_clientLegalName')) === 'Nova Cafe LLP', 'link prefills client legal name');
  check((await page2.inputValue('#f_clientEmail')) === 'owner@novacafe.example', 'link prefills client email');
  check((await page2.inputValue('#f_clientPhone_cc')) === '+91' && (await page2.inputValue('#f_clientPhone')) === '90000 00000', 'link prefills the client phone split into +91 and the number');
  check((await page2.evaluate(() => window.__brandynx.values().clientPhone)) === '+91 90000 00000', 'link phone value combines the chosen country code and number');
  check((await page2.inputValue('#f_agreementRef')) === admState1.agreementRef && (await page2.inputValue('#f_relatedMsaRef')) === admState1.agreementRef, 'link carries the admin serial as agreement reference and related MSA ref (' + admState1.agreementRef + ')');
  const admLinkYear = admState1.agreementRef.split('/')[2];
  const admLinkSeq = admState1.agreementRef.split('/')[3];
  check((await page2.inputValue('#f_quoteNumber')) === 'BRX/Q/' + admLinkYear + '/' + admLinkSeq + ' v1', 'link prefills the auto quotation number/version from the serial');
  check((await page2.inputValue('#f_sowNumber')) === 'BRX/SOW/' + admLinkYear + '/' + admLinkSeq + ' v1', 'link prefills the auto SOW number/version from the serial');
  check((await page2.inputValue('#f_sowRelatedRefs')) === admState1.agreementRef + ' / BRX/Q/' + admLinkYear + '/' + admLinkSeq + ' v1', 'link SOW related references show MSA + quotation number/version');
  check((await page2.inputValue('#f_quoteClientName')) === 'Nova Cafe LLP', 'link prefills quotation client name');
  check((await page2.inputValue('#f_projectName')) === 'Cafe launch — Q1 2027' && (await page2.inputValue('#f_sowProject')) === 'Cafe launch — Q1 2027', 'link prefills project and SOW project');
  check((await page2.inputValue('#f_packageName')) === 'Essential — Monthly Social Media Retainer' && (await page2.inputValue('#f_packageAmount')) === '132000', 'link carries the chosen package (Essential, converted to INR at fxRate 88)');
  check((await page2.inputValue('#f_packagePreset')) === 'essential', 'link preselects the package option');
  check((await page2.inputValue('#f_delReelsQty')) === '8 standard + 2 bonus = 10 / month', 'link carries the package deliverables');
  check((await page2.inputValue('#f_providerLegalName')) === 'Brandynx — legal contracting party to be confirmed' && (await page2.locator('#f_providerLegalName').getAttribute('readonly')) !== null, 'link prefills user identity and keeps it locked');
  check((await page2.inputValue('#f_providerSignatoryCapacity')) === 'Brandynx' && (await page2.locator('#f_providerSignatoryCapacity').getAttribute('readonly')) !== null, 'link keeps user signatory defaults locked');
  check((await page2.inputValue('#f_packageAmount')) === '132000' && (await page2.locator('#f_packageAmount').getAttribute('readonly')) !== null, 'link keeps the package amount locked');
  check((await page2.inputValue('#f_tlFeedbackWindow')) === '3 business days' && (await page2.inputValue('#f_sowRevisionRounds')) === '2' && (await page2.inputValue('#f_sowPlatforms')) === 'Instagram (1 platform)', 'link prefills the Essential package process fields');
  check((await page2.inputValue('#f_tlFinalDelivery')).startsWith('Monthly retainer') && (await page2.inputValue('#f_sowAssumptions')).startsWith('Monthly retainer. 10 total short-form videos'), 'link prefills the Essential process and assumptions');
  const p2PkgInfo = await page2.locator('#packageInfo').evaluate((el) => el.textContent);
  check(p2PkgInfo.includes('Package option · Essential') && p2PkgInfo.includes('INR 1,32,000.00 + 18% GST = INR 1,55,760.00 · 50% advance = INR 77,880.00'), 'link shows the Essential package info with price and advance', p2PkgInfo.slice(0, 140));
  check(p2PkgInfo.includes('Platforms / channels: Instagram (1 platform)') && p2PkgInfo.includes('Included revision rounds: 2'), 'link package info shows the Essential process');
  check(await page2.locator('#adminView').isHidden() && await page2.locator('#appView').isVisible(), 'client link opens the signing form, not admin');
  check((await page2.evaluate(() => window.__brandynx.getAccessHash())) === sha256('NOVA-CAFE-2027'), 'link verifies against its own code hash only');
  check((await page2.evaluate(() => window.__brandynx.getAccessHash())) !== sha256(cfg.accessCode), 'link does not accept the default page code');
  await page2.fill('#accessCode', cfg.accessCode);
  await page2.click('#codeBtn');
  await page2.waitForTimeout(200);
  check(!(await page2.evaluate(() => window.__brandynx.evaluate().codeOk)), 'default page code is rejected on the generated link');
  await page2.fill('#accessCode', 'NOVA-CAFE-2027');
  await page2.click('#codeBtn');
  await page2.waitForFunction(() => window.__brandynx.evaluate().codeOk === true, null, { timeout: 5000 });
  check(await page2.evaluate(() => window.__brandynx.evaluate().codeOk), 'generated client code is accepted on its link');
  const p2Totals = await page2.evaluate(() => ({ pkg: document.getElementById('tPkg').textContent, total: document.getElementById('tTotal').textContent }));
  check(p2Totals.pkg === 'INR 1,32,000.00' && p2Totals.total === 'INR 1,55,760.00', 'link totals reflect the Essential package', JSON.stringify(p2Totals));
  // per-link edit password: default page password rejected, admin-generated one unlocks
  await page2.fill('#editCodeInput', cfg.editCode);
  await page2.click('#editUnlockBtn');
  const p2EditNotice = await page2.evaluate(() => document.getElementById('editNotice').textContent);
  check(/Incorrect edit password/.test(p2EditNotice) && !(await page2.evaluate(() => window.__brandynx.isEditUnlocked())), 'default page edit password is rejected on the generated link', p2EditNotice);
  await page2.fill('#editCodeInput', admEdit3);
  await page2.click('#editUnlockBtn');
  check(await page2.evaluate(() => window.__brandynx.isEditUnlocked()) && await page2.locator('#f_packageAmount').getAttribute('readonly') === null, 'admin-generated edit password unlocks the locked fields on the link');
  await page2.fill('#f_packageAmount', '26000');
  check((await page2.inputValue('#f_packagePreset')) === 'custom' && await page2.locator('#packageInfo').isHidden(), 'editing a locked field on the link switches the package to Custom');
  await page2.click('#editUnlockBtn');
  check(!(await page2.evaluate(() => window.__brandynx.isEditUnlocked())) && await page2.locator('#f_packageAmount').getAttribute('readonly') !== null && (await page2.inputValue('#f_packageAmount')) === '26000', 'lock again on the link keeps the edited value read-only');
  check(page2Errors.length === 0, 'no uncaught page errors on the client link page', page2Errors.join(' | '));
  check(page2External.length === 0, 'client link page makes no external requests', page2External.join(' | '));
  await page2.close();

  // admin reset for the next client
  await page.click('#admReset');
  await page.waitForFunction(() => document.getElementById('admClientLegalName').value === '' && window.__brandynx.adminState().busy === false, null, { timeout: 5000 });
  const admAfterReset = await page.evaluate(() => window.__brandynx.adminState());
  check((await page.inputValue('#admClientLegalName')) === '' && (await page.inputValue('#admProjectName')) === '', 'New client clears client fields');
  check(admAfterReset.code !== 'NOVA-CAFE-2027', 'New client generates a fresh code');
  check(/^BX-EDIT-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(admAfterReset.editCode) && admAfterReset.editCode !== admEdit3, 'New client generates a fresh edit password (' + admAfterReset.editCode + ')');
  check(/^BRX\/MSA\/\d{4}\/002$/.test(admAfterReset.agreementRef) && (await page.inputValue('#admAgreementRef')) === admAfterReset.agreementRef, 'New client advances the agreement reference serial to 002 (' + admAfterReset.agreementRef + ')');
  check((await page.inputValue('#admClientPhoneCc')) === '+91', 'New client resets the phone country code to +91');
  check((await notice('admNotice')).cls.includes('ok'), 'admin notice confirms reset');

  // legacy #owner tools removed
  await page.goto(PAGE_URL + '#owner', { waitUntil: 'load' });
  check((await page.locator('#ownerView').count()) === 0, 'legacy owner view removed from the page');
  check(await page.locator('#adminView').isHidden(), '#owner does not open the admin panel');

  /* ---------- 14. Reload resets in-memory state ---------- */
  section('Session state is in-memory only');
  await page.goto('about:blank');
  await page.goto(PAGE_URL, { waitUntil: 'load' });
  st = await state();
  check(!st.m1 && !st.m2 && !st.m3, 'reload resets all milestones (nothing persisted)');
  check((await page.inputValue('#f_clientLegalName')) === '', 'form values are not persisted');
  check(!(await page.evaluate(() => window.__brandynx.isEditUnlocked())) && await page.locator('#f_packageAmount').getAttribute('readonly') !== null, 'reload restores the locked essentials');
  const reloadRef = await page.inputValue('#f_agreementRef');
  const reloadYear = new Date().getFullYear();
  check(reloadRef === 'BRX/MSA/' + reloadYear + '/003', 'reload auto-fills the next serial (003) from the admin counter', reloadRef);
  check((await page.inputValue('#f_quoteNumber')) === 'BRX/Q/' + reloadYear + '/003 v1' && (await page.inputValue('#f_sowNumber')) === 'BRX/SOW/' + reloadYear + '/003 v1', 'reload auto-fills quotation and SOW number/version from the next serial');
  check((await page.inputValue('#f_sowRelatedRefs')) === reloadRef + ' / BRX/Q/' + reloadYear + '/003 v1', 'reload SOW related references show MSA + quotation number/version');
  const storageSnap = await page.evaluate(() => {
    const keys = Object.keys(localStorage);
    return { keys, values: keys.map((k) => localStorage.getItem(k)), session: sessionStorage.length, shared: !!window.__shared };
  });
  check(!storageSnap.shared && storageSnap.session === 0 && storageSnap.keys.length === 1 && storageSnap.keys[0] === 'brandynx:msaSerial:' + reloadYear && storageSnap.values[0] === '2', 'only the admin serial counter is stored in localStorage (no other state persists)', JSON.stringify(storageSnap));

  /* ---------- 15. Console / network cleanliness ---------- */
  section('Console & network cleanliness');
  check(consoleErrors.length === 0, 'no console errors', consoleErrors.join(' | '));
  check(pageErrors.length === 0, 'no uncaught page errors', pageErrors.join(' | '));
  check(externalRequests.length === 0, 'no external network requests at runtime', externalRequests.join(' | '));

} catch (err) {
  failures.push('TEST RUNNER ERROR: ' + (err && err.stack ? err.stack : err));
  console.error('\nTEST RUNNER ERROR:', err);
  try { await page.screenshot({ path: path.join(OUT, 'error.png'), fullPage: true }); } catch (e) {}
} finally {
  await browser.close();
  server.close();
}

console.log('\n========================================');
console.log(passed + ' passed, ' + failures.length + ' failed');
if (failures.length) {
  console.log('\nFailures:');
  failures.forEach((f) => console.log(' - ' + f));
  process.exit(1);
}
