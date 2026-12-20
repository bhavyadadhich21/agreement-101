// Creates a new per-client locked build.
// Usage:
//   node tools/new-client.mjs --name "Acme Interiors" [--code "CUSTOM-CODE"] [--prefill my-prefill.json]
// Prints the private link and the access code. Upload dist/<slug>.html (and robots.txt once) to the repo root.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from './build.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
}
const name = arg('name', null);
if (!name) {
  console.error('Usage: node tools/new-client.mjs --name "Client name" [--code "CUSTOM-CODE"] [--edit-code "EDIT-PW"] [--prefill extra-prefill.json] [--slug 10hex]');
  process.exit(1);
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode() {
  const bytes = crypto.randomBytes(12);
  const groups = [];
  for (let g = 0; g < 3; g++) {
    let s = '';
    for (let i = 0; i < 4; i++) s += CODE_ALPHABET[bytes[g * 4 + i] % CODE_ALPHABET.length];
    groups.push(s);
  }
  return 'BX-' + groups.join('-');
}

const defaultCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'clients', 'default.json'), 'utf8'));
const slug = arg('slug', crypto.randomBytes(5).toString('hex'));
if (!/^[a-z0-9]{6,32}$/.test(slug)) { console.error('Invalid slug: ' + slug); process.exit(1); }
if (fs.existsSync(path.join(ROOT, 'clients', slug + '.json'))) { console.error('clients/' + slug + '.json already exists'); process.exit(1); }

const code = arg('code', null) || randomCode();
if (code.trim().length < 8) { console.error('Access code must be at least 8 characters (12+ recommended).'); process.exit(1); }

const editCode = arg('edit-code', null) || (defaultCfg.editCode ? String(defaultCfg.editCode) : null);
if (editCode && editCode.trim().length < 8) { console.error('Edit password must be at least 8 characters.'); process.exit(1); }

const prefill = Object.assign({}, defaultCfg.prefill || {});
const extraPrefillPath = arg('prefill', null);
if (extraPrefillPath) {
  const extra = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), extraPrefillPath), 'utf8'));
  for (const [k, v] of Object.entries(extra)) {
    if (v === null) delete prefill[k];
    else prefill[k] = v;
  }
}

const cfg = {
  slug,
  clientLabel: name,
  pagesBase: defaultCfg.pagesBase,
  accessCode: code.trim(),
  editCode: editCode ? editCode.trim() : undefined,
  fxRate: defaultCfg.fxRate,
  provider: defaultCfg.provider,
  locked: Array.isArray(defaultCfg.locked) ? defaultCfg.locked : [],
  packages: Array.isArray(defaultCfg.packages) ? defaultCfg.packages : [],
  addOns: Array.isArray(defaultCfg.addOns) ? defaultCfg.addOns : [],
  prefill
};
const cfgPath = path.join(ROOT, 'clients', slug + '.json');
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
const res = build(cfgPath, path.join(ROOT, 'dist', slug + '.html'));

console.log('');
console.log('New client build: ' + name);
console.log('  config:      ' + path.relative(ROOT, cfgPath) + '   (contains the plaintext code — keep private)');
console.log('  file:        ' + path.relative(ROOT, res.out) + '   (' + (res.bytes / 1024).toFixed(1) + ' KB)');
console.log('  access code: ' + code + '   (send this separately from the link)');
if (editCode) console.log('  edit pw:     ' + editCode.trim() + '   (unlocks the locked essential fields in the browser; share only if the client may edit them)');
if (cfg.pagesBase) console.log('  link:        ' + cfg.pagesBase.replace(/\/?$/, '/') + slug + '.html');
console.log('');
console.log('Next steps:');
console.log('  1. Upload dist/' + slug + '.html to the repository root (file name must stay ' + slug + '.html).');
console.log('  2. Upload upload/robots.txt to the repository root once (if not already there).');
console.log('  3. Open the link on a phone, complete the form, verify code + passkey, download the PDF.');
console.log('');
