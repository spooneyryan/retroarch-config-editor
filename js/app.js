/* Application shell: opening folders, saving, the top bar, tabs and shortcuts. */
(function () {
  'use strict';
  const RA = globalThis.RA;
  const { h, ui, store, cfg, fsio } = RA;

  const app = (RA.app = {});
  const VIEW_ORDER = ['editor', 'tasks', 'search', 'compare', 'batch', 'changes'];
  const PREFS_KEY = 'ra-config-editor-prefs';
  let active = 'editor';
  let els = {};
  let lastDirHandle = null;
  let device = null; // the Android device the open files live on, if any

  /* ---------------------------------------------------------------- prefs */
  function loadPrefs() {
    const base = { backup: true, snapshot: false, theme: 'auto', scan: Object.assign({}, fsio.DEFAULT_OPTIONS) };
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      Object.assign(base, saved, { scan: Object.assign(base.scan, saved.scan || {}) });
    } catch (e) { /* ignore corrupt prefs */ }
    return base;
  }
  app.prefs = loadPrefs();
  app.setPref = (key, value) => {
    app.prefs[key] = value;
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(app.prefs)); } catch (e) { /* storage unavailable */ }
    if (key === 'theme') applyTheme();
  };
  function applyTheme() {
    const t = app.prefs.theme;
    const dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }

  /* ---------------------------------------------------------------- busy overlay */
  function busy(text, onCancel) {
    els.busyText.textContent = text;
    els.busyCancel.hidden = !onCancel;
    els.busyCancel.onclick = onCancel || null;
    els.busy.hidden = false;
  }
  function idle() { els.busy.hidden = true; }
  app.busy = busy;
  app.idle = idle;
  const onProgress = (p) => busy(p.phase === 'scan' ? 'Scanning… ' + p.found + ' config files found' : 'Reading files… ' + p.done + ' / ' + p.total);

  /* ---------------------------------------------------------------- opening */
  async function confirmDiscard() {
    const n = store.dirtyFiles().length;
    if (!n) return true;
    return ui.confirm('Discard unsaved changes?', n + (n === 1 ? ' file has' : ' files have') + ' changes that are not saved yet.', 'Discard', true);
  }

  function describeLoad(res) {
    if (res.failed && res.failed.length) {
      ui.toast(res.failed.length + ' files could not be read (first: ' + res.failed[0].path + ').', 'error');
    }
  }

  function nothingFound(name) {
    ui.dialog({
      title: 'No config files found',
      content: h('div', null,
        h('p', 'Nothing editable was found in "' + name + '".'),
        h('p.muted', 'Pick the folder that contains retroarch.cfg (or its config folder). Folders such as cores, thumbnails, saves and system are skipped; controller profiles, overlays, stock shaders and cheats are skipped unless you turn them on under Settings.')),
    });
  }

  async function loadDirectory(handle, name, keepPath) {
    busy('Scanning…');
    try {
      const res = await fsio.scanDirectory(handle, app.prefs.scan, onProgress);
      idle();
      if (!res.files.length) return nothingFound(name);
      store.load(res.files, 'dir', handle, name);
      if (keepPath && store.byPath(keepPath)) store.select(store.byPath(keepPath).id);
      enterWorkspace();
      describeLoad(res);
    } catch (e) {
      idle();
      console.error(e);
      ui.toast('Could not read that folder: ' + e.message, 'error');
    }
  }

  async function openFolder() {
    if (!fsio.canPickDirectory) return els.dirInput.click();
    if (!(await confirmDiscard())) return;
    let handle;
    try {
      handle = await globalThis.showDirectoryPicker({ mode: 'readwrite', id: 'retroarch-config' });
    } catch (e) {
      if (e.name !== 'AbortError') ui.toast('The browser refused that folder: ' + e.message, 'error');
      return;
    }
    lastDirHandle = handle;
    fsio.kvSet('lastDir', handle);
    await loadDirectory(handle, handle.name);
  }

  async function reopenLast() {
    if (!lastDirHandle || !(await confirmDiscard())) return;
    try {
      if (!(await fsio.ensurePermission(lastDirHandle, true))) return ui.toast('Permission to use that folder was not granted.', 'error');
    } catch (e) { return ui.toast('That folder is no longer available: ' + e.message, 'error'); }
    await loadDirectory(lastDirHandle, lastDirHandle.name);
  }

  async function importList(fileList) {
    if (!fileList || !fileList.length || !(await confirmDiscard())) return;
    busy('Reading files…');
    try {
      const res = await fsio.scanFileList(fileList, app.prefs.scan, onProgress);
      idle();
      const name = res.rootName || 'Imported files';
      if (!res.files.length) return nothingFound(name);
      store.load(res.files, 'list', null, name);
      enterWorkspace();
      describeLoad(res);
    } catch (e) { idle(); ui.toast('Could not read those files: ' + e.message, 'error'); }
  }

  async function handleDrop(e) {
    e.preventDefault();
    document.body.classList.remove('dragging');
    const items = e.dataTransfer && e.dataTransfer.items ? Array.from(e.dataTransfer.items).filter((i) => i.kind === 'file') : [];
    if (!items.length) return;
    // Both of these must be read synchronously, before the first await.
    const handlePromises = items.map((i) => (i.getAsFileSystemHandle ? i.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null)));
    const entries = items.map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)).filter(Boolean);
    if (!(await confirmDiscard())) return;
    const handles = (await Promise.all(handlePromises)).filter(Boolean);
    if (handles.length === 1 && handles[0].kind === 'directory') {
      lastDirHandle = handles[0];
      fsio.kvSet('lastDir', handles[0]);
      return loadDirectory(handles[0], handles[0].name);
    }
    if (!entries.length) return ui.toast('Could not read the dropped items.', 'error');
    busy('Reading files…');
    try {
      const res = await fsio.scanDropEntries(entries, app.prefs.scan, onProgress);
      idle();
      const name = res.rootName || 'Dropped files';
      if (!res.files.length) return nothingFound(name);
      store.load(res.files, 'list', null, name);
      enterWorkspace();
      describeLoad(res);
    } catch (err) { idle(); ui.toast('Could not read the dropped items: ' + err.message, 'error'); }
  }

  /* ---------------------------------------------------------------- Android device over USB */
  const onDevice = () => !!device && store.root === device.root;

  function deviceError(e) {
    console.error(e);
    ui.dialog({
      title: 'Could not connect to the device',
      content: h('div', null, h('p', e.message),
        h('p.muted', 'The device needs USB debugging turned on in its developer options, and only one program can use that connection at a time.')),
    });
  }

  async function pickUsb() {
    try { return await navigator.usb.requestDevice({ filters: [RA.adb.USB_FILTER] }); }
    catch (e) {
      // NotFoundError is the chooser being closed without a choice.
      if (e.name !== 'NotFoundError') ui.toast('The browser could not list USB devices: ' + e.message, 'error');
      return null;
    }
  }

  // Connect to a chosen USB device; `into` re-attaches one that was unplugged. Leaves the busy overlay up on success.
  async function attachUsb(usb, into) {
    let cancelled = false, transport = null;
    const cancel = () => { cancelled = true; idle(); if (transport) transport.close(); };
    busy('Connecting to ' + (usb.productName || 'the device') + '…', cancel);
    try {
      return await RA.adb.connect(usb, {
        into,
        onTransport: (t) => { transport = t; if (cancelled) t.close(); },
        onAuthorize: () => busy('Unlock the device and tap Allow on its "Allow USB debugging?" prompt…', cancel),
      });
    } catch (e) {
      idle();
      if (!cancelled) deviceError(e);
      return null;
    }
  }

  async function connectDevice() {
    if (!(await confirmDiscard())) return;
    const usb = await pickUsb();
    if (!usb) return;
    const dev = await attachUsb(usb);
    if (!dev) return;
    busy('Looking for RetroArch on ' + dev.model + '…');
    let root;
    try { root = await RA.adb.openRetroArch(dev); }
    catch (e) { idle(); dev.close().catch(() => {}); return deviceError(e); }
    const previous = device;
    device = dev;
    await loadDirectory(root, dev.model);
    if (store.root === root) { if (previous && previous !== dev) previous.close().catch(() => {}); }
    else { device = previous; dev.close().catch(() => {}); }
  }

  // The device stays connected only while its files are the ones open.
  function releaseDevice() {
    if (device && store.root !== device.root) { const old = device; device = null; old.close().catch(() => {}); }
  }

  // True when the open files are not on a device, or the device is reachable (reconnecting it if the cable was pulled).
  async function deviceLinked() {
    if (!onDevice() || device.connected) return true;
    const again = await ui.confirm(device.model + ' is not connected', 'Plug it back in, then reconnect. Your unsaved changes are still here.', 'Reconnect');
    if (!again) return false;
    const usb = await pickUsb();
    if (!usb) return false;
    if (device.serial && usb.serialNumber && usb.serialNumber !== device.serial) {
      ui.toast('That is a different device from the one these files came from.', 'error');
      return false;
    }
    const ok = await attachUsb(usb, device);
    if (ok) idle();
    return !!ok;
  }

  // RetroArch rewrites its settings when it closes, so saving underneath it is usually wasted.
  async function deviceReadyToSave() {
    if (!onDevice()) return true;
    if (!(await deviceLinked())) return false;
    let running;
    try { running = await device.retroarchRunning(); }
    catch (e) { ui.toast('Could not reach the device: ' + e.message, 'error'); return false; }
    if (!running) return true;
    return ui.confirm('RetroArch is running on ' + device.model,
      'It rewrites its settings when it closes, which would undo this save. Quit RetroArch on the device first (Main Menu > Quit), then save again.',
      'Save anyway', true);
  }

  // The demo lives in the browser's private file system, so opening, saving,
  // backups and deletes run through the same code as a real folder.
  async function openDemo() {
    if (!(await confirmDiscard())) return;
    const files = RA.demo.files();
    busy('Preparing demo…');
    try {
      const opfs = await navigator.storage.getDirectory();
      try { await opfs.removeEntry('retroarch-demo', { recursive: true }); } catch (e) { /* first run */ }
      const dir = await opfs.getDirectoryHandle('retroarch-demo', { create: true });
      for (const f of files) await fsio.writeFile(dir, f.path, f.text);
      await loadDirectory(dir, 'RetroArch (demo)');
    } catch (e) {
      idle();
      store.load(files, 'list', null, 'RetroArch (demo)');
      enterWorkspace();
    }
  }

  /* ---------------------------------------------------------------- saving */
  app.saveFiles = async function (files) {
    RA.views.editor.flush();
    files = files.filter((f) => f.dirty);
    if (!files.length) return;
    if (store.mode !== 'dir') return exportAndMark(files);

    const deletions = files.filter((f) => f.deleted);
    if (deletions.length) {
      const ok = await ui.confirm('Delete ' + deletions.length + (deletions.length === 1 ? ' file' : ' files') + ' from disk?',
        h('div', null, h('p', 'These files will be removed from your folder:'),
          h('ul.plain', deletions.slice(0, 12).map((f) => h('li', f.path)), deletions.length > 12 ? h('li', '…and ' + (deletions.length - 12) + ' more') : null),
          app.prefs.backup ? h('p.muted', 'A .bak copy of each is kept next to it.') : h('p.muted', 'This cannot be undone.')),
        'Delete', true);
      if (!ok) return;
    }

    if (!(await deviceReadyToSave())) return;

    try {
      if (!(await fsio.ensurePermission(store.root, true))) return ui.toast('Write access to the folder was not granted, so nothing was saved.', 'error');
    } catch (e) { return ui.toast('Could not get write access: ' + e.message, 'error'); }

    // Detect files that changed on disk since they were loaded (usually RetroArch saving on exit).
    const conflicts = [];
    for (const f of files) {
      if (!f.handle || f.isNew) continue;
      const lm = await fsio.statFile(f.handle);
      if (lm !== null && f.lastModified && lm !== f.lastModified) conflicts.push(f);
    }
    if (conflicts.length) {
      const choice = await ui.dialog({
        title: 'Files changed on disk',
        content: h('div', null,
          h('p', conflicts.length + (conflicts.length === 1 ? ' file was' : ' files were') + ' modified outside this editor after loading. Is RetroArch running? It rewrites its config when it exits.'),
          h('ul.plain', conflicts.slice(0, 10).map((f) => h('li', f.path)), conflicts.length > 10 ? h('li', '…and ' + (conflicts.length - 10) + ' more') : null)),
        actions: [{ label: 'Cancel', value: null }, { label: 'Skip those files', value: 'skip' }, { label: 'Overwrite them', value: 'overwrite', kind: 'danger' }],
      });
      if (!choice) return;
      if (choice === 'skip') files = files.filter((f) => !conflicts.includes(f));
    }

    // Optional dated snapshot of everything this save is about to overwrite or delete.
    let snapshot = null;
    if (app.prefs.snapshot) {
      try { snapshot = await RA.backup.presave(files); }
      catch (e) {
        console.error('snapshot failed', e);
        return ui.toast('Could not write the pre-save snapshot, so nothing was saved: ' + e.message, 'error');
      }
    }

    busy('Saving…');
    const failed = [], removed = [];
    let written = 0;
    for (const f of files) {
      try {
        if (app.prefs.backup && !f.isNew && f.diskText !== undefined) await fsio.writeFile(store.root, f.path + '.bak', f.diskBytes || f.diskText);
        if (f.deleted) {
          await fsio.removeFile(store.root, f.path);
          removed.push(f);
        } else {
          const info = await fsio.writeFile(store.root, f.path, f.text);
          store.markSaved(f, info);
          written++;
        }
      } catch (e) {
        console.error('save failed', f.path, e);
        failed.push({ file: f, error: e });
      }
    }
    idle();
    for (const f of removed) store.removeFile(f);
    store.emit('saved');
    const parts = [];
    if (written) parts.push('Saved ' + written + (written === 1 ? ' file' : ' files'));
    if (removed.length) parts.push('deleted ' + removed.length);
    const kept = [];
    if (app.prefs.backup) kept.push('.bak backups kept');
    if (snapshot) kept.push('snapshot in ' + snapshot);
    if (parts.length) ui.toast(parts.join(', ') + (kept.length ? ' (' + kept.join('; ') + ').' : '.'), 'ok', snapshot ? 6000 : 0);
    if (failed.length) ui.toast(failed.length + ' could not be saved (first: ' + failed[0].file.path + ': ' + failed[0].error.message + ').', 'error');
  };

  // Read-only imports cannot be written back, so "saving" means downloading.
  function exportAndMark(files) {
    const live = files.filter((f) => !f.deleted);
    if (live.length === 1 && files.length === 1) {
      fsio.download(new Blob([live[0].text], { type: 'text/plain' }), live[0].name);
    } else if (live.length) {
      fsio.download(fsio.makeZip(live.map((f) => ({ path: f.path, text: f.text }))), zipName('changes'));
    }
    for (const f of files) { if (f.deleted) store.removeFile(f); else store.markSaved(f); }
    store.emit('saved');
    if (live.length) ui.toast('Downloaded ' + live.length + (live.length === 1 ? ' file' : ' files') + '. Copy ' + (live.length === 1 ? 'it' : 'them') + ' over the originals to apply.', 'ok', 6000);
  }

  const zipName = (label) => RA.backup.zipName(label);

  // Exports the current (edited) text of files. Backups of the on-disk versions live in backup.js.
  app.exportZip = function (files, label) {
    const entries = files.map((f) => ({ path: f.path, text: f.text }));
    if (!entries.length) return ui.toast('Nothing to export.');
    fsio.download(fsio.makeZip(entries), zipName(label));
    ui.toast('Downloaded ' + entries.length + ' files as a .zip.', 'ok');
  };

  app.revertFiles = async function (files) {
    const fresh = files.filter((f) => f.isNew);
    const rest = files.filter((f) => !f.isNew && f.dirty);
    if (fresh.length) {
      const ok = await ui.confirm('Discard ' + fresh.length + (fresh.length === 1 ? ' new file?' : ' new files?'),
        fresh.map((f) => f.path).slice(0, 8).join(', ') + (fresh.length > 8 ? '…' : '') + ' — never saved, so this cannot be undone.', 'Discard', true);
      if (!ok) return;
    }
    if (rest.length) {
      store.transact('Revert ' + (rest.length === 1 ? rest[0].name : rest.length + ' files'), (tx) => {
        for (const f of rest) { tx.touch(f); f.doc = cfg.parse(f.baseText); f.deleted = false; }
      }, 'revert');
    }
    for (const f of fresh) store.removeFile(f);
  };

  /* ---------------------------------------------------------------- navigation */
  app.showView = function (id) {
    if (active === 'editor' && id !== 'editor') RA.views.editor.flush();
    active = id;
    for (const vid of VIEW_ORDER) {
      const v = RA.views[vid];
      v.el.hidden = vid !== id;
      v.tab.classList.toggle('on', vid === id);
      v.tab.setAttribute('aria-selected', String(vid === id));
    }
    const v = RA.views[id];
    if (!v.mounted) { v.mount(v.el); v.mounted = true; v.stale = true; }
    if (v.stale) { v.stale = false; v.render(); }
    if (id === 'search') RA.views.search.focus();
  };

  app.openFile = function (file) {
    store.select(file.id);
    app.showView('editor');
  };

  app.openLine = function (file, line) {
    const editor = RA.views.editor;
    const same = store.selectedId === file.id;
    editor.focusLine(line.id);
    store.select(file.id);
    if (same) editor.stale = true;
    app.showView('editor');
  };

  function dispatch(evt, data) {
    RA.sidebar.onStore(evt, data);
    for (const vid of VIEW_ORDER) {
      const v = RA.views[vid];
      if (!v.mounted) continue;
      if (vid === active) { if (v.onStore) v.onStore(evt, data); else v.render(); }
      else v.stale = true;
    }
    updateBar();
  }

  function updateBar() {
    const dirty = store.dirtyFiles().length;
    const dirMode = store.mode === 'dir';
    els.undo.disabled = !store.undoStack.length;
    els.redo.disabled = !store.redoStack.length;
    els.undo.title = store.undoStack.length ? 'Undo: ' + store.undoStack[store.undoStack.length - 1].label + ' (Ctrl+Z)' : 'Nothing to undo';
    els.redo.title = store.redoStack.length ? 'Redo: ' + store.redoStack[store.redoStack.length - 1].label + ' (Ctrl+Y)' : 'Nothing to redo';
    els.saveAll.disabled = !dirty;
    els.saveAll.lastChild.textContent = (dirMode ? 'Save all' : 'Download changes') + (dirty ? ' (' + dirty + ')' : '');
    els.rescan.hidden = !dirMode;
    const usb = onDevice();
    els.folder.replaceChildren(ui.icon(usb ? 'device' : 'folder'), h('strong', store.rootName || 'No folder'),
      h('span.mode' + (dirMode ? '.mode-rw' : '.mode-ro'), {
        title: usb ? 'Connected over USB. Changes are written straight to the device when you save.'
          : dirMode ? 'Changes are written straight back to this folder when you save.' : 'Imported read-only: changes are downloaded as files instead of saved in place.',
      }, usb ? (device.connected ? 'USB, read/write' : 'USB, disconnected') : dirMode ? 'read/write' : 'read-only import'));
    const ct = RA.views.changes.tab.querySelector('.tab-count');
    ct.textContent = dirty ? String(dirty) : '';
    ct.hidden = !dirty;
    document.title = (dirty ? '● ' : '') + (store.rootName ? store.rootName + ' — ' : '') + 'RetroArch Config Editor';
  }

  function enterWorkspace() {
    els.welcome.hidden = true;
    els.workspace.hidden = false;
    els.barActions.hidden = false;
    app.showView('editor');
    updateBar();
  }

  async function showWelcome() {
    if (!(await confirmDiscard())) return;
    store.load([], null, null, '');
    els.workspace.hidden = true;
    els.barActions.hidden = true;
    els.welcome.hidden = false;
    drawWelcome();
    document.title = 'RetroArch Config Editor';
  }

  /* ---------------------------------------------------------------- settings dialog */
  function openSettings() {
    const scan = app.prefs.scan;
    const boxes = {};
    const scanRow = (id, label, hint) => {
      boxes[id] = h('input', { type: 'checkbox', checked: !!scan[id] });
      return h('label.check', boxes[id], h('span', label, hint ? h('span.field-hint', ' ' + hint) : null));
    };
    const backup = h('input', { type: 'checkbox', checked: app.prefs.backup });
    const snapshot = h('input', { type: 'checkbox', checked: app.prefs.snapshot });
    const theme = h('select', null, [['auto', 'Match system'], ['dark', 'Dark'], ['light', 'Light']].map((o) => h('option', { value: o[0], selected: o[0] === app.prefs.theme }, o[1])));
    ui.dialog({
      title: 'Settings',
      content: h('div.form', null,
        h('h3', 'Also scan'),
        h('p.field-hint', 'Main config, overrides, core options, remaps and your own shader presets are always loaded. These extra groups can add thousands of files.'),
        Object.keys(fsio.OPTIONAL).map((id) => scanRow(id, fsio.OPTIONAL[id].label, fsio.OPTIONAL[id].hint)),
        scanRow('everything', 'Every folder', 'no exclusions at all; slow on big installs'),
        h('h3', 'Saving'),
        h('label.check', backup, h('span', 'Keep a .bak copy next to each file before overwriting or deleting it')),
        h('label.check', snapshot, h('span', 'Before each save, put the files it is about to change in a dated .zip',
          h('span.field-hint', ' in ' + fsio.BACKUP_DIR + '/ (folders opened for read/write only)'))),
        h('h3', 'Appearance'),
        h('label.field', h('span.field-label', 'Theme'), theme)),
      actions: [{ label: 'Cancel', value: false }, { label: 'Apply', value: true, kind: 'primary' }],
    }).then(async (ok) => {
      if (!ok) return;
      const next = {};
      let scanChanged = false;
      for (const id in boxes) { next[id] = boxes[id].checked; if (next[id] !== !!scan[id]) scanChanged = true; }
      app.setPref('scan', next);
      app.setPref('backup', backup.checked);
      app.setPref('snapshot', snapshot.checked);
      app.setPref('theme', theme.value);
      if (RA.views.changes.mounted) { RA.views.changes.stale = true; if (active === 'changes') app.showView('changes'); }
      if (scanChanged && store.mode === 'dir') {
        if (await confirmDiscard()) rescan(true);
      } else if (scanChanged && store.mode === 'list') {
        ui.toast('Scan options apply the next time you open a folder.');
      }
    });
  }

  async function rescan(skipConfirm) {
    if (store.mode !== 'dir' || !store.root) return;
    if (!skipConfirm && !(await confirmDiscard())) return;
    if (!(await deviceLinked())) return;
    const sel = store.selected();
    await loadDirectory(store.root, store.rootName, sel ? sel.path : null);
    ui.toast('Reloaded ' + store.files.length + ' files from disk.');
  }

  /* ---------------------------------------------------------------- welcome */
  function drawWelcome() {
    const rw = fsio.canPickDirectory;
    els.welcome.replaceChildren(h('div.welcome-card', null,
      h('h1', 'RetroArch Config Editor'),
      h('p.lead', 'Open your RetroArch folder to browse and edit retroarch.cfg, core and game overrides, core options, remaps and shader presets — one at a time, or all at once.'),
      h('div.welcome-actions', null,
        rw ? ui.button('Open folder', { icon: 'folder', kind: 'primary', onclick: openFolder }) : null,
        rw && lastDirHandle ? ui.button('Reopen "' + lastDirHandle.name + '"', { icon: 'refresh', onclick: reopenLast }) : null,
        RA.adb.supported ? ui.button('Connect Android device', { icon: 'device', onclick: connectDevice }) : null,
        ui.button(rw ? 'Import folder (read-only)' : 'Import folder', { icon: 'upload', kind: rw ? null : 'primary', onclick: () => els.dirInput.click() }),
        ui.button('Try the demo', { onclick: openDemo })),
      h('p.muted', 'You can also drop a folder anywhere on this page.'),
      h('div.welcome-notes', null,
        h('div', null, h('h3', 'Private by design'),
          h('p', 'This is a static page. Your files are read and written by your browser directly on your computer; nothing is uploaded anywhere.')),
        h('div', null, h('h3', rw ? 'Two ways to open' : 'About this browser'),
          rw
            ? h('p', '"Open folder" edits files in place. Chrome and Edge refuse some system locations (for example AppData and Program Files on Windows, ~/.config on Linux, ~/Library on macOS). For those, use "Import folder": it reads everything and gives you the changed files as a .zip to extract over the originals.')
            : h('p', 'This browser cannot write to folders directly, so changes are downloaded as a .zip to extract over the originals. Chrome or Edge on desktop can save in place.')),
        h('div', null, h('h3', 'Where is my config?'),
          h('p', 'Windows: the RetroArch folder itself, such as C:\\RetroArch-Win64. Linux: ~/.config/retroarch. macOS: ~/Library/Application Support/RetroArch. Steam: steamapps/common/RetroArch.')),
        RA.adb.supported ? h('div', null, h('h3', 'Android devices'),
          h('p', 'A device plugged into this computer has no drive letter, so "Open folder" cannot see it. "Connect Android device" reads and writes its RetroArch configs over USB instead, including retroarch.cfg. Turn on USB debugging in the device\'s developer options first. Only one program can use that connection at a time: if adb is running on this computer, stop it with "adb kill-server".')) : null,
        h('div', null, h('h3', 'Before you save'),
          h('p', 'Close RetroArch first. With "Save configuration on quit" enabled it rewrites retroarch.cfg when it exits and would undo your edits. Backups (.bak) are on by default.')))));
  }

  /* ---------------------------------------------------------------- boot */
  function init() {
    applyTheme();
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

    els = {
      welcome: document.getElementById('welcome'),
      workspace: document.getElementById('workspace'),
      barActions: document.getElementById('bar-actions'),
      folder: document.getElementById('folder'),
      busy: document.getElementById('busy'),
      busyText: document.getElementById('busy-text'),
      busyCancel: ui.button('Cancel', { hidden: true }),
      dirInput: document.getElementById('dirInput'),
      tabs: document.getElementById('tabs'),
      views: document.getElementById('views'),
    };

    els.busyText.parentNode.appendChild(els.busyCancel);
    els.undo = ui.button('Undo', { icon: 'undo', iconOnly: true, onclick: () => { const op = store.undo(); if (op) ui.toast('Undid: ' + op.label); } });
    els.redo = ui.button('Redo', { icon: 'redo', iconOnly: true, onclick: () => { const op = store.redo(); if (op) ui.toast('Redid: ' + op.label); } });
    els.rescan = ui.button('Reload from disk', { icon: 'refresh', iconOnly: true, title: 'Reload every file from disk', onclick: () => rescan(false) });
    els.saveAll = ui.button('Save all', { icon: 'save', kind: 'primary', onclick: () => app.saveFiles(store.dirtyFiles()) });
    els.barActions.append(
      els.undo, els.redo, h('span.bar-sep'),
      els.rescan,
      ui.button('Backup', { icon: 'archive', title: 'Back up your config files, or restore them from a backup', onclick: () => RA.backup.open() }),
      ui.button('Settings', { icon: 'settings', iconOnly: true, onclick: openSettings }),
      ui.button('Open…', { icon: 'folder', title: 'Open a different folder', onclick: showWelcome }),
      els.saveAll);

    RA.sidebar.mount(document.getElementById('sidebar'));
    for (const id of VIEW_ORDER) {
      const v = RA.views[id];
      v.el = h('section.view.view-' + id, { hidden: true, role: 'tabpanel' });
      v.tab = h('button.tab', { type: 'button', role: 'tab', onclick: () => app.showView(id) }, v.title, id === 'changes' ? h('span.tab-count', { hidden: true }) : null);
      els.views.appendChild(v.el);
      els.tabs.appendChild(v.tab);
    }

    store.on('files', releaseDevice);
    for (const evt of ['files', 'select', 'change', 'checked', 'saved']) store.on(evt, (data) => dispatch(evt, data));
    if (RA.adb.supported) {
      navigator.usb.addEventListener('disconnect', (e) => {
        if (!device || e.device !== device.usb) return;
        ui.toast(device.model + ' was disconnected. Your changes are still here: plug it back in before you save.', 'error', 8000);
        setTimeout(updateBar, 50);
      });
    }

    els.dirInput.addEventListener('change', () => { const list = Array.from(els.dirInput.files); els.dirInput.value = ''; importList(list); });

    // Drag and drop anywhere.
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) { dragDepth++; document.body.classList.add('dragging'); } });
    window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
    window.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault(); });
    window.addEventListener('drop', (e) => { dragDepth = 0; handleDrop(e); });

    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', (e) => { if (store.dirtyFiles().length) { e.preventDefault(); e.returnValue = ''; } });

    drawWelcome();
    fsio.kvGet('lastDir').then((handle) => {
      if (handle && handle.kind === 'directory') { lastDirHandle = handle; if (!els.welcome.hidden) drawWelcome(); }
    });
    if (/[?&]demo\b/.test(location.search)) openDemo();
  }

  function onKey(e) {
    if (els.workspace.hidden || document.querySelector('dialog[open]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const tag = e.target && e.target.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    const key = e.key.toLowerCase();
    if (mod && key === 's') {
      e.preventDefault();
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      const cur = store.selected();
      app.saveFiles(e.shiftKey || active !== 'editor' || !cur ? store.dirtyFiles() : [cur]);
    } else if (mod && key === 'k') {
      e.preventDefault();
      app.showView('search');
    } else if (mod && !typing && key === 'z') {
      e.preventDefault();
      const op = e.shiftKey ? store.redo() : store.undo();
      if (op) ui.toast((e.shiftKey ? 'Redid: ' : 'Undid: ') + op.label);
    } else if (mod && !typing && key === 'y') {
      e.preventDefault();
      const op = store.redo();
      if (op) ui.toast('Redid: ' + op.label);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
