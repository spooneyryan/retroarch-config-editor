/* RetroArch config parser.
 *
 * Handles every "key = value" format RetroArch writes: retroarch.cfg, overrides,
 * core options (.opt), remaps (.rmp), shader presets (.slangp/.glslp/.cgp),
 * autoconfig profiles, overlays and cheats.
 *
 * The parser is lossless: every line keeps its original text, and only lines
 * that are actually edited get rewritten. Comments, blank lines, #include /
 * #reference directives, indentation and line endings all survive a round trip.
 */
(function () {
  'use strict';
  const RA = (globalThis.RA = globalThis.RA || {});

  let seq = 1;
  const ENTRY_RE = /^(\s*)([^\s=#"][^\s=]*)\s*=\s*(.*)$/;
  const DIRECTIVE_RE = /^#(include|reference)\s+(?:"([^"]*)"|(\S+))/;

  // Line types: 'e' entry, 'c' comment, 'b' blank, 'd' directive, 'x' unparseable.
  function parseLine(raw) {
    const t = raw.trim();
    if (t === '') return { id: seq++, t: 'b', raw };
    if (t[0] === '#') {
      const d = DIRECTIVE_RE.exec(t);
      if (d) return { id: seq++, t: 'd', raw, directive: d[1], path: d[2] !== undefined ? d[2] : d[3] };
      return { id: seq++, t: 'c', raw };
    }
    const m = ENTRY_RE.exec(raw);
    if (!m) return { id: seq++, t: 'x', raw };
    const rest = m[3];
    let value, trailer;
    if (rest[0] === '"') {
      // Quoted: everything up to the next quote. RetroArch has no escape syntax.
      const end = rest.indexOf('"', 1);
      if (end === -1) { value = rest.slice(1); trailer = ''; }
      else { value = rest.slice(1, end); trailer = rest.slice(end + 1); }
    } else {
      // Unquoted: RetroArch takes the first whitespace-delimited token.
      const u = /^(\S*)(.*)$/.exec(rest);
      value = u[1]; trailer = u[2];
    }
    return { id: seq++, t: 'e', raw, indent: m[1], key: m[2], value, trailer };
  }

  function parse(text) {
    text = text == null ? '' : String(text);
    let bom = false;
    if (text.charCodeAt(0) === 0xfeff) { bom = true; text = text.slice(1); }
    const crlf = (text.match(/\r\n/g) || []).length;
    const lf = (text.match(/\n/g) || []).length - crlf;
    const eol = crlf > lf ? '\r\n' : '\n';
    const parts = text.split(/\r\n|\n|\r/);
    let finalNewline = false;
    if (parts.length && parts[parts.length - 1] === '') {
      parts.pop();
      finalNewline = text.length > 0;
    }
    return { bom, eol, finalNewline, lines: parts.map(parseLine) };
  }

  function serialize(doc) {
    if (!doc.lines.length) return doc.bom ? '\ufeff' : '';
    let out = doc.lines.map((l) => l.raw).join(doc.eol);
    if (doc.finalNewline) out += doc.eol;
    return (doc.bom ? '\ufeff' : '') + out;
  }

  function clone(doc) {
    return {
      bom: doc.bom, eol: doc.eol, finalNewline: doc.finalNewline,
      lines: doc.lines.map((l) => Object.assign({}, l, { id: seq++ })),
    };
  }

  // Values cannot contain double quotes or line breaks in RetroArch's format.
  function sanitizeValue(v) {
    return String(v == null ? '' : v).replace(/["\r\n]/g, '');
  }
  function sanitizeKey(k) {
    return String(k == null ? '' : k).trim().replace(/[\s="#]/g, '');
  }

  function formatEntry(line) {
    const trailer = line.trailer && line.trailer.trim() !== '' ? line.trailer : '';
    return (line.indent || '') + line.key + ' = "' + line.value + '"' + trailer;
  }

  function makeEntry(key, value) {
    const line = { id: seq++, t: 'e', indent: '', key: sanitizeKey(key), value: sanitizeValue(value), trailer: '' };
    line.raw = formatEntry(line);
    return line;
  }

  const entries = (doc) => doc.lines.filter((l) => l.t === 'e');
  const find = (doc, key) => doc.lines.filter((l) => l.t === 'e' && l.key === key);
  const has = (doc, key) => doc.lines.some((l) => l.t === 'e' && l.key === key);

  function get(doc, key) {
    for (const l of doc.lines) if (l.t === 'e' && l.key === key) return l.value;
    return undefined;
  }

  function setLineValue(line, value) {
    value = sanitizeValue(value);
    if (line.value === value) return false;
    line.value = value;
    line.raw = formatEntry(line);
    return true;
  }

  function setLineKey(line, key) {
    key = sanitizeKey(key);
    if (!key || line.key === key) return false;
    line.key = key;
    line.raw = formatEntry(line);
    return true;
  }

  // Appends after the last non-blank line, so trailing blank lines stay trailing.
  function add(doc, key, value) {
    const line = makeEntry(key, value);
    if (!line.key) return null;
    let at = doc.lines.length;
    while (at > 0 && doc.lines[at - 1].t === 'b') at--;
    doc.lines.splice(at, 0, line);
    doc.finalNewline = true;
    return line;
  }

  // Sets every occurrence of key, or appends it when missing. Returns true if anything changed.
  function set(doc, key, value) {
    const found = find(doc, key);
    if (!found.length) return !!add(doc, key, value);
    let changed = false;
    for (const l of found) if (setLineValue(l, value)) changed = true;
    return changed;
  }

  function remove(doc, key) {
    const before = doc.lines.length;
    doc.lines = doc.lines.filter((l) => !(l.t === 'e' && l.key === key));
    return before - doc.lines.length;
  }

  function removeWhere(doc, pred) {
    const before = doc.lines.length;
    doc.lines = doc.lines.filter((l) => !(l.t === 'e' && pred(l)));
    return before - doc.lines.length;
  }

  function removeLine(doc, line) {
    const i = doc.lines.indexOf(line);
    if (i === -1) return false;
    doc.lines.splice(i, 1);
    return true;
  }

  function rename(doc, from, to) {
    to = sanitizeKey(to);
    if (!to || from === to || has(doc, to)) return 0;
    let n = 0;
    for (const l of find(doc, from)) if (setLineKey(l, to)) n++;
    return n;
  }

  // key -> array of values (duplicates keep file order)
  function toMap(doc) {
    const map = new Map();
    for (const l of doc.lines) {
      if (l.t !== 'e') continue;
      const arr = map.get(l.key);
      if (arr) arr.push(l.value); else map.set(l.key, [l.value]);
    }
    return map;
  }

  function duplicates(doc) {
    const seen = new Set(), dup = new Set();
    for (const l of doc.lines) {
      if (l.t !== 'e') continue;
      if (seen.has(l.key)) dup.add(l.key); else seen.add(l.key);
    }
    return dup;
  }

  /* ---- whole-file tidy operations ---- */

  function normalize(doc) {
    let n = 0;
    for (const l of doc.lines) {
      if (l.t !== 'e') continue;
      const raw = l.key + ' = "' + l.value + '"';
      if (l.raw !== raw) { l.indent = ''; l.trailer = ''; l.raw = raw; n++; }
    }
    return n;
  }

  function dedupe(doc, keep) {
    const order = keep === 'first' ? doc.lines : doc.lines.slice().reverse();
    const seen = new Set(), drop = new Set();
    for (const l of order) {
      if (l.t !== 'e') continue;
      if (seen.has(l.key)) drop.add(l); else seen.add(l.key);
    }
    if (drop.size) doc.lines = doc.lines.filter((l) => !drop.has(l));
    return drop.size;
  }

  function stripComments(doc) {
    const before = doc.lines.length;
    doc.lines = doc.lines.filter((l) => l.t === 'e' || l.t === 'd');
    return before - doc.lines.length;
  }

  // Directives and comments float to the top in their original order; entries sort by key.
  function sortEntries(doc) {
    const head = doc.lines.filter((l) => l.t !== 'e' && l.t !== 'b');
    const body = doc.lines.filter((l) => l.t === 'e');
    const sorted = body.slice().sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const next = head.concat(sorted);
    const changed = next.length !== doc.lines.length || next.some((l, i) => l !== doc.lines[i]);
    doc.lines = next;
    return changed;
  }

  RA.cfg = {
    parse, serialize, clone, entries, find, has, get, set, add, remove, removeWhere, removeLine,
    rename, setLineValue, setLineKey, toMap, duplicates, normalize, dedupe, stripComments,
    sortEntries, sanitizeValue, sanitizeKey, formatEntry,
  };

  /* ---- line diff (used by the Changes view) ---- */

  // Returns [{op: ' ' | '+' | '-', text, a, b}] where a/b are 1-based line numbers.
  function diffLines(aText, bText) {
    const a = aText === '' ? [] : aText.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
    const b = bText === '' ? [] : bText.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length, endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    const out = [];
    for (let i = 0; i < start; i++) out.push({ op: ' ', text: a[i], a: i + 1, b: i + 1 });

    const n = endA - start, m = endB - start;
    if (n * m > 4e6) {
      // Too large for the LCS table: report the middle as a plain replace.
      for (let i = 0; i < n; i++) out.push({ op: '-', text: a[start + i], a: start + i + 1 });
      for (let j = 0; j < m; j++) out.push({ op: '+', text: b[start + j], b: start + j + 1 });
    } else if (n || m) {
      const w = m + 1;
      const t = new Uint32Array((n + 1) * w);
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          t[i * w + j] = a[start + i] === b[start + j]
            ? t[(i + 1) * w + j + 1] + 1
            : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
        }
      }
      let i = 0, j = 0;
      while (i < n && j < m) {
        if (a[start + i] === b[start + j]) {
          out.push({ op: ' ', text: a[start + i], a: start + i + 1, b: start + j + 1 }); i++; j++;
        } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) {
          out.push({ op: '-', text: a[start + i], a: start + i + 1 }); i++;
        } else {
          out.push({ op: '+', text: b[start + j], b: start + j + 1 }); j++;
        }
      }
      for (; i < n; i++) out.push({ op: '-', text: a[start + i], a: start + i + 1 });
      for (; j < m; j++) out.push({ op: '+', text: b[start + j], b: start + j + 1 });
    }
    for (let k = 0; endA + k < a.length; k++) {
      out.push({ op: ' ', text: a[endA + k], a: endA + k + 1, b: endB + k + 1 });
    }
    return out;
  }

  RA.diff = { lines: diffLines };
})();
