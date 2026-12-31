/* Small DOM toolkit shared by every view: element builder, icons, dialogs,
 * toasts, typed value controls and the file-scope picker. */
(function () {
  'use strict';
  const RA = (globalThis.RA = globalThis.RA || {});
  const store = RA.store;

  /* h('div.row.modified#id', {attrs}, ...children) */
  function h(spec, attrs) {
    const parts = spec.split(/(?=[.#])/);
    const el = document.createElement(parts[0] || 'div');
    for (let i = 1; i < parts.length; i++) {
      if (parts[i][0] === '.') el.classList.add(parts[i].slice(1)); else el.id = parts[i].slice(1);
    }
    let kids = Array.prototype.slice.call(arguments, 1);
    if (attrs && typeof attrs === 'object' && !attrs.nodeType && !Array.isArray(attrs)) {
      kids = kids.slice(1);
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className += (el.className ? ' ' : '') + v;
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k === 'style') Object.assign(el.style, v);
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k in el && k !== 'list') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    append(el, kids);
    return el;
  }
  function append(el, kids) {
    for (const k of kids) {
      if (k == null || k === false) continue;
      if (Array.isArray(k)) append(el, k);
      else el.appendChild(k.nodeType ? k : document.createTextNode(String(k)));
    }
  }

  const ICONS = {
    folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    file: 'M6 3h8l4 4v14H6z M14 3v4h4',
    save: 'M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M7 3v5h8V3 M7 21v-7h10v7',
    undo: 'M9 14 4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
    redo: 'm15 14 5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3',
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M21 21l-4.3-4.3',
    x: 'M18 6 6 18 M6 6l12 12',
    trash: 'M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6',
    reset: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5',
    plus: 'M12 5v14 M5 12h14',
    chevron: 'm9 6 6 6-6 6',
    download: 'M12 3v12 M7 10l5 5 5-5 M5 21h14',
    settings: 'M4 6h10 M18 6h2 M4 12h2 M10 12h10 M4 18h12 M14 4v4 M6 10v4 M16 16v4',
    refresh: 'M21 12a9 9 0 1 1-3-6.7L21 8 M21 3v5h-5',
    eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    copy: 'M9 9h11v11H9z M5 15V4h11',
    alert: 'M12 3 2 20h20z M12 10v4 M12 17v.5',
    jump: 'M7 17 17 7 M9 7h8v8',
    check: 'm5 12 5 5 9-10',
    upload: 'M12 15V3 M7 8l5-5 5 5 M5 21h14',
    device: 'M3 9a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z M7 10.5v3 M5.5 12h3 M16 13.2h.01 M18 10.8h.01',
    archive: 'M3 4h18v5H3z M5 9v11h14V9 M10 13h4',
    up: 'M12 19V5 M6 11l6-6 6 6',
    down: 'M12 5v14 M6 13l6 6 6-6',
    edit: 'M4 20h4L19 9l-4-4L4 16z M13 7l4 4',
    pin: 'M6 3h12v18l-6-4-6 4z',
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', ICONS[name] || '');
    svg.appendChild(p);
    return svg;
  }

  function button(label, opts) {
    opts = opts || {};
    return h('button', {
      type: 'button',
      class: 'btn' + (opts.kind ? ' btn-' + opts.kind : '') + (opts.iconOnly ? ' btn-icon' : ''),
      title: opts.title || (opts.iconOnly ? label : null),
      'aria-label': opts.iconOnly ? label : null,
      disabled: !!opts.disabled,
      onclick: opts.onclick,
    }, opts.icon ? icon(opts.icon) : null, opts.iconOnly ? null : h('span', label));
  }

  /* ---- toasts ---- */
  function toast(message, kind, ms) {
    const host = document.getElementById('toasts');
    const el = h('div.toast' + (kind ? '.toast-' + kind : ''), { role: 'status' }, message);
    host.appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 250); }, ms || (kind === 'error' ? 7000 : 3500));
  }

  /* ---- dialogs ---- */
  // actions: [{label, value, kind}]. Resolves with the chosen value, or null on Escape / backdrop.
  function dialog(opts) {
    return new Promise((resolve) => {
      let result = null;
      const dlg = h('dialog.dialog' + (opts.wide ? '.wide' : ''), null,
        h('h2.dialog-title', opts.title),
        h('div.dialog-body', opts.content),
        h('div.dialog-actions', (opts.actions || [{ label: 'Close', value: null }]).map((a) =>
          button(a.label, {
            kind: a.kind,
            onclick: () => {
              if (a.validate && a.validate() === false) return;
              result = a.value; dlg.close();
            },
          }))));
      dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
      dlg.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') {
          const primary = dlg.querySelector('.dialog-actions .btn-primary, .dialog-actions .btn-danger');
          if (primary) { e.preventDefault(); primary.click(); }
        }
      });
      document.body.appendChild(dlg);
      dlg.showModal();
      const focus = dlg.querySelector('[data-autofocus]') || dlg.querySelector('.dialog-body input, .dialog-body select');
      if (focus) { focus.focus(); if (focus.select) focus.select(); }
    });
  }

  function confirm(title, message, okLabel, danger) {
    return dialog({
      title,
      content: typeof message === 'string' ? h('p', message) : message,
      actions: [{ label: 'Cancel', value: false }, { label: okLabel || 'OK', value: true, kind: danger ? 'danger' : 'primary' }],
    }).then((v) => v === true);
  }

  // fields: [{name, label, value, placeholder, hint, type: 'text' | 'select' | 'checkbox', options, list}]
  function form(title, fields, okLabel, intro) {
    const inputs = {};
    const body = h('div.form', intro ? h('p.form-intro', intro) : null, fields.map((f) => {
      let input;
      if (f.type === 'select') {
        input = h('select', null, f.options.map((o) => h('option', { value: o[0], selected: o[0] === f.value }, o[1])));
      } else if (f.type === 'checkbox') {
        input = h('input', { type: 'checkbox', checked: !!f.value });
        inputs[f.name] = input;
        return h('label.check', input, h('span', f.label));
      } else {
        input = h('input', { type: 'text', value: f.value || '', placeholder: f.placeholder || '', spellcheck: false, autocomplete: 'off' });
        if (f.list) input.setAttribute('list', f.list);
      }
      inputs[f.name] = input;
      return h('label.field', h('span.field-label', f.label), input, f.hint ? h('span.field-hint', f.hint) : null);
    }));
    return dialog({
      title, content: body,
      actions: [{ label: 'Cancel', value: false }, { label: okLabel || 'OK', value: true, kind: 'primary' }],
    }).then((ok) => {
      if (!ok) return null;
      const out = {};
      for (const k in inputs) out[k] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value;
      return out;
    });
  }

  /* ---- typed value controls ---- */

  // Shared <datalist> of keyboard key names for bind fields.
  function ensureKeyList() {
    if (document.getElementById('ra-keynames')) return;
    document.body.appendChild(h('datalist#ra-keynames', null, RA.schema.keyNames.map((k) => h('option', { value: k }))));
  }

  /* Builds an editor for one value. info comes from schema.describe().
   * onCommit(newValue) fires when the user finishes an edit.
   * The returned element has .setValue(v) for programmatic updates. */
  function control(info, value, onCommit) {
    let current = value;
    const commit = (v) => { if (v !== current) { current = v; onCommit(v); } };
    let el;

    if (info.type === 'bool') {
      const input = h('input', { type: 'checkbox', checked: value === 'true', onchange: () => commit(input.checked ? 'true' : 'false') });
      el = h('label.switch', { title: 'true / false' }, input, h('span.switch-track'), h('span.switch-text', value));
      el.setValue = (v) => { current = v; input.checked = v === 'true'; el.lastChild.textContent = v; };
      input.addEventListener('change', () => { el.lastChild.textContent = input.checked ? 'true' : 'false'; });
      return el;
    }

    if (info.type === 'enum' && info.options) {
      const sel = h('select.ctl');
      const fill = (v) => {
        sel.replaceChildren();
        let found = false;
        for (const [val, label] of info.options) {
          if (val === v) found = true;
          sel.appendChild(h('option', { value: val }, val === label ? label : val + ' — ' + label));
        }
        if (!found) sel.appendChild(h('option', { value: v }, v === '' ? '(empty)' : v + ' (custom)'));
        sel.appendChild(h('option', { value: '\u0000custom' }, 'Custom value…'));
        sel.value = v;
      };
      fill(value);
      sel.addEventListener('change', () => {
        if (sel.value !== '\u0000custom') return commit(sel.value);
        form('Custom value', [{ name: 'v', label: info.key || 'Value', value: current }], 'Set').then((res) => {
          const v = res ? RA.cfg.sanitizeValue(res.v) : current;
          fill(v); commit(v);
        });
      });
      sel.setValue = (v) => { current = v; fill(v); };
      return sel;
    }

    const input = h('input.ctl', { type: 'text', value, spellcheck: false, autocomplete: 'off' });
    if ((info.type === 'int' || info.type === 'float') && info.known && info.min !== undefined) {
      input.type = 'number';
      input.min = info.min; input.max = info.max; input.step = info.step || 'any';
      input.classList.add('ctl-num');
    } else if (info.type === 'int' || info.type === 'float') {
      input.inputMode = 'decimal';
      input.classList.add('ctl-num');
    } else if (info.type === 'path' || info.type === 'dir') {
      input.classList.add('ctl-path');
    } else if (info.type === 'bind') {
      input.classList.add('ctl-bind');
      if (info.keyboard) { ensureKeyList(); input.setAttribute('list', 'ra-keynames'); }
    } else if (info.type === 'secret') {
      input.type = 'password';
    }
    input.addEventListener('change', () => {
      const v = RA.cfg.sanitizeValue(input.value);
      if (v !== input.value) input.value = v;
      commit(v);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { input.value = current; input.blur(); }
      else if (e.key === 'Enter') input.blur();
    });

    if (info.type === 'secret') {
      el = h('span.secret', input, button('Show or hide', {
        icon: 'eye', iconOnly: true, kind: 'ghost',
        onclick: () => { input.type = input.type === 'password' ? 'text' : 'password'; },
      }));
    } else {
      el = input;
    }
    el.setValue = (v) => { current = v; input.value = v; };
    return el;
  }

  /* ---- scope picker: which files a search / compare / batch run covers ---- */

  const SCOPE_GROUPS = {
    all: { label: 'All files', test: () => true },
    checked: { label: 'Ticked in the sidebar', test: (f) => store.checked.has(f.id) },
    current: { label: 'Current file only', test: (f) => f.id === store.selectedId },
    configs: { label: 'retroarch.cfg + overrides', test: (f) => f.kind === 'main' || f.kind === 'core-override' || f.kind === 'content-override' },
    overrides: { label: 'All overrides', test: (f) => f.kind === 'core-override' || f.kind === 'content-override' },
  };

  function scopeFiles(value) {
    const g = SCOPE_GROUPS[value];
    const test = g ? g.test : (f) => f.kind === value.replace(/^kind:/, '');
    return store.files.filter((f) => !f.deleted && test(f));
  }

  function scope(initial, onChange) {
    const sel = h('select.scope-select', { onchange: () => { api.value = sel.value; onChange(sel.value); } });
    const api = {
      value: initial,
      el: h('label.scope', h('span', 'In'), sel),
      files: () => scopeFiles(api.value),
      refresh() {
        const present = new Set(store.files.map((f) => f.kind));
        const optsList = Object.keys(SCOPE_GROUPS).map((k) => [k, SCOPE_GROUPS[k].label]);
        for (const k of store.KIND_ORDER) if (present.has(k)) optsList.push(['kind:' + k, 'Only: ' + store.KINDS[k].label]);
        if (!optsList.some((o) => o[0] === api.value)) api.value = 'all';
        sel.replaceChildren();
        for (const [val, label] of optsList) {
          sel.appendChild(h('option', { value: val }, label + ' (' + scopeFiles(val).length + ')'));
        }
        sel.value = api.value;
      },
    };
    api.refresh();
    return api;
  }

  function debounce(fn, ms) {
    let t = null;
    return function () {
      const args = arguments;
      clearTimeout(t);
      t = setTimeout(() => fn.apply(null, args), ms);
    };
  }

  function kindBadge(file) {
    return h('span.badge.kind-' + file.kind, { title: store.KINDS[file.kind].label }, store.KINDS[file.kind].badge);
  }

  // "config/Snes9x/" in muted text followed by the file name.
  function pathLabel(file) {
    return h('span.path', file.dir ? h('span.path-dir', file.dir + '/') : null, h('span.path-name', file.name));
  }

  function showValue(v) {
    return v === undefined ? h('span.val.val-missing', 'not set') : h('code.val', v === '' ? '""' : v);
  }

  // Replace an element's children, skipping null / false like h() does.
  function fill(el) {
    el.replaceChildren();
    append(el, Array.prototype.slice.call(arguments, 1));
    return el;
  }

  RA.h = h;
  RA.ui = { fill, icon, button, toast, dialog, confirm, form, control, scope, scopeFiles, debounce, kindBadge, pathLabel, showValue };
  RA.views = {};
})();
