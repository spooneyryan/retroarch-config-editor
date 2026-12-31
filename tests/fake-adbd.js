/*
 * A pretend Android device for the tests: the device's side of the adb protocol
 * behind an object shaped like a WebUSB USBDevice, with a small in-memory file
 * system. It follows the real daemon where that matters to the editor:
 *
 *  - a packet's header and its data arrive as separate USB transfers;
 *  - an unknown key gets a new token, then a prompt the owner may never answer;
 *  - SEND deletes the target and recreates it owned by the shell user;
 *  - the file stream is closed after any failure;
 *  - directory listings include "." and "..".
 *
 * Plain JavaScript with no Node APIs, so the browser tests can load it too.
 */
(function () {
  'use strict';

  const CNXN = 0x4e584e43, AUTH = 0x48545541, OPEN = 0x4e45504f, OKAY = 0x59414b4f, CLSE = 0x45534c43, WRTE = 0x45545257;
  const DIGEST_INFO = [0x30, 0x21, 0x30, 0x09, 0x06, 0x05, 0x2b, 0x0e, 0x03, 0x02, 0x1a, 0x05, 0x00, 0x04, 0x14];
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const Q = "'(?:[^']|'\\\\'')*'"; // one shell-quoted word

  function concat(list) {
    let n = 0;
    for (const b of list) n += b.length;
    const out = new Uint8Array(n);
    let o = 0;
    for (const b of list) { out.set(b, o); o += b.length; }
    return out;
  }
  const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; };
  const rd32 = (b, o) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(o, true);
  const big = (bytes) => { let h = ''; for (const x of bytes) h += x.toString(16).padStart(2, '0'); return BigInt('0x' + (h || '0')); };
  const unquote = (s) => s.slice(1, -1).replace(/'\\''/g, "'");
  const norm = (p) => (String(p).replace(/\/+$/, '').replace(/^\/sdcard(?=\/|$)/, '/storage/emulated/0')) || '/';
  const parent = (p) => p.slice(0, p.lastIndexOf('/')) || '/';
  function modPow(b, e, m) { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; }

  class FakeAdbd {
    constructor(opts) {
      opts = opts || {};
      this.packetSize = opts.packetSize || 512;
      this.maxPayload = opts.maxPayload || 256 * 1024;
      this.model = opts.model || 'AIR X';
      this.secure = opts.secure !== false;
      this.acceptNewKeys = opts.acceptNewKeys !== false;
      this.zlpAfterFull = !!opts.zlpAfterFull;
      this.busy = !!opts.busy;
      this.trusted = [];            // moduli of keys the owner allowed
      this.offered = [];            // names of keys that asked
      this.badKeyBlobs = 0;
      this.running = new Set();     // packages with a live process
      this.readOnly = new Set();    // paths that refuse writes
      this.files = new Map();       // path -> { dir: true } | { data, mtime, owner }
      this.clock = 1800000000;
      this.log = { emptyFromHost: 0, fullFromHost: 0, shell: [], sends: [], errors: [] };
      this.mkdirp('/data/local/tmp');
      this.mkdirp('/storage/emulated/0');
      this._reset();
      this.usb = this._usb();
    }

    /* ---- file system ---- */
    mkdirp(path) {
      path = norm(path);
      const parts = path.split('/').filter(Boolean);
      let p = '';
      for (const part of parts) { p += '/' + part; if (!this.files.has(p)) this.files.set(p, { dir: true }); }
    }
    put(path, data, owner) {
      path = norm(path);
      this.mkdirp(parent(path));
      this.files.set(path, { data: typeof data === 'string' ? enc.encode(data) : data, mtime: ++this.clock, owner: owner || 'app' });
    }
    get(path) { return this.files.get(norm(path)) || null; }
    text(path) { const f = this.get(path); return f && !f.dir ? dec.decode(f.data) : null; }
    children(path) {
      path = norm(path);
      const prefix = path === '/' ? '/' : path + '/';
      const out = [];
      for (const p of this.files.keys()) if (p.startsWith(prefix) && p.indexOf('/', prefix.length) === -1 && p !== path) out.push(p.slice(prefix.length));
      return out;
    }
    blocked(path) { return this.readOnly.has(path) || this.readOnly.has(parent(path)); }

    /* ---- the USB side ---- */
    _reset() {
      this.out = [];        // transfers waiting for the host to read
      this.readers = [];    // host reads waiting for a transfer
      this.rx = null;       // packet being received
      this.streams = new Map();
      this.nextId = 100;
      this.token = null;
      this.plugged = true;
    }
    _usb() {
      const self = this;
      const ep = (n, dir) => ({ endpointNumber: n, direction: dir, type: 'bulk', packetSize: self.packetSize });
      const mtp = { alternateSetting: 0, interfaceClass: 6, interfaceSubclass: 1, interfaceProtocol: 1, endpoints: [ep(3, 'in'), ep(4, 'out')] };
      const dbg = { alternateSetting: 0, interfaceClass: 0xff, interfaceSubclass: 0x42, interfaceProtocol: 1, endpoints: [ep(1, 'in'), ep(2, 'out')] };
      const conf = { configurationValue: 1, interfaces: [
        { interfaceNumber: 0, alternate: mtp, alternates: [mtp] }, { interfaceNumber: 1, alternate: dbg, alternates: [dbg] }] };
      return {
        productName: this.model, serialNumber: 'FAKE0001', configurations: [conf], configuration: null, opened: false, claimed: null,
        async open() { if (!self.plugged) throw new Error('The device was disconnected.'); this.opened = true; },
        async selectConfiguration() { this.configuration = conf; },
        async claimInterface(n) {
          if (self.busy) throw new Error('Unable to claim interface.');
          if (n !== 1) throw new Error('claimed the wrong interface');
          this.claimed = n;
        },
        async selectAlternateInterface() {},
        async releaseInterface() { this.claimed = null; },
        async clearHalt() {},
        async close() { this.opened = false; this.claimed = null; self._drop('The transfer was cancelled.'); },
        async transferOut(n, data) {
          if (!this.opened || this.claimed === null || !self.plugged) throw new Error('The device was disconnected.');
          if (n !== 2) throw new Error('wrote to the wrong endpoint');
          self._fromHost(new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
          return { status: 'ok', bytesWritten: data.byteLength };
        },
        transferIn(n, length) {
          if (!this.opened || this.claimed === null || !self.plugged) return Promise.reject(new Error('The device was disconnected.'));
          if (n !== 1) return Promise.reject(new Error('read from the wrong endpoint'));
          return new Promise((resolve, reject) => { self.readers.push({ length, resolve, reject }); self._pump(); });
        },
      };
    }
    /** Pull the cable. */
    unplug() { this.plugged = false; this._drop('The device was disconnected.'); }
    /** Plug it back in: a fresh session, same files and trusted keys. */
    replug() { this._reset(); this.usb.opened = false; this.usb.claimed = null; }
    _drop(message) {
      const waiting = this.readers;
      this.readers = [];
      this.out = [];
      this.rx = null;
      this.streams = new Map();
      for (const r of waiting) r.reject(new Error(message));
    }
    _pump() {
      while (this.out.length && this.readers.length) {
        const t = this.out.shift();
        const r = this.readers.shift();
        if (t.length > r.length) { r.reject(new Error('babble: the device sent ' + t.length + ' bytes, the host asked for ' + r.length)); continue; }
        r.resolve({ status: 'ok', data: new DataView(t.buffer, t.byteOffset, t.byteLength) });
      }
    }
    _emit(bytes) { this.out.push(bytes); this._pump(); }
    _packet(cmd, arg0, arg1, data) {
      data = data || new Uint8Array(0);
      let sum = 0;
      for (const b of data) sum = (sum + b) >>> 0;
      this._emit(concat([u32(cmd), u32(arg0), u32(arg1), u32(data.length), u32(sum), u32((cmd ^ 0xffffffff) >>> 0)]));
      if (data.length) {
        this._emit(data);
        if (this.zlpAfterFull && data.length % this.packetSize === 0) this._emit(new Uint8Array(0));
      }
    }
    _fromHost(bytes) {
      if (bytes.length === 0) { this.log.emptyFromHost++; return; }
      if (!this.rx) {
        if (bytes.length !== 24) { this.log.errors.push('a header must be its own 24-byte transfer, got ' + bytes.length); return; }
        const cmd = rd32(bytes, 0);
        if (((cmd ^ rd32(bytes, 20)) >>> 0) !== 0xffffffff) { this.log.errors.push('bad magic'); return; }
        const head = { cmd, arg0: rd32(bytes, 4), arg1: rd32(bytes, 8), length: rd32(bytes, 12), sum: rd32(bytes, 16) };
        if (head.length > this.maxPayload) this.log.errors.push('packet larger than the agreed maximum');
        if (!head.length) return this._queue(head, new Uint8Array(0));
        this.rx = { head, parts: [], need: head.length };
        return;
      }
      this.rx.parts.push(bytes);
      this.rx.need -= bytes.length;
      if (this.rx.need < 0) { this.log.errors.push('more data than the header announced'); this.rx = null; return; }
      if (this.rx.need === 0) {
        const { head, parts } = this.rx;
        this.rx = null;
        const data = concat(parts);
        if (data.length % this.packetSize === 0) this.log.fullFromHost++;
        this._queue(head, data);
      }
    }
    _queue(head, data) {
      // Answer on a later turn, as a real device would.
      Promise.resolve().then(() => { if (this.plugged) this._onPacket(head, data); });
    }

    /* ---- protocol ---- */
    _online() {
      const banner = 'device::ro.product.name=AIR_X;ro.product.model=' + this.model + ';ro.product.device=AIR_X;features=shell_v2,cmd,stat_v2';
      this._packet(CNXN, 0x01000001, this.maxPayload, enc.encode(banner + '\0'));
    }
    _challenge() {
      this.token = crypto.getRandomValues(new Uint8Array(20));
      this._packet(AUTH, 1, 0, this.token);
    }
    _signedBy(n, signature) {
      const block = modPow(big(signature), 65537n, n).toString(16).padStart(512, '0');
      const want = '0001' + 'ff'.repeat(256 - 3 - DIGEST_INFO.length - 20) + '00' +
        DIGEST_INFO.concat(Array.from(this.token)).map((x) => x.toString(16).padStart(2, '0')).join('');
      return block === want;
    }
    _readKey(text) {
      const b64 = text.split(' ')[0];
      const bin = atob(b64);
      const blob = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      if (blob.length !== 524 || rd32(blob, 0) !== 64 || rd32(blob, 520) !== 65537) { this.badKeyBlobs++; return null; }
      const n = big(blob.slice(8, 264).reverse());
      const rr = big(blob.slice(264, 520).reverse());
      const n0inv = BigInt(rd32(blob, 4));
      const word = 1n << 32n;
      if ((n * n0inv + 1n) % word !== 0n || rr !== (1n << 4096n) % n) { this.badKeyBlobs++; return null; }
      return n;
    }
    _onPacket(p, data) {
      const st = this.streams.get(p.arg1);
      if (p.cmd === CNXN) {
        this.streams = new Map();
        if (this.secure) this._challenge(); else this._online();
      } else if (p.cmd === AUTH && p.arg0 === 2) {
        if (this.trusted.some((n) => this._signedBy(n, data))) this._online(); else this._challenge();
      } else if (p.cmd === AUTH && p.arg0 === 3) {
        const text = dec.decode(data).replace(/\0+$/, '');
        this.offered.push(text.split(' ').slice(1).join(' '));
        const n = this._readKey(text);
        if (n && this.acceptNewKeys) { this.trusted.push(n); this._online(); }
      } else if (p.cmd === OPEN) {
        const service = dec.decode(data).replace(/\0+$/, '');
        if (service !== 'sync:' && !service.startsWith('shell:')) return this._packet(CLSE, 0, p.arg0);
        const s = { id: this.nextId++, host: p.arg0, pending: [], waiting: false, ending: false, buf: new Uint8Array(0), send: null };
        this.streams.set(s.id, s);
        this._packet(OKAY, s.id, s.host);
        if (service.startsWith('shell:')) { this._write(s, enc.encode(this._shell(service.slice(6)))); this._end(s); }
        else s.sync = true;
      } else if (p.cmd === WRTE) {
        if (!st) return;
        this._packet(OKAY, st.id, st.host);
        if (st.sync) { st.buf = concat([st.buf, data]); this._sync(st); }
      } else if (p.cmd === OKAY) {
        if (st) { st.waiting = false; this._flush(st); }
      } else if (p.cmd === CLSE) {
        if (st) this.streams.delete(st.id);
      }
    }
    // One WRTE at a time, each waiting for the host's OKAY.
    _write(s, bytes) {
      for (let o = 0; o < bytes.length; o += this.maxPayload) s.pending.push(bytes.subarray(o, o + this.maxPayload));
      this._flush(s);
    }
    _end(s) { s.ending = true; this._flush(s); }
    _flush(s) {
      if (s.waiting || !this.streams.has(s.id)) return;
      if (s.pending.length) { s.waiting = true; this._packet(WRTE, s.id, s.host, s.pending.shift()); }
      else if (s.ending) { this.streams.delete(s.id); this._packet(CLSE, s.id, s.host); }
    }

    /* ---- file service ---- */
    _sync(s) {
      const take = (n) => { s.buf = s.buf.subarray(n); };
      const id4 = () => String.fromCharCode(s.buf[0], s.buf[1], s.buf[2], s.buf[3]);
      const fail = (message) => { const m = enc.encode(message); this._write(s, concat([enc.encode('FAIL'), u32(m.length), m])); this._end(s); };
      for (;;) {
        if (s.ending || s.buf.length < 8) return;
        const id = id4();
        const len = rd32(s.buf, 4);
        if (s.send) {
          if (id === 'DATA') {
            if (len > 64 * 1024) return fail('data chunk too large');
            if (s.buf.length < 8 + len) return;
            s.send.parts.push(s.buf.slice(8, 8 + len));
            take(8 + len);
            continue;
          }
          if (id !== 'DONE') return fail('unexpected ' + id);
          take(8);
          const { path, parts } = s.send;
          s.send = null;
          this.log.sends.push(path);
          if (this.blocked(path)) return fail("couldn't create file: Permission denied");
          this.mkdirp(parent(path));
          this.files.delete(path); // unlink, then create as the shell user
          this.files.set(path, { data: concat(parts), mtime: len, owner: 'shell' });
          this._write(s, concat([enc.encode('OKAY'), u32(0)]));
          continue;
        }
        if (id === 'QUIT') { take(8); return this._end(s); }
        if (s.buf.length < 8 + len) return;
        const arg = dec.decode(s.buf.subarray(8, 8 + len));
        take(8 + len);
        if (id === 'STAT') {
          const f = this.get(arg);
          const mode = !f ? 0 : f.dir ? 0o040771 : 0o100660;
          this._write(s, concat([enc.encode('STAT'), u32(mode), u32(f && !f.dir ? f.data.length : f ? 3452 : 0), u32(f && f.mtime ? f.mtime : 0)]));
        } else if (id === 'LIST') {
          const dir = norm(arg);
          const f = this.get(dir);
          const out = [];
          if (f && f.dir) {
            for (const name of ['.', '..'].concat(this.children(dir))) {
              const c = name === '.' || name === '..' ? { dir: true } : this.get(dir + '/' + name);
              const nm = enc.encode(name);
              out.push(enc.encode('DENT'), u32(c.dir ? 0o040771 : 0o100660), u32(c.dir ? 3452 : c.data.length), u32(c.mtime || 0), u32(nm.length), nm);
            }
          }
          out.push(enc.encode('DONE'), new Uint8Array(16));
          this._write(s, concat(out));
        } else if (id === 'RECV') {
          const f = this.get(arg);
          if (!f || f.dir) return fail('open failed: No such file or directory');
          const out = [];
          for (let o = 0; o < f.data.length; o += 64 * 1024) {
            const chunk = f.data.subarray(o, o + 64 * 1024);
            out.push(enc.encode('DATA'), u32(chunk.length), chunk);
          }
          out.push(enc.encode('DONE'), u32(0));
          this._write(s, concat(out));
        } else if (id === 'SEND') {
          const comma = arg.lastIndexOf(',');
          s.send = { path: norm(arg.slice(0, comma)), parts: [] };
        } else {
          return fail('unknown command ' + id);
        }
      }
    }

    /* ---- the few shell commands the editor sends ---- */
    _shell(cmd) {
      this.log.shell.push(cmd);
      let m = /^\(([\s\S]*)\) 2>&1; echo __ra_rc=\$\?$/.exec(cmd);
      if (m) { const r = this._command(m[1]); return r.out + '__ra_rc=' + r.code + '\n'; }
      if ((m = new RegExp('^pidof (' + Q + ')$').exec(cmd))) return this.running.has(unquote(m[1])) ? '4321\n' : '';
      if ((m = /^for p in (.+); do \[ -f \/storage\/emulated\/0\/Android\/data\/\$p\/files\/retroarch\.cfg \] && echo \$p; done$/.exec(cmd))) {
        return m[1].split(' ').filter((p) => this.get('/storage/emulated/0/Android/data/' + p + '/files/retroarch.cfg')).map((p) => p + '\n').join('');
      }
      return '/system/bin/sh: ' + cmd.split(' ')[0] + ': inaccessible or not found\n';
    }
    _command(c) {
      let m = new RegExp('^mkdir -p (' + Q + ') && cat (' + Q + ') > (' + Q + '); rc=\\$\\?; rm -f (' + Q + '); exit \\$rc$').exec(c);
      if (m) {
        const [dir, src, dst, tmp] = m.slice(1).map((w) => norm(unquote(w)));
        const from = this.get(src);
        let r = { code: 0, out: '' };
        if (this.blocked(dst)) r = { code: 1, out: "/system/bin/sh: can't create " + dst + ': Permission denied\n' };
        else if (!from) r = { code: 1, out: 'cat: ' + src + ': No such file or directory\n' };
        else {
          this.mkdirp(dir);
          const old = this.get(dst);
          // Writing into an existing file keeps its owner; a new one belongs to whoever made it.
          if (old && !old.dir) { old.data = from.data.slice(); old.mtime = ++this.clock; }
          else this.files.set(dst, { data: from.data.slice(), mtime: ++this.clock, owner: /\/Android\/data\//.test(dst) ? 'shell' : 'media' });
        }
        this.files.delete(tmp);
        return r;
      }
      if ((m = new RegExp('^rm -f (' + Q + ')$').exec(c))) {
        const p = norm(unquote(m[1]));
        if (this.blocked(p)) return { code: 1, out: 'rm: ' + p + ': Permission denied\n' };
        this.files.delete(p);
        return { code: 0, out: '' };
      }
      if ((m = new RegExp('^mkdir -p (' + Q + ')$').exec(c))) {
        const p = norm(unquote(m[1]));
        if (this.blocked(p)) return { code: 1, out: 'mkdir: ' + p + ': Permission denied\n' };
        this.mkdirp(p);
        return { code: 0, out: '' };
      }
      return { code: 127, out: '/system/bin/sh: ' + c.split(' ')[0] + ': inaccessible or not found\n' };
    }
  }

  /** A device set up like a real handheld: main config in Android/data, the rest under RetroArch/. */
  FakeAdbd.handheld = function (opts) {
    const d = new FakeAdbd(opts);
    const R = '/storage/emulated/0/RetroArch';
    d.put('/storage/emulated/0/Android/data/com.retroarch.aarch64/files/retroarch.cfg',
      'video_vsync = "true"\nrgui_config_directory = "' + R + '/config"\ninput_remapping_directory = "' + R + '/config/remaps"\naudio_latency = "64"\n');
    d.put(R + '/config/global.slangp', 'shaders = "1"\n', 'media');
    d.put(R + '/config/Snes9x/Snes9x.opt', 'snes9x_overclock_superfx = "150%"\n', 'media');
    d.put(R + '/config/mGBA/mGBA.opt', 'mgba_solar_sensor_level = "0"\n', 'media');
    d.put(R + "/config/mGBA/Bob's Game (USA) [!].cfg", 'video_frame_delay = "4"\n', 'media');
    d.put(R + '/config/remaps/Snes9x/Snes9x.rmp', 'input_player1_btn_a = "8"\n', 'media');
    d.put(R + '/saves/Snes9x/game.srm', 'not a config', 'media');
    d.put(R + '/system/bios.cfg', 'should_not = "load"\n', 'media');
    d.put(R + '/retroarch.cfg', 'stale_copy = "true"\n', 'media');
    return d;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = FakeAdbd;
  else globalThis.FakeAdbd = FakeAdbd;
})();
