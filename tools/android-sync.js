#!/usr/bin/env node
/*
 * Copies RetroArch's config files between an Android device and a folder on
 * this computer, over adb, so the editor can open them with "Open folder".
 *
 *   node tools/android-sync.js pull   [folder]   device -> folder
 *   node tools/android-sync.js status [folder]   what changed in the folder
 *   node tools/android-sync.js push   [folder]   changed files -> device
 *
 * Why it exists: on Android, retroarch.cfg lives in Android/data/<package>/files,
 * which Android hides from every folder picker, and a device plugged into a PC
 * shows up over MTP, which browsers cannot open. adb reaches both places.
 *
 * Needs Node and adb (Android platform-tools), and USB debugging turned on in
 * the device's developer options. No other dependencies.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const STATE_DIR = '.android-sync';
const MANIFEST = 'manifest.json';
const PACKAGES = ['com.retroarch.aarch64', 'com.retroarch', 'com.retroarch.ra32'];
const DEFAULT_CONFIG_DIR = '/storage/emulated/0/RetroArch/config';
const DEFAULT_FOLDER = 'retroarch-android';
const LOCAL_SKIP = ['editor-backups', STATE_DIR];
const DEVICE_TMP = '/data/local/tmp/.retroarch-config-editor.tmp';

class Fail extends Error {}

/* ------------------------------------------------------------ pure helpers */

/** Quote a string for the device's shell. */
function sh(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }

/** Parse `adb devices` output into [{serial, state}]. */
function parseDevices(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^(\S+)\s+(device|unauthorized|offline|recovery|sideload|no permissions.*)$/.exec(line.trim());
    if (m) out.push({ serial: m[1], state: m[2] });
  }
  return out;
}

/** Read one setting from config text. Returns '' when it is absent or empty. */
function readSetting(text, key) {
  const re = new RegExp('^[ \\t]*' + key.replace(/[^\w]/g, '\\$&') + '[ \\t]*=[ \\t]*(?:"([^"]*)"|(\\S*))', 'm');
  const m = re.exec(String(text));
  return m ? (m[1] !== undefined ? m[1] : m[2]) : '';
}

/** Device paths under /sdcard and /storage/emulated/0 are the same place. */
function normDevice(p) {
  let s = String(p).replace(/\/+$/, '');
  s = s.replace(/^\/sdcard(?=\/|$)/, '/storage/emulated/0');
  s = s.replace(/^\/storage\/self\/primary(?=\/|$)/, '/storage/emulated/0');
  return s;
}
function isInside(child, parent) {
  const c = normDevice(child); const p = normDevice(parent);
  return c === p || c.startsWith(p + '/');
}

/** A directory setting RetroArch treats as "use the default". */
function usableDir(v) { return !!v && v !== 'default' && v.startsWith('/'); }

