# Brandynx Sign

Private, single-file e-signing page for two-party client agreements (User + Client): Master Service Agreement (15 clauses), Client Quotation with a package dropdown and live package summary, Scope of Work, signature (hand-drawn on a pad or uploaded photo of a signature), and generated PDFs — the signed agreement (agreement + signature page + audit page with a digital signature certificate) plus a separate standalone tax invoice — that the client downloads or shares via WhatsApp.

Essential values (User identity, package, price, tax, advance, deliverables, process, payment terms) are **locked** so the client cannot change them by accident. A password-protected **edit password** unlocks them in the browser session when you need to adjust them for a particular situation; sharing the edit password with the client is optional and per-link.

The page also has an in-page **admin panel** (`#admin`): pick a package, enter client details, get a freshly generated access code + edit password + private signing link per user. No backend.

Static HTML on GitHub Pages. One file. No backend, no analytics, no external requests at runtime — `pdf-lib` is inlined and the page works offline after load. The single exception is the optional **Use current location** button on the client address: only when tapped does the page ask the browser for GPS coordinates and send them to OpenStreetMap Nominatim (`nominatim.openstreetmap.org`) to look up a street address (see Limitations).

## Files

| Path | Purpose |
| --- | --- |
| `src/template.html` | The app: markup, styles, SHA-256, WebAuthn passkey flow, admin panel, PDF generator. |
| `tools/build.mjs` | Injects `pdf-lib` + client config (with `editHash`, `fxRate`) into the template → `dist/<slug>.html` and `upload/<slug>.html`. |
| `tools/new-client.mjs` | Creates a new per-client config (`clients/<slug>.json`) with a random access code and builds it (alternative to the in-page admin panel). |
| `clients/default.json` | Config for the default build (`58c8a0476f`): 5 catalogue packages (USD, with metadata + process fields), `addOns`, user defaults (in `prefill`), provider images, `locked` essentials, `fxRate` (INR per USD, default 88), plaintext `accessCode` + `editCode` — keep private. |
| `assets/provider-sign.png`, `assets/provider-stamp.png` | User signature and stamp images (transparent PNG, inlined at build time). |
| `upload/58c8a0476f.html` | Ready-to-upload build. |
| `upload/robots.txt` | Disallow-all robots file. Upload once to the repo root. |
| `tests/e2e.mjs` | Playwright end-to-end checks (gating, passkey via CDP virtual authenticator, totals, amount + percentage discount, currency auto-conversion, phone country codes, serial agreement reference, location button with stubbed geolocation/fetch, package presets + process fields + info box, locked essentials + edit password unlock/lock, drawn/uploaded signature, USD, invoice PDF, agreement PDF text + layout, share stub, mobile overflow, admin panel + serial + generated link flow + per-link edit password, privacy). |
| `tests/provider-assets.mjs` | Builds an alternate page with a different user identity + sign/stamp images and checks both PDFs embed them and use the configured brand. |
| `test-results/` | Outputs from the last test run (`downloaded*.pdf`, `invoice*.pdf`, page renders, screenshots, `last-run.txt`). |

## Roles: User and Client

There are only two parties in the agreement:

- **User** — the service side (previously "Service Provider"). Default values come from `prefill` (`providerLegalName`, `providerTradingName`, `providerLegalStatus`, `providerSignatoryName`, `providerSignatoryCapacity`) and are **locked** by default.
- **Client** — the client company, contact, address, email and phone (editable by the client).

The User's trading name (or legal name if no trading name) is used as the brand across the PDFs: page headers, cover, footers, filenames (`<Brand>_Agreement_…pdf`, `<Brand>_Invoice_…pdf`) and document metadata. `provider` in the config now only carries presentation assets: `signImageFile`, `stampImageFile`, optional `signDate`, optional `tagline`. "Brandynx Sign" remains the product name in the page chrome and audit metadata.

## Locked essentials and the edit password

`clients/default.json → locked` lists the essential field ids that are read-only for the client:

