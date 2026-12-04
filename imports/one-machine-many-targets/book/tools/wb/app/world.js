// world.js: a CommonJS world over the project's files, the same in the page and in a worker. A world loads each
// module once; a new world sees the files as they are now. Node's built-ins that the project uses are imitated
// over the project's files (fs, path, os, vm, assert); the ones that start programs (child_process) say so.
//
//   const w = makeWorld({ read, list, write, aliases, console })
//   w.require('lib/gb/machine.js')     w.run('checks/03-binding.js')
function makeWorld(io) {
  const cache = new Map();
  const norm = (p) => { const out = []; for (const s of String(p).split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); } return out.join('/'); };
  const dir = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const has = (p) => io.read(p) !== null;
  const con = io.console || console;
  const notHere = (what) => () => { throw new Error(`${what} is not available in the page`); };

  // ---------------------------------------------------------------- the built-ins
  const pathMod = {
    sep: '/', delimiter: ':',
    join: (...a) => { const s = a.filter((x) => x !== '').join('/'); return (s.startsWith('/') ? '/' : '') + norm(s); },
    resolve: (...a) => { let p = ''; for (const x of a) p = x.startsWith('/') ? x : p + '/' + x; return '/' + norm(p); },
    dirname: (p) => { const d = dir(p); return d || (p.startsWith('/') ? '/' : '.'); },
    basename: (p, ext) => { let b = p.slice(p.lastIndexOf('/') + 1); if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b; },
    extname: (p) => { const b = p.slice(p.lastIndexOf('/') + 1), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
    relative: (a, b) => { const x = norm(a).split('/').filter(Boolean), y = norm(b).split('/').filter(Boolean); let i = 0; while (i < x.length && x[i] === y[i]) i++; return [...x.slice(i).map(() => '..'), ...y.slice(i)].join('/'); },
    isAbsolute: (p) => p.startsWith('/'),
    normalize: (p) => (p.startsWith('/') ? '/' : '') + norm(p),
  };
  const rel = (p) => norm(String(p).replace(/^\/+/, ''));
  const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const fsMod = {
    readFileSync(p, opt) {
      const t = io.read(rel(p));
      if (t === null) { const e = new Error(`ENOENT: no such file, open '${p}'`); e.code = 'ENOENT'; throw e; }
      const asText = opt === 'utf8' || opt === 'utf-8' || (opt && opt.encoding);
      return asText ? t : Object.assign(enc.encode(t), { toString: () => t });
    },
    writeFileSync(p, data) { io.write(rel(p), typeof data === 'string' ? data : new TextDecoder().decode(data)); },
    existsSync: (p) => { const r = rel(p); return has(r) || io.list(r ? r + '/' : '').length > 0; },
    readdirSync(p) {
      const r = rel(p), pre = r ? r + '/' : '';
      return [...new Set(io.list(pre).map((f) => f.slice(pre.length).split('/')[0]))].sort();
    },
    statSync(p) { const r = rel(p), file = has(r); return { isDirectory: () => !file && fsMod.existsSync(p), isFile: () => file, size: file ? io.read(r).length : 0 }; },
    mkdirSync() {}, rmSync() {}, unlinkSync() {},
    mkdtempSync: (prefix) => `/tmp/${String(prefix).split('/').pop()}${Math.random().toString(36).slice(2, 8)}`,
  };
  const deep = (a, b) => {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return Number.isNaN(a) && Number.isNaN(b);
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (a instanceof Map || a instanceof Set) return deep([...a], [...b]);
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => deep(a[k], b[k]));
  };
  class AssertionError extends Error {}
  const show = (v) => { try { return JSON.stringify(v); } catch (e) { return String(v); } };
  const fail = (m, d) => { throw new AssertionError(m instanceof Error ? m.message : m || d); };
  const assertMod = Object.assign((v, m) => { if (!v) fail(m, 'assertion failed'); }, {
    AssertionError,
    ok: (v, m) => { if (!v) fail(m, `expected a true value, got ${show(v)}`); },
    equal: (a, b, m) => { if (a != b) fail(m, `${show(a)} == ${show(b)}`); }, // eslint-disable-line eqeqeq
    notEqual: (a, b, m) => { if (a == b) fail(m, `${show(a)} != ${show(b)}`); }, // eslint-disable-line eqeqeq
    strictEqual: (a, b, m) => { if (a !== b) fail(m, `${show(a)} === ${show(b)}`); },
    notStrictEqual: (a, b, m) => { if (a === b) fail(m, `${show(a)} !== ${show(b)}`); },
    deepEqual: (a, b, m) => { if (!deep(a, b)) fail(m, `${show(a)} deep-equals ${show(b)}`); },
    deepStrictEqual: (a, b, m) => { if (!deep(a, b)) fail(m, `${show(a)} deep-equals ${show(b)}`); },
    notDeepEqual: (a, b, m) => { if (deep(a, b)) fail(m, `${show(a)} differs from ${show(b)}`); },
    match: (s, re, m) => { if (!re.test(s)) fail(m, `${show(s)} matches ${re}`); },
    throws: (f, _e, m) => { try { f(); } catch (e) { return; } fail(m, 'expected a throw'); },
  });
  assertMod.strict = assertMod;
  const builtins = {
    fs: fsMod, path: pathMod, assert: assertMod, 'assert/strict': assertMod,
    os: { tmpdir: () => '/tmp', EOL: '\n', platform: () => 'browser', cpus: () => [{}] },
    vm: { runInThisContext: (code) => (0, eval)(code) }, // eslint-disable-line no-eval
    child_process: { execFileSync: notHere('Running programs (clang, ld.lld)'), execSync: notHere('Running programs'), spawnSync: notHere('Running programs') },
    util: { inspect: (v) => show(v), format: (...a) => a.join(' ') },
    perf_hooks: { performance: typeof performance !== 'undefined' ? performance : { now: () => Date.now() } },
    katex: { renderToString: (src) => `<code class="tex">${String(src).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</code>` },
  };
  const process = {
    argv: ['node', ''], env: {}, platform: 'browser', versions: {},
    cwd: () => '/', exit: (c) => { throw Object.assign(new Error(`process.exit(${c})`), { exitCode: c }); },
    stdout: { write: (s) => { con.log(String(s).replace(/\n$/, '')); return true; } },
    stderr: { write: (s) => { con.error(String(s).replace(/\n$/, '')); return true; } },
    hrtime: Object.assign(() => [0, 0], { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }),
    memoryUsage: () => ({ heapUsed: 0 }),
  };

  // ---------------------------------------------------------------- modules
  function resolve(spec, from) {
    if (io.aliases && io.aliases[spec]) return io.aliases[spec];
    let p = spec.startsWith('.') ? norm(dir(from) + '/' + spec) : spec.startsWith('/') ? rel(spec) : spec;
    for (const c of [p, p + '.js', p + '.json', p + '/index.js']) if (has(c)) return c;
    return null;
  }
  function load(id, src, main) {
    if (cache.has(id)) return cache.get(id).exports;
    const module = { exports: {}, id, filename: '/' + id, loaded: false };
    cache.set(id, module);
    if (id.endsWith('.json')) { module.exports = JSON.parse(src); return module.exports; }
    const req = (spec) => {
      if (spec.startsWith('node:')) spec = spec.slice(5);
      if (Object.prototype.hasOwnProperty.call(builtins, spec)) return builtins[spec];
      const t = resolve(spec, id);
      if (t === null) throw new Error(`cannot find '${spec}' from ${id}`);
      return load(t, io.read(t));
    };
    req.main = main ? module : undefined;
    req.resolve = (spec) => '/' + resolve(spec, id);
    const body = src.replace(/^#!.*/, '');
    const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', 'process', 'console', 'Buffer', body + `\n//# sourceURL=project:///${id}`);
    fn(module.exports, req, module, '/' + id, '/' + dir(id), process, con, typeof Buffer !== 'undefined' ? Buffer : BufferShim);
    module.loaded = true;
    return module.exports;
  }
  const BufferShim = {
    from: (x, e) => (e === 'base64' ? Uint8Array.from(atob(x), (c) => c.charCodeAt(0)) : typeof x === 'string' ? enc.encode(x) : Uint8Array.from(x)),
    alloc: (n) => new Uint8Array(n), concat: (l) => { const out = new Uint8Array(l.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of l) { out.set(x, o); o += x.length; } return out; },
    isBuffer: () => false,
  };
  return {
    require(path) { const t = resolve(path, ''); if (t === null) throw new Error(`no file ${path}`); return load(t, io.read(t)); },
    // run a file as a program: require.main is its module, as under `node file`
    run(path, argv = []) { process.argv = ['node', '/' + path, ...argv]; const t = resolve(path, ''); if (t === null) throw new Error(`no file ${path}`); return load(t, io.read(t), true); },
    cache, builtins, process,
  };
}