/** Names Windows cannot store. */
function storable(rel, platform) {
  if ((platform || process.platform) !== 'win32') return true;
  return rel.split('/').every((part) =>
    !/[<>:"|?*\\\x00-\x1f]/.test(part) && !/[. ]$/.test(part) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part));
}

/**
 * Compare the folder with what was pulled.
 * recorded: { rel: { sha256 } }   local: { rel: sha256 }
 */
function compare(recorded, local) {
  const changed = []; const added = []; const deleted = [];
  for (const rel of Object.keys(local).sort()) {
    if (!recorded[rel]) added.push(rel);
    else if (recorded[rel].sha256 !== local[rel]) changed.push(rel);
  }
  for (const rel of Object.keys(recorded).sort()) if (!(rel in local)) deleted.push(rel);
  return { changed, added, deleted };
}

/** Folders this tool and the editor keep for themselves; never synced. */
function isPrivate(rel) { return rel.split('/').some((part) => LOCAL_SKIP.includes(part)); }

/** Which mount a local path belongs to, and its path on the device. */
function devicePath(mounts, rel) {
  for (const m of mounts) {
    if (m.file) { if (rel === m.local) return m.device; continue; }
    if (rel.startsWith(m.local + '/')) return m.device + '/' + rel.slice(m.local.length + 1);
  }
  return null;
}

function parseArgs(argv) {
  const o = { command: '', folder: '', force: false };
  const takes = { '--serial': 'serial', '--package': 'pkg', '--main': 'main', '--config': 'config', '--adb': 'adb' };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force') o.force = true;
    else if (a === '--help' || a === '-h') o.command = 'help';
    else if (takes[a]) {
      if (i + 1 >= argv.length) throw new Fail(a + ' needs a value.');
      o[takes[a]] = argv[++i];
    } else if (a.startsWith('--')) throw new Fail('Unknown option ' + a + '. Run with --help to see the options.');
    else rest.push(a);
  }
  if (!o.command) o.command = rest.shift() || 'help';
  o.folder = rest.shift() || DEFAULT_FOLDER;
  if (rest.length) throw new Fail('Too many arguments: ' + rest.join(' '));
  return o;
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/* -------------------------------------------------------------------- adb */

function findAdb(explicit) {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const home = os.homedir();
  const sdks = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    path.join(home, 'Library', 'Android', 'sdk'), path.join(home, 'Android', 'Sdk')].filter(Boolean);
  const tries = [explicit, process.env.ADB, 'adb'].filter(Boolean)
    .concat(sdks.map((d) => path.join(d, 'platform-tools', exe)));
  for (const t of tries) {
    try { execFileSync(t, ['version'], { stdio: 'ignore', windowsHide: true }); return t; } catch (e) { /* next */ }
  }
  throw new Fail(explicit ? 'Could not run adb at ' + explicit + '.'
    : 'adb was not found. Install Android platform-tools, or pass its location with --adb.');
}

function makeDevice(adbPath, serial) {
  const run = (args, opts) => {
    try {
      return execFileSync(adbPath, (serial ? ['-s', serial] : []).concat(args),
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, windowsHide: true });
    } catch (e) {
      if (opts && opts.quiet) return null;
      const detail = String((e.stderr || '') + (e.stdout || '')).trim().split(/\r?\n/).pop() || e.message;
      throw new Fail('adb ' + args[0] + ' failed: ' + detail);
    }
  };
  return {
    run,
    shell: (cmd, opts) => run(['shell', cmd], opts),
    exists: (p, dir) => (run(['shell', '[ -' + (dir ? 'd' : 'f') + ' ' + sh(p) + ' ] && echo yes || echo no']) || '').trim() === 'yes',
    /** Copy a device file to this computer. False when it is not there. */
    pull: (remote, local) => {
      fs.mkdirSync(path.dirname(local), { recursive: true });
      return run(['pull', remote, local], { quiet: true }) !== null;
    },
    /**
     * Write a file on the device in place. `adb push` straight onto the target
     * would delete and recreate it owned by the shell user, and inside
     * Android/data RetroArch could then no longer save over it.
     */
    write: (local, remote) => {
      run(['push', local, DEVICE_TMP]);
      const dir = remote.slice(0, remote.lastIndexOf('/'));
      try {
        run(['shell', 'mkdir -p ' + sh(dir) + ' && cat ' + sh(DEVICE_TMP) + ' > ' + sh(remote)]);
      } finally {
        run(['shell', 'rm -f ' + sh(DEVICE_TMP)], { quiet: true });
      }
    },
    list: (dir) => {
      const out = run(['shell', 'find ' + sh(dir) + ' -type f']);
      const base = dir.replace(/\/+$/, '') + '/';
      return out.split(/\r?\n/).filter((l) => l.startsWith(base)).map((l) => l.slice(base.length)).sort();
    },
  };
}

function connect(o) {
  const adbPath = findAdb(o.adb);
  let listing;
  try { listing = execFileSync(adbPath, ['devices'], { encoding: 'utf8', windowsHide: true }); }
  catch (e) { throw new Fail('adb could not list devices: ' + e.message); }
  let devices = parseDevices(listing);
  if (o.serial) {
    devices = devices.filter((d) => d.serial === o.serial);
    if (!devices.length) throw new Fail('No device with serial ' + o.serial + ' is connected.');
  }
  if (!devices.length) {
    throw new Fail('No Android device found. Plug it in and turn on USB debugging in its developer options.');
  }
  const ready = devices.filter((d) => d.state === 'device');
  if (!ready.length) {
    throw new Fail(devices[0].state === 'unauthorized'
      ? 'The device has not allowed this computer yet. Unlock it and accept the "Allow USB debugging" prompt.'
      : 'The device is connected but not ready (' + devices[0].state + ').');
  }
  if (ready.length > 1) {
    throw new Fail('More than one device is connected. Pick one with --serial:\n  ' + ready.map((d) => d.serial).join('\n  '));
  }
  const dev = makeDevice(adbPath, ready[0].serial);
  dev.serial = ready[0].serial;
  dev.model = (dev.shell('getprop ro.product.model', { quiet: true }) || '').trim() || 'Android device';
  return dev;
}

