// pass.js — passes and how they compose. A pass is a name and a lambda: run on every value (each), on every function
// (run), or a set of rewrite rules (rules). Anything with applyTo(target) composes: seq, fixpoint, when, choose, and
// lowerings. A target is a module, a function or an expression graph.

import { TkError, strict, checks, didYouMean, describe } from './diag.js';
import { Module, Fn } from './ir.js';
import { withBy } from './context.js';
import { RuleSet, rewriteGreedy } from './rules.js';

const fnsOf = target => (target instanceof Module ? target.fns : [target]);
const revisionOf = target => target.revision;

/** an analysis: a named function of a function, cached per revision (on: 'cfg' caches per control-flow revision) */
export class Analysis {
  constructor(name, compute, opts = {}) {
    if (typeof compute !== 'function')
      throw new TypeError(
        `tk.analysis('${name}', f): f computes the result from a function, got ${describe(compute)}`,
      );
    this.analysisName = name;
    this.compute = compute;
    this.on = opts.on ?? 'all';
    return strict(this, t => `analysis ${t.analysisName}`);
  }
}

/** the analyses a pass asked for, computed on first read; with checks on, reading one it did not ask for is an error */
function analysesFor(pass, fn) {
  const needs = pass._needs;
  if (!checks()) {
    const o = {};
    for (const k of Object.keys(needs))
      Object.defineProperty(o, k, { get: () => fn.get(needs[k]), enumerable: true });
    return o;
  }
  return new Proxy(
    {},
    {
      get(_, k) {
        if (typeof k === 'symbol') return undefined;
        if (!(k in needs))
          throw new TkError(
            `pass ${pass.name} did not ask for '${k}'${didYouMean(k, Object.keys(needs))}: add it to .needs({ … })` +
              ` (it needs: ${Object.keys(needs).join(', ') || 'nothing'})`,
          );
        return fn.get(needs[k]);
      },
    },
  );
}

export class Pass {
  constructor(name) {
    this.name = name;
    this.text = '';
    this.kind = null;
    this.body = null;
    this.sets = [];
    this._needs = {};
    return strict(this, t => `pass ${t.name}`);
  }
  about(text) {
    this.text = text;
    return this;
  }
  /** analyses the lambda receives as its last argument: { name: analysis } */
  needs(map) {
    Object.assign(this._needs, map);
    return this;
  }
  /** run f(value, analyses) on every value, in order */
  each(f) {
    return this._set('each', f);
  }
  /** run f(fn, analyses) once per function */
  run(f) {
    return this._set('run', f);
  }
  /** run f(module) once: for passes over the functions together (inlining, removing functions) */
  module(f) {
    return this._set('module', f);
  }
  /** apply rule sets greedily to a fixpoint */
  rules(...sets) {
    for (const s of sets)
      if (!(s instanceof RuleSet))
        throw new TypeError(`pass ${this.name}: .rules(…) takes rule sets (tk.rules), got ${describe(s)}`);
    this.kind = 'rules';
    this.sets = sets;
    return this;
  }
  _set(kind, f) {
    if (typeof f !== 'function')
      throw new TypeError(`pass ${this.name}: .${kind}(…) takes a function, got ${describe(f)}`);
    if (this.kind) throw new TypeError(`pass ${this.name} already has a .${this.kind}(…) body`);
    this.kind = kind;
    this.body = f;
    return this;
  }
  applyTo(target) {
    if (!this.kind)
      throw new TkError(`pass ${this.name} has no body: give it .each(…), .run(…), .module(…) or .rules(…)`);
    if (this.kind === 'module') {
      if (!(target instanceof Module))
        throw new TypeError(`pass ${this.name} works on a module, not on ${describe(target)}`);
      withBy(this.name, () => this.body(target));
      return target;
    }
    for (const fn of fnsOf(target))
      withBy(this.name, () => {
        if (this.kind === 'rules') return rewriteGreedy(fn, this.sets, this.name);
        const a = analysesFor(this, fn);
        if (this.kind === 'run') return this.body(fn, a);
        for (const v of fn.values()) if (!v.erased) this.body(v, a);
      });
    return target;
  }
}

class Combinator {
  constructor(name, applyTo) {
    this.name = name;
    this.applyTo = applyTo;
  }
}

const check = (p, where) => {
  if (!p || typeof p.applyTo !== 'function') throw new TypeError(`${where} takes passes, got ${describe(p)}`);
  return p;
};

/** passes in order */
export const seq = (...passes) => {
  passes.forEach(p => check(p, 'tk.seq(…)'));
  return new Combinator(`seq(${passes.map(p => p.name).join(', ')})`, target => {
    for (const p of passes) p.applyTo(target);
    return target;
  });
};

/** repeat until the target stops changing */
export const fixpoint = (pass, { max = 100 } = {}) => {
  check(pass, 'tk.fixpoint(…)');
  return new Combinator(`fixpoint(${pass.name})`, target => {
    for (let n = 0; ; n++) {
      if (n === max)
        throw new TkError(
          `fixpoint(${pass.name}) still changes ${target instanceof Fn ? target.name : 'the module'} after ${max} rounds`,
        );
      const before = revisionOf(target);
      pass.applyTo(target);
      if (revisionOf(target) === before) return target;
    }
  });
};

/** apply a pass to the functions a predicate accepts */
export const when = (pred, pass) => {
  check(pass, 'tk.when(…)');
  return new Combinator(`when(${pass.name})`, target => {
    for (const fn of fnsOf(target)) if (pred(fn)) pass.applyTo(fn);
    return target;
  });
};

/** run each alternative on a clone of the module and keep the one with the lowest cost */
export const choose = (alternatives, cost) => {
  alternatives.forEach(p => check(p, 'tk.choose(…)'));
  return new Combinator('choose', target => {
    if (!(target instanceof Module))
      throw new TypeError('tk.choose(…) works on a module: it clones it once per alternative');
    const tried = alternatives.map((p, i) => {
      const m = target.clone();
      p.applyTo(m);
      return { i, name: p.name, m, cost: cost(m) };
    });
    const best = tried.reduce((a, b) => (b.cost < a.cost ? b : a));
    withBy('choose', () => target.adopt(best.m));
    target.choices.push({ picked: best.name, costs: tried.map(t => ({ name: t.name, cost: t.cost })) });
    return target;
  });
};
