/* Backups: zip config files as they are on disk, and put them back from such a zip.
 *
 * Making a backup never touches the files it copies. Restoring never writes either:
 * it stages the backed-up contents as unsaved changes, so they go through the same
 * review, undo and save path as any other edit.
 */
(function () {
  'use strict';
  const RA = (globalThis.RA = globalThis.RA || {});
  const { store, cfg, fsio } = RA;

  const backup = (RA.backup = {});
  const DIR = fsio.BACKUP_DIR;
  const LABELS = { loaded: 'backup', changed: 'backup-changed', full: 'backup-full' };

  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');

  backup.zipName = function (label, date) {
    const d = date || new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return 'retroarch-' + label + '-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) +
      '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '.zip';
  };

  /* ---------------------------------------------------------------- making a backup */

  // The file as it is on disk right now; what was loaded if it can no longer be re-read.
  async function original(file) {
    if (store.mode === 'dir' && file.handle) {
      try { return await fsio.readBytes(file.handle); } catch (e) { /* moved or deleted since loading */ }
    }
    return file.diskBytes || new TextEncoder().encode(file.diskText || '');
  }

  // New, never-saved files have no original, so they are left out.
  async function entriesFor(files) {
    const out = [];
    for (const f of files) if (!f.isNew) out.push({ path: f.path, bytes: await original(f) });
    return out;
  }
  backup.entriesFor = entriesFor;

  async function gather(what, onProgress) {
    if (what === 'full') {
      const res = await fsio.readTree(store.root, fsio.makeBackupFilter(), onProgress);
      return { entries: res.files, failed: res.failed };
    }
    return { entries: await entriesFor(what === 'changed' ? store.dirtyFiles() : store.files), failed: [] };
  }

  // what: 'loaded' | 'changed' | 'full'. dest: 'download' | 'folder'. Resolves with the zip's name, or null.
  backup.create = async function (what, dest) {
    const { ui, app } = RA;
    app.busy('Collecting files…');
    try {
      if (dest === 'folder' && !(await fsio.ensurePermission(store.root, true))) {
        app.idle();
        ui.toast('Write access to the folder was not granted, so no backup was made.', 'error');
        return null;
      }
      const res = await gather(what, (p) => app.busy(p.phase === 'scan' ? 'Scanning… ' + p.found + ' files found' : 'Reading files… ' + p.done + ' / ' + p.total));
      if (!res.entries.length) {
        app.idle();
        ui.toast('There is nothing to back up.');
        return null;
      }
      const name = backup.zipName(LABELS[what]);
      const zip = fsio.makeZip(res.entries);
      if (dest === 'folder') await fsio.writeFile(store.root, DIR + '/' + name, zip);
      else fsio.download(zip, name);
      app.idle();
      ui.toast('Backed up ' + plural(res.entries.length, 'file') + (dest === 'folder' ? ' to ' + DIR + '/' + name + '.' : ' as ' + name + '.'), 'ok', 6000);
      if (res.failed.length) ui.toast(plural(res.failed.length, 'file') + ' could not be read and ' + (res.failed.length === 1 ? 'is' : 'are') + ' missing from the backup (first: ' + res.failed[0].path + ').', 'error');
      return name;
    } catch (e) {
      app.idle();
      console.error('backup failed', e);
      ui.toast('The backup failed: ' + e.message, 'error');
      return null;
    }
  };

  /* Called by the save flow when "snapshot before each save" is on. Writes the on-disk
   * versions of the files about to change into the backup folder. Resolves with the
   * snapshot's path, or null when there was nothing to keep. Throws if it cannot write. */
  backup.presave = async function (files) {
    if (store.mode !== 'dir' || !store.root) return null;
    const entries = await entriesFor(files);
    if (!entries.length) return null;
    const path = DIR + '/' + backup.zipName('presave');
    await fsio.writeFile(store.root, path, fsio.makeZip(entries));
    return path;
  };

  backup.open = async function (preselect) {
    const { h, ui, app } = RA;
    RA.views.editor.flush();
    const dirMode = store.mode === 'dir';
    const loaded = store.files.filter((f) => !f.isNew).length;
    const changed = store.dirtyFiles().filter((f) => !f.isNew).length;
    let what = preselect === 'changed' && changed ? 'changed' : 'loaded';

    const option = (id, title, hint, disabled) => h('label.check' + (disabled ? '.disabled' : ''), null,
      h('input', { type: 'radio', name: 'backup-what', checked: what === id, disabled: !!disabled, onchange: () => { what = id; } }),
      h('span', title, h('span.field-hint.block', hint)));
    const snap = h('input', { type: 'checkbox', checked: !!app.prefs.snapshot, onchange: () => app.setPref('snapshot', snap.checked) });

    const content = h('div.form', null,
      h('p.form-intro', dirMode
        ? 'Files are copied as they are on disk right now, without your unsaved edits.'
        : 'Files are copied as they were when you imported them, without your unsaved edits.'),
      option('loaded', 'Every file loaded here (' + loaded + ')', 'Everything in the sidebar: main config, overrides, core options, remaps, shader presets.', !loaded),
      option('changed', 'Only files with unsaved changes (' + changed + ')', 'The versions your edits are about to replace.', !changed),
      dirMode
        ? option('full', 'Whole config set', 'Scans the folder again and also takes controller profiles, overlay configs, cheats and playlists, whether or not they are loaded here. Leaves out cores, saves, states, thumbnails, system files and the stock shader libraries.')
        : h('p.field-hint', 'A whole-folder backup that reaches beyond the loaded files needs a folder opened with "Open folder".'),
      dirMode ? h('p.field-hint', '"Save in folder" writes the .zip to ' + DIR + '/ inside the folder you opened. "Download .zip" keeps it wherever your browser saves downloads.') : null,
      dirMode ? h('h3', 'Automatic') : null,
      dirMode ? h('label.check', snap, h('span', 'Before each save, put the files it is about to change in a dated .zip',
        h('span.field-hint.block', 'Kept in ' + DIR + '/ as well.'))) : null);

    const choice = await ui.dialog({
      title: 'Backup',
      content,
      actions: [
        { label: 'Restore…', value: 'restore', kind: 'left' },
        { label: 'Cancel', value: null },
        { label: 'Download .zip', value: 'download', kind: dirMode ? null : 'primary' },
        dirMode ? { label: 'Save in folder', value: 'folder', kind: 'primary' } : null,
      ].filter(Boolean),
    });
    if (choice === 'restore') return backup.restore();
    if (choice) return backup.create(what, choice);
    return null;
  };

  /* ---------------------------------------------------------------- restoring */

  /* A zip someone made by compressing the folder itself has every path under one
   * top-level name. Drop that name when doing so lines more entries up with loaded files. */
  function rebase(entries) {
    const first = entries.length ? entries[0].path.split('/')[0] : '';
    if (!first || !entries.every((e) => e.path.indexOf(first + '/') === 0)) return entries;
    const stripped = entries.map((e) => ({ path: e.path.slice(first.length + 1), bytes: e.bytes }));
    const hits = (list) => list.filter((e) => store.byPath(e.path)).length;
    return hits(stripped) > hits(entries) ? stripped : entries;
  }

  /* Works out what restoring these zip entries would do, without doing it.
   *   change      loaded files whose current text differs from the backup
   *   load        files on disk that are not loaded here and differ from the backup
   *   create      files that are neither loaded nor on disk
   *   same        count of files that already match
   *   unsupported paths of entries the editor cannot open (left alone) */
  backup.plan = async function (entries) {
    entries = rebase(entries);
    const res = { total: entries.length, change: [], load: [], create: [], same: 0, unsupported: [] };
    for (const e of entries) {
      if (!fsio.isEditableName(e.path.split('/').pop())) { res.unsupported.push(e.path); continue; }
      const text = fsio.decodeText(e.bytes);
      const file = store.byPath(e.path);
      if (file) {
        if (file.deleted || file.text !== text) res.change.push({ file, path: file.path, text });
        else res.same++;
        continue;
      }
      const disk = store.mode === 'dir' && store.root ? await fsio.readPath(store.root, e.path) : null;
      if (!disk) { res.create.push({ path: e.path, text }); continue; }
      const diskText = fsio.decodeText(disk.bytes);
      if (diskText === text) { res.same++; continue; }
      const warn = diskText.indexOf('\ufffd') !== -1;
      res.load.push({
        path: e.path, text,
        entry: { path: e.path, handle: disk.handle, text: diskText, lastModified: disk.lastModified, encodingWarning: warn, bytes: warn ? disk.bytes : null },
      });
    }
    return res;
  };

  // Stages a plan as unsaved changes. Returns how many files it touched.
  backup.apply = function (plan) {
    store.addFiles(plan.load.map((l) => l.entry));
    const targets = plan.change.map((c) => ({ file: c.file, text: c.text }));
    for (const l of plan.load) {
      const file = store.byPath(l.path);
      if (file) targets.push({ file, text: l.text });
    }
    const touched = store.transact('Restore from backup', (tx) => {
      for (const t of targets) { tx.touch(t.file); t.file.doc = cfg.parse(t.text); t.file.deleted = false; }
    }, 'restore');
    let created = 0;
    for (const c of plan.create) if (store.createFile(c.path, c.text)) created++;
    return touched.length + created;
  };

  function describe(plan, name) {
    const { h } = RA;
    const dirMode = store.mode === 'dir';
    const back = plan.change.concat(plan.load);
    const rejected = plan.rejected || [];
    const list = (items) => h('ul.plain', items.slice(0, 10).map((i) => h('li', i.path)), items.length > 10 ? h('li', '…and ' + (items.length - 10) + ' more') : null);
    return h('div', null,
      h('p', name + ' holds ' + plural(plan.total, 'file') + '.'),
      back.length ? [h('p', plural(back.length, 'file differs', 'files differ') + ' from what you have now and will be put back:'), list(back)] : null,
      plan.create.length ? [h('p', dirMode
        ? plural(plan.create.length, 'file is', 'files are') + ' not in the folder any more and will be recreated:'
        : plural(plan.create.length, 'file is', 'files are') + ' not among the imported files and will be added:'), list(plan.create)] : null,
      plan.same ? h('p.muted', plural(plan.same, 'file already matches', 'files already match') + ' and will be left alone.') : null,
      plan.unsupported.length ? h('p.muted', plural(plan.unsupported.length, 'file is', 'files are') + ' of a type this editor does not open (playlists, for example). To restore those, extract them from the .zip by hand.') : null,
      rejected.length ? h('p.muted', plural(rejected.length, 'entry was', 'entries were') + ' ignored because the path points outside the folder.') : null,
      back.length || plan.create.length ? h('p.muted', 'Nothing is written yet. The restored files appear under Changes and are written when you save.') : null);
  }

  // Reads a backup zip, shows what restoring it would do, and stages it on confirmation.
  backup.restoreFrom = async function (blob, name) {
    const { ui, app } = RA;
    RA.views.editor.flush();
    app.busy('Reading backup…');
    let plan;
    try {
      const zip = await fsio.readZip(blob);
      plan = await backup.plan(zip.files);
      plan.rejected = zip.rejected;
    } catch (e) {
      app.idle();
      console.error('restore failed', e);
      ui.toast('Could not read that backup: ' + e.message, 'error');
      return 0;
    }
    app.idle();
    const n = plan.change.length + plan.load.length + plan.create.length;
    if (!n) {
      await ui.dialog({ title: 'Nothing to restore', content: describe(plan, name) });
      return 0;
    }
    if (!(await ui.confirm('Restore from this backup?', describe(plan, name), 'Restore ' + plural(n, 'file')))) return 0;
    const done = backup.apply(plan);
    ui.toast('Restored ' + plural(done, 'file') + ' as unsaved changes. Review them here, then save.', 'ok', 6000);
    app.showView('changes');
    return done;
  };

  function pickZip() {
    return new Promise((resolve) => {
      const input = RA.h('input', { type: 'file', accept: '.zip,application/zip', hidden: true });
      const finish = (file) => { input.remove(); resolve(file || null); };
      input.addEventListener('change', () => finish(input.files[0]));
      input.addEventListener('cancel', () => finish(null));
      document.body.appendChild(input);
      input.click();
    });
  }

  function sizeLabel(bytes) {
    return bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? Math.round(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
  }

  // What a backup holds, going by the name this editor gave it.
  function kindLabel(name) {
    if (/^retroarch-presave-/.test(name)) return 'before a save';
    if (/^retroarch-backup-full-/.test(name)) return 'whole config set';
    if (/^retroarch-backup-changed-/.test(name)) return 'changed files';
    if (/^retroarch-backup-\d/.test(name)) return 'every loaded file';
    return name;
  }

  backup.restore = async function () {
    const { h, ui } = RA;
    let found = [];
    if (store.mode === 'dir' && store.root) {
      found = (await fsio.listDir(store.root, DIR)).filter((f) => /\.zip$/i.test(f.name)).sort((a, b) => b.lastModified - a.lastModified);
    }
    const select = found.length ? h('select.listbox', { size: Math.min(8, Math.max(3, found.length)) },
      found.map((f, i) => h('option', { value: String(i), selected: i === 0, title: f.name },
        new Date(f.lastModified).toLocaleString() + '   ·   ' + kindLabel(f.name) + '   ·   ' + sizeLabel(f.size)))) : null;
    const choice = await ui.dialog({
      title: 'Restore from a backup',
      content: h('div.form', null,
        h('p.form-intro', 'Restoring puts the files from a backup back as unsaved changes. Nothing is written until you have looked them over under Changes and saved.'),
        select ? h('label.field', h('span.field-label', 'Backups in ' + DIR + '/'), select) : null,
        !select && store.mode === 'dir' ? h('p.muted', 'There are no backups in ' + DIR + '/ yet.') : null),
      actions: [
        { label: 'Cancel', value: null },
        { label: 'Choose a .zip file…', value: 'file', kind: select ? null : 'primary' },
        select ? { label: 'Restore selected', value: 'listed', kind: 'primary' } : null,
      ].filter(Boolean),
    });
    if (choice === 'file') {
      const file = await pickZip();
      return file ? backup.restoreFrom(file, file.name) : 0;
    }
    if (choice === 'listed') {
      const item = found[select.selectedIndex];
      if (!item) return 0;
      try { return await backup.restoreFrom(await item.handle.getFile(), item.name); }
      catch (e) { ui.toast('Could not open ' + item.name + ': ' + e.message, 'error'); return 0; }
    }
    return 0;
  };
})();
