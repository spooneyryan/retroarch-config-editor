/* Logic tests for the parser, store, batch engine and the Android sync tool. Run with: node tests/run.js */
'use strict';
const path = require('path');
const assert = require('assert');

for (const f of ['parser', 'schema', 'store', 'pages', 'fsio', 'batch', 'backup', 'adb']) require(path.join(__dirname, '..', 'js', f + '.js'));
const { cfg, store, batch, schema, diff, fsio, backup, pages } = globalThis.RA;

let passed = 0;
const failures = [];
// Tests share one global store, so they are queued and run strictly one after another.
const queue = [];
function test(name, fn) { queue.push({ name, fn }); }
const roundTrip = (text) => cfg.serialize(cfg.parse(text));

/* ---------------------------------------------------------------- parser */
test('round trip preserves LF file exactly', () => {
  const t = '# comment\nvideo_vsync = "true"\n\naudio_latency = 64\n  indented = "x"   # trailing\nbroken line here\n';
  assert.strictEqual(roundTrip(t), t);
});
test('round trip preserves CRLF, BOM and missing final newline', () => {
  const t = '\ufeffa = "1"\r\nb = "2"';
  assert.strictEqual(roundTrip(t), t);
});
test('round trip of empty and whitespace-only files', () => {
  assert.strictEqual(roundTrip(''), '');
  assert.strictEqual(roundTrip('\n'), '\n');
  assert.strictEqual(roundTrip('\n\n'), '\n\n');
});
test('quoted values keep inner spaces, =, # and backslashes', () => {
  const d = cfg.parse('p = "C:\\Games\\My ROMs = #1"\n');
  assert.strictEqual(cfg.get(d, 'p'), 'C:\\Games\\My ROMs = #1');
});
test('unquoted value is the first token; the rest is kept as a trailer', () => {
  const d = cfg.parse('audio_latency = 64   # ms\n');
  const l = cfg.entries(d)[0];
  assert.strictEqual(l.value, '64');
  cfg.setLineValue(l, '32');
  assert.strictEqual(cfg.serialize(d), 'audio_latency = "32"   # ms\n');
});
test('no spaces around = and empty values', () => {
  const d = cfg.parse('a=1\nb = ""\nc =\n');
  assert.deepStrictEqual(cfg.entries(d).map((l) => [l.key, l.value]), [['a', '1'], ['b', ''], ['c', '']]);
});
test('core option keys with dashes and remap keys with + parse', () => {
  const d = cfg.parse('mupen64plus-rdp-plugin = "gliden64"\ninput_player1_stk_l_x+ = "16"\n');
  assert.strictEqual(cfg.get(d, 'mupen64plus-rdp-plugin'), 'gliden64');
  assert.strictEqual(cfg.get(d, 'input_player1_stk_l_x+'), '16');
});
test('directives and comments are not entries', () => {
  const d = cfg.parse('#reference "../base.slangp"\n#include "x.cfg"\n# just = "a comment"\nreal = "1"\n');
  assert.strictEqual(cfg.entries(d).length, 1);
  assert.deepStrictEqual(d.lines.map((l) => l.t), ['d', 'd', 'c', 'e']);
  assert.strictEqual(d.lines[0].path, '../base.slangp');
});
test('editing one value changes only that line', () => {
  const t = '# head\na = "1"\n  b   =   2\nc = "3"\n';
  const d = cfg.parse(t);
  cfg.set(d, 'c', '9');
  assert.strictEqual(cfg.serialize(d), '# head\na = "1"\n  b   =   2\nc = "9"\n');
});
test('setting the same value is a no-op (file stays byte-identical)', () => {
  const t = 'b   =   2\n';
  const d = cfg.parse(t);
  assert.strictEqual(cfg.set(d, 'b', '2'), false);
  assert.strictEqual(cfg.serialize(d), t);
});
test('add appends before trailing blank lines and to empty files', () => {
  const d = cfg.parse('a = "1"\n\n');
  cfg.add(d, 'b', '2');
  assert.strictEqual(cfg.serialize(d), 'a = "1"\nb = "2"\n\n');
  const e = cfg.parse('');
  cfg.add(e, 'x', 'y');
  assert.strictEqual(cfg.serialize(e), 'x = "y"\n');
});
test('values are sanitised: quotes and newlines cannot be written', () => {
  const d = cfg.parse('a = "1"\n');
  cfg.set(d, 'a', 'he said "hi"\nbye');
  assert.strictEqual(cfg.serialize(d), 'a = "he said hibye"\n');
});
test('duplicates: set updates all, dedupe keeps last', () => {
  const d = cfg.parse('a = "1"\nb = "2"\na = "3"\n');
  assert.deepStrictEqual([...cfg.duplicates(d)], ['a']);
  cfg.dedupe(d, 'last');
  assert.strictEqual(cfg.serialize(d), 'b = "2"\na = "3"\n');
});
test('rename refuses to clobber an existing key', () => {
  const d = cfg.parse('a = "1"\nb = "2"\n');
  assert.strictEqual(cfg.rename(d, 'a', 'b'), 0);
  assert.strictEqual(cfg.rename(d, 'a', 'c'), 1);
  assert.strictEqual(cfg.serialize(d), 'c = "1"\nb = "2"\n');
});
test('sort keeps directives on top', () => {
  const d = cfg.parse('#reference "x"\nb = "2"\n\na = "1"\n');
  cfg.sortEntries(d);
  assert.strictEqual(cfg.serialize(d), '#reference "x"\na = "1"\nb = "2"\n');
});
test('line diff reports additions, removals and context', () => {
  const ops = diff.lines('a\nb\nc\n', 'a\nB\nc\nd\n').map((o) => o.op + o.text);
  assert.deepStrictEqual(ops, [' a', '-b', '+B', ' c', '+d']);
});

/* ---------------------------------------------------------------- classify */
test('file classification', () => {
  const k = (p) => store.classify(p).kind;
  assert.strictEqual(k('retroarch.cfg'), 'main');
  assert.strictEqual(k('config/Snes9x/Snes9x.cfg'), 'core-override');
  assert.strictEqual(k('config/Snes9x/Super Metroid (USA).cfg'), 'content-override');
  assert.strictEqual(k('config/Snes9x/Snes9x.opt'), 'core-options');
  assert.strictEqual(k('config/Snes9x/Super Metroid (USA).opt'), 'game-options');
  assert.strictEqual(k('config/remaps/Snes9x/Snes9x.rmp'), 'remap');
  assert.strictEqual(k('config/global.slangp'), 'shader');
  assert.strictEqual(k('autoconfig/xinput/Xbox 360 Controller.cfg'), 'autoconfig');
  assert.strictEqual(k('retroarch-core-options.cfg'), 'core-options');
  assert.strictEqual(k('config/retroarch.bak.cfg'), 'other');
});

