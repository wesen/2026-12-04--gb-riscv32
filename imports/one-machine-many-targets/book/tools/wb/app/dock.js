// dock.js: the header and the dock. The dock is a tree of splits whose leaves are tiles; a tile holds tabs, one per
// view, and shows one. Each view exists once: moving its tab moves the view, with its state. People resize tiles at
// the gutters, drag tabs onto another tile (its middle to join it, an edge to split it), close tabs and open views
// with +, and pick a layout from the header. The layout is kept in the viewer's browser.
const VIEWS = {}; // id -> { title, about, make() -> { el, show(arg), hide() } }
const BOOK_URL = 'https://claude.ai/artifact/98irpc7rRqQLKkgqwzcGco';

const tile = (...tabs) => ({ type: 'tile', tabs, on: tabs[0] });
const split = (dir, sizes, ...kids) => ({ type: 'split', dir, sizes, kids });
const LAYOUTS = {
  reading: { name: 'Book beside the machine', about: 'read on the left; play, run and trace on the right', make: () => split('row', [0.55, 0.45], tile('book', 'code'), split('col', [0.62, 0.38], tile('screen', 'rv32', 'engines'), tile('traces', 'agent'))) },
  playing: { name: 'The screen first', about: 'the Game Boy large, its source and its bus beside it', make: () => split('row', [0.5, 0.5], tile('screen'), split('col', [0.6, 0.4], tile('code', 'book'), tile('traces', 'rv32'))) },
  engines: { name: 'The engines', about: 'every engine on a program, and the RV32 code that ran', make: () => split('row', [0.5, 0.5], tile('engines', 'screen'), split('col', [0.55, 0.45], tile('rv32'), tile('code', 'book'))) },
  coding: { name: 'Code beside the agent', about: 'the project\'s files, a playground and the agent', make: () => split('row', [0.6, 0.4], split('col', [0.62, 0.38], tile('code'), tile('screen', 'traces')), tile('agent', 'book', 'rv32', 'engines')) },
  one: { name: 'Everything in one tile', about: 'one view at a time', make: () => tile('book', 'code', 'screen', 'rv32', 'engines', 'traces', 'agent') },
};

