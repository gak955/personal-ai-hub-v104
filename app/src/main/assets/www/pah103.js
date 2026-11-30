/* PAH103 core — shared pure logic for AI API Hub v1.0.4.
 * Zero dependencies. Works in the browser (window.PAH103) and in Node
 * (module.exports) so the same code is exercised by tests.
 * This module never touches the DOM, IndexedDB, or the network.
 * Honest support levels (see extract104.js for the extraction itself,
 * which uses the full vendored libraries): text/code/CSV and
 * PDF/DOCX/ODT/XLSX/XLS/ODS/PPTX/ODP/ZIP are extracted; legacy binary
 * DOC/PPT, TAR/GZ/7Z, audio, video and packages are DETECTED ONLY.
 */
(function (global) {
  'use strict';

  var LIMITS = {
    MAX_STORED_FILE_BYTES: 50 * 1024 * 1024, // 50 MB, same as the native download guard
    MAX_EXTRACT_BYTES: 10 * 1024 * 1024, // 10 MB read for text extraction
    MAX_EXTRACT_CHARS: 1000000, // extracted text is truncated past this, with a note
    MAX_BACKUP_FILE_BYTES: 10 * 1024 * 1024, // per-file content carried inside a backup
    MAX_CONCURRENT_FILES: 5,
    MAX_ARCHIVE_DEPTH: 3,
    MAX_ARCHIVE_MEMBERS: 1000,
    MAX_ARCHIVE_RATIO: 100, // uncompressed / compressed
    STREAM_TIMEOUT_MS: 120000,
    CHUNK_BYTES: 1024 * 1024
  };

  var FILE_STATUS = {
    HEALTHY: 'healthy',
    INCOMPLETE: 'incomplete',
    MISSING: 'missing',
    CORRUPT: 'corrupt',
    ENCRYPTED: 'encrypted',
    NEEDS_RESELECTION: 'needs-reselection'
  };

  var BACKUP_FORMAT = 'PersonalAIHubBackup';
  var BACKUP_VERSION = 3;

  function getSubtle() {
    var c = (typeof global !== 'undefined' && global.crypto) || (typeof crypto !== 'undefined' ? crypto : null);
    if (c && c.subtle) return c.subtle;
    throw new Error('WebCrypto (crypto.subtle) is unavailable in this environment.');
  }

  function toBytes(input) {
    if (typeof input === 'string') return new TextEncoder().encode(input);
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    return new TextEncoder().encode(String(input == null ? '' : input));
  }

  function bytesToHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      var h = bytes[i].toString(16);
      out += h.length === 1 ? '0' + h : h;
    }
    return out;
  }

  async function sha256Hex(input) {
    var digest = await getSubtle().digest('SHA-256', toBytes(input));
    return bytesToHex(new Uint8Array(digest));
  }

  function extensionOf(name) {
    var n = String(name || '');
    var base = n.split(/[\\/]/).pop() || '';
    var dot = base.lastIndexOf('.');
    if (dot <= 0) return '';
    return base.slice(dot + 1).toLowerCase();
  }

  var TEXT_EXTS = ['txt', 'md', 'json', 'xml', 'html', 'css', 'js', 'mjs', 'ts', 'py', 'java', 'c', 'h', 'cpp', 'cc', 'sql', 'yaml', 'yml', 'toml', 'log', 'sh', 'bat', 'ini', 'csv'];
  var IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'];
  var VIDEO_EXTS = ['mp4', 'webm', 'mov', 'mkv', 'avi'];
  var AUDIO_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];
  var DOC_EXTS = ['pdf', 'docx', 'doc', 'odt'];
  var SHEET_EXTS = ['xlsx', 'xls', 'ods'];
  var SLIDE_EXTS = ['pptx', 'ppt', 'odp'];
  var ARCHIVE_EXTS = ['zip', 'tar', 'gz', '7z'];
  var PACKAGE_EXTS = ['apk', 'aab', 'dex', 'jar', 'ipa', 'exe', 'dll', 'elf', 'so', 'deb', 'rpm', 'xapk', 'apks', 'msi', 'com', 'scr'];
  var DANGEROUS_EXTS = ['apk', 'aab', 'dex', 'exe', 'dll', 'so', 'elf', 'com', 'scr', 'msi', 'bat', 'sh', 'ps1', 'jar'];

  function categoryOf(ext, type) {
    var e = String(ext || '').toLowerCase();
    var t = String(type || '').toLowerCase();
    if (TEXT_EXTS.indexOf(e) !== -1) return e === 'csv' ? 'spreadsheet-text' : 'text-code';
    if (IMAGE_EXTS.indexOf(e) !== -1 || t.indexOf('image/') === 0) return 'image';
    if (VIDEO_EXTS.indexOf(e) !== -1 || t.indexOf('video/') === 0) return 'video';
    if (AUDIO_EXTS.indexOf(e) !== -1 || t.indexOf('audio/') === 0) return 'audio';
    if (DOC_EXTS.indexOf(e) !== -1) return 'document';
    if (SHEET_EXTS.indexOf(e) !== -1) return 'spreadsheet';
    if (SLIDE_EXTS.indexOf(e) !== -1) return 'presentation';
    if (ARCHIVE_EXTS.indexOf(e) !== -1) return 'archive';
    if (PACKAGE_EXTS.indexOf(e) !== -1) return 'package';
    return 'other';
  }

  /* Support levels — never claim extraction that is not implemented.
   * 'extract': text is read (plain text, or via the vendored
   *   libraries for PDF/DOCX/XLSX/PPTX/ZIP) and may be sent to the
   *   API (within limits).
   * 'image':   image is kept for the existing vision path; no text extraction.
   * 'detected-only': name/type/size are known; content is NOT extracted
   *   and NOT sent to the API in this version. */
  function classifyFile(meta) {
    var name = String((meta && meta.name) || '');
    var type = String((meta && meta.type) || '');
    var size = Number((meta && meta.size) || 0);
    var ext = extensionOf(name);
    var category = categoryOf(ext, type);
    var dangerous = DANGEROUS_EXTS.indexOf(ext) !== -1;
    var base = { name: name, type: type, size: size, extension: ext, category: category, dangerous: dangerous };
    if (category === 'text-code' || category === 'spreadsheet-text') {
      base.supportLevel = 'extract';
      base.canExtract = true;
      base.canSendToApi = true;
      base.note = category === 'spreadsheet-text'
        ? 'CSV text is read as plain text (spreadsheet parsing beyond CSV is not implemented in this version).'
        : 'Text/code content is read and may be sent to the API, within the size limits.';
      return base;
    }
    if (category === 'image') {
      base.supportLevel = 'image';
      base.canExtract = false;
      base.canSendToApi = true;
      base.note = 'Image is kept for the vision path when the provider supports it; no text is extracted from the image.';
      return base;
    }
    var EXTRACTABLE_EXTS = ['pdf', 'docx', 'odt', 'xlsx', 'xls', 'ods', 'pptx', 'odp', 'zip'];
    if (EXTRACTABLE_EXTS.indexOf(ext) !== -1) {
      base.supportLevel = 'extract';
      base.canExtract = true;
      base.canSendToApi = true;
      var extractNotes = {
        pdf: 'PDF text is extracted page by page with the vendored pdf.js library (lazy-loaded, offline) and may be sent to the API, within the size limits.',
        docx: 'DOCX text is extracted with the vendored mammoth library (lazy-loaded, offline) and may be sent to the API, within the size limits.',
        odt: 'ODT text is extracted from content.xml with the vendored JSZip library (lazy-loaded, offline) and may be sent to the API, within the size limits.',
        xlsx: 'Spreadsheet values are extracted with the vendored SheetJS full library (lazy-loaded, offline) and may be sent to the API, within the row/size limits.',
        xls: 'Spreadsheet values are extracted with the vendored SheetJS full library (lazy-loaded, offline) and may be sent to the API, within the row/size limits.',
        ods: 'Spreadsheet values are extracted with the vendored SheetJS full library (lazy-loaded, offline) and may be sent to the API, within the row/size limits.',
        pptx: 'Slide text is extracted with the vendored JSZip library plus XML parsing (lazy-loaded, offline) and may be sent to the API, within the size limits.',
        odp: 'Slide text is extracted from content.xml with the vendored JSZip library (lazy-loaded, offline) and may be sent to the API, within the size limits.',
        zip: 'ZIP entries are listed with the vendored JSZip library; text and document entries inside are extracted (depth limited, executables never extracted) and may be sent to the API, within the size limits.'
      };
      base.note = extractNotes[ext] || 'Content is extracted with the vendored libraries and may be sent to the API, within the size limits.';
      return base;
    }
    base.supportLevel = 'detected-only';
    base.canExtract = false;
    base.canSendToApi = false;
    base.note = 'Detected only in this version: name, type and size are recorded, but content is not extracted and is not sent to the API.'
      + (dangerous ? ' Executable/package files are never auto-executed.' : '');
    return base;
  }

  function isDangerousExecutable(name) {
    return DANGEROUS_EXTS.indexOf(extensionOf(name)) !== -1;
  }

  function isSafeArchiveMemberPath(p) {
    var s = String(p || '');
    if (!s) return false;
    if (s.charAt(0) === '/' || s.charAt(0) === '\\') return false;
    if (/^[A-Za-z]:/.test(s)) return false;
    var parts = s.split(/[\\/]+/);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === '..' || parts[i] === '') return false;
    }
    return true;
  }

  function checkArchiveBomb(info) {
    var reasons = [];
    var compressed = Number((info && info.compressedSize) || 0);
    var uncompressed = Number((info && info.uncompressedSize) || 0);
    var members = Number((info && info.memberCount) || 0);
    var depth = Number((info && info.depth) || 0);
    if (depth > LIMITS.MAX_ARCHIVE_DEPTH) reasons.push('archive depth exceeds ' + LIMITS.MAX_ARCHIVE_DEPTH);
    if (members > LIMITS.MAX_ARCHIVE_MEMBERS) reasons.push('archive member count exceeds ' + LIMITS.MAX_ARCHIVE_MEMBERS);
    if (compressed > 0 && uncompressed / compressed > LIMITS.MAX_ARCHIVE_RATIO) reasons.push('compression ratio exceeds ' + LIMITS.MAX_ARCHIVE_RATIO + ':1 (possible archive bomb)');
    if (uncompressed > LIMITS.MAX_STORED_FILE_BYTES) reasons.push('uncompressed size exceeds the 50 MB file limit');
    return { ok: reasons.length === 0, reasons: reasons };
  }

  function checkFileGuards(meta) {
    var reasons = [];
    var size = Number((meta && meta.size) || 0);
    if (size > LIMITS.MAX_STORED_FILE_BYTES) reasons.push('file exceeds the 50 MB storage limit');
    if (size <= 0) reasons.push('file is empty');
    return { ok: reasons.length === 0, reasons: reasons };
  }

  /* ---- SSE parsing (pure; mirrors the hardened readSSE in app.js) ---- */

  function splitSSEBuffer(buffer) {
    var text = String(buffer || '');
    var parts = text.split(/\r?\n\r?\n/);
    var remainder = parts.pop();
    var events = [];
    for (var i = 0; i < parts.length; i++) {
      var lines = parts[i].split(/\r?\n/);
      var data = [];
      for (var j = 0; j < lines.length; j++) {
        if (lines[j].indexOf('data:') === 0) data.push(lines[j].slice(5).replace(/^ /, ''));
      }
      if (data.length) events.push(data.join('\n'));
    }
    return { events: events, remainder: remainder || '' };
  }

  function parseSSEText(raw, extract) {
    var extractor = typeof extract === 'function' ? extract : function (o) { return (o && o.text) || ''; };
    var split = splitSSEBuffer(String(raw || ''));
    var text = '';
    var eventCount = 0;
    var textEventCount = 0;
    var doneSeen = false;
    var errors = [];
    var finishReason = '';
    for (var i = 0; i < split.events.length; i++) {
      var data = split.events[i].trim();
      if (!data) continue;
      if (data === '[DONE]') { doneSeen = true; continue; }
      eventCount++;
      var obj;
      try { obj = JSON.parse(data); } catch (e) { errors.push({ kind: 'parse', message: 'unparseable SSE event JSON' }); continue; }
      if (obj && obj.error) errors.push({ kind: 'api', message: String((obj.error && obj.error.message) || obj.error) });
      var choice = obj && obj.choices && obj.choices[0];
      if (choice && choice.finish_reason) finishReason = String(choice.finish_reason);
      var piece = '';
      try { piece = extractor(obj) || ''; } catch (e) { errors.push({ kind: 'extract', message: String(e && e.message || e) }); }
      if (typeof piece !== 'string') piece = String(piece || '');
      if (piece) { textEventCount++; text += piece; }
    }
    var incomplete = split.remainder.trim().length > 0 && !doneSeen;
    return { text: text, eventCount: eventCount, textEventCount: textEventCount, doneSeen: doneSeen, incomplete: incomplete, remainder: split.remainder, finishReason: finishReason, errors: errors };
  }

  /* ---- Backup v3 (pure validation / summary) ---- */

  function isObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

  function validateBackup(data) {
    var errors = [];
    var warnings = [];
    if (!isObject(data)) return { ok: false, kind: 'invalid', errors: ['backup is not an object'], warnings: warnings };
    if (data.format !== BACKUP_FORMAT) {
      if (data.format === 'PersonalAIHubProviderBackup' && data.version === 1) {
        return { ok: Array.isArray(data.providers), kind: 'v1-legacy', errors: Array.isArray(data.providers) ? [] : ['providers must be an array'], warnings: ['legacy provider-only backup: chats, projects and files are not included'] };
      }
      errors.push('unsupported backup format: ' + String(data.format));
      return { ok: false, kind: 'invalid', errors: errors, warnings: warnings };
    }
    if (data.version === 2) warnings.push('backup v2: project file contents and file references are not included');
    if (data.version !== 2 && data.version !== 3) errors.push('unsupported backup version: ' + String(data.version));
    if (!Array.isArray(data.providers) || !data.providers.every(function (p) { return p && typeof p.id === 'string' && typeof p.name === 'string'; })) errors.push('providers must be an array of {id, name}');
    if (data.credentials && !isObject(data.credentials)) errors.push('credentials must be an object');
    if (data.version === 3 || data.version === 2) {
      if (!Array.isArray(data.chats)) errors.push('chats must be an array');
      if (!Array.isArray(data.projects)) errors.push('projects must be an array');
    }
    if (data.version === 3) {
      if (!Array.isArray(data.files)) errors.push('files must be an array in backup v3');
      else {
        data.files.forEach(function (f, i) {
          if (!f || typeof f.id !== 'string' || typeof f.name !== 'string') errors.push('files[' + i + '] must have id and name');
          else if (!f.hash && f.status !== FILE_STATUS.NEEDS_RESELECTION && f.status !== FILE_STATUS.INCOMPLETE && !f.dataUrl && !f.content) warnings.push('file "' + f.name + '" has no hash and no content; it will restore as needs-reselection');
        });
      }
      if (data.fileRefs && !Array.isArray(data.fileRefs)) errors.push('fileRefs must be an array');
      else if (Array.isArray(data.fileRefs)) {
        data.fileRefs.forEach(function (r, i) {
          if (!r || typeof r.refId !== 'string' || typeof r.fileId !== 'string') errors.push('fileRefs[' + i + '] must have refId and fileId');
        });
      }
    }
    return { ok: errors.length === 0, kind: data.version === 3 ? 'v3' : 'v2', errors: errors, warnings: warnings };
  }

  function backupSummary(data) {
    var chats = Array.isArray(data && data.chats) ? data.chats : [];
    var messages = 0;
    chats.forEach(function (c) { messages += Array.isArray(c.messages) ? c.messages.length : 0; });
    var files = Array.isArray(data && data.files) ? data.files : [];
    var missing = files.filter(function (f) { return f.status === FILE_STATUS.MISSING || f.status === FILE_STATUS.NEEDS_RESELECTION || f.status === FILE_STATUS.INCOMPLETE; }).length;
    return {
      format: data && data.format,
      version: data && data.version,
      createdAt: data && data.createdAt,
      providers: Array.isArray(data && data.providers) ? data.providers.length : 0,
      chats: chats.length,
      messages: messages,
      projects: Array.isArray(data && data.projects) ? data.projects.length : 0,
      files: files.length,
      fileRefs: Array.isArray(data && data.fileRefs) ? data.fileRefs.length : 0,
      filesNeedingReselection: missing,
      includesApiKeys: !!(data && data.includesApiKeys),
      fileNames: files.slice(0, 10).map(function (f) { return f.name; })
    };
  }

  async function verifyBackupFileHashes(data, hashFn) {
    var fn = hashFn || sha256Hex;
    var mismatches = [];
    var checked = 0;
    if (!data || !Array.isArray(data.files)) return { checked: 0, mismatches: mismatches };
    for (var i = 0; i < data.files.length; i++) {
      var f = data.files[i];
      var payload = f.content || f.dataUrl || null;
      if (payload && f.hash && f.hashBasis !== 'bytes') {
        checked++;
        var actual;
        try { actual = await fn(payload); } catch (e) { mismatches.push({ id: f.id, name: f.name, reason: 'hash could not be computed' }); continue; }
        if (actual !== f.hash) mismatches.push({ id: f.id, name: f.name, reason: 'hash mismatch' });
      }
    }
    return { checked: checked, mismatches: mismatches };
  }

  /* ---- Migration v1 -> v2 (pure transform; never fabricates content) ---- */

  async function migrateLegacySnapshot(snapshot, hashFn) {
    var fn = hashFn || sha256Hex;
    var main = (snapshot && snapshot.main) || {};
    var chats = Array.isArray(main.chats) ? main.chats : [];
    var projects = Array.isArray(snapshot && snapshot.projects) ? snapshot.projects : [];
    var files = [];
    var refs = [];
    var chatLinks = [];
    var projectLinks = [];
    var byHash = {};
    var report = { chatFiles: 0, projectFiles: 0, deduped: 0, needsReselection: 0, incomplete: 0, warnings: [] };
    var legacyCounter = 0;

    function addFile(rec) { files.push(rec); return rec; }

    for (var ci = 0; ci < chats.length; ci++) {
      var chat = chats[ci];
      var messages = Array.isArray(chat.messages) ? chat.messages : [];
      for (var mi = 0; mi < messages.length; mi++) {
        var m = messages[mi];
        var atts = Array.isArray(m.attachments) ? m.attachments : [];
        for (var ai = 0; ai < atts.length; ai++) {
          var a = atts[ai];
          var payload = a.image || a.video || a.content || null;
          var refId = 'ref_mig_' + chat.id + '_' + mi + '_' + ai;
          if (payload) {
            var hash = await fn(payload);
            var existing = byHash[hash];
            if (existing) {
              report.deduped++;
            } else {
              existing = addFile({ id: 'file_' + hash, hash: hash, hashBasis: 'content-string', name: a.name || 'attachment', type: a.type || '', size: Number(a.size || 0), createdAt: Number(m.createdAt || Date.now()), status: FILE_STATUS.HEALTHY, content: payload, source: 'chat-legacy', hasBlob: false });
              byHash[hash] = existing;
              report.chatFiles++;
            }
            refs.push({ refId: refId, fileId: existing.id, kind: 'chat-attachment', chatId: chat.id, messageIndex: mi, messageCode: m.messageCode || null });
            chatLinks.push({ chatId: chat.id, messageIndex: mi, attachmentIndex: ai, fileId: existing.id, refId: refId });
          } else {
            legacyCounter++;
            var incomplete = addFile({ id: 'file_legacy_incomplete_' + legacyCounter, hash: null, name: a.name || 'attachment', type: a.type || '', size: Number(a.size || 0), createdAt: Number(m.createdAt || Date.now()), status: FILE_STATUS.INCOMPLETE, content: null, source: 'chat-legacy', hasBlob: false });
            refs.push({ refId: refId, fileId: incomplete.id, kind: 'chat-attachment', chatId: chat.id, messageIndex: mi, messageCode: m.messageCode || null });
            chatLinks.push({ chatId: chat.id, messageIndex: mi, attachmentIndex: ai, fileId: incomplete.id, refId: refId });
            report.incomplete++;
          }
        }
      }
    }

    for (var pi = 0; pi < projects.length; pi++) {
      var p = projects[pi];
      var pfiles = Array.isArray(p.files) ? p.files : [];
      for (var fi = 0; fi < pfiles.length; fi++) {
        var pf = pfiles[fi];
        var fid = 'file_legacy_project_' + p.id + '_' + fi;
        addFile({ id: fid, hash: null, name: pf.name || 'file', type: pf.type || '', size: Number(pf.size || 0), createdAt: Number(pf.addedAt || Date.now()), status: FILE_STATUS.NEEDS_RESELECTION, content: null, source: 'project-legacy', hasBlob: false });
        var prefId = 'ref_mig_project_' + p.id + '_' + fi;
        refs.push({ refId: prefId, fileId: fid, kind: 'project', projectId: p.id });
        projectLinks.push({ projectId: p.id, fileIndex: fi, fileId: fid, refId: prefId });
        report.projectFiles++;
        report.needsReselection++;
      }
    }
    if (report.projectFiles) report.warnings.push(report.projectFiles + ' project file(s) had metadata only in v1.0.2 and are marked needs-reselection; no content was fabricated.');
    return { files: files, refs: refs, chatLinks: chatLinks, projectLinks: projectLinks, report: report };
  }

  /* ---- In-memory file store (same delete semantics as the IndexedDB store) ---- */

  function createMemoryFileStore() {
    var files = new Map();
    var refs = new Map();
    return {
      putFile: function (f) { files.set(f.id, f); return f; },
      getFile: function (id) { return files.get(id); },
      listFiles: function () { return Array.from(files.values()); },
      putRef: function (r) { refs.set(r.refId, r); return r; },
      listRefs: function () { return Array.from(refs.values()); },
      refsForFile: function (fileId) { return Array.from(refs.values()).filter(function (r) { return r.fileId === fileId; }); },
      deleteRef: function (refId) { return refs.delete(refId); },
      deleteMaster: function (fileId) {
        var removed = Array.from(refs.values()).filter(function (r) { return r.fileId === fileId; }).map(function (r) { return r.refId; });
        removed.forEach(function (id) { refs.delete(id); });
        var existed = files.delete(fileId);
        return { fileDeleted: existed, deletedRefIds: removed };
      },
      clear: function () { files.clear(); refs.clear(); }
    };
  }

  /* ---- Secure storage bridge contract (pure; Keystore in v1.0.4) ----
   * The native side (EncryptedSharedPreferences + Android Keystore)
   * is reached only through the origin/frame-checked WebMessage
   * channel in MainActivity. These helpers validate the request and
   * reply shapes in JS so a malformed or mismatched reply can never
   * be mistaken for a credential. They never log values. Bulk
   * export of all keys is not an action: there is deliberately no
   * getAllCredentials action. */
  var SECURE_ACTIONS = ['putCredential', 'getCredential', 'deleteCredential', 'listProviderIds', 'status'];
  function validateSecureProviderId(id) {
    return typeof id === 'string' && id.length >= 1 && id.length <= 64 && /^[A-Za-z0-9_-]+$/.test(id);
  }
  function buildSecureStorageRequest(action, payload, id) {
    payload = payload || {};
    if (SECURE_ACTIONS.indexOf(action) === -1) throw new Error('Unknown secure storage action: ' + String(action));
    if (typeof id !== 'string' || !id) throw new Error('Secure storage request id is required.');
    var req = { id: id, action: action };
    if (action === 'putCredential') {
      if (!validateSecureProviderId(payload.providerId)) throw new Error('Invalid provider id for secure storage.');
      if (typeof payload.value !== 'string' || !payload.value || payload.value.length > 4096) throw new Error('Invalid credential value for secure storage.');
      req.providerId = payload.providerId;
      req.value = payload.value;
    } else if (action === 'getCredential' || action === 'deleteCredential') {
      if (!validateSecureProviderId(payload.providerId)) throw new Error('Invalid provider id for secure storage.');
      req.providerId = payload.providerId;
    }
    return req;
  }
  function parseSecureStorageReply(text, expectedId) {
    var data;
    try { data = typeof text === 'string' ? JSON.parse(text) : text; }
    catch (e) { throw new Error('Secure storage reply is not valid JSON.'); }
    if (!data || typeof data !== 'object') throw new Error('Secure storage reply is not an object.');
    if (data.id !== expectedId) throw new Error('Secure storage reply id does not match the request.');
    if (data.ok !== true) throw new Error(String(data.error || 'Secure storage request failed.'));
    return data;
  }
  /* Migration plan (pure): legacy IndexedDB credentials -> Keystore.
   * The legacy box is deleted ONLY when the caller reports
   * verification succeeded (native list matches the puts, no errors).
   * This function never sees plaintext beyond the ids it is given
   * as keys; callers pass ids + a hasValue flag, not values, when
   * planning — the actual puts happen in app.js from the session. */
  function planKeystoreMigration(legacyIds, nativeIds, opts) {
    opts = opts || {};
    var ids = Array.isArray(legacyIds) ? legacyIds.filter(validateSecureProviderId) : [];
    var native = Array.isArray(nativeIds) ? nativeIds.filter(validateSecureProviderId) : [];
    var puts = ids.slice();
    var deletes = native.filter(function (id) { return ids.indexOf(id) === -1; });
    var errors = Array.isArray(opts.errors) ? opts.errors : [];
    var verified = opts.verified === true && errors.length === 0;
    return { puts: puts, deletes: deletes, deleteLegacyBox: verified, verified: verified, errors: errors };
  }

  /* ---- Plugin permission model (prototype only; main app never loads plugins) ---- */

  var PLUGIN_PERMISSIONS = ['read-files', 'write-files', 'delete-files', 'internet', 'read-chats', 'change-settings'];

  function pluginHasPermission(plugin, permission) {
    if (!plugin || plugin.blocked) return false;
    if (plugin.status !== 'active') return false;
    if (permission === 'api-keys') return false; // API keys are never grantable to a plugin
    var granted = Array.isArray(plugin.permissions) ? plugin.permissions : [];
    return granted.indexOf(permission) !== -1;
  }

  function pluginSandboxCheck(attempts) {
    var decisions = (attempts || []).map(function (a) {
      var allowed = pluginHasPermission(a.plugin, a.permission);
      return { pluginId: a.plugin && a.plugin.id, action: a.action, permission: a.permission, allowed: allowed, deniedReason: allowed ? null : 'permission not granted, plugin inactive/blocked, or api-keys (never grantable)' };
    });
    return { decisions: decisions, sensitiveDenied: decisions.filter(function (d) { return !d.allowed && (d.permission === 'api-keys' || d.permission === 'delete-files' || d.permission === 'read-chats'); }).length };
  }

  var api = {
    LIMITS: LIMITS,
    FILE_STATUS: FILE_STATUS,
    BACKUP_FORMAT: BACKUP_FORMAT,
    BACKUP_VERSION: BACKUP_VERSION,
    PLUGIN_PERMISSIONS: PLUGIN_PERMISSIONS,
    sha256Hex: sha256Hex,
    extensionOf: extensionOf,
    classifyFile: classifyFile,
    categoryOf: categoryOf,
    isDangerousExecutable: isDangerousExecutable,
    isSafeArchiveMemberPath: isSafeArchiveMemberPath,
    checkArchiveBomb: checkArchiveBomb,
    checkFileGuards: checkFileGuards,
    splitSSEBuffer: splitSSEBuffer,
    parseSSEText: parseSSEText,
    validateBackup: validateBackup,
    backupSummary: backupSummary,
    verifyBackupFileHashes: verifyBackupFileHashes,
    migrateLegacySnapshot: migrateLegacySnapshot,
    createMemoryFileStore: createMemoryFileStore,
    pluginHasPermission: pluginHasPermission,
    pluginSandboxCheck: pluginSandboxCheck,
    SECURE_ACTIONS: SECURE_ACTIONS,
    validateSecureProviderId: validateSecureProviderId,
    buildSecureStorageRequest: buildSecureStorageRequest,
    parseSecureStorageReply: parseSecureStorageReply,
    planKeystoreMigration: planKeystoreMigration
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PAH103 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