/* ---------------------------------------------------------------- store */
function loadFixture() {
  store.load([
    { path: 'retroarch.cfg', text: 'video_vsync = "true"\nvideo_smooth = "false"\naudio_latency = "64"\nsystem_directory = "C:\\RetroArch-Win64\\system"\n' },
    { path: 'config/Snes9x/Snes9x.cfg', text: 'video_smooth = "false"\naudio_latency = "32"\n' },
    { path: 'config/Snes9x/Super Metroid (USA).cfg', text: 'audio_latency = "32"\nvideo_vsync = "false"\n' },
    { path: 'config/Snes9x/Snes9x.opt', text: 'snes9x_overclock = "disabled"\n' },
    { path: 'config/mGBA/mGBA.cfg', text: 'video_smooth = "true"\n' },
  ], 'list', null, 'fixture');
}
test('main file, parents and inherited values', () => {
  loadFixture();
  const game = store.byPath('config/Snes9x/Super Metroid (USA).cfg');
  assert.deepStrictEqual(store.parents(game).map((f) => f.path), ['config/Snes9x/Snes9x.cfg', 'retroarch.cfg']);
  assert.strictEqual(store.inherited(game, 'audio_latency').value, '32');
  assert.strictEqual(store.inherited(game, 'video_vsync').file.path, 'retroarch.cfg');
  assert.strictEqual(store.inherited(store.mainFile(), 'video_vsync'), null);
});
test('transactions are undoable and track dirty state', () => {
  loadFixture();
  const main = store.mainFile();
  assert.strictEqual(main.dirty, false);
  store.transact('edit', (tx) => { tx.touch(main); cfg.set(main.doc, 'video_vsync', 'false'); });
  assert.strictEqual(main.dirty, true);
  assert.strictEqual(cfg.get(main.doc, 'video_vsync'), 'false');
  store.undo();
  assert.strictEqual(main.dirty, false);
  assert.strictEqual(cfg.get(main.doc, 'video_vsync'), 'true');
  store.redo();
  assert.strictEqual(cfg.get(main.doc, 'video_vsync'), 'false');
  assert.strictEqual(store.baseValue(main, cfg.find(main.doc, 'video_vsync')[0]), 'true');
});
test('a transaction that changes nothing leaves no undo step', () => {
  loadFixture();
  const main = store.mainFile();
  store.transact('noop', (tx) => { tx.touch(main); cfg.set(main.doc, 'video_vsync', 'true'); });
  assert.strictEqual(store.undoStack.length, 0);
});

/* ---------------------------------------------------------------- batch */
const ctx = { store };
const runOp = (id, params, files) => batch.run(files || store.files, id, params, ctx);

test('batch set: upsert / existing / missing', () => {
  loadFixture();
  assert.strictEqual(runOp('set', { key: 'video_smooth', value: 'true', mode: 'upsert' }).length, 4);
  assert.strictEqual(runOp('set', { key: 'video_smooth', value: 'true', mode: 'existing' }).length, 2);
  assert.strictEqual(runOp('set', { key: 'video_smooth', value: 'true', mode: 'missing' }).length, 2);
});
test('batch preview does not modify anything until committed', () => {
  loadFixture();
  const res = runOp('set', { key: 'audio_latency', value: '48', mode: 'existing' });
  assert.strictEqual(store.dirtyFiles().length, 0);
  batch.commit(res, 'set', store);
  assert.strictEqual(store.dirtyFiles().length, 3);
  store.undo();
  assert.strictEqual(store.dirtyFiles().length, 0);
});
test('batch remove with wildcard', () => {
  loadFixture();
  const res = runOp('remove', { pattern: 'video_*' });
  assert.deepStrictEqual(res.map((r) => r.changes.length), [2, 1, 1, 1]);
});
test('batch find and replace handles backslashes and $ literally', () => {
  loadFixture();
  const res = runOp('replace', { find: 'C:\\RetroArch-Win64', replace: 'D:\\Emu\\$1RA', keys: '*_directory' });
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0].changes[0].after, 'D:\\Emu\\$1RA\\system');
});
test('batch regex replace supports capture groups', () => {
  loadFixture();
  const res = runOp('replace', { find: '^(\\d)(\\d)$', replace: '$2$1', regex: true, keys: 'audio_latency' });
  assert.strictEqual(res[0].changes[0].after, '46');
});
test('clean redundant overrides walks game -> core -> main', () => {
  loadFixture();
  const res = runOp('clean', {});
  const by = Object.fromEntries(res.map((r) => [r.file.path, r.changes.map((c) => c.key)]));
  assert.deepStrictEqual(by, {
    'config/Snes9x/Snes9x.cfg': ['video_smooth'],            // same as main
    'config/Snes9x/Super Metroid (USA).cfg': ['audio_latency'], // same as core override
  });
});
test('copy settings from a file', () => {
  loadFixture();
  const src = store.byPath('config/Snes9x/Super Metroid (USA).cfg');
  const res = runOp('copy', { source: String(src.id), keys: 'video_*', mode: 'upsert' });
  assert.ok(res.every((r) => r.file !== src));
  assert.ok(res.every((r) => cfg.get(r.doc, 'video_vsync') === 'false'));
});
test('convert path separators only touches path settings', () => {
  loadFixture();
  const res = runOp('slashes', { dir: 'fwd' });
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0].changes[0].after, 'C:/RetroArch-Win64/system');
});
test('tidy reports format-only changes', () => {
  store.load([{ path: 'retroarch.cfg', text: 'b   =   2\na = "1"\n' }], 'list');
  const res = runOp('tidy', { normalize: true, sort: true });
  assert.strictEqual(res[0].formatOnly, true);
  assert.strictEqual(cfg.serialize(res[0].doc), 'a = "1"\nb = "2"\n');
});

/* ---------------------------------------------------------------- schema */
test('schema describes known, patterned and unknown keys', () => {
  assert.strictEqual(schema.describe('video_vsync', 'true', 'main').type, 'bool');
  assert.strictEqual(schema.describe('video_driver', 'vulkan', 'main').cat, 'Drivers');
  assert.strictEqual(schema.describe('input_player2_a_btn', '1', 'main').cat, 'Port 2');
  assert.strictEqual(schema.describe('input_save_state', 'f2', 'main').cat, 'Hotkeys');
  assert.strictEqual(schema.describe('some_future_setting', '3', 'main').type, 'int');
  assert.strictEqual(schema.describe('filter_linear0', 'true', 'shader').cat, 'Pass 0');
  assert.strictEqual(schema.describe('snes9x_overclock', 'disabled', 'core-options').type, 'enum');
  assert.strictEqual(schema.describe('system_directory', 'x', 'main').cat, 'Paths');
});

