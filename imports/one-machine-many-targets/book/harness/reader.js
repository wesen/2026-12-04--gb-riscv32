{
  // reader.js: the pilot's reader. Contents on the left, one chapter in the reading column, and a bench card that
  // opens under the paragraph whose "lab:sketch" link was clicked. Sketches and the book's library are CommonJS
  // sources, loaded by the small require below. Routing uses plain #names only.
  const book = JSON.parse(document.getElementById('book').textContent);
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ---------------------------------------------------------------- modules
  const cache = new Map();
  const dirname = (p) => p.slice(0, p.lastIndexOf('/'));
  const normal = (p) => { const out = []; for (const s of p.split('/')) { if (s === '..') out.pop(); else if (s !== '.' && s !== '') out.push(s); } return out.join('/'); };
  function load(id, src) {
    if (cache.has(id)) return cache.get(id).exports;
    const module = { exports: {} };
    cache.set(id, module);
    const req = (spec) => {
      const target = book.aliases[spec] || (spec.startsWith('.') ? normal(dirname(id) + '/' + spec) : spec);
      if (!(target in book.modules)) throw new Error(`cannot require ${spec} from ${id}`);
      return load(target, book.modules[target]);
    };
    new Function('exports', 'require', 'module', src)(module.exports, req, module);
    return module.exports;
  }
  const sketch = (id) => { const src = book.sketches[id]; if (!src) throw new Error(`no sketch ${id}`); cache.delete('sketch:' + id); return load('sketch:' + id, src); };

  // ---------------------------------------------------------------- contents and routing
  const nav = $('#nav'), main = $('#main');
  const label = (c) => (c.n === 'P' ? 'Preface' : c.n === 'A' ? 'Appendix A' : `Chapter ${c.n}`);
  nav.innerHTML = '<div class="part">Contents</div>' + book.chapters.map((c) =>
    `<a href="#c${c.n}" data-ch="${c.n}"><span class="n">${c.n === 'P' ? 'P' : c.n}</span><span>${esc(c.title)}</span></a>` +
    c.toc.map((t) => `<a class="sec" href="#c${c.n}-${t.id}" data-ch="${c.n}"><span class="n"></span><span>${esc(t.text.replace(/[`*$]/g, ''))}</span></a>`).join('')).join('');
  nav.insertAdjacentHTML('beforeend', '<div class="part">Source</div><a href="#code" data-ch="code"><span class="n">{ }</span><span>The compiler\'s code</span></a>');
  // on narrow screens Kiln hides the rail and shows .hb-mobnav: a select over the same entries
  const mob = document.createElement('div'); mob.className = 'hb-mobnav';
  mob.innerHTML = `<label class="note-sm" for="mobnav">Contents</label><select id="mobnav" class="field">${book.chapters.map((c) =>
    `<option value="c${c.n}">${esc(c.title.startsWith(label(c)) ? c.title : `${label(c)}: ${c.title}`)}</option>` + c.toc.map((t) => `<option value="c${c.n}-${t.id}">\u2003${esc(t.text.replace(/[`*$]/g, ''))}</option>`).join('')).join('')}<option value="code">The compiler's code</option></select>`;
  main.before(mob);
  $('#mobnav').addEventListener('change', (e) => { location.hash = e.target.value; });
  let current = null;
  function show(n, anchor) {
    const i = book.chapters.findIndex((c) => c.n === n);
    if (i < 0) return show(book.chapters[0].n);
    const c = book.chapters[i];
    if (current !== n) {
      current = n;
      const prev = book.chapters[i - 1], next = book.chapters[i + 1];
      main.innerHTML = `<div class="doc hb-prose" id="doc">${c.html}</div>
        <div class="doc hb-prose pagerwrap"><div class="pager">${prev ? `<button data-go="${prev.n}"><small>Previous</small>${esc(prev.title)}</button>` : ''}${next ? `<button class="next" data-go="${next.n}"><small>Next</small>${esc(next.title)}</button>` : ''}</div>
        <p class="note-sm">Built ${book.built}. Figures are generated from the specification; numbers come from the checks in the book's repository.</p></div>`;
      linkCode($('#doc'), n);
      $('#where').innerHTML = `<b>${label(c)}</b> · ${esc(c.title)}`;
      const sel = $('#mobnav'); if (sel) sel.value = `c${n}`;
      for (const a of nav.querySelectorAll('a')) a.classList.toggle('on', a.dataset.ch === n && !a.classList.contains('sec'));
    }
    const el = anchor && document.getElementById(anchor);
    if (el) el.scrollIntoView({ block: 'start', behavior: 'instant' }); else window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h === 'code' || h.startsWith('code/')) return showCode(h.slice(5));
    const m = h.match(/^c(P|A|\d+)(?:-(.*))?$/);
    if (m) show(m[1], m[2] ? `c${m[1]}-${m[2]}` : null); else show(book.chapters[0].n);
  }
  window.addEventListener('hashchange', route);
  main.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { location.hash = `c${go.dataset.go}`; return; }
    const a = e.target.closest('a.lablink');
    if (!a) return;
    e.preventDefault();
    const href = a.dataset.lab, q = new URLSearchParams(href.split('?')[1] || '');
    if (href.startsWith('lab:book')) { location.hash = `c${q.get('ch')}`; return; }
    if (href.startsWith('lab:sketch')) openBench(a, q);
  });

  // ---------------------------------------------------------------- the code view
  // Every file of the compiler (book.code) and of the library the sketches run (book.modules), with line numbers,
  // light highlighting, and links: from a function's use to its definition, from a require to its file, and from
  // the chapters' mentions of a file or a function to the code. Routes: #code, #code/DIR/, #code/FILE,
  // #code/FILE:LINE, #code/FILE@NAME.
  const CODE = Object.assign({}, book.modules, book.code || {});
  const COMPILER = Object.keys(book.code || {});
  const GROUPS = [
    ['lib/hir/', 'Host IR, its passes, its evaluator, and the whole machine in it (Chapters 9, 10 and 13)'],
    ['lib/hir/rv32/', 'The RV32 backend (Chapter 11)'],
    ['tools/hir/', 'The tools that measure the compiler (Chapters 9 to 11 and 13)'],
    ['lib/ppu/', 'The renderers of the picture, in C (Chapter 12)'],
    ['tools/ppu/', 'The tools that check and measure them (Chapter 12)'],
    ['tools/ppu/shim/', 'The C headers the other emulators include (§12.5)'],
    ['lib/apu/', 'The sound unit in C (Chapter 14)'],
    ['tools/apu/', 'The tools that check and measure it (Chapter 14)'],
    ['tools/host/', 'The RV32 interpreter that counts every run (§P.5)'],
    ['lib/gb/', 'The DMG, its programs, and the full machine with its sound unit (Chapters 2, 3, 11 and 14)'],
    ['lib/', 'The library the sketches run (Chapters 1 to 8)'],
  ];
  const groupOf = (f) => GROUPS.find(([d]) => f.startsWith(d) && (d === 'lib/' || !f.slice(d.length).includes('/')))[0];
  const KW = new Set('const let var function return if else for while do switch case default break continue new typeof instanceof in of class extends throw try catch finally this null undefined true false async await yield delete void'.split(' '));
  const symCache = new Map();
  // the functions, classes and top-level constants a file declares, with the lines they span
  function symbolsOf(f) {
    if (symCache.has(f)) return symCache.get(f);
    const lines = CODE[f].split('\n'), out = [];
    if (/\.[ch]$/.test(f)) { symCache.set(f, symbolsOfC(lines)); return symCache.get(f); }
    lines.forEach((l, i) => {
      const m = l.match(/^(\s*)(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/) || l.match(/^()(?:const|let|class)\s+([A-Za-z_$][\w$]*)\b/);
      if (!m || out.some((x) => x.name === m[2])) return;
      const ind = m[1].length, close = new RegExp(`^\\s{${ind}}[}\\]]`);
      let end = i;
      if (/[{[(]\s*$/.test(l) || /=>\s*\{\s*$/.test(l)) { for (let j = i + 1; j < lines.length; j++) if (close.test(lines[j])) { end = j; break; } }
      out.push({ name: m[2], line: i + 1, end: end + 1, top: ind === 0 });
    });
    symCache.set(f, out);
    return out;
  }
  // the same for C, at the left margin: functions and their declarations, structs, tables and macros
  function symbolsOfC(lines) {
    const out = [];
    lines.forEach((l, i) => {
      const m = l.match(/^#define\s+([A-Za-z_]\w*)/) || l.match(/^(?:typedef\s+)?struct\s+([A-Za-z_]\w*)\s*\{/) ||
        l.match(/^(?!typedef\b|return\b)[A-Za-z_][\w\s]*?[\s*]([A-Za-z_]\w*)\s*(?:\(|\[[^\]]*\](?:\[[^\]]*\])*\s*(?:__attribute__\S*\s*)?=)/);
      if (!m || out.some((x) => x.name === m[1])) return;
      let end = i;
      const upTo = (re) => { for (let j = i; j < lines.length; j++) if (re.test(lines[j])) return j; return i; };
      // a macro runs to its last continued line, a table or a declaration to its semicolon, a body to its brace
      const opens = (l.match(/\{/g) || []).length;
      if (opens && opens === (l.match(/\}/g) || []).length) end = i;
      else if (/^#define/.test(l)) { while (/\\\s*$/.test(lines[end]) && end + 1 < lines.length) end++; }
      else if (/^struct/.test(m[0]) || /\{\s*$/.test(l) && !/=\s*\{\s*$/.test(l)) end = /\}\s*$/.test(l) ? i : upTo(/^\}/);
      else if (/=/.test(m[0]) || /;\s*$/.test(l)) end = upTo(/;\s*$/);
      else { const j = upTo(/[;{]\s*$/); end = /\{\s*$/.test(lines[j]) ? upTo(/^\}/) : j; }
      out.push({ name: m[1], line: i + 1, end: end + 1, top: true });
    });
    return out;
  }
  // where each name is defined in the compiler's files: name -> [{ file, line }]
  // (top-level names only: a function nested in another is reached from its file, not from the chapters)
  const DEFS = new Map();
  // (names of three characters or more, or constants in capitals; not the interpreter's, whose `run` is not the
  // chapters' `run`)
  for (const f of COMPILER) if (/^(lib|tools)\/hir\//.test(f)) for (const x of symbolsOf(f)) if (x.top && (x.name.length > 2 || /^[A-Z][A-Z0-9]$/.test(x.name))) { if (!DEFS.has(x.name)) DEFS.set(x.name, []); DEFS.get(x.name).push({ file: f, line: x.line }); }
  // a file's first sentence: its opening comment, joined, up to the first full stop
  const about = (f) => {
    const out = [];
    let block = false;
    for (const l of CODE[f].split('\n')) {
      if (/^'use strict'/.test(l) && !out.length) continue;
      // a C file's opening comment, /* ... */, line by line
      if (!out.length && !block && /^\/\*/.test(l)) block = true;
      const m = block ? l.match(/^\s*(?:\/\*|\*(?!\/))?\s?(.*?)\s*(\*\/)?$/) : l.match(/^\/\/ ?(.*)$/);
      if (!m || (!m[1].trim() && out.length)) break;
      out.push(m[1].trim());
      if (block && m[2]) break;
    }
    const text = out.join(' ').replace(/^[\w./-]+\.(js|c|h):\s*/, '');
    const end = text.search(/\.(\s|$)/);
    return end < 0 ? text : text.slice(0, end + 1);
  };
  // a JavaScript tokenizer good enough to color: comments, strings, regular expressions, numbers, names
  function tokens(src) {
    const out = [], re = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|(`(?:\\[\s\S]|[^\\`])*`|'(?:\\.|[^\\'\n])*'|"(?:\\.|[^\\"\n])*")|(0x[0-9a-fA-F_]+n?|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?n?)|([A-Za-z_$][\w$]*)|(\s+)|([\s\S])/g;
    let m, prev = '';
    while ((m = re.exec(src))) {
      if (m[6] === '/' && /^$|[(,=:[!&|?{};+\-*%<>~^]$|^(return|typeof|case)$/.test(prev)) {
        const rx = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^\\/\n[])+\/[a-z]*/y; rx.lastIndex = m.index;
        const r = rx.exec(src);
        if (r) { out.push(['s', r[0]]); re.lastIndex = rx.lastIndex; prev = 'x'; continue; }
      }
      const kind = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'n' : m[4] ? (KW.has(m[4]) ? 'k' : 'i') : m[5] ? '' : 'p';
      out.push([kind, m[0]]);
      if (!m[5] && !m[1]) prev = m[4] || m[0];
    }
    return out;
  }
  function render(f) {
    const syms = new Map(symbolsOf(f).map((x) => [x.name, x])), toks = tokens(CODE[f]);
    const lines = [''];
    let before = '';
    for (const [k, t] of toks) {
      let html;
      if (k === 'i') {
        const own = syms.get(t), defs = DEFS.get(t);
        const isDef = /\b(function|const|let|class)\s*$/.test(before);
        if (isDef && own) html = `<b class="d">${esc(t)}</b>`;
        else if (own) html = `<a class="sym" href="#code/${f}@${t}">${esc(t)}</a>`;
        else if (defs && defs.length === 1 && !/\.\s*$/.test(before)) html = `<a class="sym" href="#code/${defs[0].file}@${t}">${esc(t)}</a>`;
        else html = esc(t);
      } else if (k === 's' && /require\(\s*$/.test(before)) {
        const target = resolveRequire(f, t.slice(1, -1));
        html = target ? `<a class="sym" href="#code/${target}">${esc(t)}</a>` : `<span class="s">${esc(t)}</span>`;
      } else html = k && k !== 'p' && k !== 'i' ? null : esc(t);
      if (k !== '' ) before = (before + t).slice(-40); else before += ' ';
      // a token may span lines (comments, template strings): its class is opened again on each line
      const parts = t.split('\n');
      parts.forEach((part, j) => {
        if (j) lines.push('');
        if (!part) return;
        lines[lines.length - 1] += html !== null && parts.length === 1 ? html : `<span class="${k}">${esc(part)}</span>`;
      });
    }
    return lines;
  }
  function resolveRequire(from, spec) {
    if (book.aliases[spec]) return book.aliases[spec];
    if (!spec.startsWith('.')) return null;
    const p = normal(dirname(from) + '/' + spec);
    return CODE[p] !== undefined ? p : CODE[p + '.js'] !== undefined ? p + '.js' : null;
  }
  function codeIndex(dir) {
    const files = Object.keys(CODE).sort();
    let html = `<h1>The compiler's code</h1><p>Every file of the book's compiler, Host IR and its passes (Chapters 9 and 10), the RV32 backend (Chapter 11), the renderers of Chapter 12, the whole machine of Chapter 13 and the sound unit of Chapter 14, with the tools that measure them, exactly as the checks run them. The library that the earlier chapters' sketches run is here too. A function's name in the code leads to its definition, and a file or function that a chapter names leads here.</p>
      <p><input class="field" id="codefind" placeholder="Find a function, a file or any text" autocomplete="off"></p><div id="codehits"></div>`;
    for (const [d, title] of GROUPS) {
      const fs = files.filter((f) => groupOf(f) === d);
      if (!fs.length) continue;
      html += `<h2 id="code-dir-${d.replace(/\W/g, '-')}">${esc(title)}</h2><table class="codefiles"><tbody>${fs.map((f) =>
        `<tr><td><a href="#code/${f}"><code>${esc(f.slice(d === 'lib/' ? 0 : d.length))}</code></a></td><td class="num">${CODE[f].split('\n').length}</td><td>${esc(about(f))}</td></tr>`).join('')}</tbody></table>`;
    }
    main.innerHTML = `<div class="doc hb-prose codeidx">${html}</div>`;
    $('#where').innerHTML = '<b>Source</b> · the compiler\'s code';
    for (const a of nav.querySelectorAll('a')) a.classList.toggle('on', a.dataset.ch === 'code');
    const find = $('#codefind'), hits = $('#codehits');
    find.addEventListener('input', () => {
      const q = find.value.trim().toLowerCase();
      if (!q) { hits.innerHTML = ''; return; }
      const found = [], lines = [];
      for (const f of files) {
        if (f.toLowerCase().includes(q)) found.push(`<a href="#code/${f}"><code>${esc(f)}</code></a>`);
        for (const x of symbolsOf(f)) if (x.name.toLowerCase().includes(q)) found.push(`<a href="#code/${f}@${x.name}"><code>${esc(x.name)}</code></a> <span class="note-sm">${esc(f)}:${x.line}</span>`);
        if (q.length >= 3) CODE[f].split('\n').forEach((l, i) => { if (lines.length < 80 && l.toLowerCase().includes(q)) lines.push(`<a href="#code/${f}:${i + 1}"><span class="note-sm">${esc(f)}:${i + 1}</span></a> <code>${esc(l.trim().slice(0, 110))}</code>`); });
      }
      hits.innerHTML = (found.length ? `<ul class="codehits">${found.slice(0, 60).map((x) => `<li>${x}</li>`).join('')}</ul>` : '') +
        (lines.length ? `<p class="note-sm">Lines that contain it${lines.length === 80 ? ' (the first 80)' : ''}:</p><ul class="codelinehits">${lines.map((x) => `<li>${x}</li>`).join('')}</ul>` : '') ||
        '<p class="note-sm">Nothing by that name.</p>';
    });
    const el = dir && document.getElementById(`code-dir-${dir.replace(/\W/g, '-')}`);
    if (el) el.scrollIntoView({ block: 'start', behavior: 'instant' }); else window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function showCode(rest) {
    current = null;
    const m = rest.match(/^(.*?)(?::(\d+)(?:-(\d+))?|@([\w$]+))?$/), f = m[1];
    if (!f || f.endsWith('/') || CODE[f] === undefined) return codeIndex(f);
    const syms = symbolsOf(f), sym = m[4] && syms.find((x) => x.name === m[4]);
    const from = sym ? sym.line : m[2] ? +m[2] : 0, to = sym ? sym.end : m[3] ? +m[3] : from;
    const lines = render(f);
    const d = groupOf(f), title = GROUPS.find((g) => g[0] === d)[1];
    main.innerHTML = `<div class="doc hb-prose codeview">
      <p class="crumbs"><a href="#code">The compiler's code</a> › <a href="#code/${d}">${esc(title)}</a></p>
      <h1><code>${esc(f)}</code></h1>
      <p class="note-sm">${lines.length} lines. ${esc(about(f))}</p>
      <div class="codesyms">${syms.filter((x) => x.top || /function/.test(CODE[f].split('\n')[x.line - 1])).map((x) => `<a href="#code/${f}@${x.name}"${sym === x ? ' class="on"' : ''}>${esc(x.name)}</a>`).join('')}</div>
      <div class="codewrap"><table class="codelines"><tbody>${lines.map((l, i) => `<tr id="L${i + 1}"${from && i + 1 === from ? ' class="on"' : from && i + 1 > from && i + 1 <= to ? ' class="in"' : ''}><td class="n"><a href="#code/${f}:${i + 1}">${i + 1}</a></td><td class="c">${l || ' '}</td></tr>`).join('')}</tbody></table></div></div>`;
    $('#where').innerHTML = `<b>Source</b> · ${esc(f)}`;
    for (const a of nav.querySelectorAll('a')) a.classList.toggle('on', a.dataset.ch === 'code');
    const el = from && document.getElementById(`L${Math.max(1, from - 3)}`);
    if (el) el.scrollIntoView({ block: 'start', behavior: 'instant' }); else window.scrollTo({ top: 0, behavior: 'instant' });
  }
  // the chapters' mentions: a file (by its path, or by its name when only one file has it) everywhere; a function
  // or constant of the compiler in Chapters 9 to 11, when only one file defines it or the text says which
  function linkCode(doc, n) {
    const late = /^\d+$/.test(n) && +n >= 9;
    const files = Object.keys(CODE);
    const fileFor = (t) => {
      if (CODE[t] !== undefined) return t;
      if (!/^[\w./-]+\.(js|c|h)$/.test(t)) return null;
      let c = files.filter((f) => f.endsWith('/' + t));
      if (c.length > 1) c = c.filter((f) => COMPILER.includes(f) === late);
      return c.length === 1 ? c[0] : null;
    };
    // how often the chapter names each file: a name two files define, with nothing nearer to choose by, goes to
    // the file the chapter names most
    const mentions = new Map();
    for (const code of doc.querySelectorAll('code')) { const f = fileFor(code.textContent.trim()); if (f) mentions.set(f, (mentions.get(f) || 0) + 1); }
    for (const code of doc.querySelectorAll('code')) {
      if (code.closest('pre, a, h1, h2, h3')) continue;
      const t = code.textContent.trim();
      let href = null;
      const file = fileFor(t);
      if (file) href = `#code/${file}`;
      else if (/^(lib|tools)\/[\w/]+\/$/.test(t) && files.some((f) => f.startsWith(t))) href = `#code/${t}`;
      else if (late) {
        const m = t.match(/^([A-Za-z_$][\w$]*)(\(.*\))?$/);
        const defs = m && m[1].length > 1 && DEFS.get(m[1]);
        if (defs) {
          let pick = defs.length === 1 ? defs[0] : null;
          if (!pick) {
            // "X in `file`" right after it, else the one file of its paragraph that defines it
            const nx = code.nextSibling, nn = nx && nx.nextSibling;
            const after = nx && nx.nodeType === 3 && /^\s+in\s+$/.test(nx.textContent) && nn && nn.nodeName === 'CODE' ? fileFor(nn.textContent.trim()) : null;
            if (after) pick = defs.find((x) => x.file === after) || null;
            // a call names the one file of its paragraph that defines it
            if (!pick && m[2]) {
              const block = code.closest('p, li, td');
              const named = block ? [...block.querySelectorAll('code')].map((c) => fileFor(c.textContent.trim())).filter(Boolean) : [];
              const c = defs.filter((x) => named.includes(x.file));
              if (c.length === 1) pick = c[0];
            }
            if (!pick) {
              const ranked = defs.map((x) => [x, mentions.get(x.file) || 0]).sort((p, q) => q[1] - p[1]);
              if (ranked[0][1] > (ranked[1] ? ranked[1][1] : 0)) pick = ranked[0][0];
            }
          }
          if (pick) href = `#code/${pick.file}@${m[1]}`;
        }
      }
      if (!href) continue;
      const a = document.createElement('a');
      a.className = 'codelink'; a.href = href; a.title = 'Open in the code view';
      code.replaceWith(a); a.appendChild(code);
    }
  }

  // ---------------------------------------------------------------- the bench
  const theme = () => { const cs = getComputedStyle(document.documentElement), v = (k) => cs.getPropertyValue(k).trim(); return { ink: v('--ink'), ink2: v('--ink-2'), accent: v('--accent'), hair: v('--hair'), rule: v('--rule'), fill: v('--fill'), fill2: v('--fill-2'), bg: v('--bg'), code: v('--code') || 'monospace', mono: v('--mono') || 'Arial' }; };
  function openBench(a, q) {
    const id = q.get('id'), host = a.closest('.callout') || a.closest('p, li, td') || a;
    const existing = host.nextElementSibling && host.nextElementSibling.dataset && host.nextElementSibling.dataset.sketch === id ? host.nextElementSibling : null;
    if (existing) { existing.scrollIntoView({ block: 'nearest', behavior: 'instant' }); return; }
    const card = document.createElement('div');
    card.className = 'bench-card'; card.dataset.sketch = id;
    host.after(card);
    try { mount(card, id, q); } catch (err) { card.innerHTML = `<div class="bhead"><div class="row"><b>${esc(id)}</b></div><p class="about err">${esc(err.message)}</p></div>`; }
    card.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }
  function mount(card, id, q) {
    const mod = sketch(id), meta = mod.meta, [w, h] = meta.size || [560, 320];
    const params = {};
    for (const [k, spec] of Object.entries(meta.params || {})) {
      let v = spec.value;
      if (q.has(k)) { const s = q.get(k); v = typeof spec.value === 'number' ? Number(s) : typeof spec.value === 'boolean' ? s === 'true' : s; }
      params[k] = v;
    }
    card.innerHTML = `<div class="bhead"><div class="row"><b>${esc(meta.title)}</b><span class="chip">${esc(id)}</span><button class="btn sm close" title="Close">Close</button></div><p class="about">${esc(meta.about || '')}</p></div>
      <div class="left"><div class="stage"><canvas tabindex="0"></canvas></div><div class="btools"><button class="btn sm play">Play</button><button class="btn sm back">◂</button><button class="btn sm fwd">▸</button><span class="stat"></span></div></div>
      <div class="right"><div class="params"></div></div>
      <details class="srcwrap"><summary>Source of ${esc(id)}</summary><pre class="src">${esc(book.sketches[id])}</pre></details>`;
    const canvas = $('canvas', card), ctx = canvas.getContext('2d'), stat = $('.stat', card);
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.width = '100%'; canvas.style.maxWidth = w + 'px';
    const env = { w, h, t: 0, frame: 0, dt: 0, params, state: null, mouse: { x: 0, y: 0, down: false }, tl: null, theme: theme() };
    if (mod.setup) env.state = mod.setup({ w, h, params, theme: env.theme });
    let playing = false, last = 0, raf = 0;
    const draw = () => {
      env.theme = theme(); env.tl = {};
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = env.theme.bg; ctx.fillRect(0, 0, w, h);
      try { mod.draw(ctx, env); stat.textContent = env.tl && env.tl.n ? `${env.tl.k} / ${env.tl.n}` : ''; }
      catch (err) { ctx.fillStyle = env.theme.accent; ctx.font = '12px ' + env.theme.mono; ctx.fillText(String(err.message).slice(0, 90), 10, 20); }
    };
    const tick = (now) => { env.dt = last ? (now - last) / 1000 : 0; last = now; env.t += env.dt; env.frame++; draw(); if (playing) raf = requestAnimationFrame(tick); };
    const setPlaying = (on) => { playing = on; $('.play', card).textContent = on ? 'Pause' : 'Play'; last = 0; cancelAnimationFrame(raf); if (on) raf = requestAnimationFrame(tick); };
    $('.play', card).onclick = () => setPlaying(!playing);
    const stepBy = (d) => { if (meta.stepParam) { const k = meta.stepParam, s = meta.params[k]; params[k] = Math.max(s.min, Math.min(s.max, params[k] + d)); syncInputs(); draw(); } else if ('step' in params) { const s = meta.params.step; params.step = Math.max(s.min, Math.min(s.max, (params.step < 0 ? 0 : params.step) + d)); syncInputs(); setPlaying(false); draw(); } else { env.t = Math.max(0, env.t + d * 0.25); draw(); } };
    $('.back', card).onclick = () => stepBy(-1); $('.fwd', card).onclick = () => stepBy(1);
    $('.close', card).onclick = () => { setPlaying(false); card.remove(); };
    canvas.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { stepBy(1); e.preventDefault(); } if (e.key === 'ArrowLeft') { stepBy(-1); e.preventDefault(); } });
    // parameters
    const box = $('.params', card), inputs = {};
    for (const [k, spec] of Object.entries(meta.params || {})) {
      const row = document.createElement('div'); row.className = 'prow';
      const name = esc(spec.label || k);
      if (spec.options) row.innerHTML = `<label for="p-${k}">${name}</label><select id="p-${k}">${spec.options.map((o) => `<option${o === params[k] ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
      else if (typeof spec.value === 'boolean') row.innerHTML = `<label for="p-${k}">${name}</label><input id="p-${k}" type="checkbox"${params[k] ? ' checked' : ''}>`;
      else row.innerHTML = `<label for="p-${k}">${name}</label><output></output><input id="p-${k}" type="range" min="${spec.min}" max="${spec.max}" step="${spec.step || 1}" value="${params[k]}">`;
      const input = row.querySelector('input, select'), out = row.querySelector('output');
      const fmt = (v) => (spec.format === 'hex' ? '0x' + Number(v).toString(16).toUpperCase().padStart(2, '0') : String(v));
      if (out) out.textContent = fmt(params[k]);
      input.addEventListener('input', () => { params[k] = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value; if (out) out.textContent = fmt(params[k]); if (mod.setup && spec.reset) env.state = mod.setup({ w, h, params, theme: env.theme }); if (!playing) draw(); });
      inputs[k] = { input, out, fmt };
      box.appendChild(row);
    }
    const syncInputs = () => { for (const [k, x] of Object.entries(inputs)) { if (x.input.type === 'range') x.input.value = params[k]; if (x.out) x.out.textContent = x.fmt(params[k]); } };
    draw();
    if (meta.autoplay) setPlaying(true);
  }

  route();
}
