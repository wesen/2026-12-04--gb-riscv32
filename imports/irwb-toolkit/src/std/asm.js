// std/asm.js — assembly text from a machine IR's templates ({d} the value's register, {0} {1} its arguments', {t0}
// {t1} its branch targets, {name} an attribute). Every line keeps the value it came from, so a line can be traced.

import { TkError } from '../diag.js';
import { traceOf, trace } from '../ir.js';

function fill(t, v) {
  return t.replace(/\{(\w+)\}/g, (_, k) => {
    if (k === 'd') return v.reg;
    if (/^\d+$/.test(k)) return v.arg(Number(k)).reg;
    if (/^t\d+$/.test(k)) return `.${v.targets[Number(k.slice(1))].name}`;
    if (k in v.attrs) return String(v.attrs[k]);
    throw new TkError(
      `asm template '${t}' of ${v.kind}: no {${k}} (it has {d}, {0}…, {t0}…, and the attrs ${Object.keys(v.attrs).join(', ') || 'none'})`,
    );
  });
}

export function asm(mod) {
  if (!mod.ir.machine)
    throw new TypeError(`asm(…) needs a machine IR (.use(tk.frag.machine)); ${mod.ir.name} is not one`);
  const lines = [];
  for (const f of mod.fns) {
    lines.push({ text: `${f.name}:`, value: null });
    for (const b of f.blocks) {
      lines.push({ text: `.${b.name}:`, value: null });
      for (const v of b.values()) {
        if (v.kind === 'phi') {
          lines.push({
            text: `  # ${v.reg} = phi ${v.args.map((a, i) => `${v.incomingBlocks[i].name}: ${a.reg}`).join(', ')}`,
            value: v,
          });
          continue;
        }
        const tpl = v.spec.asm ?? v.ir.machine.asm[v.kind];
        if (tpl === undefined)
          throw new TkError(`${v.ir.name} op '${v.kind}' has no asm template: give it { asm: '…' }`);
        for (const t of [].concat(tpl)) lines.push({ text: `  ${fill(t, v)}`, value: v });
      }
    }
  }
  const text = lines.map(l => l.text).join('\n');
  return {
    lines,
    /** line n (1-based) with its value; .trace() follows it back to the source */
    line(n) {
      const l = lines[n - 1];
      if (!l) throw new RangeError(`asm has ${lines.length} lines: line(${n}) does not exist`);
      return {
        ...l,
        trace: () =>
          traceOf([
            { ir: 'asm', text: `${String(n).padStart(3)}  ${l.text.trim()}`, how: '' },
            ...(l.value ? trace(l.value).rows : []),
          ]),
      };
    },
    find: re => lines.findIndex(l => re.test(l.text)) + 1,
    toString: () => text,
    print() {
      console.log(text);
      return this;
    },
  };
}