/* ---------------------------------------------------------------- zip & scan filter */
test('crc32 matches the reference value', () => {
  assert.strictEqual(fsio.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});
test('scan filter skips heavy folders and honours options', () => {
  const f = fsio.makeFilter({});
  assert.strictEqual(f.path('retroarch.cfg'), true);
  assert.strictEqual(f.path('config/Snes9x/Snes9x.opt'), true);
  assert.strictEqual(f.path('autoconfig/xinput/pad.cfg'), false);
  assert.strictEqual(f.path('thumbnails/x/y.cfg'), false);
  assert.strictEqual(f.path('retroarch.exe'), false);
  assert.strictEqual(fsio.makeFilter({ autoconfig: true }).path('autoconfig/xinput/pad.cfg'), true);
  assert.strictEqual(fsio.makeFilter({ cheats: true }).path('cheats/Nintendo/game.cht'), true);
});

/* ---------------------------------------------------------------- backup & restore */
const bytesOf = (t) => new TextEncoder().encode(t);

test('zip round trip keeps paths, text and raw bytes', async () => {
  const raw = Uint8Array.of(0xef, 0xbb, 0xbf, 0x61, 0x20, 0x3d, 0x20, 0xff, 0x0d, 0x0a); // BOM + invalid UTF-8
  const zip = fsio.makeZip([
    { path: 'retroarch.cfg', text: 'a = "1"\r\n' },
    { path: 'config/Snes9x/Pok\u00e9mon (USA).cfg', text: '' },
    { path: 'config/raw.cfg', bytes: raw },
  ]);
  const res = await fsio.readZip(zip);
  assert.deepStrictEqual(res.files.map((f) => f.path), ['retroarch.cfg', 'config/Snes9x/Pok\u00e9mon (USA).cfg', 'config/raw.cfg']);
  assert.strictEqual(fsio.decodeText(res.files[0].bytes), 'a = "1"\r\n');
  assert.strictEqual(res.files[1].bytes.length, 0);
  assert.deepStrictEqual(Array.from(res.files[2].bytes), Array.from(raw));
  assert.deepStrictEqual(res.rejected, []);
});

test('readZip reads deflated zips made by other tools', async () => {
  const zlib = require('zlib');
  const name = bytesOf('RetroArch/retroarch.cfg');
  const data = bytesOf('video_vsync = "true"\n'.repeat(40));
  const packed = new Uint8Array(zlib.deflateRawSync(data));
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true); local.setUint16(8, 8, true);
  local.setUint32(14, fsio.crc32(data), true); local.setUint32(18, packed.length, true); local.setUint32(22, data.length, true);
  local.setUint16(26, name.length, true);
  const cd = new DataView(new ArrayBuffer(46));
  cd.setUint32(0, 0x02014b50, true); cd.setUint16(10, 8, true);
  cd.setUint32(16, fsio.crc32(data), true); cd.setUint32(20, packed.length, true); cd.setUint32(24, data.length, true);
  cd.setUint16(28, name.length, true);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true);
  end.setUint32(12, 46 + name.length, true); end.setUint32(16, 30 + name.length + packed.length, true);
  const res = await fsio.readZip(new Blob([local.buffer, name, packed, cd.buffer, name, end.buffer]));
  assert.strictEqual(res.files.length, 1);
  assert.strictEqual(res.files[0].path, 'RetroArch/retroarch.cfg');
  assert.strictEqual(fsio.decodeText(res.files[0].bytes), 'video_vsync = "true"\n'.repeat(40));
});

test('readZip rejects non-zips and catches corruption', async () => {
  await assert.rejects(fsio.readZip(new Blob(['just some text, long enough to scan for a header'])), /not a \.zip/);
  const good = new Uint8Array(await fsio.makeZip([{ path: 'a.cfg', text: 'x = "1"\n' }]).arrayBuffer());
  good[30 + 5 + 1] ^= 0xff; // flip a data byte: the checksum no longer matches
  await assert.rejects(fsio.readZip(new Blob([good])), /damaged/);
});

test('zip paths that try to leave the folder are refused', () => {
  assert.strictEqual(fsio.safeZipPath('config/Snes9x/Snes9x.cfg'), 'config/Snes9x/Snes9x.cfg');
  assert.strictEqual(fsio.safeZipPath('config\\\\Snes9x\\\\Snes9x.cfg'.replace(/\\\\/g, '\\')), 'config/Snes9x/Snes9x.cfg');
  assert.strictEqual(fsio.safeZipPath('./retroarch.cfg'), 'retroarch.cfg');
  assert.strictEqual(fsio.safeZipPath('/retroarch.cfg'), 'retroarch.cfg');
  assert.strictEqual(fsio.safeZipPath('../retroarch.cfg'), null);
  assert.strictEqual(fsio.safeZipPath('config/../../x.cfg'), null);
  assert.strictEqual(fsio.safeZipPath('C:/Windows/x.cfg'), null);
  assert.strictEqual(fsio.safeZipPath(''), null);
});

test('backup filter widens the scan but still skips heavy folders', () => {
  const f = fsio.makeBackupFilter();
  const ok = (p) => { const parts = p.split('/'); return parts.slice(0, -1).every(f.dir) && f.file(parts[parts.length - 1]); };
  assert.strictEqual(ok('retroarch.cfg'), true);
  assert.strictEqual(ok('autoconfig/xinput/pad.cfg'), true);
  assert.strictEqual(ok('playlists/Nintendo - SNES.lpl'), true);
  assert.strictEqual(ok('content_history.lpl'), true);
  assert.strictEqual(ok('cheats/Nintendo/game.cht'), true);
  assert.strictEqual(ok('shaders_slang/crt/crt-royale.slangp'), false);
  assert.strictEqual(ok('thumbnails/x/y.cfg'), false);
  assert.strictEqual(ok('editor-backups/retroarch-backup.zip'), false);
  assert.strictEqual(fsio.makeFilter({ everything: true }).path('saves/game.srm'), false);
});

test('backup entries are the loaded originals, not the edits, and skip new files', async () => {
  store.load([{ path: 'retroarch.cfg', text: 'a = "1"\nb = "2"\n' }, { path: 'config/X/X.cfg', text: 'a = "9"\n' }], 'list', null, 't');
  const main = store.byPath('retroarch.cfg');
  store.transact('edit', (tx) => { tx.touch(main); cfg.set(main.doc, 'a', '5'); });
  store.createFile('config/X/New.cfg', 'n = "1"\n');
  const all = await backup.entriesFor(store.files);
  assert.deepStrictEqual(all.map((e) => e.path).sort(), ['config/X/X.cfg', 'retroarch.cfg']);
  assert.strictEqual(fsio.decodeText(all.find((e) => e.path === 'retroarch.cfg').bytes), 'a = "1"\nb = "2"\n');
  const changed = await backup.entriesFor(store.dirtyFiles());
  assert.deepStrictEqual(changed.map((e) => e.path), ['retroarch.cfg']);
});

test('restore stages differing files, recreates missing ones, and is undoable', async () => {
  store.load([
    { path: 'retroarch.cfg', text: 'a = "1"\nb = "2"\n' },
    { path: 'config/X/X.cfg', text: 'a = "9"\n' },
  ], 'list', null, 't');
  const plan = await backup.plan([
    { path: 'retroarch.cfg', bytes: bytesOf('# old\na = "0"\n') },
    { path: 'config/X/X.cfg', bytes: bytesOf('a = "9"\n') },
    { path: 'config/X/Gone.cfg', bytes: bytesOf('g = "1"\n') },
    { path: 'playlists/SNES.lpl', bytes: bytesOf('{}') },
  ]);
  assert.strictEqual(plan.total, 4);
  assert.deepStrictEqual(plan.change.map((c) => c.path), ['retroarch.cfg']);
  assert.deepStrictEqual(plan.create.map((c) => c.path), ['config/X/Gone.cfg']);
  assert.strictEqual(plan.same, 1);
  assert.deepStrictEqual(plan.unsupported, ['playlists/SNES.lpl']);
  assert.strictEqual(backup.apply(plan), 2);
  assert.strictEqual(store.byPath('retroarch.cfg').text, '# old\na = "0"\n');
  assert.strictEqual(store.byPath('retroarch.cfg').dirty, true);
  assert.strictEqual(store.byPath('config/X/Gone.cfg').isNew, true);
  assert.strictEqual(store.byPath('config/X/X.cfg').dirty, false);
  store.undo();
  assert.strictEqual(store.byPath('retroarch.cfg').text, 'a = "1"\nb = "2"\n');
  assert.strictEqual(store.byPath('retroarch.cfg').dirty, false);
});

