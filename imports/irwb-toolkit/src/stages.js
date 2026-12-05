// stages.js — a compilation as a graph of stages: each node computes its value from its dependencies' values, once,
// and again only when one of them changed. set() replaces a node's value (an input), invalidate() recomputes it.

import { TkError, strict, didYouMean, describe } from './diag.js';

export class StageGraph {
  constructor(name) {
    this.name = name;
    this._nodes = new Map();
    return strict(this, t => `stage graph ${t.name}`);
  }
  /** node(name, f) or node(name, [deps], (…depValues) => value) */
  node(name, deps, f) {
    if (typeof deps === 'function') [f, deps] = [deps, []];
    if (typeof f !== 'function')
      throw new TypeError(`node('${name}', …) needs a function, got ${describe(f)}`);
    for (const d of deps) this._get(d, name);
    this._nodes.set(name, { name, deps, f, value: undefined, version: 0, seen: null, fixed: false, runs: 0 });
    return this;
  }
  get(name) {
    const n = this._get(name);
    this._ensure(n, []);
    return n.value;
  }
  /** use this value for a node; the nodes after it recompute when read */
  set(name, value) {
    const n = this._get(name);
    n.value = value;
    n.version++;
    n.fixed = true;
    return this;
  }
  /** forget a node's value (and any set()): it recomputes when read */
  invalidate(name) {
    const n = this._get(name);
    n.seen = null;
    n.fixed = false;
    return this;
  }
  /** how many times a node has been computed */
  runs(name) {
    return this._get(name).runs;
  }
  get names() {
    return [...this._nodes.keys()];
  }
  _get(name, from) {
    const n = this._nodes.get(name);
    if (!n)
      throw new TypeError(
        `stage graph ${this.name} has no node '${name}'${didYouMean(name, [...this._nodes.keys()])}${from ? ` (a dependency of ${from})` : ''}`,
      );
    return n;
  }
  _ensure(n, path) {
    if (path.includes(n.name))
      throw new TkError(`stage graph ${this.name}: a cycle ${[...path, n.name].join(' -> ')}`);
    for (const d of n.deps) this._ensure(this._nodes.get(d), [...path, n.name]);
    if (n.fixed) return;
    const now = n.deps.map(d => this._nodes.get(d).version);
    if (n.seen && now.every((v, i) => v === n.seen[i])) return;
    n.value = n.f(...n.deps.map(d => this._nodes.get(d).value));
    n.version++;
    n.runs++;
    n.seen = now;
  }
}
