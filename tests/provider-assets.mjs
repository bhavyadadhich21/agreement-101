// Provider stamp/signature asset test: builds an alternate page whose provider block carries
// signImageFile + stampImageFile, signs it in headless Chromium, and checks both PDFs embed the images.
// Run: node tests/provider-assets.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from '../tools/build.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'test-results');
const ASSETS = path.join(OUT, 'assets');
fs.mkdirSync(ASSETS, { recursive: true });

const failures = [];
let passed = 0;
function check(cond, msg, extra) {
  if (cond) { passed++; console.log('  ok  ' + msg); }
  else { failures.push(msg + (extra ? ' — ' + String(extra).slice(0, 300) : '')); console.log('  FAIL ' + msg + (extra ? ' — ' + String(extra).slice(0, 300) : '')); }
}

function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const base = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const dirs = fs.readdirSync(base).filter((d) => /^chromium_headless_shell-/.test(d)).sort().reverse();
  for (const d of dirs) {
    const exe = path.join(base, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return undefined;
}

const browser = await chromium.launch({ executablePath: findChromium() });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(m.text()); });

let server = null;
try {
  /* ---------- 1. Generate provider stamp + signature PNGs with canvas ---------- */
  console.log('\n# Provider image assets');
  await page.setContent('<canvas id="c"></canvas>');
  const signPng = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 420; c.height = 150;
    const x = c.getContext('2d');
    x.clearRect(0, 0, 420, 150);
    x.strokeStyle = '#12213f'; x.lineWidth = 6; x.lineCap = 'round';
    x.beginPath(); x.moveTo(28, 100); x.bezierCurveTo(80, 20, 120, 135, 180, 60); x.bezierCurveTo(220, 25, 270, 120, 385, 70); x.stroke();
    x.beginPath(); x.moveTo(70, 126); x.lineTo(330, 122); x.lineWidth = 3; x.stroke();
    return c.toDataURL('image/png');
  });
  const stampPng = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 240; c.height = 240;
    const x = c.getContext('2d');
    x.clearRect(0, 0, 240, 240);
    x.strokeStyle = '#1d3f8f'; x.lineWidth = 10; x.beginPath(); x.arc(120, 120, 104, 0, Math.PI * 2); x.stroke();
    x.lineWidth = 4; x.beginPath(); x.arc(120, 120, 86, 0, Math.PI * 2); x.stroke();
    x.fillStyle = '#1d3f8f'; x.font = 'bold 30px sans-serif'; x.textAlign = 'center';
    x.fillText('BRANDYNX', 120, 105); x.font = 'bold 18px sans-serif'; x.fillText('AUTHORISED', 120, 140); x.fillText('STAMP', 120, 165);
    return c.toDataURL('image/png');
  });
  const signFile = path.join(ASSETS, 'provider-signature.png');
  const stampFile = path.join(ASSETS, 'provider-stamp.png');
  fs.writeFileSync(signFile, Buffer.from(signPng.split(',')[1], 'base64'));
  fs.writeFileSync(stampFile, Buffer.from(stampPng.split(',')[1], 'base64'));
  check(fs.statSync(signFile).size > 1000 && fs.statSync(stampFile).size > 1000, 'provider signature + stamp PNGs generated');

  /* ---------- 2. Build alternate page from temp config ---------- */
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'clients', 'default.json'), 'utf8'));
  const cfgPath = path.join(OUT, 'alt-client.json');
  const outPath = path.join(OUT, 'alt-client.html');
  const altCode = 'ALT-TEST-CODE-2027';
  const altEditCode = 'BX-EDIT-ALT0-TEST';
  const cfg = Object.assign({}, base, {
    slug: 'altcheck01',
    clientLabel: 'Alt asset check',
    accessCode: altCode,
    editCode: altEditCode,
    provider: Object.assign({}, base.provider, {
      signImageFile: path.relative(ROOT, signFile).replace(/\\/g, '/'),
      stampImageFile: path.relative(ROOT, stampFile).replace(/\\/g, '/'),
      signDate: '2026-12-18'
    }),
    prefill: Object.assign({}, base.prefill, {
      providerLegalName: 'Test Provider Private Limited',
      providerTradingName: 'Test Provider',
      providerLegalStatus: 'Private limited company, Indore, Madhya Pradesh',
      providerSignatoryName: 'Authorised Signatory',
      providerSignatoryCapacity: 'Director',
      paymentMethod: 'Bank transfer (NEFT / IMPS) or UPI — invoice details are issued by Test Provider'
    })
  });
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const res = build(cfgPath, outPath, { noUploadCopy: true });
  check(fs.existsSync(outPath), 'alternate build created (' + (res.bytes / 1024).toFixed(1) + ' KB)');
  const builtHtml = fs.readFileSync(outPath, 'utf8');
  check(builtHtml.includes('data:image/png;base64,') && !builtHtml.includes('signImageFile'), 'provider images inlined as data URLs at build time');

  /* ---------- 3. Serve + sign ---------- */
  server = http.createServer((req, resp) => {
    resp.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    resp.end(fs.readFileSync(outPath));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://localhost:${server.address().port}/altcheck01.html`;
  await page.goto(url, { waitUntil: 'load' });

  const FILL = {
    agreementRef: 'BRX/MSA/2026/002', effectiveDate: '2026-12-19',
    clientLegalName: 'Acme Interiors Pvt Ltd', clientAddress: '12 MG Road, Indore, Madhya Pradesh 452001',
    clientEmail: 'priya@acmeinteriors.example', clientPhone: '+91 98765 43210',
    quoteNumber: 'BRX/Q/2026/002 v1', quoteIssueDate: '2026-12-19', quoteValidUntil: '2027-01-02',
    projectName: 'Instagram growth — Q1 2027', servicePeriodFrom: '2027-01-01', servicePeriodTo: '2027-03-31',
    sowNumber: 'BRX/SOW/2026/002 v1', sowStartDate: '2027-01-01', sowEndDate: '2027-03-31',
    sowContact: 'Priya Sharma', sowPlatforms: 'Instagram, Facebook', sowObjective: 'Increase qualified enquiries',
    tlBriefDue: '2026-12-26', tlFirstDraft: '2027-01-03', tlApprovalDetails: 'WhatsApp group',
    sowClientAssets: 'Logo, product photographs', sowClientApproval: 'Client reviews captions',
    invoiceNumber: 'BRX/INV/2026/002', invoiceDate: '2026-12-19', providerGstin: '27ABCDE1234F1Z5'
  };
  const lockedIds = new Set(await page.evaluate(() => Array.from(document.querySelectorAll('.locked')).map((e) => e.dataset.field)));
  for (const [id, val] of Object.entries(FILL)) {
    if (lockedIds.has(id)) continue;
    await page.fill('#f_' + id, val);
  }
  check(await page.inputValue('#f_providerLegalName') === 'Test Provider Private Limited' && await page.locator('#f_providerLegalName').getAttribute('readonly') !== null, 'user legal name prefilled from config (locked)');
  check(await page.inputValue('#f_providerTradingName') === 'Test Provider' && await page.inputValue('#f_providerSignatoryCapacity') === 'Director', 'user trading name and signatory capacity prefilled from config');
  check(await page.locator('#f_providerLegalName').getAttribute('readonly') !== null && await page.locator('#f_providerTradingName').getAttribute('readonly') !== null, 'user identity fields are locked for the client');
  await page.fill('#editCodeInput', 'WRONG-EDIT-PW');
  await page.click('#editUnlockBtn');
  check(!(await page.evaluate(() => window.__brandynx.isEditUnlocked())) && await page.locator('#f_providerLegalName').getAttribute('readonly') !== null, 'wrong edit password keeps user identity locked');
  await page.fill('#editCodeInput', altEditCode);
  await page.click('#editUnlockBtn');
  check(await page.evaluate(() => window.__brandynx.isEditUnlocked()) && await page.locator('#f_providerLegalName').getAttribute('readonly') === null, 'edit password unlocks the user identity fields');
  await page.click('#editUnlockBtn');
  check(!(await page.evaluate(() => window.__brandynx.isEditUnlocked())) && await page.locator('#f_providerLegalName').getAttribute('readonly') !== null, 'locking again restores read-only user identity');
  await page.fill('#accessCode', altCode);
  await page.click('#codeBtn');
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true }
  });
  await page.click('#passkeyBtn');
  await page.waitForFunction(() => window.__brandynx.getState().passkey.ok === true, null, { timeout: 15000 });
  await page.fill('#signatoryName', 'Priya Sharma');
  await page.fill('#signatoryCapacity', 'Managing Director');
  await page.check('#consentAge');
  await page.check('#consentTerms');
  await page.locator('#sigPad').scrollIntoViewIfNeeded();
  const padBox = await page.locator('#sigPad').boundingBox();
  check(!!padBox && padBox.width > 200 && padBox.height >= 140, 'draw pad visible for signing');
  await page.mouse.move(padBox.x + 40, padBox.y + padBox.height * 0.7);
  await page.mouse.down();
  for (let i = 1; i <= 14; i++) {
    const px = padBox.x + 40 + (padBox.width - 90) * (i / 14);
    const py = padBox.y + padBox.height * (0.55 + 0.22 * Math.sin(i * 1.1));
    await page.mouse.move(px, py, { steps: 2 });
  }
  await page.mouse.up();
  await page.waitForFunction(() => window.__brandynx.evaluate().allOk === true, null, { timeout: 5000 });
  await page.waitForFunction(() => !!window.__brandynx.getPdf(), null, { timeout: 15000 });

  /* ---------- 4. Agreement PDF ---------- */
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#downloadBtn')]);
  const agrPath = path.join(OUT, 'alt-agreement.pdf');
  await dl.saveAs(agrPath);
  const agrBytes = fs.readFileSync(agrPath);
  const agrImgs = (agrBytes.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;
  check(agrImgs >= 3, 'agreement PDF embeds provider signature + stamp + drawn client signature (' + agrImgs + ' image objects)');
  const agrTxt = path.join(OUT, 'alt-agreement.txt');
  execFileSync('pdftotext', ['-enc', 'UTF-8', '-layout', agrPath, agrTxt]);
  const flat = fs.readFileSync(agrTxt, 'utf8').replace(/\s+/g, ' ').replace(/--/g, '—');
  check((flat.match(/SIGNED — USER/g) || []).length === 3, 'all three user blocks marked SIGNED — USER');
  check(!flat.includes('PENDING USER SIGNATURE'), 'no pending signature markers remain');
  check(flat.includes('Signed for the User · Test Provider · 18 Dec 2026'), 'user signature certificate line uses configured trading name and sign date');
  check(flat.includes('Electronically signed by the Client and the User — countersigned and stamped'), 'cover document status reflects countersignature');
  check(flat.includes('User stamp / seal — affixed by Test Provider'), 'stamp box caption printed');
  check(!flat.includes('Affix stamp here'), 'placeholder stamp box replaced by stamp image');
  check(flat.includes('DIGITAL SIGNATURE CERTIFICATE'), 'audit certificate still present');
  check(flat.includes('TEST PROVIDER'), 'headers, cover and footers use the configured brand name');
  check(!/Brandynx/.test(flat.replace(/Brandynx Sign/g, '')), 'no leftover Brandynx identity when a different user is configured (product name "Brandynx Sign" aside)');
  check(/^Test_Provider_Agreement_.*_signed\.pdf$/.test(dl.suggestedFilename()), 'agreement filename uses the configured brand: ' + dl.suggestedFilename());

  /* ---------- 5. Invoice PDF ---------- */
  const [dlInv] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#invoiceBtn')]);
  const invPath = path.join(OUT, 'alt-invoice.pdf');
  await dlInv.saveAs(invPath);
  const invBytes = fs.readFileSync(invPath);
  const invImgs = (invBytes.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;
  check(invImgs >= 2, 'invoice PDF embeds provider signature + stamp images (' + invImgs + ' image objects)');
  const invTxt = path.join(OUT, 'alt-invoice.txt');
  execFileSync('pdftotext', ['-enc', 'UTF-8', '-layout', invPath, invTxt]);
  const invFlat = fs.readFileSync(invTxt, 'utf8').replace(/\s+/g, ' ').replace(/--/g, '—');
  check(invFlat.includes('Test Provider Private Limited'), 'invoice shows configured user legal name');
  check(invFlat.includes('USER') && !invFlat.includes('SERVICE PROVIDER'), 'invoice user box titled USER');
  check(invFlat.includes('TEST PROVIDER'), 'invoice header and footer use the configured brand name');
  check(invFlat.includes('For Test Provider'), 'invoice signature line reads For <brand>');
  check(invFlat.includes('Electronically signed'), 'invoice footer notes electronic signature');
  check(invFlat.includes('Authorised Signatory, Director'), 'invoice signatory block printed');
  check(/^Test_Provider_Invoice_.*\.pdf$/.test(dlInv.suggestedFilename()), 'invoice filename uses the configured brand: ' + dlInv.suggestedFilename());

  check(pageErrors.length === 0, 'no console/page errors', pageErrors.join(' | '));
} catch (err) {
  failures.push('TEST RUNNER ERROR: ' + (err && err.stack ? err.stack : err));
  console.error('\nTEST RUNNER ERROR:', err);
} finally {
  await browser.close();
  if (server) server.close();
}

console.log('\n========================================');
console.log(passed + ' passed, ' + failures.length + ' failed');
if (failures.length) {
  console.log('\nFailures:');
  failures.forEach((f) => console.log(' - ' + f));
  process.exit(1);
}