test('restore un-deletes a file and drops a wrapping top-level folder', async () => {
  store.load([{ path: 'retroarch.cfg', text: 'a = "1"\n' }, { path: 'config/X/X.cfg', text: 'a = "9"\n' }], 'list', null, 't');
  const x = store.byPath('config/X/X.cfg');
  store.transact('delete', (tx) => { tx.touch(x); x.deleted = true; });
  const plan = await backup.plan([
    { path: 'RetroArch-Win64/retroarch.cfg', bytes: bytesOf('a = "1"\n') },
    { path: 'RetroArch-Win64/config/X/X.cfg', bytes: bytesOf('a = "9"\n') },
  ]);
  assert.deepStrictEqual(plan.change.map((c) => c.path), ['config/X/X.cfg']);
  assert.strictEqual(plan.same, 1);
  backup.apply(plan);
  assert.strictEqual(x.deleted, false);
  assert.strictEqual(x.dirty, false);
});

test('backup file names sort by time', () => {
  assert.strictEqual(backup.zipName('backup', new Date(2026, 11, 27, 9, 5, 3)), 'retroarch-backup-20261227-090503.zip');
});

/* ---------------------------------------------------------------- task pages */
const TASK_FILES = [
  { path: 'retroarch.cfg', text: 'video_vsync = "true"\naudio_latency = "64"\ninput_player1_a = "x"\ninput_player1_a_btn = "1"\ninput_player1_joypad_index = "0"\n' },
  { path: 'config/Snes9x/Snes9x.cfg', text: 'audio_latency = "48"\n' },
  { path: 'config/Snes9x/Star Fox.cfg', text: 'audio_latency = "32"\nrun_ahead_enabled = "true"\n' },
  { path: 'config/Snes9x/Snes9x.opt', text: 'snes9x_region = "auto"\nsnes9x_audio_filter = "on"\n' },
  { path: 'config/mGBA/mGBA.opt', text: 'mgba_frameskip = "0"\nmgba_gb_region = "auto"\n' },
];
const fakeStorage = () => {
  const data = {};
  globalThis.localStorage = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } };
  pages._reset();
  return data;
};
const rowsOf = (sec) => sec.rows.map((r) => (r.file ? r.file.name : '?') + ':' + r.key);

test('page patterns: words match anywhere, * fits the whole key, ! leaves keys out', () => {
  const t = pages.compilePattern('Resolution input_player1_*_btn !audio');
  assert.strictEqual(t('beetle_psx_hw_internal_resolution'), true);
  assert.strictEqual(t('input_player1_a_btn'), true);
  assert.strictEqual(t('input_player2_a_btn'), false);
  assert.strictEqual(t('audio_resolution'), false);
  assert.strictEqual(pages.compilePattern('!*_btn')('input_a'), true);
  assert.strictEqual(pages.compilePattern('!*_btn')('input_a_btn'), false);
  assert.strictEqual(pages.compilePattern('a.b')('axb'), false);
  assert.strictEqual(pages.compilePattern('   ')('anything'), false);
});

