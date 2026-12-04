'use strict';
// The machine step: what the SM83 does between instructions, written in sem beside the instruction templates.
//
// Three templates, none of them fetched by the decoder (their `fetch` is empty):
//   cpu:halted    one M-cycle of HALT mode: wake when an enabled interrupt is requested, else idle
//   cpu:boundary  the instruction boundary: EI's pending enable takes effect
//   irq:dispatch  the interrupt dispatch: two idle cycles, push PC, jump to the vector of the lowest requested bit
// `step(st, io)` chooses among them and the instruction templates; it is the transition function of Chapter 1
// extended from "one instruction" to "one step of the CPU", and returns the M-cycles the step took.

const S = require('../sem/core.js');
const P = require('./spec.js');

const b = S.builder(P.machine);
const { c, loc, add, sub, and, or, not, eq, ite, slice, zext, set, store, tick } = b;
const t = b.t, let_ = b.let, if_ = b.if;

// an enabled interrupt is requested: IE and IF share a bit among their low five
const pendingBits = () => slice(and(loc('IE'), loc('IF')), 0, 5);
const pending = () => not(eq(pendingBits(), c(5, 0)));

const tpl = (id, mnemonic, body) => S.template({ id, mnemonic, length: 0, fetch: [], body });

b.reset();
const halted = tpl('cpu:halted', 'halted', [
  if_(pending(), [set('MODE', c(2, 0))], [tick()]),
]);

b.reset();
const boundary = tpl('cpu:boundary', 'boundary', [
  set('IME', or(loc('IME'), loc('EIP'))),
  set('EIP', c(1, 0)),
]);

// The dispatch reads IE and IF after pushing the high byte of PC: if that push wrote IE (SP was 0x0000, so
// SP - 1 is 0xFFFF), the interrupt it chose may no longer be enabled, and with none left PC becomes 0x0000.
b.reset();
const VEC = [0x40, 0x48, 0x50, 0x58, 0x60];
const dispatch = tpl('irq:dispatch', 'interrupt dispatch', [
  set('IME', c(1, 0)),
  tick(2),
  store(sub(loc('SP'), c(16, 1)), slice(loc('PC'), 8, 8)),
  let_('p', pendingBits()),
  store(sub(loc('SP'), c(16, 2)), slice(loc('PC'), 0, 8)),
  set('SP', sub(loc('SP'), c(16, 2))),
  let_('low', and(t('p'), sub(c(5, 0), t('p')))), // the lowest requested bit: highest priority
  set('IF', and(loc('IF'), not(zext(t('low'), 8)))),
  tick(),
  set('PC', VEC.reduceRight((rest, v, i) => ite(slice(t('p'), i, 1), c(16, v), rest), c(16, 0))),
]);

const templates = new Map([halted, boundary, dispatch].map((x) => [x.id, x]));
const compiled = new Map([...P.templates, ...templates].map(([id, x]) => [id, S.compileStmts(x.body).fn]));

// One step of the CPU. The HALT bug: the opcode after HALT is fetched without PC moving past it, so the
// instruction reads its operand bytes, and leaves PC, one byte early.
function step(st, io, evaluator = false) {
  const run = (x, pc0, imm, cyc) => {
    if (!evaluator) return compiled.get(x.id)(st, io, pc0, imm, cyc);
    const env = { st, tmp: {}, imm, pc0, cyc };
    S.execStmts(x.body, env, io);
    return env.cyc;
  };
  let cyc = 0;
  if (st.MODE === 1) { cyc = run(halted, st.PC, [], 0); if (st.MODE === 1) return cyc; }
  else if (st.MODE !== 0) return 1; // stopped or locked: idle (nothing in this book wakes a stopped CPU)
  if (st.IME && (st.IE & st.IF & 0x1f)) return run(dispatch, st.PC, [], cyc);
  run(boundary, st.PC, [], cyc);
  const pc0 = st.PC, imm = [], base = st.HBUG ? (pc0 - 1) & 0xffff : pc0;
  st.HBUG = 0;
  imm[0] = io.read(pc0, cyc++, 'fetch');
  if (imm[0] === 0xcb) imm[1] = io.read((base + 1) & 0xffff, cyc++, 'fetch');
  const x = P.decode(imm[0], imm[1]);
  st.PC = (base + x.length) & 0xffff;
  return run(x, base, imm, cyc);
}

module.exports = { templates, halted, boundary, dispatch, step, VEC };
