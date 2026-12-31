/*
 * Android devices over USB.
 *
 * A device plugged into a computer shows up over MTP, which a browser's folder
 * picker cannot open, and on the device itself Android hides Android/data, where
 * retroarch.cfg lives. The device's debugging interface (adb) reaches both, and
 * WebUSB lets a page talk to it. This file speaks just enough of the adb
 * protocol to list, read and write files, and presents the result as a folder
 * handle, so the rest of the editor treats the device like any opened folder.
 */
(function () {
  'use strict';
  const RA = (globalThis.RA = globalThis.RA || {});
  const adb = (RA.adb = {});

  const A_CNXN = 0x4e584e43, A_AUTH = 0x48545541, A_OPEN = 0x4e45504f;
  const A_OKAY = 0x59414b4f, A_CLSE = 0x45534c43, A_WRTE = 0x45545257;
  const VERSION = 0x01000001;
  const MAX_PAYLOAD = 256 * 1024;
  const AUTH_TOKEN = 1, AUTH_SIGNATURE = 2, AUTH_RSAPUBLICKEY = 3;
  const SYNC_CHUNK = 64 * 1024;
  const S_IFMT = 0o170000, S_IFDIR = 0o040000, S_IFREG = 0o100000;

  const KEY_STORE = 'ra-config-editor-adbkey';
  const KEY_NAME = 'retroarch-config-editor@browser';
  const TMP_FILE = '/data/local/tmp/.retroarch-config-editor.tmp';
  const PACKAGES = ['com.retroarch.aarch64', 'com.retroarch', 'com.retroarch.ra32'];
  const DEFAULT_CONFIG_DIR = '/storage/emulated/0/RetroArch/config';
  const EMPTY = new Uint8Array(0);
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  class AdbError extends Error {
    constructor(message, code) { super(message); this.name = 'AdbError'; this.code = code || ''; }
  }
  const gone = () => new AdbError('The device is not connected.', 'closed');
  const notFound = (name) => Object.assign(new Error('"' + name + '" is not on the device.'), { name: 'NotFoundError' });

  // Not offered on Android itself: a device cannot plug into its own debugging port.
  adb.supported = typeof navigator !== 'undefined' && !!navigator.usb && !/Android/i.test(navigator.userAgent || '');
  adb.USB_FILTER = { classCode: 0xff, subclassCode: 0x42, protocolCode: 0x01 };
  adb.AdbError = AdbError;

  /* ---------------------------------------------------------------- bytes */
  function concat(list) {
    let n = 0;
    for (const b of list) n += b.length;
    const out = new Uint8Array(n);
    let o = 0;
    for (const b of list) { out.set(b, o); o += b.length; }
    return out;
  }
  function u32le(n) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n >>> 0, true);
    return b;
  }
  const readU32 = (bytes, off) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(off, true);
  const tag = (bytes, off) => String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);

  /** Quote a string for the device's shell. */
  function quote(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }

  /* -------------------------------------------------------------- packets */
  function checksum(data) {
    let s = 0;
    for (let i = 0; i < data.length; i++) s = (s + data[i]) >>> 0;
    return s;
  }
  function packHeader(cmd, arg0, arg1, data) {
    const b = new Uint8Array(24);
    const v = new DataView(b.buffer);
    v.setUint32(0, cmd, true);
    v.setUint32(4, arg0 >>> 0, true);
    v.setUint32(8, arg1 >>> 0, true);
    v.setUint32(12, data ? data.length : 0, true);
    v.setUint32(16, data ? checksum(data) : 0, true);
    v.setUint32(20, (cmd ^ 0xffffffff) >>> 0, true);
    return b;
  }
  function unpackHeader(b) {
    if (!b || b.length !== 24) return null;
    const cmd = readU32(b, 0);
    if (((cmd ^ readU32(b, 20)) >>> 0) !== 0xffffffff) return null;
    return { cmd, arg0: readU32(b, 4), arg1: readU32(b, 8), length: readU32(b, 12) };
  }

  /* ---------------------------------------------------------- USB transport */
  // A transport sends and receives whole packets: send(header, data), receive(), close().
  async function usbTransport(usb) {
    let pick = null;
    for (const conf of usb.configurations || []) {
      for (const iface of conf.interfaces) {
        for (const alt of iface.alternates) {
          if (!pick && alt.interfaceClass === 0xff && alt.interfaceSubclass === 0x42 && alt.interfaceProtocol === 0x01) pick = { conf, iface, alt };
        }
      }
    }
    const epIn = pick && pick.alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk');
    const epOut = pick && pick.alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
    if (!epIn || !epOut) {
      throw new AdbError('That device has no debugging connection. Turn on USB debugging in its developer options, then try again.', 'no-interface');
    }
    const number = pick.iface.interfaceNumber;
    try {
      await usb.open();
      if (!usb.configuration || usb.configuration.configurationValue !== pick.conf.configurationValue) {
        await usb.selectConfiguration(pick.conf.configurationValue);
      }
      await usb.claimInterface(number);
      if (pick.alt.alternateSetting && (!pick.iface.alternate || pick.iface.alternate.alternateSetting !== pick.alt.alternateSetting)) {
        await usb.selectAlternateInterface(number, pick.alt.alternateSetting);
      }
    } catch (e) {
      try { await usb.close(); } catch (e2) { /* was not open */ }
      throw new AdbError('Could not take over the device\'s debugging connection (' + e.message + '). Another program is probably using it. ' +
        'If adb is running on this computer, stop it with "adb kill-server", close Android Studio and similar tools, then try again.', 'busy');
    }

    const view = (dv) => new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    async function readIn(length) {
      for (;;) {
        const r = await usb.transferIn(epIn.endpointNumber, length);
        if (r.status === 'stall') { await usb.clearHalt('in', epIn.endpointNumber); continue; }
        return r.data ? view(r.data) : EMPTY;
      }
    }
    let sending = Promise.resolve();
    return {
      // Header and data travel as separate transfers, and the pair must not interleave with another packet.
      send(header, data) {
        const run = sending.then(async () => {
          await usb.transferOut(epOut.endpointNumber, header);
          if (data && data.length) {
            await usb.transferOut(epOut.endpointNumber, data);
            // A transfer that fills its last packet needs an empty one to mark its end.
            if (data.length % epOut.packetSize === 0) await usb.transferOut(epOut.endpointNumber, EMPTY);
          }
        });
        sending = run.catch(() => {});
        return run;
      },
      async receive() {
        for (;;) {
          const head = unpackHeader(await readIn(epIn.packetSize));
          if (!head) continue; // an empty or stray transfer
          let data = EMPTY;
          if (head.length) {
            data = new Uint8Array(head.length);
            let got = 0;
            while (got < head.length) {
              const part = await readIn(head.length - got);
              data.set(part.subarray(0, head.length - got), got);
              got += part.length;
            }
          }
          return { cmd: head.cmd, arg0: head.arg0, arg1: head.arg1, data };
        }
      },
      async close() {
        try { await usb.releaseInterface(number); } catch (e) { /* already gone */ }
        try { await usb.close(); } catch (e) { /* already gone */ }
      },
    };
  }

  /* ------------------------------------------------------------------ keys */
  // The device trusts a computer by its RSA key. adb signs the device's token as
  // if it were a SHA-1 digest, which WebCrypto will not do, so the signing is
  // done here with BigInt.
  function b64ToBytes(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function bytesToBig(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return BigInt('0x' + (hex || '0'));
  }
  function bigToBytes(n, length) { // big-endian
    const out = new Uint8Array(length);
    for (let i = length - 1; i >= 0; i--) { out[i] = Number(n & 0xffn); n >>= 8n; }
    return out;
  }
  function modPow(base, exp, mod) {
    let r = 1n;
    base %= mod;
    while (exp > 0n) {
      if (exp & 1n) r = (r * base) % mod;
      base = (base * base) % mod;
      exp >>= 1n;
    }
    return r;
  }

  async function generateKey() {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-1' },
      true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    return { n: jwk.n, e: jwk.e, d: jwk.d };
  }

  // Kept in this browser so the device only has to be asked once.
  async function loadKey() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY_STORE) || 'null');
      if (saved && saved.n && saved.d && saved.e) return saved;
    } catch (e) { /* none yet, or storage is off */ }
    const key = await generateKey();
    try { localStorage.setItem(KEY_STORE, JSON.stringify(key)); } catch (e) { /* asks again next time */ }
    return key;
  }

  const SHA1_DIGEST_INFO = new Uint8Array([0x30, 0x21, 0x30, 0x09, 0x06, 0x05, 0x2b, 0x0e, 0x03, 0x02, 0x1a, 0x05, 0x00, 0x04, 0x14]);

  function signToken(key, token) {
    const n = bytesToBig(b64ToBytes(key.n));
    const d = bytesToBig(b64ToBytes(key.d));
    const size = b64ToBytes(key.n).length;
    const block = new Uint8Array(size).fill(0xff);
    block[0] = 0x00;
    block[1] = 0x01;
    const tail = SHA1_DIGEST_INFO.length + token.length;
    block[size - tail - 1] = 0x00;
    block.set(SHA1_DIGEST_INFO, size - tail);
    block.set(token, size - token.length);
    return bigToBytes(modPow(bytesToBig(block), d, n), size);
  }

  // Android's own public key layout: word count, -1/n mod 2^32, n, R^2 mod n, exponent, all little-endian.
  function publicKeyBlob(key, name) {
    const nBytes = b64ToBytes(key.n);
    const size = nBytes.length;
    const n = bytesToBig(nBytes);
    const word = 1n << 32n;
    const low = n % word;
    let inv = low; // Newton's iteration for the inverse of n modulo 2^32
    for (let i = 0; i < 5; i++) inv = (inv * ((((2n - low * inv) % word) + word) % word)) % word;
    const n0inv = (word - inv) % word;
    const rr = (1n << BigInt(size * 16)) % n;
    const blob = concat([
      u32le(size / 4), u32le(Number(n0inv)),
      bigToBytes(n, size).reverse(), bigToBytes(rr, size).reverse(),
      u32le(Number(bytesToBig(b64ToBytes(key.e)))),
    ]);
    return enc.encode(bytesToB64(blob) + ' ' + name + '\0');
  }

  /* ------------------------------------------------------------ connection */
  class Stream {
    constructor(conn, localId) {
      this.conn = conn;
      this.localId = localId;
      this.remoteId = 0;
      this.queue = [];
      this.closed = false;
      this.error = null;
      this.waiter = null;
      this.ack = null;
      this.opening = null;
    }
    _wake() { if (this.waiter) { const w = this.waiter; this.waiter = null; w(); } }
    _end(err) {
      this.closed = true;
      this.error = err || null;
      const why = err || new AdbError('The device closed the connection.', 'closed');
      if (this.opening) { const o = this.opening; this.opening = null; o.reject(why); }
      if (this.ack) { const a = this.ack; this.ack = null; a.reject(why); }
      this._wake();
    }
    /** The next chunk the device sent, or null once it has closed the stream. */
    async read() {
      for (;;) {
        if (this.queue.length) return this.queue.shift();
        if (this.closed) { if (this.error) throw this.error; return null; }
        await new Promise((resolve) => { this.waiter = resolve; });
      }
    }
    /** Each chunk waits for the device to acknowledge it before the next goes out. */
    async write(bytes) {
      const max = this.conn.maxPayload;
      for (let o = 0; o < bytes.length; o += max) {
        if (this.closed) throw this.error || new AdbError('The device closed the connection.', 'closed');
        const acked = new Promise((resolve, reject) => { this.ack = { resolve, reject }; });
        await this.conn._send(A_WRTE, this.localId, this.remoteId, bytes.subarray(o, o + max));
        await acked;
      }
    }
    async close() {
      if (this.closed) return;
      this.closed = true;
      this.conn.streams.delete(this.localId);
      this._wake();
      try { await this.conn._send(A_CLSE, this.localId, this.remoteId); } catch (e) { /* connection already down */ }
    }
  }

  class Connection {
    constructor(transport) {
      this.t = transport;
      this.streams = new Map();
      this.nextId = 1;
      this.maxPayload = 4096;
      this.banner = '';
      this.dead = null;
      this.onclose = null;
    }
    _send(cmd, arg0, arg1, data) {
      if (this.dead) return Promise.reject(this.dead);
      return this.t.send(packHeader(cmd, arg0, arg1, data), data || null);
    }

    /** Introduce ourselves and prove who we are. Resolves once the device accepts. */
    async handshake(key, onAuthorize) {
      await this._send(A_CNXN, VERSION, MAX_PAYLOAD, enc.encode('host::\0'));
      let signed = false, offered = false;
      for (;;) {
        const p = await this.t.receive();
        if (p.cmd === A_CNXN) {
          this.maxPayload = Math.max(4096, Math.min(p.arg1, MAX_PAYLOAD));
          this.banner = dec.decode(p.data).replace(/\0+$/, '');
          return;
        }
        if (p.cmd !== A_AUTH || p.arg0 !== AUTH_TOKEN) continue;
        if (!signed) {
          signed = true;
          await this._send(A_AUTH, AUTH_SIGNATURE, 0, signToken(key, p.data));
        } else if (!offered) {
          // The device does not know this key: offer it, and the device asks its owner.
          offered = true;
          if (onAuthorize) onAuthorize();
          await this._send(A_AUTH, AUTH_RSAPUBLICKEY, 0, publicKeyBlob(key, KEY_NAME));
        }
      }
    }

    /** Start routing incoming packets to their streams. */
    start() {
      (async () => {
        try { for (;;) this._dispatch(await this.t.receive()); }
        catch (e) { this._fail(gone()); }
      })();
    }
    _dispatch(p) {
      const s = this.streams.get(p.arg1);
      if (p.cmd === A_OKAY) {
        if (!s) return;
        if (!s.remoteId) { s.remoteId = p.arg0; const o = s.opening; s.opening = null; if (o) o.resolve(); }
        else if (s.ack) { const a = s.ack; s.ack = null; a.resolve(); }
      } else if (p.cmd === A_WRTE) {
        if (!s) { this._send(A_CLSE, p.arg1, p.arg0).catch(() => {}); return; }
        s.queue.push(p.data);
        s._wake();
        this._send(A_OKAY, s.localId, s.remoteId).catch(() => {});
      } else if (p.cmd === A_CLSE) {
        if (!s) return;
        this.streams.delete(p.arg1);
        if (s.remoteId) this._send(A_CLSE, s.localId, s.remoteId).catch(() => {});
        s._end(s.remoteId ? null : new AdbError('The device refused the request.', 'refused'));
      }
    }
    _fail(err) {
      if (this.dead) return;
      this.dead = err;
      for (const s of this.streams.values()) s._end(err);
      this.streams.clear();
      if (this.onclose) this.onclose(err);
    }

    async open(service) {
      if (this.dead) throw this.dead;
      const s = new Stream(this, this.nextId++);
      this.streams.set(s.localId, s);
      const opened = new Promise((resolve, reject) => { s.opening = { resolve, reject }; });
      try {
        await this._send(A_OPEN, s.localId, 0, enc.encode(service + '\0'));
        await opened;
      } catch (e) { this.streams.delete(s.localId); throw e; }
      return s;
    }
    async close() {
      this._fail(gone());
      await this.t.close();
    }
  }

  /* -------------------------------------------------------- file transfer */
  // adb's "sync" service: one stream carrying STAT, LIST, RECV and SEND requests.
  class Sync {
    constructor(conn) { this.conn = conn; this.stream = null; this.buf = EMPTY; }
    async _ready() {
      if (!this.stream || this.stream.closed) { this.stream = await this.conn.open('sync:'); this.buf = EMPTY; }
    }
    async _take(n) {
      while (this.buf.length < n) {
        const chunk = await this.stream.read();
        if (!chunk) throw new AdbError('The device closed the file connection.', 'closed');
        this.buf = this.buf.length ? concat([this.buf, chunk]) : chunk;
      }
      const out = this.buf.subarray(0, n);
      this.buf = this.buf.subarray(n);
      return out;
    }
    _request(id, text) {
      const body = enc.encode(text);
      return this.stream.write(concat([enc.encode(id), u32le(body.length), body]));
    }
    // The device ends the stream after any failure, and an unexpected answer leaves it
    // in an unknown state, so drop it either way; the next call opens a new one.
    async _guard(fn) {
      await this._ready();
      try { return await fn(); }
      catch (e) {
        const s = this.stream;
        this.stream = null;
        if (s) s.close();
        throw e;
      }
    }
    async _fail(lengthBytes) {
      const message = dec.decode(await this._take(readU32(lengthBytes, 0)));
      return new AdbError(message || 'The device refused.', 'failed');
    }

    stat(path) {
      return this._guard(async () => {
        await this._request('STAT', path);
        const r = await this._take(16);
        if (tag(r, 0) !== 'STAT') throw new AdbError('Unexpected answer from the device.', 'protocol');
        return { mode: readU32(r, 4), size: readU32(r, 8), mtime: readU32(r, 12) };
      });
    }
    list(path) {
      return this._guard(async () => {
        await this._request('LIST', path);
        const out = [];
        for (;;) {
          const r = await this._take(20);
          const id = tag(r, 0);
          if (id === 'DONE') return out;
          if (id !== 'DENT') throw new AdbError('Unexpected answer from the device.', 'protocol');
          const entry = { mode: readU32(r, 4), size: readU32(r, 8), mtime: readU32(r, 12) };
          entry.name = dec.decode(await this._take(readU32(r, 16)));
          if (entry.name !== '.' && entry.name !== '..') out.push(entry);
        }
      });
    }
    recv(path) {
      return this._guard(async () => {
        await this._request('RECV', path);
        const parts = [];
        for (;;) {
          const r = await this._take(8);
          const id = tag(r, 0);
          if (id === 'DONE') return concat(parts);
          if (id === 'FAIL') throw await this._fail(r.subarray(4));
          if (id !== 'DATA') throw new AdbError('Unexpected answer from the device.', 'protocol');
          parts.push((await this._take(readU32(r, 4))).slice());
        }
      });
    }
    send(path, mode, bytes, mtime) {
      return this._guard(async () => {
        const target = enc.encode(path + ',' + mode);
        const parts = [enc.encode('SEND'), u32le(target.length), target];
        for (let o = 0; o < bytes.length; o += SYNC_CHUNK) {
          const chunk = bytes.subarray(o, o + SYNC_CHUNK);
          parts.push(enc.encode('DATA'), u32le(chunk.length), chunk);
        }
        parts.push(enc.encode('DONE'), u32le(mtime));
        await this.stream.write(concat(parts));
        const r = await this._take(8);
        const id = tag(r, 0);
        if (id === 'FAIL') throw await this._fail(r.subarray(4));
        if (id !== 'OKAY') throw new AdbError('Unexpected answer from the device.', 'protocol');
      });
    }
  }

  /* ---------------------------------------------------------------- device */
  const isDir = (st) => (st.mode & S_IFMT) === S_IFDIR;
  const isFile = (st) => (st.mode & S_IFMT) === S_IFREG;
  const parentOf = (path) => path.slice(0, path.lastIndexOf('/')) || '/';

  // One thing at a time: the editor reads files in parallel, the wire cannot.
  class Device {
    constructor() {
      this.conn = null;
      this.sync = null;
      this.usb = null;
      this.model = 'Android device';
      this.serial = '';
      this.pkg = '';
      this.root = null;
      this._queue = Promise.resolve();
    }
    attach(conn, usb) {
      this.conn = conn;
      this.usb = usb || null;
      this.sync = new Sync(conn);
    }
    get connected() { return !!this.conn && !this.conn.dead; }
    _run(fn) {
      const p = this._queue.then(() => {
        if (!this.connected) throw gone();
        return fn();
      });
      this._queue = p.catch(() => {});
      return p;
    }
    async _shell(cmd) {
      const s = await this.conn.open('shell:' + cmd);
      const parts = [];
      for (;;) {
        const chunk = await s.read();
        if (!chunk) break;
        parts.push(chunk);
      }
      return dec.decode(concat(parts)).replace(/\r\n/g, '\n');
    }
    // The plain shell service does not report an exit status, so ask for it in the output.
    async _exec(cmd) {
      const out = await this._shell('(' + cmd + ') 2>&1; echo __ra_rc=$?');
      const m = /__ra_rc=(\d+)\s*$/.exec(out);
      if (!m) throw new AdbError('The device did not answer a command.', 'protocol');
      return { code: Number(m[1]), out: out.slice(0, m.index).trim() };
    }

    stat(path) { return this._run(() => this.sync.stat(path)); }
    list(path) { return this._run(() => this.sync.list(path)); }
    read(path) { return this._run(() => this.sync.recv(path)); }
    shell(cmd) { return this._run(() => this._shell(cmd)); }

    /**
     * Write a file in place. Sending it straight to its path would delete and
     * recreate it owned by the shell user, and inside Android/data RetroArch
     * could then no longer save over it. So it goes to a scratch file first and
     * is copied over the target's contents.
     */
    write(path, bytes) {
      return this._run(async () => {
        await this.sync.send(TMP_FILE, 0o100644, bytes, Math.floor(Date.now() / 1000));
        const r = await this._exec('mkdir -p ' + quote(parentOf(path)) + ' && cat ' + quote(TMP_FILE) + ' > ' + quote(path) +
          '; rc=$?; rm -f ' + quote(TMP_FILE) + '; exit $rc');
        if (r.code !== 0) throw new AdbError('The device would not write ' + path + (r.out ? ' (' + r.out + ')' : '') + '.', 'failed');
        const st = await this.sync.stat(path);
        if (st.size !== bytes.length) throw new AdbError(path + ' did not arrive whole on the device.', 'failed');
        return st;
      });
    }
    remove(path) {
      return this._run(async () => {
        const r = await this._exec('rm -f ' + quote(path));
        if (r.code !== 0) throw new AdbError('The device would not delete ' + path + (r.out ? ' (' + r.out + ')' : '') + '.', 'failed');
      });
    }
    mkdir(path) {
      return this._run(async () => {
        const r = await this._exec('mkdir -p ' + quote(path));
        if (r.code !== 0) throw new AdbError('The device would not create ' + path + (r.out ? ' (' + r.out + ')' : '') + '.', 'failed');
      });
    }
    /** True while RetroArch is open on the device: it rewrites its settings when it closes. */
    async retroarchRunning() {
      if (!this.pkg) return false;
      return (await this.shell('pidof ' + quote(this.pkg))).trim() !== '';
    }
    async close() {
      const conn = this.conn;
      this.conn = null;
      if (conn) await conn.close();
    }
  }

  /* ------------------------------------------------------- folder handles */
  // The same shape as the browser's own directory and file handles, as far as the editor uses them.
  function checkName(name) {
    if (!name || name === '.' || name === '..' || name.indexOf('/') !== -1) throw new TypeError('Not a usable name: ' + name);
  }

  function fileHandle(dev, path, name) {
    return {
      kind: 'file', name, devicePath: path,
      async getFile() {
        const st = await dev.stat(path);
        if (!isFile(st)) throw notFound(name);
        const bytes = async () => { const b = await dev.read(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
        return { name, size: st.size, lastModified: st.mtime * 1000, arrayBuffer: bytes, text: async () => dec.decode(await bytes()) };
      },
      async createWritable() {
        const parts = [];
        return {
          async write(data) { parts.push(data); },
          async close() { await dev.write(path, new Uint8Array(await new Blob(parts).arrayBuffer())); },
        };
      },
    };
  }

  /**
   * A directory on the device. `overlay` (the root only) maps names to places
   * elsewhere on the device: { name: { file: path } | { dir: path } }.
   * With `listing` off, only the overlay's entries are listed.
   */
  function dirHandle(dev, path, name, overlay, listing) {
    overlay = overlay || {};
    const self = {
      kind: 'directory', name, devicePath: path,
      async* entries() {
        const seen = new Set();
        for (const key of Object.keys(overlay)) {
          const o = overlay[key];
          const st = await dev.stat(o.file || o.dir);
          if (o.file ? isFile(st) : isDir(st)) {
            seen.add(key);
            yield [key, o.file ? fileHandle(dev, o.file, key) : dirHandle(dev, o.dir, key)];
          }
        }
        if (listing === false) return;
        for (const e of await dev.list(path)) {
          if (seen.has(e.name)) continue;
          if (isDir(e)) yield [e.name, dirHandle(dev, path + '/' + e.name, e.name)];
          else if (isFile(e)) yield [e.name, fileHandle(dev, path + '/' + e.name, e.name)];
        }
      },
      async getDirectoryHandle(child, opts) {
        checkName(child);
        const o = overlay[child];
        if (o && o.file) throw new TypeError(child + ' is a file.');
        const p = o ? o.dir : path + '/' + child;
        const st = await dev.stat(p);
        if (!isDir(st)) {
          if (st.mode) throw new TypeError(child + ' is not a folder.');
          if (!opts || !opts.create) throw notFound(child);
          await dev.mkdir(p);
        }
        return dirHandle(dev, p, child);
      },
      async getFileHandle(child, opts) {
        checkName(child);
        const o = overlay[child];
        if (o && o.dir) throw new TypeError(child + ' is a folder.');
        const p = o ? o.file : path + '/' + child;
        const st = await dev.stat(p);
        if (isDir(st)) throw new TypeError(child + ' is a folder.');
        if (!st.mode && (!opts || !opts.create)) throw notFound(child);
        return fileHandle(dev, p, child);
      },
      async removeEntry(child) {
        checkName(child);
        const o = overlay[child];
        if (o && o.dir) throw new TypeError(child + ' is a folder.');
        const p = o ? o.file : path + '/' + child;
        if (isDir(await dev.stat(p))) throw new TypeError(child + ' is a folder.');
        await dev.remove(p);
      },
    };
    return self;
  }

  /* ------------------------------------------------------ finding RetroArch */
  function readSetting(text, key) {
    const re = new RegExp('^[ \\t]*' + key.replace(/[^\w]/g, '\\$&') + '[ \\t]*=[ \\t]*(?:"([^"]*)"|(\\S*))', 'm');
    const m = re.exec(String(text));
    return m ? (m[1] !== undefined ? m[1] : m[2]) : '';
  }
  function normPath(p) {
    return String(p).replace(/\/+$/, '')
      .replace(/^\/sdcard(?=\/|$)/, '/storage/emulated/0')
      .replace(/^\/storage\/self\/primary(?=\/|$)/, '/storage/emulated/0');
  }
  const usableDir = (v) => !!v && v !== 'default' && v.charAt(0) === '/';
  const isInside = (child, parent) => normPath(child) === normPath(parent) || normPath(child).startsWith(normPath(parent) + '/');
  // The top of a storage volume: far too much to treat as RetroArch's folder.
  const isStorageRoot = (p) => /^(\/storage\/emulated\/\d+|\/storage\/[^/]+|\/mnt\/[^/]+|)$/.test(normPath(p));

  /**
   * Find RetroArch's files and return a folder handle laid out like a desktop
   * RetroArch folder: retroarch.cfg at the top, with config/ beside it.
   */
  async function openRetroArch(dev) {
    const found = await dev.shell('for p in ' + PACKAGES.join(' ') +
      '; do [ -f /storage/emulated/0/Android/data/$p/files/retroarch.cfg ] && echo $p; done');
    const pkg = found.split('\n').map((s) => s.trim()).find((s) => PACKAGES.indexOf(s) !== -1);
    if (!pkg) {
      throw new AdbError('RetroArch\'s retroarch.cfg was not found on the device. Start RetroArch there once, quit it, and connect again.', 'no-retroarch');
    }
    const main = '/storage/emulated/0/Android/data/' + pkg + '/files/retroarch.cfg';
    const text = dec.decode(await dev.read(main));

    let configDir = readSetting(text, 'rgui_config_directory');
    configDir = normPath(usableDir(configDir) ? configDir : DEFAULT_CONFIG_DIR);
    const hasConfig = isDir(await dev.stat(configDir));
    const parent = parentOf(configDir);
    // RetroArch/config: show the RetroArch folder itself, so backups and cheats sit where a desktop install has them.
    const whole = hasConfig && /\/config$/i.test(configDir) && !isStorageRoot(parent);

    const overlay = { 'retroarch.cfg': { file: main } };
    if (hasConfig && !whole) overlay.config = { dir: configDir };
    const remaps = readSetting(text, 'input_remapping_directory');
    if (usableDir(remaps) && !isInside(remaps, configDir) && !(whole && isInside(remaps, parent)) && isDir(await dev.stat(normPath(remaps)))) {
      overlay.remaps = { dir: normPath(remaps) };
    }

    dev.pkg = pkg;
    dev.places = { main, config: hasConfig ? configDir : '', base: whole ? parent : parentOf(main) };
    dev.root = dirHandle(dev, dev.places.base, dev.model, overlay, whole);
    dev.root.device = dev;
    return dev.root;
  }

  /* ---------------------------------------------------------------- connect */
  /**
   * Connect to a USBDevice the user picked. opts.onAuthorize fires when the
   * device has to ask its owner; opts.onTransport receives something with
   * close(), for cancelling the wait. opts.into re-attaches an existing Device
   * after a cable was unplugged, so its folder handles keep working.
   */
  adb.connect = async function (usb, opts) {
    opts = opts || {};
    const transport = await usbTransport(usb);
    if (opts.onTransport) opts.onTransport(transport);
    const conn = new Connection(transport);
    try {
      await conn.handshake(opts.key || (await loadKey()), opts.onAuthorize);
    } catch (e) {
      await transport.close();
      throw e instanceof AdbError ? e : new AdbError('The device did not finish connecting. Unlock it, allow USB debugging when it asks, and try again.', 'handshake');
    }
    conn.start();
    const dev = opts.into || new Device();
    dev.attach(conn, usb);
    const model = /ro\.product\.model=([^;]*)/.exec(conn.banner);
    if (!opts.into) {
      dev.model = (model && model[1]) || usb.productName || 'Android device';
      dev.serial = usb.serialNumber || '';
    }
    return dev;
  };
  adb.openRetroArch = openRetroArch;

  // For the tests.
  adb._ = { packHeader, unpackHeader, checksum, signToken, publicKeyBlob, generateKey, quote, readSetting, isStorageRoot,
    usbTransport, Connection, Device, Sync, dirHandle, KEY_STORE, TMP_FILE };
})();