test('built-in pages are well formed', () => {
  const ids = pages.builtin.map((p) => p.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  for (const p of pages.builtin) {
    assert.ok(p.builtin && p.title && p.desc && p.sections.length, p.id);
    for (const s of p.sections) {
      assert.ok(s.title && s.items.length, p.id + ' / ' + s.title);
      for (const it of s.items) assert.ok(it.key || it.match, p.id + ' / ' + s.title);
    }
  }
});

test('a page resolves against the file it is pointed at, including what that file inherits', () => {
  store.load(TASK_FILES, 'list', null, 't');
  const page = pages.normalizePage({ title: 'T', sections: [
    { title: 'A', items: ['audio_latency', 'video_vsync', 'not_a_real_key'] },
    { title: 'B', items: [{ match: 'input_player1_* !*_index' }, 'audio_latency'] },
  ] });
  const main = store.mainFile(), fox = store.byPath('config/Snes9x/Star Fox.cfg');
  let secs = pages.resolve(page, main);
  assert.deepStrictEqual(rowsOf(secs[0]), ['retroarch.cfg:audio_latency', 'retroarch.cfg:video_vsync', 'retroarch.cfg:not_a_real_key']);
  assert.deepStrictEqual(rowsOf(secs[1]), ['retroarch.cfg:input_player1_a', 'retroarch.cfg:input_player1_a_btn']); // audio_latency only once per page
  assert.strictEqual(pages.look(main, 'not_a_real_key').state, 'absent');

  secs = pages.resolve(page, fox);
  assert.deepStrictEqual(rowsOf(secs[1]), ['Star Fox.cfg:input_player1_a', 'Star Fox.cfg:input_player1_a_btn']); // found through the parents
  const lat = pages.look(fox, 'audio_latency'), vs = pages.look(fox, 'video_vsync');
  assert.deepStrictEqual([lat.state, lat.value, lat.inherited.file.name, lat.inherited.value], ['set', '32', 'Snes9x.cfg', '48']);
  assert.deepStrictEqual([vs.state, vs.value, vs.inherited.file.name], ['inherited', 'true', 'retroarch.cfg']);
  assert.strictEqual(pages.needsTarget(page), true);
});

test('rules can gather across files, and pinned settings stay with their file', () => {
  store.load(TASK_FILES, 'list', null, 't');
  const page = pages.normalizePage({ title: 'T', sections: [{ title: 'A', items: [
    { match: 'region filter !audio', across: ['core-options', 'game-options'] },
    { key: 'mgba_frameskip', file: 'config/mGBA/mGBA.opt' },
    { key: 'x', file: 'RetroArch/config/mGBA/mGBA.opt' },   // pinned while a higher folder was open
    { key: 'y', file: 'config/Gone/Gone.opt' },
  ] }] });
  const sec = pages.resolve(page, null)[0];
  assert.deepStrictEqual(rowsOf(sec), ['mGBA.opt:mgba_gb_region', 'Snes9x.opt:snes9x_region', 'mGBA.opt:mgba_frameskip', 'mGBA.opt:x', '?:y']);
  assert.deepStrictEqual(sec.rows.map((r) => r.origin), ['across', 'across', 'pinned', 'pinned', 'pinned']);
  assert.strictEqual(sec.rows[4].path, 'config/Gone/Gone.opt');
  assert.strictEqual(pages.needsTarget(page), false);
});

test('overriders are the configs layered on top of a file', () => {
  store.load(TASK_FILES, 'list', null, 't');
  const names = (f) => pages.overriders(f).map((o) => o.name);
  assert.deepStrictEqual(names(store.mainFile()), ['Snes9x.cfg', 'Star Fox.cfg']);
  assert.deepStrictEqual(names(store.byPath('config/Snes9x/Snes9x.cfg')), ['Star Fox.cfg']);
  assert.deepStrictEqual(names(store.byPath('config/Snes9x/Star Fox.cfg')), []);
  assert.deepStrictEqual(names(store.byPath('config/mGBA/mGBA.opt')), []);
});

test('page data from outside is cleaned up', () => {
  assert.strictEqual(pages.normalizePage({ title: '   ' }), null);
  assert.strictEqual(pages.normalizePage('nope'), null);
  const p = pages.normalizePage({ title: '  My\n page ', desc: 5, extra: 1, sections: [
    { title: '', collapsed: 'yes', items: ['ok', { key: 'a b=c' }, { key: '' }, { key: 'k', file: '\\x\\y.cfg' }, { match: ' ' }, { match: 'm', across: ['bogus'] },
      { match: 'm', across: ['remap', 'remap', 'bogus'] }, 7, null] },
    'junk',
  ] });
  assert.deepStrictEqual(p, { id: '', title: 'My page', desc: '', sections: [{ title: 'Settings', items: [
    { key: 'ok' }, { key: 'abc' }, { key: 'k', file: 'x/y.cfg' }, { match: 'm', across: ['remap'] },
  ] }] });
});

test('your own pages: create, add without duplicates, copy, and survive a reload', () => {
  const data = fakeStorage();
  const page = pages.create('Handheld', 'for the deck');
  assert.strictEqual(pages.addItems(page, 'Screen', ['video_vsync', { key: 'video_vsync' }, { key: 'a', file: 'x.opt' }]), 2);
  assert.strictEqual(pages.addItems(page, 'Other', ['video_vsync', { key: 'a', file: 'X.OPT' }, { match: 'm' }]), 1);
  assert.deepStrictEqual(page.sections.map((s) => [s.title, s.items.length]), [['Screen', 2], ['Other', 1]]);
  assert.strictEqual(pages.create('Handheld').title, 'Handheld 2');
  const mine = pages.copy(pages.builtin[0]);
  assert.strictEqual(mine.title, 'My input lag');
  assert.ok(!mine.builtin && mine.id !== pages.builtin[0].id);
  mine.sections[0].items.length = 0;
  assert.ok(pages.builtin[0].sections[0].items.length > 0); // the copy does not share data with the original

  pages._reset(); // as if the tab was reloaded
  assert.ok(data[pages.STORE_KEY]);
  assert.deepStrictEqual(pages.custom().map((p) => p.title), ['Handheld', 'Handheld 2', 'My input lag']);
  assert.deepStrictEqual(pages.get(page.id).sections[0].items, [{ key: 'video_vsync' }, { key: 'a', file: 'x.opt' }]);
  assert.strictEqual(pages.remove(page.id), true);
  pages._reset();
  assert.strictEqual(pages.get(page.id), null);
  delete globalThis.localStorage;
  pages._reset();
});

test('pages export and import; other files are refused', () => {
  fakeStorage();
  const page = pages.create('Share me');
  pages.addItems(page, 'S', ['audio_latency', { match: 'x*', across: ['remap'] }]);
  const text = pages.exportJSON([page]);
  const back = pages.importJSON(text);
  assert.strictEqual(back.length, 1);
  assert.strictEqual(back[0].title, 'Share me 2');
  assert.notStrictEqual(back[0].id, page.id);
  assert.deepStrictEqual(back[0].sections, page.sections);
  assert.throws(() => pages.importJSON('not json'), /not valid JSON/);
  assert.throws(() => pages.importJSON('{"pages":[]}'), /does not contain task pages/);
  assert.throws(() => pages.importJSON('{"kind":"task-pages","pages":[{"title":""}]}'), /no usable pages/);
  delete globalThis.localStorage;
  pages._reset();
});

test('without browser storage, pages still work for the session', () => {
  pages._reset();
  const page = pages.create('Temp');
  assert.strictEqual(pages.save(), false);
  assert.strictEqual(pages.get(page.id), page);
  pages._reset();
});

/* ----------------------------------------------------------- android sync */
const sync = require(path.join(__dirname, '..', 'tools', 'android-sync.js'));

test('android sync: quotes names for the device shell', () => {
  assert.strictEqual(sync.sh('/sdcard/RetroArch/config'), "'/sdcard/RetroArch/config'");
  assert.strictEqual(sync.sh("Bob's Game (USA) [!].cfg"), "'Bob'\\''s Game (USA) [!].cfg'");
  assert.strictEqual(sync.sh('a; rm -rf $HOME `x`'), "'a; rm -rf $HOME `x`'");
});

test('android sync: reads the adb device list', () => {
  const text = 'List of devices attached\r\nABC123\tdevice\r\nemulator-5554\toffline\nXYZ\tunauthorized\n\n';
  assert.deepStrictEqual(sync.parseDevices(text), [
    { serial: 'ABC123', state: 'device' }, { serial: 'emulator-5554', state: 'offline' }, { serial: 'XYZ', state: 'unauthorized' }]);
  assert.deepStrictEqual(sync.parseDevices('List of devices attached\n\n'), []);
  assert.deepStrictEqual(sync.parseDevices('* daemon started successfully\nList of devices attached\nA1 device product:x model:y\n'), []);
});

test('android sync: finds folder settings in retroarch.cfg', () => {
  const text = 'video_vsync = "true"\r\nrgui_config_directory = "/storage/emulated/0/RetroArch/config"\r\n' +
    'input_remapping_directory = default\nxrgui_config_directory = "/wrong"\nempty_one = ""\n';
  assert.strictEqual(sync.readSetting(text, 'rgui_config_directory'), '/storage/emulated/0/RetroArch/config');
  assert.strictEqual(sync.readSetting(text, 'input_remapping_directory'), 'default');
  assert.strictEqual(sync.readSetting(text, 'empty_one'), '');
  assert.strictEqual(sync.readSetting(text, 'not_there'), '');
  assert.strictEqual(sync.usableDir('default'), false);
  assert.strictEqual(sync.usableDir(''), false);
  assert.strictEqual(sync.usableDir(':/config'), false);
  assert.strictEqual(sync.usableDir('/sdcard/RetroArch/config'), true);
});

test('android sync: /sdcard and /storage/emulated/0 are the same place', () => {
  assert.strictEqual(sync.isInside('/sdcard/RetroArch/config/remaps', '/storage/emulated/0/RetroArch/config/'), true);
  assert.strictEqual(sync.isInside('/storage/emulated/0/RetroArch/config', '/sdcard/RetroArch/config'), true);
  assert.strictEqual(sync.isInside('/storage/emulated/0/RetroArch/config-old', '/sdcard/RetroArch/config'), false);
  assert.strictEqual(sync.isInside('/storage/0123-4567/remaps', '/sdcard/RetroArch/config'), false);
});

test('android sync: works out what changed since the pull', () => {
  const recorded = { 'retroarch.cfg': { sha256: 'a' }, 'config/x.opt': { sha256: 'b' }, 'config/gone.rmp': { sha256: 'c' } };
  const local = { 'retroarch.cfg': 'a2', 'config/x.opt': 'b', 'config/New/new.cfg': 'd' };
  assert.deepStrictEqual(sync.compare(recorded, local),
    { changed: ['retroarch.cfg'], added: ['config/New/new.cfg'], deleted: ['config/gone.rmp'] });
  assert.deepStrictEqual(sync.compare({}, {}), { changed: [], added: [], deleted: [] });
});

test('android sync: maps a local file to its place on the device', () => {
  const mounts = [{ local: 'retroarch.cfg', device: '/sdcard/Android/data/pkg/files/retroarch.cfg', file: true },
    { local: 'config', device: '/sdcard/RetroArch/config' }];
  assert.strictEqual(sync.devicePath(mounts, 'retroarch.cfg'), '/sdcard/Android/data/pkg/files/retroarch.cfg');
  assert.strictEqual(sync.devicePath(mounts, 'config/Snes9x/Snes9x.cfg'), '/sdcard/RetroArch/config/Snes9x/Snes9x.cfg');
  assert.strictEqual(sync.devicePath(mounts, 'configs/x.cfg'), null);
  assert.strictEqual(sync.devicePath(mounts, 'notes.txt'), null);
  assert.strictEqual(sync.isPrivate('config/editor-backups/2026/retroarch.cfg'), true);
  assert.strictEqual(sync.isPrivate('.android-sync/manifest.json'), true);
  assert.strictEqual(sync.isPrivate('config/Snes9x/Snes9x.cfg'), false);
});

test('android sync: skips names Windows cannot store, and reads its arguments', () => {
  assert.strictEqual(sync.storable('config/Core/Game: Subtitle.cfg', 'win32'), false);
  assert.strictEqual(sync.storable('config/Core/What?.cfg', 'win32'), false);
  assert.strictEqual(sync.storable('config/Core/Game (USA).cfg', 'win32'), true);
  assert.strictEqual(sync.storable('config/Core/Game: Subtitle.cfg', 'linux'), true);
  const o = sync.parseArgs(['push', 'my folder', '--force', '--serial', 'ABC']);
  assert.deepStrictEqual([o.command, o.folder, o.force, o.serial], ['push', 'my folder', true, 'ABC']);
  assert.strictEqual(sync.parseArgs(['pull']).folder, 'retroarch-android');
  assert.strictEqual(sync.parseArgs([]).command, 'help');
  assert.throws(() => sync.parseArgs(['pull', '--serial']), /needs a value/);
  assert.throws(() => sync.parseArgs(['pull', '--nope']), /Unknown option/);
});

/* ------------------------------------------------------- device over USB */
const FakeAdbd = require('./fake-adbd.js');
const adb = globalThis.RA.adb;
const nodeCrypto = require('crypto');
let adbKey = null; // one key for the whole run: generating RSA keys is slow
async function testKey() { return adbKey || (adbKey = await adb._.generateKey()); }
async function plugIn(fake, opts) {
  const dev = await adb.connect(fake.usb, Object.assign({ key: await testKey() }, opts || {}));
  return { dev, root: await adb.openRetroArch(dev) };
}
const MAIN = '/storage/emulated/0/Android/data/com.retroarch.aarch64/files/retroarch.cfg';
const RDIR = '/storage/emulated/0/RetroArch';

test('adb: packet headers round trip and bad ones are rejected', () => {
  const data = new TextEncoder().encode('host::\0');
  const h = adb._.packHeader(0x4e584e43, 0x01000001, 4096, data);
  assert.strictEqual(h.length, 24);
  assert.deepStrictEqual(adb._.unpackHeader(h), { cmd: 0x4e584e43, arg0: 0x01000001, arg1: 4096, length: 7 });
  assert.strictEqual(new DataView(h.buffer).getUint32(16, true), adb._.checksum(data));
  const bad = h.slice(); bad[20] ^= 1;
  assert.strictEqual(adb._.unpackHeader(bad), null);
  assert.strictEqual(adb._.unpackHeader(h.subarray(0, 23)), null);
  assert.strictEqual(adb._.unpackHeader(new Uint8Array(0)), null);
});

test('adb: signs the way adb does, and writes the public key in Android\'s layout', async () => {
  const pair = await nodeCrypto.webcrypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-1' }, true, ['sign', 'verify']);
  const jwk = await nodeCrypto.webcrypto.subtle.exportKey('jwk', pair.privateKey);
  const key = { n: jwk.n, e: jwk.e, d: jwk.d };
  const priv = nodeCrypto.createPrivateKey({ key: jwk, format: 'jwk' });

  // adb treats the 20-byte token as a SHA-1 digest and signs it with PKCS#1 v1.5.
  const token = nodeCrypto.randomBytes(20);
  const digestInfo = Buffer.from('3021300906052b0e03021a05000414', 'hex');
  const want = nodeCrypto.privateEncrypt({ key: priv, padding: nodeCrypto.constants.RSA_PKCS1_PADDING }, Buffer.concat([digestInfo, token]));
  assert.strictEqual(Buffer.from(adb._.signToken(key, new Uint8Array(token))).toString('hex'), want.toString('hex'));

  const mine = Buffer.from(adb._.publicKeyBlob(key, 'me@here')).toString('latin1');
  assert.ok(mine.endsWith(' me@here\0'));
  assert.strictEqual(Buffer.from(mine.split(' ')[0], 'base64').length, 524);

  // Where adb is installed, compare with the key adb itself derives from the same private key.
  let adbPath = null;
  try { adbPath = sync.findAdb(); } catch (e) { /* not installed: the layout check above still ran */ }
  if (adbPath) {
    const dir = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'ra-key-'));
    try {
      const pem = path.join(dir, 'key.pem');
      require('fs').writeFileSync(pem, priv.export({ type: 'pkcs8', format: 'pem' }));
      const out = require('child_process').execFileSync(adbPath, ['pubkey', pem], { encoding: 'utf8' });
      assert.strictEqual(mine.split(' ')[0], out.trim().split(/\s+/)[0]);
    } finally { require('fs').rmSync(dir, { recursive: true, force: true }); }
  }
});

