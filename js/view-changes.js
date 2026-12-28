/* Changes view: every unsaved edit as a line diff, with save / revert per file. */
(function () {
  'use strict';
  const RA = globalThis.RA;
  const { h, ui, store } = RA;

  const V = (RA.views.changes = { id: 'changes', title: 'Changes' });
  const CONTEXT = 2;
  const open = new Map(); // file id -> expanded?
  let root;

  V.mount = (el) => { root = el; };
  V.onStore = (evt) => { if (evt !== 'select' && evt !== 'checked') V.render(); };

  V.render = () => {
    const scrollTop = root.scrollTop;
    const dirty = store.dirtyFiles();
    root.replaceChildren();
    if (!dirty.length) {
      root.appendChild(h('div.empty',
        h('p', 'No unsaved changes.'),
        h('p.muted', 'Edits you make anywhere in the app collect here so you can review them before they touch your files.')));
      return;
    }
    const dirMode = store.mode === 'dir';
    const backup = h('input', { type: 'checkbox', checked: RA.app.prefs.backup, onchange: () => RA.app.setPref('backup', backup.checked) });
    root.appendChild(h('div.view-tools',
      h('div.summary', dirty.length + (dirty.length === 1 ? ' file has' : ' files have') + ' unsaved changes'),
      dirMode ? h('label.chip-toggle', { title: 'Before a file is overwritten, its previous contents are written next to it as <name>.bak' }, backup, h('span', 'Keep .bak backups')) : null,
      h('span.spacer'),
      dirty.some((f) => !f.isNew) ? ui.button('Back up originals', { icon: 'archive', title: 'Keep a .zip of these files as they are on disk now, before your changes', onclick: () => RA.backup.open('changed') }) : null,
      ui.button('Revert all', { icon: 'reset', onclick: () => RA.app.revertFiles(dirty) }),
      dirMode ? ui.button('Download as .zip', { icon: 'download', title: 'Download the changed files without writing to disk', onclick: () => RA.app.exportZip(dirty.filter((f) => !f.deleted), 'changed') }) : null,
      ui.button(dirMode ? 'Save all' : 'Download all as .zip', { icon: dirMode ? 'save' : 'download', kind: 'primary', onclick: () => RA.app.saveFiles(dirty) })));
    if (!dirMode) {
      root.appendChild(h('p.note', 'This folder was imported read-only, so changes are exported instead of saved in place. Extract the .zip over your RetroArch folder to apply them.'));
    }

    const expandAll = dirty.length <= 8;
    for (const file of dirty) root.appendChild(fileCard(file, expandAll));
    root.scrollTop = scrollTop;
  };

  function fileCard(file, expandDefault) {
    const ops = file.deleted ? null : RA.diff.lines(file.baseText, file.text);
    const added = ops ? ops.filter((o) => o.op === '+').length : 0;
    const removed = ops ? ops.filter((o) => o.op === '-').length : 0;
    const isOpen = open.has(file.id) ? open.get(file.id) : expandDefault;
    const body = h('div.diff', { hidden: !isOpen });
    let drawn = false;
    const draw = () => {
      if (drawn) return;
      drawn = true;
      if (file.deleted) body.appendChild(h('div.diff-note', 'This file will be deleted from disk when you save.'));
      else if (!added && !removed) body.appendChild(h('div.diff-note', file.isNew ? 'New, empty file.' : 'Only line endings differ.'));
      else body.appendChild(diffTable(ops));
    };
    if (isOpen) draw();
    const card = h('section.card' + (isOpen ? '' : '.collapsed'), null,
      h('header.card-head', null,
        h('button.card-toggle', {
          type: 'button', 'aria-label': 'Expand or collapse',
          onclick: () => { const now = body.hidden; open.set(file.id, now); body.hidden = !now; card.classList.toggle('collapsed', !now); if (now) draw(); },
        }, ui.icon('chevron')),
        h('a.card-title', { href: '#', onclick: (e) => { e.preventDefault(); RA.app.openFile(file); } }, ui.kindBadge(file), ui.pathLabel(file)),
        file.deleted ? h('span.tag.tag-del', 'delete') : file.isNew ? h('span.tag.tag-new', 'new file') : null,
        added ? h('span.stat-add', '+' + added) : null,
        removed ? h('span.stat-del', '−' + removed) : null,
        h('span.spacer'),
        ui.button(file.isNew ? 'Discard' : 'Revert', { icon: 'reset', kind: 'ghost', onclick: () => RA.app.revertFiles([file]) }),
        ui.button(store.mode === 'dir' ? 'Save' : 'Download', { icon: store.mode === 'dir' ? 'save' : 'download', onclick: () => RA.app.saveFiles([file]) })),
      body);
    return card;
  }

  function diffTable(ops) {
    // Keep changed lines plus a little context; collapse the rest.
    const keep = new Uint8Array(ops.length);
    ops.forEach((o, i) => {
      if (o.op === ' ') return;
      for (let j = Math.max(0, i - CONTEXT); j <= Math.min(ops.length - 1, i + CONTEXT); j++) keep[j] = 1;
    });
    const tbody = h('tbody');
    let skipped = 0, rows = 0;
    const flush = () => {
      if (skipped) tbody.appendChild(h('tr.diff-skip', null, h('td', { colSpan: 3 }, skipped + ' unchanged ' + (skipped === 1 ? 'line' : 'lines'))));
      skipped = 0;
    };
    for (let i = 0; i < ops.length; i++) {
      if (!keep[i]) { skipped++; continue; }
      flush();
      if (++rows > 1500) { tbody.appendChild(h('tr.diff-skip', null, h('td', { colSpan: 3 }, 'Diff truncated.'))); skipped = 0; break; }
      const o = ops[i];
      tbody.appendChild(h('tr', { class: o.op === '+' ? 'diff-add' : o.op === '-' ? 'diff-del' : '' },
        h('td.diff-no', o.a || ''), h('td.diff-no', o.b || ''),
        h('td.diff-text', h('span.diff-op', o.op === ' ' ? '' : o.op), o.text)));
    }
    flush();
    return h('table.diff-table', null, tbody);
  }
})();