- User identity: `providerLegalName`, `providerTradingName`, `providerLegalStatus`, `providerSignatoryName`, `providerSignatoryCapacity`
- Quotation: `packageName`, `packageAmount`, `taxRate`, `advancePercent`, `adSpend`, `paymentMethod`, `providerGstin`
- Deliverables: all `del*Qty` / `del*Notes` pairs
- Process (SOW): `sowPlatforms`, `tlFeedbackWindow`, `tlFinalDelivery`, `sowRevisionRounds`, `sowAssumptions`
- Scope boundary: `sowExtraRate`, `sowExcluded`

Everything else stays editable by the client: client details, dates, reference numbers, currency, additional services, discount, invoice number/dates, SOW objective, brief/draft dates, approval channel/details, client-provided assets and approval responsibility.

**Edit password.** `editCode` in `clients/default.json` (the plaintext code is **not committed to this repository** — see *Access code, edit password and user details*) is never shipped in plaintext — only its SHA-256 hash (`editHash`) is embedded in the page. In the **Client Quotation** card:

1. Enter the edit password in *Edit password for locked fields* and press **Unlock editing**. Every locked field becomes editable for this browser session and its badge changes from *Locked* to *Unlocked*.
2. Change the package, price, tax, advance, scope, process, payment terms or user identity as needed. If you edit any package-managed field by hand (name, amount, deliverables, process fields), the **Package option** dropdown switches to *Custom*.
3. Press **Lock again** to make the essentials read-only before handing the device to the client.

A wrong password shows an error and changes nothing. Unlocking is session-only — reloading the page re-locks everything (and clears the form, as before).

## Packages

`clients/default.json → packages` holds the 5 packages from the *Brandynx International Service & Pricing Catalogue 2026*, shown as the **Package option** dropdown in the Quotation section. Prices are stored in **USD** (`currency: "USD"`) and converted to the selected page currency using `fxRate` (₹88/USD by default):

| Package (`id`) | USD / month | Adds (INR at ₹88) | Platforms | Feedback window | Videos / month |
| --- | --- | --- | --- | --- | --- |
| Essential (`essential`) | 1,500 | ₹1,32,000 | Instagram (1 platform) | 3 business days | 8 standard + 2 bonus = 10 |
| Growth (`growth`, default) | 2,500 | ₹2,20,000 | Up to 2 platforms | 2 business days | 12 standard + 4 bonus = 16 |
| Premium (`premium`) | 4,000 | ₹3,52,000 | Up to 3 platforms | 1 business day | 16 standard + 6 bonus = 22 |
| Elite Brand Partner (`elite`) | 6,000 | ₹5,28,000 | Up to 4 platforms | 1 business day | 20 standard + 8 bonus = 28 |
| Enterprise (`enterprise`) | 8,000 starting (range USD 8,000–12,000 in `priceNote`) | ₹7,04,000 | Agreed platforms (custom scope) | As agreed in writing | Custom allocation |

```json
{ "id": "growth", "label": "Growth", "name": "Growth — Monthly Social Media Retainer", "amount": "2500", "currency": "USD",
  "tagline": "Consistency with a stronger growth rhythm", "idealFor": "Growing businesses that need coordinated activity across two platforms.",
  "videoValue": "16 total videos per month (12 standard + 4 bonus)", "serviceSupport": "Priority communication and a monthly strategy review.",
  "deliverables": { "delReelsQty": "12 standard + 4 bonus = 16 / month", "…": "…" },
  "fields": { "sowPlatforms": "Up to 2 social media platforms", "tlFeedbackWindow": "2 business days",
              "tlFinalDelivery": "…", "sowRevisionRounds": "2", "sowAssumptions": "…" } }
```

- Choosing a preset fills **price** (`packageName`, `packageAmount` in the current currency + totals), every deliverable quantity / notes field, and the **process** fields (`sowPlatforms`, `tlFeedbackWindow`, `tlFinalDelivery`, `sowRevisionRounds`, `sowAssumptions`). The dropdown stays selectable for the client; choosing a preset overwrites the locked fields with that package's canonical values.
- A **Package option** summary box (`#packageInfo`) appears below the Quotation fields with the catalogue details for the selected package: Package, Price (`amount + GST = total · advance`), **Ideal for** (tagline + description), **Fee range** (when present, e.g. Enterprise), **Video value**, **Service & support**, Deliverables and Process. The same values flow into the Quotation/Invoice/SOW PDFs.
- `clients/default.json → addOns` lists the catalogue's 9 optional add-ons with indicative starting prices (USD); they appear in the collapsible **Optional add-ons** reference at the bottom of the Quotation card. They are informational — the client enters any agreed add-on under *Additional services*.
- The page preselects the preset matching the prefilled package name + amount (and process/deliverables when present); if none matches it shows **Custom**. Manual edits to the package name, amount, deliverables or process fields switch the dropdown to **Custom**.
- Default prefill is **Growth at ₹2,20,000** (₹88 × USD 2,500), currency INR, GST 18%, advance 50%. The catalogue's commercial terms are pre-filled too (`commercialNotes`, `sowExcluded`, `sowExtraRate`, `sowClientAssets`, `sowClientApproval`, per-package `sowAssumptions`). Switch the currency to USD on the page (or change `prefill.currency` to `"USD"` and `prefill.packageAmount` to `"2500"` in the config) to see the exact catalogue USD prices.

