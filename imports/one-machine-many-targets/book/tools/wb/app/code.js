// code.js: the Code view. Every file of the project, editable; the viewer's edits are kept in this browser and the
// rest of the workbench runs them. Run does what fits the file: a playground (scratch/) runs in the page with the
// lab API; an assembly file is assembled and played on the Screen; a chapter opens in the Book; a sketch opens
// below; any other script runs in a worker, as under node, with the project's files as its file system.
const WORKER_SRC = () => `${makeWorld.toString()}
let files = {};
onmessage = (e) => {
  const { path, base } = e.data;
  files = base;
  const out = []; let timer = null;
  const flush = () => { if (out.length) postMessage({ type: 'log', lines: out.splice(0) }); timer = null; };
  const push = (kind, a) => { out.push([kind, a.map((x) => typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch (err) { return String(x); } })()).join(' ')]); if (!timer) timer = setTimeout(flush, 60); };
  const con = { log: (...a) => push('log', a), info: (...a) => push('log', a), warn: (...a) => push('warn', a), error: (...a) => push('error', a), table: (t) => push('log', [t]) };
  const written = {};
  const w = makeWorld({ read: (p) => (p in files ? files[p] : null), list: (pre) => Object.keys(files).filter((k) => k.startsWith(pre)).sort(), write: (p, t) => { files[p] = t; written[p] = t; }, aliases: e.data.aliases, console: con });
  const t0 = performance.now();
  try { w.run(path); flush(); postMessage({ type: 'done', ms: performance.now() - t0, written }); }
  catch (err) { flush(); postMessage({ type: 'error', ms: performance.now() - t0, message: String(err && err.message || err), stack: String(err && err.stack || ''), written }); }
};`;

