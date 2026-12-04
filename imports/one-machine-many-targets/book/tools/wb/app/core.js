// core.js: what every view shares. Small DOM helpers, the viewer's own storage, an event bus, the project's files
// with the viewer's edits on top, the page's module world, highlighting, toasts, menus, and the lab API that
// playgrounds and the agent use.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const fmtN = (n) => (n === null || n === undefined || Number.isNaN(n) ? '–' : Number.isInteger(n) || Math.abs(n) >= 1e4 ? Math.round(n).toLocaleString('en-GB') : Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2));
const hex = (v, w = 2) => '$' + (v >>> 0).toString(16).toUpperCase().padStart(w, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- the viewer's own storage (may be absent)
const store = {
  get(k, d) { try { const v = localStorage.getItem('omt-wb:' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('omt-wb:' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem('omt-wb:' + k); } catch (e) { /* no storage */ } },
};

// ---------------------------------------------------------------- events
const bus = {
  map: new Map(),
  on(ev, fn) { if (!this.map.has(ev)) this.map.set(ev, new Set()); this.map.get(ev).add(fn); return () => this.map.get(ev).delete(fn); },
  emit(ev, ...a) { for (const fn of this.map.get(ev) || []) { try { fn(...a); } catch (e) { console.error(e); } } },
};

// ---------------------------------------------------------------- toasts
function toast(text, bad = false) {
  const t = el(`<div class="toast${bad ? ' bad' : ''}"></div>`);
  t.textContent = text;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), bad ? 5200 : 2600);
}

// ---------------------------------------------------------------- menus: one open at a time, closed by a click elsewhere
let openMenu = null;
function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
function showMenu(anchor, html, { right = false, cls = '' } = {}) {
  closeMenu();
  const m = el(`<div class="menu floating ${cls}${right ? ' right' : ''}" role="menu">${html}</div>`);
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
  let x = right ? r.right - w : r.left, y = r.bottom + 6;
  x = Math.max(6, Math.min(x, innerWidth - w - 6));
  if (y + h > innerHeight - 6) y = Math.max(6, r.top - h - 6);
  Object.assign(m.style, { position: 'fixed', left: x + 'px', top: y + 'px' });
  openMenu = m;
  return m;
}
document.addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.contains(e.target) && !e.target.closest('[data-menu]')) closeMenu(); }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

