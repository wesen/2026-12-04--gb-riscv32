// rules.js — rewrite rules as values. A rule is a pattern over an IR's ops, an optional condition and a builder
// lambda; a rule set is an ordered list of rules that can be filtered and combined. Drivers (the greedy one here, an
// equality-saturation one later) take rule sets; the rules do not know how they are driven.
//
// Pattern syntax: op(p, …) matches an op and its arguments; a bare name binds any value (the same name twice must be
// the same value; _ matches anything); `const 0` matches an op whose single attribute is 0; `const c` binds it to c.

import { TkError, strict, didYouMean, describe } from './diag.js';
import { IR, Value, makeBuilder } from './ir.js';
import { withBy } from './context.js';

function tokenize(text) {
  const out = [];
  const re = /\s*(-?0x[0-9a-fA-F]+|-?\d+|[A-Za-z_][\w.]*|[(),])/y;
  let m;
  re.lastIndex = 0;
  while (re.lastIndex < text.length) {
    const at = re.lastIndex;
    if (!(m = re.exec(text))) {
      if (/^\s*$/.test(text.slice(at))) break;
      throw new TkError(`pattern '${text}': cannot read '${text.slice(at).trim()}'`);
    }
    out.push(m[1]);
  }
  return out;
}

/** parse a pattern against an IR: { op, args?, attr? } | { var } */
export function parsePattern(text, ir) {
  const t = tokenize(text);
  let i = 0;
  const fail = msg => {
    throw new TkError(`pattern '${text}': ${msg}`);
  };
  const isNum = s => /^-?(0x[0-9a-fA-F]+|\d+)$/.test(s);
  const opOf = name => {
    if (!ir.ops.has(name)) fail(`${ir.name} has no op '${name}'${didYouMean(name, ir.opNames)}`);
    return ir.ops.get(name);
  };
  const one = () => {
    const w = t[i++];
    if (w === undefined) fail('it ends too early');
    if (t[i] === '(') {
      const op = opOf(w);
      i++;
      const args = [];
      if (t[i] !== ')')
        for (;;) {
          args.push(one());
          if (t[i] === ',') {
            i++;
            continue;
          }
          break;
        }
      if (t[i++] !== ')') fail(`expected ')' after the arguments of ${w}`);
      if (op.args !== '*' && args.length !== op.args)
        fail(`${w} takes ${op.args} args, the pattern gives ${args.length}`);
      return { op: w, args };
    }
    const next = t[i];
    if (next !== undefined && next !== ',' && next !== ')') {
      // `name attr`: an op with one attribute, matched against a literal or bound to a name
      const op = opOf(w);
      if (op.attrNames.length !== 1)
        fail(`${w} has ${op.attrNames.length} attrs; 'op x' patterns need exactly one`);
      i++;
      return {
        op: w,
        args: op.args === 0 ? [] : null,
        attr: isNum(next) ? { lit: Number(next) } : { bind: next },
      };
    }
    if (isNum(w)) fail(`a number (${w}) needs an op before it, as in 'const ${w}'`);
    if (ir.ops.has(w)) return { op: w, args: null };
    return { var: w };
  };
  const p = one();
  if (i !== t.length) fail(`unexpected '${t[i]}'`);
  return p;
}

function vars(p, out = new Set()) {
  if (p.var && p.var !== '_') out.add(p.var);
  if (p.attr && p.attr.bind) out.add(p.attr.bind);
  for (const a of p.args ?? []) vars(a, out);
  return out;
}

/** match a parsed pattern at a value; returns a Map of bindings, or null */
export function match(p, v, env = new Map()) {
  if (p.var) {
    if (p.var === '_') return env;
    if (env.has(p.var)) return env.get(p.var) === v ? env : null;
    env.set(p.var, v);
    return env;
  }
  if (v.kind !== p.op) return null;
  if (p.attr) {
    const a = v.attrs[v.op.attrNames[0]];
    if ('lit' in p.attr) {
      if (a !== p.attr.lit) return null;
    } else if (env.has(p.attr.bind)) {
      if (env.get(p.attr.bind) !== a) return null;
    } else env.set(p.attr.bind, a);
  }
  if (p.args) {
    if (p.args.length !== v.args.length) return null;
    for (let k = 0; k < p.args.length; k++) if (!match(p.args[k], v.args[k], env)) return null;
  }
  return env;
}

