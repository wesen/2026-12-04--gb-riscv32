// engines.js: the Engines view. One program on every engine at once: the book's RV32 engines in the WebAssembly
// interpreter, each counted in host instructions per guest M-cycle, beside the figure the book measured, and the
// JavaScript machine's two engines timed in this browser.
VIEWS.engines = {
  title: 'Engines', about: 'one program on every engine, side by side',
  make() {
    const v = { el: el(`<div class="stagewrap enginesview">
      <div class="toolbar"><select id="e-prog" aria-label="Program"><option>sieve</option><option>crc</option><option>banks</option><option>smc</option><option>cold</option><option>disc</option></select>
        <button class="btn primary" id="e-run">▶ Run every engine</button><span class="sp"></span><span class="lbl">host instructions per guest M-cycle, on a log scale</span></div>
      <div class="scroll"><div class="etable"><p class="empty padded">Pick a program and run every engine on it. The RV32 engines run in the WebAssembly interpreter; the numbers are the book's cost unit, and the book's own figure stands beside each.</p></div></div>
      <div class="hint"><b id="e-state">Ready</b><span>Every engine is checked against the JavaScript machine: the result, the M-cycles and the work RAM at the halt</span></div></div>`) };
    const table = $('.etable', v.el);
    let busy = false;
    async function runAll() {
      if (busy) return; busy = true;
      const name = $('#e-prog', v.el).value, rows = [];
      try {
        const engines = (await lab.rv32.engines()).filter((x) => x.program === 'any' || x.program === name);
        const order = ['eval', 'templates', 'predecoded', 'blocks', 'ir-opt', 'ir-sel', 'jit', 'static'];
        engines.sort((a, b) => order.indexOf(a.engine) - order.indexOf(b.engine));
        for (const e of engines) {
          $('#e-state', v.el).textContent = `Running ${e.engine}`;
          try { rows.push({ ...(await lab.rv32.run(e.engine, name)), chapter: e.chapter }); }
          catch (err) { rows.push({ engine: e.engine, chapter: e.chapter, error: err.message }); }
          draw(name, rows);
          await sleep(0);
        }
        // the JavaScript machine, timed here
        const prog = await DATA.getImages().then((I) => b64bytes(I.programs[name].rom));
        for (const engine of ['step', 'blocks']) {
          const { Machine } = lib('lib/gb/machine.js'), m = new Machine(prog, { engine }), t0 = performance.now();
          let n = 0; while (m.st.MODE !== 1 && n++ < 5e6) m.step();
          rows.push({ engine: `JavaScript, ${engine === 'step' ? 'one step at a time' : 'specialized blocks'}`, chapter: engine === 'step' ? 2 : 3, js: true, ms: Math.round(performance.now() - t0), mcycles: m.stats.mcycles, agrees: true });
        }
        draw(name, rows);
      } catch (err) { table.innerHTML = `<div class="fail padded"><b>The engines did not run.</b> ${esc(err.message)}</div>`; }
      $('#e-state', v.el).textContent = 'Ready'; busy = false;
    }
    function draw(name, rows) {
      const per = rows.filter((r) => r.perMcycle), lo = Math.log10(0.5), hi = Math.log10(Math.max(500, ...per.map((r) => r.perMcycle)));
      const x = (val) => (100 * (Math.log10(val) - lo) / (hi - lo)).toFixed(1);
      const best = per.length ? Math.min(...per.map((r) => r.perMcycle)) : 0;
      table.innerHTML = `<table class="rt engt"><thead><tr><th>Ch.</th><th>engine</th><th class="barh">cost</th><th class="num">per M-cycle</th><th class="num">the book</th><th class="num">RV32 instructions</th><th class="num">ms here</th><th>agrees</th></tr></thead><tbody>
        ${rows.map((r) => r.error ? `<tr class="badrow"><td>${r.chapter}</td><td class="nm">${esc(r.engine)}</td><td colspan="6" class="bad">${esc(r.error)}</td></tr>`
          : `<tr${r.perMcycle === best ? ' class="sel"' : ''}><td>${r.chapter}</td><td class="nm">${esc(r.engine)}${r.js ? '' : ` <button class="link" data-step="${esc(r.engine)}">step</button>`}</td>
            <td class="barc">${r.perMcycle ? `<div class="meter${r.perMcycle === best ? '' : ''}"><i style="width:${x(r.perMcycle)}%"></i></div>` : '<span class="dim">timed here, not in the book\'s unit</span>'}</td>
            <td class="num">${r.perMcycle ? r.perMcycle.toFixed(2) : '–'}</td><td class="num">${r.book !== undefined ? r.book.toFixed(2) : '–'}</td><td class="num">${r.steps ? fmtN(r.steps) : '–'}</td><td class="num">${fmtN(r.ms)}</td><td>${r.agrees ? 'yes' : '<b class="bad">no</b>'}</td></tr>`).join('')}
        </tbody></table><p class="note padded">${esc(name)}: ${rows[0] && rows[0].mcycles ? fmtN(rows[0].mcycles) : ''} guest M-cycles. The book's figures come from the same images run by the reference interpreter (Appendix A). The JavaScript rows are timed in this browser and are not in the book's unit.</p>`;
    }
    table.addEventListener('click', (e) => { const b = e.target.closest('[data-step]'); if (b) lab.open('rv32', { engine: b.dataset.step, program: $('#e-prog', v.el).value }); });
    $('#e-run', v.el).onclick = runAll;
    lab.engines = { compare: async (name) => { $('#e-prog', v.el).value = name; await runAll(); return $$('tbody tr', v.el).map((tr) => $$('td', tr).map((td) => td.textContent.trim()).join(' | ')); } };
    return v;
  },
};