test('adb: a new key is offered once; after that the device knows this browser', async () => {
  const fake = FakeAdbd.handheld();
  let asked = 0;
  const first = await adb.connect(fake.usb, { key: await testKey(), onAuthorize: () => asked++ });
  assert.strictEqual(asked, 1);
  assert.deepStrictEqual(fake.offered, ['retroarch-config-editor@browser']);
  assert.strictEqual(fake.badKeyBlobs, 0);
  assert.strictEqual(first.model, 'AIR X');
  assert.strictEqual(first.serial, 'FAKE0001');
  assert.strictEqual(fake.usb.claimed, 1, 'the debugging interface, not the MTP one');
  await first.close();
  assert.strictEqual(fake.usb.opened, false);

  fake.replug();
  const second = await adb.connect(fake.usb, { key: await testKey(), onAuthorize: () => asked++ });
  assert.strictEqual(asked, 1, 'no second prompt');
  assert.strictEqual(fake.offered.length, 1);
  await second.close();
  assert.deepStrictEqual(fake.log.errors, []);
});

test('adb: says so when another program holds the connection, and a refused prompt can be cancelled', async () => {
  const held = FakeAdbd.handheld({ busy: true });
  await assert.rejects(adb.connect(held.usb, { key: await testKey() }), (e) => e.code === 'busy' && /adb kill-server/.test(e.message));
  assert.strictEqual(held.usb.opened, false);

  const none = FakeAdbd.handheld();
  none.usb.configurations[0].interfaces.pop();
  await assert.rejects(adb.connect(none.usb, { key: await testKey() }), (e) => e.code === 'no-interface');

  const stubborn = FakeAdbd.handheld({ acceptNewKeys: false });
  let transport = null, asked = false;
  const pending = adb.connect(stubborn.usb, { key: await testKey(), onTransport: (t) => { transport = t; }, onAuthorize: () => { asked = true; } });
  for (let i = 0; i < 50 && !asked; i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(asked, 'waiting on the device\'s prompt');
  await transport.close();
  await assert.rejects(pending, (e) => e.code === 'handshake');
});

test('adb: the device opens like a RetroArch folder', async () => {
  const fake = FakeAdbd.handheld();
  const { dev, root } = await plugIn(fake);
  assert.strictEqual(dev.pkg, 'com.retroarch.aarch64');
  assert.deepStrictEqual(dev.places, { main: MAIN, config: RDIR + '/config', base: RDIR });
  assert.strictEqual(root.kind, 'directory');
  assert.strictEqual(root.name, 'AIR X');
  const top = [];
  for await (const [name, h] of root.entries()) top.push(name + (h.kind === 'directory' ? '/' : ''));
  assert.deepStrictEqual(top.sort(), ['config/', 'retroarch.cfg', 'saves/', 'system/']);

  const res = await fsio.scanDirectory(root, fsio.DEFAULT_OPTIONS);
  assert.deepStrictEqual(res.failed, []);
  assert.deepStrictEqual(res.files.map((f) => f.path).sort(), [
    "config/mGBA/Bob's Game (USA) [!].cfg", 'config/Snes9x/Snes9x.opt', 'config/global.slangp', 'config/mGBA/mGBA.opt',
    'config/remaps/Snes9x/Snes9x.rmp', 'retroarch.cfg'].sort());
  const main = res.files.find((f) => f.path === 'retroarch.cfg');
  assert.ok(main.text.startsWith('video_vsync = "true"'), 'the real one from Android/data, not the stale copy beside config/');
  assert.strictEqual(main.lastModified, fake.get(MAIN).mtime * 1000);

  store.load(res.files, 'dir', root, 'AIR X');
  assert.strictEqual(store.mainFile().path, 'retroarch.cfg');
  assert.strictEqual(store.byPath('config/Snes9x/Snes9x.opt').kind, 'core-options');
  assert.strictEqual(store.byPath("config/mGBA/Bob's Game (USA) [!].cfg").kind, 'content-override');
  assert.strictEqual(store.byPath('config/remaps/Snes9x/Snes9x.rmp').kind, 'remap');
  store.load([], null, null, '');
  await dev.close();
  assert.deepStrictEqual(fake.log.errors, []);
});

test('adb: saving writes in place, so RetroArch still owns its config', async () => {
  const fake = FakeAdbd.handheld();
  const { dev, root } = await plugIn(fake);
  const before = fake.get(MAIN).mtime;
  const info = await fsio.writeFile(root, 'retroarch.cfg', 'video_vsync = "false"\n');
  assert.strictEqual(fake.text(MAIN), 'video_vsync = "false"\n');
  assert.strictEqual(fake.get(MAIN).owner, 'app', 'not recreated as the shell user');
  assert.ok(fake.get(MAIN).mtime > before);
  assert.strictEqual(info.lastModified, fake.get(MAIN).mtime * 1000);
  assert.strictEqual(fake.get(adb._.TMP_FILE), null, 'scratch file removed');
  assert.deepStrictEqual(fake.log.sends, [adb._.TMP_FILE], 'never sent straight to the target');
  assert.strictEqual(await fsio.statFile(info.handle), info.lastModified);

  // A new override in a folder that does not exist yet, with an awkward name.
  await fsio.writeFile(root, "config/New Core (v2)/It's a Game [!].cfg", 'video_scale_integer = "true"\n');
  assert.strictEqual(fake.text(RDIR + "/config/New Core (v2)/It's a Game [!].cfg"), 'video_scale_integer = "true"\n');
  // The .bak copy the editor keeps beside a file, and a deletion.
  await fsio.writeFile(root, 'config/Snes9x/Snes9x.opt.bak', 'old');
  assert.strictEqual(fake.text(RDIR + '/config/Snes9x/Snes9x.opt.bak'), 'old');
  await fsio.removeFile(root, 'config/Snes9x/Snes9x.opt');
  assert.strictEqual(fake.get(RDIR + '/config/Snes9x/Snes9x.opt'), null);
  await fsio.writeFile(root, 'retroarch.cfg.bak', 'x');
  assert.strictEqual(fake.text(RDIR + '/retroarch.cfg.bak'), 'x', 'top-level extras go in the RetroArch folder');

  assert.strictEqual(await fsio.readPath(root, 'config/nope/missing.cfg'), null);
  await assert.rejects(root.getFileHandle('missing.cfg'), (e) => e.name === 'NotFoundError');
  await assert.rejects(root.getDirectoryHandle('missing'), (e) => e.name === 'NotFoundError');
  await assert.rejects(root.getFileHandle('a/b'), TypeError);
  await dev.close();
  assert.deepStrictEqual(fake.log.errors, []);
});

test('adb: backups survive the trip byte for byte, across chunk and packet boundaries', async () => {
  for (const opts of [{}, { maxPayload: 4096, zlpAfterFull: true }]) {
    const fake = FakeAdbd.handheld(opts);
    const { dev, root } = await plugIn(fake);
    // One size picked so that the whole request exactly fills its last USB packet.
    const exact = 2048 - 24 - (adb._.TMP_FILE + ',33188').length;
    for (const size of [0, 1, 511, 512, 1024, exact, 4096, 65536, 65537, 200000]) {
      const bytes = new Uint8Array(size);
      for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 8)) & 0xff;
      const name = 'editor-backups/backup-' + size + '.zip';
      await fsio.writeFile(root, name, bytes);
      assert.deepStrictEqual(Buffer.from(fake.get(RDIR + '/' + name).data), Buffer.from(bytes), 'written, ' + size);
      const back = await fsio.readPath(root, name);
      assert.deepStrictEqual(Buffer.from(back.bytes), Buffer.from(bytes), 'read back, ' + size);
    }
    const listed = await fsio.listDir(root, 'editor-backups');
    assert.strictEqual(listed.length, 10);
    assert.strictEqual(listed.find((f) => f.name === 'backup-200000.zip').size, 200000);
    assert.ok(fake.log.fullFromHost > 0);
    assert.strictEqual(fake.log.emptyFromHost, fake.log.fullFromHost, 'an empty transfer after every one that filled its last packet');
    await dev.close();
    assert.deepStrictEqual(fake.log.errors, []);
  }
});

