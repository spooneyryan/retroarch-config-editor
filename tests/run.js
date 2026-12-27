/* Logic tests for the parser, store and batch engine. Run with: node tests/run.js */
'use strict';
const path = require('path');
const assert = require('assert');

for (const f of ['parser', 'schema', 'store', 'fsio', 'batch']) require(path.join(__dirname, '..', 'js', f + '.js'));
const { cfg, store, batch, schema, diff, fsio } = globalThis.RA;

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; }
  catch (e) { failures.push(name + '\n    ' + String(e.message).split('\n').join('\n    ')); }
}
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

console.log(passed + ' passed, ' + failures.length + ' failed');
for (const f of failures) console.log('\nFAIL: ' + f);
process.exit(failures.length ? 1 : 0);
