// rv32.js: the RV32 view. The book's engines, compiled from C to RV32IM by clang when the workbench was built, run
// here in the RV32 interpreter of lib/host/rv32.c compiled to WebAssembly: the same instruction counts as the
// reference interpreter that measured the book. An engine that reads its ROM at run time (the evaluator, the
// interpreters, the JIT) runs any program; one made from a program's blocks runs that program. Step through any
// run instruction by instruction, beside the line of C each instruction came from.
//
// The C is generated here, by tools/wb/sources.js, the module the images were compiled from, and the compiler's line
// tables (lines.json) say which line each RV32 instruction came from: so a run counts its instructions by C line.
const ENGINE_ABOUT = {
  eval: 'Chapter 1\'s semantics evaluated: a tree-walking evaluator of the templates, in C',
  templates: 'one C function per template, chosen by the opcode (§3.6)',
  predecoded: 'the same functions, each instruction decoded once and kept by address (§3.6)',
  blocks: 'the specializer\'s residual programs, one C function per block (§3.6)',
  'ir-opt': 'the blocks through Chapter 4\'s dialects and Chapter 5\'s rewrites, compiled by clang (§5.5)',
  'ir-sel': 'the same code, by the book\'s own instruction selector (§5.5)',
  jit: 'Chapter 6\'s two-tier JIT: threaded handlers, then copy-and-patch stencils at a block\'s first run',
  static: 'Chapter 7\'s static recompiler: the blocks discovery found, linked by direct jumps',
};
VIEWS.rv32 = {
  title: 'RV32', about: 'the engines as RV32 code, run and stepped',
  make() {
    const v = { el: el(`<div class="stagewrap rv32view">
      <div class="toolbar"><select id="r-eng" aria-label="Engine"></select><select id="r-prog" aria-label="Program"></select>
        <button class="btn primary" id="r-run">▶ Run</button><button class="btn" id="r-load" title="Load, to step">Step through</button><button class="btn" id="r-src" title="The C this engine was compiled from">C source</button>
        <span class="sp"></span><span class="lbl" id="r-what"></span></div>
      <div class="page"><div class="scroll rbody">
        <div class="nums"></div>
        <div class="stepper" hidden><div class="toolbar sub"><b>Stepping</b><button class="btn sm" data-n="1">Step</button><button class="btn sm" data-n="10">10</button><button class="btn sm" data-n="1000">1,000</button><button class="btn sm" data-n="ret">Out of this function</button><button class="btn sm" data-n="end">To the end</button><span class="sp"></span><span class="lbl" id="r-at"></span></div>
          <div class="stepgrid"><div class="disasm"></div><div class="stepsrc"></div></div></div>
        <div class="prof"></div>
        <div class="srcpane" hidden></div>
      </div>
      <aside class="side"><section class="block"><header><h2>Registers</h2><span class="sub">x0 to x31, by their ABI names</span></header><dl class="kv regs" id="r-regs"><dt>–</dt><dd></dd></dl></section>
        <section class="block"><header><h2>The interpreter</h2></header><p class="note">lib/host/rv32.c compiled to WebAssembly (tools/wb/rv32wasm.sh): RV32IM, the code image apart from data memory, a window of memory executable for the JIT's translations. tools/wb/rv32-check.js checks it against the reference interpreter, instruction for instruction.</p>
          <div class="actions"><button class="link" data-open="lib/host/rv32.c">rv32.c in Code</button><button class="link" data-open="tools/wb/images.js">how the images are built</button></div></section></aside></div>
      <div class="hint"><b id="r-state">Ready</b><span>Pick an engine and a program, then Run, or Step through to follow it instruction by instruction</span></div></div>`) };
    const R = { imgs: null, vm: null, img: null, prog: null, busy: false, stepping: false, src: new Map(), lines: null, last: null, shown: null, stepAt: null };
    const eng = $('#r-eng', v.el), prog = $('#r-prog', v.el), nums = $('.nums', v.el), prof = $('.prof', v.el);
    const PROGS = ['sieve', 'crc', 'banks', 'smc', 'cold', 'disc'];
    const key = (im) => `${im.engine}${im.program ? '/' + im.program : ''}`;
    async function ready() {
      if (R.imgs) return;
      $('#r-state', v.el).textContent = 'Loading the engines';
      const [imgs, wasm] = await Promise.all([DATA.getImages(), DATA.getWasm()]);
      R.imgs = imgs;
      R.vm = await lib('lib/host/rv32wasm.js').Rv32.create(wasm);
      const groups = {};
      for (const im of imgs.images) (groups[im.chapter] = groups[im.chapter] || []).push(im);
      eng.innerHTML = Object.entries(groups).map(([ch, ims]) => `<optgroup label="Chapter ${ch}">${[...new Set(ims.map((x) => x.engine))].map((e) => `<option value="${e}">${e}</option>`).join('')}</optgroup>`).join('');
      eng.value = store.get('rv32', 'jit');
      drawProgs();
      $('#r-state', v.el).textContent = 'Ready';
    }
    const imagesOf = (e) => R.imgs.images.filter((x) => x.engine === e);
    const drawProgs = () => {
      const ims = imagesOf(eng.value), any = ims.some((x) => x.program === null);
      const own = files.list('asm/').map((p) => p.slice(4, -4)).filter((n) => !PROGS.includes(n) && !['snake', 'breakout', 'still', 'wave', 'split'].includes(n));
      const ps = any ? [...PROGS, ...own] : ims.map((x) => x.program);
      // the static recompiler reads a ROM without running it, so the page can make its C for any program: the
      // games, and yours. There is no image of those: the page has no C compiler.
      const conly = eng.value === 'static' ? ['snake', 'breakout', ...own] : [];
      const was = prog.value;
      prog.innerHTML = ps.map((p) => `<option>${p}</option>`).join('') + (conly.length ? `<optgroup label="Its C only">${conly.map((p) => `<option>${p}</option>`).join('')}</optgroup>` : '');
      if ([...ps, ...conly].includes(was)) prog.value = was;
      $('#r-what', v.el).textContent = ENGINE_ABOUT[eng.value] || '';
    };
    eng.onchange = () => { store.set('rv32', eng.value); drawProgs(); if (!$('.srcpane', v.el).hidden) showSource(); };
    prog.onchange = () => { if (!$('.srcpane', v.el).hidden) showSource(); };
    // the guest program: the built ROM for the book's six; any other assembly file assembled now
    const romOf = (name) => {
      if (R.imgs.programs[name] && !files.edited(`asm/${name}.asm`)) return { rom: b64bytes(R.imgs.programs[name].rom), result: R.imgs.programs[name].result };
      const src = files.read(`asm/${name}.asm`);
      return { rom: lab.gb.assemble(src).rom, result: null };
    };
    function prepare(engine, name) {
      const im = imagesOf(engine).find((x) => x.program === null || x.program === name);
      if (!im) throw new Error(`${engine} was built for ${imagesOf(engine).map((x) => x.program).join(', ')}. Its images are compiled when the workbench is built, and the page has no C compiler, so for ${name} it can show the C (C source) but not run it.`);
      const { rom, result } = romOf(name);
      const data = unsparse(im.data);
      if (im.program === null) { if (rom.length > 0x10000) throw new Error('the ROM slot holds 64 KB'); data.set(rom, im.romAt - im.dataAt); }
      else if (files.edited(`asm/${name}.asm`)) throw new Error(`${engine} was compiled from ${name} as the book has it; an engine that reads the ROM at run time (eval, templates, predecoded, jit) runs your version`);
      R.vm.load({ text: b64bytes(im.text), data, dataAt: im.dataAt, entry: im.entry, args: im.args, exec: im.exec });
      R.img = im; R.prog = { name, rom, result };
      return im;
    }
    // the JavaScript machine's run of the same program, for comparison: M-cycles and the work RAM at the halt
    const reference = (rom) => { const { Machine } = lib('lib/gb/machine.js'); const m = new Machine(rom, {}); let n = 0; while (m.st.MODE !== 1 && n++ < 5e6) m.step(); return m; };
    async function runAll() {
      if (R.busy) return;
      R.busy = true; R.stepping = false; $('.stepper', v.el).hidden = true;
      const engine = eng.value, name = prog.value;
      let t0 = performance.now();
      try {
        await ready(); prepare(engine, name); t0 = performance.now();
        $('#r-state', v.el).textContent = 'Running';
        nums.innerHTML = `<p class="note padded">Running ${esc(engine)} on ${esc(name)}…</p>`;
        let s;
        while ((s = R.vm.run(3e7)) === 'running') { nums.innerHTML = `<p class="note padded">${fmtN(R.vm.steps)} RV32 instructions so far…</p>`; await sleep(0); if (R.vm.steps > 4e9) throw new Error('more than 4,000,000,000 instructions: stopped'); }
        const ms = performance.now() - t0;
        if (s !== 'done') throw new Error(`${s}${R.vm.fault ? `: ${R.vm.fault.why} at ${hex(R.vm.fault.at, 8)}` : ''}`);
        show(engine, name, ms);
      } catch (err) { nums.innerHTML = `<div class="fail padded"><b>It did not run.</b> ${esc(err.message)}</div>`; }
      R.busy = false; $('#r-state', v.el).textContent = 'Ready';
    }
    function verdict() {
      const vm = R.vm, im = R.img, mem = vm.memory, mc = vm.result >>> 0;
      const ref = reference(R.prog.rom);
      const ramAt = im.ramAt - 0, same = ref.stats.mcycles === mc;
      let ramSame = true; for (let a = 0; a < 0x2000; a++) if (mem[ramAt + 0x4000 + a] !== ref.wram[a]) { ramSame = false; break; }
      const r = R.prog.result, value = r ? mem[ramAt + r.at - 0x8000] | (mem[ramAt + r.at - 0x8000 + 1] << 8) : null;
      return { mc, refMc: ref.stats.mcycles, same, ramSame, value, expected: r ? r.value : null };
    }
    function show(engine, name, ms) {
      const vm = R.vm, d = verdict(), per = vm.steps / d.mc;
      const book = R.imgs.measured[name] && R.imgs.measured[name][engine];
      nums.innerHTML = `<div class="bignums">
        <div class="bignum"><b>${fmtN(vm.steps)}</b><span>RV32 instructions retired</span></div>
        <div class="bignum"><b>${per.toFixed(2)}</b><span>per guest M-cycle${book !== undefined ? ` · the book: ${book.toFixed(2)}` : ''}</span></div>
        <div class="bignum"><b>${fmtN(d.mc)}</b><span>guest M-cycles${d.same ? ', as the JavaScript machine' : `, <em class="bad">the JavaScript machine: ${fmtN(d.refMc)}</em>`}</span></div>
        <div class="bignum"><b>${fmtN(ms)} ms</b><span>${fmtN(vm.steps / ms / 1000)} million RV32 instructions a second, here</span></div></div>
        <p class="verdict ${d.same && d.ramSame && (d.value === d.expected) ? '' : 'bad'}">${d.expected !== null ? `Result ${fmtN(d.value)}, expected ${fmtN(d.expected)}. ` : ''}${d.ramSame ? 'Work RAM at the halt is the JavaScript machine\'s.' : 'Work RAM at the halt differs from the JavaScript machine\'s.'}</p>`;
      const rows = lib('lib/host/rv32wasm.js').profile(vm.counts, R.img.funcs, b64bytes(R.img.text).length);
      const execN = vm.execCounts ? vm.execCounts.reduce((a, b) => a + b, 0) : 0;
      if (execN) rows.push({ name: '(translated code)', steps: execN });
      rows.sort((a, b) => b.steps - a.steps);
      R.last = { key: keyOf(R.img), engine, program: name, counts: Uint32Array.from(vm.counts), steps: vm.steps };
      const top = rows.slice(0, 14), max = top[0] ? top[0].steps : 1;
      prof.innerHTML = `<h3 class="subhd">Where the instructions went, by function</h3><p class="note padded">A function's name opens its C, each line with the instructions it retired.</p><table class="rt"><thead><tr><th>function</th><th></th><th class="num">instructions</th><th class="num">share</th></tr></thead><tbody>${top.map((r) => `<tr><td class="nm">${r.name.startsWith('(') ? esc(r.name) : `<button class="link mono" data-fn="${esc(r.name)}">${esc(r.name)}</button>`}</td><td class="barc"><div class="meter"><i style="width:${(100 * r.steps / max).toFixed(1)}%"></i></div></td><td class="num">${fmtN(r.steps)}</td><td class="num">${(100 * r.steps / vm.steps).toFixed(1)}%</td></tr>`).join('')}</tbody></table>${rows.length > 14 ? `<p class="note">and ${rows.length - 14} more functions</p>` : ''}`;
      if (!$('.srcpane', v.el).hidden) showSource();
    }
    // ---------------------------------------------------------------- stepping
    const REG = () => lib('lib/host/rv32wasm.js').REG;
    async function load() {
      if (R.busy) return;
      try { await ready(); prepare(eng.value, prog.value); } catch (err) { nums.innerHTML = `<div class="fail padded"><b>It did not load.</b> ${esc(err.message)}</div>`; return; }
      R.stepping = true; R.stepAt = null; $('.stepper', v.el).hidden = false; prof.innerHTML = '';
      $('.stepsrc', v.el).innerHTML = '<p class="note padded">Making the C…</p>';
      try { await sourceFor(R.img.engine, R.prog.name); } catch (err) { $('.stepsrc', v.el).innerHTML = `<p class="note padded">No C here: ${esc(err.message)}</p>`; }
      nums.innerHTML = '';
      $('#r-state', v.el).textContent = `${eng.value} on ${prog.value}, loaded at run()`;
      drawStep();
      bodyTo($('.stepper', v.el));
    }
    const word = (pc) => {
      const im = R.img, ex = im.exec;
      if (ex && pc >= ex.base && pc < ex.base + ex.size) { const m = R.vm.memory; return (m[pc] | (m[pc + 1] << 8) | (m[pc + 2] << 16) | (m[pc + 3] << 24)) >>> 0; }
      const t = R.textBytes || (R.textBytes = b64bytes(im.text));
      return pc >= 0 && pc + 3 < t.length ? (t[pc] | (t[pc + 1] << 8) | (t[pc + 2] << 16) | (t[pc + 3] << 24)) >>> 0 : null;
    };
    const fnAt = (pc) => { let best = null; for (const [n, a] of Object.entries(R.img.funcs)) if (a <= pc && (!best || a > best[1])) best = [n, a]; return best ? `${best[0]}+${pc - best[1]}` : hex(pc, 8); };
    function drawStep() {
      R.textBytes = null;
      const vm = R.vm, pc = vm.pc, { disasm } = lib('lib/host/rv32wasm.js');
      const counts = vm.counts, rows = [], narrow = $('.stepgrid', v.el).clientWidth < 760;
      // stacked, the disassembly and the C share the height: fewer rows of each
      for (let a = pc - (narrow ? 12 : 24); a <= pc + (narrow ? 20 : 44); a += 4) {
        const w = word(a); if (w === null) continue;
        const n = counts && a >= 0 && a < counts.length * 4 ? counts[a >>> 2] : '';
        rows.push(`<div class="dl${a === pc ? ' at' : ''}"><span class="ad">${hex(a, 6)}</span><span class="cn">${n === '' ? '' : fmtN(n)}</span><span class="ins">${esc(disasm(w, a))}</span></div>`);
      }
      $('.disasm', v.el).innerHTML = rows.join('');
      $('#r-at', v.el).textContent = `${fmtN(vm.steps)} retired · in ${fnAt(pc)}`;
      const r = vm.regs, names = REG();
      $('#r-regs', v.el).innerHTML = names.map((n, i) => `<dt>${n}</dt><dd>${hex(r[i], 8)}</dd>`).join('');
      drawStepSrc(pc);
      if (vm.status !== 'running') { $('#r-at', v.el).textContent += ` · ${vm.status}`; if (vm.status === 'done') show(eng.value, prog.value, 0); }
    }
    $('.stepper', v.el).onclick = async (e) => {
      const b = e.target.closest('[data-n]'); if (!b || !R.stepping) return;
      const n = b.dataset.n, vm = R.vm;
      if (n === 'end') { while (vm.run(3e7) === 'running') await sleep(0); }
      else if (n === 'ret') { const ra = vm.regs[1]; vm.breakAt(ra); vm.run(1e9); }
      else vm.run(+n);
      drawStep();
    };
    $('#r-run', v.el).onclick = runAll;
    $('#r-load', v.el).onclick = load;
    $('#r-src', v.el).onclick = () => showSource(null, true);
    v.el.addEventListener('click', (e) => {
      const o = e.target.closest('[data-open]'); if (o) { lab.open('code', { path: o.dataset.open }); return; }
      const f = e.target.closest('[data-fn]'); if (f) { showSource(f.dataset.fn, true); return; }
      const l = e.target.closest('[data-goto]'); if (l) { const [fi, ln] = l.dataset.goto.split(':').map(Number); showSource({ file: fi, line: ln }, true); }
    });
    // ---------------------------------------------------------------- the C
    const S = () => lib('tools/wb/sources.js');
    const anyRom = (e) => S().RUNS_ANY.includes(e);
    const srcKey = (e, p) => (anyRom(e) ? e : `${e}/${p}`);
    const keyOf = (im) => (im.program ? `${im.engine}/${im.program}` : im.engine);
    // the C (and assembly) of an engine on a program, its definitions, and its line table if an image was built
    async function sourceFor(engine, name) {
      await ready();
      const k = srcKey(engine, name);
      if (R.src.has(k)) return R.src.get(k);
      const im = imagesOf(engine).find((x) => x.program === null || x.program === name) || null;
      const rom = anyRom(engine) ? null : R.imgs.programs[name] ? b64bytes(R.imgs.programs[name].rom) : romOf(name).rom;
      const raw = S().sourceOf(engine, rom, { table: R.imgs.stencilTable });
      const files = raw.files.map((f) => {
        const text = f.kind === 'c' ? S().shorten(f.text) : f.text, lines = text.split('\n');
        return { name: f.name, kind: f.kind, about: f.about, cut: f.text.length - text.length, text, lines, defs: S().defs(text, f.kind) };
      });
      const at = new Map();
      files.forEach((f, i) => { for (const d of f.defs) if (!at.has(d.name)) at.set(d.name, { file: i, ...d }); });
      let table = null;
      if (im) { if (!R.lines) R.lines = await DATA.getLines(); const flat = R.lines[keyOf(im)]; if (flat) table = decodeLines(flat); }
      const out = { key: k, engine, program: anyRom(engine) ? null : name, img: im, files, at, table };
      R.src.set(k, out);
      return out;
    }
    function decodeLines(flat) {
      const n = flat.length / 3, A = new Uint32Array(n), L = new Int32Array(n), F = new Int8Array(n);
      let a = 0, l = 0;
      for (let i = 0; i < n; i++) { F[i] = flat[3 * i]; a += flat[3 * i + 1] * 4; l += flat[3 * i + 2]; A[i] = a; L[i] = l; }
      return { A, L, F };
    }
    // the row of the line table an address falls in: { file, line }, line 0 for code with no line
    // near: for an instruction with no line of its own, the line of the nearest instruction before it that has one
    function lineAt(t, pc, near = false) {
      let lo = 0, hi = t.A.length - 1, r = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (t.A[m] <= pc) { r = m; lo = m + 1; } else hi = m - 1; }
      if (r < 0) return null;
      if (near && (!t.L[r] || t.F[r] < 0)) { for (let q = r - 1; q >= 0 && q > r - 64; q--) if (t.L[q] && t.F[q] >= 0) return { file: t.F[q], line: t.L[q], near: true }; }
      return { file: t.F[r], line: t.L[r], near: false };
    }
    // the instructions each line retired, from a run's counts per word: perLine[file][line]
    function perLine(src, counts) {
      const t = src.table, out = src.files.map((f) => new Float64Array(f.lines.length + 1));
      for (let i = 0; i < t.A.length; i++) {
        const f = t.F[i], l = t.L[i]; if (f < 0 || f >= out.length || !l) continue;
        const end = i + 1 < t.A.length ? t.A[i + 1] : counts.length * 4;
        let n = 0; for (let w = t.A[i] >>> 2; w < end >>> 2 && w < counts.length; w++) n += counts[w];
        out[f][l] += n;
      }
      return out;
    }
    // the defined function an address is in, by the image's symbols
    function cfnAt(src, pc) {
      let best = null;
      if (src.img) for (const [n, a] of Object.entries(src.img.funcs)) if (a <= pc && src.at.has(n) && (!best || a > best[1])) best = [n, a];
      return best ? best[0] : null;
    }
    const cfnOf = (src, name) => (src.at.has(name) ? name : src.img && src.img.funcs[name] !== undefined ? cfnAt(src, src.img.funcs[name]) : null);
    const runOf = (src) => (R.last && src.img && R.last.key === keyOf(src.img) && src.table ? R.last : null);

    // where: a function's name, { file, line }, or null; jump: bring the pane into view
    async function showSource(where = null, jump = false) {
      const pane = $('.srcpane', v.el);
      pane.hidden = false;
      if (!R.imgs) { pane.innerHTML = '<p class="note padded">Loading the engines…</p>'; await ready(); }
      const engine = eng.value, name = prog.value, k = srcKey(engine, name), token = R.srcToken = (R.srcToken || 0) + 1;
      if (!R.shown || R.shown.src.key !== k) {
        pane.innerHTML = `<p class="note padded">Making the C of ${esc(engine)}${anyRom(engine) ? '' : ` for ${esc(name)}`}…</p>`;
        if (jump) bodyTo(pane);
        await sleep(20);
        let src;
        try { src = await sourceFor(engine, name); } catch (err) { if (token === R.srcToken) pane.innerHTML = `<div class="fail padded"><b>The C was not made.</b> ${esc(err.message)}</div>`; return; }
        if (token !== R.srcToken) return;   // another engine or program was chosen meanwhile
        R.shown = { src, file: 0, run: null };
      }
      const run = runOf(R.shown.src);
      if (!pane.firstElementChild || !pane.querySelector('.ccode') || R.shown.run !== run) { R.shown.run = run; R.shown.counts = run ? perLine(R.shown.src, run.counts) : null; drawPane(); }
      if (where) goTo(where);
      if (jump) bodyTo(where ? $('.srccode', pane) || pane : pane);
    }
    const bodyTo = (elm) => { const body = $('.rbody', v.el); body.scrollTop = Math.max(0, elm.offsetTop - 6); };
    function drawPane() {
      const pane = $('.srcpane', v.el), { src, file, run, counts } = R.shown, f = src.files[file];
      const built = src.img ? `, into ${fmtN(src.img.textBytes)} bytes of RV32 code` : '. No image of it is built here, and the page has no C compiler, so it does not run here';
      const pl = counts ? counts[file] : null;
      let hot = '';
      if (pl) {
        const tops = []; for (let l = 1; l < pl.length; l++) if (pl[l]) tops.push([l, pl[l]]);
        tops.sort((a, b) => b[1] - a[1]);
        const all = counts.reduce((a, c) => a + c.reduce((x, y) => x + y, 0), 0);
        hot = `<div class="hotlines"><h3 class="subhd">The busiest lines${src.files.length > 1 ? ` of ${esc(f.name)}` : ''}</h3><p class="note">${esc(run.engine)} on ${esc(run.program)}: ${fmtN(run.steps)} RV32 instructions, ${fmtN(all)} of them from lines of the source${run.steps - all > 0 ? `; the rest from code with no line, or ${src.engine === 'jit' ? 'translated at run time' : 'not in these files'}` : ''}.</p>
          <table class="rt"><tbody>${tops.slice(0, 8).map(([l, n]) => `<tr><td class="num"><button class="link mono" data-goto="${file}:${l}">${l}</button></td><td class="num">${fmtN(n)}</td><td class="num">${(100 * n / run.steps).toFixed(1)}%</td><td class="mono clip">${esc(f.lines[l - 1].trim().slice(0, 140))}</td></tr>`).join('')}</tbody></table></div>`;
      }
      const max = pl ? Math.max(1, ...pl) : 1;
      const hl = highlight(f.text, f.kind);
      let html = '';
      for (let i = 0; i < hl.length; i += 200) {
        const n = Math.min(200, hl.length - i);
        html += `<div class="schunk" style="contain-intrinsic-size: auto ${n * 19}px">`;
        for (let j = i; j < i + n; j++) {
          const c = pl ? pl[j + 1] : 0;
          html += `<div class="sl" data-l="${j + 1}"><i>${j + 1}</i>${pl ? `<b${c ? ` style="--h:${(c / max).toFixed(3)}"` : ''}>${c ? fmtN(c) : ''}</b>` : ''}<span>${hl[j] || ' '}</span></div>`;
        }
        html += '</div>';
      }
      pane.innerHTML = `<div class="toolbar sub"><b>Source</b>${src.files.length > 1 ? `<span class="seg sfiles">${src.files.map((x, i) => `<button class="${i === file ? 'on' : ''}" data-file="${i}">${esc(x.name)}</button>`).join('')}</span>` : `<span class="lbl mono">${esc(f.name)}</span>`}
          <select class="fnsel" aria-label="Go to a function"><option value="">Go to ${f.kind === 'asm' ? 'a label' : 'a function'}…</option>${f.defs.map((d) => `<option value="${esc(d.name)}">${esc(d.name)}</option>`).join('')}</select>
          <span class="sp"></span><span class="lbl">${fmtN(f.lines.length)} lines · ${fmtN(f.defs.length)} ${f.kind === 'asm' ? 'labels' : 'functions'}</span></div>
        <p class="note srcabout">${esc(f.about)}${file === 0 ? esc(built) : ''}.${f.cut > 0 ? ' Long data tables (the ROM, the stencils\' code) are cut short here, to their first values.' : ''}${src.table ? ` The compiler's line table ties each RV32 instruction to its line${pl ? ', and the second column counts the instructions each line retired in the last run' : ': Run to count the instructions each line retires, or Step through to follow them'}.` : ''} <button class="link" data-open="tools/wb/sources.js">How the C is made</button></p>
        ${hot}<div class="srccode" tabindex="0"><div class="ccode${pl ? ' counts' : ''}">${html}</div></div>`;
      $('.fnsel', pane).onchange = (e) => { if (e.target.value) goTo(e.target.value); };
      const seg = $('.sfiles', pane); if (seg) seg.onclick = (e) => { const b = e.target.closest('[data-file]'); if (b) { R.shown.file = +b.dataset.file; drawPane(); } };
      markStep();
    }
    // show a function, or a line, in the pane: highlighted, and scrolled to
    function goTo(where) {
      const { src } = R.shown;
      let file, a, b;
      if (typeof where === 'string') {
        const name = cfnOf(src, where), d = name && src.at.get(name);
        if (!d) { toast(`No C function for ${where} here`); return; }
        file = d.file; [a, b] = S().extent(src.files[file].lines, d, src.files[file].kind);
      } else { file = where.file; a = b = where.line; }
      if (file !== R.shown.file) { R.shown.file = file; drawPane(); }
      const box = $('.srccode', v.el);
      $$('.sl.hi', box).forEach((x) => x.classList.remove('hi'));
      for (let l = a; l <= b && l - a < 4000; l++) { const e = box.querySelector(`[data-l="${l}"]`); if (e) e.classList.add('hi'); }
      // every line is 19 pixels high, so a line's place is known without laying out the chunks above it
      box.scrollTop = Math.max(0, (a - 3) * 19);
      if (typeof where === 'string') { const sel = $('.fnsel', v.el); const name = cfnOf(src, where); if (sel && [...sel.options].some((o) => o.value === name)) sel.value = name; }
    }
    // the line the stepper is at, in the pane, if the pane shows the stepped image
    function markStep() {
      const box = $('.srccode', v.el); if (!box) return;
      $$('.sl.at', box).forEach((x) => x.classList.remove('at', 'near'));
      const at = R.stepAt;
      if (!at || !R.shown || at.key !== R.shown.src.key || at.file !== R.shown.file) return;
      const e = box.querySelector(`[data-l="${at.line}"]`); if (e) e.classList.add('at', ...(at.near ? ['near'] : []));
    }
    // the C beside the disassembly: the lines around the one this instruction came from
    function drawStepSrc(pc) {
      const box = $('.stepsrc', v.el), src = R.src.get(srcKey(R.img.engine, R.prog.name));
      if (!src) return;
      const ex = R.img.exec;
      if (ex && pc >= ex.base && pc < ex.base + ex.size) {
        R.stepAt = null;
        box.innerHTML = `<div class="sshead"><b>Translated code</b></div><p class="note padded">The JIT wrote this code at run time, copying stencils and patching their holes, so no line of jit.c made it. Each stencil is a function of stencils.c, compiled by clang. <button class="link" data-goto="1:1">stencils.c</button></p>`;
        markStep(); return;
      }
      const fn = cfnAt(src, pc), at = src.table ? lineAt(src.table, pc, true) : null;
      if (!at || at.file < 0 || !at.line) {
        R.stepAt = null;
        box.innerHTML = `<div class="sshead"><b>${fn ? esc(fn) : 'No function'}</b>${fn ? `<span class="sp"></span><button class="link" data-fn="${esc(fn)}">In the whole file</button>` : ''}</div><p class="note padded">${src.table ? 'This instruction has no line in the C: clang made it for the function as a whole, such as saving and restoring registers.' : 'There is no line table here.'}</p>`;
        markStep(); return;
      }
      R.stepAt = { key: src.key, file: at.file, line: at.line, near: at.near };
      const narrow = $('.stepgrid', v.el).clientWidth < 760;
      const f = src.files[at.file], a = Math.max(1, at.line - (narrow ? 3 : 7)), b = Math.min(f.lines.length, at.line + (narrow ? 5 : 11));
      const hl = highlight(f.lines.slice(a - 1, b).join('\n'), f.kind);
      box.innerHTML = `<div class="sshead"><b>${fn ? esc(fn) : ''}</b><span class="lbl mono">${esc(f.name)}:${at.line}</span><span class="sp"></span><button class="link" data-goto="${at.file}:${at.line}">In the whole file</button></div>${at.near ? '<p class="note nearnote">This instruction has no line of its own. The line marked is the last one before it that has.</p>' : ''}
        <div class="ccode"><div>${hl.map((h, i) => `<div class="sl${a + i === at.line ? (at.near ? ' at near' : ' at') : ''}"><i>${a + i}</i><span>${h || ' '}</span></div>`).join('')}</div></div>`;
      markStep();
    }
    bus.on('files', (p) => { if (R.imgs && p && p.startsWith('asm/')) drawProgs(); });
    v.show = (arg) => { ready().then(() => { if (arg && arg.engine) { eng.value = arg.engine; drawProgs(); } if (arg && arg.program) prog.value = arg.program; if (arg && arg.source) showSource(typeof arg.source === 'string' ? arg.source : null, true); }).catch((err) => { nums.innerHTML = `<div class="fail padded"><b>The engines did not load.</b> ${esc(err.message)}</div>`; }); };
    lab.rv32 = {
      engines: async () => { await ready(); return R.imgs.images.map((x) => ({ engine: x.engine, chapter: x.chapter, program: x.program || 'any', codeBytes: x.textBytes })); },
      // run an engine on a program here, without the view: { steps, mcycles, perMcycle, the book's, result, agrees }
      run: async (engine, name) => {
        await ready(); prepare(engine, name);
        const t0 = performance.now(); let s;
        while ((s = R.vm.run(3e7)) === 'running') await sleep(0);
        if (s !== 'done') throw new Error(s);
        const d = verdict();
        return { engine, program: name, steps: R.vm.steps, mcycles: d.mc, perMcycle: +(R.vm.steps / d.mc).toFixed(2), book: (R.imgs.measured[name] || {})[engine], result: d.value, expected: d.expected, agrees: d.same && d.ramSame, ms: Math.round(performance.now() - t0) };
      },
      load: async (engine, name) => { await ready(); prepare(engine, name); return { pc: hex(R.vm.pc, 8) }; },
      step: (n = 1) => { R.vm.run(n); const { disasm } = lib('lib/host/rv32wasm.js'); return { status: R.vm.status, steps: R.vm.steps, pc: hex(R.vm.pc, 8), in: fnAt(R.vm.pc), next: disasm(word(R.vm.pc) || 0, R.vm.pc) }; },
      vm: () => R.vm,
      // the C an engine was compiled from: its files and, after a run of that image, its busiest lines; with fn, the
      // text of one function (or assembly label). For static, any program: the page makes the C, without compiling it.
      source: async (engine, name = 'sieve', fn = null) => {
        const src = await sourceFor(engine, name);
        if (fn) {
          const n = cfnOf(src, fn), d = n && src.at.get(n); if (!d) throw new Error(`no function ${fn} in the C of ${engine}`);
          const f = src.files[d.file], [a, b] = S().extent(f.lines, d, f.kind);
          return { file: f.name, lines: [a, b], text: f.lines.slice(a - 1, b).join('\n') };
        }
        const run = runOf(src), out = { files: src.files.map((f) => ({ name: f.name, about: f.about, lines: f.lines.length, functions: f.defs.length })), image: src.img ? `${fmtN(src.img.textBytes)} bytes of RV32 code` : 'none: not compiled here' };
        if (run) {
          const pl = perLine(src, run.counts), tops = [];
          pl.forEach((c, fi) => { for (let l = 1; l < c.length; l++) if (c[l]) tops.push({ file: src.files[fi].name, line: l, instructions: c[l], text: src.files[fi].lines[l - 1].trim().slice(0, 160) }); });
          tops.sort((a, b) => b.instructions - a.instructions);
          out.busiest = { run: `${run.engine} on ${run.program}`, lines: tops.slice(0, 10) };
        }
        return out;
      },
      // the line of C the stepper is at
      line: async () => { if (!R.img) throw new Error('nothing loaded: lab.rv32.load(engine, program) first'); const src = await sourceFor(R.img.engine, R.prog.name); const at = src && src.table ? lineAt(src.table, R.vm.pc) : null; return at && at.line >= 1 && at.file >= 0 ? { file: src.files[at.file].name, line: at.line, text: src.files[at.file].lines[at.line - 1], in: cfnAt(src, R.vm.pc) } : { file: null, line: 0, in: cfnAt(src, R.vm.pc) }; },
    };
    return v;
  },
};
