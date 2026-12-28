/* In-memory model of the opened folder: files, edits, undo/redo, and the
 * relationships between configs (which override inherits from which). */
(function () {
  'use strict';
  const RA = (globalThis.RA = globalThis.RA || {});
  const cfg = RA.cfg;

  const KINDS = {
    main: { label: 'Main config', badge: 'MAIN' },
    'core-override': { label: 'Core override', badge: 'CORE' },
    'content-override': { label: 'Game / folder override', badge: 'GAME' },
    'core-options': { label: 'Core options', badge: 'OPT' },
    'game-options': { label: 'Game core options', badge: 'OPT' },
    remap: { label: 'Input remap', badge: 'RMP' },
    shader: { label: 'Shader preset', badge: 'SHD' },
    autoconfig: { label: 'Controller profile', badge: 'PAD' },
    overlay: { label: 'Overlay', badge: 'OVL' },
    cheat: { label: 'Cheats', badge: 'CHT' },
    other: { label: 'Other config', badge: 'CFG' },
  };
  const KIND_ORDER = Object.keys(KINDS);

  function splitPath(path) {
    const parts = path.split('/');
    const name = parts[parts.length - 1];
    const dot = name.lastIndexOf('.');
    return {
      parts, name,
      dirs: parts.slice(0, -1),
      dir: parts.slice(0, -1).join('/'),
      base: dot > 0 ? name.slice(0, dot) : name,
      ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : '',
    };
  }

  /* Works out what a file is from its location and extension.
   * `ambiguous` marks .cfg files that look like overrides only by position;
   * resolveAmbiguous() settles them once the whole folder is known. */
  function classify(path) {
    const p = splitPath(path);
    const ldirs = p.dirs.map((d) => d.toLowerCase());
    const parent = p.dirs.length ? p.dirs[p.dirs.length - 1] : '';
    const sameAsParent = !!parent && p.base.toLowerCase() === parent.toLowerCase();
    const lname = p.name.toLowerCase();

    if (p.ext === 'slangp' || p.ext === 'glslp' || p.ext === 'cgp') return { kind: 'shader' };
    if (p.ext === 'cht') return { kind: 'cheat' };
    if (p.ext === 'rmp') return { kind: 'remap', core: parent, level: sameAsParent ? 'core' : 'content' };
    if (p.ext === 'opt') return { kind: sameAsParent ? 'core-options' : 'game-options', core: parent };
    if (lname === 'retroarch.cfg') return { kind: 'main' };
    if (lname === 'retroarch-core-options.cfg') return { kind: 'core-options' };
    if (ldirs.includes('autoconfig')) return { kind: 'autoconfig' };
    if (ldirs.includes('overlays') || ldirs.includes('overlay')) return { kind: 'overlay' };
    if (ldirs.some((d) => d.startsWith('shaders'))) return { kind: 'other' };
    if (sameAsParent) return { kind: 'core-override', core: parent };
    const ci = ldirs.lastIndexOf('config');
    if (ci !== -1) return p.dirs.length > ci + 1 ? { kind: 'content-override', core: parent } : { kind: 'other' };
    if (parent) return { kind: 'content-override', core: parent, ambiguous: true };
    return { kind: 'other' };
  }

  const store = {
    mode: null,        // 'dir' (read/write folder handle) | 'list' (imported files, export only)
    root: null,        // FileSystemDirectoryHandle in 'dir' mode
    rootName: '',
    files: [],
    selectedId: null,
    checked: new Set(),
    undoStack: [],
    redoStack: [],
    _byId: new Map(),
    _byPath: new Map(),
    _seq: 1,
    _listeners: {},
  };

  store.KINDS = KINDS;
  store.KIND_ORDER = KIND_ORDER;
  store.classify = classify;
  store.splitPath = splitPath;

  /* ---- events ---- */
  store.on = function (evt, fn) {
    (store._listeners[evt] = store._listeners[evt] || []).push(fn);
  };
  store.emit = function (evt, data) {
    for (const fn of store._listeners[evt] || []) {
      try { fn(data || {}); } catch (e) { console.error('listener for "' + evt + '" failed', e); }
    }
  };

  /* ---- files ---- */
  function comparePaths(a, b) {
    const pa = a.path.toLowerCase().split('/'), pb = b.path.toLowerCase().split('/');
    // Files in a folder come before its subfolders; retroarch.cfg leads its folder.
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const aLeaf = i === pa.length - 1, bLeaf = i === pb.length - 1;
      if (pa[i] === pb[i] && !aLeaf && !bLeaf) continue;
      if (aLeaf !== bLeaf) return aLeaf ? -1 : 1;
      if (aLeaf && bLeaf) {
        if (pa[i] === 'retroarch.cfg') return pb[i] === 'retroarch.cfg' ? 0 : -1;
        if (pb[i] === 'retroarch.cfg') return 1;
      }
      return pa[i].localeCompare(pb[i], undefined, { numeric: true });
    }
    return 0;
  }

  function makeFile(entry) {
    const p = splitPath(entry.path);
    const c = classify(entry.path);
    const doc = cfg.parse(entry.text || '');
    const file = {
      id: store._seq++,
      path: entry.path, name: p.name, dir: p.dir, base: p.base, ext: p.ext,
      kind: c.kind, core: c.core || '', level: c.level || '', ambiguous: !!c.ambiguous,
      handle: entry.handle || null,
      lastModified: entry.lastModified || 0,
      encodingWarning: !!entry.encodingWarning,
      isNew: !!entry.isNew,
      deleted: false,
      doc,
      diskText: entry.isNew ? undefined : entry.text || '', // the file as loaded, used for backups
      diskBytes: entry.bytes || null,                       // raw bytes, only when the text cannot reproduce them
      text: '',
      baseText: '',
      baseMap: new Map(),
      dirty: false,
    };
    file.text = cfg.serialize(doc);
    if (entry.isNew) {
      file.baseText = '';
    } else {
      file.baseText = file.text;
      file.baseMap = cfg.toMap(doc);
    }
    refreshFile(file);
    return file;
  }

  function refreshFile(file) {
    file.text = cfg.serialize(file.doc);
    file.entryCount = cfg.entries(file.doc).length;
    file.dirty = file.isNew || file.deleted || file.text !== file.baseText;
  }

  function reindex() {
    store.files.sort(comparePaths);
    store._byId = new Map(store.files.map((f) => [f.id, f]));
    store._byPath = new Map(store.files.map((f) => [f.path.toLowerCase(), f]));
    resolveAmbiguous();
  }

  // A stray .cfg in a subfolder only counts as an override if that folder also
  // holds a core override or core options file.
  function resolveAmbiguous() {
    for (const f of store.files) {
      if (!f.ambiguous) continue;
      const hasCoreFile = store.files.some((o) => o.dir === f.dir && (o.kind === 'core-override' || o.kind === 'core-options'));
      f.kind = hasCoreFile ? 'content-override' : 'other';
    }
  }

  store.load = function (entries, mode, root, rootName) {
    store.mode = mode;
    store.root = root || null;
    store.rootName = rootName || '';
    store.files = entries.map(makeFile);
    store.selectedId = null;
    store.checked = new Set();
    store.undoStack = [];
    store.redoStack = [];
    reindex();
    const main = store.mainFile();
    store.selectedId = main ? main.id : store.files.length ? store.files[0].id : null;
    store.emit('files');
    store.emit('select');
  };

  store.addFiles = function (entries) {
    const added = [];
    for (const e of entries) {
      if (store._byPath.has(e.path.toLowerCase())) continue;
      const f = makeFile(e);
      store.files.push(f);
      store._byPath.set(f.path.toLowerCase(), f);
      added.push(f);
    }
    reindex();
    if (added.length) store.emit('files');
    return added;
  };

  store.createFile = function (path, text) {
    path = path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/{2,}/g, '/');
    if (!path || store._byPath.has(path.toLowerCase())) return null;
    const added = store.addFiles([{ path, text: text || '', isNew: true }]);
    return added[0] || null;
  };

  store.removeFile = function (file) {
    store.files = store.files.filter((f) => f !== file);
    store.checked.delete(file.id);
    if (store.selectedId === file.id) store.selectedId = store.files.length ? store.files[0].id : null;
    for (const op of store.undoStack.concat(store.redoStack)) op.changes = op.changes.filter((c) => c.file !== file);
    reindex();
    store.emit('files');
    store.emit('select');
  };

  store.byId = (id) => store._byId.get(id) || null;
  store.byPath = (path) => store._byPath.get(String(path).toLowerCase()) || null;
  store.selected = () => store.byId(store.selectedId);
  store.dirtyFiles = () => store.files.filter((f) => f.dirty);

  store.select = function (id) {
    if (store.selectedId === id) return;
    store.selectedId = id;
    store.emit('select');
  };

  store.setChecked = function (ids, on) {
    for (const id of ids) { if (on) store.checked.add(id); else store.checked.delete(id); }
    store.emit('checked');
  };

  /* ---- relationships ---- */

  // The shallowest retroarch.cfg is "the" main config.
  store.mainFile = function () {
    let best = null;
    for (const f of store.files) {
      if (f.kind !== 'main' || f.deleted) continue;
      if (!best || f.path.split('/').length < best.path.split('/').length) best = f;
    }
    return best;
  };

  // Files this override layers on top of, nearest first.
  store.parents = function (file) {
    const out = [];
    if (file.kind === 'content-override') {
      const dirName = file.dir.split('/').pop();
      const core = store.byPath(file.dir + '/' + dirName + '.cfg');
      if (core && core !== file && !core.deleted) out.push(core);
    }
    if (file.kind === 'content-override' || file.kind === 'core-override') {
      const main = store.mainFile();
      if (main) out.push(main);
    }
    return out;
  };

  // What `key` would be if this file did not set it: { value, file } or null.
  store.inherited = function (file, key) {
    for (const p of store.parents(file)) {
      const v = cfg.get(p.doc, key);
      if (v !== undefined) return { value: v, file: p };
    }
    return null;
  };

  // The value a line had when the file was loaded (undefined if the line is new).
  store.baseValue = function (file, line) {
    const arr = file.baseMap.get(line.key);
    if (!arr) return undefined;
    let occ = 0;
    for (const l of file.doc.lines) {
      if (l === line) break;
      if (l.t === 'e' && l.key === line.key) occ++;
    }
    return arr[occ];
  };

  /* ---- edits with undo ---- */

  /* Runs fn(tx) and records every touched file as one undoable step.
   * Call tx.touch(file) before mutating file.doc (or replacing it). */
  store.transact = function (label, fn, origin) {
    const before = new Map();
    const tx = {
      touch(file) {
        if (!before.has(file)) before.set(file, { text: cfg.serialize(file.doc), deleted: file.deleted });
        return file;
      },
    };
    fn(tx);
    const changes = [];
    for (const [file, was] of before) {
      const text = cfg.serialize(file.doc);
      if (text === was.text && file.deleted === was.deleted) continue;
      changes.push({ file, before: was.text, after: text, beforeDeleted: was.deleted, afterDeleted: file.deleted });
      refreshFile(file);
    }
    if (!changes.length) return [];
    store.undoStack.push({ label, changes });
    if (store.undoStack.length > 200) store.undoStack.shift();
    store.redoStack = [];
    const files = changes.map((c) => c.file);
    store.emit('change', { files, origin: origin || null, label });
    return files;
  };

  function replay(op, dir) {
    for (const c of op.changes) {
      c.file.doc = cfg.parse(dir === 'undo' ? c.before : c.after);
      c.file.deleted = dir === 'undo' ? c.beforeDeleted : c.afterDeleted;
      refreshFile(c.file);
    }
    store.emit('change', { files: op.changes.map((c) => c.file), origin: dir, label: op.label });
  }

  store.undo = function () {
    const op = store.undoStack.pop();
    if (!op) return null;
    store.redoStack.push(op);
    replay(op, 'undo');
    return op;
  };

  store.redo = function () {
    const op = store.redoStack.pop();
    if (!op) return null;
    store.undoStack.push(op);
    replay(op, 'redo');
    return op;
  };

  // Called after a file has been written (or exported): the current text becomes the baseline.
  store.markSaved = function (file, info) {
    file.isNew = false;
    file.diskText = file.text;
    file.diskBytes = null;
    file.baseText = file.text;
    file.baseMap = cfg.toMap(file.doc);
    if (info && info.handle) file.handle = info.handle;
    if (info && info.lastModified) file.lastModified = info.lastModified;
    refreshFile(file);
  };

  store.refreshFile = refreshFile;
  RA.store = store;
})();