/** the bindings a rule's lambdas see: a proxy that names the pattern's variables when a lambda asks for another */
function bindingsOf(rule, env) {
  const o = Object.fromEntries(env);
  return new Proxy(o, {
    get(t, k) {
      if (typeof k === 'symbol' || k in t) return t[k];
      throw new TkError(
        `rule ${rule.name}: no binding '${k}'${didYouMean(k, [...rule.vars])} (the pattern binds: ${[...rule.vars].join(', ') || 'nothing'})`,
      );
    },
    has(t, k) {
      return k in t;
    },
  });
}

export class RuleSet {
  constructor(name, ir, list = []) {
    if (!(ir instanceof IR))
      throw new TypeError(
        `tk.rules('${name}', IR): the second argument is the IR the patterns use, got ${describe(ir)}`,
      );
    this.name = name;
    this.ir = ir;
    this.list = list;
    this._cur = null;
    return strict(this, t => `rule set ${t.name}`);
  }
  /** start a rule; .match(), .when() and .to() complete it */
  rule(name) {
    if (this.list.some(r => r.name === name))
      throw new TypeError(`rule set ${this.name} already has a rule '${name}'`);
    this._cur = { name, text: null, pattern: null, vars: new Set(), when: null, to: null };
    this.list.push(this._cur);
    return this;
  }
  match(text) {
    const r = this._need('match');
    r.text = text;
    r.pattern = parsePattern(text, this.ir);
    if (!r.pattern.op) throw new TkError(`rule ${r.name}: the pattern '${text}' must start with an op`);
    r.vars = vars(r.pattern);
    return this;
  }
  when(f) {
    this._need('when').when = f;
    return this;
  }
  to(f) {
    const r = this._need('to');
    if (typeof f !== 'function')
      throw new TypeError(`rule ${r.name}: .to(…) takes (bindings, builder) => value, got ${describe(f)}`);
    r.to = f;
    return this;
  }
  /** a new set without some rules */
  without(...names) {
    for (const n of names)
      if (!this.list.some(r => r.name === n))
        throw new TypeError(
          `rule set ${this.name} has no rule '${n}'${didYouMean(
            n,
            this.list.map(r => r.name),
          )}`,
        );
    return new RuleSet(
      `${this.name}-without`,
      this.ir,
      this.list.filter(r => !names.includes(r.name)),
    );
  }
  /** a new set with the rules of other sets added */
  with(...sets) {
    return new RuleSet(`${this.name}+`, this.ir, [...this.list, ...sets.flatMap(s => s.list)]);
  }
  get names() {
    return this.list.map(r => r.name);
  }
  _need(what) {
    if (!this._cur) throw new TypeError(`rule set ${this.name}: .${what}(…) needs a .rule(name) first`);
    return this._cur;
  }
}

/** try a rule at a value; returns the value to put in its place, or null */
export function fire(rule, v, by) {
  if (!rule.pattern || !rule.to)
    throw new TkError(`rule ${rule.name} is incomplete: it needs .match(…) and .to(…)`);
  const env = match(rule.pattern, v);
  if (!env) return null;
  const b = bindingsOf(rule, env);
  if (rule.when && !rule.when(b)) return null;
  const out = withBy(by, () => rule.to(b, makeBuilder(v.ir, v.fn, v.block, { before: v, origin: [v], by })));
  if (out === undefined || out === null || out === v) return null;
  if (!(out instanceof Value))
    throw new TypeError(`rule ${rule.name}: .to(…) returned ${describe(out)}, not a value`);
  return out;
}

/** apply rule sets greedily, at every value, until none fires (or `max` firings) */
export function rewriteGreedy(fn, sets, passName, max = 10_000) {
  const rules = sets.flatMap(s => s.list);
  let fired = 0;
  for (let changed = true; changed; ) {
    changed = false;
    for (const v of fn.values()) {
      if (v.erased) continue;
      for (const r of rules) {
        const by = `${passName}: ${r.name}`;
        const out = fire(r, v, by);
        if (!out) continue;
        withBy(by, () => v.replaceWith(out));
        changed = true;
        if (++fired > max)
          throw new TkError(
            `${passName}: the rules fired ${max} times in ${fn.name} (the last was ${r.name}): they may not terminate`,
          );
        break;
      }
    }
  }
  return fired;
}
