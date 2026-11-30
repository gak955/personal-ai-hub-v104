# CHANGELOG — AI API Hub Android v1.0.4

Continuation of v1.0.3 (`versionCode` 4 → 5, `versionName` 1.0.3 → 1.0.4).
All v1.0.3 behaviour is preserved. This release completes the two
items that were explicitly deferred in v1.0.3: real extraction for
PDF/DOCX/XLSX/PPTX/ZIP, and Android Keystore secure storage. There is
still no plugin system, no CDN at runtime, and no remote script
loading. The detailed Persian status list is in `CHANGELOG_FA.md`
(next to the ZIP, in the delivery folder).

## New in v1.0.4

### 1. File extraction with full vendored libraries (offline, lazy-loaded)

Vendored locally under `app/src/main/assets/www/vendor/`, loaded
only on demand when a file of that type is chosen — never in the
initial page load, never from a CDN:

| Library | Pinned version | File | Raw | gzip | Licence |
|---|---|---|---|---|---|
| pdfjs-dist | 3.11.174 | `pdf-3.11.174.min.js` | 320,004 B | 88,787 B | Apache-2.0 |
| pdfjs-dist worker | 3.11.174 | `pdf.worker-3.11.174.min.js` | 1,087,212 B | 291,479 B | Apache-2.0 |
| JSZip | 3.10.2 | `jszip-3.10.2.min.js` | 97,781 B | 28,471 B | MIT OR GPL-3.0-or-later |
| mammoth | 1.13.0 | `mammoth-1.13.0.browser.min.js` | 405,060 B | 100,915 B | BSD-2-Clause |
| SheetJS (xlsx full) | 0.18.5 | `xlsx-0.18.5.full.min.js` | 881,727 B | 315,699 B | Apache-2.0 |
| **Total** | | | **2,791,784 B** | **825,351 B** | |

Licence files are vendored alongside the libraries
(`vendor/LICENSE-*.txt`). No fflate is vendored in v1.0.4 — the
lightweight route was replaced by this full-library route at the
user's explicit correction, and completeness matters more than size
here. The ZIP grows accordingly (see the size report in
`VERIFICATION.md`); the APK size impact cannot be measured here
(no Android SDK), and is stated as a caveat, not a number.

- PDF: text extraction page by page (`getDocument`/`getTextContent`,
  max 200 pages, char cap, progress, readable errors for encrypted
  and corrupt files). The worker source is set explicitly to the
  vendored worker file; if the Worker fails in a WebView, the code
  retries once with the explicit worker source. Whether the worker
  loads in the app's WebView must still be proven on device.
- DOCX: mammoth `extractRawText`. If mammoth returns nothing or
  throws, a JSZip + `word/document.xml` fallback runs and is flagged
  in the record (`fallbackUsed`).
- XLSX/XLS/ODS: SheetJS full `read` + per-sheet CSV values, row cap
  of 2,000 per sheet, truncated flag.
- PPTX: JSZip + slide XML (`a:t` runs), in slide order. There is no
  single full PPTX library in the vendored set; this is documented
  explicitly and is the only format whose primary route is
  JSZip + XML. ODT/ODP use JSZip + `content.xml` the same way.
- ZIP: JSZip listing with a central-directory pre-scan enforcing
  the existing archive guards (member count, uncompressed size,
  compression ratio, encrypted entries) before decompression;
  text and document entries inside are extracted (depth limited,
  executables are listed only and never extracted or executed).
- Wiring: `classifyFile` now reports `extract` for
  PDF/DOCX/ODT/XLSX/XLS/ODS/PPTX/ODP/ZIP. `sendMessage` appends the
  extracted text exactly like a text file, with a header showing
  pages/sheets/entries and truncation. File Manager records store
  `extractedText` (as `content`), the detail object, and the
  truncated flag, and show what was sent versus display-only.
  Existing caps/guards/progress/cancel handling is kept; extraction
  failures leave the file as `incomplete` with a readable error
  instead of silently dropping it.
