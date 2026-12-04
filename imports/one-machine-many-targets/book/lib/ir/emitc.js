'use strict';
// Dialect w to C: one function per block, `static uint32_t NAME(St *st)`, returning the M-cycles of the path it
// took. Every M-cycle is a constant here: a bus access passes the cycle it happens at, and each exit returns its
// path's total, both taken from the IR's attributes. Each statement carries its origin as a comment. With
// busCalls, a bus access calls the runtime's bus_rd and bus_wr instead of its inline rd and wr.
const hexu = (v) => `0x${(v >>> 0).toString(16)}u`;
function emitC(block, name, { origins = true, busCalls = false } = {}) {
  let src = `static uint32_t ${name}(St *st) {\n`;
  const walk = (region, ind) => {
    for (const o of region) {
      const v = `v${o.id}`, a = o.args.map((x) => `v${x}`), at = o.attrs;
      const c = origins && o.origin ? `  /* ${o.origin} */` : '';
      switch (o.op) {
        case 'if': src += `${ind}if (${a[0]}) {\n`; walk(o.regions[0], ind + '  '); src += `${ind}} else {\n`; walk(o.regions[1], ind + '  '); src += `${ind}}\n`; break;
        case 'exit': for (const [n, x] of Object.entries(at.locs)) src += `${ind}st->${n} = v${x};\n`; src += `${ind}return ${at.cycles};\n`; break;
        case 'w.const': src += `${ind}const uint32_t ${v} = ${hexu(at.v)};\n`; break;
        case 'w.get': src += `${ind}const uint32_t ${v} = st->${at.loc};${c}\n`; break;
        case 'w.add': src += `${ind}const uint32_t ${v} = ${a[0]} + ${a[1]};${c}\n`; break;
        case 'w.sub': src += `${ind}const uint32_t ${v} = ${a[0]} - ${a[1]};${c}\n`; break;
        case 'w.and': src += `${ind}const uint32_t ${v} = ${a[0]} & ${a[1]};${c}\n`; break;
        case 'w.or': src += `${ind}const uint32_t ${v} = ${a[0]} | ${a[1]};${c}\n`; break;
        case 'w.xor': src += `${ind}const uint32_t ${v} = ${a[0]} ^ ${a[1]};${c}\n`; break;
        case 'w.shl': src += `${ind}const uint32_t ${v} = ${a[0]} << ${at.k};${c}\n`; break;
        case 'w.shr': src += `${ind}const uint32_t ${v} = ${a[0]} >> ${at.k};${c}\n`; break;
        case 'w.eq': src += `${ind}const uint32_t ${v} = ${a[0]} == ${a[1]};${c}\n`; break;
        case 'w.ltu': src += `${ind}const uint32_t ${v} = ${a[0]} < ${a[1]};${c}\n`; break;
        case 'w.sel': src += `${ind}const uint32_t ${v} = ${a[0]} ? ${a[1]} : ${a[2]};${c}\n`; break;
        case 'w.ram.ld8': src += `${ind}const uint32_t ${v} = RAM[${a[0]} & 0x7fffu];${c}\n`; break;
        case 'w.ram.st8': src += `${ind}RAM[${a[0]} & 0x7fffu] = (uint8_t)${a[1]};${c}\n`; break;
        case 'w.bus.rd': src += `${ind}const uint32_t ${v} = ${busCalls ? 'bus_rd' : 'rd'}(${a[0]}, ${at.cycle});${c}\n`; break;
        case 'w.bus.wr': src += `${ind}${busCalls ? 'bus_wr' : 'wr'}(${a[0]}, ${a[1]}, ${at.cycle});${c}\n`; break;
        default: throw new Error(`emitC: ${o.op}`);
      }
    }
  };
  walk(block.body, '  ');
  return src + '}\n';
}
module.exports = { emitC };