VIEWS.code = {
  title: 'Code', about: 'the project\'s files: read, change, run',
  make() {
    const v = { el: el(`<div class="codeview">
      <nav class="shelf"><input class="filter" type="search" placeholder="filter files" aria-label="Filter files"><div class="flist scroll"></div>
        <div class="shelf-foot"><button class="btn sm" id="newfile">+ New playground</button></div></nav>
      <div class="codemain">
        <div class="toolbar filebar"><div class="filetabs"></div><span class="sp"></span>
          <button class="btn sm" id="c-revert" title="Back to the project's version">Revert</button>
          <button class="btn sm" id="c-save" title="Save (⌘S)">Save</button>
          <button class="btn sm primary" id="c-run" title="Run (⌘↵)">▶ Run</button></div>
        <div class="ed"><div class="egutter"><div class="gutter-in"></div></div><div class="code"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Source"></textarea></div></div>
        <div class="ed-foot"><span class="fpath"></span><span class="sp"></span><span class="pos"></span><span class="fstate"></span></div>
        <div class="outwrap"><div class="toolbar outbar"><b>Output</b><span class="lbl outlbl">what Run printed</span><span class="sp"></span><button class="btn sm" id="c-stop" disabled>Stop</button><button class="btn sm" id="c-clear">Clear</button></div><div class="out scroll"></div></div>
      </div></div>`), open: store.get('open', ['scratch/playground.js']), path: null, drafts: {} };
    const list = $('.flist', v.el), filter = $('.filter', v.el), tabs = $('.filetabs', v.el);
    const ta = $('textarea', v.el), pre = $('.code pre', v.el), gut = $('.gutter-in', v.el), outEl = $('.out', v.el);
    let q = '';
    // ---------------------------------------------------------------- the shelf
    const GROUPS = [['scratch/', 'Playgrounds'], ['asm/', 'Programs, in assembly'], ['chapters/', 'Chapters'], ['lib/', 'Library'], ['sketches/', 'Sketches'], ['tools/', 'Tools'], ['checks/', 'Checks'], ['figs/', 'Figures'], ['harness/', 'Harness'], ['review/', 'Reviews'], ['', 'Other']];
    const drawList = () => {
      const all = files.list().filter((p) => !q || p.toLowerCase().includes(q));
      const seen = new Set();
      list.innerHTML = GROUPS.map(([pre2, name]) => {
        const ps = all.filter((p) => p.startsWith(pre2) && !seen.has(p)); ps.forEach((p) => seen.add(p));
        if (!ps.length) return '';
        return `<div class="grp">${esc(name)}</div>` + ps.map((p) => `<button data-p="${esc(p)}" class="${p === v.path ? 'on' : ''}"><b>${esc(pre2 ? p.slice(pre2.length) : p)}</b>${files.edited(p) ? '<small> •</small>' : ''}${files.isNew(p) ? '<small> new</small>' : ''}</button>`).join('');
      }).join('') || '<p class="empty padded">No file matches.</p>';
    };
    filter.oninput = () => { q = filter.value.toLowerCase(); drawList(); };
    list.onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) v.openFile(b.dataset.p); };
    $('#newfile', v.el).onclick = () => {
      let n = 1; while (files.has(`scratch/playground-${n}.js`)) n++;
      const p = `scratch/playground-${n}.js`;
      files.write(p, `// A playground: this runs in the page, with the lab API in scope (lab, log, sleep, yaml).\n// What the last expression returns is shown below. See scratch/README.md for the API.\n\nconst m = lab.gb.machine();\nreturn { program: lab.gb.status().title, pc: hex(m.st.PC, 4) };\n`);
      v.openFile(p);
    };
    // ---------------------------------------------------------------- tabs and the editor
    const drawTabs = () => {
      tabs.innerHTML = v.open.map((p) => `<span class="ftab${p === v.path ? ' on' : ''}"><button data-t="${esc(p)}" title="${esc(p)}">${esc(p.split('/').pop())}${v.drafts[p] !== undefined ? ' •' : ''}</button><button class="x" data-x="${esc(p)}" aria-label="Close ${esc(p)}">×</button></span>`).join('');
    };
    tabs.onclick = (e) => {
      const t = e.target.closest('[data-t]'), x = e.target.closest('[data-x]');
      if (x) { const p = x.dataset.x; v.open = v.open.filter((o) => o !== p); delete v.drafts[p]; store.set('open', v.open); if (v.path === p) v.openFile(v.open[0] || 'scratch/playground.js'); else drawTabs(); }
      else if (t) v.openFile(t.dataset.t);
    };
    const text = () => (v.drafts[v.path] !== undefined ? v.drafts[v.path] : files.read(v.path) || '');
    const paint = () => {
      const t = ta.value, lines = highlight(t, kindOf(v.path || ''));
      pre.innerHTML = lines.map((l) => `<div>${l || ' '}</div>`).join('');
      gut.innerHTML = lines.map((_, i) => `<div>${i + 1}</div>`).join('');
      syncScroll();
    };
    const syncScroll = () => { pre.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`; gut.style.transform = `translateY(${-ta.scrollTop}px)`; };
    const foot = () => {
      const p = v.path, before = ta.value.slice(0, ta.selectionStart), ln = before.split('\n').length, col = before.length - before.lastIndexOf('\n');
      $('.fpath', v.el).textContent = p || '';
      $('.pos', v.el).textContent = `line ${ln}, column ${col}`;
      $('.fstate', v.el).innerHTML = v.drafts[p] !== undefined ? '<b>unsaved</b>' : files.isNew(p) ? 'new in this browser' : files.edited(p) ? 'edited in this browser' : 'as in the project';
      $('#c-revert', v.el).disabled = !files.edited(p) && v.drafts[p] === undefined;
      $('#c-run', v.el).textContent = runLabel(p);
    };
    let paintT = 0;
    ta.addEventListener('input', () => { v.drafts[v.path] = ta.value; if (ta.value === (files.read(v.path) || '')) delete v.drafts[v.path]; clearTimeout(paintT); paintT = setTimeout(paint, ta.value.length > 60000 ? 120 : 16); drawTabs(); foot(); });
    ta.addEventListener('scroll', syncScroll);
    ta.addEventListener('keyup', foot); ta.addEventListener('click', foot);
    ta.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); v.save(); }
      else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); v.run(); }
      else if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); document.execCommand('insertText', false, '  '); }
    });
    v.openFile = (p, line) => {
      if (!files.has(p)) { toast(`No file ${p}`, true); return; }
      if (v.path && v.drafts[v.path] === undefined) delete v.drafts[v.path];
      v.path = p;
      if (!v.open.includes(p)) { v.open.push(p); if (v.open.length > 8) v.open.shift(); }
      store.set('open', v.open); store.set('code', p);
      ta.value = text(); ta.scrollTop = 0; ta.scrollLeft = 0;
      paint(); drawTabs(); drawList(); foot();
      if (line) { const at = ta.value.split('\n').slice(0, line - 1).join('\n').length + 1; ta.focus(); ta.setSelectionRange(at, at); ta.scrollTop = Math.max(0, (line - 6) * 18); syncScroll(); }
    };
    v.save = () => {
      const p = v.path;
      if (v.drafts[p] === undefined) return;
      files.write(p, v.drafts[p]); delete v.drafts[p];
      drawTabs(); drawList(); foot();
      toast(`Saved ${p} in this browser.`);
    };
    $('#c-save', v.el).onclick = () => v.save();
    $('#c-revert', v.el).onclick = () => { const p = v.path; delete v.drafts[p]; if (files.isNew(p)) { files.remove(p); v.open = v.open.filter((o) => o !== p); v.openFile(v.open[0] || 'scratch/playground.js'); return; } files.revert(p); ta.value = text(); paint(); drawTabs(); drawList(); foot(); toast(`${p} is the project's version again.`); };
    bus.on('files', (p) => { if (p === v.path && v.drafts[p] === undefined) { const t = files.read(p); if (t !== null && t !== ta.value) { ta.value = t; paint(); } } drawList(); foot(); });
    // ---------------------------------------------------------------- running
    const runLabel = (p) => (!p ? '▶ Run' : p.startsWith('scratch/') ? '▶ Run here' : p.endsWith('.asm') ? '▶ Play' : p.endsWith('.md') ? '▶ Read' : p.startsWith('sketches/') ? '▶ Open sketch' : p.endsWith('.js') ? '▶ Run in a worker' : '▶ Run');
    let worker = null;
    const block = (title) => {
      const b = el(`<div class="run"><div class="runhd"><b>${esc(title)}</b><span class="dim when"></span></div><div class="runlog"></div></div>`);
      outEl.prepend(b);
      while (outEl.children.length > 12) outEl.lastChild.remove();
      const logEl = $('.runlog', b);
      return {
        el: b,
        line(kind, t) { const r = el(`<pre class="res${kind === 'error' ? ' bad' : ''}"></pre>`); r.textContent = t; logEl.appendChild(r); if (logEl.children.length > 600) logEl.firstChild.remove(); },
        end(t, bad) { $('.when', b).textContent = t; if (bad) b.classList.add('bad'); },
      };
    };
    $('#c-clear', v.el).onclick = () => { outEl.innerHTML = ''; };
    $('#c-stop', v.el).onclick = () => { if (worker) { worker.terminate(); worker = null; $('#c-stop', v.el).disabled = true; toast('Stopped.'); } };
    v.run = async () => {
      if (v.drafts[v.path] !== undefined) v.save();
      const p = v.path;
      if (p.startsWith('scratch/') && p.endsWith('.js')) return runHere(p);
      if (p.endsWith('.asm')) { lab.gb.play(p); lab.open('screen'); lab.gb.run(); return; }
      if (p.startsWith('chapters/')) { const c = DATA.book.chapters.find((x) => x.file === p); lab.open('book', { ch: c ? c.n : 'P' }); return; }
      if (p.startsWith('sketches/')) { const card = el('<div class="bench-card"></div>'); const b = block(`sketch ${p}`); b.el.appendChild(card); try { mountSketch(card, p.replace(/^sketches\/|\.js$/g, ''), new URLSearchParams()); b.end('mounted'); } catch (err) { b.line('error', err.message); b.end('failed', true); } return; }
      if (p.endsWith('.js')) return runWorker(p);
      toast('This kind of file does not run.');
    };
    $('#c-run', v.el).onclick = () => v.run();
    async function runHere(p) {
      const b = block(p), t0 = performance.now();
      const con = { log: (...a) => b.line('log', a.map((x) => (typeof x === 'string' ? x : yamlText(x))).join(' ')), warn: (...a) => b.line('warn', a.join(' ')), error: (...a) => b.line('error', a.join(' ')) };
      try {
        const fn = new Function('lab', 'log', 'console', 'sleep', 'yaml', 'hex', 'require', `return (async () => {\n${files.read(p)}\n})();\n//# sourceURL=project:///${p}`);
        const r = await fn(lab, con.log, con, sleep, yamlText, hex, lab.require);
        if (r !== undefined) b.line('log', yamlText(r));
        b.end(`${fmtN(performance.now() - t0)} ms`);
      } catch (err) { b.line('error', String(err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n') : err)); b.end('failed', true); }
    }
    function runWorker(p) {
      if (worker) worker.terminate();
      const b = block(`node ${p}`);
      b.line('log', 'in a worker, as under node: the project\'s files are its file system; programs such as clang are not there');
      const url = URL.createObjectURL(new Blob([WORKER_SRC()], { type: 'text/javascript' }));
      worker = new Worker(url);
      $('#c-stop', v.el).disabled = false;
      const base = {}; for (const f of files.list()) base[f] = files.read(f);
      worker.onmessage = (e) => {
        const d = e.data;
        if (d.type === 'log') for (const [k, t] of d.lines) b.line(k, t);
        if (d.type === 'done' || d.type === 'error') {
          if (d.type === 'error') b.line('error', d.message);
          const w = Object.keys(d.written || {});
          for (const f of w) files.write(f, d.written[f]);
          if (w.length) b.line('log', `wrote ${w.join(', ')} (kept in this browser)`);
          b.end(`${d.type === 'done' ? 'finished' : 'stopped'} after ${fmtN(d.ms)} ms`, d.type === 'error');
          worker.terminate(); worker = null; $('#c-stop', v.el).disabled = true; URL.revokeObjectURL(url);
        }
      };
      worker.onerror = (e) => { b.line('error', e.message); b.end('failed', true); };
      worker.postMessage({ path: p, base, aliases: BOOK.aliases });
    }
    v.show = (arg) => {
      if (arg && arg.path) v.openFile(arg.path, arg.line);
      else if (!v.path) v.openFile(files.has(store.get('code', '')) ? store.get('code') : 'scratch/playground.js');
    };
    v.focus = () => ta.focus();
    lab.code = { open: (p, line) => lab.open('code', { path: p, line }), run: (p) => { lab.open('code', { path: p }); return v.run(); } };
    return v;
  },
};