## Quotation & client-field helpers

- **Approval channel** (`tlApprovalChannel`): Email, WhatsApp (default), Instagram, Facebook, TikTok, Project tool.
- **Discount — Amount or Percentage** (`discountType` + `discountAmount`): *Amount* deducts a flat figure (INR/USD); *Percentage* deducts that % of package + additional services and shows e.g. `-INR 5,000.00 (10%)`. Percentage is capped at 100 and blocks signing above it; discount cannot exceed the subtotal. The PDFs print the discount with its percentage and reason (e.g. `10% — Launch offer`), and the amount in words is computed from the discounted total.
- **Currency auto-conversion** (`fxRate` in the config, default **₹88 per USD**): switching `INR ↔ USD` converts `packageAmount`, `additionalAmount`, an *Amount* discount and the currency figure inside `sowExtraRate` at that fixed rate (rounded to 2 decimals). Percentage discounts stay as the entered %. A second switch back restores the exact original strings when the field wasn't edited in between (e.g. `220000 ↔ 2500`, `INR 1,500 ↔ USD 17.05`); editing a converted value converts the edit normally. Package presets store their catalogue amount in their own `currency` (USD) and are converted on the fly, so the selected preset (and its `#packageInfo` summary) stays matched in both currencies — USD shows the exact catalogue price (e.g. USD 2,500.00). Rates are static — change `fxRate` in `clients/default.json` and rebuild (or unlock with the edit password) when needed.
- **Phone country code** (`clientPhone`): the phone field is a country-code selector + number input. Default is **+91 India**; ~40 countries/codes are listed (+1 USA/Canada, +44 UK, +61 Australia, +971 UAE, +65 Singapore, +880 Bangladesh, +977 Nepal, +49 Germany, …). The value is stored/printed as `+91 98765 43210`; prefills like `+44 7700 900123` are split back into selector + number. The admin panel has the same selector.
- **Serial agreement reference** (`agreementRef`, mirrored into `relatedMsaRef` / `sowRelatedRefs`): format `BRX/MSA/<year>/001`, then `002`, `003`, … using the current year, restarting at `001` each year. The **Quotation number/version** (`quoteNumber`) and **SOW number/version** (`sowNumber`) are filled automatically from the same serial — `BRX/Q/<year>/<nnn> v1` and `BRX/SOW/<year>/<nnn> v1` — and the SOW's *Related MSA and quotation* field shows `BRX/MSA/<year>/<nnn> / BRX/Q/<year>/<nnn> v1`; editing the agreement reference re-numbers both (unless you typed a custom quotation/SOW number), and editing the quotation number updates the SOW related references. The admin panel fills the next serial automatically (shown in *Agreement reference (auto serial)*) and carries the serial + derived quotation/SOW numbers into the generated link's prefill; the counter is per browser in `localStorage` (`brandynx:msaSerial:<year>`), incremented when `#admin` opens and on **New client**. The bare signing page (no link) fills the next serial and derived numbers automatically. These fields stay editable unless added to `locked`.
- **Use current location** (client address): the **Use current location** button under *Client address* asks the device for GPS coordinates, reverse-geocodes them via OpenStreetMap Nominatim, and fills `"<looked-up address> (GPS pin: <lat>, <lon>)"` — editable afterwards. If the lookup fails or is blocked, it fills `"Current location — GPS pin: <lat>, <lon> — https://www.google.com/maps?q=<lat>,<lon>"`. Permission denied / unavailable / timeout show a warning and leave the field untouched. This is the only external request the page makes, and only when the button is tapped.

