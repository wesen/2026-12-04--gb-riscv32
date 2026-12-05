// index.js — the toolkit: tk.ir, tk.fragment and tk.frag, tk.rules, tk.pass, tk.analysis, tk.seq / fixpoint / when /
// choose, tk.lower, tk.attr, tk.graph and tk.view, tk.std (algorithms and passes), tk.lattice.

import { strict, checks, TkError } from './diag.js';
import { IR, Fragment } from './ir.js';
import { cfg, ssa, edges, machine, REGS } from './frag.js';
import { RuleSet } from './rules.js';
import { Pass, Analysis, seq, fixpoint, when, choose } from './pass.js';
import { Lowering } from './lower.js';
import { attr } from './data.js';
import { StageGraph } from './stages.js';
import { asGraph, depthFirst, dominators, loops, scc } from './std/graph.js';
import { dataflow } from './std/dataflow.js';
import { sets, constants, TOP } from './std/lattice.js';
import { fold, dce, verifySSA } from './std/passes.js';
import { asm } from './std/asm.js';

const named = (name, o) => strict(o, () => name);

export const tk = named('tk', {
  ir: name => new IR(name),
  fragment: name => new Fragment(name),
  frag: named('tk.frag', { cfg, ssa, edges, machine }),
  rules: (name, ir) => new RuleSet(name, ir),
  pass: name => new Pass(name),
  analysis: (name, compute, opts) => new Analysis(name, compute, opts),
  seq,
  fixpoint,
  when,
  choose,
  lower: (from, to, name) => new Lowering(from, to, name),
  attr,
  graph: name => new StageGraph(name),
  view: named('tk.view', { graph: spec => asGraph(spec) }),
  std: named('tk.std', { fold, dce, verifySSA, dataflow, dominators, loops, scc, depthFirst, asm }),
  lattice: named('tk.lattice', { sets, constants, TOP }),
  regs: REGS,
  checks,
  TkError,
});
export { TkError };
