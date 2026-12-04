// main.js: start the workbench. The project's files and the book load first; the engines load when a view asks.
(async () => {
  const msg = (t) => { const m = $('#boot-msg'); if (m) m.textContent = t; };
  try {
    msg('Loading the project\'s files…');
    const [project, book] = await Promise.all([DATA.json('project.json'), DATA.json('book.json')]);
    files.init(project);
    DATA.book = book; BOOK.aliases = book.aliases;
    msg('Starting the views…');
    const app = $('#app'), { bar, theme } = header();
    app.innerHTML = '';
    app.appendChild(bar);
    const dockHost = el('<main class="dock"></main>');
    app.appendChild(dockHost);
    applyTheme(theme);
    DOCK.init(dockHost);
    // a plain #name opens that view: #screen, #code, #rv32 ...
    const route = () => { const h = location.hash.slice(1); if (VIEWS[h]) DOCK.open(h); };
    addEventListener('hashchange', route);
    route();
    bus.emit('book');
    window.lab = lab; // for the browser's console too
    const edited = Object.keys(files.edits).length;
    if (edited) toast(`${edited} file${edited > 1 ? 's' : ''} changed in this browser earlier: Code marks them with •`);
  } catch (err) {
    msg(`The workbench did not start: ${err.message}`);
    console.error(err);
  }
})();
