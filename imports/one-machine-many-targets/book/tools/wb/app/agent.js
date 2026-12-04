// agent.js: the Agent view, after the Form Skate Agent system. The agent works through one tool, eval, which runs
// JavaScript in this page with the lab API in scope. Each step shows its code, its time and its result; the files
// are kept before each step, so a step that changed them can be reverted. Mode decides how much the viewer
// approves: Auto runs each step, Ask waits for Run this step, Read-only makes every change to a file throw.
const LAB_REFERENCE = `The lab API (in scope in eval, and in the playgrounds under scratch/):
files   lab.files.list(prefix) -> paths · read(path) -> text · write(path, text) · edit(path, oldText, newText): oldText must occur once
        grep(pattern, prefix) -> [{path, line, text}] · revert(path) · edited() -> paths changed in this browser
modules lab.require(path) -> a project module as the files now stand (CommonJS; 'book:gb/machine' aliases work) · lab.reload()
screen  lab.gb.programs() · play(name or 'asm/x.asm') · load(rom, name) · assemble(source, banks) -> {rom, labels, listing}
        run() · pause() · reset() · frames(n): advance n frames now · press(key, down) · tap(key, frames)
        keys: right left up down a b select start · frame() -> 160x144 shades 0-3 · ascii() -> the screen as text
        machine() -> the running FullMachine (st: CPU registers, wram, vram, oam, stats, ppu, t in T-cycles) · status()
        set({engine: 'blocks'|'step', level: 'cycle-exact'|'instruction-exact'|'frame-exact'})
rv32    await lab.rv32.engines() · await run(engine, program) -> {steps, mcycles, perMcycle, book, result, expected, agrees, ms}
        engines: eval templates predecoded jit (any program); blocks ir-opt ir-sel (sieve crc banks); static (the six)
        programs: sieve crc banks smc cold disc, or any asm/ file that halts · await load(engine, program) · step(n) · vm()
        await source(engine, program) -> the C it was compiled from: files, and after a run of it the busiest C lines
        await source(engine, program, fn) -> one function's C · await line() -> the C line the stepper is at
        static makes C for any program (snake, breakout, yours) though only the book's six are compiled
        lab.open('rv32', {engine, program, source: fn}) shows the C to the person
engines await lab.engines.compare(program): every engine on one program, also shown in the Engines view
traces  lab.trace.record(true) · events(n, filter) -> the last n bus events of the Screen's machine · clear()
book    lab.open('book', {ch: '3', sec: '3-4'}) · lab.open(view, arg): views book code screen rv32 engines traces agent
code    lab.code.open(path, line) · await lab.code.run(path): a playground runs here; another script runs in a worker
other   log(...) prints into the step's result · sleep(ms) · yaml(value) · hex(value, digits)
Write the body of an async function; return a value to see it. Keep results small: slice arrays, pick fields.`;
LAB_DOC.push(LAB_REFERENCE);

const AGENT_INSTRUCTIONS = `You are the agent in the workbench of "One Machine, Many Targets", a book about running Game Boy programs on other machines by compiling them. The workbench holds the whole project: the book's chapters (chapters/), its library (lib/: the SM83 specification in sem, the specializer, the IR, the hosts, the static recompiler, Chapter 8's targets), its tools and checks, the Game Boy machine with two games (asm/snake.asm, asm/breakout.asm), and the book's RV32 engines, which run here in a WebAssembly RV32 interpreter.

You have one tool, eval: it runs JavaScript in the page with the lab API in scope (described below). How to work:
- Look before changing: lab.files.grep, lab.files.read, lab.gb.status(), lab.gb.machine().st.
- Change files with lab.files.edit on exact, unique text; the viewer's copy changes, and every view uses it.
- Check by running: play the program, step frames, read RAM, run the engines, and report the numbers the run returned.
- Say where a number came from: a run in this page, the book's measured figure, or the source.
- Answer in a few short paragraphs of Markdown, naming files and lines. Link with lab: links the viewer can click:
  [lib/gb/machine.js](lab:file?path=lib/gb/machine.js&line=40), [the Screen](lab:open?view=screen), [§3.4](lab:book?ch=3&sec=3-4).
- Plain words, no exclamation marks, no emoji. Numbers with units.`;

