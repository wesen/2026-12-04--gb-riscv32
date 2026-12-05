// std/passes.js — passes every IR gets for free from its ops' declarations: fold uses the eval lambdas, dce the
// effect flags, verifySSA the block structure. Each is an ordinary tk.pass.

import { TkError } from '../diag.js';
import { ATTR_TYPES } from '../ir.js';
import { Pass } from '../pass.js';
import { dominators } from './graph.js';

/** evaluate pure ops whose arguments are all constants, with the ops' own eval lambdas */
export const fold = new Pass('fold')
  .about("evaluate pure ops whose arguments are constants (the IR's const op), with their eval lambdas")
  .each(v => {
    const c = v.ir.constOp;
    if (!c || v.op === c || !v.pure || !v.spec.eval || !v.args.length || !v.args.every(a => a.op === c))
      return;
    const k = c.attrNames[0];
    const r = v.spec.eval(
      v.args.map(a => a.attrs[k]),
      v.attrs,
      {},
    );
    if (!ATTR_TYPES[c.attrs[k]](r)) return;
    v.replaceWith(b => b[c.name](r));
  });

/** erase pure values and phis that nothing uses, until none is left; an expression graph's root is live */
export const dce = new Pass('dce').about('erase pure values and phis that nothing uses').run(fn => {
  for (let changed = true; changed; ) {
    changed = false;
    for (const v of fn.values().reverse())
      if (!v.erased && v !== fn.root && (v.pure || v.kind === 'phi') && !v.uses.length) {
        v.erase();
        changed = true;
      }
  }
});

/** throw if the function is not well formed SSA: terminators last, phis first and per predecessor, defs dominate uses */
export const verifySSA = new Pass('verify-ssa')
  .about('check the block structure and that every definition dominates its uses')
  .run(fn => {
    if (fn.expr) return;
    const bad = [];
    const { dominates } = dominators(fn);
    for (const b of fn.blocks) {
      const vs = b.values();
      if (!b.terminator) bad.push(`${b.name} has no terminator`);
      vs.forEach((v, i) => {
        if (v.op.terminator && i !== vs.length - 1) bad.push(`${b.name}: ${v.kind} is not the last value`);
        if (v.kind === 'phi' && vs.slice(0, i).some(x => x.kind !== 'phi'))
          bad.push(`${b.name}: phi ${v.ref} after a non-phi`);
        for (const a of v.args)
          if (!a.uses.includes(v)) bad.push(`${v.ref} uses ${a.ref}, whose use list does not know it`);
        if (v.kind === 'phi') {
          const preds = b.preds;
          if (v.incomingBlocks.length !== preds.length || !preds.every(p => v.incomingBlocks.includes(p)))
            bad.push(
              `phi ${v.ref} in ${b.name} has inputs from [${v.incomingBlocks.map(x => x.name)}], the block's predecessors are [${preds.map(x => x.name)}]`,
            );
          v.args.forEach((a, k) => {
            if (a.kind !== 'param' && !dominates(a.block, v.incomingBlocks[k]))
              bad.push(`phi ${v.ref}: ${a.ref} does not dominate the end of ${v.incomingBlocks[k].name}`);
          });
        } else
          for (const a of v.args) {
            if (a.erased) bad.push(`${v.ref} uses the erased ${a.ref}`);
            else if (a.kind !== 'param' && (a.block === b ? vs.indexOf(a) > i : !dominates(a.block, b)))
              bad.push(`${v.ref} (${v.kind}) in ${b.name} uses ${a.ref}, which does not dominate it`);
          }
      });
    }
    if (bad.length)
      throw new TkError(
        `verify-ssa: ${fn.name}: ${bad.length} problem${bad.length > 1 ? 's' : ''}\n  ${bad.join('\n  ')}`,
      );
  });