- Still detected-only in this round: legacy binary DOC/PPT,
  TAR/GZ/7Z, audio, video, and Android packages. No transcription,
  no frame extraction, no APK analysis — stated explicitly in the
  UI, the changelog, and `VERIFICATION.md`.
- Service worker: `extract104.js` is pre-cached like `pah103.js`;
  vendor files are deliberately NOT pre-cached, so a vendor load
  failure can never break install. They are runtime-cached on
  first on-demand use.

### 2. Android Keystore secure storage

- New dependency, pinned: `androidx.security:security-crypto:1.1.0-alpha06`
  (compatible with compileSdk 34 / minSdk 24).
- New `SecureCredentialStore.kt`: Android Keystore + MasterKey
  (AES256_GCM) + EncryptedSharedPreferences. The Keystore key never
  leaves the Keystore. EncryptedSharedPreferences was chosen because
  the values are small per-provider keys and it is the documented
  Jetpack pattern for this shape of data, avoiding hand-rolled
  key/IV/ciphertext plumbing.
- New `androidSecureStorage` WebMessageListener channel in
  `MainActivity.kt`, with the same strict checks as the download
  channel (origin exactly `https://appassets.androidplatform.net`,
  main frame only, JSON request/response with a correlation id).
  Actions are limited to `putCredential`, `getCredential`,
  `deleteCredential`, `listProviderIds`, `status` — no bulk export
  of all keys, no plaintext logging. Replies are delivered via
  `evaluateJavascript` to a named JS reply function so promise
  routing is deterministic. The legacy fallback uses the existing
  token-gated `JavascriptInterface` pattern with its own session
  token, injected into the top frame only; there is no ungated
  interface, and no silent fallback.
- JS: credentials live only in memory (`credentialSession`) once
  Keystore storage is active; nothing plaintext and no credential
  box is written to IndexedDB/localStorage in that mode. The
  encrypted backup export (password PBKDF2/AES-GCM, v3) stays
  independent of the Keystore so cross-device restore still works.
- Migration: on first run with the Keystore active, the existing
  IndexedDB box is decrypted with the existing key, each credential
  is sent via the bridge, the round-trip is verified by
  `listProviderIds` (ids only, no values, no logging), and only
  then are the old box and key deleted and the migration flag set.
  On `KeyPermanentlyInvalidatedException` (e.g. lock-screen
  change) the key is regenerated, the user is told to re-enter
  keys when nothing recoverable remains, and there is no silent
  loss and no plaintext fallback.
- Honest limit, stated in the app, README, and changelog: the
  Keystore protects keys at rest. It does NOT fully protect
  against a same-origin malicious script at runtime, because
  JavaScript still needs the plaintext key to call providers
  directly.

## Tests

`npm test` — 33 tests, all passing (`node:test`, zero extra test
dependencies). 18 carried over from v1.0.3 (one classification test
updated for the new extract levels) + 15 new in
`tests/pah104.test.mjs`: vendor files present with their APIs,
DOCX via mammoth, DOCX XML fallback, corrupt DOCX, XLSX via
SheetJS with the row cap, PPTX slide order, PDF via pdf.js, corrupt
PDF + password-error mapping, ZIP inner extraction with executable
skipping, archive-bomb guard, oversized rejection, XML helpers, and
the secure-storage request/reply/migration contract. Fixtures are
generated in the test setup with the vendored libraries themselves.
`node --check` passes for every app JS file and every vendor
script. Kotlin compilation was NOT run here (no JDK/Android SDK);
static review only, documented in `VERIFICATION.md`.

## Deferred (unchanged)

- Plugin system: deliberately not implemented; the v1.0.3 prototype
  stays outside the shipped source with verdict "unproven".
  Libraries are internal vendored modules, not plugins.
- Audio/video/APK extraction: detected/metadata only.
- Device/WebView/API testing: not run here; the exact manual
  checklist is in `VERIFICATION.md`.

## Version

`versionName` 1.0.4, `versionCode` 5 — in `app/build.gradle.kts`,
`README.md`, `index.html`, `sw.js` cache name, `manifest.webmanifest`,
`package.json`, and the GitHub workflow artifact names.
