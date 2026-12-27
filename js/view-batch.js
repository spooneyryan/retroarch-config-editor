/* Batch view: pick an operation, pick which files, preview, apply. */
(function () {
  'use strict';
  const RA = globalThis.RA;
  const { h, ui, store, cfg, batch } = RA;

  const V = (RA.views.batch = { id: 'batch', title: 'Batch' });
  const paramsByOp = {};
  let root, scope, opId = 'set', formEl, previewEl, listEl, inputs = {}, lastResults = null;

  V.mount = (el) => {
    root = el;
    scope = ui.scope('all', () => invalidate());
    listEl = h('div.op-list', { role: 'tablist', 'aria-label': 'Operations' });
    formEl = h('div.op-form');
    previewEl = h('div.op-preview');
    root.appendChild(h('div.batch', listEl, h('div.op-main', formEl, previewEl)));
  };

  V.render = () => {
    scope.refresh();
    ui.fill(listEl, batch.OPS.map((op) => h('button.op-item', {
      type: 'button', class: op.id === opId ? 'on' : '', role: 'tab', 'aria-selected': op.id === opId ? 'true' : 'false',
      onclick: () => { saveParams(); opId = op.id; V.render(); },
    }, h('strong', op.title), h('span', op.desc))));
    drawForm();
  };

  V.onStore = (evt) => {
    if (evt === 'select' && scope.value !== 'current') return;
    scope.refresh();
    if (evt === 'files') return V.render();
    invalidate();
  };

  function allKeys() {
    const set = new Set();
    for (const f of store.files) {
      for (const l of f.doc.lines) if (l.t === 'e') set.add(l.key);
      if (set.size > 6000) break;
    }
    return [...set].sort();
  }

  function saveParams() {
    const p = {};
    for (const name in inputs) p[name] = inputs[name].type === 'checkbox' ? inputs[name].checked : inputs[name].value;
    paramsByOp[opId] = p;
    return p;
  }

  function drawForm() {
    const op = batch.byId(opId);
    const saved = paramsByOp[opId] || {};
    inputs = {};
    const keyList = h('datalist#ra-batchkeys', null, allKeys().map((k) => h('option', { value: k })));
    const valueList = h('datalist#ra-batchvalues');

    const fields = op.fields.map((f) => {
      const initial = saved[f.name] !== undefined ? saved[f.name] : f.value;
      let input;
      if (f.type === 'checkbox') {
        input = h('input', { type: 'checkbox', checked: !!initial, onchange: invalidate });
        inputs[f.name] = input;
        return h('label.check', input, h('span', f.label));
      }
      if (f.type === 'select') {
        input = h('select', { onchange: invalidate }, f.options.map((o) => h('option', { value: o[0], selected: o[0] === initial }, o[1])));
      } else if (f.type === 'file') {
        const cur = initial || (store.selected() ? String(store.selected().id) : '');
        input = h('select', { onchange: invalidate }, store.files.filter((x) => !x.deleted).map((x) =>
          h('option', { value: String(x.id), selected: String(x.id) === String(cur) }, x.path)));
      } else {
        input = h('input', { type: 'text', value: initial || '', placeholder: f.placeholder || '', spellcheck: false, autocomplete: 'off', oninput: invalidate });
        if (f.type === 'key') input.setAttribute('list', 'ra-batchkeys');
        if (f.type === 'value') input.setAttribute('list', 'ra-batchvalues');
      }
      inputs[f.name] = input;
      return h('label.field', h('span.field-label', f.label), input, f.hint ? h('span.field-hint', f.hint) : null);
    });

    // Offer the values a key already has somewhere as suggestions for its new value.
    if (inputs.key && inputs.value) {
      const suggest = () => {
        const key = inputs.key.value.trim();
        const seen = new Set();
        for (const f of store.files) { const v = cfg.get(f.doc, key); if (v !== undefined) seen.add(v); if (seen.size > 40) break; }
        valueList.replaceChildren(...[...seen].map((v) => h('option', { value: v })));
      };
      inputs.key.addEventListener('input', suggest);
      suggest();
    }

    formEl.replaceChildren(
      h('h2.op-title', op.title),
      h('p.op-desc', op.desc),
      keyList, valueList,
      h('div.form', fields),
      h('div.op-run', scope.el,
        ui.button('Preview', { onclick: preview }),
        ui.button('Apply', { kind: 'primary', onclick: apply })),
      h('p.muted.small', 'Applying only changes the files in memory. Review everything under Changes, then save. Undo works on batch operations too.'));
    invalidate();
  }

  function invalidate() {
    lastResults = null;
    if (previewEl) previewEl.replaceChildren();
  }

  function compute() {
    const params = saveParams();
    const ctx = { store };
    const err = batch.validate(opId, params, ctx);
    if (err) { ui.toast(err, 'error'); return null; }
    try {
      return { params, results: batch.run(scope.files(), opId, params, ctx) };
    } catch (e) {
      ui.toast('Could not run this operation: ' + e.message, 'error');
      return null;
    }
  }

  function preview() {
    const out = compute();
    if (!out) return;
    lastResults = out.results;
    drawPreview(out.results);
  }

  function drawPreview(results) {
    const scoped = scope.files().length;
    const total = results.reduce((n, r) => n + r.changes.length, 0);
    previewEl.replaceChildren();
    if (!results.length) {
      previewEl.appendChild(h('div.empty', h('p', 'Nothing would change in the ' + scoped + ' files in scope.')));
      return;
    }
    previewEl.appendChild(h('div.summary', total + (total === 1 ? ' setting' : ' settings') + ' would change in ' + results.length + ' of ' + scoped + ' files.'));
    let budget = 600;
    const tbody = h('tbody');
    for (const r of results) {
      if (budget <= 0) break;
      tbody.appendChild(h('tr.group', null, h('td', { colSpan: 3 },
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); RA.app.openFile(r.file); } }, ui.kindBadge(r.file), ui.pathLabel(r.file)),
        h('span.muted', r.formatOnly ? '  formatting only' : '  ' + r.changes.length + (r.changes.length === 1 ? ' change' : ' changes')))));
      for (const c of r.changes) {
        if (budget-- <= 0) break;
        tbody.appendChild(h('tr', { class: c.before === undefined ? 'added' : c.after === undefined ? 'removed' : 'changed' },
          h('td.cell-key', h('code', c.key)),
          h('td', ui.showValue(c.before)),
          h('td', c.after === undefined ? h('span.val.val-missing', 'removed') : ui.showValue(c.after))));
      }
    }
    previewEl.appendChild(h('table.grid.preview', null,
      h('thead', null, h('tr', null, h('th', 'Setting'), h('th', 'Now'), h('th', 'After'))), tbody));
    if (budget <= 0) previewEl.appendChild(h('div.more.muted', 'Preview truncated. The full result appears under Changes after you apply.'));
  }

  function apply() {
    const out = compute();
    if (!out) return;
    if (!out.results.length) { drawPreview(out.results); return; }
    const op = batch.byId(opId);
    const total = out.results.reduce((n, r) => n + r.changes.length, 0);
    batch.commit(out.results, op.title, store);
    previewEl.replaceChildren(h('div.done',
      ui.icon('check'),
      h('span', 'Applied to ' + out.results.length + (out.results.length === 1 ? ' file' : ' files') + (total ? ' (' + total + ' settings).' : '.') + ' Not saved to disk yet.'),
      ui.button('Review changes', { onclick: () => RA.app.showView('changes') }),
      ui.button('Undo', { icon: 'undo', onclick: () => { store.undo(); } })));
    lastResults = null;
  }
})();