const DOCK = {
  layout: null, views: new Map(), el: null, narrow: false, shown: new Set(), drag: null,
  init(host) {
    this.el = host;
    const saved = store.get('layout', null);
    this.layout = saved && this.valid(saved) ? saved : LAYOUTS.reading.make();
    this.complete();
    addEventListener('resize', () => { const n = innerWidth < 640; if (n !== this.narrow) this.render(); });
    bus.on('open', (id, arg) => this.open(id, arg));
    this.render();
  },
  valid(n) { return n && (n.type === 'tile' ? Array.isArray(n.tabs) && n.tabs.every((t) => VIEWS[t]) : n.type === 'split' && Array.isArray(n.kids) && n.kids.every((k) => this.valid(k))); },
  tiles(n = this.layout, out = []) { if (n.type === 'tile') out.push(n); else n.kids.forEach((k) => this.tiles(k, out)); return out; },
  // every view has a tab somewhere
  complete() { const have = new Set(this.tiles().flatMap((t) => t.tabs)); const missing = Object.keys(VIEWS).filter((v) => !have.has(v)); if (missing.length) this.tiles().slice(-1)[0].tabs.push(...missing); },
  view(id) { if (!this.views.has(id)) { const v = VIEWS[id].make(); v.el.classList.add('tabbody'); this.views.set(id, v); } return this.views.get(id); },
  tileOf(id) { return this.tiles().find((t) => t.tabs.includes(id)); },
  open(id, arg) {
    if (!VIEWS[id]) return;
    const t = this.narrow ? this.one : this.tileOf(id);
    if (t) t.on = id;
    this.render();
    this.view(id).show && this.view(id).show(arg);
  },
  setLayout(key) { this.layout = LAYOUTS[key].make(); this.complete(); this.save(); this.render(); },
  save() { if (!this.narrow) store.set('layout', this.layout); },
  // remove empty tiles and splits of one
  normal(n) {
    if (n.type === 'tile') return n.tabs.length ? n : null;
    const kids = [], sizes = [];
    n.kids.forEach((k, i) => { const m = this.normal(k); if (m) { kids.push(m); sizes.push(n.sizes[i]); } });
    if (!kids.length) return null;
    if (kids.length === 1) return kids[0];
    const s = sizes.reduce((a, b) => a + b, 0);
    return { ...n, kids, sizes: sizes.map((x) => x / s) };
  },
  render() {
    this.narrow = innerWidth < 640;
    const visible = new Set();
    const build = (n, parent) => {
      if (n.type === 'split') {
        const box = el(`<div class="dsplit ${n.dir}"></div>`);
        n.kids.forEach((k, i) => {
          if (i) box.appendChild(this.gutter(n, i - 1, box));
          const cell = el('<div class="dcell"></div>');
          cell.style.flex = `${n.sizes[i]} 1 0`;
          build(k, cell);
          box.appendChild(cell);
        });
        parent.appendChild(box);
        return;
      }
      if (!n.tabs.includes(n.on)) n.on = n.tabs[0];
      const t = el(`<section class="tile"><div class="dstrip"><div class="dtabs" role="tablist"></div><span class="sp"></span><button class="tabact plus ibtn" data-menu title="Open a view here" aria-label="Open a view here">+</button></div><div class="tilebody"></div></section>`);
      t._tile = n;
      const strip = $('.dtabs', t);
      for (const id of n.tabs) {
        const tab = el(`<div class="dtab${id === n.on ? ' on' : ''}" role="tab" aria-selected="${id === n.on}"><button class="lbl" title="${esc(VIEWS[id].about)}">${esc(VIEWS[id].title)}</button>${this.narrow ? '' : `<button class="x" title="Close ${esc(VIEWS[id].title)}" aria-label="Close ${esc(VIEWS[id].title)}">×</button>`}</div>`);
        $('.lbl', tab).addEventListener('pointerdown', (e) => this.tabDown(e, n, id));
        const x = $('.x', tab);
        if (x) x.onclick = () => { n.tabs = n.tabs.filter((v) => v !== id); if (this.tiles().length === 1 && !n.tabs.length) n.tabs = [id]; this.layout = this.normal(this.layout) || tile(id); this.save(); this.render(); };
        strip.appendChild(tab);
      }
      $('.plus', t).onclick = (e) => {
        const m = showMenu(e.currentTarget, `<div class="mh">Open a view in this tile</div>${Object.entries(VIEWS).map(([id, v]) => `<button data-v="${id}"><span class="t">${esc(v.title)}</span><small>${esc(v.about)}</small></button>`).join('')}`, { right: true });
        m.onclick = (ev) => { const b = ev.target.closest('[data-v]'); if (!b) return; closeMenu(); this.moveTab(b.dataset.v, n); };
      };
      const v = this.view(n.on);
      $('.tilebody', t).appendChild(v.el);
      visible.add(n.on);
      parent.appendChild(t);
    };
    const dock = el('<main class="dock" id="dock"></main>');
    if (this.narrow) { const all = Object.keys(VIEWS); const on = this.one && this.one.on; this.one = tile(...all); if (on) this.one.on = on; build(this.one, dock); }
    else build(this.layout, dock);
    this.el.replaceWith(dock); this.el = dock;
    for (const id of this.shown) if (!visible.has(id)) { const v = this.views.get(id); v && v.hide && v.hide(); }
    for (const id of visible) if (!this.shown.has(id)) { const v = this.views.get(id); v && v.show && v.show(); }
    this.shown = visible;
    bus.emit('layout');
  },
  gutter(n, i, box) {
    const g = el(`<div class="gutter ${n.dir}" tabindex="0" role="separator" aria-orientation="${n.dir === 'row' ? 'vertical' : 'horizontal'}"></div>`);
    g.addEventListener('pointerdown', (e) => {
      e.preventDefault(); g.setPointerCapture(e.pointerId);
      const r = box.getBoundingClientRect(), total = n.dir === 'row' ? r.width : r.height, start = n.dir === 'row' ? e.clientX : e.clientY;
      const a0 = n.sizes[i], b0 = n.sizes[i + 1], cells = [...box.children].filter((c) => c.classList.contains('dcell'));
      document.body.classList.add(n.dir === 'row' ? 'resizing-x' : 'resizing-y');
      const move = (ev) => {
        const d = ((n.dir === 'row' ? ev.clientX : ev.clientY) - start) / total;
        const a = Math.max(0.08, Math.min(a0 + b0 - 0.08, a0 + d));
        n.sizes[i] = a; n.sizes[i + 1] = a0 + b0 - a;
        cells[i].style.flex = `${n.sizes[i]} 1 0`; cells[i + 1].style.flex = `${n.sizes[i + 1]} 1 0`;
        bus.emit('resize');
      };
      const up = () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); document.body.classList.remove('resizing-x', 'resizing-y'); this.save(); bus.emit('resize'); };
      g.addEventListener('pointermove', move); g.addEventListener('pointerup', up);
    });
    g.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: -0.03, ArrowUp: -0.03, ArrowRight: 0.03, ArrowDown: 0.03 }[e.key];
      if (!d) return;
      const s = n.sizes[i] + n.sizes[i + 1], a = Math.max(0.08, Math.min(s - 0.08, n.sizes[i] + d));
      n.sizes[i] = a; n.sizes[i + 1] = s - a; this.save(); this.render(); e.preventDefault();
    });
    return g;
  },
  moveTab(id, target, edge = null) {
    for (const t of this.tiles()) t.tabs = t.tabs.filter((v) => v !== id);
    if (!edge) { target.tabs.push(id); target.on = id; }
    else {
      // split the target tile: the moved tab goes to the side it was dropped on
      const replace = (n) => {
        if (n === target) { const fresh = tile(id), dir = edge === 'l' || edge === 'r' ? 'row' : 'col'; const kids = edge === 'l' || edge === 't' ? [fresh, { ...target }] : [{ ...target }, fresh]; return split(dir, [0.5, 0.5], ...kids); }
        if (n.type === 'split') return { ...n, kids: n.kids.map(replace) };
        return n;
      };
      this.layout = replace(this.layout);
    }
    this.layout = this.normal(this.layout) || tile(id);
    this.save(); this.render();
  },
  tabDown(e, n, id) {
    if (e.button) return;
    const x0 = e.clientX, y0 = e.clientY, lbl = e.currentTarget;
    let ghost = null, hint = null, drop = null;
    const move = (ev) => {
      if (!ghost && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      if (this.narrow) return;
      if (!ghost) {
        ghost = el(`<div class="drag-ghost">${esc(VIEWS[id].title)}<small>drop on a tile, or on its edge to split it</small></div>`);
        hint = el('<div class="drop-hint"></div>');
        document.body.append(ghost, hint); document.body.classList.add('dragging-view');
      }
      Object.assign(ghost.style, { left: ev.clientX + 12 + 'px', top: ev.clientY + 12 + 'px' });
      const t = document.elementFromPoint(ev.clientX, ev.clientY), tileEl = t && t.closest('.tile');
      drop = null; hint.style.display = 'none';
      if (!tileEl) return;
      const r = tileEl.getBoundingClientRect(), fx = (ev.clientX - r.left) / r.width, fy = (ev.clientY - r.top) / r.height;
      const onStrip = t.closest('.dstrip');
      let edge = null;
      if (!onStrip) edge = fx < 0.22 ? 'l' : fx > 0.78 ? 'r' : fy < 0.22 ? 't' : fy > 0.78 ? 'b' : null;
      if (tileEl._tile === n && n.tabs.length === 1) { edge = null; }
      drop = { tile: tileEl._tile, edge };
      const box = edge === 'l' ? [r.left, r.top, r.width / 2, r.height] : edge === 'r' ? [r.left + r.width / 2, r.top, r.width / 2, r.height]
        : edge === 't' ? [r.left, r.top, r.width, r.height / 2] : edge === 'b' ? [r.left, r.top + r.height / 2, r.width, r.height / 2] : [r.left, r.top, r.width, r.height];
      Object.assign(hint.style, { display: 'block', position: 'fixed', left: box[0] + 'px', top: box[1] + 'px', width: box[2] + 'px', height: box[3] + 'px' });
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      if (ghost) { ghost.remove(); hint.remove(); document.body.classList.remove('dragging-view'); }
      if (!ghost) { n.on = id; this.render(); const v = this.view(id); v.focus && v.focus(); return; }
      if (drop && !(drop.tile === n && !drop.edge)) this.moveTab(id, drop.tile, drop.edge);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
    lbl.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { n.on = id; this.render(); } }, { once: true });
  },
};

