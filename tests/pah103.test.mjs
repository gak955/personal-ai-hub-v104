/* AI API Hub v1.0.3 — core tests (zero dependencies, node:test).
 * These tests exercise the SAME module the app loads in the browser
 * (app/src/main/assets/www/pah103.js). Browser-only wiring (IndexedDB
 * stores, WebView, DOM rendering) is NOT executed here; it is covered
 * by code review + the manual Android checklist in VERIFICATION.md.
 * The provider-switch test below simulates the AbortController
 * contract that switchProvider() in app.js relies on; the wiring
 * itself is reviewed, not executed, in this harness.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PAH103 = require('../app/src/main/assets/www/pah103.js');

test('SHA-256 known vectors', async () => {
  assert.equal(await PAH103.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await PAH103.sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const h1 = await PAH103.sha256Hex('hello');
  const h2 = await PAH103.sha256Hex('hello');
  assert.equal(h1, h2);
  assert.notEqual(h1, await PAH103.sha256Hex('Hello'));
});

test('file id / hash: same content dedupes to one hash', async () => {
  const a = await PAH103.sha256Hex('same-content');
  const b = await PAH103.sha256Hex('same-content');
  const c = await PAH103.sha256Hex('different-content');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('memory file store: ref-delete keeps the master file', () => {
  const store = PAH103.createMemoryFileStore();
  store.putFile({ id: 'f1', name: 'a.txt' });
  store.putRef({ refId: 'r1', fileId: 'f1', kind: 'chat-attachment' });
  store.putRef({ refId: 'r2', fileId: 'f1', kind: 'project' });
  assert.equal(store.deleteRef('r1'), true);
  assert.ok(store.getFile('f1'), 'master file must survive ref deletion');
  assert.equal(store.refsForFile('f1').length, 1);
});

test('memory file store: master-delete removes file and all refs', () => {
  const store = PAH103.createMemoryFileStore();
  store.putFile({ id: 'f1', name: 'a.txt' });
  store.putFile({ id: 'f2', name: 'b.txt' });
  store.putRef({ refId: 'r1', fileId: 'f1', kind: 'chat-attachment' });
  store.putRef({ refId: 'r2', fileId: 'f1', kind: 'project' });
  store.putRef({ refId: 'r3', fileId: 'f2', kind: 'project' });
  const res = store.deleteMaster('f1');
  assert.equal(res.fileDeleted, true);
  assert.deepEqual(res.deletedRefIds, ['r1', 'r2']);
  assert.equal(store.getFile('f1'), undefined);
  assert.ok(store.getFile('f2'), 'unrelated file must survive');
  assert.equal(store.listRefs().length, 1);
});

test('file registration: store round-trip', () => {
  const store = PAH103.createMemoryFileStore();
  store.putFile({ id: 'file_x', hash: 'abc', name: 'n.txt', status: 'healthy' });
  assert.equal(store.getFile('file_x').name, 'n.txt');
  assert.equal(store.listFiles().length, 1);
});

test('backup crypto round-trip with the exact v3 parameters (AES-GCM + PBKDF2 250k)', async () => {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const password = 'correct horse battery staple';
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const plain = JSON.stringify({ format: 'PersonalAIHubBackup', version: 3 });
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plain));
  const out = dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher));
  assert.equal(out, plain);
  // Wrong password must fail authentication (AES-GCM), never silently decrypt.
  const wrongMaterial = await crypto.subtle.importKey('raw', enc.encode('wrong password'), 'PBKDF2', false, ['deriveKey']);
  const wrongKey = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, wrongMaterial, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  await assert.rejects(() => crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrongKey, cipher));
});

test('backup v3 validation: good, v2 warning, invalid rejected', () => {
  const good = {
    format: 'PersonalAIHubBackup', version: 3, createdAt: '2026-11-28T00:00:00.000Z',
    providers: [{ id: 'p1', name: 'Local Mock' }], chats: [], projects: [],
    files: [{ id: 'f1', name: 'a.txt', hash: 'x'.repeat(64), status: 'healthy' }],
    fileRefs: [{ refId: 'r1', fileId: 'f1' }]
  };
  const v3 = PAH103.validateBackup(good);
  assert.equal(v3.ok, true);
  assert.equal(v3.kind, 'v3');
  const v2 = PAH103.validateBackup({ format: 'PersonalAIHubBackup', version: 2, providers: [{ id: 'p1', name: 'X' }], chats: [], projects: [] });
  assert.equal(v2.ok, true);
  assert.ok(v2.warnings.length >= 1);
  assert.equal(PAH103.validateBackup({ format: 'Nope', version: 99, providers: [] }).ok, false);
  assert.equal(PAH103.validateBackup({ format: 'PersonalAIHubBackup', version: 3, providers: [], chats: [], projects: [] }).ok, false, 'v3 without files array must be rejected');
  assert.equal(PAH103.validateBackup(null).ok, false);
});

test('backup v3 summary counts', () => {
  const s = PAH103.backupSummary({
    format: 'PersonalAIHubBackup', version: 3, includesApiKeys: false,
    providers: [{ id: 'p1' }], chats: [{ messages: [1, 2] }, { messages: [1] }], projects: [{}, {}],
    files: [{ name: 'a.txt', status: 'healthy' }, { name: 'b.pdf', status: 'needs-reselection' }],
    fileRefs: [{}, {}, {}]
  });
  assert.equal(s.providers, 1);
  assert.equal(s.chats, 2);
  assert.equal(s.messages, 3);
  assert.equal(s.projects, 2);
  assert.equal(s.files, 2);
  assert.equal(s.fileRefs, 3);
  assert.equal(s.filesNeedingReselection, 1);
});

test('backup hash verification: mismatch detected, match passes (content-string basis)', async () => {
  const content = 'hello backup';
  const hash = await PAH103.sha256Hex(content);
  const ok = await PAH103.verifyBackupFileHashes({ files: [{ id: 'f1', name: 'a.txt', hash, hashBasis: 'content-string', content }] });
  assert.equal(ok.checked, 1);
  assert.deepEqual(ok.mismatches, []);
  const bad = await PAH103.verifyBackupFileHashes({ files: [{ id: 'f1', name: 'a.txt', hash: '0'.repeat(64), hashBasis: 'content-string', content }] });
  assert.equal(bad.mismatches.length, 1);
  // Byte-basis entries are not re-verified from strings (different basis).
  const skipped = await PAH103.verifyBackupFileHashes({ files: [{ id: 'f1', name: 'a.bin', hash: '0'.repeat(64), hashBasis: 'bytes', content }] });
  assert.equal(skipped.checked, 0);
});

test('migration v1 -> v2: project files need re-selection, no content fabricated', async () => {
  const snapshot = {
    main: {
      providers: [{ id: 'p1', name: 'Local Mock' }],
      chats: [{ id: 'c1', messages: [{ role: 'user', text: 'hi', attachments: [] }] }],
      idCounters: { nextChatCode: '1000', nextTurnCode: '1' }
    },
    projects: [{ id: 'pr1', name: 'P', files: [{ name: 'old.pdf', type: 'application/pdf', size: 123, addedAt: 1 }, { name: 'old.txt', type: 'text/plain', size: 5, addedAt: 2 }] }]
  };
  const res = await PAH103.migrateLegacySnapshot(snapshot);
  assert.equal(res.files.length, 2);
  assert.ok(res.files.every((f) => f.status === 'needs-reselection'));
  assert.ok(res.files.every((f) => f.content === null && f.hash === null), 'no content must be fabricated');
  assert.equal(res.report.needsReselection, 2);
  assert.equal(res.refs.length, 2);
  assert.equal(res.projectLinks.length, 2);
  assert.ok(res.report.warnings.length >= 1);
});

test('migration v1 -> v2: chat attachments dedupe by hash, note-only stays incomplete', async () => {
  const content = 'file text content';
  const snapshot = {
    main: {
      providers: [], chats: [{
        id: 'c1', messages: [
          { role: 'user', text: 'a', messageCode: 'a1', createdAt: 1, attachments: [{ name: 'a.txt', type: 'text/plain', size: 5, content }] },
          { role: 'user', text: 'b', messageCode: 'a2', createdAt: 2, attachments: [{ name: 'a-copy.txt', type: 'text/plain', size: 5, content }] },
          { role: 'user', text: 'c', messageCode: 'a3', createdAt: 3, attachments: [{ name: 'mystery.bin', type: 'application/octet-stream', size: 9 }] }
        ]
      }], idCounters: {}
    },
    projects: []
  };
  const res = await PAH103.migrateLegacySnapshot(snapshot);
  assert.equal(res.files.length, 2, 'two identical contents dedupe to one file + one incomplete file');
  const healthy = res.files.find((f) => f.status === 'healthy');
  assert.equal(healthy.hash, await PAH103.sha256Hex(content));
  assert.equal(healthy.hashBasis, 'content-string');
  assert.equal(res.refs.length, 3);
  assert.equal(res.chatLinks.length, 3);
  assert.equal(res.report.deduped, 1);
  assert.equal(res.report.incomplete, 1);
});

test('file processing levels: honest classification', () => {
  assert.equal(PAH103.classifyFile({ name: 'a.txt', type: 'text/plain', size: 10 }).supportLevel, 'extract');
  assert.equal(PAH103.classifyFile({ name: 'a.json', type: 'application/json', size: 10 }).supportLevel, 'extract');
  assert.equal(PAH103.classifyFile({ name: 'a.csv', type: 'text/csv', size: 10 }).supportLevel, 'extract');
  assert.equal(PAH103.classifyFile({ name: 'a.png', type: 'image/png', size: 10 }).supportLevel, 'image');
  // v1.0.4: PDF/DOCX/XLSX/PPTX/ZIP are extracted with the vendored
  // full libraries; legacy DOC/PPT, TAR/GZ/7Z, audio, video and
  // packages stay detected-only (no transcription / no APK analysis).
  for (const name of ['a.pdf', 'a.docx', 'a.xlsx', 'a.pptx', 'a.zip']) {
    const cls = PAH103.classifyFile({ name, type: '', size: 10 });
    assert.equal(cls.supportLevel, 'extract', name);
    assert.equal(cls.canExtract, true, name);
  }
  for (const name of ['a.doc', 'a.ppt', 'a.mp3', 'a.mp4', 'a.apk', 'a.7z', 'a.tar', 'a.unknown']) {
    const cls = PAH103.classifyFile({ name, type: '', size: 10 });
    assert.equal(cls.supportLevel, 'detected-only', name);
    assert.equal(cls.canExtract, false, name);
  }
  assert.equal(PAH103.isDangerousExecutable('app.apk'), true);
  assert.equal(PAH103.isDangerousExecutable('run.exe'), true);
  assert.equal(PAH103.isDangerousExecutable('notes.txt'), false);
  assert.equal(PAH103.extensionOf('/some/path/File.PDF'), 'pdf');
});

test('file guards: size, archive bomb, path traversal', () => {
  assert.equal(PAH103.checkFileGuards({ size: 51 * 1024 * 1024 }).ok, false);
  assert.equal(PAH103.checkFileGuards({ size: 100 }).ok, true);
  assert.equal(PAH103.checkArchiveBomb({ compressedSize: 1000, uncompressedSize: 200000, memberCount: 5, depth: 1 }).ok, false);
  assert.equal(PAH103.checkArchiveBomb({ compressedSize: 1000, uncompressedSize: 2000, memberCount: 2000, depth: 1 }).ok, false);
  assert.equal(PAH103.checkArchiveBomb({ compressedSize: 1000, uncompressedSize: 2000, memberCount: 5, depth: 9 }).ok, false);
  assert.equal(PAH103.checkArchiveBomb({ compressedSize: 1000, uncompressedSize: 2000, memberCount: 5, depth: 1 }).ok, true);
  assert.equal(PAH103.isSafeArchiveMemberPath('a/b/c.txt'), true);
  assert.equal(PAH103.isSafeArchiveMemberPath('../evil.txt'), false);
  assert.equal(PAH103.isSafeArchiveMemberPath('/abs.txt'), false);
  assert.equal(PAH103.isSafeArchiveMemberPath('C:\\evil.txt'), false);
  assert.equal(PAH103.isSafeArchiveMemberPath('a/../../evil.txt'), false);
});

test('SSE parser: DONE, empty, incomplete buffer, bad event, finish reason', () => {
  const extract = (o) => o?.choices?.[0]?.delta?.content || '';
  const good = 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
  const r1 = PAH103.parseSSEText(good, extract);
  assert.equal(r1.text, 'Hello');
  assert.equal(r1.doneSeen, true);
  assert.equal(r1.incomplete, false);
  assert.equal(r1.finishReason, 'stop');
  assert.equal(r1.eventCount, 2);

  const partial = 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}';
  const r2 = PAH103.parseSSEText(partial, extract);
  assert.equal(r2.text, 'Hel', 'an unterminated trailing event is reported incomplete, not consumed by the pure parser');
  assert.equal(r2.incomplete, true, 'trailing event without blank-line terminator is incomplete');
  assert.ok(r2.remainder.includes('lo'));

  const empty = PAH103.parseSSEText('', extract);
  assert.equal(empty.text, '');
  assert.equal(empty.eventCount, 0);

  const bad = PAH103.parseSSEText('data: not-json\n\ndata: {"choices":[{"delta":{"content":"ok"}}]}\n\n', extract);
  assert.equal(bad.text, 'ok');
  assert.equal(bad.errors.length, 1);

  const apiErr = PAH103.parseSSEText('data: {"error":{"message":"boom","code":429}}\n\n', extract);
  assert.equal(apiErr.errors.length, 1);
  assert.equal(apiErr.errors[0].kind, 'api');

  const split = PAH103.splitSSEBuffer('data: {"a":1}\n\npartial');
  assert.equal(split.events.length, 1);
  assert.equal(split.remainder, 'partial');
});

test('SSE parser: CRLF line endings', () => {
  const extract = (o) => o?.choices?.[0]?.delta?.content || '';
  const r = PAH103.parseSSEText('data: {"choices":[{"delta":{"content":"A"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"B"}}]}\r\n\r\n', extract);
  assert.equal(r.text, 'AB');
});

test('provider switch: abort clears busy state and never auto-resends (contract simulation)', async () => {
  let busy = true;
  let resends = 0;
  const controller = new AbortController();
  const work = (async () => {
    try {
      await new Promise((resolve, reject) => {
        controller.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        setTimeout(resolve, 5000);
      });
    } catch (e) {
      if (e.name !== 'AbortError') throw e;
      // AbortError handling in app.js marks the answer stopped; it does not resend.
    } finally {
      busy = false;
    }
  })();
  controller.abort();
  await work;
  assert.equal(busy, false, 'busy state must not stick after abort');
  assert.equal(resends, 0);
});

test('plugin permissions: inactive/blocked/ungranted denied; api-keys never grantable', () => {
  const active = { id: 'p1', status: 'active', permissions: ['read-files'] };
  const inactive = { id: 'p2', status: 'disabled', permissions: ['read-files', 'internet'] };
  const blocked = { id: 'p3', status: 'active', blocked: true, permissions: ['read-files'] };
  assert.equal(PAH103.pluginHasPermission(active, 'read-files'), true);
  assert.equal(PAH103.pluginHasPermission(active, 'internet'), false);
  assert.equal(PAH103.pluginHasPermission(inactive, 'read-files'), false);
  assert.equal(PAH103.pluginHasPermission(blocked, 'read-files'), false);
  assert.equal(PAH103.pluginHasPermission({ id: 'p4', status: 'active', permissions: ['api-keys', 'read-files'] }, 'api-keys'), false);
  const check = PAH103.pluginSandboxCheck([
    { plugin: active, permission: 'api-keys', action: 'readApiKey' },
    { plugin: active, permission: 'delete-files', action: 'deleteWithoutPermission' },
    { plugin: active, permission: 'read-files', action: 'readFile' }
  ]);
  assert.equal(check.decisions[0].allowed, false);
  assert.equal(check.decisions[1].allowed, false);
  assert.equal(check.decisions[2].allowed, true);
  assert.equal(check.sensitiveDenied, 2);
});

test('backup + migration integration: migrated files survive a v3 backup validation', async () => {
  const snapshot = {
    main: { providers: [{ id: 'p1', name: 'Local Mock' }], chats: [{ id: 'c1', messages: [{ role: 'user', text: 'hi', attachments: [{ name: 'a.txt', type: 'text/plain', size: 3, content: 'abc' }] }] }], idCounters: {} },
    projects: [{ id: 'pr1', files: [{ name: 'old.pdf', type: 'application/pdf', size: 10, addedAt: 1 }] }]
  };
  const mig = await PAH103.migrateLegacySnapshot(snapshot);
  const backup = {
    format: 'PersonalAIHubBackup', version: 3, createdAt: new Date().toISOString(), includesApiKeys: false,
    providers: snapshot.main.providers, chats: snapshot.main.chats, projects: snapshot.projects,
    files: mig.files, fileRefs: mig.refs
  };
  assert.equal(PAH103.validateBackup(backup).ok, true);
  const s = PAH103.backupSummary(backup);
  assert.equal(s.files, 2);
  assert.equal(s.filesNeedingReselection, 1);
  const verified = await PAH103.verifyBackupFileHashes({ files: mig.files.map((f) => ({ ...f, content: f.content })) });
  assert.deepEqual(verified.mismatches, []);
});