VIEWS.agent = {
  title: 'Agent', about: 'Claude, working through the lab API',
  make() {
    const v = { el: el(`<div class="agent-panel">
      <div class="threads"></div>
      <div class="agent-set"><span class="ctl-l">Mode</span><div class="seg sm" id="a-mode" role="group" aria-label="Mode"><button data-m="auto">Auto</button><button data-m="ask">Ask</button><button data-m="ro">Read-only</button></div>
        <span class="ctl-l">Model</span><div class="seg sm" id="a-model" role="group" aria-label="Model"><button data-t="quick">Fast</button><button data-t="default">Balanced</button><button data-t="complex">Deep</button></div></div>
      <div class="agent-off" hidden><b>Claude is not available here.</b><span class="why">This view of the page cannot ask Claude, or the request was not allowed. The rest of the workbench works without it.</span></div>
      <div class="agent-log"></div>
      <div class="composer"><textarea placeholder="Ask the agent to look, change or run something" aria-label="Message"></textarea>
        <div class="row"><span class="meta">The agent runs JavaScript here, with the lab API. ⌘↵ sends.</span><button class="btn danger" id="a-stop" hidden>Stop</button><button class="btn primary" id="a-send">Send</button></div></div></div>`) };
    const logEl = $('.agent-log', v.el), ta = $('textarea', v.el);
    const A = { sample: undefined, mode: store.get('agent-mode', 'auto'), tier: store.get('agent-tier', 'default'), threads: store.get('threads', null) || [{ id: 1, title: 'New thread', turns: [] }], cur: 0, busy: false, abort: null };
    A.cur = Math.min(store.get('thread', 0), A.threads.length - 1);
    const saveThreads = () => store.set('threads', A.threads.map((t) => ({ ...t, turns: t.turns.slice(-30) })));
    const segs = () => {
      $$('#a-mode button', v.el).forEach((b) => b.setAttribute('aria-pressed', b.dataset.m === A.mode));
      $$('#a-model button', v.el).forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === A.tier));
    };
    $('#a-mode', v.el).onclick = (e) => { const b = e.target.closest('[data-m]'); if (b) { A.mode = b.dataset.m; store.set('agent-mode', A.mode); segs(); } };
    $('#a-model', v.el).onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) { A.tier = b.dataset.t; store.set('agent-tier', A.tier); segs(); } };
    segs();
    // ---------------------------------------------------------------- threads
    const drawThreads = () => {
      $('.threads', v.el).innerHTML = A.threads.map((t, i) => `<span class="th${i === A.cur ? ' on' : ''}"><button data-th="${i}">${esc(t.title)}</button>${A.threads.length > 1 ? `<button class="x" data-tx="${i}" aria-label="Close thread">×</button>` : ''}</span>`).join('') + '<button class="new" id="a-new">+ New</button>';
    };
    $('.threads', v.el).onclick = (e) => {
      if (A.busy) return;
      const t = e.target.closest('[data-th]'), x = e.target.closest('[data-tx]');
      if (e.target.id === 'a-new') { A.threads.push({ id: Date.now(), title: 'New thread', turns: [] }); A.cur = A.threads.length - 1; }
      else if (x) { A.threads.splice(+x.dataset.tx, 1); A.cur = Math.min(A.cur, A.threads.length - 1); }
      else if (t) A.cur = +t.dataset.th;
      store.set('thread', A.cur); saveThreads(); drawThreads(); drawLog();
    };
    // ---------------------------------------------------------------- the log
    const md = (text) => {
      if (window.KilnMD) { try { return window.KilnMD.makeRenderer({ tex: (s) => `<code>${esc(s)}</code>`, lab: (href, t) => `<a href="#" class="lablink" data-lab="${esc(href)}">${t}</a>` }).render(text).html; } catch (e) { /* plain text below */ } }
      return `<p>${esc(text).replace(/\n\n/g, '</p><p>')}</p>`;
    };
    const stepEl = (s) => {
      const d = el(`<details class="tool ${s.state || ''}"${s.state === 'ask' ? ' open' : ''}><summary><span class="dot"></span><span class="nm">eval</span><span class="first"></span><span class="ms"></span></summary><div class="tb"><pre class="src"></pre><pre class="res"></pre><div class="row"></div></div></details>`);
      const draw = () => {
        d.className = `tool ${s.state || ''}`;
        $('.first', d).textContent = (s.code.split('\n').find((l) => l.trim() && !l.trim().startsWith('//')) || '').trim();
        $('.ms', d).textContent = s.state === 'ask' ? 'waiting for you' : s.state === 'run' ? 'running' : s.ms !== undefined ? `${fmtN(s.ms)} ms` : '';
        $('pre.src', d).innerHTML = highlight(s.code, 'js').join('\n');
        const res = $('pre.res', d); res.textContent = s.result || ''; res.hidden = !s.result; res.classList.toggle('bad', s.state === 'err');
        const row = $('.row', d); row.innerHTML = '';
        if (s.state === 'ask') { row.append(el('<button class="btn sm primary" data-a="yes">Run this step</button>'), el('<button class="btn sm" data-a="no">Decline</button>')); }
        if (s.changed && s.state !== 'reverted' && s.snapshot) row.append(el('<button class="link" data-a="revert">revert files to before this step</button>'));
        if (s.state === 'reverted') row.append(el('<span class="dim">the files are as they were before this step</span>'));
      };
      d.addEventListener('click', (e) => {
        const b = e.target.closest('[data-a]'); if (!b) return;
        if (b.dataset.a === 'revert') { files.restore(s.snapshot); s.state = 'reverted'; draw(); saveThreads(); toast('The files are as they were before that step.'); }
        else if (s.decide) s.decide(b.dataset.a === 'yes');
      });
      s.redraw = draw; draw();
      return d;
    };
    const drawLog = () => {
      const t = A.threads[A.cur];
      logEl.innerHTML = '';
      if (!t.turns.length) {
        logEl.innerHTML = `<div class="agent-empty"><p>The agent reads and changes the project's files, plays programs on the Screen, runs the RV32 engines and reports what it measured. Every step is shown, and a step that changed files can be reverted.</p><div class="sugg">${['Run every engine on crc and tell me which is cheapest, and why', 'Make the snake start four cells long, and play it to check', 'Step the JIT on sieve until it translates its first block', 'Which bus registers does Breakout touch in one frame?'].map((s) => `<button>${esc(s)}</button>`).join('')}</div></div>`;
        $$('.sugg button', logEl).forEach((b) => { b.onclick = () => { ta.value = b.textContent; send(); }; });
        return;
      }
      for (const turn of t.turns) {
        const u = el('<div class="msg user"><div class="who">You</div><div class="body"></div></div>'); $('.body', u).textContent = turn.user; logEl.appendChild(u);
        const a = el(`<div class="msg agent${turn.error ? ' error' : ''}"><div class="who">${turn.error ? 'Agent · failed' : 'Agent'}</div></div>`);
        for (const s of turn.steps) a.appendChild(stepEl(s));
        if (turn.pending) a.appendChild(el(`<div class="thinking">${turn.steps.length ? 'Working' : 'Thinking'}</div>`));
        if (turn.answer) a.appendChild(el(`<div class="md doc-inline">${md(turn.answer)}</div>`));
        if (turn.error) a.appendChild(el(`<p class="note">${esc(turn.error)}</p>`));
        logEl.appendChild(a);
      }
      logEl.scrollTop = logEl.scrollHeight;
    };
    logEl.addEventListener('click', (e) => {
      const a = e.target.closest('a.lablink'); if (!a) return;
      e.preventDefault();
      const href = a.dataset.lab || '', q = new URLSearchParams(href.split('?')[1] || '');
      if (href.startsWith('lab:file')) lab.open('code', { path: q.get('path'), line: +q.get('line') || 0 });
      else if (href.startsWith('lab:open')) lab.open(q.get('view'));
      else if (href.startsWith('lab:book')) lab.open('book', { ch: q.get('ch'), sec: q.get('sec') });
    });
    // ---------------------------------------------------------------- one step of the eval tool
    async function evalStep(code, turn) {
      const s = { code, state: A.mode === 'ask' ? 'ask' : 'run' };
      turn.steps.push(s); drawLog();
      if (A.mode === 'ask') {
        const ok = await new Promise((res) => { s.decide = res; });
        s.decide = null;
        if (!ok) { s.state = 'err'; s.result = 'The viewer declined this step.'; s.redraw(); return 'The viewer declined to run this step. Ask what they want instead, or try another way.'; }
        s.state = 'run'; s.redraw();
      }
      s.snapshot = files.snapshot();
      const before = JSON.stringify(s.snapshot), out = [], t0 = performance.now();
      const con = { log: (...a) => out.push(a.map((x) => (typeof x === 'string' ? x : yamlText(x))).join(' ')) };
      con.warn = con.log; con.error = con.log; con.info = con.log;
      const ro = A.mode === 'ro';
      const guard = (f) => (...a) => { if (ro) throw new Error('Read-only mode: files cannot be changed'); return f(...a); };
      const scope = { ...lab, files: { ...lab.files, write: guard(lab.files.write), edit: guard(lab.files.edit), revert: guard(lab.files.revert) } };
      let result, bad = false;
      try {
        const fn = new Function('lab', 'log', 'console', 'sleep', 'yaml', 'hex', 'require', `return (async () => {\n${code}\n})();`);
        result = await Promise.race([fn(scope, con.log, con, sleep, yamlText, hex, lab.require), sleep(25000).then(() => { throw new Error('the step took more than 25 s and was abandoned (its work may go on)'); })]);
      } catch (err) { bad = true; result = `error: ${err && err.message ? err.message : err}`; }
      s.ms = performance.now() - t0;
      let text = (out.length ? out.join('\n') + '\n' : '') + (bad ? result : result === undefined ? (out.length ? '' : 'undefined') : yamlText(result));
      if (text.length > 9000) text = text.slice(0, 9000) + `\n… cut at 9,000 characters of ${text.length}: return less (slice arrays, pick fields)`;
      s.result = text; s.state = bad ? 'err' : 'done';
      s.changed = JSON.stringify(files.snapshot()) !== before;
      if (!s.changed) s.snapshot = null;
      s.redraw(); saveThreads();
      return text || 'done';
    }
    // ---------------------------------------------------------------- a turn
    const context = () => {
      const code = DOCK.views.get('code'), gb = lab.gb ? lab.gb.status() : null;
      return `[context]\nopen views: ${[...DOCK.shown].join(', ')}\nscreen: ${gb ? `${gb.title}, ${gb.running ? 'running' : gb.halted ? 'halted' : 'paused'}, ${gb.seconds} s, PC ${gb.pc}, engine ${gb.engine}, ${gb.level}` : 'not started'}\ncode: ${code && code.path ? code.path : 'no file open'}\nfiles changed in this browser: ${Object.keys(files.edits).join(', ') || 'none'}\nmode: ${A.mode === 'ro' ? 'read-only (writes throw)' : A.mode}`;
    };
    async function send() {
      const text = ta.value.trim();
      if (!text || A.busy) return;
      if (A.sample === undefined) A.sample = await claude_use('sample');
      if (!A.sample) { off(); return; }
      const t = A.threads[A.cur];
      if (t.title === 'New thread') { t.title = text.slice(0, 28) + (text.length > 28 ? '…' : ''); drawThreads(); }
      const turn = { user: text, steps: [], pending: true };
      t.turns.push(turn); ta.value = ''; A.busy = true; busy(true); drawLog();
      // instructions and the reference ride on the first message; earlier steps go back as one line each
      const msgs = [];
      t.turns.slice(0, -1).forEach((x, i) => {
        msgs.push({ role: 'user', content: (i === 0 ? `${AGENT_INSTRUCTIONS}\n\n${LAB_REFERENCE}\n\n` : '') + x.user });
        msgs.push({ role: 'assistant', content: `${x.steps.map((s) => `[eval, ${s.state === 'err' ? 'failed' : 'ran'}: ${(s.code.split('\n').find((l) => l.trim()) || '').trim().slice(0, 100)}]`).join('\n')}\n${x.answer || x.error || ''}`.trim() || '(no answer)' });
      });
      msgs.push({ role: 'user', content: (msgs.length ? '' : `${AGENT_INSTRUCTIONS}\n\n${LAB_REFERENCE}\n\n`) + `${context()}\n\n${text}` });
      A.abort = new AbortController();
      const tools = [{ name: 'eval', description: 'Run JavaScript in the workbench page: the body of an async function, with lab, log, sleep, yaml, hex in scope. Returns what it logged and what it returned, as YAML text.', inputSchema: { type: 'object', properties: { code: { type: 'string', description: 'the body of an async function' } }, required: ['code'] }, execute: async ({ code }) => evalStep(code, turn) }];
      try {
        const r = await A.sample(msgs, { tools, modelTier: A.tier, signal: A.abort.signal, cache: false, onText: ({ text: tx }) => { turn.answer = tx; scheduleDraw(); } });
        turn.answer = r.text;
      } catch (err) {
        const code = err && err.code;
        turn.error = code === 'rate_limited' ? 'Claude is busy: too many requests. Wait a little and send again.'
          : code === 'not_granted' ? 'Asking Claude was not allowed in this view.' : err && err.name === 'AbortError' ? 'Stopped.' : `The turn failed: ${err && err.message ? err.message : err}`;
        if (err && err.text) turn.answer = err.text;
        if (code === 'not_granted') { A.sample = null; off(); }
      }
      turn.pending = false; A.busy = false; busy(false); saveThreads(); drawLog();
    }
    let drawT = 0;
    const scheduleDraw = () => { if (!drawT) drawT = setTimeout(() => { drawT = 0; drawLog(); }, 120); };
    const busy = (on) => { $('#a-send', v.el).disabled = on; $('#a-stop', v.el).hidden = !on; };
    $('#a-send', v.el).onclick = send;
    $('#a-stop', v.el).onclick = () => { if (A.abort) A.abort.abort(); };
    ta.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); send(); } });
    const off = () => { $('.agent-off', v.el).hidden = false; $('#a-send', v.el).disabled = true; $$('.sugg button', v.el).forEach((b) => { b.disabled = true; }); };
    drawThreads(); drawLog();
    v.show = () => { if (A.sample === undefined) claude_use('sample').then((s) => { A.sample = s; if (!s) off(); }); };
    v.focus = () => ta.focus();
    return v;
  },
};
// the page's capabilities: null where this view of the page has none
const claude_use = (name) => (window.claude && typeof window.claude.use === 'function' ? Promise.race([window.claude.use(name), sleep(10000).then(() => null)]).catch(() => null) : Promise.resolve(null));