// ---------------------------------------------------------------- the project's files, and the viewer's edits on top
const files = {
  base: {}, edits: {}, // edits: path -> text, or null for a file the viewer deleted
  init(base) { this.base = base; this.edits = store.get('edits', {}) || {}; },
  has(p) { return p in this.edits ? this.edits[p] !== null : p in this.base; },
  read(p) { if (p in this.edits) return this.edits[p]; return p in this.base ? this.base[p] : null; },
  list(prefix = '') { const s = new Set([...Object.keys(this.base), ...Object.keys(this.edits)]); return [...s].filter((p) => p.startsWith(prefix) && this.has(p)).sort(); },
  edited(p) { return p in this.edits && this.edits[p] !== (p in this.base ? this.base[p] : undefined); },
  isNew(p) { return !(p in this.base) && this.has(p); },
  write(p, text) {
    if (typeof text !== 'string') throw new Error('files.write takes text');
    if (this.base[p] === text) delete this.edits[p]; else this.edits[p] = text;
    this.save(); bus.emit('files', p);
  },
  edit(p, oldText, newText) {
    const t = this.read(p);
    if (t === null) throw new Error(`no file ${p}`);
    const n = t.split(oldText).length - 1;
    if (n !== 1) throw new Error(n === 0 ? `the text is not in ${p}` : `the text occurs ${n} times in ${p}; give more of it`);
    this.write(p, t.replace(oldText, () => newText));
  },
  remove(p) { if (p in this.base) this.edits[p] = null; else delete this.edits[p]; this.save(); bus.emit('files', p); },
  revert(p) { delete this.edits[p]; this.save(); bus.emit('files', p); },
  save() { if (!store.set('edits', this.edits)) toast('The edits are too large to keep in this browser; they last until the page closes.', true); },
  snapshot() { return JSON.parse(JSON.stringify(this.edits)); },
  restore(s) { this.edits = JSON.parse(JSON.stringify(s)); this.save(); bus.emit('files', null); },
  grep(pattern, prefix = '') {
    const re = pattern instanceof RegExp ? pattern : new RegExp(String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const out = [];
    for (const p of this.list(prefix)) this.read(p).split('\n').forEach((line, i) => { if (re.test(line)) out.push({ path: p, line: i + 1, text: line.trim().slice(0, 200) }); });
    return out;
  },
};

// the page's world: library modules as the files stand; a new one after the library changes
const BOOK = { aliases: {} };
function newWorld(con) {
  return makeWorld({ read: (p) => files.read(p), list: (pre) => files.list(pre), write: (p, t) => files.write(p, t), aliases: BOOK.aliases, console: con || console });
}
let world = null;
const lib = (p) => { if (!world) world = newWorld(); return world.require(p); };
bus.on('files', (p) => { if (!p || /\.(js|json)$/.test(p)) { world = null; bus.emit('world'); } });

// ---------------------------------------------------------------- highlighting: JavaScript, C, assembly, Markdown
const KW = new Set('const let var function return if else for while do switch case break continue new class extends of in typeof instanceof try catch finally throw async await yield import export default this null undefined true false static void delete'.split(' '));
const CKW = new Set('uint8_t uint16_t uint32_t int32_t int64_t uint64_t int char void static inline const return if else for while switch case break struct typedef unsigned enum extern sizeof'.split(' '));
const ASMKW = /^(ld|ldh|add|adc|sub|sbc|and|or|xor|cp|inc|dec|jp|jr|call|ret|reti|rst|push|pop|halt|stop|di|ei|nop|daa|cpl|scf|ccf|rla|rra|rlca|rrca|rl|rr|rlc|rrc|sla|sra|srl|swap|bit|res|set|db|dw|ds|org|equ|bank)$/i;
function highlight(text, kind) {
  const out = [];
  const tokRe = kind === 'asm' ? /(;.*$)|("(?:[^"\\]|\\.)*")|('.')|(\$[0-9a-fA-F]+|%[01]+|0x[0-9a-fA-F]+|\b\d+\b)|([A-Za-z_.][\w.]*:?)|(\S)/g
    : kind === 'md' ? /(^#{1,4} .*$)|(`[^`]*`)|(\*\*[^*]+\*\*)|(\[[^\]]*\]\([^)]*\))|(\S+)/g
      : /(\/\/.*$|\/\*.*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b0x[0-9a-fA-F]+u?\b|\b\d+(?:\.\d+)?u?\b)|([A-Za-z_$][\w$]*)|(=>|[{}()[\];,.])/g;
  for (const line of text.split('\n')) {
    let html = '', last = 0, m;
    tokRe.lastIndex = 0;
    while ((m = tokRe.exec(line))) {
      html += esc(line.slice(last, m.index)); last = tokRe.lastIndex;
      const t = esc(m[0]);
      if (kind === 'asm') html += m[1] ? `<span class="tk-c">${t}</span>` : m[2] || m[3] ? `<span class="tk-s">${t}</span>` : m[4] ? `<span class="tk-n">${t}</span>` : m[5] ? (m[5].endsWith(':') ? `<span class="tk-b">${t}</span>` : ASMKW.test(m[5]) ? `<span class="tk-k">${t}</span>` : t) : t;
      else if (kind === 'md') html += m[1] ? `<span class="tk-b">${t}</span>` : m[2] ? `<span class="tk-s">${t}</span>` : m[3] ? `<span class="tk-k">${t}</span>` : m[4] ? `<span class="tk-c">${t}</span>` : t;
      else html += m[1] ? `<span class="tk-c">${t}</span>` : m[2] ? `<span class="tk-s">${t}</span>` : m[3] ? `<span class="tk-n">${t}</span>` : m[4] ? ((kind === 'c' ? CKW : KW).has(m[4]) ? `<span class="tk-k">${t}</span>` : t) : m[5] ? (m[5] === '=>' ? `<span class="tk-e">${t}</span>` : `<span class="tk-p">${t}</span>`) : t;
      if (m[0] === '') tokRe.lastIndex++;
    }
    out.push(html + esc(line.slice(last)));
  }
  return out;
}
const kindOf = (p) => (/\.asm$/.test(p) ? 'asm' : /\.md$/.test(p) ? 'md' : /\.(c|h)$/.test(p) ? 'c' : /\.(js|mjs|json)$/.test(p) ? 'js' : 'text');

// ---------------------------------------------------------------- a value as YAML, for results
function yaml(v, ind = '', depth = 0) {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'function') return `function ${v.name || ''}`.trim();
  if (typeof v === 'string') return /[\n:#'"{}[\],&*!|>%@`]|^\s|\s$|^$/.test(v) ? (v.includes('\n') ? '|\n' + v.split('\n').map((l) => ind + '  ' + l).join('\n') : JSON.stringify(v)) : v;
  if (typeof v !== 'object') return String(v);
  if (depth > 5) return '…';
  if (ArrayBuffer.isView(v)) v = Array.from(v.length > 64 ? v.slice(0, 64) : v);
  if (v instanceof Map) v = Object.fromEntries(v);
  if (v instanceof Set) v = [...v];
  if (v instanceof Error) return `error: ${v.message}`;
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    if (v.every((x) => x === null || typeof x !== 'object') && v.length <= 40) return `[${v.map((x) => (typeof x === 'string' ? JSON.stringify(x) : String(x))).join(', ')}]`;
    return '\n' + v.slice(0, 200).map((x) => `${ind}- ${yaml(x, ind + '  ', depth + 1).replace(/^\n\s*/, '')}`).join('\n') + (v.length > 200 ? `\n${ind}# … ${v.length - 200} more` : '');
  }
  const ks = Object.keys(v);
  if (!ks.length) return '{}';
  return '\n' + ks.map((k) => `${ind}${k}: ${yaml(v[k], ind + '  ', depth + 1)}`).join('\n');
}
const yamlText = (v) => yaml(v).replace(/^\n/, '');

