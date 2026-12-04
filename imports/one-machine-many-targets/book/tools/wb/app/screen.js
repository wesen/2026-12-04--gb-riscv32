// screen.js: the Screen view. A Game Boy, the book's machine with the parts games need (lib/gb/full.js), running in
// real time: a program assembled from the project's files, or a .gb file from the viewer's disk, which stays in
// the page. The keyboard or the buttons beside the screen are the joypad.
const KEYMAP = { ArrowRight: 'right', ArrowLeft: 'left', ArrowUp: 'up', ArrowDown: 'down', z: 'a', Z: 'a', x: 'b', X: 'b', Enter: 'start', Shift: 'select', Backspace: 'select' };
const LEVELS = { 'cycle-exact': {}, 'instruction-exact': { access: 'instruction' }, 'frame-exact': { render: 'frame' } };
const FRAME_T = 70224, FPS = 4194304 / FRAME_T;

VIEWS.screen = {
  title: 'Screen', about: 'the Game Boy, playing a program',
  make() {
    const v = { el: el(`<div class="stagewrap screenview">
      <div class="toolbar">
        <select id="s-prog" aria-label="Program"></select>
        <div class="runctl"><button class="ibtn" id="s-play" title="Run or pause (P)" aria-label="Run or pause">▶</button><button class="ibtn" id="s-step" title="One frame" aria-label="One frame">⏭</button><button class="ibtn" id="s-reset" title="Start again" aria-label="Start again">↺</button><span class="clock" id="s-clock">0.00 s</span></div>
        <div class="seg sm" id="s-speed" role="group" aria-label="Speed"><button data-s="1" class="on">1×</button><button data-s="2">2×</button><button data-s="4">4×</button></div>
        <label class="btn sm filebtn">Open .gb<input type="file" accept=".gb,.gbc,.bin" hidden></label>
        <span class="sp"></span>
        <select id="s-engine" aria-label="Engine" title="How the CPU runs"><option value="blocks">specialized blocks</option><option value="step">one step at a time</option></select>
        <select id="s-level" aria-label="Accuracy level" title="Accuracy level (§1.5)">${Object.keys(LEVELS).map((l) => `<option>${l}</option>`).join('')}</select>
      </div>
      <div class="page"><div class="screenbody"><div class="lcdwrap"><canvas width="160" height="144" class="lcd" tabindex="0" aria-label="The Game Boy's screen"></canvas><div class="lcdmsg" hidden></div></div></div>
        <aside class="side">
          <section class="block pad"><header><h2>Joypad</h2><span class="sub">or the keyboard</span></header>
            <div class="padgrid"><span></span><button class="btn" data-k="up" aria-label="Up">↑</button><span></span><button class="btn" data-k="left" aria-label="Left">←</button><span></span><button class="btn" data-k="right" aria-label="Right">→</button><span></span><button class="btn" data-k="down" aria-label="Down">↓</button><span></span></div>
            <div class="padab"><button class="btn" data-k="select">Select</button><button class="btn" data-k="start">Start</button><button class="btn round" data-k="b">B</button><button class="btn round" data-k="a">A</button></div>
            <dl class="kv keys"><dt>← → ↑ ↓</dt><dd>the arrows</dd><dt>Z, X</dt><dd>A, B</dd><dt>Enter, Shift</dt><dd>Start, Select</dd><dt>P</dt><dd>run or pause</dd></dl></section>
          <section class="block"><header><h2>Each second</h2><span class="sub" id="s-rate"></span></header><dl class="kv" id="s-stats"></dl></section>
          <section class="block"><header><h2>CPU</h2><span class="sub">after the last frame</span></header><dl class="kv" id="s-cpu"></dl>
            <div class="actions"><button class="link" id="s-src">Source in Code</button><button class="link" id="s-trace">Its bus in Traces</button></div></section>
        </aside></div>
      <div class="hint"><b id="s-state">Paused</b><span id="s-hint">Click the screen, then the arrows and Z, X, Enter</span></div></div>`) };
    const canvas = $('canvas', v.el), ctx = canvas.getContext('2d'), img = ctx.createImageData(160, 144);
    const S = { m: null, rom: null, name: '', src: null, running: false, speed: 1, engine: store.get('engine', 'blocks'), level: store.get('level', 'cycle-exact'), visible: false, ended: false, loaded: [] };
    $('#s-engine', v.el).value = S.engine; $('#s-level', v.el).value = S.level;
    let shades = [];
    const readShades = () => { const cs = getComputedStyle(document.documentElement); shades = [0, 1, 2, 3].map((i) => { const c = cs.getPropertyValue(`--lcd-${i}`).trim(); return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]; }); };
    readShades(); bus.on('theme', () => { readShades(); draw(); });
    // ---------------------------------------------------------------- programs
    const progs = () => [...files.list('asm/').map((p) => ({ id: p, name: p.slice(4, -4) })), ...S.loaded.map((x, i) => ({ id: `gb:${i}`, name: x.name }))];
    const FIRST = ['snake', 'breakout'];
    const drawProgs = () => {
      const ps = progs(), sel = $('#s-prog', v.el);
      const games = ps.filter((p) => FIRST.includes(p.name)), book = ps.filter((p) => !FIRST.includes(p.name) && !p.id.startsWith('gb:')), own = ps.filter((p) => p.id.startsWith('gb:'));
      const opt = (p) => `<option value="${esc(p.id)}"${p.id === S.src ? ' selected' : ''}>${esc(p.name)}</option>`;
      sel.innerHTML = `<optgroup label="Games">${games.map(opt).join('')}</optgroup><optgroup label="The book's programs">${book.map(opt).join('')}</optgroup>${own.length ? `<optgroup label="Opened from this computer">${own.map(opt).join('')}</optgroup>` : ''}`;
    };
    const banksOf = (src) => { let n = 1; for (const m of src.matchAll(/^\s*bank\s+(\d+)/gim)) n = Math.max(n, +m[1]); return Math.max(2, n + 1); };
    const assembleFile = (p) => { const src = files.read(p); return lib('lib/gb/asm.js').assemble(src, { banks: banksOf(src) }).rom; };
    v.load = (rom, name, src) => {
      S.rom = rom; S.name = name; S.src = src || null; S.ended = false;
      const { FullMachine } = lib('lib/gb/full.js');
      S.m = new FullMachine(rom, { engine: S.engine, ...LEVELS[S.level] });
      if (traceOn) S.m.trace = [];
      S.clock = 0; $('#s-clock', v.el).textContent = '0.00 s'; S.last = { t: 0, steps: 0, blocks: 0, catchups: 0, requests: 0, at: performance.now() };
      store.set('screen', src);
      drawProgs(); draw(); stats(); msg(null);
      bus.emit('machine', S.m);
      setRunning(true);
    };
    v.play = (p, open = true) => {
      try { v.load(assembleFile(p), p.slice(4, -4), p); if (open) lab.open('screen'); }
      catch (err) { toast(`${p}: ${err.message}`, true); }
    };
    $('#s-prog', v.el).onchange = (e) => { const id = e.target.value; if (id.startsWith('gb:')) { const x = S.loaded[+id.slice(3)]; v.load(x.rom, x.name, id); } else v.play(id); canvas.focus(); };
    $('input[type=file]', v.el).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const rom = new Uint8Array(await f.arrayBuffer());
      if (rom.length < 0x8000) { toast(`${f.name} is ${rom.length} bytes, smaller than a cartridge`, true); return; }
      const title = String.fromCharCode(...rom.slice(0x134, 0x143)).replace(/\0.*$/, '').trim() || f.name;
      S.loaded.push({ rom, name: title });
      v.load(rom, title, `gb:${S.loaded.length - 1}`);
      const type = rom[0x147], mbc = lib('lib/gb/full.js').MBC(type);
      if (!mbc && type > 0) toast(`Cartridge type ${hex(type)} is not one this machine has (MBC1, MBC3, MBC5): it may not run.`, true);
      e.target.value = '';
    };
    // ---------------------------------------------------------------- running
    const setRunning = (on) => { S.running = on && !S.ended; $('#s-play', v.el).textContent = S.running ? '❚❚' : '▶'; $('#s-state', v.el).textContent = S.ended ? 'Halted' : S.running ? 'Running' : 'Paused'; S.lastNow = 0; status(); };
    $('#s-play', v.el).onclick = () => setRunning(!S.running);
    $('#s-step', v.el).onclick = () => { setRunning(false); frames(1); };
    $('#s-reset', v.el).onclick = () => { if (S.rom) v.load(S.rom, S.name, S.src); };
    $('#s-speed', v.el).onclick = (e) => { const b = e.target.closest('[data-s]'); if (!b) return; S.speed = +b.dataset.s; $$('#s-speed button', v.el).forEach((x) => x.classList.toggle('on', x === b)); };
    $('#s-engine', v.el).onchange = (e) => { S.engine = e.target.value; store.set('engine', S.engine); if (S.rom) v.load(S.rom, S.name, S.src); };
    $('#s-level', v.el).onchange = (e) => { S.level = e.target.value; store.set('level', S.level); if (S.rom) v.load(S.rom, S.name, S.src); };
    // run n frames' worth of time; a frame that finishes is drawn
    function frames(n) {
      const m = S.m; if (!m) return;
      const f0 = m.ppu.frames;
      try { m.runUntil(m.t + FRAME_T * n); }
      catch (err) { setRunning(false); msg(`The CPU stopped: ${err.message}`); return; }
      S.clock += n / FPS;
      $('#s-clock', v.el).textContent = `${S.clock.toFixed(2)} s`;
      if (m.st.MODE === 1 && !(m.st.IE & 0x1f) && !m.st.IME) { S.ended = true; setRunning(false); msg(`The program halted at ${hex(m.st.PC - 1, 4)} with no interrupt to wake it.`); }
      if (m.ppu.frames !== f0 || !(m.ppu.lcdc & 0x80)) draw();
      if (late.size) releaseLate();
      bus.emit('frame', m);
    }
    function draw() {
      const m = S.m, d = img.data;
      if (!m) { ctx.clearRect(0, 0, 160, 144); return; }
      const on = m.ppu.lcdc & 0x80, f = m.frame;
      for (let i = 0; i < 160 * 144; i++) { const s = shades[on ? f[i] : 0]; d[i * 4] = s[0]; d[i * 4 + 1] = s[1]; d[i * 4 + 2] = s[2]; d[i * 4 + 3] = 255; }
      ctx.putImageData(img, 0, 0);
    }
    const msg = (t) => { const e = $('.lcdmsg', v.el); e.hidden = !t; e.textContent = t || ''; };
    let raf = 0, acc = 0;
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      if (!S.running || !S.m) { S.lastNow = 0; return; }
      if (!S.lastNow) { S.lastNow = now; return; }
      acc += Math.min(0.1, (now - S.lastNow) / 1000) * FPS * S.speed; S.lastNow = now;
      const n = Math.floor(acc);
      if (n > 0) { acc -= n; frames(Math.min(n, 8)); }
      if (now - S.last.at > 500) stats(now);
    };
    raf = requestAnimationFrame(loop);
    // ---------------------------------------------------------------- what the machine did
    function stats(now = performance.now()) {
      const m = S.m; if (!m) return;
      const dt = (now - S.last.at) / 1000, st = m.stats, k = (x, y) => (dt > 0 ? (x - y) / dt : 0);
      const rows = { 'frames': k(m.ppu.frames, S.last.frames || 0), 'M-cycles': k(m.t / 4, S.last.t), 'CPU steps': k(st.steps, S.last.steps), 'blocks run': k(st.blocks || 0, S.last.blocks), 'catch-ups': k(st.catchups, S.last.catchups), 'interrupt requests': k(st.requests, S.last.requests) };
      $('#s-stats', v.el).innerHTML = Object.entries(rows).map(([a, b]) => `<dt>${a}</dt><dd>${S.running ? fmtN(b) : '–'}</dd>`).join('') + `<dt>blocks specialized</dt><dd>${fmtN(st.specialized || 0)}</dd>`;
      $('#s-rate', v.el).textContent = S.running ? `${S.speed}× real time` : 'paused';
      S.last = { t: m.t / 4, steps: st.steps, blocks: st.blocks || 0, catchups: st.catchups, requests: st.requests, frames: m.ppu.frames, at: now };
      const c = m.st, f = (c.FZ << 7) | (c.FN << 6) | (c.FH << 5) | (c.FC << 4);
      $('#s-cpu', v.el).innerHTML = [['PC', hex(c.PC, 4)], ['SP', hex(c.SP, 4)], ['AF', hex((c.A << 8) | f, 4)], ['BC', hex((c.B << 8) | c.C, 4)], ['DE', hex((c.D << 8) | c.E, 4)], ['HL', hex((c.H << 8) | c.L, 4)], ['IME, IE, IF', `${c.IME} ${hex(c.IE)} ${hex(c.IF)}`], ['ROM bank', m.bank], ['LY', m.ppu.ly]].map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
      status();
    }
    const status = () => bus.emit('status', { title: S.name || '–', sub: S.ended ? 'halted' : S.running ? `${S.speed}× · ${S.engine === 'blocks' ? 'blocks' : 'steps'}` : 'paused', busy: S.running });
    // ---------------------------------------------------------------- the joypad
    const press = (k, down) => { if (S.m) S.m.press(k, down); $$(`[data-k="${k}"]`, v.el).forEach((b) => b.classList.toggle('on', down)); };
    // a key or button let go within two frames of its press is held until two frames have run, so that the program,
    // which reads the joypad once a frame, sees a quick tap
    const held = new Map(), late = new Set();
    const uiPress = (k, down) => {
      if (down) { held.set(k, S.m ? S.m.ppu.frames : 0); late.delete(k); press(k, true); return; }
      if (S.m && held.has(k) && S.m.ppu.frames - held.get(k) < 2 && S.running) { late.add(k); return; }
      held.delete(k); press(k, false);
    };
    const releaseLate = () => { for (const k of late) if (!S.m || S.m.ppu.frames - held.get(k) >= 2) { late.delete(k); held.delete(k); press(k, false); } };
    for (const b of $$('[data-k]', v.el)) {
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); if (!S.running && !S.ended) setRunning(true); uiPress(b.dataset.k, true); });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => uiPress(b.dataset.k, false));
    }
    const typing = () => { const a = document.activeElement; return a && (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a.tagName === 'INPUT' && a.type !== 'range' && a.type !== 'checkbox')); };
    addEventListener('keydown', (e) => {
      if (!S.visible || typing() || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'p' || e.key === 'P') { setRunning(!S.running); return; }
      const k = KEYMAP[e.key]; if (!k) return;
      e.preventDefault(); if (!e.repeat) uiPress(k, true);
    });
    addEventListener('keyup', (e) => { const k = KEYMAP[e.key]; if (k) uiPress(k, false); });
    canvas.addEventListener('pointerdown', () => canvas.focus());
    $('#s-src', v.el).onclick = () => { if (S.src && !S.src.startsWith('gb:')) lab.open('code', { path: S.src }); else toast('This program was opened from a file: there is no source to show.'); };
    $('#s-trace', v.el).onclick = () => lab.open('traces');
    // ---------------------------------------------------------------- scale to the tile
    const fit = () => {
      const box = $('.screenbody', v.el), w = box.clientWidth - 24, h = box.clientHeight - 24;
      if (w <= 0 || h <= 0) return;
      const s = Math.min(w / 160, h / 144), k = s >= 1 ? Math.floor(s) : s;
      canvas.style.width = Math.max(160 * Math.min(1, s), 160 * k) + 'px';
    };
    const ro = new ResizeObserver(fit); ro.observe($('.screenbody', v.el));
    // ---------------------------------------------------------------- the view, and the lab API
    v.show = () => {
      S.visible = true;
      if (!S.m) {
        const want = store.get('screen', 'asm/snake.asm'); drawProgs();
        v.play(want && want.endsWith('.asm') && files.has(want) ? want : 'asm/snake.asm', false);
        setRunning(false); frames(30); // its first half second, so that the screen shows something
        msg('Press ▶, or click the screen and press Enter to start.');
      }
      fit();
    };
    v.hide = () => { S.visible = false; if (S.running) { setRunning(false); S.autoPaused = true; } };
    const showAgain = v.show;
    v.show = () => { showAgain(); if (S.autoPaused) { S.autoPaused = false; setRunning(true); } };
    v.focus = () => canvas.focus();
    canvas.addEventListener('focus', () => { msg(null); });
    canvas.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !S.running && !S.ended) setRunning(true); });
    bus.on('files', (p) => { if (p && p.startsWith('asm/')) drawProgs(); });
    let traceOn = false;
    bus.on('trace', (on) => { traceOn = on; if (S.m) S.m.trace = on ? [] : null; });
    const ascii = () => { const m = S.m, f = m.frame, out = []; for (let y = 0; y < 144; y += 4) { let r = ''; for (let x = 0; x < 160; x += 2) r += ' .:#'[f[y * 160 + x]]; out.push(r.replace(/\s+$/, '')); } return out.join('\n'); };
    lab.gb = {
      programs: () => progs().map((p) => p.id),
      play: (p) => { if (!p.includes('/')) p = `asm/${p}.asm`; v.play(p, false); return lab.gb.status(); },
      load: (rom, name = 'program') => { v.load(rom instanceof Uint8Array ? rom : Uint8Array.from(rom), name, null); return lab.gb.status(); },
      assemble: (src, banks) => lib('lib/gb/asm.js').assemble(src, { banks: banks || banksOf(src) }),
      machine: () => S.m,
      run: () => { setRunning(true); return 'running'; },
      pause: () => { setRunning(false); return 'paused'; },
      reset: () => { $('#s-reset', v.el).click(); return lab.gb.status(); },
      frames: (n = 1) => { const was = S.running; setRunning(false); frames(n); if (was) setRunning(true); return lab.gb.status(); },
      press: (k, down = true) => { press(k, down); return `${k} ${down ? 'down' : 'up'}`; },
      tap: async (k, n = 4) => { press(k, true); lab.gb.frames(n); press(k, false); lab.gb.frames(2); return lab.gb.status(); },
      frame: () => S.m && S.m.frame.slice(),
      ascii,
      status: () => ({ title: S.name, source: S.src, running: S.running, halted: S.ended, seconds: +S.clock.toFixed(2), frames: S.m ? S.m.ppu.frames : 0, pc: S.m ? hex(S.m.st.PC, 4) : null, engine: S.engine, level: S.level }),
      set: ({ engine, level } = {}) => { if (engine) $('#s-engine', v.el).value = S.engine = engine; if (level) $('#s-level', v.el).value = S.level = level; if (S.rom) v.load(S.rom, S.name, S.src); return lab.gb.status(); },
    };
    return v;
  },
};