// ---------------------------------------------------------------- the header
const THEMES = ['system', 'light', 'dark'];
const THEME_ICON = {
  system: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="5.5"/><path d="M8 2.5v11a5.5 5.5 0 0 0 0-11z" fill="currentColor"/></svg>',
  light: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="3"/><path d="M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6L13 13M3 13l1.4-1.4M11.6 4.4L13 3"/></svg>',
  dark: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M13 9.5A5.5 5.5 0 1 1 6.5 3a4.5 4.5 0 0 0 6.5 6.5z"/></svg>',
};
function applyTheme(t) {
  if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  const b = $('#theme'); if (b) { b.innerHTML = THEME_ICON[t]; b.title = `Theme: ${t}. Click for ${THEMES[(THEMES.indexOf(t) + 1) % 3]}`; }
  setTimeout(() => bus.emit('theme'), 30);
}
function header() {
  const bar = el(`<header class="bar">
    <div class="brand">One Machine, Many Targets <i>workbench</i></div>
    <button class="btn" id="layouts" data-menu aria-haspopup="menu">▦ <span class="short-hide">Layout</span> ▾</button>
    <button class="pill" id="pill-screen" title="The Game Boy: what it runs and how fast"><b>–</b><span>screen</span></button>
    <span class="sp"></span>
    <a class="btn sm" href="${BOOK_URL}" target="_blank" rel="noopener">The book</a>
    <button class="ibtn" id="theme" aria-label="Theme"></button>
  </header>`);
  $('#layouts', bar).onclick = (e) => {
    const m = showMenu(e.currentTarget, `<div class="mh">Layouts</div>${Object.entries(LAYOUTS).map(([k, l]) => `<button data-l="${k}"><span class="glyph">▦</span><span class="t">${esc(l.name)}<br><small>${esc(l.about)}</small></span></button>`).join('')}<hr><p class="note">Drag a tab onto another tile to move it, or onto a tile's edge to split it. The layout is kept in this browser.</p>`, { cls: 'layouts' });
    m.onclick = (ev) => { const b = ev.target.closest('[data-l]'); if (b) { closeMenu(); DOCK.setLayout(b.dataset.l); } };
  };
  $('#pill-screen', bar).onclick = () => DOCK.open('screen');
  let theme = store.get('theme', 'system');
  $('#theme', bar).onclick = () => { theme = THEMES[(THEMES.indexOf(theme) + 1) % 3]; store.set('theme', theme); applyTheme(theme); };
  bus.on('status', (s) => { const p = $('#pill-screen'); if (!p) return; $('b', p).textContent = s.title; $('span', p).textContent = s.sub; p.classList.toggle('busy', !!s.busy); });
  return { bar, theme };
}
