/* Disk access. Three ways in:
 *   1. File System Access API (Chromium): a real folder handle, read and write in place.
 *   2. <input webkitdirectory> / drag and drop: read-only import, changes leave as a .zip.
 *   3. Origin-private file system: backs the built-in demo so it uses the same code path as 1.
 * Nothing is ever sent over the network.
 */
(function () {
  'use strict';
  const RA = (globalThis.RA = globalThis.RA || {});

  const BASE_EXT = ['cfg', 'opt', 'rmp', 'slangp', 'glslp', 'cgp'];

  // Folders that never hold configs but can hold tens of thousands of files.
  const SKIP_ALWAYS = ['cores', 'thumbnails', 'assets', 'database', 'info', 'saves', 'states', 'system',
    'screenshots', 'logs', 'downloads', 'playlists', 'roms', '.git', 'node_modules', 'editor-backups'];

  // Where "Save into the folder" backups go, relative to the opened folder.
  const BACKUP_DIR = 'editor-backups';

  // Folders with configs most people never hand-edit. Off by default, opt in from Settings.
  const OPTIONAL = {
    autoconfig: { label: 'Controller profiles', hint: 'autoconfig/ (often 1,000+ files)', dirs: ['autoconfig'] },
    overlays: { label: 'Overlays', hint: 'overlays/', dirs: ['overlays', 'overlay'] },
    shaderlibs: { label: 'Stock shader libraries', hint: 'shaders_slang/, shaders_glsl/, shaders_cg/', dirs: ['shaders_slang', 'shaders_glsl', 'shaders_cg'] },
    cheats: { label: 'Cheat files', hint: 'cheats/ and .cht files', dirs: ['cheats', 'cht'], ext: ['cht'] },
  };

  const DEFAULT_OPTIONS = { autoconfig: false, overlays: false, shaderlibs: false, cheats: false, everything: false };

  function makeFilter(options) {
    const o = Object.assign({}, DEFAULT_OPTIONS, options || {});
    const ext = new Set(BASE_EXT);
    const skip = new Set(o.everything ? [] : SKIP_ALWAYS);
    for (const id of Object.keys(OPTIONAL)) {
      const on = o.everything || o[id];
      if (on) (OPTIONAL[id].ext || []).forEach((e) => ext.add(e));
      else OPTIONAL[id].dirs.forEach((d) => skip.add(d));
    }
    return {
      dir: (name) => !skip.has(name.toLowerCase()),
      file: (name) => {
        const dot = name.lastIndexOf('.');
        return dot > 0 && ext.has(name.slice(dot + 1).toLowerCase());
      },
      path(path) {
        const parts = path.split('/');
        for (let i = 0; i < parts.length - 1; i++) if (!this.dir(parts[i])) return false;
        return this.file(parts[parts.length - 1]);
      },
    };
  }

  // Every extension the editor can open, whatever the scan options say.
  const EDITABLE_EXT = new Set(BASE_EXT.concat(['cht']));
  function isEditableName(name) {
    const dot = name.lastIndexOf('.');
    return dot > 0 && EDITABLE_EXT.has(name.slice(dot + 1).toLowerCase());
  }

  /* A "whole config set" backup looks wider than the editor does: it adds controller
   * profiles, overlay configs, cheats and playlists, but still leaves out the stock
   * shader libraries (re-downloadable) and the heavy content folders. */
  function makeBackupFilter() {
    const ext = new Set(BASE_EXT.concat(['cht', 'lpl']));
    const skip = new Set(SKIP_ALWAYS.filter((d) => d !== 'playlists').concat(OPTIONAL.shaderlibs.dirs));
    return {
      dir: (name) => !skip.has(name.toLowerCase()),
      file: (name) => {
        const dot = name.lastIndexOf('.');
        return dot > 0 && ext.has(name.slice(dot + 1).toLowerCase());
      },
    };
  }

  // BOM kept in the text (the parser records it), so decode -> encode gives the same bytes back.
  function decodeText(bytes) {
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  }

  /* ---- reading ---- */

  async function walk(dirHandle, filter, prefix, out, onProgress) {
    for await (const [name, handle] of dirHandle.entries()) {
      if (handle.kind === 'directory') {
        if (filter.dir(name)) await walk(handle, filter, prefix + name + '/', out, onProgress);
      } else if (filter.file(name)) {
        out.push({ path: prefix + name, handle });
        if (onProgress && out.length % 50 === 0) onProgress({ phase: 'scan', found: out.length });
      }
    }
    return out;
  }

  async function readEntry(entry) {
    const file = entry.file || (await entry.handle.getFile());
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = decodeText(bytes);
    // U+FFFD means the bytes were not valid UTF-8; rewriting the file would lose them.
    const encodingWarning = text.indexOf('\ufffd') !== -1;
    return {
      path: entry.path,
      handle: entry.handle || null,
      text,
      lastModified: file.lastModified,
      encodingWarning,
      // Only kept when the text cannot reproduce the file, so backups stay byte-exact.
      bytes: encodingWarning ? bytes : null,
    };
  }

  async function readBytes(handle) {
    return new Uint8Array(await (await handle.getFile()).arrayBuffer());
  }

  // One file by path under root: { handle, bytes, lastModified }, or null if it is not there.
  async function readPath(root, path) {
    try {
      const parts = path.split('/');
      const name = parts.pop();
      const dir = await resolveDir(root, parts, false);
      const handle = await dir.getFileHandle(name);
      const file = await handle.getFile();
      return { handle, bytes: new Uint8Array(await file.arrayBuffer()), lastModified: file.lastModified };
    } catch (e) { return null; }
  }

  // Every file under root that passes the filter, as raw bytes: [{ path, bytes }].
  async function readTree(root, filter, onProgress) {
    const found = await walk(root, filter, '', [], onProgress);
    const out = [], failed = [];
    let done = 0;
    for (const f of found) {
      try { out.push({ path: f.path, bytes: await readBytes(f.handle) }); }
      catch (e) { failed.push({ path: f.path, error: e }); }
      if (onProgress && (++done % 25 === 0 || done === found.length)) onProgress({ phase: 'read', done, total: found.length });
    }
    return { files: out, failed };
  }

  // Plain files directly inside root/<dirPath>: [{ name, handle, size, lastModified }]. Empty if the folder is missing.
  async function listDir(root, dirPath) {
    const out = [];
    try {
      const dir = await resolveDir(root, dirPath.split('/').filter(Boolean), false);
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind !== 'file') continue;
        const file = await handle.getFile();
        out.push({ name, handle, size: file.size, lastModified: file.lastModified });
      }
    } catch (e) { /* no such folder yet */ }
    return out;
  }

  async function readAll(entries, onProgress) {
    const out = new Array(entries.length);
    const failed = [];
    let next = 0, done = 0;
    async function worker() {
      while (next < entries.length) {
        const i = next++;
        try { out[i] = await readEntry(entries[i]); }
        catch (e) { failed.push({ path: entries[i].path, error: e }); }
        done++;
        if (onProgress && (done % 25 === 0 || done === entries.length)) onProgress({ phase: 'read', done, total: entries.length });
      }
    }
    await Promise.all(Array.from({ length: Math.min(12, entries.length) }, worker));
    return { files: out.filter(Boolean), failed };
  }

  async function scanDirectory(dirHandle, options, onProgress) {
    const found = await walk(dirHandle, makeFilter(options), '', [], onProgress);
    return readAll(found, onProgress);
  }

  // FileList from <input webkitdirectory>: paths look like "Root/sub/file.cfg".
  async function scanFileList(fileList, options, onProgress) {
    const filter = makeFilter(options);
    const entries = [];
    let rootName = '';
    for (const file of fileList) {
      let path = file.webkitRelativePath || file.name;
      const slash = path.indexOf('/');
      if (file.webkitRelativePath && slash !== -1) { rootName = rootName || path.slice(0, slash); path = path.slice(slash + 1); }
      if (filter.path(path)) entries.push({ path, file });
    }
    const res = await readAll(entries, onProgress);
    res.rootName = rootName;
    return res;
  }

  // Legacy drag-and-drop entries (webkitGetAsEntry), used when a real handle is not available.
  async function scanDropEntries(dropEntries, options, onProgress) {
    const filter = makeFilter(options);
    const entries = [];
    const getFile = (fe) => new Promise((res, rej) => fe.file(res, rej));
    const readDir = (de) => new Promise((res, rej) => {
      const reader = de.createReader();
      const all = [];
      (function more() {
        reader.readEntries((batch) => { if (!batch.length) res(all); else { all.push(...batch); more(); } }, rej);
      })();
    });
    async function visit(entry, prefix) {
      if (entry.isDirectory) {
        if (prefix !== null && !filter.dir(entry.name)) return;
        const kids = await readDir(entry);
        for (const k of kids) await visit(k, prefix === null ? '' : prefix + entry.name + '/');
      } else if (filter.file(entry.name)) {
        entries.push({ path: (prefix || '') + entry.name, file: await getFile(entry) });
      }
    }
    const single = dropEntries.length === 1 && dropEntries[0].isDirectory;
    for (const e of dropEntries) await visit(e, single ? null : '');
    const res = await readAll(entries, onProgress);
    res.rootName = single ? dropEntries[0].name : '';
    return res;
  }

  /* ---- writing ---- */

  async function ensurePermission(handle, write) {
    if (!handle || !handle.queryPermission) return true; // OPFS handles have no permission model
    const opts = { mode: write ? 'readwrite' : 'read' };
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    return (await handle.requestPermission(opts)) === 'granted';
  }

  async function resolveDir(root, dirs, create) {
    let dir = root;
    for (const part of dirs) dir = await dir.getDirectoryHandle(part, { create: !!create });
    return dir;
  }

  // data: a string, a Blob or bytes.
  async function writeFile(root, path, text) {
    const parts = path.split('/');
    const name = parts.pop();
    const dir = await resolveDir(root, parts, true);
    const handle = await dir.getFileHandle(name, { create: true });
    const w = await handle.createWritable();
    await w.write(text);
    await w.close();
    const file = await handle.getFile();
    return { handle, lastModified: file.lastModified };
  }

  async function removeFile(root, path) {
    const parts = path.split('/');
    const name = parts.pop();
    const dir = await resolveDir(root, parts, false);
    await dir.removeEntry(name);
  }

  // Current modification time on disk, or null if the file is gone.
  async function statFile(handle) {
    try { return (await handle.getFile()).lastModified; }
    catch (e) { return null; }
  }

  /* ---- remembering the last folder (IndexedDB can store directory handles) ---- */

  function idb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('ra-config-editor', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function kvSet(key, value) {
    try {
      const db = await idb();
      await new Promise((res, rej) => {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(value, key);
        tx.oncomplete = res; tx.onerror = () => rej(tx.error);
      });
      db.close();
    } catch (e) { /* private mode or storage disabled: just don't remember */ }
  }
  async function kvGet(key) {
    try {
      const db = await idb();
      const value = await new Promise((res, rej) => {
        const req = db.transaction('kv').objectStore('kv').get(key);
        req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
      });
      db.close();
      return value;
    } catch (e) { return undefined; }
  }

  /* ---- zip (store-only, no compression: configs are tiny) ---- */

  let crcTable = null;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  // entries: [{ path, text }] or [{ path, bytes }] -> Blob
  function makeZip(entries) {
    if (entries.length > 65535) throw new Error('Too many files for one .zip (' + entries.length + ').');
    const enc = new TextEncoder();
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const chunks = [], central = [];
    let offset = 0;
    for (const e of entries) {
      const name = enc.encode(e.path);
      const data = e.bytes || enc.encode(e.text);
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);        // version needed
      local.setUint16(6, 0x0800, true);    // UTF-8 names
      local.setUint16(8, 0, true);         // stored
      local.setUint16(10, time, true);
      local.setUint16(12, date, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      chunks.push(new Uint8Array(local.buffer), name, data);

      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true);
      cd.setUint16(4, 20, true);
      cd.setUint16(6, 20, true);
      cd.setUint16(8, 0x0800, true);
      cd.setUint16(10, 0, true);
      cd.setUint16(12, time, true);
      cd.setUint16(14, date, true);
      cd.setUint32(16, crc, true);
      cd.setUint32(20, data.length, true);
      cd.setUint32(24, data.length, true);
      cd.setUint16(28, name.length, true);
      cd.setUint32(42, offset, true);
      central.push(new Uint8Array(cd.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    return new Blob(chunks.concat(central, [new Uint8Array(end.buffer)]), { type: 'application/zip' });
  }

  /* A zip entry name as a safe relative path, or null if it tries to leave the folder
   * (absolute paths, drive letters, ".." segments). */
  function safeZipPath(name) {
    const parts = String(name).replace(/\\/g, '/').split('/').filter((p) => p !== '' && p !== '.');
    if (!parts.length || /^[a-zA-Z]:/.test(name) || parts.some((p) => p === '..' || p.indexOf(':') !== -1)) return null;
    return parts.join('/');
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot read compressed .zip files.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /* Reads a .zip (stored or deflated entries; no zip64, no encryption).
   * Returns { files: [{ path, bytes }], rejected: [names with unsafe paths] }. */
  async function readZip(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('That is not a .zip file.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    if (count === 0xffff || p === 0xffffffff) throw new Error('Zip64 archives are not supported.');
    const names = new TextDecoder('utf-8');
    const files = [], rejected = [];
    try {
      for (let n = 0; n < count; n++) {
        if (dv.getUint32(p, true) !== 0x02014b50) throw new RangeError('bad central directory');
        const flags = dv.getUint16(p + 8, true);
        const method = dv.getUint16(p + 10, true);
        const crc = dv.getUint32(p + 16, true);
        const csize = dv.getUint32(p + 20, true);
        const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
        const local = dv.getUint32(p + 42, true);
        const name = names.decode(buf.subarray(p + 46, p + 46 + nlen));
        p += 46 + nlen + xlen + clen;
        if (/[\\/]$/.test(name)) continue; // a folder entry
        const path = safeZipPath(name);
        if (!path) { rejected.push(name); continue; }
        if (flags & 1) throw new Error('Encrypted .zip files are not supported.');
        if (dv.getUint32(local, true) !== 0x04034b50) throw new RangeError('bad local header');
        const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
        if (start + csize > buf.length) throw new RangeError('truncated');
        const raw = buf.subarray(start, start + csize);
        let bytes;
        if (method === 0) bytes = raw;
        else if (method === 8) bytes = await inflateRaw(raw);
        else throw new Error('"' + name + '" uses a compression method this editor cannot read.');
        if (crc32(bytes) !== crc) throw new Error('"' + name + '" is damaged (checksum mismatch).');
        files.push({ path, bytes });
      }
    } catch (e) {
      if (e instanceof RangeError) throw new Error('The .zip file is damaged or incomplete.');
      throw e;
    }
    return { files, rejected };
  }

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  RA.fsio = {
    canPickDirectory: typeof globalThis.showDirectoryPicker === 'function',
    OPTIONAL, DEFAULT_OPTIONS, BACKUP_DIR, makeFilter, makeBackupFilter, isEditableName, decodeText,
    scanDirectory, scanFileList, scanDropEntries, readBytes, readPath, readTree, listDir,
    ensurePermission, writeFile, removeFile, statFile,
    kvGet, kvSet, makeZip, readZip, safeZipPath, crc32, download,
  };
})();
