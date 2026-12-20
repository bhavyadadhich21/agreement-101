// Builds a self-contained signing page from src/template.html + a client config.
// Usage: node tools/build.mjs [--config clients/default.json] [--out dist/<slug>.html] [--code "ONE-OFF-CODE"] [--no-upload-copy]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
}
const hasFlag = (name) => args.includes('--' + name);

const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

export function build(configPath, outPath, opts = {}) {
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const slug = String(cfg.slug || '').trim();
  if (!/^[a-z0-9]{6,32}$/.test(slug)) throw new Error('slug must be 6-32 lowercase alphanumerics, got: ' + slug);

  let accessHash = '';
  if (opts.code) accessHash = sha256(String(opts.code).trim());
  else if (cfg.accessCode) accessHash = sha256(String(cfg.accessCode).trim());
  else if (cfg.accessHash) accessHash = String(cfg.accessHash).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(accessHash)) throw new Error('Provide accessCode or a 64-char hex accessHash in ' + configPath);

  let editHash = '';
  if (cfg.editCode) editHash = sha256(String(cfg.editCode).trim());
  else if (cfg.editHash) editHash = String(cfg.editHash).trim().toLowerCase();
  if (editHash && !/^[0-9a-f]{64}$/.test(editHash)) throw new Error('editHash must be a 64-char hex SHA-256 in ' + configPath);

  if (cfg.provider && typeof cfg.provider !== 'object') throw new Error('provider must be an object in ' + configPath);

  // Provider stamp / signature images: resolved from disk to data URLs and embedded in the build.
  const provider = Object.assign({}, cfg.provider);
  for (const [fileKey, urlKey] of [['signImageFile', 'signImage'], ['stampImageFile', 'stamp']]) {
    const fileVal = provider[fileKey];
    delete provider[fileKey];
    if (!fileVal) continue;
    if (provider[urlKey]) continue; // already inline (e.g. data URL)
    const abs = path.isAbsolute(fileVal) ? fileVal : path.join(ROOT, fileVal);
    if (!fs.existsSync(abs)) throw new Error('Provider image not found: ' + abs + ' (from ' + fileKey + ' in ' + configPath + ')');
    const ext = path.extname(abs).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : (ext === '.jpg' || ext === '.jpeg') ? 'image/jpeg' : null;
    if (!mime) throw new Error('Provider image must be .png or .jpg: ' + abs);
    provider[urlKey] = 'data:' + mime + ';base64,' + fs.readFileSync(abs).toString('base64');
  }

  const packages = Array.isArray(cfg.packages)
    ? cfg.packages.filter((p) => p && typeof p === 'object').map((p, i) => ({
        id: String(p.id || ('pkg' + (i + 1))),
        label: String(p.label || p.name || ('Package ' + (i + 1))),
        name: String(p.name || p.label || ''),
        amount: p.amount == null ? '' : String(p.amount),
        currency: String(p.currency || ''),
        tagline: String(p.tagline || ''),
        idealFor: String(p.idealFor || ''),
        videoValue: String(p.videoValue || ''),
        serviceSupport: String(p.serviceSupport || ''),
        priceNote: String(p.priceNote || ''),
        deliverables: p.deliverables && typeof p.deliverables === 'object' ? p.deliverables : {},
        fields: p.fields && typeof p.fields === 'object' ? p.fields : {}
      }))
    : [];

  const addOns = Array.isArray(cfg.addOns)
    ? cfg.addOns.filter((a) => a && typeof a === 'object' && a.name).map((a) => ({ name: String(a.name), price: String(a.price || '') }))
    : [];

  const appConfig = {
    slug,
    provider,
    locked: Array.isArray(cfg.locked) ? cfg.locked : [],
    accessHash,
    editHash,
    fxRate: cfg.fxRate == null || cfg.fxRate === '' ? '' : String(cfg.fxRate),
    packages,
    addOns,
    prefill: cfg.prefill || {}
  };
  const configJson = JSON.stringify(appConfig)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  const template = fs.readFileSync(path.join(ROOT, 'src', 'template.html'), 'utf8');
  const pdfLib = fs.readFileSync(path.join(ROOT, 'node_modules', 'pdf-lib', 'dist', 'pdf-lib.min.js'), 'utf8');
  if (pdfLib.includes('</script')) throw new Error('pdf-lib bundle contains </script — cannot inline safely');
  if (template.split('/*__PDFLIB__*/').length !== 2) throw new Error('template must contain exactly one /*__PDFLIB__*/ placeholder');
  if (template.split('__APP_CONFIG__').length !== 2) throw new Error('template must contain exactly one __APP_CONFIG__ placeholder');

  let html = template.replace('/*__PDFLIB__*/', () => pdfLib);
  html = html.replace('__APP_CONFIG__', () => configJson);

  const out = outPath || path.join(ROOT, 'dist', slug + '.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html, 'utf8');

  const robotsSrc = path.join(ROOT, 'upload', 'robots.txt');
  fs.mkdirSync(path.join(ROOT, 'upload'), { recursive: true });
  if (!fs.existsSync(robotsSrc)) fs.writeFileSync(robotsSrc, 'User-agent: *\nDisallow: /\n', 'utf8');

  if (!opts.noUploadCopy) {
    fs.copyFileSync(out, path.join(ROOT, 'upload', path.basename(out)));
  }

  return { out, bytes: Buffer.byteLength(html, 'utf8'), slug, accessHash, editHash, accessCode: cfg.accessCode || null, editCode: cfg.editCode || null, cfg };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const configPath = path.resolve(ROOT, arg('config', 'clients/default.json'));
  const outArg = arg('out', null);
  const res = build(configPath, outArg ? path.resolve(ROOT, outArg) : null, { noUploadCopy: hasFlag('no-upload-copy'), code: arg('code', null) });
  console.log('Built ' + path.relative(ROOT, res.out));
  console.log('  size: ' + (res.bytes / 1024).toFixed(1) + ' KB · slug: ' + res.slug + ' · accessHash: ' + res.accessHash.slice(0, 12) + '…' + (res.editHash ? ' · editHash: ' + res.editHash.slice(0, 12) + '…' : ' · no edit password'));
  if (res.cfg.pagesBase) console.log('  url:  ' + res.cfg.pagesBase.replace(/\/?$/, '/') + res.slug + '.html');
  console.log('  upload copy: ' + path.relative(ROOT, path.join(ROOT, 'upload', path.basename(res.out))));
}
