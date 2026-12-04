// traces.js: the Traces view. The timed trace of the program on the Screen (§1.5): every access a device can see
// and every interrupt request, stamped with its T-cycle, and where that falls in the frame.
const IONAMES = { 0xff00: 'P1', 0xff01: 'SB', 0xff02: 'SC', 0xff04: 'DIV', 0xff05: 'TIMA', 0xff06: 'TMA', 0xff07: 'TAC', 0xff0f: 'IF', 0xff40: 'LCDC', 0xff41: 'STAT', 0xff42: 'SCY', 0xff43: 'SCX', 0xff44: 'LY', 0xff45: 'LYC', 0xff46: 'DMA', 0xff47: 'BGP', 0xff48: 'OBP0', 0xff49: 'OBP1', 0xff4a: 'WY', 0xff4b: 'WX', 0xffff: 'IE' };
const IRQ = ['VBlank', 'STAT', 'timer', 'serial', 'joypad'];
const where = (a) => IONAMES[a] || (a >= 0x8000 && a < 0xa000 ? 'VRAM' : a >= 0xfe00 && a < 0xfea0 ? 'OAM' : a < 0x8000 ? 'MBC' : a >= 0xff10 && a < 0xff40 ? 'sound' : hex(a, 4));
VIEWS.traces = {
  title: 'Traces', about: 'the bus as devices see it: accesses and interrupts',
  make() {
    const v = { el: el(`<div class="stagewrap tracesview">
      <div class="toolbar"><button class="tog" id="t-rec" aria-pressed="false">Record</button>
        <div class="seg sm" id="t-kind" role="group" aria-label="Kinds"><button data-k="all" class="on">All</button><button data-k="r">Reads</button><button data-k="w">Writes</button><button data-k="irq">Interrupts</button></div>
        <input class="filter evsearch" type="search" placeholder="register, e.g. LCDC, VRAM" aria-label="Filter by register"><span class="sp"></span><button class="btn sm" id="t-clear">Clear</button></div>
      <div class="page"><div class="evlist" tabindex="0"><p class="empty padded">Press Record, then play on the Screen: every access a device can see, and every interrupt request, appears here with its time.</p></div>
        <aside class="side"><section class="block"><header><h2>Counts</h2><span class="sub" id="t-span"></span></header><table class="rt" id="t-counts"><tbody></tbody></table></section>
          <section class="block"><header><h2>Reading a line</h2></header><p class="note">T is the T-cycle (4,194,304 a second). Frame, line and dot place it on the screen: 154 lines of 456 dots, lines 144 to 153 being VBlank. The accesses shown are the sync accesses of §2.3: the ones the devices must be caught up for.</p></section></aside></div>
      <div class="hint"><b id="t-state">Not recording</b><span id="t-n"></span></div></div>`) };
    const list = $('.evlist', v.el);
    const S = { on: false, kind: 'all', q: '', rows: [], m: null, total: 0, follow: true };
    const MAX = 4000;
    $('#t-rec', v.el).onclick = (e) => { S.on = !S.on; e.currentTarget.classList.toggle('on', S.on); e.currentTarget.setAttribute('aria-pressed', S.on); bus.emit('trace', S.on); $('#t-state', v.el).textContent = S.on ? 'Recording' : 'Not recording'; };
    $('#t-kind', v.el).onclick = (e) => { const b = e.target.closest('[data-k]'); if (!b) return; S.kind = b.dataset.k; $$('#t-kind button', v.el).forEach((x) => x.classList.toggle('on', x === b)); draw(); };
    $('.evsearch', v.el).oninput = (e) => { S.q = e.target.value.trim().toUpperCase(); draw(); };
    $('#t-clear', v.el).onclick = () => { S.rows = []; S.total = 0; draw(); };
    list.addEventListener('scroll', () => { S.follow = list.scrollTop + list.clientHeight >= list.scrollHeight - 8; });
    bus.on('machine', (m) => { S.m = m; S.rows = []; S.total = 0; if (S.on) m.trace = []; draw(); });
    bus.on('frame', (m) => {
      if (!S.on || !m.trace || !m.trace.length) return;
      S.m = m;
      for (const e of m.trace) S.rows.push(e);
      S.total += m.trace.length; m.trace.length = 0;
      if (S.rows.length > MAX) S.rows.splice(0, S.rows.length - MAX);
      if (v.visible) schedule();
    });
    let pending = 0;
    const schedule = () => { if (!pending) pending = requestAnimationFrame(() => { pending = 0; draw(); }); };
    const place = (T) => { const m = S.m; if (!m) return ''; const d = T - m.ppu.on, f = Math.floor(d / 70224), r = d - f * 70224; return `f${f} · ${Math.floor(r / 456)}:${r % 456}`; };
    const match = (e) => (S.kind === 'all' || e[1] === S.kind) && (!S.q || (e[1] === 'irq' ? IRQ[e[2]].toUpperCase().includes(S.q) || 'IRQ'.includes(S.q) : where(e[2]).includes(S.q)));
    function draw() {
      const rows = S.rows.filter(match).slice(-600);
      list.innerHTML = rows.length ? rows.map((e) => e[1] === 'irq'
        ? `<div class="ev bad"><span class="t">${e[0]}</span><span class="kd">request</span><span class="s">${place(e[0])}</span><span class="who">${IRQ[e[2]]}</span><span></span></div>`
        : `<div class="ev"><span class="t">${e[0]}</span><span class="kd">${e[1] === 'r' ? 'read' : 'write'}</span><span class="s">${place(e[0])}</span><span class="who">${where(e[2])}</span><span>${hex(e[2], 4)} ${e[1] === 'r' ? '→' : '←'} ${hex(e[3])}</span></div>`).join('')
        : `<p class="empty padded">${S.on ? 'Nothing yet: play on the Screen.' : 'Press Record, then play on the Screen.'}</p>`;
      if (S.follow) list.scrollTop = list.scrollHeight;
      const c = new Map();
      for (const e of S.rows) { const k = e[1] === 'irq' ? `${IRQ[e[2]]} request` : `${where(e[2])} ${e[1] === 'r' ? 'read' : 'write'}`; c.set(k, (c.get(k) || 0) + 1); }
      $('#t-counts tbody', v.el).innerHTML = [...c].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, n]) => `<tr><td>${esc(k)}</td><td class="num">${fmtN(n)}</td></tr>`).join('') || '<tr><td class="dim">none yet</td><td></td></tr>';
      $('#t-span', v.el).textContent = `the last ${fmtN(S.rows.length)} events`;
      $('#t-n', v.el).textContent = `${fmtN(S.total)} events since the program started`;
    }
    v.show = () => { v.visible = true; draw(); };
    v.hide = () => { v.visible = false; };
    lab.trace = {
      record: (on = true) => { if (on !== S.on) $('#t-rec', v.el).click(); return S.on ? 'recording' : 'not recording'; },
      events: (n = 50, filter) => S.rows.filter((e) => !filter || where(e[2]) === filter || (e[1] === 'irq' && filter === 'irq')).slice(-n).map((e) => (e[1] === 'irq' ? { T: e[0], at: place(e[0]), request: IRQ[e[2]] } : { T: e[0], at: place(e[0]), [e[1] === 'r' ? 'read' : 'write']: where(e[2]), addr: hex(e[2], 4), value: hex(e[3]) })),
      clear: () => { S.rows = []; S.total = 0; draw(); return 'cleared'; },
    };
    return v;
  },
};
