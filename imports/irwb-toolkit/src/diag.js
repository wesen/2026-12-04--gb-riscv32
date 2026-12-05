// diag.js — diagnostics. With checks on, the toolkit's objects are proxies that turn a misspelled or missing member into
// an error that names what exists and the closest match, instead of `undefined` three calls later.
//
// Checks are off by default: a proxy runs on every property read, and in a pass that reads many (gvn on real code) the
// proxies take about three quarters of the time. Turn them on to write and debug passes, and in tests:
//   TK_CHECKS=1 in the environment, or globalThis.TK_CHECKS = true, before the toolkit loads (this also covers the
//   toolkit's own objects: tk, tk.std, tk.frag), or tk.checks(true) before the IRs, modules and passes are made.
// An object keeps the mode it was made in. Checks never change what a pass computes, only how early a mistake throws.
// What does not depend on the mode: the validation of each new value's args and attrs, of op and attr definitions,
// of rule patterns and of lowerings (once per creation or definition, not per read).

export class TkError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TkError';
  }
}

/** Edit distance where swapping two neighbours counts as one edit (optimal string alignment), for "did you mean". */
export function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

/** ': did you mean "x"?' when a candidate is close enough, else ''. */
export function didYouMean(word, candidates) {
  let best = null;
  let bestD = Infinity;
  for (const c of candidates) {
    const x = distance(String(word).toLowerCase(), String(c).toLowerCase());
    if (x < bestD) [best, bestD] = [c, x];
  }
  const n = String(word).length;
  // a suggestion must keep part of the word: 'y' is not a typo of 'x'
  const near =
    best !== null &&
    bestD < Math.min(n, String(best).length) &&
    bestD <= (n <= 3 ? 1 : Math.max(2, Math.floor(n / 3)));
  return near ? `: did you mean '${best}'?` : '';
}

/** How a value reads in an error message. */
export function describe(x) {
  if (typeof x === 'string') return `the string '${x}'`;
  if (x === null || x === undefined) return String(x);
  if (Array.isArray(x)) return 'an array';
  if (typeof x === 'object') return x.constructor?.name ? `a ${x.constructor.name}` : 'an object';
  return `${typeof x} ${x}`;
}

// Names that JavaScript itself, the test runner or console.log probe on any object: missing, they read as undefined.
export const PROBES = new Set([
  'then',
  'catch',
  'finally',
  'toJSON',
  'constructor',
  'valueOf',
  'toString',
  'inspect',
  'asymmetricMatch',
  '$$typeof',
  'nodeType',
  'tagName',
  'prototype',
  'length',
  '__proto__',
  'toPrimitive',
  'call',
  'apply',
  'bind',
]);

/** The public member names of an object, along its prototype chain. */
export function memberNames(o) {
  const names = new Set();
  for (let p = o; p && p !== Object.prototype; p = Object.getPrototypeOf(p))
    for (const k of Object.getOwnPropertyNames(p))
      if (!k.startsWith('_') && k !== 'constructor') names.add(k);
  return [...names];
}

const fromEnvironment = () => {
  const g = globalThis;
  const v = g.TK_CHECKS !== undefined ? g.TK_CHECKS : g.process?.env?.TK_CHECKS;
  return v !== undefined && v !== false && v !== '' && v !== '0' && v !== 'false';
};
let checking = fromEnvironment();

/** checks() says whether checks are on; checks(on) turns them on or off for the objects made from then on */
export function checks(on) {
  if (on !== undefined) checking = !!on;
  return checking;
}

/**
 * With checks on, a proxy that throws on a read of a member the object does not have; with checks off, the object. `what(target)` names the object in the
 * message; `names(target)` lists the candidates (default: its public members).
 */
export function strict(target, what, names = memberNames) {
  if (!checking) return target;
  return new Proxy(target, {
    get(t, k, r) {
      if (typeof k === 'symbol' || k in t) return Reflect.get(t, k, r);
      if (PROBES.has(k)) return undefined;
      throw new TypeError(`${what(t)} has no '${k}'${didYouMean(k, names(t))}`);
    },
  });
}
