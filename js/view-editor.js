/* Editor view: one file as a categorised form (or raw text). */
(function () {
  'use strict';
  const RA = globalThis.RA;
  const { h, ui, store, cfg, schema } = RA;

  const V = (RA.views.editor = { id: 'editor', title: 'Editor' });
  const state = { filter: '', modifiedOnly: false, diffOnly: false, raw: false };
  const collapsedByFile = new Map(); // file id -> Set of collapsed category names
  const scrollByFile = new Map();
  let root, cur = null; // cur = { file, sections, formEl, railEl, metaEl, emptyEl, rawEl }
  let pendingFocus = null;

  V.mount = (el) => { root = el; };

  V.onStore = (evt, data) => {
    if (evt === 'select') return V.render();
    if (evt === 'files' || evt === 'saved') return V.render(true);
    if (evt === 'change') {
      if (!cur || !data.files.includes(cur.file)) return;
      if (data.origin === 'editor-row' || data.origin === 'editor-raw') return updateHead();
      V.render(true);
    }
  };

  // Jump to a specific line (used by Search and Compare).
  V.focusLine = (lineId) => { pendingFocus = lineId; };

  function collapsedSet(file) {
    let set = collapsedByFile.get(file.id);
    if (!set) {
      set = new Set();
      // Ports 2+ are rarely touched and there can be 15 of them: start them folded.
      for (const l of file.doc.lines) {
        if (l.t !== 'e') continue;
        const m = /^input_player(\d+)_/.exec(l.key);
        if (m && Number(m[1]) > 1) set.add('Port ' + m[1]);
      }
      collapsedByFile.set(file.id, set);
    }
    return set;
  }

  /* ---------------------------------------------------------------- render */
  V.render = (keepScroll) => {
    const prevScroll = cur && cur.formEl ? cur.formEl.scrollTop : 0;
    const prevFile = cur && cur.file;
    if (prevFile && cur.formEl) scrollByFile.set(prevFile.id, prevScroll);
    const file = store.selected();
    root.replaceChildren();
    cur = null;
    if (!file) {
      root.appendChild(h('div.empty', h('p', 'Select a file in the sidebar to edit it.')));
      return;
    }
    cur = { file, sections: [] };

    const head = h('div.ed-head');
    const meta = h('div.ed-meta');
    cur.headEl = head; cur.metaEl = meta;

    const filterInput = h('input.filter', {
      type: 'search', placeholder: 'Filter settings by name, key, value or description…', value: state.filter,
      spellcheck: false, 'aria-label': 'Filter settings',
      oninput: ui.debounce(() => { state.filter = filterInput.value; applyFilter(); }, 120),
    });
    const toggle = (label, prop, title) => h('label.chip-toggle', { title },
      h('input', { type: 'checkbox', checked: state[prop], onchange: (e) => { state[prop] = e.target.checked; applyFilter(); } }),
      h('span', label));
    const hasParents = store.parents(file).length > 0;
    const tools = h('div.ed-tools',
      state.raw ? h('span.muted', 'Raw text. Edits apply when you click outside the box.') : filterInput,
      state.raw ? null : toggle('Modified', 'modifiedOnly', 'Only settings changed since the file was loaded'),
      state.raw || !hasParents ? null : toggle('Differs from parent', 'diffOnly', 'Only settings whose value differs from the config this file inherits from'),
      h('div.seg', { role: 'group', 'aria-label': 'View mode' },
        h('button', { type: 'button', class: state.raw ? '' : 'on', onclick: () => setRaw(false) }, 'Form'),
        h('button', { type: 'button', class: state.raw ? 'on' : '', onclick: () => setRaw(true) }, 'Raw')));

    root.append(head, meta, tools);
    updateHead();

    if (state.raw) {
      const ta = h('textarea.ed-raw', { spellcheck: false, value: file.text, 'aria-label': 'Raw file contents' });
      ta.addEventListener('change', () => {
        store.transact('Edit ' + file.name + ' as text', (tx) => { tx.touch(file); file.doc = cfg.parse(ta.value); }, 'editor-raw');
      });
      cur.rawEl = ta;
      root.appendChild(ta);
      return;
    }

    cur.railEl = h('nav.ed-rail', { 'aria-label': 'Categories' });
    cur.formEl = h('div.ed-form');
    cur.emptyEl = h('div.empty', { hidden: true });
    cur.formEl.appendChild(cur.emptyEl);
    root.appendChild(h('div.ed-body', cur.railEl, cur.formEl));

    buildSections(file);
    applyFilter();

    if (pendingFocus != null) {
      const id = pendingFocus; pendingFocus = null;
      revealLine(id);
    } else if (keepScroll && prevFile === file) {
      cur.formEl.scrollTop = prevScroll;
    } else if (scrollByFile.has(file.id)) {
      cur.formEl.scrollTop = scrollByFile.get(file.id);
    }
  };

  function setRaw(on) {
    if (state.raw === on) return;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    state.raw = on;
    V.render();
  }

  /* ---------------------------------------------------------------- header */
  function updateHead() {
    const file = cur.file;
    const parents = store.parents(file);
    const head = cur.headEl, meta = cur.metaEl;
    ui.fill(head,
      h('div.ed-title', ui.kindBadge(file), ui.pathLabel(file),
        file.isNew ? h('span.tag.tag-new', 'new') : null,
        file.deleted ? h('span.tag.tag-del', 'will be deleted') : file.dirty && !file.isNew ? h('span.tag.tag-mod', 'modified') : null),
      h('div.ed-actions',
        ui.button('Add setting', { icon: 'plus', onclick: addSetting, disabled: file.deleted }),
        ui.button('Duplicate', { icon: 'copy', iconOnly: true, title: 'Duplicate this file under a new name', onclick: duplicateFile }),
        file.deleted
          ? ui.button('Restore', { icon: 'reset', onclick: () => setDeleted(false) })
          : ui.button('Delete file', { icon: 'trash', iconOnly: true, title: 'Mark this file for deletion', onclick: () => setDeleted(true) }),
        ui.button('Revert', { icon: 'reset', disabled: !file.dirty || file.isNew, title: 'Discard unsaved changes to this file', onclick: () => RA.app.revertFiles([file]) }),
        ui.button(store.mode === 'dir' ? 'Save' : 'Download', {
          icon: store.mode === 'dir' ? 'save' : 'download', kind: 'primary', disabled: !file.dirty,
          title: store.mode === 'dir' ? 'Write this file to disk (Ctrl+S)' : 'Download this file',
          onclick: () => RA.app.saveFiles([file]),
        })));

    const dup = cfg.duplicates(file.doc);
    const bad = file.doc.lines.filter((l) => l.t === 'x').length;
    const directives = file.doc.lines.filter((l) => l.t === 'd');
    const modified = countModified(file);
    ui.fill(meta,
      h('span', store.KINDS[file.kind].label),
      h('span', file.entryCount + (file.entryCount === 1 ? ' setting' : ' settings')),
      modified ? h('span.meta-mod', modified + ' changed') : null,
      parents.length ? h('span', 'inherits from ', parents.map((p, i) => [i ? ' → ' : '',
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); store.select(p.id); } }, p.name)])) : null,
      directives.map((d) => h('span.meta-dir', { title: 'This file pulls in another file; its settings are not shown here.' }, '#' + d.directive + ' ' + d.path)),
      dup.size ? h('span.meta-warn', { title: [...dup].join(', ') }, ui.icon('alert'), dup.size + ' duplicate ' + (dup.size === 1 ? 'key' : 'keys')) : null,
      bad ? h('span.meta-warn', { title: 'Lines that are not "key = value". They are kept as-is; see the Raw view.' }, ui.icon('alert'), bad + ' unrecognised ' + (bad === 1 ? 'line' : 'lines')) : null,
      file.encodingWarning ? h('span.meta-warn', { title: 'This file contains bytes that are not valid UTF-8. Saving it will replace those characters.' }, ui.icon('alert'), 'not valid UTF-8') : null);
  }

  function countModified(file) {
    if (file.isNew) return 0;
    const now = cfg.toMap(file.doc);
    let n = 0;
    for (const [k, v] of now) {
      const b = file.baseMap.get(k);
      if (!b || b.length !== v.length || b.some((x, i) => x !== v[i])) n++;
    }
    for (const k of file.baseMap.keys()) if (!now.has(k)) n++;
    return n;
  }

  /* ---------------------------------------------------------------- sections and rows */
  function buildSections(file) {
    const groups = new Map();
    const occ = new Map();
    const dup = cfg.duplicates(file.doc);
    for (const line of file.doc.lines) {
      if (line.t !== 'e') continue;
      const info = schema.describe(line.key, line.value, file.kind);
      const n = occ.get(line.key) || 0;
      occ.set(line.key, n + 1);
      const baseArr = file.baseMap.get(line.key);
      const item = { line, info, base: baseArr ? baseArr[n] : undefined, dup: dup.has(line.key) };
      if (!groups.has(info.cat)) groups.set(info.cat, []);
      groups.get(info.cat).push(item);
    }
    const cats = [...groups.keys()].sort(schema.compareCategories);
    const collapsed = collapsedSet(file);
    for (const cat of cats) {
      const sec = { cat, items: groups.get(cat), rows: [], built: false };
      sec.countEl = h('span.sec-count');
      sec.bodyEl = h('div.sec-body');
      sec.el = h('section.sec', null,
        h('button.sec-head', {
          type: 'button',
          onclick: () => { if (collapsed.has(cat)) collapsed.delete(cat); else collapsed.add(cat); applyFilter(); },
        }, ui.icon('chevron'), h('span.sec-title', cat), sec.countEl),
        sec.bodyEl);
      sec.railCount = h('span.rail-count');
      sec.railEl = h('button.rail-item', {
        type: 'button',
        onclick: () => { collapsed.delete(cat); applyFilter(); sec.el.scrollIntoView({ block: 'start' }); },
      }, h('span', cat), sec.railCount);
      cur.sections.push(sec);
      cur.formEl.appendChild(sec.el);
      cur.railEl.appendChild(sec.railEl);
    }
  }

  function ensureBuilt(sec) {
    if (sec.built) return;
    sec.built = true;
    const frag = document.createDocumentFragment();
    for (const item of sec.items) {
      const row = buildRow(item);
      sec.rows.push(row);
      frag.appendChild(row.el);
    }
    sec.bodyEl.appendChild(frag);
  }

  function buildRow(item) {
    const file = cur.file;
    const { line, info } = item;
    const row = { line, info, base: item.base };
    const inherited = store.inherited(file, line.key);
    row.inherited = inherited;
    row.hay = (line.key + ' ' + info.label + ' ' + info.desc).toLowerCase();

    const inhEl = inherited ? h('span.row-inh') : null;
    const resetBtn = ui.button('Reset', { icon: 'reset', iconOnly: true, kind: 'ghost', onclick: reset });
    const delBtn = ui.button('Remove this setting from the file', { icon: 'trash', iconOnly: true, kind: 'ghost', onclick: remove });
    const pinBtn = ui.button('Add to a task page', { icon: 'pin', iconOnly: true, kind: 'ghost', onclick: () => RA.views.tasks.pin(file, line.key) });
    const ctl = ui.control(info, line.value, commit);

    row.el = h('div.row', { dataset: { line: line.id } },
      h('div.row-main',
        h('div.row-label', info.label, item.dup ? h('span.tag.tag-warn', { title: 'This key appears more than once in the file. RetroArch only uses one of them.' }, 'duplicate') : null),
        h('div.row-sub', h('code.row-key', line.key), inhEl),
        info.desc ? h('div.row-desc', info.desc) : null),
      h('div.row-ctl', ctl),
      h('div.row-acts', resetBtn, pinBtn, delBtn));

    row.isModified = () => row.base === undefined ? !file.isNew : row.base !== line.value;
    row.differs = () => !inherited || inherited.value !== line.value;
    row.refresh = () => {
      const mod = row.isModified();
      row.el.classList.toggle('modified', mod);
      resetBtn.hidden = !mod;
      resetBtn.title = row.base === undefined ? 'Added since loading. Click to remove it again.' : 'Reset to the loaded value: ' + (row.base === '' ? '""' : row.base);
      if (inhEl) {
        const same = inherited.value === line.value;
        inhEl.className = 'row-inh' + (same ? ' same' : '');
        inhEl.textContent = same ? 'same as ' + inherited.file.name : inherited.file.name + ': ' + (inherited.value === '' ? '""' : inherited.value);
        inhEl.title = same
          ? 'This override repeats the inherited value. Batch → "Clean up redundant overrides" can remove it.'
          : 'Value inherited from ' + inherited.file.path + ' when this file does not set it.';
      }
    };
    row.refresh();

    function commit(v) {
      store.transact('Edit ' + line.key, (tx) => { tx.touch(file); cfg.setLineValue(line, v); }, 'editor-row');
      row.refresh();
    }
    function reset() {
      if (row.base === undefined) return remove();
      store.transact('Reset ' + line.key, (tx) => { tx.touch(file); cfg.setLineValue(line, row.base); }, 'editor-row');
      ctl.setValue(line.value);
      row.refresh();
    }
    function remove() {
      store.transact('Remove ' + line.key, (tx) => { tx.touch(file); cfg.removeLine(file.doc, line); }, 'editor');
    }
    return row;
  }

  /* ---------------------------------------------------------------- filtering */
  function applyFilter() {
    if (!cur || !cur.formEl) return;
    const terms = state.filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const active = terms.length > 0 || state.modifiedOnly || state.diffOnly;
    const collapsed = collapsedSet(cur.file);
    let totalVisible = 0;
    for (const sec of cur.sections) {
      const open = active || !collapsed.has(sec.cat);
      let visible = sec.items.length;
      if (open) {
        ensureBuilt(sec);
        visible = 0;
        for (const row of sec.rows) {
          let ok = true;
          if (state.modifiedOnly && !row.isModified()) ok = false;
          if (ok && state.diffOnly && !row.differs()) ok = false;
          if (ok && terms.length) {
            const val = row.line.value.toLowerCase();
            ok = terms.every((t) => row.hay.includes(t) || val.includes(t));
          }
          row.el.hidden = !ok;
          if (ok) visible++;
        }
      }
      totalVisible += visible;
      sec.el.hidden = visible === 0;
      sec.el.classList.toggle('collapsed', !open);
      sec.countEl.textContent = active ? visible + ' of ' + sec.items.length : String(sec.items.length);
      sec.railEl.hidden = visible === 0;
      sec.railCount.textContent = String(active ? visible : sec.items.length);
    }
    const file = cur.file;
    cur.emptyEl.hidden = totalVisible > 0;
    if (totalVisible === 0) {
      cur.emptyEl.replaceChildren(file.entryCount === 0
        ? h('p', file.deleted ? 'This file is marked for deletion.' : 'This file has no settings yet. Use "Add setting" to create one.')
        : h('p', 'No settings match the current filter.'));
    }
  }

  function revealLine(lineId) {
    for (const sec of cur.sections) {
      const item = sec.items.find((i) => i.line.id === lineId);
      if (!item) continue;
      state.filter = ''; state.modifiedOnly = false; state.diffOnly = false;
      const f = root.querySelector('.filter');
      if (f) f.value = '';
      root.querySelectorAll('.chip-toggle input').forEach((c) => { c.checked = false; });
      collapsedSet(cur.file).delete(sec.cat);
      applyFilter();
      const row = sec.rows.find((r) => r.line.id === lineId);
      if (row) {
        row.el.scrollIntoView({ block: 'center' });
        row.el.classList.add('flash');
        setTimeout(() => row.el.classList.remove('flash'), 1600);
      }
      return;
    }
  }

  /* ---------------------------------------------------------------- file actions */
  function keySuggestions(file) {
    const have = new Set(cfg.entries(file.doc).map((l) => l.key));
    const out = new Set();
    const isConfig = file.kind === 'main' || file.kind === 'core-override' || file.kind === 'content-override' || file.kind === 'other';
    for (const f of store.files) {
      const related = isConfig ? (f.kind === 'main' || f.kind === 'core-override' || f.kind === 'content-override') : f.kind === file.kind;
      if (!related || f === file) continue;
      for (const l of f.doc.lines) if (l.t === 'e' && !have.has(l.key)) out.add(l.key);
      if (out.size > 4000) break;
    }
    if (isConfig) for (const k of schema.knownKeys()) if (!have.has(k)) out.add(k);
    return [...out].sort();
  }

  function addSetting() {
    const file = cur.file;
    const listId = 'ra-addkeys';
    const list = h('datalist', { id: listId }, keySuggestions(file).map((k) => h('option', { value: k })));
    const keyIn = h('input', { type: 'text', spellcheck: false, autocomplete: 'off', placeholder: 'video_smooth', 'data-autofocus': true });
    keyIn.setAttribute('list', listId);
    const valIn = h('input', { type: 'text', spellcheck: false, autocomplete: 'off' });
    const hint = h('p.field-hint');
    let touchedValue = false;
    valIn.addEventListener('input', () => { touchedValue = true; });
    keyIn.addEventListener('input', () => {
      const key = cfg.sanitizeKey(keyIn.value);
      const inh = key ? store.inherited(file, key) : null;
      const info = schema.describe(key, inh ? inh.value : '', file.kind);
      const bits = [];
      if (cfg.has(file.doc, key)) bits.push('Already in this file — its value will be replaced.');
      if (info.known && info.label) bits.push(info.label + (info.desc ? ': ' + info.desc : ''));
      if (inh) bits.push('Currently inherited from ' + inh.file.name + ': "' + inh.value + '"');
      hint.textContent = bits.join(' ');
      if (inh && !touchedValue) valIn.value = inh.value;
    });
    ui.dialog({
      title: 'Add a setting to ' + file.name,
      content: h('div.form', list,
        h('label.field', h('span.field-label', 'Key'), keyIn),
        h('label.field', h('span.field-label', 'Value'), valIn), hint),
      actions: [{ label: 'Cancel', value: false }, { label: 'Add', value: true, kind: 'primary' }],
    }).then((ok) => {
      const key = cfg.sanitizeKey(keyIn.value);
      if (!ok || !key) return;
      let target = null;
      store.transact('Add ' + key, (tx) => {
        tx.touch(file);
        cfg.set(file.doc, key, valIn.value);
        target = cfg.find(file.doc, key)[0];
      }, 'editor');
      if (target && cur && cur.file === file && cur.formEl) revealLine(target.id);
    });
  }

  function duplicateFile() {
    const file = cur.file;
    const suggestion = (file.dir ? file.dir + '/' : '') + file.base + ' copy.' + file.ext;
    ui.form('Duplicate ' + file.name, [
      { name: 'path', label: 'New file path (relative to the opened folder)', value: suggestion },
    ], 'Create').then((res) => {
      if (!res) return;
      const created = store.createFile(res.path.trim(), file.text);
      if (!created) return ui.toast('A file with that path already exists, or the path is empty.', 'error');
      store.select(created.id);
      ui.toast('Created ' + created.path + '. It is written to disk when you save.');
    });
  }

  function setDeleted(on) {
    const file = cur.file;
    if (file.isNew && on) {
      store.removeFile(file);
      return;
    }
    store.transact((on ? 'Delete ' : 'Restore ') + file.name, (tx) => { tx.touch(file); file.deleted = on; }, 'editor');
    store.refreshFile(file);
  }

  V.flush = () => {
    // Make sure a raw-text edit in progress is committed before saving.
    if (cur && cur.rawEl && document.activeElement === cur.rawEl) cur.rawEl.dispatchEvent(new Event('change'));
  };
})();
