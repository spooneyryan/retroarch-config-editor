/* Tasks view: pages that gather related settings in one place, whichever part
 * of RetroArch's menu or whichever file they come from. See pages.js for the data. */
(function () {
  'use strict';
  const RA = globalThis.RA;
  const { h, ui, store, cfg, schema, pages } = RA;

  const V = (RA.views.tasks = { id: 'tasks', title: 'Tasks' });
  const state = { pageId: null, targetPath: null, filter: '', modifiedOnly: false, editing: false, lastPinPage: null };
  const collapsedByPage = new Map(); // page id -> Set of collapsed section objects
  const lateToggled = new Set();     // sections whose "not in this file" rows were opened or closed by hand
  const NEW = '\u0000new';
  let root, cur = null;              // cur = { page, target, sections, rows, formEl, railEl }
  let warnedStorage = false;

  V.mount = (el) => {
    root = el;
    state.pageId = (RA.app.prefs.taskPage && pages.get(RA.app.prefs.taskPage) ? RA.app.prefs.taskPage : null) || pages.builtin[0].id;
  };

  V.onStore = (evt, data) => {
    if (evt === 'select' || evt === 'checked') return;
    if (evt === 'change' && data.origin === 'tasks-row' && cur) {
      for (const row of cur.rows) row.refresh();
      return;
    }
    V.render(true);
  };

  // Show a page (used by the "Open page" link after pinning from the Editor).
  V.open = (id) => {
    if (pages.get(id)) { state.pageId = id; RA.app.setPref('taskPage', id); }
    V.stale = true;
    RA.app.showView('tasks');
  };

  function persist() {
    if (pages.save() || warnedStorage) return;
    warnedStorage = true;
    ui.toast('This browser will not store your pages, so they last only until you close this tab. Export them to keep them.', 'error');
  }

  function selectPage(id) {
    state.pageId = id;
    state.filter = '';
    state.modifiedOnly = false;
    RA.app.setPref('taskPage', id);
    V.render();
  }

  function collapsedSet(page) {
    let set = collapsedByPage.get(page.id);
    if (!set) {
      set = new Set(page.sections.filter((s) => s.collapsed));
      collapsedByPage.set(page.id, set);
    }
    return set;
  }

  function pickTarget() {
    let t = state.targetPath ? store.byPath(state.targetPath) : null;
    if (!t || t.deleted || !pages.isConfig(t)) t = store.mainFile() || pages.targets()[0] || null;
    state.targetPath = t ? t.path : null;
    return t;
  }

  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');

  /* ---------------------------------------------------------------- render */
  V.render = (keepScroll) => {
    const prev = cur;
    const page = pages.get(state.pageId) || pages.builtin[0];
    state.pageId = page.id;
    if (page.builtin) state.editing = false;
    cur = { page, target: pickTarget(), sections: [], rows: [], over: new Map() };

    cur.railEl = buildRail(page);
    cur.formEl = h('div.ed-form.tk-form' + (state.editing ? '.editing' : ''));
    cur.emptyEl = h('div.empty', { hidden: true });
    cur.formEl.appendChild(cur.emptyEl);
    root.replaceChildren(h('div.tk-body', cur.railEl, h('div.tk-main', buildHead(page), buildTools(page), cur.formEl)));

    buildSections();
    applyFilter();
    if (prev && prev.railEl) cur.railEl.scrollTop = prev.railEl.scrollTop;
    if (keepScroll && prev && prev.page === page) cur.formEl.scrollTop = prev.formEl.scrollTop;
  };

  function buildRail(page) {
    const item = (p) => h('button.rail-item' + (p.id === page.id ? '.on' : ''), {
      type: 'button', title: p.desc || null, 'aria-current': p.id === page.id ? 'page' : null, onclick: () => selectPage(p.id),
    }, h('span', p.title));
    const mine = pages.custom();
    return h('nav.tk-rail', { 'aria-label': 'Task pages' },
      h('div.tk-rail-head', 'Built in'), pages.builtin.map(item),
      h('div.tk-rail-head', 'Your pages'),
      mine.length ? mine.map(item) : h('p.tk-rail-empty', 'None yet.'),
      h('div.tk-rail-acts',
        ui.button('New page', { icon: 'plus', onclick: newPage }),
        ui.button('Import pages', { icon: 'upload', iconOnly: true, title: 'Add pages from a file exported here', onclick: importPages }),
        mine.length > 1 ? ui.button('Export all your pages', { icon: 'download', iconOnly: true, onclick: () => exportPages(mine) }) : null));
  }

  function buildHead(page) {
    const acts = page.builtin
      ? [ui.button('Customise a copy', {
        icon: 'copy', title: 'Make a page of your own that starts with these settings',
        onclick: () => { const c = pages.copy(page); persist(); state.editing = true; selectPage(c.id); ui.toast('Created "' + c.title + '" under Your pages.'); },
      })]
      : [
        ui.button('Add settings', { icon: 'plus', onclick: () => addSettings(page) }),
        ui.button('Add rule', { icon: 'search', title: 'Gather every setting whose key fits a pattern', onclick: () => editRule(page) }),
        h('label.chip-toggle', { title: 'Reorder and remove settings and sections' },
          h('input', { type: 'checkbox', checked: state.editing, onchange: (e) => { state.editing = e.target.checked; V.render(true); } }),
          h('span', 'Edit layout')),
        ui.button('Rename this page', { icon: 'edit', iconOnly: true, onclick: () => renamePage(page) }),
        ui.button('Duplicate this page', { icon: 'copy', iconOnly: true, onclick: () => { const c = pages.copy(page); persist(); selectPage(c.id); } }),
        ui.button('Export this page as a file', { icon: 'download', iconOnly: true, onclick: () => exportPages([page]) }),
        ui.button('Delete this page', { icon: 'trash', iconOnly: true, onclick: () => deletePage(page) }),
      ];
    return h('div.tk-head',
      h('div.tk-title', h('h2', page.title, page.builtin ? null : h('span.tag.tag-new', 'yours')), page.desc ? h('p', page.desc) : null),
      h('div.ed-actions.tk-actions', acts));
  }

  function fileOptions(files, short) {
    const out = [];
    const label = (f) => (!short ? f.path : f.kind === 'content-override' && f.core ? f.core + ' / ' + f.name : f.name);
    for (const kind of store.KIND_ORDER) {
      const group = files.filter((f) => f.kind === kind);
      if (group.length) out.push(h('optgroup', { label: store.KINDS[kind].label }, group.map((f) => h('option', { value: f.path, title: f.path }, label(f)))));
    }
    return out;
  }

  function buildTools(page) {
    const list = pages.targets();
    const filterInput = h('input.filter', {
      type: 'search', placeholder: 'Filter this page…', value: state.filter, spellcheck: false, 'aria-label': 'Filter this page',
      oninput: ui.debounce(() => { state.filter = filterInput.value; applyFilter(); }, 120),
    });
    let apply = null;
    if (pages.needsTarget(page) && list.length) {
      const sel = h('select.tk-target', {
        'aria-label': 'File this page edits',
        title: 'Point the page at an override to see and change what that core or game uses.',
        onchange: () => { state.targetPath = sel.value; V.render(); },
      }, fileOptions(list, true));
      sel.value = cur.target.path;
      apply = h('label.tk-apply', h('span', 'Editing'), sel);
    }
    return h('div.ed-tools', apply, filterInput,
      h('label.chip-toggle', { title: 'Only settings changed since the files were loaded' },
        h('input', { type: 'checkbox', checked: state.modifiedOnly, onchange: (e) => { state.modifiedOnly = e.target.checked; applyFilter(); } }),
        h('span', 'Modified')));
  }

  /* ---------------------------------------------------------------- sections */
  function buildSections() {
    const { page, target } = cur;
    const set = collapsedSet(page);
    for (const rs of pages.resolve(page, target)) {
      const def = page.sections[rs.index];
      const sec = { def, specs: rs.rows, rows: [], late: [], built: false };
      sec.countEl = h('span.sec-count');
      sec.bodyEl = h('div.sec-body');
      sec.el = h('section.sec',
        h('div.tk-sec-head',
          h('button.sec-head', {
            type: 'button',
            onclick: () => { if (set.has(def)) set.delete(def); else set.add(def); applyFilter(); },
          }, ui.icon('chevron'), h('span.sec-title', rs.title), sec.countEl),
          state.editing ? sectionTools(page, def) : null),
        sec.bodyEl);
      cur.sections.push(sec);
      cur.formEl.appendChild(sec.el);
    }
    if (state.editing) {
      cur.formEl.appendChild(h('div.tk-foot', ui.button('Add section', { icon: 'plus', onclick: () => addSection(page) })));
    }
  }

  function sectionTools(page, def) {
    const i = page.sections.indexOf(def);
    const move = (d) => {
      page.sections.splice(i, 1);
      page.sections.splice(i + d, 0, def);
      persist(); V.render(true);
    };
    return h('div.tk-sec-tools',
      ui.button('Add settings to this section', { icon: 'plus', iconOnly: true, kind: 'ghost', onclick: () => addSettings(page, def.title) }),
      ui.button('Rename this section', { icon: 'edit', iconOnly: true, kind: 'ghost', onclick: () => renameSection(def) }),
      ui.button('Move section up', { icon: 'up', iconOnly: true, kind: 'ghost', disabled: i === 0, onclick: () => move(-1) }),
      ui.button('Move section down', { icon: 'down', iconOnly: true, kind: 'ghost', disabled: i === page.sections.length - 1, onclick: () => move(1) }),
      ui.button('Remove this section from the page', { icon: 'trash', iconOnly: true, kind: 'ghost', onclick: () => removeSection(page, def) }));
  }

  function ensureBuilt(sec) {
    if (sec.built) return;
    sec.built = true;
    const body = sec.bodyEl;
    if (sec.def.note) body.appendChild(h('p.tk-note', sec.def.note));
    sec.rows = sec.specs.map((spec) => buildRow(sec, spec));
    if (state.editing) {
      // Page order, with each rule shown above the rows it produced.
      sec.def.items.forEach((item, i) => {
        const mine = sec.rows.filter((r) => r.spec.item === i);
        if (item.match) body.appendChild(ruleHead(sec.def, item, i, mine.length));
        for (const r of mine) body.appendChild(r.el);
      });
      if (!sec.def.items.length) body.appendChild(h('p.tk-note', 'Nothing in this section yet.'));
      return;
    }
    // Settings the file does not have go last, behind a toggle.
    sec.late = sec.rows.filter((r) => r.missing);
    for (const r of sec.rows) if (!r.missing) body.appendChild(r.el);
    if (sec.late.length) {
      sec.moreBtn = h('button.tk-more', {
        type: 'button',
        onclick: () => { if (lateToggled.has(sec.def)) lateToggled.delete(sec.def); else lateToggled.add(sec.def); applyFilter(); },
      });
      sec.lateEl = h('div.tk-late', sec.late.map((r) => r.el));
      body.append(sec.moreBtn, sec.lateEl);
    }
  }

  function describeRule(item) {
    if (!item.across) return 'in the file the page is editing';
    return 'in every ' + item.across.map((k) => store.KINDS[k].label.toLowerCase()).filter((v, i, a) => a.indexOf(v) === i).join(' and ') + ' file';
  }

  function ruleHead(def, item, i, count) {
    return h('div.tk-rule',
      h('span', 'Rule: keys fitting ', h('code', item.match), ' ' + describeRule(item) + ' · ' + plural(count, 'setting')),
      h('span.spacer'),
      ui.button('Change this rule', { icon: 'edit', iconOnly: true, kind: 'ghost', onclick: () => editRule(cur.page, def, i) }),
      layoutButtons(def, i));
  }

  function layoutButtons(def, i) {
    const move = (d) => {
      const [item] = def.items.splice(i, 1);
      def.items.splice(i + d, 0, item);
      persist(); V.render(true);
    };
    return [
      ui.button('Move up', { icon: 'up', iconOnly: true, kind: 'ghost', disabled: i === 0, onclick: () => move(-1) }),
      ui.button('Move down', { icon: 'down', iconOnly: true, kind: 'ghost', disabled: i === def.items.length - 1, onclick: () => move(1) }),
      ui.button('Take off this page', { icon: 'x', iconOnly: true, kind: 'ghost', onclick: () => { def.items.splice(i, 1); persist(); V.render(true); } }),
    ];
  }

  /* ---------------------------------------------------------------- rows */
  function overridersOf(file) {
    if (!cur.over.has(file)) cur.over.set(file, pages.overriders(file));
    return cur.over.get(file);
  }

  function whereChip(file, getLine) {
    const name = file.core && file.base !== file.core ? file.core + ' / ' + file.base : file.base;
    return h('a.tk-where', {
      href: '#', title: 'Open ' + file.path + ' in the Editor',
      onclick: (e) => { e.preventDefault(); const line = getLine(); if (line) RA.app.openLine(file, line); else RA.app.openFile(file); },
    }, ui.kindBadge(file), h('span', name));
  }

  function buildRow(sec, spec) {
    const { file, key } = spec;
    const explicit = !sec.def.items[spec.item].match;
    const row = { spec, sec, missing: false, isModified: () => false, refresh: () => {}, shown: () => '' };
    cur.rows.push(row);

    if (!file) {
      // Pinned to a file that is not in the folder that is open.
      row.missing = true;
      row.hay = (key + ' ' + spec.path).toLowerCase();
      row.el = h('div.tk-item', h('div.row.tk-row.unset',
        h('div.row-main', h('div.row-label', schema.humanize(key)),
          h('div.row-sub', h('code.row-key', key), h('span.row-inh.same', spec.path + ' is not loaded'))),
        h('div.row-ctl'),
        h('div.row-acts', state.editing ? layoutButtons(sec.def, spec.item) : null)));
      return row;
    }

    let st = pages.look(file, key);
    const info = schema.describe(key, st.value, file.kind);
    const blank = info.type === 'bool' ? 'false' : '';
    let shown = st.value === undefined ? blank : st.value;
    row.missing = st.state === 'absent' && spec.origin === 'target';
    row.hay = (key + ' ' + info.label + ' ' + info.desc + (spec.origin === 'target' ? '' : ' ' + file.path)).toLowerCase();
    row.shown = () => shown;

    const edit = (label, fn) => store.transact(label + ' ' + key, (tx) => { tx.touch(file); fn(); }, 'tasks-row');
    const commit = (v) => { shown = v; edit('Edit', () => cfg.set(file.doc, key, v)); };
    const ctl = ui.control(info, shown, commit);

    const statusEl = h('span.row-inh');
    const addBtn = ui.button('Add to this file with the value shown', { icon: 'plus', iconOnly: true, kind: 'ghost', onclick: () => edit('Add', () => cfg.set(file.doc, key, shown)) });
    const resetBtn = ui.button('Reset', {
      icon: 'reset', iconOnly: true, kind: 'ghost',
      onclick: () => {
        const base = st.line ? store.baseValue(file, st.line) : (file.baseMap.get(key) || [])[0];
        edit('Reset', () => {
          if (base === undefined) cfg.remove(file.doc, key);
          else if (st.line) cfg.setLineValue(st.line, base);
          else cfg.add(file.doc, key, base);
        });
      },
    });
    const delBtn = ui.button('Remove this setting from the file', { icon: 'trash', iconOnly: true, kind: 'ghost', onclick: () => edit('Remove', () => cfg.remove(file.doc, key)) });

    // Overrides layered on top of this file that set the same key.
    const others = overridersOf(file).map((f) => ({ file: f, value: cfg.get(f.doc, key) })).filter((o) => o.value !== undefined);
    const othersEl = h('div.tk-others', { hidden: true });
    const elseBtn = others.length ? h('button.tk-else', {
      type: 'button', title: 'Files that override this setting. Click to list them.',
      onclick: () => {
        if (!othersEl.firstChild) {
          for (const o of others) {
            othersEl.appendChild(h('div.tk-other', ui.kindBadge(o.file), ui.pathLabel(o.file), ui.showValue(o.value),
              h('a', { href: '#', onclick: (e) => { e.preventDefault(); const l = cfg.find(o.file.doc, key)[0]; if (l) RA.app.openLine(o.file, l); else RA.app.openFile(o.file); } }, 'Open')));
          }
        }
        othersEl.hidden = !othersEl.hidden;
      },
    }, plural(others.length, 'override')) : null;

    const rowEl = h('div.row.tk-row',
      h('div.row-main',
        h('div.row-label', info.label),
        h('div.row-sub', h('code.row-key', key), spec.origin === 'target' ? null : whereChip(file, () => st.line), statusEl, elseBtn),
        info.desc ? h('div.row-desc', info.desc) : null),
      h('div.row-ctl', ctl),
      h('div.row-acts', state.editing ? (explicit ? layoutButtons(sec.def, spec.item) : null) : [addBtn, resetBtn, delBtn]));
    row.el = h('div.tk-item', rowEl, othersEl);

    row.isModified = () => {
      if (st.line) {
        const base = store.baseValue(file, st.line);
        return base === undefined ? !file.isNew : base !== st.line.value;
      }
      return !file.isNew && file.baseMap.has(key);
    };

    row.refresh = () => {
      st = pages.look(file, key);
      const val = st.value === undefined ? blank : st.value;
      if (val !== shown) { shown = val; ctl.setValue(val); }
      const mod = row.isModified();
      const inh = st.inherited;
      rowEl.classList.toggle('modified', mod);
      rowEl.classList.toggle('unset', st.state !== 'set');
      addBtn.hidden = st.state === 'set' || shown === '';
      delBtn.hidden = st.state !== 'set';
      resetBtn.hidden = !mod;
      resetBtn.title = !st.line ? 'Removed since loading. Click to put it back.'
        : store.baseValue(file, st.line) === undefined ? 'Added since loading. Click to remove it again.'
          : 'Reset to the loaded value: ' + (store.baseValue(file, st.line) === '' ? '""' : store.baseValue(file, st.line));
      statusEl.hidden = false;
      statusEl.removeAttribute('title');
      if (st.state === 'absent') {
        statusEl.className = 'row-inh same';
        statusEl.textContent = 'not in ' + file.name;
        statusEl.title = 'RetroArch uses its built-in default. Change the value, or press +, to add the setting to this file.';
      } else if (st.state === 'inherited') {
        statusEl.className = 'row-inh same';
        statusEl.textContent = 'not overridden; ' + inh.file.name + ' applies';
        statusEl.title = 'Change the value, or press +, to override it in ' + file.name + '.';
      } else if (inh) {
        const same = inh.value === st.line.value;
        statusEl.className = 'row-inh' + (same ? ' same' : '');
        statusEl.textContent = same ? 'same as ' + inh.file.name : inh.file.name + ': ' + (inh.value === '' ? '""' : inh.value);
      } else {
        statusEl.hidden = true;
      }
      if (elseBtn) elseBtn.classList.toggle('differs', others.some((o) => o.value !== val));
    };
    row.refresh();
    return row;
  }

  /* ---------------------------------------------------------------- filtering */
  function applyFilter() {
    if (!cur) return;
    const { page } = cur;
    const terms = state.filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const active = terms.length > 0 || state.modifiedOnly;
    const set = collapsedSet(page);
    let total = 0;
    for (const sec of cur.sections) {
      const open = active || !set.has(sec.def);
      let visible = sec.specs.length;
      if (open) {
        ensureBuilt(sec);
        visible = 0;
        for (const row of sec.rows) {
          let ok = !state.modifiedOnly || row.isModified();
          if (ok && terms.length) {
            const val = row.shown().toLowerCase();
            ok = terms.every((t) => row.hay.includes(t) || val.includes(t));
          }
          row.el.hidden = !ok;
          if (ok) visible++;
        }
        if (sec.moreBtn) {
          const n = sec.late.length;
          const showLate = active || (!page.builtin !== lateToggled.has(sec.def));
          sec.lateEl.hidden = !showLate;
          sec.moreBtn.hidden = active;
          const where = cur.target ? cur.target.name : 'the loaded files';
          sec.moreBtn.textContent = (showLate ? 'Hide ' : 'Show ') + plural(n, 'setting') + ' not in ' + where;
        }
      }
      total += visible;
      sec.el.hidden = visible === 0 && !state.editing;
      sec.el.classList.toggle('collapsed', !open);
      sec.countEl.textContent = active ? visible + ' of ' + sec.specs.length : String(sec.specs.length);
    }
    const nothing = total === 0 && !(state.editing && page.sections.length);
    cur.emptyEl.hidden = !nothing;
    if (nothing) ui.fill(cur.emptyEl, emptyMessage(page, active));
  }

  function emptyMessage(page, active) {
    if (active) return h('p', 'Nothing on this page matches the filter.');
    if (!page.sections.some((s) => s.items.length)) {
      return [
        h('p', 'This page is empty.'),
        h('p', 'Use "Add settings" to pick them from a list, or "Add rule" to gather every setting whose name fits a pattern.'),
        h('p', 'In the Editor, the bookmark button on any row sends that setting to a page.'),
      ];
    }
    if (pages.needsTarget(page) && !cur.target) return h('p', 'This page edits retroarch.cfg or an override, and none is loaded.');
    return h('p', 'None of the settings on this page are in the loaded files.');
  }

  /* ---------------------------------------------------------------- page actions */
  function newPage() {
    ui.form('New page', [
      { name: 'title', label: 'Name', placeholder: 'Handheld setup' },
      { name: 'desc', label: 'What it is for (optional)' },
    ], 'Create').then((res) => {
      if (!res) return;
      const page = pages.create(res.title, res.desc);
      persist();
      selectPage(page.id);
    });
  }

  function renamePage(page) {
    ui.form('Rename page', [
      { name: 'title', label: 'Name', value: page.title },
      { name: 'desc', label: 'What it is for (optional)', value: page.desc },
    ], 'Save').then((res) => {
      if (!res) return;
      const clean = pages.normalizePage({ title: res.title, desc: res.desc });
      if (!clean) return ui.toast('A page needs a name.', 'error');
      page.title = clean.title;
      page.desc = clean.desc;
      persist(); V.render(true);
    });
  }

  function deletePage(page) {
    const n = page.sections.reduce((sum, s) => sum + s.items.length, 0);
    ui.confirm('Delete "' + page.title + '"?', 'The page and its ' + plural(n, 'entry', 'entries') + ' are removed. Your config files are not touched.', 'Delete', true).then((ok) => {
      if (!ok) return;
      pages.remove(page.id);
      persist();
      selectPage(pages.builtin[0].id);
    });
  }

  function addSection(page) {
    ui.form('Add section', [{ name: 'title', label: 'Name', placeholder: 'Shortcuts' }], 'Add').then((res) => {
      if (!res || !res.title.trim()) return;
      pages.section(page, res.title);
      persist(); V.render(true);
    });
  }

  function renameSection(def) {
    ui.form('Rename section', [
      { name: 'title', label: 'Name', value: def.title },
      { name: 'note', label: 'Note shown under the heading (optional)', value: def.note || '' },
    ], 'Save').then((res) => {
      if (!res) return;
      const clean = pages.normalizePage({ title: 'x', sections: [{ title: res.title, note: res.note }] }).sections[0];
      def.title = clean.title;
      if (clean.note) def.note = clean.note; else delete def.note;
      persist(); V.render(true);
    });
  }

  function removeSection(page, def) {
    const drop = () => { page.sections.splice(page.sections.indexOf(def), 1); persist(); V.render(true); };
    if (!def.items.length) return drop();
    ui.confirm('Remove "' + def.title + '"?', 'The section and its ' + plural(def.items.length, 'entry', 'entries') + ' come off this page. Your config files are not touched.', 'Remove', true)
      .then((ok) => { if (ok) drop(); });
  }

  function exportPages(list) {
    const slug = list.length === 1 ? list[0].title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'page' : 'all';
    RA.fsio.download(new Blob([pages.exportJSON(list)], { type: 'application/json' }), 'retroarch-task-pages-' + slug + '.json');
  }

  function importPages() {
    const input = h('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        if (file.size > 2e6) throw new Error('That file is too large to be a page export.');
        const added = pages.importJSON(await file.text());
        persist();
        ui.toast('Imported ' + plural(added.length, 'page') + '.', 'ok');
        selectPage(added[0].id);
      } catch (e) { ui.toast(e.message, 'error'); }
    });
    input.click();
  }

  /* ---------------------------------------------------------------- dialogs for adding to a page */

  // "Section" dropdown with a "New section…" choice. value() gives the chosen title.
  function sectionPicker(page, preferred) {
    const sel = h('select', null, page.sections.map((s) => h('option', { value: s.title }, s.title)), h('option', { value: NEW }, 'New section…'));
    const name = h('input', { type: 'text', placeholder: 'Settings', spellcheck: false, autocomplete: 'off' });
    const nameField = h('label.field', h('span.field-label', 'New section name'), name);
    const last = page.sections[page.sections.length - 1];
    sel.value = preferred && page.sections.some((s) => s.title === preferred) ? preferred : last ? last.title : NEW;
    const sync = () => { nameField.hidden = sel.value !== NEW; };
    sel.addEventListener('change', sync);
    sync();
    return { el: [h('label.field', h('span.field-label', 'Section'), sel), nameField], value: () => (sel.value === NEW ? name.value.trim() || 'Settings' : sel.value) };
  }

  function addSettings(page, sectionTitle) {
    const LIMIT = 150;
    const picked = new Map();
    const from = h('select', null, h('option', { value: '' }, 'Whichever file the page is editing'), fileOptions(store.files.filter((f) => !f.deleted)));
    const q = h('input', { type: 'search', placeholder: 'Search by name, key or description…', spellcheck: false, autocomplete: 'off', 'data-autofocus': true });
    const list = h('div.tk-pick', { role: 'group', 'aria-label': 'Settings to add' });
    const note = h('p.field-hint');
    const sec = sectionPicker(page, sectionTitle);
    let cands = [];

    const cand = (key, value, file) => {
      const info = schema.describe(key, value, file ? file.kind : 'main');
      return { id: (file ? file.path : '') + '\n' + key, key, value, file, label: info.label, hay: (key + ' ' + info.label + ' ' + info.desc).toLowerCase() };
    };
    function gather() {
      const file = from.value ? store.byPath(from.value) : null;
      const values = new Map();
      const sources = file ? [file] : [store.mainFile()].concat(pages.targets()).filter(Boolean);
      for (const f of sources) for (const l of f.doc.lines) if (l.t === 'e' && !values.has(l.key)) values.set(l.key, l.value);
      if (!file) for (const k of schema.knownKeys()) if (!values.has(k)) values.set(k, undefined);
      cands = [...values].map(([k, v]) => cand(k, v, file));
      if (!file) cands.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    }
    function draw() {
      const terms = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const hits = cands.filter((c) => terms.every((t) => c.hay.includes(t)));
      list.replaceChildren();
      for (const c of hits.slice(0, LIMIT)) {
        const box = h('input', {
          type: 'checkbox', checked: picked.has(c.id),
          onchange: () => {
            if (box.checked) picked.set(c.id, c.file ? { key: c.key, file: c.file.path } : { key: c.key }); else picked.delete(c.id);
            count();
          },
        });
        list.appendChild(h('label.tk-pick-row', box, h('span.tk-pick-label', c.label), h('code.row-key', c.key),
          c.value !== undefined ? ui.showValue(c.value) : null));
      }
      if (!hits.length) list.appendChild(h('p.muted', 'Nothing matches.'));
      note.dataset.more = hits.length > LIMIT ? ' Showing the first ' + LIMIT + ' of ' + hits.length + '; type to narrow it down.' : '';
      count();
    }
    function count() { note.textContent = plural(picked.size, 'setting') + ' ticked.' + note.dataset.more; }

    from.addEventListener('change', () => { gather(); draw(); });
    q.addEventListener('input', ui.debounce(draw, 100));
    gather(); draw();

    ui.dialog({
      title: 'Add settings to ' + page.title, wide: true,
      content: h('div.form',
        h('label.field', h('span.field-label', 'Take the value from'), from,
          h('span.field-hint', 'Pick a file to pin its settings to this page: those rows always show that file. Core options, remaps and shader presets need this.')),
        q, list, note, sec.el),
      actions: [{ label: 'Cancel', value: false }, { label: 'Add', value: true, kind: 'primary' }],
    }).then((ok) => {
      if (!ok || !picked.size) return;
      const n = pages.addItems(page, sec.value(), [...picked.values()]);
      persist();
      ui.toast(n ? 'Added ' + plural(n, 'setting') + '.' : 'The page already had ' + (picked.size === 1 ? 'that setting.' : 'those settings.'));
      V.render(true);
    });
  }

  // Add a rule, or change the one at def.items[index].
  function editRule(page, def, index) {
    const existing = def ? def.items[index] : null;
    const present = new Set(store.files.map((f) => f.kind));
    const kinds = store.KIND_ORDER.filter((k) => present.has(k) || (existing && existing.across && existing.across.includes(k)));
    const pat = h('input', { type: 'text', value: existing ? existing.match : '', placeholder: 'resolution upscal*', spellcheck: false, autocomplete: 'off', 'data-autofocus': true });
    const here = h('input', { type: 'radio', name: 'tk-where', checked: !existing || !existing.across });
    const across = h('input', { type: 'radio', name: 'tk-where', checked: !!(existing && existing.across) });
    const boxes = kinds.map((k) => ({ kind: k, el: h('input', { type: 'checkbox', checked: existing && existing.across ? existing.across.includes(k) : pages.OPTION_KINDS.includes(k) }) }));
    const kindsEl = h('div.tk-kinds', boxes.map((b) => h('label.check', b.el, h('span', store.KINDS[b.kind].label))));
    const preview = h('p.field-hint');
    const sec = existing ? null : sectionPicker(page);

    const current = () => pages.normalizeItem(across.checked
      ? { match: pat.value, across: boxes.filter((b) => b.el.checked).map((b) => b.kind) }
      : { match: pat.value });
    function sync() {
      kindsEl.hidden = !across.checked;
      const item = current();
      if (!item) { preview.textContent = across.checked && pat.value.trim() ? 'Tick at least one kind of file.' : 'Type a pattern to see what it gathers.'; return; }
      const rows = pages.resolve({ sections: [{ title: '', items: [item] }] }, cur ? cur.target : pickTarget())[0].rows;
      const files = new Set(rows.map((r) => r.file));
      const keys = [...new Set(rows.map((r) => r.key))];
      preview.textContent = rows.length
        ? 'Gathers ' + plural(rows.length, 'setting') + (item.across ? ' from ' + plural(files.size, 'file') : '') + ': ' + keys.slice(0, 6).join(', ') + (keys.length > 6 ? '…' : '')
        : 'Nothing in the loaded files fits yet.';
    }
    for (const el of [pat, here, across].concat(boxes.map((b) => b.el))) el.addEventListener('input', sync);
    sync();

    ui.dialog({
      title: existing ? 'Change rule' : 'Add a rule to ' + page.title,
      content: h('div.form',
        h('label.field', h('span.field-label', 'Keys that fit'), pat,
          h('span.field-hint', 'Words separated by spaces; a setting is gathered when its key contains any of them. Use * to fit a whole key (input_player1_*_btn) and ! to leave keys out (!audio).')),
        h('label.check', here, h('span', 'In the file the page is editing')),
        h('label.check', across, h('span', 'In every loaded file of these kinds')),
        kindsEl, preview, sec ? sec.el : null),
      actions: [{ label: 'Cancel', value: false }, {
        label: existing ? 'Save' : 'Add', value: true, kind: 'primary',
        validate: () => { if (current()) return true; ui.toast('The rule needs a pattern' + (across.checked ? ' and at least one kind of file.' : '.'), 'error'); return false; },
      }],
    }).then((ok) => {
      if (!ok) return;
      const item = current();
      if (existing) def.items[index] = item; else pages.addItems(page, sec.value(), [item]);
      persist(); V.render(true);
    });
  }

  /* Called from the Editor's bookmark button: put one setting on a page. */
  V.pin = (file, key) => {
    const mine = pages.custom();
    const pageSel = h('select', null, mine.map((p) => h('option', { value: p.id }, p.title)), h('option', { value: NEW }, 'New page…'));
    const title = h('input', { type: 'text', placeholder: 'Handheld setup', spellcheck: false, autocomplete: 'off' });
    const titleField = h('label.field', h('span.field-label', 'New page name'), title);
    const secHost = h('div.form');
    let sec = null;
    const preferred = [state.lastPinPage, state.pageId].find((id) => mine.some((p) => p.id === id));
    pageSel.value = preferred || (mine.length ? mine[mine.length - 1].id : NEW);
    const sync = () => {
      const page = pages.get(pageSel.value);
      titleField.hidden = !!page;
      sec = sectionPicker(page || { sections: [] });
      ui.fill(secHost, sec.el);
    };
    pageSel.addEventListener('change', sync);
    sync();

    const fixed = !pages.isConfig(file);
    const pinBox = h('input', { type: 'checkbox', checked: fixed, disabled: fixed });
    const info = schema.describe(key, cfg.get(file.doc, key), file.kind);

    ui.dialog({
      title: 'Add to a task page',
      content: h('div.form',
        h('p', info.label, ' ', h('code.row-key', key)),
        h('label.field', h('span.field-label', 'Page'), pageSel), titleField, secHost,
        h('label.check' + (fixed ? '.disabled' : ''), pinBox, h('span', 'Always show the value from ' + file.name,
          h('span.field-hint.block', fixed
            ? 'Settings in this kind of file belong to the file, so the row is pinned to it.'
            : 'Leave this off and the row follows whichever config or override the page is editing.')))),
      actions: [{ label: 'Cancel', value: false }, { label: 'Add', value: true, kind: 'primary' }],
    }).then((ok) => {
      if (!ok) return;
      const page = pages.get(pageSel.value) || pages.create(title.value);
      const n = pages.addItems(page, sec.value(), [pinBox.checked ? { key, file: file.path } : { key }]);
      persist();
      state.lastPinPage = page.id;
      if (V.mounted && !V.el.hidden) V.render(true); else V.stale = true;
      ui.toast(h('span', n ? 'Added to "' + page.title + '". ' : '"' + page.title + '" already has that setting. ',
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); V.open(page.id); } }, 'Open page')));
    });
  };
})();