function findPackage(dev, wanted) {
  const listed = dev.shell('pm list packages').split(/\r?\n/).map((l) => l.trim().replace(/^package:/, '')).filter(Boolean);
  if (wanted) {
    if (!listed.includes(wanted)) throw new Fail('The app ' + wanted + ' is not installed on the device.');
    return wanted;
  }
  const hit = PACKAGES.find((p) => listed.includes(p)) || listed.find((p) => /^com\.retroarch/.test(p));
  if (!hit) throw new Fail('RetroArch does not seem to be installed on the device. Name its package with --package.');
  return hit;
}

/* ------------------------------------------------------------ local folder */

function statePath(folder, ...more) { return path.join(folder, STATE_DIR, ...more); }

function loadManifest(folder) {
  let text;
  try { text = fs.readFileSync(statePath(folder, MANIFEST), 'utf8'); } catch (e) { return null; }
  try {
    const m = JSON.parse(text);
    if (m && m.version === 1 && Array.isArray(m.mounts) && m.files) return m;
  } catch (e) { /* fall through */ }
  throw new Fail('The sync record in ' + statePath(folder, MANIFEST) + ' is damaged. Pull into a new folder.');
}

function saveManifest(folder, manifest) {
  fs.mkdirSync(statePath(folder), { recursive: true });
  fs.writeFileSync(statePath(folder, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
}

/** Hash every local file that belongs to a mount: { rel: sha256 }. */
function scanLocal(folder, mounts) {
  const out = {};
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (LOCAL_SKIP.includes(e.name)) continue;
      const r = rel + '/' + e.name;
      if (e.isDirectory()) walk(path.join(abs, e.name), r);
      else if (e.isFile()) out[r] = sha256(fs.readFileSync(path.join(abs, e.name)));
    }
  };
  for (const m of mounts) {
    const abs = path.join(folder, m.local);
    if (!fs.existsSync(abs)) continue;
    if (m.file) out[m.local] = sha256(fs.readFileSync(abs));
    else walk(abs, m.local);
  }
  return out;
}

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-sync-'));
  return { file: path.join(dir, 'f'), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const say = (s) => process.stdout.write(s + '\n');

/* ---------------------------------------------------------------- commands */

function pull(o) {
  const folder = path.resolve(o.folder);
  const dev = connect(o);
  const old = loadManifest(folder);

  if (!old && fs.existsSync(folder) && fs.readdirSync(folder).length && !o.force) {
    throw new Fail(folder + ' already has files in it that did not come from a pull. Choose an empty folder.');
  }
  if (old && old.serial !== dev.serial && !o.force) {
    throw new Fail(folder + ' holds configs from another device (' + old.model + '). Choose a different folder.');
  }
  if (old && !o.force) {
    const d = compare(old.files, scanLocal(folder, old.mounts));
    const pending = d.changed.concat(d.added);
    if (pending.length) {
      throw new Fail('This folder has changes that are not on the device yet:\n  ' + pending.join('\n  ') +
        '\nPush them first, or pull with --force to throw them away.');
    }
  }

  // A second pull into the same folder keeps the places the first one used.
  const before = (name) => { const m = old && old.mounts.find((x) => x.local === name); return m ? m.device : ''; };
  const pkg = o.pkg ? findPackage(dev, o.pkg) : (old ? old.package : findPackage(dev));
  const mainDevice = o.main || before('retroarch.cfg') || '/storage/emulated/0/Android/data/' + pkg + '/files/retroarch.cfg';
  say('Device:  ' + dev.model + ' (' + dev.serial + ')');
  say('Folder:  ' + folder);

  fs.mkdirSync(folder, { recursive: true });
  const mounts = [];
  const mainLocal = path.join(folder, 'retroarch.cfg');
  const tmp = tempFile();
  let mainText = '';
  try {
    if (dev.pull(mainDevice, tmp.file)) {
      mainText = fs.readFileSync(tmp.file, 'latin1');
      mounts.push({ local: 'retroarch.cfg', device: mainDevice, file: true });
    } else if (o.main) {
      throw new Fail('There is no file at ' + mainDevice + ' on the device.');
    } else {
      say('Note: no retroarch.cfg at ' + mainDevice + '. Pass its place with --main if it is elsewhere.');
    }
  } finally { tmp.done(); }

  const configDir = o.config || before('config') || (usableDir(readSetting(mainText, 'rgui_config_directory'))
    ? readSetting(mainText, 'rgui_config_directory') : DEFAULT_CONFIG_DIR);
  if (dev.exists(configDir, true)) mounts.push({ local: 'config', device: configDir.replace(/\/+$/, '') });
  else say('Note: the config folder ' + configDir + ' is not on the device. Pass its place with --config.');

  const remapDir = readSetting(mainText, 'input_remapping_directory');
  if (usableDir(remapDir) && !isInside(remapDir, configDir) && dev.exists(remapDir, true)) {
    mounts.push({ local: 'remaps', device: remapDir.replace(/\/+$/, '') });
  }
  if (!mounts.length) throw new Fail('Nothing to pull.');

  const files = {};
  const skipped = [];
  let count = 0;
  const fetch = (rel, remote) => {
    if (!storable(rel)) { skipped.push(rel); return; }
    const local = path.join(folder, ...rel.split('/'));
    if (!dev.pull(remote, local)) throw new Fail('Could not copy ' + remote + ' from the device.');
    files[rel] = { device: remote, sha256: sha256(fs.readFileSync(local)) };
    count++;
  };
  for (const m of mounts) {
    if (m.file) { fetch(m.local, m.device); continue; }
    for (const rel of dev.list(m.device)) if (!isPrivate(rel)) fetch(m.local + '/' + rel, m.device + '/' + rel);
  }

  // Files pulled before that the device no longer has: remove our untouched copy.
  let removed = 0;
  if (old) {
    for (const rel of Object.keys(old.files)) {
      if (files[rel]) continue;
      const local = path.join(folder, ...rel.split('/'));
      try {
        if (sha256(fs.readFileSync(local)) === old.files[rel].sha256) { fs.unlinkSync(local); removed++; }
      } catch (e) { /* already gone */ }
    }
  }

  saveManifest(folder, { version: 1, serial: dev.serial, model: dev.model, package: pkg,
    pulled: new Date().toISOString(), mounts, files });

  say('');
  for (const m of mounts) say('  ' + (m.local + (m.file ? '' : '/')).padEnd(16) + '<-  ' + m.device);
  say('');
  say('Pulled ' + plural(count, 'file') + '.' + (removed ? ' Removed ' + plural(removed, 'file') + ' the device no longer has.' : ''));
  if (skipped.length) {
    say('Left on the device, because this computer cannot store these names:\n  ' + skipped.join('\n  '));
  }
  say('Open the folder in the editor with "Open folder", save your changes, then run push.');
}

function status(o) {
  const folder = path.resolve(o.folder);
  const m = loadManifest(folder);
  if (!m) throw new Fail('Nothing has been pulled into ' + folder + ' yet. Run pull first.');
  const d = compare(m.files, scanLocal(folder, m.mounts));
  say('Folder:  ' + folder);
  say('Device:  ' + m.model + ' (' + m.serial + '), pulled ' + m.pulled.slice(0, 16).replace('T', ' ') + ' UTC');
  if (!d.changed.length && !d.added.length && !d.deleted.length) { say('No changes since the pull.'); return d; }
  for (const r of d.changed) say('  changed  ' + r);
  for (const r of d.added) say('  new      ' + r);
  for (const r of d.deleted) say('  deleted  ' + r + '   (push leaves it on the device)');
  return d;
}

function push(o) {
  const folder = path.resolve(o.folder);
  const m = loadManifest(folder);
  if (!m) throw new Fail('Nothing has been pulled into ' + folder + ' yet. Run pull first.');
  const local = scanLocal(folder, m.mounts);
  const d = compare(m.files, local);
  const todo = d.changed.concat(d.added);
  if (!todo.length) { say('Nothing to push: no file here has changed since the pull.'); return; }

  const dev = connect(Object.assign({}, o, { serial: o.serial || m.serial }));
  if (dev.serial !== m.serial && !o.force) {
    throw new Fail('These configs came from ' + m.model + ' (' + m.serial + '), not the connected device.');
  }
  const running = (dev.shell('pidof ' + sh(m.package) + ' || true', { quiet: true }) || '').trim();
  if (running && !o.force) {
    throw new Fail('RetroArch is running on the device. It writes its settings when it closes, which would ' +
      'undo this push.\nQuit RetroArch there (Main Menu > Quit), then run push again.');
  }

  say('Device:  ' + dev.model + ' (' + dev.serial + ')');
  const tmp = tempFile();
  const sent = []; const conflicts = []; const failed = [];
  try {
    for (const rel of todo) {
      const remote = (m.files[rel] && m.files[rel].device) || devicePath(m.mounts, rel);
      if (!remote) continue;
      const src = path.join(folder, ...rel.split('/'));

      // What the device has now, to spot edits made there since the pull.
      fs.rmSync(tmp.file, { force: true });
      const onDevice = dev.pull(remote, tmp.file) ? fs.readFileSync(tmp.file) : null;
      const known = m.files[rel] ? m.files[rel].sha256 : null;
      if (onDevice && sha256(onDevice) === local[rel]) {
        m.files[rel] = { device: remote, sha256: local[rel] };
        continue;
      }
      const clash = known ? (!onDevice ? 'removed on the device since the pull'
        : (sha256(onDevice) !== known ? 'changed on the device since the pull' : ''))
        : (onDevice ? 'a different file with this name is already on the device' : '');
      if (clash && !o.force) { conflicts.push(rel + '   (' + clash + ')'); continue; }

      if (onDevice) {
        const keep = statePath(folder, 'previous', ...rel.split('/')) + '.bak';
        fs.mkdirSync(path.dirname(keep), { recursive: true });
        fs.writeFileSync(keep, onDevice);
      }
      dev.write(src, remote);
      fs.rmSync(tmp.file, { force: true });
      if (!dev.pull(remote, tmp.file) || sha256(fs.readFileSync(tmp.file)) !== local[rel]) {
        failed.push(rel);
        continue;
      }
      m.files[rel] = { device: remote, sha256: local[rel] };
      sent.push(rel);
    }
  } finally {
    tmp.done();
    saveManifest(folder, m);
  }

  for (const r of sent) say('  sent     ' + r);
  for (const r of conflicts) say('  skipped  ' + r);
  for (const r of failed) say('  FAILED   ' + r + '   (the copy on the device does not match)');
  for (const r of d.deleted) say('  kept     ' + r + '   (deleted here, still on the device)');
  say('');
  say('Pushed ' + plural(sent.length, 'file') + ' to ' + dev.model + '.');
  if (sent.length) say('The versions they replaced are in ' + statePath(folder, 'previous') + '.');
  if (conflicts.length) {
    say(plural(conflicts.length, 'file') + ' skipped. Pull to take the device\'s version, or push with --force to overwrite it.');
  }
  if (failed.length || conflicts.length) process.exitCode = 1;
}

const HELP = `Copy RetroArch's config files between an Android device and this computer.

  node tools/android-sync.js pull   [folder]   copy the device's configs into the folder
  node tools/android-sync.js status [folder]   list what you changed in the folder
  node tools/android-sync.js push   [folder]   send the changed files back

The folder defaults to ./${DEFAULT_FOLDER}. Open it in the editor with "Open folder".

Options
  --serial <id>     which device, when more than one is connected
  --package <name>  RetroArch's package (found automatically)
  --main <path>     where retroarch.cfg is on the device
  --config <path>   RetroArch's config folder on the device
  --adb <path>      where adb is, when it is not on the PATH
  --force           pull over unsent changes, or push over the device's own changes
`;

function main(argv) {
  const o = parseArgs(argv);
  if (o.command === 'pull') pull(o);
  else if (o.command === 'status') status(o);
  else if (o.command === 'push') push(o);
  else if (o.command === 'help') say(HELP);
  else throw new Fail('Unknown command "' + o.command + '". Use pull, status or push.');
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (e) {
    if (!(e instanceof Fail)) throw e;
    process.stderr.write(e.message + '\n');
    process.exit(1);
  }
}

module.exports = { findAdb, sh, parseDevices, readSetting, normDevice, isInside, usableDir, storable, compare, devicePath, isPrivate, parseArgs };