// ---------------------------------------------------------------- data the views load lazily
const DATA = {
  book: null, images: null, wasm: null, lines: null,
  async json(name) { const r = await fetch(name); if (!r.ok) throw new Error(`${name}: ${r.status}`); return r.json(); },
  async getImages() { if (!this.images) this.images = await this.json('images.json'); return this.images; },
  // the compiler's line tables for the RV32 images (tools/wb/images.js), for the C source view
  async getLines() { if (!this.lines) this.lines = await this.json('lines.json'); return this.lines; },
  async getWasm() { if (!this.wasm) { const r = await fetch('rv32.wasm'); this.wasm = await r.arrayBuffer(); } return this.wasm; },
};
const b64bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const unsparse = ([n, ...runs]) => { const u8 = new Uint8Array(n); for (const [o, s] of runs) u8.set(b64bytes(s), o); return u8; };

// ---------------------------------------------------------------- the lab API: what playgrounds and the agent can reach
// Views add their parts (lab.gb, lab.rv32, ...) as they start. Every function is documented in LAB_DOC.
const lab = {
  files: {
    list: (prefix = '') => files.list(prefix),
    read: (p) => { const t = files.read(p); if (t === null) throw new Error(`no file ${p}`); return t; },
    write: (p, text) => files.write(p, text),
    edit: (p, oldText, newText) => files.edit(p, oldText, newText),
    grep: (pattern, prefix) => files.grep(pattern, prefix),
    revert: (p) => files.revert(p),
    edited: () => Object.keys(files.edits),
  },
  require: (p) => lib(p),
  reload: () => { world = null; bus.emit('world'); return 'a fresh world: the next require loads the files as they are now'; },
  open: (view, arg) => bus.emit('open', view, arg),
  toast: (t) => toast(String(t)),
};
const LAB_DOC = [];
