/* Batch operations. Every operation is a pure function over a copy of a file's
 * document, so the preview and the applied result are computed by the same code. */
(function () {
  'use strict';
  const RA = (globalThis.RA = globalThis.RA || {});
  const cfg = RA.cfg;

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  // "*" matches anything, "?" one character. A pattern with no wildcard must match the whole key.
  function globToRegex(glob) {
    const src = String(glob).trim().split('').map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : escapeRe(ch))).join('');
    return new RegExp('^' + src + '$', 'i');
  }

  // Comma or whitespace separated list of globs -> predicate
  function keyMatcher(patterns) {
    const list = String(patterns || '').split(/[\s,]+/).filter(Boolean).map(globToRegex);
    if (!list.length) return null;
    return (key) => list.some((re) => re.test(key));
  }

  const isOverride = (file) => file.kind === 'core-override' || file.kind === 'content-override';

  const MODES = [
    ['upsert', 'Set everywhere (add where missing)'],
    ['existing', 'Only where the key already exists'],
    ['missing', 'Only where the key is missing'],
  ];

  function applyMode(doc, key, value, mode) {
    const present = cfg.has(doc, key);
    if (mode === 'existing' && !present) return;
    if (mode === 'missing' && present) return;
    cfg.set(doc, key, value);
  }

  const OPS = [
    {
      id: 'set',
      title: 'Set a value',
      desc: 'Set one setting to the same value across many files.',
      fields: [
        { name: 'key', type: 'key', label: 'Setting key', placeholder: 'video_shader_enable' },
        { name: 'value', type: 'value', label: 'Value', placeholder: 'true' },
        { name: 'mode', type: 'select', label: 'Where', options: MODES, value: 'upsert' },
      ],
      validate: (p) => (cfg.sanitizeKey(p.key) ? null : 'Enter a setting key.'),
      run(doc, p) { applyMode(doc, cfg.sanitizeKey(p.key), p.value, p.mode); },
    },
    {
      id: 'remove',
      title: 'Remove settings',
      desc: 'Delete settings by name. Wildcards work: input_player2_* removes every port 2 bind.',
      fields: [
        { name: 'pattern', type: 'key', label: 'Key or pattern', placeholder: 'video_shader_*', hint: 'Separate several with commas. * matches anything.' },
      ],
      validate: (p) => (keyMatcher(p.pattern) ? null : 'Enter a key or pattern.'),
      run(doc, p) { const match = keyMatcher(p.pattern); cfg.removeWhere(doc, (l) => match(l.key)); },
    },
    {
      id: 'rename',
      title: 'Rename a key',
      desc: 'Rename a setting, keeping its value. Files that already have the new key are left alone.',
      fields: [
        { name: 'from', type: 'key', label: 'Current key' },
        { name: 'to', type: 'text', label: 'New key' },
      ],
      validate: (p) => (cfg.sanitizeKey(p.from) && cfg.sanitizeKey(p.to) ? null : 'Enter both keys.'),
      run(doc, p) { cfg.rename(doc, cfg.sanitizeKey(p.from), p.to); },
    },
    {
      id: 'replace',
      title: 'Find and replace in values',
      desc: 'Rewrite part of many values at once, for example after moving your RetroArch or ROM folder.',
      fields: [
        { name: 'find', type: 'text', label: 'Find', placeholder: 'C:\\RetroArch-Win64' },
        { name: 'replace', type: 'text', label: 'Replace with', placeholder: 'D:\\Emulation\\RetroArch' },
        { name: 'keys', type: 'key', label: 'Only in keys (optional)', placeholder: '*_directory, *_path', hint: 'Leave empty to search every value.' },
        { name: 'regex', type: 'checkbox', label: 'Regular expression ($1 refers to capture groups)' },
        { name: 'matchCase', type: 'checkbox', label: 'Match case' },
      ],
      validate(p) {
        if (!p.find) return 'Enter the text to find.';
        if (p.regex) { try { new RegExp(p.find); } catch (e) { return 'Invalid regular expression: ' + e.message; } }
        return null;
      },
      run(doc, p) {
        const match = keyMatcher(p.keys);
        const re = new RegExp(p.regex ? p.find : escapeRe(p.find), p.matchCase ? 'g' : 'gi');
        const repl = p.replace || '';
        for (const l of cfg.entries(doc)) {
          if (match && !match(l.key)) continue;
          const next = p.regex ? l.value.replace(re, repl) : l.value.replace(re, () => repl);
          cfg.setLineValue(l, next);
        }
      },
    },
    {
      id: 'copy',
      title: 'Copy settings from a file',
      desc: 'Take settings from one file and apply them to the others.',
      fields: [
        { name: 'source', type: 'file', label: 'Copy from' },
        { name: 'keys', type: 'key', label: 'Which keys', placeholder: 'video_*, aspect_ratio_index', hint: 'Patterns separated by commas. * copies everything.' },
        { name: 'mode', type: 'select', label: 'Where', options: MODES, value: 'upsert' },
      ],
      validate(p, ctx) {
        if (!ctx.store.byId(Number(p.source))) return 'Choose a file to copy from.';
        return keyMatcher(p.keys) ? null : 'Enter which keys to copy.';
      },
      run(doc, p, file, ctx) {
        const src = ctx.store.byId(Number(p.source));
        if (!src || src === file) return;
        const match = keyMatcher(p.keys);
        const seen = new Set();
        for (const l of cfg.entries(src.doc)) {
          if (!match(l.key) || seen.has(l.key)) continue;
          seen.add(l.key);
          applyMode(doc, l.key, l.value, p.mode);
        }
      },
    },
    {
      id: 'clean',
      title: 'Clean up redundant overrides',
      desc: 'Remove settings from override files when they already match the config they inherit from (game → core → retroarch.cfg). RetroArch behaves the same afterwards, and the overrides only list real differences.',
      appliesTo: isOverride,
      fields: [],
      run(doc, p, file, ctx) {
        if (!isOverride(file)) return;
        cfg.removeWhere(doc, (l) => {
          const inh = ctx.store.inherited(file, l.key);
          return !!inh && inh.value === l.value;
        });
      },
    },
    {
      id: 'slashes',
      title: 'Convert path separators',
      desc: 'Switch folder and file settings between Windows (\\) and Linux / macOS / Steam Deck (/) style.',
      fields: [
        { name: 'dir', type: 'select', label: 'Convert', options: [['fwd', '\\  →  /'], ['back', '/  →  \\']], value: 'fwd' },
      ],
      run(doc, p) {
        for (const l of cfg.entries(doc)) {
          if (!RA.schema.isPathKey(l.key) || /^[a-z]+:\/\//i.test(l.value)) continue;
          cfg.setLineValue(l, p.dir === 'back' ? l.value.replace(/\//g, '\\') : l.value.replace(/\\/g, '/'));
        }
      },
    },
    {
      id: 'tidy',
      title: 'Tidy files',
      desc: 'Clean up formatting without changing what the files mean.',
      fields: [
        { name: 'dedupe', type: 'checkbox', label: 'Remove duplicate keys (keep the last one)', value: true },
        { name: 'normalize', type: 'checkbox', label: 'Rewrite every line as key = "value"', value: true },
        { name: 'sort', type: 'checkbox', label: 'Sort settings alphabetically' },
        { name: 'strip', type: 'checkbox', label: 'Remove comments and blank lines' },
      ],
      validate: (p) => (p.dedupe || p.normalize || p.sort || p.strip ? null : 'Tick at least one option.'),
      run(doc, p) {
        if (p.dedupe) cfg.dedupe(doc, 'last');
        if (p.strip) cfg.stripComments(doc);
        if (p.normalize) cfg.normalize(doc);
        if (p.sort) cfg.sortEntries(doc);
      },
    },
  ];

  const byId = (id) => OPS.find((o) => o.id === id);

  // Setting-level differences between two documents.
  function diffDocs(a, b) {
    const ma = cfg.toMap(a), mb = cfg.toMap(b);
    const out = [];
    const join = (arr) => (arr.length === 1 ? arr[0] : arr.join(' | '));
    for (const [key, vals] of ma) {
      const nv = mb.get(key);
      if (!nv) out.push({ key, before: join(vals), after: undefined });
      else if (vals.length !== nv.length || vals.some((v, i) => v !== nv[i])) out.push({ key, before: join(vals), after: join(nv) });
    }
    for (const [key, vals] of mb) if (!ma.has(key)) out.push({ key, before: undefined, after: join(vals) });
    return out;
  }

  /* Runs an operation against copies. Returns one result per file that would change:
   * { file, doc (the new document), changes: [{key, before, after}], formatOnly } */
  function run(files, opId, params, ctx) {
    const op = byId(opId);
    const results = [];
    for (const file of files) {
      if (file.deleted) continue;
      if (op.appliesTo && !op.appliesTo(file)) continue;
      const doc = cfg.clone(file.doc);
      op.run(doc, params, file, ctx);
      if (cfg.serialize(doc) === file.text) continue;
      const changes = diffDocs(file.doc, doc);
      results.push({ file, doc, changes, formatOnly: changes.length === 0 });
    }
    return results;
  }

  function validate(opId, params, ctx) {
    const op = byId(opId);
    return op.validate ? op.validate(params, ctx) : null;
  }

  // Commits results from run() as a single undoable step.
  function commit(results, label, store) {
    return store.transact(label, (tx) => {
      for (const r of results) { tx.touch(r.file); r.file.doc = r.doc; }
    }, 'batch');
  }

  RA.batch = { OPS, byId, run, validate, commit, diffDocs, globToRegex, keyMatcher, isOverride };
})();