## Admin panel: per-user code, edit password + private link (`#admin`)

Open `…/58c8a0476f.html#admin` (no link to it from the signing page):

1. User fields are prefilled from the page's own defaults (edit them for a different user).
2. Enter client legal name, email, phone (+ country code), address / contact and project name; pick a package. The **Agreement reference** field is auto-filled with the next serial (`BRX/MSA/<year>/001`, `002`, …) and goes into the link as `agreementRef` + `relatedMsaRef`; edit it if you need a different reference.
3. An access code (`BX-XXXX-XXXX-XXXX`) is generated automatically — **New code** regenerates it, or type your own (min 8 characters).
4. An edit password (`BX-EDIT-XXXX-XXXX`) is generated automatically — **New password** regenerates it, or type your own (min 8 characters). Leave it empty to fall back to the page's default edit password. Share it with the client only if they may change the locked fields; otherwise keep it with the User.
5. The **Private signing link** is generated in the browser: `…/58c8a0476f.html#u=<payload>`. Copy it and the code, and send them **separately**.

How the link works: the part after `#` is a compact (deflate-raw, base64url) JSON config — `{ v, accessHash, editHash?, prefill }` — holding only the SHA-256 hashes of that user's code (and edit password) plus the prefilled user / client / package / serial-reference values (including the package's process fields). It never leaves the browser and is not sent to any server. When the client opens it, the page decodes it before rendering, merges the prefill over its own defaults, and verifies the access code, passkey and edit password against that link's hashes only — so the default code and default edit password do not work on a generated link, and each link has its own. **New client** clears the client fields, resets the phone code to +91, advances the serial reference and generates a fresh code, edit password and link.

## Deploy (GitHub Pages, repo `saharan7317/agreement-101`)

1. Open `https://github.com/saharan7317/agreement-101`.
2. **Settings → Pages → Build and deployment**: Source *Deploy from a branch*, Branch `main`, folder `/ (root)`. Save.
3. Files at the **repository root** (not a subfolder):
   - `58c8a0476f.html` — keep the exact file name (source: `upload/58c8a0476f.html`).
   - `robots.txt` — once; it disallows all crawlers.
4. Wait for the Pages build, then open `https://saharan7317.github.io/agreement-101/58c8a0476f.html` on a phone.
5. For each client: open `https://saharan7317.github.io/agreement-101/58c8a0476f.html#admin`, create the link, and send link + code **separately**.

The page also carries `<meta name="robots" content="noindex,nofollow">`; the file name is a random slug so it is only reachable with the link.

## Access code, edit password and user details

- Default page access code and default edit password live in **`clients/default.json` → `accessCode` / `editCode`** (kept local and git-ignored — never commit that file or paste the codes here). Only their SHA-256 hashes ship in the HTML (`accessHash`, `editHash`). The old demo code `BRANDYNX` no longer works, and a generated `#admin` link ignores the default code. Rotate the default code: `node tools/build.mjs --code "NEW-CODE"` (one-off override); to make it permanent change `accessCode` in `clients/default.json` and rebuild. Rotate the edit password the same way via `editCode`, or change it per link in the admin panel.
- `clients/default.json → prefill` holds the user defaults and the default Growth package's process values. `providerLegalName` is a **flagged placeholder** ("Brandynx — legal contracting party to be confirmed") and `providerLegalStatus` states the brand is a trade name — replace them with the real contracting party (legal name, status, address, signatory) before sending to a real client, then rebuild, or edit them in the admin panel for each link.
- **User signature & stamp images**: `provider.signImageFile` / `provider.stampImageFile` (PNG/JPG, paths relative to `brandynx-sign/` or absolute) and optional `provider.signDate` / `provider.tagline`. `build.mjs` inlines the images as data URLs; when present, all three "For the User" blocks in the agreement and the invoice signature block show the signature image with `SIGNED — USER`, a signed certificate line and the stamp image in the stamp box. Without them the User blocks stay pending blank boxes. The default build ships with `assets/provider-sign.png` and `assets/provider-stamp.png` and no `signDate`, so the User blocks carry the client's signing date.
- **Locked vs editable fields**: `locked` in the config lists the essential ids above. They are read-only and take values from `prefill` / the selected package; the edit password unlocks them in-session. Remove an id from `locked` in the config and rebuild if a client should edit that field freely.