test('adb: many reads at once come back whole and in order', async () => {
  const fake = FakeAdbd.handheld({ maxPayload: 4096 });
  for (let i = 0; i < 40; i++) fake.put(RDIR + '/config/Core ' + i + '/Core ' + i + '.opt', ('key_' + i + ' = "' + 'v'.repeat(i * 300) + '"\n'), 'media');
  const { dev, root } = await plugIn(fake);
  const res = await fsio.scanDirectory(root, fsio.DEFAULT_OPTIONS);
  assert.deepStrictEqual(res.failed, []);
  assert.strictEqual(res.files.length, 46);
  for (let i = 0; i < 40; i++) {
    const f = res.files.find((x) => x.path === 'config/Core ' + i + '/Core ' + i + '.opt');
    assert.strictEqual(f.text, 'key_' + i + ' = "' + 'v'.repeat(i * 300) + '"\n');
  }
  await dev.close();
  assert.deepStrictEqual(fake.log.errors, []);
});

test('adb: a refused write is reported, and the connection carries on', async () => {
  const fake = FakeAdbd.handheld();
  const { dev, root } = await plugIn(fake);
  fake.readOnly.add(RDIR + '/config/mGBA/mGBA.opt');
  await assert.rejects(fsio.writeFile(root, 'config/mGBA/mGBA.opt', 'x = "1"\n'), /would not write .*mGBA\.opt.*Permission denied/);
  assert.strictEqual(fake.text(RDIR + '/config/mGBA/mGBA.opt'), 'mgba_solar_sensor_level = "0"\n');
  assert.strictEqual(fake.get(adb._.TMP_FILE), null);
  // A failed read ends the device's file stream; the next request must open a new one.
  await assert.rejects(dev.read(RDIR + '/config/none.cfg'), /No such file/);
  assert.strictEqual(new TextDecoder().decode(await dev.read(MAIN)).split('\n')[0], 'video_vsync = "true"');
  fake.readOnly.add('/data/local/tmp/.retroarch-config-editor.tmp');
  await assert.rejects(fsio.writeFile(root, 'retroarch.cfg', 'y = "2"\n'), /Permission denied/);
  fake.readOnly.clear();
  await fsio.writeFile(root, 'retroarch.cfg', 'y = "2"\n');
  assert.strictEqual(fake.text(MAIN), 'y = "2"\n');
  await dev.close();
});

