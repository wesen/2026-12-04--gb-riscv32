// lower.js — from one IR to another: a table of lambdas, one per source op. Each lambda gets the source value, a
// builder of the target IR (placed in the matching block) and the source arguments already lowered; what it builds
// records the source value as its origin. Blocks, phis and the cfg terminators carry over when both IRs have them.

import { TkError, strict, describe } from './diag.js';
import { IR, Module, Fn, Value, makeBuilder } from './ir.js';
import { withBy } from './context.js';
import { depthFirst } from './std/graph.js';

export class Lowering {
  constructor(from, to, name) {
    if (!(from instanceof IR) || !(to instanceof IR))
      throw new TypeError(`tk.lower(from, to) takes two IRs, got ${describe(from)} and ${describe(to)}`);
    this.from = from;
    this.to = to;
    this.name = name ?? `${from.name}->${to.name}`;
    this.cases = new Map();
    return strict(this, t => `lowering ${t.name}`);
  }
  /** how one source op lowers: (value, builder, loweredArgs) => target value (or nothing, for an op without result) */
  op(kind, f) {
    this.from.opNamed(kind);
    if (typeof f !== 'function')
      throw new TypeError(
        `${this.name}: .op('${kind}', f) takes (value, builder, args) => value, got ${describe(f)}`,
      );
    this.cases.set(kind, f);
    return this;
  }
  applyTo() {
    throw new TypeError(`${this.name} makes a new ${this.to.name} module: call .run(module), not apply`);
  }
  /** a new module of the target IR */
  run(mod) {
    if (!(mod instanceof Module) || mod.ir !== this.from)
      throw new TypeError(`${this.name}.run(…) takes a ${this.from.name} module, got ${describe(mod)}`);
    const out = this.to.module();
    for (const f of mod.fns) out._fns.set(f.name, this._fn(f, out));
    return out;
  }
  _fn(f, out) {
    const g = new Fn(out, f.name, this.to, false);
    const map = new Map();
    const bmap = new Map();
    return withBy(this.name, () => {
      for (const b of f.blocks) bmap.set(b, g.addBlock(b.name));
      g.entry = bmap.get(f.entry);
      g.params = f.params.map((p, i) => {
        const q = g._create(this.to.ops.get('param'), [], { index: i }, { origin: [p] }).named(p.name);
        map.set(p, q);
        return q;
      });
      const { rpo } = depthFirst(f.graph);
      const order = [...rpo, ...f.blocks.filter(b => !rpo.includes(b))];
      const phis = [];
      for (const blk of order) {
        const b = makeBuilder(this.to, g, bmap.get(blk), { by: this.name });
        for (const v of blk.values()) {
          b._origin = [v];
          if (v.kind === 'phi' && this.to.ops.has('phi') && !this.cases.has('phi')) {
            const q = b.phi();
            if (v.name) q.name = v.name;
            map.set(v, q);
            phis.push([v, q]);
            continue;
          }
          const args = v.args.map(a => {
            if (!map.has(a))
              throw new TkError(
                `${this.name}: ${v.ref} (${v.kind}) in ${blk.name} uses ${a.ref} before it is lowered`,
              );
            return map.get(a);
          });
          const r = this._case(v, f)(v, b, args, bmap);
          if (r instanceof Value) {
            if (v.name && !r.name) r.name = v.name;
            map.set(v, r);
          }
        }
      }
      for (const [v, q] of phis)
        v.args.forEach((a, i) => q.incoming(bmap.get(v.incomingBlocks[i]), map.get(a)));
      return g;
    });
  }
  _case(v, f) {
    const c = this.cases.get(v.kind);
    if (c) return c;
    if (['br', 'cbr', 'ret'].includes(v.kind) && this.to.ops.has(v.kind)) {
      const T = (bmap, k) => bmap.get(v.targets[k]);
      if (v.kind === 'br') return (_, b, __, bmap) => void b.br(T(bmap, 0));
      if (v.kind === 'cbr') return (_, b, [c], bmap) => void b.cbr(c, T(bmap, 0), T(bmap, 1));
      return (_, b, [x]) => void b.ret(x);
    }
    const n = f.values(v.kind).length;
    throw new TkError(
      `${this.name} has no case for ${this.from.name} op '${v.kind}' (${n} value${n > 1 ? 's' : ''} in ${f.name}): ` +
        `add .op('${v.kind}', …)`,
    );
  }
}
