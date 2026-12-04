// GBRV-004 Track B, Stage 3 feasibility: the Node APIs our Host IR compile path uses, for bare QuickJS
// (scripts/10-qjs-runner.c provides print, eprint, readFile, readBinary, writeFile, now, evalScript, cwd, getenv).
// QJS_SHIM_OFF=Buffer,structuredClone,performance leaves those out, to see the exact error the path gives without
// them (diary log/03 records each). Every shim is small enough to ship in a P4 bundle too.
//
//   require(id)       CommonJS over evalScript: relative and absolute paths, '.js' and '/index.js' resolution, a
//                     cache by absolute path, and the builtins below (fs, path, os, zlib)
//   Buffer            from(string, 'base64'|'utf8'|'latin1'), from(bytes), alloc, isBuffer, concat; toString,
//                     copy, readUIntLE, writeUIntLE (the book's ir.js:340, passes.js:661, runtime.js:41)
//   fs                readFileSync, writeFileSync, existsSync, mkdirSync (no-op), readdirSync (unsupported)
//   path              join, resolve, dirname, basename, extname, relative, sep
//   process           argv, env, cwd, exit, hrtime.bigint, memoryUsage (the tracking allocator's live bytes)
//   performance.now   now()                     structuredClone   a deep copy with shared references kept
//   console           log, error, warn, info
//
// Run: qjs-run 11-node-shim.js -- MAIN.js ARG...   (the shim then requires MAIN with process.argv = [qjs, MAIN, ARG...])
'use strict';
(function () {
  const G = globalThis;
  G.global = G;
  const off = new Set((getenv('QJS_SHIM_OFF') || '').split(','));

  // ------------------------------------------------------------------ console, performance, process
  const show = (x) => {
    if (typeof x === 'string') return x;
    if (x instanceof Error) return `${x.name}: ${x.message}\n${x.stack || ''}`;
    try {
      return JSON.stringify(x, (k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : typeof v === 'bigint' ? `${v}n` : v));
    } catch (e) {
      return String(x);
    }
  };
  G.console = {
    log: (...a) => print(a.map(show).join(' ')),
    info: (...a) => print(a.map(show).join(' ')),
    error: (...a) => eprint(a.map(show).join(' ')),
    warn: (...a) => eprint(a.map(show).join(' ')),
  };
  if (typeof G.performance === 'undefined' && !off.has('performance')) G.performance = { now };
  class Exit extends Error {}
  G.process = {
    argv: ['qjs'],
    env: new Proxy({}, { get: (t, k) => (typeof k === 'string' ? getenv(k) : undefined) }),
    cwd,
    exit(code = 0) {
      const e = new Exit(`process.exit(${code})`);
      e.code = code;
      throw e;
    },
    hrtime: { bigint: () => BigInt(Math.round(now() * 1e6)) },
    memoryUsage: () => ({ rss: heapStats().live, heapUsed: heapStats().live }),
    platform: 'qjs',
    versions: {},
  };

  // ------------------------------------------------------------------ structuredClone
  if (typeof G.structuredClone === 'undefined' && !off.has('structuredClone'))
    G.structuredClone = function structuredClone(x) {
      const seen = new Map();
      const clone = (v) => {
        if (v === null || typeof v !== 'object') return v;
        if (seen.has(v)) return seen.get(v);
        let c;
        if (Array.isArray(v)) {
          c = new Array(v.length);
          seen.set(v, c);
          for (let i = 0; i < v.length; i++) c[i] = clone(v[i]);
          return c;
        }
        if (ArrayBuffer.isView(v)) {
          c = v.slice();
          seen.set(v, c);
          return c;
        }
        if (v instanceof Map) {
          c = new Map();
          seen.set(v, c);
          for (const [k, w] of v) c.set(clone(k), clone(w));
          return c;
        }
        if (v instanceof Set) {
          c = new Set();
          seen.set(v, c);
          for (const w of v) c.add(clone(w));
          return c;
        }
        if (v instanceof Date) return new Date(v.getTime());
        if (typeof v === 'function') throw new TypeError('structuredClone: a function cannot be cloned');
        c = {};
        seen.set(v, c);
        for (const k of Object.keys(v)) c[k] = clone(v[k]);
        return c;
      };
      return clone(x);
    };

  // ------------------------------------------------------------------ Buffer (the subset the path uses)
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const B64I = new Int16Array(256).fill(-1);
  for (let i = 0; i < 64; i++) B64I[B64.charCodeAt(i)] = i;
  B64I['-'.charCodeAt(0)] = 62;
  B64I['_'.charCodeAt(0)] = 63;
  function fromBase64(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) if (B64I[s.charCodeAt(i) & 255] >= 0) n++;
    const out = new Buffer((n * 3) >> 2);
    let acc = 0,
      bits = 0,
      o = 0;
    for (let i = 0; i < s.length; i++) {
      const d = B64I[s.charCodeAt(i) & 255];
      if (d < 0) continue;
      acc = (acc << 6) | d;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out[o++] = (acc >> bits) & 255;
      }
    }
    return out;
  }
  function toBase64(b) {
    const parts = [];
    let s = '';
    for (let i = 0; i < b.length; i += 3) {
      const x = (b[i] << 16) | ((i + 1 < b.length ? b[i + 1] : 0) << 8) | (i + 2 < b.length ? b[i + 2] : 0);
      s += B64[(x >> 18) & 63] + B64[(x >> 12) & 63] + (i + 1 < b.length ? B64[(x >> 6) & 63] : '=') + (i + 2 < b.length ? B64[x & 63] : '=');
      if (s.length >= 4096) (parts.push(s), (s = ''));
    }
    parts.push(s);
    return parts.join('');
  }
  function utf8(s) {
    const out = [];
    for (const ch of s) {
      let c = ch.codePointAt(0);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return Buffer.from(out);
  }
  class Buffer extends Uint8Array {
    static from(x, enc) {
      if (typeof x === 'string') {
        if (enc === 'base64' || enc === 'base64url') return fromBase64(x);
        if (enc === 'latin1' || enc === 'binary') {
          const b = new Buffer(x.length);
          for (let i = 0; i < x.length; i++) b[i] = x.charCodeAt(i) & 255;
          return b;
        }
        return utf8(x);
      }
      if (x instanceof ArrayBuffer) return new Buffer(x);
      const b = new Buffer(x.length);
      b.set(x);
      return b;
    }
    static alloc(n, fill = 0) {
      const b = new Buffer(n);
      if (fill) b.fill(fill);
      return b;
    }
    static isBuffer(x) {
      return x instanceof Buffer;
    }
    static concat(list) {
      const n = list.reduce((a, b) => a + b.length, 0),
        out = new Buffer(n);
      let o = 0;
      for (const b of list) (out.set(b, o), (o += b.length));
      return out;
    }
    toString(enc = 'utf8') {
      if (enc === 'base64') return toBase64(this);
      if (enc === 'hex') return [...this].map((x) => x.toString(16).padStart(2, '0')).join('');
      let s = '';
      if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') {
        for (let i = 0; i < this.length; i += 4096) s += String.fromCharCode.apply(null, this.subarray(i, i + 4096));
        return s;
      }
      // utf8
      for (let i = 0; i < this.length; ) {
        const c = this[i];
        let cp, n;
        if (c < 0x80) (cp = c), (n = 1);
        else if (c < 0xe0) (cp = ((c & 31) << 6) | (this[i + 1] & 63)), (n = 2);
        else if (c < 0xf0) (cp = ((c & 15) << 12) | ((this[i + 1] & 63) << 6) | (this[i + 2] & 63)), (n = 3);
        else (cp = ((c & 7) << 18) | ((this[i + 1] & 63) << 12) | ((this[i + 2] & 63) << 6) | (this[i + 3] & 63)), (n = 4);
        s += String.fromCodePoint(cp);
        i += n;
      }
      return s;
    }
    copy(target, targetStart = 0, sourceStart = 0, sourceEnd = this.length) {
      const part = this.subarray(sourceStart, Math.min(sourceEnd, sourceStart + target.length - targetStart));
      target.set(part, targetStart);
      return part.length;
    }
    readUIntLE(off, n) {
      let v = 0;
      for (let k = n - 1; k >= 0; k--) v = v * 256 + this[off + k];
      return v;
    }
    writeUIntLE(v, off, n) {
      for (let k = 0; k < n; k++) (this[off + k] = v & 255), (v = Math.floor(v / 256));
      return off + n;
    }
    readUInt8(o) {
      return this[o];
    }
    readUInt16LE(o) {
      return this[o] | (this[o + 1] << 8);
    }
    readUInt32LE(o) {
      return (this[o] | (this[o + 1] << 8) | (this[o + 2] << 16) | (this[o + 3] << 24)) >>> 0;
    }
  }
  // a subarray/slice of a Buffer is a Buffer, as in Node
  if (!off.has('Buffer')) G.Buffer = Buffer;

  // ------------------------------------------------------------------ TextEncoder (the vendored irwb.js's Sha256
  // makes one at load time, irwb.js:344, and calls encodeInto and encode)
  class TextEncoder {
    get encoding() {
      return 'utf-8';
    }
    encodeInto(s, dst) {
      let read = 0,
        written = 0;
      for (let i = 0; i < s.length; ) {
        let c = s.charCodeAt(i),
          units = 1;
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
          const d = s.charCodeAt(i + 1);
          if (d >= 0xdc00 && d <= 0xdfff) (c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00)), (units = 2);
        } else if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
        const n = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
        if (written + n > dst.length) break;
        if (n === 1) dst[written] = c;
        else if (n === 2) (dst[written] = 0xc0 | (c >> 6)), (dst[written + 1] = 0x80 | (c & 63));
        else if (n === 3)
          (dst[written] = 0xe0 | (c >> 12)), (dst[written + 1] = 0x80 | ((c >> 6) & 63)), (dst[written + 2] = 0x80 | (c & 63));
        else
          (dst[written] = 0xf0 | (c >> 18)),
            (dst[written + 1] = 0x80 | ((c >> 12) & 63)),
            (dst[written + 2] = 0x80 | ((c >> 6) & 63)),
            (dst[written + 3] = 0x80 | (c & 63));
        written += n;
        read += units;
        i += units;
      }
      return { read, written };
    }
    encode(s = '') {
      const buf = new Uint8Array(s.length * 3);
      return buf.slice(0, this.encodeInto(s, buf).written);
    }
  }
  if (typeof G.TextEncoder === 'undefined' && !off.has('TextEncoder')) G.TextEncoder = TextEncoder;

  // ------------------------------------------------------------------ path, fs, os, zlib
  const path = {
    sep: '/',
    normalize(p) {
      const abs = p.startsWith('/'),
        out = [];
      for (const s of p.split('/')) {
        if (!s || s === '.') continue;
        if (s === '..') (out.length && out[out.length - 1] !== '..' ? out.pop() : abs ? 0 : out.push('..'));
        else out.push(s);
      }
      return (abs ? '/' : '') + out.join('/') || (abs ? '/' : '.');
    },
    join: (...a) => path.normalize(a.filter((x) => x !== '').join('/')),
    resolve(...a) {
      let p = '';
      for (let i = a.length - 1; i >= 0 && !p.startsWith('/'); i--) p = a[i] + (p ? '/' + p : '');
      if (!p.startsWith('/')) p = cwd() + '/' + p;
      return path.normalize(p);
    },
    dirname(p) {
      const i = p.replace(/\/+$/, '').lastIndexOf('/');
      return i < 0 ? '.' : i === 0 ? '/' : p.slice(0, i);
    },
    basename(p, ext) {
      let b = p.replace(/\/+$/, '');
      b = b.slice(b.lastIndexOf('/') + 1);
      return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
    },
    extname(p) {
      const b = path.basename(p),
        i = b.lastIndexOf('.');
      return i <= 0 ? '' : b.slice(i);
    },
    relative(from, to) {
      const f = path.resolve(from).split('/').filter(Boolean),
        t = path.resolve(to).split('/').filter(Boolean);
      let i = 0;
      while (i < f.length && i < t.length && f[i] === t[i]) i++;
      return [...f.slice(i).map(() => '..'), ...t.slice(i)].join('/');
    },
  };
  path.posix = path;
  const unsupported = (name) => () => {
    throw new Error(`${name} is not provided by the qjs shim (scripts/11-node-shim.js)`);
  };
  const fs = {
    readFileSync(p, opt) {
      const enc = typeof opt === 'string' ? opt : opt && opt.encoding;
      return enc ? readFile(p) : Buffer.from(readBinary(p));
    },
    writeFileSync(p, data) {
      writeFile(p, typeof data === 'string' ? data : Buffer.from(data).toString('latin1'));
    },
    existsSync(p) {
      try {
        readBinary(p);
        return true;
      } catch (e) {
        return false;
      }
    },
    mkdirSync() {},
    readdirSync: unsupported('fs.readdirSync'),
    statSync: unsupported('fs.statSync'),
    mkdtempSync: unsupported('fs.mkdtempSync'),
    rmSync: unsupported('fs.rmSync'),
  };
  const os = { tmpdir: () => '/tmp', EOL: '\n', cpus: () => [{}] };
  const zlib = { crc32: undefined };
  // the book's tools/host/static.js requires tools/host/tiers.js at load time, which requires vm and child_process
  // and runs vm.runInThisContext(rv32-interp.js) (tiers.js:26-41); nothing on our path calls them afterwards
  const vm = { runInThisContext: (src, name) => evalScript(src, typeof name === 'string' ? name : 'vm.js') };
  const child_process = { execFileSync: unsupported('child_process.execFileSync'), spawnSync: unsupported('child_process.spawnSync') };
  const builtins = { fs, path, os, zlib, vm, child_process, 'node:fs': fs, 'node:path': path, 'node:os': os };
  if (off.has('vm')) (delete builtins.vm, delete builtins.child_process);

  // ------------------------------------------------------------------ require
  const cache = new Map();
  const stats = { modules: 0, bytes: 0, ms: 0 };
  function resolveFrom(dir, id) {
    const base = id.startsWith('/') ? path.normalize(id) : path.resolve(dir, id);
    for (const p of [base, base + '.js', base + '/index.js']) {
      if (cache.has(p)) return p;
      try {
        readFile(p);
        return p;
      } catch (e) {}
    }
    throw new Error(`Cannot find module '${id}' from ${dir}`);
  }
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {}, filename: file, loaded: false };
    cache.set(file, module);
    const t0 = now();
    const src = readFile(file);
    stats.modules++;
    stats.bytes += src.length;
    const dir = path.dirname(file);
    const fn = evalScript(
      `(function (exports, require, module, __filename, __dirname) {${src.replace(/^#!.*/, '')}\n})`,
      file,
    );
    stats.ms += now() - t0;
    const req = makeRequire(dir);
    fn.call(module.exports, module.exports, req, module, file, dir);
    module.loaded = true;
    return module.exports;
  }
  function makeRequire(dir) {
    const r = (id) => {
      if (Object.prototype.hasOwnProperty.call(builtins, id)) return builtins[id];
      if (!id.startsWith('.') && !id.startsWith('/')) throw new Error(`require('${id}'): no such builtin in the qjs shim`);
      return load(resolveFrom(dir, id));
    };
    r.cache = cache;
    r.resolve = (id) => resolveFrom(dir, id);
    r.shimStats = stats;
    return r;
  }
  G.require = makeRequire(cwd());

  // ------------------------------------------------------------------ run MAIN
  const args = scriptArgs.slice();
  const main = path.resolve(args.shift());
  process.argv = ['qjs', main, ...args];
  try {
    load(main);
  } catch (e) {
    if (e instanceof Exit) {
      if (e.code) throw e;
    } else throw e;
  }
})();