## New client via CLI (optional)

```sh
node tools/new-client.mjs --name "Acme Interiors" --prefill acme.json
```

- Prints a new access code (`BX-XXXX-XXXX-XXXX`), the edit password (from the default config or `--edit-code "CUSTOM-EDIT-PW"`) and the link (`…/<slug>.html`), writes `clients/<slug>.json` and builds `dist/<slug>.html` + `upload/<slug>.html` (packages, provider images, locked fields and prefill are copied from `clients/default.json`; `--prefill extra.json` merges over the default prefill, `null` removes a key).
- Upload `upload/<slug>.html` to the repository root with that exact name. The base URL is `pagesBase` in `clients/default.json`.

## What the client sees

1. Fill MSA, Quotation, SOW. Locked essentials (User identity, package, price, tax, advance, ad spend, deliverables, process, payment terms, extra-rate and exclusions — see list above) are read-only; client details, dates, references, currency, add-ons, discount type + value and invoice fields are editable; choose a **Package option** to fill that package's price, deliverables and process in one click and view its summary box + the optional add-ons reference; currency switches between **INR and USD**, auto-converting the amounts (see *Quotation & client-field helpers*); the client phone has a country-code selector (+91 default); the client address has a **Use current location** button; `agreementRef` auto-fills the next serial (`BRX/MSA/<year>/001…`). Optional invoice fields: invoice number, invoice date, invoice due date (User GSTIN is a locked field, blank unless you set it). Any **required field that is still blank is shaded light brown** (tan border + a legend line above the MSA fields counting how many essentials remain) and the highlight clears as soon as it is filled — clear a field and it comes back.
2. Signing: signatory name + capacity, then choose one of two signature modes (typed signatures were removed):
   - **Draw** (default) — draw on the on-screen pad (finger, stylus or mouse); the ink is trimmed and embedded as a transparent PNG. The drawing is preserved if the window resizes.
   - **Upload photo** — pick a PNG/JPG/WebP photo or scan (≤ 12 MB); the page removes the paper background in the browser, forces ink colour, trims and downscales it, and embeds it as a PNG. Nothing is uploaded anywhere.
   Switching tabs clears a signature made in the other mode. Then tick two consent checkboxes.
3. Enter the access code → **Verify with passkey** (platform WebAuthn, user verification required). The passkey must be created/verified after a correct code.
4. Download enables only when every required field is valid, email is valid, package amount > 0, discount within limits (≤ subtotal, or ≤ 100% in percentage mode), code matches, passkey verified, both consents ticked and a drawn or uploaded signature is present.
5. Outputs:
   - **Download final PDF** or **Share on WhatsApp** — the signed agreement PDF: cover, MSA parties + clauses 1–15, signatures (User block with signature image when configured, Client signature image — hand-drawn or uploaded — with a "Digitally signed by …" line, witnesses 1–2, stamp box with the User stamp when configured), quotation with live totals + acceptance blocks, SOW with deliverables table and the package's timeline/revision process, Invoice & Payment Record appendix, and the Audit Record (UTC timestamp, signature record, identity methods, consents, user agent, a green **DIGITAL SIGNATURE CERTIFICATE** box with Certificate ID + fingerprint, SHA-256 of the agreement pages).
   - **Download separate invoice PDF** — a standalone 2-page **Tax Invoice**: invoice number/date/due date, User box (legal name, trading name, status, GSTIN slot, authorised signatory) and Bill To box, charges table (package, additional, discount, subtotal, GST @ rate%, total, advance, balance), amount in words, payment terms + tax-treatment note, declaration, signature block (with User signature/stamp images when configured). GSTIN is only printed if entered; never invent one.

Currency is `INR` or `USD`; amounts are formatted `en-IN` (INR) / `en-US` (USD). Non-WinAnsi characters (Devanagari, emoji) in PDF text are replaced with `?` because pdf-lib's built-in fonts are WinAnsi-only — keep names and values in Latin script for the PDF.

## Tests

```sh
node tools/build.mjs
node tests/e2e.mjs
node tests/provider-assets.mjs
```