test('adb: knows when RetroArch is running, and survives the cable being pulled', async () => {
  const fake = FakeAdbd.handheld();
  const { dev, root } = await plugIn(fake);
  assert.strictEqual(await dev.retroarchRunning(), false);
  fake.running.add('com.retroarch.aarch64');
  assert.strictEqual(await dev.retroarchRunning(), true);

  let closed = 0;
  dev.conn.onclose = () => closed++;
  fake.unplug();
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(closed, 1);
  assert.strictEqual(dev.connected, false);
  await assert.rejects(fsio.writeFile(root, 'retroarch.cfg', 'z = "3"\n'), /not connected/);
  await assert.rejects(dev.retroarchRunning(), /not connected/);

  // Plugged back in: the same folder handles work again, so unsaved edits can still be saved.
  fake.replug();
  await adb.connect(fake.usb, { key: await testKey(), into: dev });
  assert.strictEqual(dev.connected, true);
  await fsio.writeFile(root, 'retroarch.cfg', 'z = "3"\n');
  assert.strictEqual(fake.text(MAIN), 'z = "3"\n');
  await dev.close();
});

test('adb: copes with other layouts, and with no RetroArch at all', async () => {
  // Config folder somewhere of its own, remaps elsewhere, and the 32-bit package.
  const odd = new FakeAdbd();
  const main = '/storage/emulated/0/Android/data/com.retroarch.ra32/files/retroarch.cfg';
  odd.put(main, 'rgui_config_directory = "/sdcard/cfgs/"\ninput_remapping_directory = "/storage/0123-4567/remaps"\n');
  odd.put('/storage/emulated/0/cfgs/Snes9x/Snes9x.cfg', 'a = "1"\n', 'media');
  odd.put('/storage/0123-4567/remaps/Snes9x/Snes9x.rmp', 'b = "2"\n', 'media');
  odd.put('/storage/emulated/0/DCIM/photo.cfg', 'never = "listed"\n', 'media');
  const a = await plugIn(odd);
  assert.strictEqual(a.dev.pkg, 'com.retroarch.ra32');
  const res = await fsio.scanDirectory(a.root, fsio.DEFAULT_OPTIONS);
  assert.deepStrictEqual(res.files.map((f) => f.path).sort(), ['config/Snes9x/Snes9x.cfg', 'remaps/Snes9x/Snes9x.rmp', 'retroarch.cfg']);
  await fsio.writeFile(a.root, 'config/Snes9x/Snes9x.cfg', 'a = "9"\n');
  assert.strictEqual(odd.text('/storage/emulated/0/cfgs/Snes9x/Snes9x.cfg'), 'a = "9"\n');
  await a.dev.close();

  // A config folder at the top of storage must not make the whole of storage the root.
  const top = new FakeAdbd();
  top.put('/storage/emulated/0/Android/data/com.retroarch/files/retroarch.cfg', 'rgui_config_directory = "/storage/emulated/0/config"\n');
  top.put('/storage/emulated/0/config/x.cfg', 'c = "3"\n', 'media');
  top.put('/storage/emulated/0/DCIM/photo.cfg', 'never = "listed"\n', 'media');
  const b = await plugIn(top);
  const names = [];
  for await (const [name] of b.root.entries()) names.push(name);
  assert.deepStrictEqual(names.sort(), ['config', 'retroarch.cfg']);
  await b.dev.close();
  assert.strictEqual(adb._.isStorageRoot('/sdcard'), true);
  assert.strictEqual(adb._.isStorageRoot('/storage/0123-4567'), true);
  assert.strictEqual(adb._.isStorageRoot('/storage/emulated/0/RetroArch'), false);

  // Default folder when the setting is "default"; and no config folder yet.
  const fresh = new FakeAdbd({ secure: false });
  fresh.put('/storage/emulated/0/Android/data/com.retroarch/files/retroarch.cfg', 'rgui_config_directory = "default"\n');
  const c = await plugIn(fresh);
  assert.deepStrictEqual((await fsio.scanDirectory(c.root, fsio.DEFAULT_OPTIONS)).files.map((f) => f.path), ['retroarch.cfg']);
  await c.dev.close();

  const empty = new FakeAdbd();
  const dev = await adb.connect(empty.usb, { key: await testKey() });
  await assert.rejects(adb.openRetroArch(dev), (e) => e.code === 'no-retroarch');
  await dev.close();
});

(async () => {
  for (const t of queue) {
    try { await t.fn(); passed++; }
    catch (e) { failures.push(t.name + '\n    ' + String(e.message).split('\n').join('\n    ')); }
  }
  console.log(passed + ' passed, ' + failures.length + ' failed');
  for (const f of failures) console.log('\nFAIL: ' + f);
  process.exit(failures.length ? 1 : 0);
})();
