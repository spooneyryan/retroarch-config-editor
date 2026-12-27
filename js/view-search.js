/* Search view: find settings across every file, edit them in place, or change all matches at once. */
(function () {
  'use strict';
  const RA = globalThis.RA;
  const { h, ui, store, cfg } = RA;

  const V = (RA.views.search = { id: 'search', title: 'Search' });
  const state = { q: '', inKeys: true, inValues: true, regex: false, matchCase: false, limit: 300 };
  let root, scope, results = [], listEl, summaryEl, bulkEl, inputEl;

  V.mount = (el) => {
    root = el;
    scope = ui.scope('all', () => run());
    inputEl = h('input.filter.search-main', {
      type: 'search', placeholder: 'Search every file: a key like video_shader_enable, or part of a value like D:\\Games', spellcheck: false,
      'aria-label': 'Search all files', value: state.q,
      oninput: ui.debounce(() => { state.q = inputEl.value; state.limit = 300; run(); }, 150),
    });
    const opt = (label, prop) => h('label.chip-toggle',
      h('input', { type: 'checkbox', checked: state[prop], onchange: (e) => { state[prop] = e.target.checked; run(); } }), h('span', label));
    summaryEl = h('div.summary');
    bulkEl = h('div.bulk');
    listEl = h('div.results');
    root.append(
      h('div.view-tools', inputEl, opt('Keys', 'inKeys'), opt('Values', 'inValues'), opt('Regex', 'regex'), opt('Match case', 'matchCase'), scope.el),
      h('div.view-bar', summaryEl, bulkEl),
      listEl);
  };

  V.render = () => { scope.refresh(); run(); };
  V.focus = () => { if (inputEl) { inputEl.focus(); inputEl.select(); } };
  V.setQuery = (q) => { state.q = q; if (inputEl) inputEl.value = q; };

  V.onStore = (evt, data) => {
    if (evt === 'change' && data.origin === 'search-row') return;
    if (evt === 'select') { scope.refresh(); if (scope.value === 'current') run(); return; }
    V.render();
  };

  function matcher() {
    const q = state.q;
    if (!q) return null;
    if (state.regex) {
      let re;
      try { re = new RegExp(q, state.matchCase ? '' : 'i'); } catch (e) { return { error: e.message }; }
      return { test: (s) => re.test(s) };
    }
    const needle = state.matchCase ? q : q.toLowerCase();
    return { test: (s) => (state.matchCase ? s : s.toLowerCase()).includes(needle) };
  }

  function run() {
    results = [];
    const m = matcher();
    listEl.replaceChildren();
    bulkEl.replaceChildren();
    if (!m) {
      summaryEl.textContent = 'Type to search ' + scope.files().length + ' files.';
      return;
    }
    if (m.error) { summaryEl.textContent = 'Invalid regular expression: ' + m.error; return; }
    const fileSet = new Set();
    for (const file of scope.files()) {
      for (const line of file.doc.lines) {
        if (line.t !== 'e') continue;
        if ((state.inKeys && m.test(line.key)) || (state.inValues && m.test(line.value))) {
          results.push({ file, line });
          fileSet.add(file);
        }
      }
    }
    summaryEl.textContent = results.length
      ? results.length + (results.length === 1 ? ' match in ' : ' matches in ') + fileSet.size + (fileSet.size === 1 ? ' file' : ' files')
      : 'No matches.';
    if (!results.length) return;

    const bulkInput = h('input.ctl', { type: 'text', placeholder: 'new value', spellcheck: false, 'aria-label': 'New value for all matches' });
    bulkEl.append(
      h('span.muted', 'All ' + results.length + ':'),
      bulkInput,
      ui.button('Set value', { onclick: () => bulkSet(bulkInput.value) }),
      ui.button('Remove', { icon: 'trash', kind: 'danger-ghost', onclick: bulkRemove }));

    const shown = results.slice(0, state.limit);
    const table = h('table.grid', null,
      h('thead', null, h('tr', null, h('th', 'File'), h('th', 'Key'), h('th', 'Value'), h('th', ''))),
      h('tbody', null, shown.map(resultRow)));
    listEl.appendChild(table);
    if (results.length > shown.length) {
      listEl.appendChild(h('div.more', ui.button('Show ' + Math.min(500, results.length - shown.length) + ' more', {
        onclick: () => { state.limit += 500; run(); },
      })));
    }
  }

  function resultRow(r) {
    const { file, line } = r;
    const input = h('input.ctl', { type: 'text', value: line.value, spellcheck: false, 'aria-label': 'Value of ' + line.key });
    input.addEventListener('change', () => {
      store.transact('Edit ' + line.key, (tx) => { tx.touch(file); cfg.setLineValue(line, input.value); }, 'search-row');
      input.value = line.value;
      tr.classList.toggle('modified', store.baseValue(file, line) !== line.value);
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    const tr = h('tr', { class: store.baseValue(file, line) !== line.value ? 'modified' : '' },
      h('td.cell-file', h('a', { href: '#', title: 'Open in the editor', onclick: (e) => { e.preventDefault(); RA.app.openLine(file, line); } },
        ui.kindBadge(file), ui.pathLabel(file))),
      h('td.cell-key', h('code', line.key)),
      h('td.cell-val', input),
      h('td.cell-act', ui.button('Remove from this file', {
        icon: 'trash', iconOnly: true, kind: 'ghost',
        onclick: () => store.transact('Remove ' + line.key, (tx) => { tx.touch(file); cfg.removeLine(file.doc, line); }, 'search'),
      })));
    return tr;
  }

  function bulkSet(value) {
    const n = results.length;
    const changed = store.transact('Set ' + n + ' search matches', (tx) => {
      for (const r of results) { tx.touch(r.file); cfg.setLineValue(r.line, value); }
    }, 'search');
    ui.toast(changed.length ? 'Set ' + n + ' values in ' + changed.length + ' files. Nothing is written until you save.' : 'Every match already has that value.');
  }

  async function bulkRemove() {
    const n = results.length;
    const ok = await ui.confirm('Remove ' + n + ' settings?',
      'This removes every matching line from its file. You can undo it, and nothing is written to disk until you save.', 'Remove', true);
    if (!ok) return;
    const drop = new Map();
    for (const r of results) { if (!drop.has(r.file)) drop.set(r.file, new Set()); drop.get(r.file).add(r.line); }
    store.transact('Remove ' + n + ' search matches', (tx) => {
      for (const [file, lines] of drop) { tx.touch(file); file.doc.lines = file.doc.lines.filter((l) => !lines.has(l)); }
    }, 'search');
  }
})();
