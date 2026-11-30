/* AI API Hub v1.0.4 — extraction + secure-storage contract tests.
 * Fixtures are generated here with the SAME vendored libraries the
 * app loads in the browser (JSZip, mammoth, SheetJS, pdf.js), so a
 * passing test proves the vendored files really parse real files.
 * No network, no DOM, no WebView. Browser wiring (IndexedDB,
 * WebMessage channel, Kotlin) is covered by static review + the
 * manual Android checklist in VERIFICATION.md, not by these tests.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const WWW = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'src', 'main', 'assets', 'www');
const VENDOR = path.join(WWW, 'vendor');

const PAH103 = require(path.join(WWW, 'pah103.js'));
global.PAH103 = PAH103;
const PAH104 = require(path.join(WWW, 'extract104.js'));
const JSZip = require(path.join(VENDOR, 'jszip-3.10.2.min.js'));
const mammoth = require(path.join(VENDOR, 'mammoth-1.13.0.browser.min.js'));
const XLSX = require(path.join(VENDOR, 'xlsx-0.18.5.full.min.js'));
const pdfjsLib = require(path.join(VENDOR, 'pdf-3.11.174.min.js'));

const DEPS = { JSZip, mammoth, XLSX, pdfjsLib };

function fakeFile(name, buf, type) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  return { name, type: type || '', size: b.length, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
}

async function buildDocxBuffer() {
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello DOCX</w:t></w:r></w:p><w:p><w:r><w:t>Second line</w:t></w:r></w:p></w:body></w:document>');
  return z.generateAsync({ type: 'nodebuffer' });
}

function buildPptxBuffer() {
  const z = new JSZip();
  const slide = (t1, t2) => '<?xml version="1.0"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>' + t1 + '</a:t></a:r></a:p>' + (t2 ? '<a:p><a:r><a:t>' + t2 + '</a:t></a:r></a:p>' : '') + '</p:txBody></p:sp></p:spTree></p:cSld></p:sld>';
  z.file('ppt/slides/slide1.xml', slide('Slide One Title', 'Body text here'));
  z.file('ppt/slides/slide2.xml', slide('Second slide', ''));
  return z.generateAsync({ type: 'nodebuffer' });
}

function buildMinimalPdf(text) {
  const content = Buffer.from('BT /F1 24 Tf 72 720 Td (' + String(text).replace(/[()\\]/g, '') + ') Tj ET');
  const stream = zlib.deflateSync(content);
  const objs = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>'),
    Buffer.concat([Buffer.from('<< /Length ' + stream.length + ' /Filter /FlateDecode >>\nstream\n'), stream, Buffer.from('\nendstream')]),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  ];
  let out = Buffer.from('%PDF-1.4\n');
  const offsets = [];
  objs.forEach((body, i) => {
    offsets.push(out.length);
    out = Buffer.concat([out, Buffer.from((i + 1) + ' 0 obj\n'), body, Buffer.from('\nendobj\n')]);
  });
  const xref = out.length;
  let trailer = Buffer.from('xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n');
  offsets.forEach((o) => { trailer = Buffer.concat([trailer, Buffer.from(String(o).padStart(10, '0') + ' 00000 n \n')]); });
  trailer = Buffer.concat([trailer, Buffer.from('trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n')]);
  return Buffer.concat([out, trailer]);
}

test('vendor files exist, are the pinned builds, and contain their APIs', () => {
  const specs = [
    ['jszip-3.10.2.min.js', 'JSZip'],
    ['mammoth-1.13.0.browser.min.js', 'extractRawText'],
    ['xlsx-0.18.5.full.min.js', 'sheet_to_csv'],
    ['pdf-3.11.174.min.js', 'getDocument'],
    ['pdf.worker-3.11.174.min.js', 'WorkerMessageHandler']
  ];
  for (const [file, marker] of specs) {
    const p = path.join(VENDOR, file);
    assert.ok(fs.existsSync(p), file + ' must be vendored');
    const stat = fs.statSync(p);
    assert.ok(stat.size > 10000, file + ' must not be empty');
    const head = fs.readFileSync(p, 'utf8').slice(0, 200000);
    // Worker file is large; marker check reads the whole file if needed.
    const body = !head.includes(marker) ? fs.readFileSync(p, 'utf8') : head;
    assert.ok(body.includes(marker), file + ' must contain ' + marker);
  }
  assert.ok(!fs.existsSync(path.join(VENDOR, 'fflate.min.js')), 'fflate must NOT be vendored in v1.0.4');
  assert.ok(!fs.existsSync(path.join(VENDOR, 'fflate-0.8.3.min.js')), 'fflate must NOT be vendored in v1.0.4');
});

test('classifyFile: PDF/DOCX/XLSX/PPTX/ZIP extract; DOC/TAR/7Z/audio/video/APK detected-only', () => {
  for (const name of ['a.pdf', 'a.docx', 'a.xlsx', 'a.pptx', 'a.zip', 'a.odt', 'a.ods', 'a.odp', 'a.xls']) {
    const c = PAH103.classifyFile({ name, type: '', size: 100 });
    assert.equal(c.supportLevel, 'extract', name);
    assert.equal(c.canExtract, true, name);
  }
  for (const name of ['a.doc', 'a.ppt', 'a.tar', 'a.gz', 'a.7z', 'a.mp3', 'a.mp4', 'a.apk', 'a.exe']) {
    const c = PAH103.classifyFile({ name, type: '', size: 100 });
    assert.equal(c.supportLevel, 'detected-only', name);
    assert.equal(c.canExtract, false, name);
  }
});

test('DOCX extraction via mammoth (full library)', async () => {
  const buf = await buildDocxBuffer();
  const out = await PAH104.extractFileContent(fakeFile('report.docx', buf, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), DEPS);
  assert.match(out.text, /Hello DOCX/);
  assert.match(out.text, /Second line/);
  assert.equal(out.supportLevel, 'extract');
  assert.equal(out.detail.library.includes('mammoth'), true);
  assert.equal(out.detail.fallbackUsed, false);
});

test('DOCX fallback: mammoth returns nothing -> JSZip/XML fallback still extracts', async () => {
  const buf = await buildDocxBuffer();
  const deps = { ...DEPS, mammoth: { extractRawText: async () => ({ value: '', messages: [] }) } };
  const out = await PAH104.extractFileContent(fakeFile('report.docx', buf), deps);
  assert.match(out.text, /Hello DOCX/);
  assert.equal(out.detail.fallbackUsed, true);
});

test('DOCX corrupt file throws a corrupt error, not a silent empty result', async () => {
  const bad = fakeFile('bad.docx', Buffer.from([1, 2, 3, 4, 5]));
  await assert.rejects(() => PAH104.extractFileContent(bad, DEPS), (e) => e.code === 'corrupt');
});

test('XLSX extraction via SheetJS full, with row cap', async () => {
  const ws = XLSX.utils.aoa_to_sheet([['Name', 'Age'], ['Sara', 30], ['Ali', 25]]);
  const wb = { SheetNames: ['People'], Sheets: { People: ws } };
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const out = await PAH104.extractFileContent(fakeFile('data.xlsx', buf), DEPS);
  assert.match(out.text, /Sara,30/);
  assert.match(out.text, /Ali,25/);
  assert.equal(out.detail.sheets[0].name, 'People');

  const rows = [['H1', 'H2']];
  for (let i = 0; i < 2100; i++) rows.push(['r' + i, String(i)]);
  const ws2 = XLSX.utils.aoa_to_sheet(rows);
  const wb2 = { SheetNames: ['Big'], Sheets: { Big: ws2 } };
  const buf2 = XLSX.write(wb2, { type: 'buffer', bookType: 'xlsx' });
  const out2 = await PAH104.extractFileContent(fakeFile('big.xlsx', buf2), DEPS);
  assert.equal(out2.detail.truncated, true, 'row cap must truncate');
  assert.ok(!out2.text.includes('r2099'), 'rows past the cap must not be sent');
});

test('PPTX slide text via JSZip + XML, in slide order', async () => {
  const buf = await buildPptxBuffer();
  const out = await PAH104.extractFileContent(fakeFile('deck.pptx', buf), DEPS);
  assert.ok(out.text.indexOf('Slide One Title') < out.text.indexOf('Second slide'), 'slides must stay in order');
  assert.match(out.text, /Body text here/);
  assert.equal(out.detail.kind, 'pptx');
});

test('PDF extraction via pdf.js (full library), page by page', async () => {
  const buf = buildMinimalPdf('Hello PDF World');
  const out = await PAH104.extractFileContent(fakeFile('doc.pdf', buf, 'application/pdf'), DEPS);
  assert.match(out.text, /Hello PDF World/);
  assert.equal(out.detail.pages, 1);
  assert.equal(out.detail.library.includes('pdfjs'), true);
});

test('PDF corrupt file throws corrupt; password error maps to encrypted', async () => {
  const bad = fakeFile('bad.pdf', Buffer.from('%PDF-1.4\nnot a real pdf body'));
  await assert.rejects(() => PAH104.extractFileContent(bad, DEPS), (e) => e.code === 'corrupt');
  const fakePdfjs = { getDocument: () => ({ promise: Promise.reject(Object.assign(new Error('No password given'), { name: 'PasswordException' })) }) };
  const fake = fakeFile('locked.pdf', buildMinimalPdf('secret'));
  await assert.rejects(() => PAH104.extractFileContent(fake, { ...DEPS, pdfjsLib: fakePdfjs }), (e) => e.code === 'encrypted');
});

test('ZIP: inner text + inner DOCX extracted, executable listed only, never extracted', async () => {
  const z = new JSZip();
  z.file('hello.txt', 'inner hello');
  z.file('sub/note.md', '# Note');
  z.file('evil.exe', 'MZ fake binary');
  const docxBuf = await buildDocxBuffer();
  z.file('inner.docx', docxBuf);
  const buf = await z.generateAsync({ type: 'nodebuffer' });
  const out = await PAH104.extractFileContent(fakeFile('bundle.zip', buf), DEPS);
  assert.match(out.text, /inner hello/);
  assert.match(out.text, /Hello DOCX/);
  assert.ok(!out.text.includes('MZ fake binary'), 'executable content must never be extracted');
  assert.ok(out.detail.skipped.some((s) => s.name === 'evil.exe'), 'executable must be listed as skipped');
  assert.equal(out.detail.kind, 'zip');
});

test('ZIP archive-bomb guard rejects before extraction (central-directory ratio)', async () => {
  const z = new JSZip();
  z.file('bomb.txt', 'a'.repeat(11 * 1024 * 1024));
  const buf = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  assert.ok(buf.length < 1024 * 1024, 'fixture must actually compress');
  const out = PAH104.scanZipCentralDirectory(new Uint8Array(buf));
  assert.equal(out.ok, true);
  assert.ok(out.uncompressedSize > 10 * 1024 * 1024);
  const guard = PAH103.checkArchiveBomb({ compressedSize: out.compressedSize, uncompressedSize: out.uncompressedSize, memberCount: out.memberCount, depth: 1 });
  assert.equal(guard.ok, false, 'bomb ratio must fail the guard');
  await assert.rejects(() => PAH104.extractFileContent(fakeFile('bomb.zip', buf), DEPS), (e) => /آرشیو|ratio|bomb/i.test(e.message) || e.code === 'archive-guard');
});

test('oversized file is rejected before any library parses it', async () => {
  const big = { name: 'big.pdf', type: 'application/pdf', size: 11 * 1024 * 1024, arrayBuffer: async () => new ArrayBuffer(8) };
  await assert.rejects(() => PAH104.extractFileContent(big, DEPS), (e) => e.code === 'too-large');
});

test('XML helpers: entities, DOCX fallback paragraphs, PPTX slides, ODT text', () => {
  assert.equal(PAH104.decodeXmlEntities('a &amp; b &lt;x&gt; &#65;'), 'a & b <x> A');
  const docx = PAH104.docxXmlToText('<w:document xmlns:w="urn:x"><w:body><w:p><w:r><w:t>One</w:t></w:r></w:p><w:p><w:r><w:t>Two &amp; Co</w:t></w:r></w:p></w:body></w:document>');
  assert.ok(docx.includes('One') && docx.includes('Two & Co'));
  const pptx = PAH104.pptxSlidesText({ 'ppt/slides/slide2.xml': '<a:p><a:r><a:t>Two</a:t></a:r></a:p>', 'ppt/slides/slide1.xml': '<a:p><a:r><a:t>One</a:t></a:r></a:p>' });
  assert.ok(pptx.text.indexOf('One') < pptx.text.indexOf('Two'));
  assert.equal(PAH104.odtXmlToText('<text:p xmlns:text="urn:x">Hello <text:span>ODT</text:span></text:p>'), 'Hello ODT');
});

test('secure storage contract: request building, reply parsing, provider-id validation', () => {
  assert.equal(PAH103.validateSecureProviderId('p_abc-123'), true);
  assert.equal(PAH103.validateSecureProviderId(''), false);
  assert.equal(PAH103.validateSecureProviderId('bad id!'), false);
  assert.equal(PAH103.validateSecureProviderId('x'.repeat(65)), false);
  const req = PAH103.buildSecureStorageRequest('putCredential', { providerId: 'p1', value: 'test-key-value' }, 'req-1');
  assert.equal(req.action, 'putCredential');
  assert.throws(() => PAH103.buildSecureStorageRequest('getAllCredentials', {}, 'req-1'), /Unknown secure storage action/);
  assert.throws(() => PAH103.buildSecureStorageRequest('putCredential', { providerId: 'p1', value: '' }, 'req-1'));
  const ok = PAH103.parseSecureStorageReply(JSON.stringify({ id: 'req-1', ok: true, value: 'test-key-value' }), 'req-1');
  assert.equal(ok.value, 'test-key-value');
  assert.throws(() => PAH103.parseSecureStorageReply(JSON.stringify({ id: 'other', ok: true }), 'req-1'), /does not match/);
  assert.throws(() => PAH103.parseSecureStorageReply(JSON.stringify({ id: 'req-1', ok: false, error: 'denied' }), 'req-1'), /denied/);
  assert.throws(() => PAH103.parseSecureStorageReply('not json', 'req-1'));
});

test('Keystore migration plan: legacy box deleted only after verification', () => {
  const plan = PAH103.planKeystoreMigration(['p1', 'p2'], ['p_old'], { verified: true, errors: [] });
  assert.deepEqual(plan.puts, ['p1', 'p2']);
  assert.deepEqual(plan.deletes, ['p_old']);
  assert.equal(plan.deleteLegacyBox, true);
  const unverified = PAH103.planKeystoreMigration(['p1'], [], { verified: false, errors: [] });
  assert.equal(unverified.deleteLegacyBox, false);
  const failed = PAH103.planKeystoreMigration(['p1'], [], { verified: true, errors: ['put failed'] });
  assert.equal(failed.deleteLegacyBox, false);
  const badIds = PAH103.planKeystoreMigration(['bad id!', 'p1'], [], { verified: true, errors: [] });
  assert.deepEqual(badIds.puts, ['p1']);
});
