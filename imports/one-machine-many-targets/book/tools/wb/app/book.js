// book.js: the Book view. The chapters as the book renders them, with their sketches running in place. A chapter
// whose Markdown the viewer has edited is rendered again here, from the edited text. A path to a project file in
// inline code opens that file in Code.
VIEWS.book = {
  title: 'Book', about: 'the chapters, with their sketches running',
  make() {
    const v = { el: el(`<div class="bookview"><nav class="bcontents" aria-label="Contents"></nav><div class="bscrim"></div>
      <div class="bmain"><div class="toolbar"><button class="btn sm bcbtn">Contents</button><span class="ntitle"></span><span class="sp"></span><button class="btn sm" id="b-src" title="This chapter's Markdown, in Code">Source</button></div>
      <div class="scroll bscroll"><div class="bdoc"></div></div></div></div>`), current: null };
    const nav = $('.bcontents', v.el), scroller = $('.bscroll', v.el), doc = $('.bdoc', v.el);
    const drawer = (open) => { nav.classList.toggle('open', open); $('.bscrim', v.el).classList.toggle('on', open); };
    $('.bcbtn', v.el).onclick = () => drawer(!nav.classList.contains('open'));
    $('.bscrim', v.el).onclick = () => drawer(false);
    $('#b-src', v.el).onclick = () => { const c = DATA.book.chapters.find((x) => x.n === v.current); if (c) lab.open('code', { path: c.file }); };
    const label = (c) => (c.n === 'P' ? 'Preface' : c.n === 'A' ? 'Appendix A' : `Chapter ${c.n}`);
    const strip = (s) => s.replace(/[`*$]/g, '');
    let filter = '';
    const drawNav = () => {
      const B = DATA.book;
      const f = filter.toLowerCase();
      nav.innerHTML = `<div class="btitle"><b>One Machine, Many Targets</b><small>Compiling games to many hosts</small></div>
        <input class="filter" type="search" placeholder="find a section" value="${esc(filter)}" aria-label="Find a section">
        ${B.chapters.map((c) => {
          const secs = c.toc.filter((t) => !f || strip(t.text).toLowerCase().includes(f));
          if (f && !secs.length && !c.title.toLowerCase().includes(f)) return '';
          return `<button data-ch="${c.n}" class="${v.current === c.n ? 'on' : ''}${files.edited(c.file) ? ' draft' : ''}"><span class="bn">${c.n}</span><span class="bt">${esc(c.n === 'P' || c.n === 'A' ? c.title : c.title.replace(/^Chapter \d+:\s*/, ''))}${files.edited(c.file) ? ' •' : ''}</span></button>` +
            (v.current === c.n || f ? secs.map((t) => `<button class="sec" data-ch="${c.n}" data-sec="${esc(t.id)}"><span class="bn"></span><span class="bt">${esc(strip(t.text))}</span></button>`).join('') : '');
        }).join('')}`;
      const inp = $('.filter', nav);
      inp.oninput = () => { filter = inp.value; const pos = inp.selectionStart; drawNav(); const i2 = $('.filter', nav); i2.focus(); i2.setSelectionRange(pos, pos); };
    };
    nav.addEventListener('click', (e) => { const b = e.target.closest('[data-ch]'); if (b) { drawer(false); v.go(b.dataset.ch, b.dataset.sec); } });
    const html = (c) => {
      if (!files.edited(c.file) || !window.KilnMD) return c.html;
      // the viewer changed this chapter: render it again, with the figures as built and math through KaTeX when it loaded
      const md = files.read(c.file).replace(/^<!-- fig: ([\w-]+) -->$/gm, (_, n) => (DATA.book.figs[n] ? '```svg\n' + DATA.book.figs[n] + '\n```' : `*Figure ${n} is drawn by figs/${n}.js when the book is built.*`));
      const tex = (s, display) => { try { return window.katex ? window.katex.renderToString(s, { output: 'mathml', displayMode: display, throwOnError: false }) : `<code class="tex">${esc(s)}</code>`; } catch (e) { return `<code class="tex">${esc(s)}</code>`; } };
      const R = window.KilnMD.makeRenderer({ tex, lab: (href, text) => `<a href="#" class="lablink" data-lab="${esc(href)}">${text}</a>` });
      try { return R.render(md, { idPrefix: `c${c.n}-` }).html; } catch (e) { return `<div class="fail"><b>The edited chapter does not render.</b> ${esc(e.message)}</div>` + c.html; }
    };
    v.go = (n, sec) => {
      const B = DATA.book;
      if (!B) return;
      const i = B.chapters.findIndex((c) => c.n === n), c = B.chapters[i] || B.chapters[0];
      if (v.current !== c.n || v.dirty) {
        v.current = c.n; v.dirty = false;
        const prev = B.chapters[i - 1], next = B.chapters[i + 1];
        doc.innerHTML = `<div class="doc bchlabel">${esc(label(c))}${files.edited(c.file) ? ' <em>· edited in this browser</em>' : ''}</div>
          <div class="doc">${html(c)}</div>
          <div class="doc bnav">${prev ? `<button data-go="${prev.n}"><small>Previous</small><b>${esc(prev.title)}</b></button>` : ''}${next ? `<button class="nx" data-go="${next.n}"><small>Next</small><b>${esc(next.title)}</b></button>` : ''}</div>`;
        linkFiles(doc);
        store.set('book', c.n);
        $('.ntitle', v.el).innerHTML = `<b>${esc(label(c))}</b> <span class="pcode">${esc(c.file)}</span>`;
      }
      drawNav();
      const target = sec && doc.querySelector(`#c${c.n}-${CSS.escape(sec)}`);
      if (target) target.scrollIntoView({ block: 'start' }); else scroller.scrollTop = 0;
    };
    // inline code naming a project file opens it
    const linkFiles = (root) => {
      for (const code of $$('code', root)) {
        if (code.closest('a, pre')) continue;
        const t = code.textContent.trim();
        if (/^[\w./-]+\.(js|md|json|c|css|sh)$/.test(t) && files.has(t)) {
          const a = el(`<a href="#" class="lablink" data-file="${esc(t)}"></a>`);
          code.replaceWith(a); a.appendChild(code);
        }
      }
    };
    doc.addEventListener('click', (e) => {
      const go = e.target.closest('[data-go]');
      if (go) { v.go(go.dataset.go); return; }
      const fa = e.target.closest('[data-file]');
      if (fa) { e.preventDefault(); lab.open('code', { path: fa.dataset.file }); return; }
      const a = e.target.closest('a.lablink');
      if (!a || !a.dataset.lab) return;
      e.preventDefault();
      const href = a.dataset.lab, q = new URLSearchParams(href.split('?')[1] || '');
      if (href.startsWith('lab:book')) v.go(q.get('ch'), q.get('sec'));
      else if (href.startsWith('lab:sketch')) openSketch(a, q);
      else if (href.startsWith('lab:open')) lab.open(q.get('view'), Object.fromEntries(q));
    });
    function openSketch(a, q) {
      const id = q.get('id'), host = a.closest('.callout') || a.closest('p, li, td') || a;
      const next = host.nextElementSibling;
      if (next && next.dataset && next.dataset.sketch === id) { next.scrollIntoView({ block: 'nearest' }); return; }
      const card = el(`<div class="bench-card" data-sketch="${esc(id)}"></div>`);
      host.after(card);
      try { mountSketch(card, id, q); } catch (err) { card.innerHTML = `<div class="bhead"><div class="row"><b>${esc(id)}</b></div><p class="about err">${esc(err.message)}</p></div>`; }
      card.scrollIntoView({ block: 'nearest' });
    }
    bus.on('files', (p) => { if (!p || p.startsWith('chapters/') || p.startsWith('sketches/')) { v.dirty = true; if (DATA.book && v.current) v.go(v.current); } });
    v.show = (arg) => {
      if (!DATA.book) return;
      if (arg && arg.ch) v.go(arg.ch, arg.sec);
      else if (!v.current) v.go(store.get('book', 'P'));
    };
    bus.on('book', () => v.show());
    return v;
  },
};

// a sketch's card: canvas, play and step, its parameters, its source (as the book's reader mounts it)
function sketchTheme() {
  const cs = getComputedStyle(document.documentElement), g = (k) => cs.getPropertyValue(k).trim();
  return { ink: g('--ink'), ink2: g('--ink-2'), accent: g('--accent'), hair: g('--hair'), rule: g('--rule'), fill: g('--fill'), fill2: g('--fill-2'), bg: g('--bg'), code: g('--font-code') || 'monospace', mono: g('--font-ui') || 'Arial' };
}
function mountSketch(card, id, q) {
  const path = `sketches/${id}.js`;
  const w0 = newWorld(); // a fresh world, so an edited sketch or library runs as it now stands
  const mod = w0.require(path), meta = mod.meta, [w, h] = meta.size || [560, 320];
  const params = {};
  for (const [k, spec] of Object.entries(meta.params || {})) {
    let val = spec.value;
    if (q.has(k)) { const s = q.get(k); val = typeof spec.value === 'number' ? Number(s) : typeof spec.value === 'boolean' ? s === 'true' : s; }
    params[k] = val;
  }
  card.innerHTML = `<div class="bhead"><div class="row"><b>${esc(meta.title)}</b><span class="chip">${esc(id)}</span><button class="btn sm edit" title="Open its source in Code">Source</button><button class="btn sm close">Close</button></div><p class="about">${esc(meta.about || '')}</p></div>
    <div class="left"><div class="stage"><canvas tabindex="0"></canvas></div><div class="btools"><button class="btn sm play">Play</button><button class="btn sm back" aria-label="Back">◂</button><button class="btn sm fwd" aria-label="Forward">▸</button><span class="stat dim"></span></div></div>
    <div class="right"><div class="params"></div></div>`;
  const canvas = $('canvas', card), ctx = canvas.getContext('2d'), stat = $('.stat', card);
  const dpr = Math.max(1, Math.min(3, devicePixelRatio || 1));
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.width = '100%'; canvas.style.maxWidth = w + 'px';
  const env = { w, h, t: 0, frame: 0, dt: 0, params, state: null, mouse: { x: 0, y: 0, down: false }, tl: null, theme: sketchTheme() };
  if (mod.setup) env.state = mod.setup({ w, h, params, theme: env.theme });
  let playing = false, last = 0, raf = 0;
  const draw = () => {
    env.theme = sketchTheme(); env.tl = {};
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = env.theme.bg; ctx.fillRect(0, 0, w, h);
    try { mod.draw(ctx, env); stat.textContent = env.tl && env.tl.n ? `${env.tl.k} / ${env.tl.n}` : ''; }
    catch (err) { ctx.fillStyle = env.theme.accent; ctx.font = '12px ' + env.theme.mono; ctx.fillText(String(err.message).slice(0, 90), 10, 20); }
  };
  const tick = (now) => { if (!card.isConnected) return; env.dt = last ? (now - last) / 1000 : 0; last = now; env.t += env.dt; env.frame++; draw(); if (playing) raf = requestAnimationFrame(tick); };
  const setPlaying = (on) => { playing = on; $('.play', card).textContent = on ? 'Pause' : 'Play'; last = 0; cancelAnimationFrame(raf); if (on) raf = requestAnimationFrame(tick); };
  $('.play', card).onclick = () => setPlaying(!playing);
  const stepBy = (d) => {
    if (meta.stepParam) { const k = meta.stepParam, s = meta.params[k]; params[k] = Math.max(s.min, Math.min(s.max, params[k] + d)); sync(); draw(); }
    else if ('step' in params) { const s = meta.params.step; params.step = Math.max(s.min, Math.min(s.max, (params.step < 0 ? 0 : params.step) + d)); sync(); setPlaying(false); draw(); }
    else { env.t = Math.max(0, env.t + d * 0.25); draw(); }
  };
  $('.back', card).onclick = () => stepBy(-1); $('.fwd', card).onclick = () => stepBy(1);
  $('.close', card).onclick = () => { setPlaying(false); card.remove(); };
  $('.edit', card).onclick = () => lab.open('code', { path });
  canvas.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { stepBy(1); e.preventDefault(); } if (e.key === 'ArrowLeft') { stepBy(-1); e.preventDefault(); } });
  const box = $('.params', card), inputs = {};
  for (const [k, spec] of Object.entries(meta.params || {})) {
    const row = el('<div class="prow"></div>'), name = esc(spec.label || k), pid = `p-${id.replace(/\W/g, '')}-${k}`;
    if (spec.options) row.innerHTML = `<label for="${pid}">${name}</label><select id="${pid}">${spec.options.map((o) => `<option${o === params[k] ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    else if (typeof spec.value === 'boolean') row.innerHTML = `<label for="${pid}">${name}</label><input id="${pid}" type="checkbox"${params[k] ? ' checked' : ''}>`;
    else row.innerHTML = `<label for="${pid}">${name}</label><output></output><input id="${pid}" type="range" min="${spec.min}" max="${spec.max}" step="${spec.step || 1}" value="${params[k]}">`;
    const input = $('input, select', row), out = $('output', row);
    const fmt = (x) => (spec.format === 'hex' ? '0x' + Number(x).toString(16).toUpperCase().padStart(2, '0') : String(x));
    if (out) out.textContent = fmt(params[k]);
    input.addEventListener('input', () => { params[k] = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value; if (out) out.textContent = fmt(params[k]); if (mod.setup && spec.reset) env.state = mod.setup({ w, h, params, theme: env.theme }); if (!playing) draw(); });
    inputs[k] = { input, out, fmt };
    box.appendChild(row);
  }
  const sync = () => { for (const [k, x] of Object.entries(inputs)) { if (x.input.type === 'range') x.input.value = params[k]; if (x.out) x.out.textContent = x.fmt(params[k]); } };
  draw();
  bus.on('theme', () => { if (card.isConnected && !playing) draw(); });
  if (meta.autoplay) setPlaying(true);
}
