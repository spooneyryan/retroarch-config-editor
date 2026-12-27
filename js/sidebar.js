/* Sidebar: folder tree of every loaded config, with filtering and tick boxes
 * that define the "ticked files" scope used by Search, Compare and Batch. */
(function () {
  'use strict';
  const RA = globalThis.RA;
  const { h, ui, store } = RA;

  const S = (RA.sidebar = {});
  const state = { filter: '', kind: '', dirtyOnly: false };
  const expanded = new Map(); // folder path -> bool (user choice)
  let root, treeEl, countEl, kindSel, rowEls = new Map();

  S.mount = (el) => {
    root = el;
    const filterInput = h('input.filter', {
      type: 'search', placeholder: 'Filter files…', spellcheck: false, 'aria-label': 'Filter files',
      oninput: ui.debounce(() => { state.filter = filterInput.value; S.render(); }, 120),
    });
    kindSel = h('select', { 'aria-label': 'File type', onchange: () => { state.kind = kindSel.value; S.render(); } });
    countEl = h('span.side-count');
    treeEl = h('div.tree', { role: 'tree' });
    root.append(
      h('div.side-tools', filterInput,
        h('div.side-row', kindSel,
          h('label.chip-toggle', { title: 'Only files with unsaved changes' },
            h('input', { type: 'checkbox', onchange: (e) => { state.dirtyOnly = e.target.checked; S.render(); } }), h('span', 'Unsaved'))),
        h('div.side-row.side-checks', countEl, h('span.spacer'),
          h('button.link', { type: 'button', title: 'Tick every file currently listed', onclick: () => store.setChecked(visibleFiles().map((f) => f.id), true) }, 'Tick all'),
          h('button.link', { type: 'button', onclick: () => store.setChecked([...store.checked], false) }, 'Clear')),
        ),
      treeEl,
      h('div.side-foot',
        ui.button('New file', { icon: 'plus', onclick: newFile, title: 'Create a new config file, for example an override for a core or game' })));
  };

  S.onStore = (evt, data) => {
    if (evt === 'files' || evt === 'saved') return S.render();
    if (evt === 'select') {
      for (const [id, row] of rowEls) row.el.classList.toggle('selected', id === store.selectedId);
      const sel = rowEls.get(store.selectedId);
      if (sel) sel.el.scrollIntoView({ block: 'nearest' }); else if (store.selectedId) S.render();
      return;
    }
    if (evt === 'checked') { syncChecks(); return; }
    if (evt === 'change') {
      if (state.dirtyOnly) return S.render();
      for (const f of data.files) { const row = rowEls.get(f.id); if (row) row.update(); }
      updateCount();
    }
  };

  function visibleFiles() {
    const terms = state.filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return store.files.filter((f) => {
      if (state.kind && f.kind !== state.kind) return false;
      if (state.dirtyOnly && !f.dirty) return false;
      if (terms.length) { const p = f.path.toLowerCase(); if (!terms.every((t) => p.includes(t))) return false; }
      return true;
    });
  }

  function updateCount() {
    const dirty = store.dirtyFiles().length;
    countEl.textContent = store.checked.size ? store.checked.size + ' ticked' : store.files.length + ' files' + (dirty ? ', ' + dirty + ' unsaved' : '');
  }

  function syncChecks() {
    for (const [id, row] of rowEls) row.check.checked = store.checked.has(id);
    treeEl.querySelectorAll('.tree-dir').forEach((d) => d._sync && d._sync());
    updateCount();
  }

  S.render = () => {
    if (!root) return;
    const scroll = treeEl.scrollTop;
    // Rebuild the type filter from what is actually loaded.
    const present = new Set(store.files.map((f) => f.kind));
    kindSel.replaceChildren(h('option', { value: '' }, 'All types'),
      ...store.KIND_ORDER.filter((k) => present.has(k)).map((k) => h('option', { value: k }, store.KINDS[k].label)));
    if (!present.has(state.kind)) state.kind = '';
    kindSel.value = state.kind;

    rowEls = new Map();
    treeEl.replaceChildren();
    const files = visibleFiles();
    const filtering = !!(state.filter.trim() || state.kind || state.dirtyOnly);
    if (!files.length) {
      treeEl.appendChild(h('div.empty.small', h('p', store.files.length ? 'No files match.' : 'No config files found.')));
      updateCount();
      return;
    }

    // Build a nested folder structure.
    const top = { dirs: new Map(), files: [], path: '', count: 0 };
    for (const f of files) {
      let node = top;
      node.count++;
      if (f.dir) {
        for (const part of f.dir.split('/')) {
          if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [], path: (node.path ? node.path + '/' : '') + part, name: part, count: 0 });
          node = node.dirs.get(part);
          node.count++;
        }
      }
      node.files.push(f);
    }
    renderNode(top, treeEl, 0, filtering);
    treeEl.scrollTop = scroll;
    updateCount();
    const sel = rowEls.get(store.selectedId);
    if (sel) sel.el.classList.add('selected');
  };

  function allFiles(node, out) {
    out = out || [];
    out.push(...node.files);
    for (const d of node.dirs.values()) allFiles(d, out);
    return out;
  }

  function renderNode(node, host, depth, filtering) {
    for (const f of node.files) host.appendChild(fileRow(f, depth));
    for (const dir of node.dirs.values()) {
      const containsSelected = store.selected() && (store.selected().dir + '/').startsWith(dir.path + '/');
      // Big folders start folded so a full RetroArch install stays navigable.
      const defaultOpen = filtering ? dir.count <= 400 : (dir.count <= 60 || depth === 0 && node.dirs.size <= 3);
      let isOpen = expanded.has(dir.path) ? expanded.get(dir.path) : defaultOpen || containsSelected;
      const kids = h('div.tree-kids', { role: 'group' });
      let built = false;
      const build = () => { if (!built) { built = true; renderNode(dir, kids, depth + 1, filtering); } };
      const inside = allFiles(dir);
      const check = h('input', {
        type: 'checkbox', title: 'Tick every file in this folder', 'aria-label': 'Tick every file in ' + dir.name,
        onclick: (e) => e.stopPropagation(),
        onchange: () => store.setChecked(inside.map((f) => f.id), check.checked),
      });
      const head = h('div.tree-dir', { role: 'treeitem', 'aria-expanded': String(isOpen), style: { paddingLeft: 6 + depth * 14 + 'px' } },
        h('button.tree-caret', {
          type: 'button', 'aria-label': 'Expand or collapse ' + dir.name,
          onclick: () => toggle(),
        }, ui.icon('chevron')),
        check,
        h('span.tree-name', { onclick: () => toggle() }, dir.name),
        h('span.tree-count', String(dir.count)));
      head._sync = () => {
        const n = inside.filter((f) => store.checked.has(f.id)).length;
        check.checked = n === inside.length && n > 0;
        check.indeterminate = n > 0 && n < inside.length;
      };
      head._sync();
      const toggle = () => {
        isOpen = !isOpen;
        expanded.set(dir.path, isOpen);
        if (isOpen) build();
        kids.hidden = !isOpen;
        head.classList.toggle('open', isOpen);
        head.setAttribute('aria-expanded', String(isOpen));
      };
      if (isOpen) build();
      kids.hidden = !isOpen;
      head.classList.toggle('open', isOpen);
      host.append(head, kids);
    }
  }

  function fileRow(file, depth) {
    const check = h('input', {
      type: 'checkbox', checked: store.checked.has(file.id), 'aria-label': 'Tick ' + file.name,
      onclick: (e) => e.stopPropagation(),
      onchange: () => store.setChecked([file.id], check.checked),
    });
    const dot = h('span.tree-dot', { title: 'Unsaved changes' });
    const name = h('span.tree-name', file.name);
    const el = h('div.tree-file', {
      role: 'treeitem', tabIndex: 0, title: file.path, style: { paddingLeft: 26 + depth * 14 + 'px' },
      onclick: () => RA.app.openFile(file),
      onkeydown: (e) => { if (e.key === 'Enter' && e.target === el) RA.app.openFile(file); },
    }, check, ui.kindBadge(file), name, dot);
    const row = {
      el, check,
      update() {
        el.classList.toggle('dirty', file.dirty);
        el.classList.toggle('deleted', file.deleted);
        el.classList.toggle('empty-file', file.entryCount === 0 && !file.deleted);
      },
    };
    row.update();
    rowEls.set(file.id, row);
    return el;
  }

  /* ---- new file ---- */
  function newFile() {
    const sel = store.selected();
    const cores = [...new Set(store.files.filter((f) => f.kind === 'core-override' || f.kind === 'core-options').map((f) => f.dir))].sort();
    const baseDir = sel && sel.dir ? sel.dir : (cores[0] || 'config');
    const sources = [['', 'Empty file']].concat(store.files.filter((f) => !f.deleted).map((f) => [String(f.id), 'Copy of ' + f.path]));
    ui.form('New config file', [
      { name: 'path', label: 'File path (relative to the opened folder)', value: baseDir + '/', placeholder: 'config/Snes9x/Super Metroid (USA).cfg',
        hint: 'Core override: config/<Core name>/<Core name>.cfg  ·  Game override: config/<Core name>/<Game file name>.cfg  ·  Core options use .opt, remaps .rmp' },
      { name: 'source', label: 'Start from', type: 'select', value: '', options: sources },
    ], 'Create', 'The file is created in memory and written to disk when you save.').then((res) => {
      if (!res) return;
      let path = res.path.trim().replace(/\\/g, '/');
      if (!path || path.endsWith('/')) return ui.toast('Enter a file name, not just a folder.', 'error');
      if (!/\.[A-Za-z0-9]+$/.test(path)) path += '.cfg';
      const src = res.source ? store.byId(Number(res.source)) : null;
      const created = store.createFile(path, src ? src.text : '');
      if (!created) return ui.toast('A file with that path is already loaded.', 'error');
      RA.app.openFile(created);
    });
  }
})();
