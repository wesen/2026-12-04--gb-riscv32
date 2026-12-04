// hir/p4/bench.js — a fixed QuickJS micro-benchmark for GBRV-004 Stage 3 step (b): the same script on the host QuickJS
// (scripts/55) and on the P4 (console "js bench"), so their ratio says how much slower the chip runs JS. Plain script;
// it defines P4Bench.run(arg) and prints one line "#P4 {"ev":"bench",...}" with milliseconds per kernel.
//   calls    recursive fib(25): calls and small-integer arithmetic (the interpreter's dispatch)
//   typed    a Uint8Array checksum over 64 KB, 2 passes: typed-array loads, bit operations
//   objects  100,000 small objects in arrays and a Map, then read back: allocation and the GC
//   strings  JSON.stringify / parse of 2,000 records: strings and the parser
(function () {
  const clock = typeof P4 !== 'undefined' ? P4.now : now;
  const out = typeof P4 !== 'undefined' ? P4.print : print;
  function fib(n) {
    return n < 2 ? n : fib(n - 1) + fib(n - 2);
  }
  const K = {
    calls() {
      return fib(25);
    },
    typed() {
      const a = new Uint8Array(64 * 1024);
      for (let i = 0; i < a.length; i++) a[i] = (i * 31) & 255;
      let c = 1;
      for (let p = 0; p < 2; p++) for (let i = 0; i < a.length; i++) c = (Math.imul(c, 33) + a[i] + p) >>> 0;
      return c;
    },
    objects() {
      const m = new Map(),
        list = [];
      for (let i = 0; i < 100000; i++) {
        const o = { k: i, v: i * 2, next: null };
        list.push(o);
        if ((i & 7) === 0) m.set(i, o);
      }
      let s = 0;
      for (const o of list) s += o.v;
      for (const [k, o] of m) s += k - o.k;
      return s;
    },
    strings() {
      const recs = [];
      for (let i = 0; i < 2000; i++) recs.push({ id: i, name: 'region' + i, blocks: [i, i + 1, i + 2], hot: i % 3 === 0 });
      const t = JSON.stringify(recs);
      return JSON.parse(t).length + t.length;
    },
  };
  globalThis.P4Bench = {
    run() {
      const ms = {},
        res = {};
      for (const [name, f] of Object.entries(K)) {
        const t0 = clock();
        res[name] = f();
        ms[name] = Math.round((clock() - t0) * 10) / 10;
      }
      out('#P4 ' + JSON.stringify({ ev: 'bench', ms, total: Math.round(Object.values(ms).reduce((a, b) => a + b, 0)), res }));
    },
  };
})();