Needs Playwright Chromium (`npx playwright install chromium` if the cached headless-shell isn't found) and `pdftotext` (xpdf/poppler) on PATH for the PDF text assertions. Last run: **e2e 412 passed, 0 failed**; **provider-assets 30 passed, 0 failed**.

Not covered by the automated tests: real-device passkey prompts, real GPS permission + OpenStreetMap lookup, and WhatsApp share (Android Chrome / iPhone Safari). Do one live pass on each before relying on it.

## Known limitations

- **Browser-only verification.** The access code, passkey and edit password are checked in the page; there is no server. A technically skilled client could edit the page or call the PDF generator from devtools. Treat it as deterrence and audit trail, not as a certified signature.
- **Public-by-link hosting.** GitHub Pages files are public if the URL is known. Random slug + `robots.txt` + `noindex` keep it out of search engines; use a long random access code and send link and code separately. A generated `#u=` link contains the prefilled user/client/package details and the code + edit password hashes (base64url — readable by anyone who has the link); it never contains the code or edit password themselves or any plaintext secret, but the prefilled package/price/process values are readable. Anyone who opens `#admin` can generate their own link against this static page — the admin panel is a convenience tool, not an access-controlled backend.
- **Edit password scope.** It only unlocks locked fields for the current browser session so the essentials can be adjusted "according to the situation"; it is not an account system. Whoever knows the password (including a client you share it with) can change locked fields before signing. Lock again (or reload) before handing the device to the client. The unlock is not recorded in the PDF beyond the final values used.
- **Older `#u=` links** generated before this change do not carry process-field prefill, an `editHash` or the serial `agreementRef`; regenerate them from `#admin` so the package process fields, per-link edit password and serial reference apply (old links still open; they fall back to the page's default edit password and auto-fill the next serial from the local counter).
- **Signature types** — typed signatures were removed; the page accepts only a drawn pad signature or an uploaded photo/scan of a handwritten signature, embedded as images. The "DIGITAL SIGNATURE CERTIFICATE" box is a self-generated audit record (Certificate ID + document fingerprint), not a CA-issued digital signature certificate (DSC) under the IT Act.
- **User countersignature** — when signature/stamp images are configured the PDFs carry them; that is a static image applied by the build, not a cryptographic signature. Without images the User blocks stay pending blank boxes.
- **Invoice/tax**: the appendix and invoice are drafting templates, not legal or tax advice. GST rate and treatment must be confirmed by a qualified accountant; no GSTIN is added unless real.
- **Legal party**: confirm the contracting legal entity and address for the User before real use.
- **In-app browsers** (Instagram/WhatsApp WebView) may not support passkeys or file sharing; the page tells the user to open it in Chrome/Safari.
- **State is in memory only** — reloading clears the form and re-locks essentials. The only thing stored on the device is the admin panel's per-year serial counter (`localStorage` key `brandynx:msaSerial:<year>`); the generated code and edit password are not persisted — copy them before closing the page.
- **Serial reference counter is per browser.** `BRX/MSA/<year>/NNN` increments in the browser where `#admin` is used; another device/browser (or cleared site data) starts again at `001`. Keep one admin device, or edit the reference manually when needed. The year comes from the device clock.
- **Currency rate is static** — conversion uses `fxRate` from the config (₹88 per USD by default), not a live exchange rate, and it converts only the package, additional amount, *Amount* discount and the `sowExtraRate` figure. Percentage discounts are not converted. Catalogue package prices are stored in USD, so the INR page shows the ₹88-converted equivalent (e.g. Essential ₹1,32,000 for USD 1,500); switch to USD for the exact catalogue figures.
- **Add-ons reference is informational** — the 9 optional add-ons with indicative starting prices are shown for reference only (not selectable line items, not printed in the PDFs); list any agreed add-on under *Additional services* with its price.
- **Location lookup sends coordinates to OpenStreetMap** — pressing **Use current location** shares the device's GPS coordinates with `nominatim.openstreetmap.org` (public service, no API key; usage policy limits apply). If you want zero external requests, don't press the button (typing the address works offline). GPS is most accurate outdoors and may be approximate on desktops; always check the filled address and pin.
- **Browsers without `CompressionStream`** generate an uncompressed (`#u=j…`) link instead — longer but still functional.
