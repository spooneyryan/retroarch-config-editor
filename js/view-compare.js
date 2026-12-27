/* Compare view: settings as rows, files as columns. Click any cell to edit it. */
(function () {
  'use strict';
  const RA = globalThis.RA;
  const { h, ui, store, cfg } = RA;

  const V = (RA.views.compare = { id: 'compare', title: 'Compare' });
  const MAX_COLS = 60;
  const state = { filter: '', diffOnly: true, shared: false, limit: 300 };
  let root, scope, tableHost, summaryEl;

  V.mount = (el) => {
    root = el;
    scope = ui.scope('configs', () => { state.limit = 300; draw(); });
    const filterInput = h('input.filter', {
      type: 'search', placeholder: 'Filter keys…', spellcheck: false, 'aria-label': 'Filter keys',
      oninput: ui.debounce(() => { state.filter = filterInput.value; state.limit = 300; draw(); }, 150),
    });
    const opt = (label, prop, title) => h('label.chip-toggle', { title },
      h('input', { type: 'checkbox', checked: state[prop], onchange: (e) => { state[prop] = e.target.checked; draw(); } }), h('span', label));
    summaryEl = h('div.summary');
    tableHost = h('div.matrix-host');
    root.append(
      h('div.view-tools', filterInput,
        opt('Differences only', 'diffOnly', 'Only keys that have two or more different values'),
        opt('In 2+ files', 'shared', 'Hide keys that only one file sets'),
        scope.el),
      h('div.view-bar', summaryEl),
      tableHost);
  };

  V.render = () => { scope.refresh(); draw(); };
  V.onStore = (evt, data) => {
    if (evt === 'change' && data.origin === 'compare-cell') return;
    if (evt === 'select' && scope.value !== 'current') return;
    V.render();
  };

  function draw() {
    const scrollX = tableHost.scrollLeft, scrollY = tableHost.scrollTop;
    tableHost.replaceChildren();
    let files = scope.files();
    const totalFiles = files.length;
    if (!files.length) { summaryEl.textContent = 'No files in this scope.'; return; }
    if (files.length > MAX_COLS) files = files.slice(0, MAX_COLS);

    // key -> array (per file) of first value or undefined
    const keys = new Map();
    files.forEach((file, i) => {
      for (const line of file.doc.lines) {
        if (line.t !== 'e') continue;
        let row = keys.get(line.key);
        if (!row) { row = new Array(files.length); keys.set(line.key, row); }
        if (row[i] === undefined) row[i] = line.value;
      }
    });

    const terms = state.filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const rows = [];
    for (const [key, vals] of keys) {
      if (terms.length && !terms.every((t) => key.toLowerCase().includes(t))) continue;
      const present = vals.filter((v) => v !== undefined);
      const distinct = new Set(present);
      if (state.diffOnly && distinct.size < 2) continue;
      if (state.shared && present.length < 2) continue;
      rows.push({ key, vals, distinct });
    }
    rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

    summaryEl.textContent = rows.length + (rows.length === 1 ? ' key' : ' keys') + ' across ' + files.length + ' files'
      + (totalFiles > files.length ? ' (showing the first ' + MAX_COLS + ' of ' + totalFiles + '; narrow the scope to see others)' : '')
      + '. Click a cell to edit it.';
    if (!rows.length) {
      tableHost.appendChild(h('div.empty', h('p', state.diffOnly ? 'No differing settings in these files.' : 'No settings match.')));
      return;
    }

    const shown = rows.slice(0, state.limit);
    const table = h('table.grid.matrix', null,
      h('thead', null, h('tr', null,
        h('th.matrix-key', 'Setting'),
        files.map((f) => h('th', { title: f.path },
          h('a', { href: '#', onclick: (e) => { e.preventDefault(); RA.app.openFile(f); } }, ui.kindBadge(f), h('span', f.base)),
          h('div.th-sub', f.dir || '/'))))),
      h('tbody', null, shown.map((r) => matrixRow(r, files))));
    tableHost.appendChild(table);
    if (rows.length > shown.length) {
      tableHost.appendChild(h('div.more', ui.button('Show ' + Math.min(500, rows.length - shown.length) + ' more', {
        onclick: () => { state.limit += 500; draw(); },
      })));
    }
    tableHost.scrollLeft = scrollX; tableHost.scrollTop = scrollY;
  }

  function matrixRow(r, files) {
    // Tint cells by value so equal values are easy to spot. The baseline (untinted) value is
    // retroarch.cfg's when it is one of the columns, otherwise the most common one.
    const counts = new Map();
    for (const v of r.vals) if (v !== undefined) counts.set(v, (counts.get(v) || 0) + 1);
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
    const mainAt = files.findIndex((f) => f.kind === 'main');
    if (mainAt !== -1 && r.vals[mainAt] !== undefined) {
      ranked.splice(ranked.indexOf(r.vals[mainAt]), 1);
      ranked.unshift(r.vals[mainAt]);
    }
    const tint = (v) => { const i = ranked.indexOf(v); return i <= 0 ? '' : 'tint' + Math.min(i, 5); };

    return h('tr', null,
      h('th.matrix-key', { scope: 'row' },
        h('code', r.key),
        ui.button('Set in all files', { icon: 'check', iconOnly: true, kind: 'ghost', title: 'Set "' + r.key + '" in all of these files…', onclick: () => setAll(r.key, files, ranked[0] || '') })),
      files.map((file, i) => cell(file, r.key, r.vals[i], tint)));
  }

  function cell(file, key, value, tint) {
    const td = h('td.matrix-cell', { tabIndex: 0 });
    const paint = (v) => {
      td.className = 'matrix-cell ' + (v === undefined ? 'missing' : tint(v));
      td.replaceChildren(v === undefined ? h('span.val-missing', '·') : h('span.cell-text', v === '' ? '""' : v));
      td.title = v === undefined ? file.name + ' does not set ' + key + '. Click to add it.' : v;
    };
    paint(value);
    const edit = () => {
      if (td.querySelector('input')) return;
      const current = cfg.get(file.doc, key);
      const input = h('input.ctl', { type: 'text', value: current === undefined ? '' : current, spellcheck: false, 'aria-label': key + ' in ' + file.name });
      let done = false;
      const finish = (save) => {
        if (done) return;
        done = true;
        if (save && (current !== undefined || input.value !== '') && input.value !== current) {
          store.transact('Edit ' + key, (tx) => { tx.touch(file); cfg.set(file.doc, key, input.value); }, 'compare-cell');
        }
        paint(cfg.get(file.doc, key));
      };
      input.addEventListener('blur', () => finish(true));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        else if (e.key === 'Escape') { finish(false); td.focus(); }
      });
      td.replaceChildren(input);
      input.focus(); input.select();
    };
    td.addEventListener('click', edit);
    td.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === td) { e.preventDefault(); edit(); } });
    return td;
  }

  function setAll(key, files, suggestion) {
    ui.form('Set ' + key, [
      { name: 'value', label: 'Value', value: suggestion },
      { name: 'mode', label: 'Where', type: 'select', value: 'existing', options: [
        ['existing', 'Only in files that already set it'], ['upsert', 'In all ' + files.length + ' files (add where missing)'], ['remove', 'Remove it from all of these files']] },
    ], 'Apply').then((res) => {
      if (!res) return;
      store.transact((res.mode === 'remove' ? 'Remove ' : 'Set ') + key + ' in ' + files.length + ' files', (tx) => {
        for (const file of files) {
          const has = cfg.has(file.doc, key);
          if (res.mode === 'remove') { if (has) { tx.touch(file); cfg.remove(file.doc, key); } continue; }
          if (res.mode === 'existing' && !has) continue;
          tx.touch(file);
          cfg.set(file.doc, key, res.value);
        }
      }, 'compare');
    });
  }
})();
