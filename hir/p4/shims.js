// hir/p4/shims.js — the prelude of the P4 bundle (hir/p4/bundle.js puts this text first): the few Node and browser
// globals the per-region compile path touches, for a bare QuickJS. Plain script, no module wrapper. Each shim is set
// only where the global is missing, so the bundle also runs under node and the host QuickJS runner.
//
//   structuredClone   the book's lib/hir/passes.js optimize() copies its input module: a deep copy that keeps shared
//                     references (objects, arrays, Map, Set, typed arrays), as GBRV-004 scripts/11-node-shim.js
//   performance.now   passes.js times each pass: P4.now() on the chip, now() in the host runner
//   TextEncoder       vendor/irwb/irwb.js builds one at load (a static field of its Sha256 class); encode() is UTF-8
//   console           log/error/warn/info -> one line each through P4.print (or print)
//   Buffer            not reached by our modules (no globals with data): a stub that says so if anything calls it
(function () {
  const G = globalThis;
  const out = typeof P4 !== 'undefined' && P4.print ? P4.print : typeof print === 'function' ? print : () => {};
  const clock = typeof P4 !== 'undefined' && P4.now ? P4.now : typeof now === 'function' ? now : Date.now;
  if (typeof G.console === 'undefined') {
    const show = (x) => (typeof x === 'string' ? x : x instanceof Error ? `${x.name}: ${x.message}\n${x.stack || ''}` : JSON.stringify(x));
    const line = (...a) => out(a.map(show).join(' '));
    G.console = { log: line, info: line, error: line, warn: line };
  }
  if (typeof G.performance === 'undefined') G.performance = { now: clock };
  if (typeof G.structuredClone === 'undefined')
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
        if (typeof v === 'function') throw new TypeError('structuredClone: a function cannot be cloned');
        c = {};
        seen.set(v, c);
        for (const k of Object.keys(v)) c[k] = clone(v[k]);
        return c;
      };
      return clone(x);
    };
  if (typeof G.TextEncoder === 'undefined')
    G.TextEncoder = class TextEncoder {
      encode(s = '') {
        const b = [];
        for (const ch of String(s)) {
          let c = ch.codePointAt(0);
          if (c < 0x80) b.push(c);
          else if (c < 0x800) b.push(0xc0 | (c >> 6), 0x80 | (c & 63));
          else if (c < 0x10000) b.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
          else b.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        }
        return new Uint8Array(b);
      }
    };
  if (typeof G.Buffer === 'undefined') {
    const no = () => {
      throw new Error('p4 bundle: Buffer is not available on the P4');
    };
    G.Buffer = { from: no, alloc: no, isBuffer: () => false };
  }
})();
