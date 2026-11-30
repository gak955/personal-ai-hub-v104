/* PAH104 extraction — AI API Hub v1.0.4.
 * Full vendored libraries, loaded ONLY on demand, offline, no CDN:
 *   pdfjs-dist 3.11.174 (pdf.min.js + pdf.worker.min.js, Apache-2.0)
 *   JSZip 3.10.2 (MIT/GPL), mammoth 1.13.0 (BSD-2-Clause),
 *   SheetJS xlsx 0.18.5 full (Apache-2.0).
 * PPTX has no single full library in that set: slide text is read
 * with JSZip + XML parsing (documented supplement, not a replacement).
 * Custom XML code is only a fallback/supplement (DOCX fallback if
 * mammoth returns nothing, ODT/ODP content.xml) — never the primary
 * route for DOCX/XLSX/PDF. No fflate is vendored in v1.0.4.
 * This module never touches the DOM except the lazy <script> loaders
 * (browser only). All extraction functions accept injected library
 * objects, so the same code is exercised by Node tests.
 * Audio, video and APK remain detected/metadata only in v1.0.4:
 * no transcription, no frame extraction and no APK analysis here.
 */
(function (global) {
  'use strict';

  var VENDOR_FILES = {
    jszip: './vendor/jszip-3.10.2.min.js',
    mammoth: './vendor/mammoth-1.13.0.browser.min.js',
    xlsx: './vendor/xlsx-0.18.5.full.min.js',
    pdf: './vendor/pdf-3.11.174.min.js',
    pdfWorker: './vendor/pdf.worker-3.11.174.min.js'
  };

  var VENDOR_VERSIONS = {
    jszip: '3.10.2',
    mammoth: '1.13.0',
    xlsx: '0.18.5',
    pdfjs: '3.11.174'
  };

  var MAX_SHEET_ROWS = 2000;
  var MAX_PDF_PAGES = 200;
  var MAX_ZIP_DEPTH = 2;

  function getPAH103() {
    return (typeof global !== 'undefined' && global.PAH103) || (typeof PAH103 !== 'undefined' ? PAH103 : null);
  }

  function limits() {
    var p = getPAH103();
    if (p && p.LIMITS) return p.LIMITS;
    return { MAX_EXTRACT_BYTES: 10 * 1024 * 1024, MAX_EXTRACT_CHARS: 1000000, MAX_ARCHIVE_DEPTH: 3, MAX_ARCHIVE_MEMBERS: 1000, MAX_ARCHIVE_RATIO: 100, MAX_STORED_FILE_BYTES: 50 * 1024 * 1024, CHUNK_BYTES: 1024 * 1024 };
  }

  function makeError(message, code) {
    var e = new Error(message);
    e.code = code || 'extraction-failed';
    return e;
  }

  function extensionOf(name) {
    var p = getPAH103();
    if (p && p.extensionOf) return p.extensionOf(name);
    var n = String(name || '').split(/[\\/]/).pop() || '';
    var dot = n.lastIndexOf('.');
    return dot <= 0 ? '' : n.slice(dot + 1).toLowerCase();
  }

  function decodeXmlEntities(s) {
    var out = String(s == null ? '' : s);
    out = out.replace(/&#x([0-9a-fA-F]+);/g, function (m, hex) {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch (e) { return ''; }
    });
    out = out.replace(/&#(\d+);/g, function (m, dec) {
      try { return String.fromCodePoint(parseInt(dec, 10)); } catch (e) { return ''; }
    });
    return out.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  }

  function collapseBreaks(text) {
    return String(text || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
  }

  /* DOCX fallback only: word/document.xml -> plain text. Primary route
   * is mammoth.extractRawText; this runs only if mammoth returns
   * nothing or throws. */
  function docxXmlToText(xml) {
    var s = String(xml || '');
    s = s.replace(/<w:tab\s*\/>/gi, '\t');
    s = s.replace(/<w:br\s*\/>/gi, '\n');
    s = s.replace(/<\/w:p>/gi, '\n');
    s = s.replace(/<\/w:tc>/gi, '\t');
    s = s.replace(/<\/w:tr>/gi, '\n');
    var runs = [];
    var re = /<w:t[^>]*>([\s\S]*?)<\/w:t>/gi;
    var m;
    // Rebuild in document order: walk the string, emitting run text
    // and the paragraph breaks already marked above is not possible
    // from runs alone, so instead strip tags from a break-marked copy
    // and keep only text nodes in order.
    var marked = s.replace(/<w:t[^>]*>([\s\S]*?)<\/w:t>/gi, '\u0001$1\u0002');
    marked = marked.replace(/<[^>]+>/g, '');
    marked = marked.split('\u0001').join('').split('\u0002').join('');
    void runs; void re; void m;
    return collapseBreaks(decodeXmlEntities(marked));
  }

  /* PPTX: slide XML map {name: xmlString} -> ordered slide text.
   * Supplement to JSZip (no full PPTX library is vendored). */
  function pptxSlidesText(entries) {
    var names = Object.keys(entries || {}).filter(function (n) {
      return /^ppt\/slides\/slide\d+\.xml$/.test(n);
    }).sort(function (a, b) {
      var na = parseInt(a.match(/slide(\d+)\.xml/)[1], 10);
      var nb = parseInt(b.match(/slide(\d+)\.xml/)[1], 10);
      return na - nb;
    });
    if (!names.length) throw makeError('No slides found in the presentation.', 'corrupt');
    var slides = names.map(function (name, idx) {
      var xml = String(entries[name] || '');
      xml = xml.replace(/<\/a:p>/gi, '\n');
      var runs = [];
      var re = /<a:t[^>]*>([\s\S]*?)<\/a:t>/gi;
      var m;
      while ((m = re.exec(xml)) !== null) runs.push(m[1]);
      var text = collapseBreaks(decodeXmlEntities(runs.join('\n')));
      return { slide: idx + 1, name: name, text: text };
    });
    var body = slides.map(function (s) {
      return (slides.length > 1 ? '[Slide ' + s.slide + ']\n' : '') + s.text;
    }).join('\n\n');
    return { text: collapseBreaks(body), slides: slides };
  }

  /* ODT/ODP content.xml -> text. <text:p>/<text:h> are paragraphs;
   * ODP pages are <draw:page> blocks, kept as slides. */
  function odtXmlToText(xml) {
    var s = String(xml || '');
    s = s.replace(/<\/text:p>/gi, '\n').replace(/<\/text:h>/gi, '\n');
    s = s.replace(/<[^>]+>/g, '');
    return collapseBreaks(decodeXmlEntities(s));
  }

  function odpSlidesText(xml) {
    var s = String(xml || '');
    var pages = s.split(/<draw:page[\s>]/i).slice(1);
    if (!pages.length) return { text: odtXmlToText(xml), slides: [] };
    var slides = pages.map(function (page, idx) {
      var body = page.replace(/<\/text:p>/gi, '\n').replace(/<\/text:h>/gi, '\n').replace(/<[^>]+>/g, '');
      return { slide: idx + 1, text: collapseBreaks(decodeXmlEntities(body)) };
    });
    var body = slides.map(function (sl) {
      return '[Slide ' + sl.slide + ']\n' + sl.text;
    }).join('\n\n');
    return { text: collapseBreaks(body), slides: slides };
  }

  /* Best-effort ZIP central-directory pre-scan. Runs BEFORE any
   * decompression so archive-bomb / encrypted checks can reject
   * without inflating entries. Returns {ok:false} when the directory
   * cannot be parsed (ZIP64 etc.); callers then enforce per-entry
   * caps after the JSZip listing instead of trusting the scan. */
  function scanZipCentralDirectory(bytes) {
    var buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var start = Math.max(0, buf.length - 65557);
    var eocd = -1;
    for (var i = buf.length - 22; i >= start; i--) {
      if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { eocd = i; break; }
    }
    if (eocd < 0) return { ok: false, error: 'End-of-central-directory record not found', zip64: false, entries: [] };
    function u16(off) { return buf[off] | (buf[off + 1] << 8); }
    function u32(off) { return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0; }
    var total = u16(eocd + 10);
    var cdSize = u32(eocd + 12);
    var cdOffset = u32(eocd + 16);
    if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      return { ok: false, error: 'ZIP64 archive: central directory not pre-scanned', zip64: true, entries: [] };
    }
    var entries = [];
    var pos = cdOffset;
    var compressedSize = 0;
    var uncompressedSize = 0;
    for (var n = 0; n < total; n++) {
      if (pos + 46 > buf.length) return { ok: false, error: 'Central directory truncated', zip64: false, entries: entries };
      if (!(buf[pos] === 0x50 && buf[pos + 1] === 0x4b && buf[pos + 2] === 0x01 && buf[pos + 3] === 0x02)) {
        return { ok: false, error: 'Bad central directory signature', zip64: false, entries: entries };
      }
      var flags = u16(pos + 8);
      var method = u16(pos + 10);
      var comp = u32(pos + 20);
      var uncomp = u32(pos + 24);
      var nameLen = u16(pos + 28);
      var extraLen = u16(pos + 30);
      var commentLen = u16(pos + 32);
      var nameBytes = buf.subarray(pos + 46, pos + 46 + nameLen);
      var name = '';
      try { name = new TextDecoder('utf-8').decode(nameBytes); } catch (e) { name = ''; }
      entries.push({ name: name, method: method, compressedSize: comp, uncompressedSize: uncomp, encrypted: !!(flags & 0x1), isDirectory: name.slice(-1) === '/' });
      compressedSize += comp;
      uncompressedSize += uncomp;
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return { ok: true, zip64: false, memberCount: entries.length, compressedSize: compressedSize, uncompressedSize: uncompressedSize, entries: entries };
  }

  function truncateText(text, maxChars) {
    var s = String(text || '');
    if (s.length > maxChars) return { text: s.slice(0, maxChars), truncated: true };
    return { text: s, truncated: false };
  }

  function workbookToText(wb, XLSX, opts) {
    opts = opts || {};
    var maxChars = opts.maxChars || limits().MAX_EXTRACT_CHARS;
    if (!wb || !Array.isArray(wb.SheetNames) || !wb.SheetNames.length) throw makeError('No sheets found in the spreadsheet.', 'corrupt');
    var sheets = [];
    var parts = [];
    var truncated = false;
    for (var si = 0; si < wb.SheetNames.length; si++) {
      var name = wb.SheetNames[si];
      var sheet = wb.Sheets[name];
      if (!sheet) continue;
      var csv = XLSX.utils.sheet_to_csv(sheet, { FS: ',', RS: '\n' });
      var lines = String(csv || '').split('\n');
      var capped = false;
      if (lines.length > MAX_SHEET_ROWS) { lines = lines.slice(0, MAX_SHEET_ROWS); capped = true; truncated = true; }
      var body = lines.join('\n').replace(/\n+$/, '');
      sheets.push({ name: name, rows: lines.length, capped: capped });
      parts.push('[Sheet: ' + name + ']\n' + body);
      var joined = parts.join('\n\n');
      if (joined.length > maxChars) { truncated = true; break; }
    }
    if (!parts.length) throw makeError('No readable sheets found in the spreadsheet.', 'corrupt');
    var t = truncateText(parts.join('\n\n'), maxChars);
    return { text: t.text, sheets: sheets, truncated: truncated || t.truncated };
  }

  /* ---- Lazy vendor loading (browser only; never at page load) ---- */
  var _scriptCache = {};
  function loadScriptOnce(url) {
    if (typeof document === 'undefined') return Promise.reject(makeError('DOM is unavailable; vendor libraries must be injected in this environment.', 'library-not-loaded'));
    if (_scriptCache[url]) return _scriptCache[url];
    _scriptCache[url] = new Promise(function (resolve, reject) {
      try {
        var existing = document.querySelectorAll ? document.querySelectorAll('script[src]') : [];
        for (var i = 0; i < existing.length; i++) {
          if (String(existing[i].src || '').indexOf(url.replace(/^\.\//, '')) !== -1) { resolve(true); return; }
        }
        var script = document.createElement('script');
        script.src = new URL(url, document.baseURI).href;
        script.async = true;
        script.onload = function () { resolve(true); };
        script.onerror = function () { reject(makeError('Vendor library failed to load: ' + url, 'library-load-failed')); };
        (document.head || document.documentElement).appendChild(script);
      } catch (e) { reject(makeError('Vendor library failed to load: ' + url, 'library-load-failed')); }
    });
    return _scriptCache[url];
  }

  function globalOf(name) {
    if (typeof global !== 'undefined' && global[name]) return global[name];
    if (typeof window !== 'undefined' && window[name]) return window[name];
    if (typeof self !== 'undefined' && self[name]) return self[name];
    return null;
  }

  async function ensureJSZip(deps) {
    if (deps && deps.JSZip) return deps.JSZip;
    var g = globalOf('JSZip');
    if (g && typeof g.loadAsync === 'function') return g;
    await loadScriptOnce(VENDOR_FILES.jszip);
    g = globalOf('JSZip');
    if (!g || typeof g.loadAsync !== 'function') throw makeError('JSZip did not load.', 'library-load-failed');
    return g;
  }

  async function ensureMammoth(deps) {
    if (deps && deps.mammoth) return deps.mammoth;
    var g = globalOf('mammoth');
    if (g && typeof g.extractRawText === 'function') return g;
    await loadScriptOnce(VENDOR_FILES.mammoth);
    g = globalOf('mammoth');
    if (!g || typeof g.extractRawText !== 'function') throw makeError('Mammoth did not load.', 'library-load-failed');
    return g;
  }

  async function ensureXLSX(deps) {
    if (deps && deps.XLSX) return deps.XLSX;
    var g = globalOf('XLSX');
    if (g && typeof g.read === 'function') return g;
    await loadScriptOnce(VENDOR_FILES.xlsx);
    g = globalOf('XLSX');
    if (!g || typeof g.read !== 'function') throw makeError('SheetJS did not load.', 'library-load-failed');
    return g;
  }

  /* The pdf.js worker must point at the VENDORED worker file. The
   * default lookup (./pdf.worker.js next to pdf.min.js) does not
   * exist in vendor/ — only pdf.worker-3.11.174.min.js does — so
   * an unset workerSrc makes even a valid PDF fail with a worker
   * setup error. Resolve explicitly for browser (URL) and Node
   * (filesystem path next to this file) before any getDocument. */
  function resolvePdfWorkerSrc(pdfjsLib) {
    try {
      if (pdfjsLib.GlobalWorkerOptions && pdfjsLib.GlobalWorkerOptions.workerSrc) return pdfjsLib.GlobalWorkerOptions.workerSrc;
      if (typeof document !== 'undefined') return new URL(VENDOR_FILES.pdfWorker, document.baseURI).href;
      if (typeof __filename === 'string' && __filename) {
        var dir = __filename.replace(/[/\\][^/\\]*$/, '');
        return dir + '/vendor/pdf.worker-3.11.174.min.js';
      }
    } catch (e) { /* fall through: caller keeps the default */ }
    return null;
  }

  async function ensurePdfJs(deps, opts) {
    var g = null;
    if (deps && deps.pdfjsLib) g = deps.pdfjsLib;
    else {
      g = globalOf('pdfjsLib');
      if (!g || typeof g.getDocument !== 'function') {
        await loadScriptOnce(VENDOR_FILES.pdf);
        g = globalOf('pdfjsLib');
      }
    }
    if (!g || typeof g.getDocument !== 'function') throw makeError('pdf.js did not load.', 'library-load-failed');
    try {
      if (g.GlobalWorkerOptions && !g.GlobalWorkerOptions.workerSrc) {
        var src = resolvePdfWorkerSrc(g);
        if (src) g.GlobalWorkerOptions.workerSrc = src;
      }
    } catch (e) { /* worker source is best-effort; getDocument will report */ }
    void opts;
    return g;
  }

  function mapPdfError(e) {
    var name = String((e && e.name) || '');
    var msg = String((e && e.message) || e || '');
    if (name === 'PasswordException' || /password|encrypted/i.test(msg)) return makeError('فایل PDF رمزگذاری‌شده است و بدون رمز عبور باز نمی‌شود.', 'encrypted');
    if (name === 'InvalidPDFException' || name === 'MissingPDFException' || /invalid pdf|pdf structure/i.test(msg)) return makeError('فایل PDF خراب است یا ساختار معتبر PDF ندارد.', 'corrupt');
    return makeError('خواندن PDF ناموفق بود: ' + msg.slice(0, 200), 'extraction-failed');
  }

  async function extractPdfText(arrayBuffer, deps, opts) {
    opts = opts || {};
    var pdfjsLib = await ensurePdfJs(deps, opts);
    var data = new Uint8Array(arrayBuffer);
    var maxChars = opts.maxChars || limits().MAX_EXTRACT_CHARS;
    var attempts = 0;
    var lastError = null;
    while (attempts < 2) {
      attempts++;
      try {
        var task = pdfjsLib.getDocument({ data: data.slice(), isEvalSupported: false, disableAutoFetch: true });
        if (opts.onProgress && task.onProgress) {
          task.onProgress = function (p) {
            try { opts.onProgress(Math.min(0.5, (Number(p.loaded || 0) / Math.max(1, Number(p.total || 0))) * 0.5)); } catch (e) {}
          };
        }
        var doc = await task.promise;
        var pages = Math.min(doc.numPages, MAX_PDF_PAGES);
        var truncated = doc.numPages > MAX_PDF_PAGES;
        var parts = [];
        for (var i = 1; i <= pages; i++) {
          if (opts.cancelToken && opts.cancelToken.cancelled) throw makeError('cancelled', 'cancelled');
          var page = await doc.getPage(i);
          var tc = await page.getTextContent();
          var line = '';
          (tc.items || []).forEach(function (it) {
            line += String(it.str || '');
            line += it.hasEOL ? '\n' : ' ';
          });
          parts.push((doc.numPages > 1 ? '[Page ' + i + ']\n' : '') + line.trim());
          if (opts.onProgress) opts.onProgress(0.5 + (i / Math.max(1, pages)) * 0.5);
        }
        var joined = parts.join('\n\n');
        var t = truncateText(joined, maxChars);
        return { text: t.text, detail: { kind: 'pdf', pages: doc.numPages, pagesExtracted: pages, truncated: truncated || t.truncated, library: 'pdfjs-dist ' + VENDOR_VERSIONS.pdfjs }, truncated: truncated || t.truncated };
      } catch (e) {
        lastError = e;
        // Worker failure in a WebView: retry once on the main thread
        // (fake worker) by clearing the worker source.
        var emsg = String((e && e.message) || '');
        if (attempts === 1 && pdfjsLib.GlobalWorkerOptions && /worker/i.test(emsg)) {
          try {
            var src = resolvePdfWorkerSrc(pdfjsLib);
            if (src) pdfjsLib.GlobalWorkerOptions.workerSrc = src;
          } catch (ignored) {}
          continue;
        }
        throw mapPdfError(e);
      }
    }
    throw mapPdfError(lastError);
  }

  async function extractDocxText(arrayBuffer, deps, opts) {
    opts = opts || {};
    var mammoth = await ensureMammoth(deps);
    var lastError = null;
    try {
      var result = await mammoth.extractRawText({ arrayBuffer: arrayBuffer.slice ? arrayBuffer.slice(0) : arrayBuffer });
      var value = String((result && result.value) || '');
      if (value.trim()) {
        var t = truncateText(value, opts.maxChars || limits().MAX_EXTRACT_CHARS);
        return { text: t.text, detail: { kind: 'docx', truncated: t.truncated, library: 'mammoth ' + VENDOR_VERSIONS.mammoth, fallbackUsed: false }, truncated: t.truncated };
      }
      lastError = makeError('Mammoth returned no text.', 'extraction-failed');
    } catch (e) { lastError = e; }
    // Fallback/supplement only: JSZip + word/document.xml text runs.
    try {
      var JSZip = await ensureJSZip(deps);
      var zip = await JSZip.loadAsync(arrayBuffer);
      var entry = zip.file('word/document.xml');
      if (!entry) throw makeError('word/document.xml not found in the DOCX file.', 'corrupt');
      var xml = await entry.async('string');
      var text = docxXmlToText(xml);
      if (!text) throw makeError('No text found in word/document.xml.', 'corrupt');
      var t2 = truncateText(text, opts.maxChars || limits().MAX_EXTRACT_CHARS);
      return { text: t2.text, detail: { kind: 'docx', truncated: t2.truncated, library: 'mammoth ' + VENDOR_VERSIONS.mammoth, fallbackUsed: true, fallbackError: String((lastError && lastError.message) || '') }, truncated: t2.truncated };
    } catch (e2) {
      if (e2 && e2.code === 'library-load-failed') throw e2;
      throw makeError('فایل DOCX خراب است یا ساختار ZIP معتبر ندارد.', 'corrupt');
    }
  }

  async function extractOdtText(arrayBuffer, deps, opts) {
    opts = opts || {};
    var JSZip = await ensureJSZip(deps);
    var zip;
    try { zip = await JSZip.loadAsync(arrayBuffer); }
    catch (e) { throw makeError('فایل ODT خراب است یا ساختار ZIP معتبر ندارد.', 'corrupt'); }
    var entry = zip.file('content.xml');
    if (!entry) throw makeError('content.xml not found in the ODT file.', 'corrupt');
    var text = odtXmlToText(await entry.async('string'));
    if (!text) throw makeError('No text found in content.xml.', 'corrupt');
    var t = truncateText(text, opts.maxChars || limits().MAX_EXTRACT_CHARS);
    return { text: t.text, detail: { kind: 'odt', truncated: t.truncated, library: 'JSZip ' + VENDOR_VERSIONS.jszip + ' + XML (supplement)', fallbackUsed: false }, truncated: t.truncated };
  }

  async function extractXlsxText(arrayBuffer, deps, opts) {
    opts = opts || {};
    var XLSX = await ensureXLSX(deps);
    var wb;
    try { wb = XLSX.read(arrayBuffer, { type: 'array' }); }
    catch (e) { throw makeError('فایل صفحه‌گسترده خراب است یا خوانده نمی‌شود.', 'corrupt'); }
    var out = workbookToText(wb, XLSX, opts);
    return { text: out.text, detail: { kind: 'spreadsheet', sheets: out.sheets, truncated: out.truncated, library: 'SheetJS xlsx ' + VENDOR_VERSIONS.xlsx }, truncated: out.truncated };
  }

  async function extractPptxText(arrayBuffer, deps, opts) {
    opts = opts || {};
    var JSZip = await ensureJSZip(deps);
    var zip;
    try { zip = await JSZip.loadAsync(arrayBuffer); }
    catch (e) { throw makeError('فایل PPTX خراب است یا ساختار ZIP معتبر ندارد.', 'corrupt'); }
    var entries = {};
    var names = Object.keys(zip.files || {}).filter(function (n) { return /^ppt\/slides\/slide\d+\.xml$/.test(n); }).sort();
    for (var i = 0; i < names.length; i++) entries[names[i]] = await zip.file(names[i]).async('string');
    var out = pptxSlidesText(entries);
    var t = truncateText(out.text, opts.maxChars || limits().MAX_EXTRACT_CHARS);
    return { text: t.text, detail: { kind: 'pptx', slides: out.slides.map(function (s) { return { slide: s.slide }; }), truncated: t.truncated, library: 'JSZip ' + VENDOR_VERSIONS.jszip + ' + XML (supplement; no full PPTX library vendored)' }, truncated: t.truncated };
  }

  async function extractOdpText(arrayBuffer, deps, opts) {
    opts = opts || {};
    var JSZip = await ensureJSZip(deps);
    var zip;
    try { zip = await JSZip.loadAsync(arrayBuffer); }
    catch (e) { throw makeError('فایل ODP خراب است یا ساختار ZIP معتبر ندارد.', 'corrupt'); }
    var entry = zip.file('content.xml');
    if (!entry) throw makeError('content.xml not found in the ODP file.', 'corrupt');
    var out = odpSlidesText(await entry.async('string'));
    var t = truncateText(out.text, opts.maxChars || limits().MAX_EXTRACT_CHARS);
    return { text: t.text, detail: { kind: 'odp', slides: out.slides.map(function (s) { return { slide: s.slide }; }), truncated: t.truncated, library: 'JSZip ' + VENDOR_VERSIONS.jszip + ' + XML (supplement)' }, truncated: t.truncated };
  }

  var TEXT_LIKE_EXTS = ['txt', 'md', 'csv', 'json', 'xml', 'html', 'css', 'js', 'mjs', 'ts', 'py', 'java', 'c', 'h', 'cpp', 'cc', 'sql', 'yaml', 'yml', 'toml', 'log', 'sh', 'bat', 'ini'];
  var OFFICE_IN_ZIP_EXTS = ['docx', 'xlsx', 'xls', 'ods', 'pptx', 'odp', 'odt', 'pdf', 'txt', 'md', 'csv', 'json', 'xml', 'log'];

  function isSafeMemberPath(p) {
    var chk = getPAH103();
    if (chk && chk.isSafeArchiveMemberPath) return chk.isSafeArchiveMemberPath(p);
    if (!p || p.charAt(0) === '/' || p.charAt(0) === '\\') return false;
    var parts = String(p).split(/[\\/]+/);
    for (var i = 0; i < parts.length; i++) if (parts[i] === '..' || parts[i] === '') return false;
    return true;
  }

  function isDangerous(name) {
    var chk = getPAH103();
    if (chk && chk.isDangerousExecutable) return chk.isDangerousExecutable(name);
    return /\.(apk|aab|dex|exe|dll|so|elf|com|scr|msi|jar)$/i.test(String(name || ''));
  }

  async function extractZipText(arrayBuffer, deps, opts) {
    opts = opts || {};
    var depth = Number(opts.depth || 1);
    var bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    var lim = limits();
    if (bytes.length > lim.MAX_EXTRACT_BYTES) throw makeError('فایل ZIP برای استخراج بزرگ‌تر از سقف ' + (lim.MAX_EXTRACT_BYTES / 1048576) + ' مگابایت است.', 'too-large');
    var JSZip = await ensureJSZip(deps);
    var scan = scanZipCentralDirectory(bytes);
    if (scan.ok) {
      var chk = getPAH103();
      if (chk && chk.checkArchiveBomb) {
        var bomb = chk.checkArchiveBomb({ compressedSize: scan.compressedSize, uncompressedSize: scan.uncompressedSize, memberCount: scan.memberCount, depth: depth });
        if (!bomb.ok) throw makeError('آرشیو رد شد: ' + bomb.reasons.join('; '), 'archive-guard');
      }
      if (scan.entries.some(function (e) { return e.encrypted; })) throw makeError('آرشیو رمزگذاری‌شده است و بدون رمز عبور باز نمی‌شود.', 'encrypted');
      if (scan.uncompressedSize > lim.MAX_STORED_FILE_BYTES) throw makeError('حجم بازشده آرشیو از سقف ۵۰ مگابایت بیشتر است.', 'archive-guard');
    }
    var zip;
    try { zip = await JSZip.loadAsync(bytes); }
    catch (e) { throw makeError('فایل ZIP خراب است یا ساختار معتبر ندارد.', 'corrupt'); }
    var names = Object.keys(zip.files || {}).sort();
    if (names.length > lim.MAX_ARCHIVE_MEMBERS) throw makeError('تعداد ورودی‌های آرشیو از سقف ' + lim.MAX_ARCHIVE_MEMBERS + ' بیشتر است.', 'archive-guard');
    var sections = [];
    var extractedEntries = [];
    var skipped = [];
    var totalChars = 0;
    var truncated = false;
    for (var i = 0; i < names.length; i++) {
      if (opts.cancelToken && opts.cancelToken.cancelled) throw makeError('cancelled', 'cancelled');
      var name = names[i];
      var fileObj = zip.files[name];
      if (fileObj.dir) continue;
      if (!isSafeMemberPath(name)) { skipped.push({ name: name, reason: 'unsafe-path' }); continue; }
      if (isDangerous(name)) { skipped.push({ name: name, reason: 'executable-not-extracted' }); continue; }
      var ext = extensionOf(name);
      var isText = TEXT_LIKE_EXTS.indexOf(ext) !== -1;
      var isOffice = OFFICE_IN_ZIP_EXTS.indexOf(ext) !== -1 && depth < MAX_ZIP_DEPTH;
      if (!isText && !isOffice) { skipped.push({ name: name, reason: 'not-extracted' }); continue; }
      if (totalChars >= lim.MAX_EXTRACT_CHARS) { truncated = true; skipped.push({ name: name, reason: 'char-cap' }); continue; }
      try {
        var innerText = '';
        if (isText) {
          innerText = await fileObj.async('string');
        } else {
          var innerBuf = await fileObj.async('arraybuffer');
          var inner = await extractFileContent({ name: name, type: '', size: innerBuf.byteLength, arrayBuffer: function () { return Promise.resolve(innerBuf); } }, deps, { depth: depth + 1, maxChars: lim.MAX_EXTRACT_CHARS - totalChars, cancelToken: opts.cancelToken });
          innerText = inner.text;
        }
        if (innerText) {
          sections.push('[Inside ZIP: ' + name + ']\n' + innerText);
          totalChars += innerText.length;
          extractedEntries.push(name);
        }
      } catch (e) {
        skipped.push({ name: name, reason: String((e && e.message) || e).slice(0, 120) });
      }
      if (opts.onProgress) opts.onProgress((i + 1) / Math.max(1, names.length));
    }
    var text = sections.join('\n\n');
    var t = truncateText(text, lim.MAX_EXTRACT_CHARS);
    return {
      text: t.text,
      detail: { kind: 'zip', entries: names.filter(function (n) { return !zip.files[n].dir; }), extractedEntries: extractedEntries, skipped: skipped, truncated: truncated || t.truncated, library: 'JSZip ' + VENDOR_VERSIONS.jszip, centralScanOk: !!scan.ok },
      truncated: truncated || t.truncated
    };
  }

  async function toArrayBuffer(input) {
    if (!input) throw makeError('No file provided.', 'extraction-failed');
    if (typeof input.arrayBuffer === 'function') return await input.arrayBuffer();
    if (input instanceof ArrayBuffer) return input;
    if (input instanceof Uint8Array) return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
    if (input.data) return await toArrayBuffer(input.data);
    throw makeError('File bytes are unavailable.', 'extraction-failed');
  }

  /* Main entry point. `deps` may carry already-loaded library
   * objects (Node tests); in the browser they are lazy-loaded. */
  async function extractFileContent(input, deps, opts) {
    deps = deps || {};
    opts = opts || {};
    var name = String((input && input.name) || '');
    var type = String((input && input.type) || '');
    var size = Number((input && input.size) || 0);
    var ext = extensionOf(name);
    var lim = limits();
    if (!name) throw makeError('File name is missing.', 'extraction-failed');
    if (size > lim.MAX_EXTRACT_BYTES) throw makeError('فایل برای استخراج بزرگ‌تر از سقف ' + (lim.MAX_EXTRACT_BYTES / 1048576) + ' مگابایت است.', 'too-large');
    if (opts.cancelToken && opts.cancelToken.cancelled) throw makeError('cancelled', 'cancelled');
    var buf = await toArrayBuffer(input);
    if (buf.byteLength > lim.MAX_EXTRACT_BYTES) throw makeError('فایل برای استخراج بزرگ‌تر از سقف ' + (lim.MAX_EXTRACT_BYTES / 1048576) + ' مگابایت است.', 'too-large');
    var out;
    if (ext === 'pdf') {
      out = await extractPdfText(buf, deps, opts);
    } else if (ext === 'docx') {
      out = await extractDocxText(buf, deps, opts);
    } else if (ext === 'odt') {
      out = await extractOdtText(buf, deps, opts);
    } else if (ext === 'xlsx' || ext === 'xls' || ext === 'ods') {
      out = await extractXlsxText(buf, deps, opts);
    } else if (ext === 'pptx') {
      out = await extractPptxText(buf, deps, opts);
    } else if (ext === 'odp') {
      out = await extractOdpText(buf, deps, opts);
    } else if (ext === 'zip') {
      out = await extractZipText(buf, deps, opts);
    } else if (ext === 'doc' || ext === 'ppt') {
      throw makeError('قالب باینری قدیمی ' + ext.toUpperCase() + ' استخراج نمی‌شود؛ فقط شناسایی شد.', 'unsupported');
    } else if (ext === 'tar' || ext === 'gz' || ext === '7z') {
      throw makeError('آرشیو ' + ext.toUpperCase() + ' استخراج نمی‌شود؛ فقط شناسایی شد.', 'unsupported');
    } else if (TEXT_LIKE_EXTS.indexOf(ext) !== -1 || type.indexOf('text/') === 0 || ext === 'csv') {
      var decoded = new TextDecoder('utf-8').decode(new Uint8Array(buf));
      var t = truncateText(decoded, lim.MAX_EXTRACT_CHARS);
      out = { text: t.text, detail: { kind: 'text', truncated: t.truncated, library: 'built-in TextDecoder' }, truncated: t.truncated };
    } else {
      throw makeError('این قالب استخراج نمی‌شود؛ فقط شناسایی شد.', 'unsupported');
    }
    void type;
    return { text: out.text, detail: out.detail, truncated: !!out.truncated, supportLevel: 'extract' };
  }

  var api = {
    VENDOR_FILES: VENDOR_FILES,
    VENDOR_VERSIONS: VENDOR_VERSIONS,
    MAX_SHEET_ROWS: MAX_SHEET_ROWS,
    MAX_PDF_PAGES: MAX_PDF_PAGES,
    decodeXmlEntities: decodeXmlEntities,
    docxXmlToText: docxXmlToText,
    pptxSlidesText: pptxSlidesText,
    odtXmlToText: odtXmlToText,
    odpSlidesText: odpSlidesText,
    scanZipCentralDirectory: scanZipCentralDirectory,
    workbookToText: workbookToText,
    truncateText: truncateText,
    extractPdfText: extractPdfText,
    extractDocxText: extractDocxText,
    extractOdtText: extractOdtText,
    extractXlsxText: extractXlsxText,
    extractPptxText: extractPptxText,
    extractOdpText: extractOdpText,
    extractZipText: extractZipText,
    extractFileContent: extractFileContent,
    loadScriptOnce: loadScriptOnce,
    ensureJSZip: ensureJSZip,
    ensureMammoth: ensureMammoth,
    ensureXLSX: ensureXLSX,
    ensurePdfJs: ensurePdfJs
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PAH104 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
