'use strict';
// Host IR's text form: what each pass prints, what the tests and the runtime
// are written in, and what the workbench shows. print(parse(t)) === t for any t
// that print made, and parse(print(m)) has m's meaning.
//
//   global ROM rom u8[32768] = base64:... global OPS table u32[256] = [0,...]
//   refs [0:op_00, ...]
//       globals: name, region, element type and count, data, and the elements
//       that hold a function's address
//   func rd(%0, %1) -> 1 {
//       a function: its parameters and how many values it returns; `-> 0
//       noinline {`: one the inliner must leave alone; `noinline host {`: one
//       the program's host provides (its body says what it may read and write,
//       for the passes; a call to it goes to the host)
//     local a, b
//       the variables lget and lset name, before SSA
//   b0:
//       a block; `b3(%7, %8):` takes parameters
//     %2 = const 0x8000
//       one instruction a line; `@origin` at the end of the line
//     %3 = ltu %0, %2 %4 = load.u8 rom %0 + 0x10
//       load.u8 load.s8 load.u16 load.s16 load.32: region, address, offset
//     store.8 ram %0 + 0x0, %4 %5 = call rd(%0, %1) call sync_at(%1) %6 = calli
//     %5(%0) br %3, b1, b2(%4) br %c, a, b !unlikely
//       a branch may say how often its then edge is taken: !likely or !unlikely
//     jump b3(%1) switch %3 [0x10 -> b4, 0x20 -> b5(%1)] default b6 ret %3 ret
//     trap
//   }
const IR = require('./ir.js');

// global NAME REGION TYPE[N], then `= DATA` and `refs [...]` if it has them
// a function's first line: name, parameters, results, attributes
const FUNC_LINE = new RegExp(
  String.raw`^func\s+([\w$.]+)\((.*)\)\s*->\s*([01])` +
    String.raw`(\s+noinline)?(\s+host)?\s*\{$`,
);
const GLOBAL_LINE = new RegExp(
  String.raw`^global\s+([\w$]+)\s+(\w+)\s+(u8|u16|u32)\[(\d+)\]` +
    String.raw`(?:\s*=\s*(base64:\S*|\[[^\]]*\]))?` +
    String.raw`(?:\s+refs\s+\[(.*)\])?$`,
);
// store.W REGION ADDRESS + OFFSET, VALUE
const STORE_LINE = new RegExp(
  String.raw`^store\.(8|16|32)\s+(\w+)\s+(%[\w$]+)` +
    String.raw`(?:\s*\+\s*([^,\s]+))?\s*,\s*(%[\w$]+)$`,
);

const hex = (k) => `0x${(k >>> 0).toString(16)}`;
const val = (v) => `%${v}`;
const edge = (e) =>
  e.args.length ? `${e.label}(${e.args.map(val).join(', ')})` : e.label;
const at = (o) => (o === undefined ? '' : ` @${o}`);

function inst(i) {
  const lhs = i.v !== undefined ? `${val(i.v)} = ` : '';
  const a = i.a.map(val);
  let rhs;
  switch (i.op) {
    case 'const':
      rhs = `const ${hex(i.k)}`;
      break;
    case 'gaddr':
      rhs = `gaddr ${i.g}`;
      break;
    case 'faddr':
      rhs = `faddr ${i.f}`;
      break;
    case 'load':
      {
        const kind = i.w === 32 ? '' : i.s ? 's' : 'u';
        rhs = `load.${kind}${i.w} ${i.r} ${a[0]} + ${hex(i.off || 0)}`;
      }
      break;
    case 'store':
      rhs = `store.${i.w} ${i.r} ${a[0]} + ${hex(i.off || 0)}, ${a[1]}`;
      break;
    case 'call':
      rhs = `call ${i.f}(${a.join(', ')})`;
      break;
    case 'calli':
      rhs = `calli ${a[0]}(${a.slice(1).join(', ')})`;
      break;
    case 'lget':
      rhs = `lget ${i.l}`;
      break;
    case 'lset':
      rhs = `lset ${i.l}, ${a[0]}`;
      break;
    default:
      rhs = `${i.op} ${a.join(', ')}`;
  }
  return `  ${lhs}${rhs}${at(i.o)}`;
}
function term(t) {
  switch (t.op) {
    case 'jump':
      return `  jump ${edge(t.to)}${at(t.o)}`;
    case 'br': {
      const hint = t.hint ? ` !${t.hint}` : '';
      const edges = `${edge(t.then)}, ${edge(t.else)}`;
      return `  br ${val(t.a[0])}, ${edges}${hint}${at(t.o)}`;
    }
    case 'switch': {
      const cases = t.cases.map(([k, e]) => `${hex(k)} -> ${edge(e)}`);
      const dflt = `default ${edge(t.dflt)}`;
      return `  switch ${val(t.a[0])} [${cases.join(', ')}] ${dflt}${at(t.o)}`;
    }
    case 'ret':
      return `  ret${t.a.length ? ' ' + val(t.a[0]) : ''}${at(t.o)}`;
    case 'trap':
      return `  trap${at(t.o)}`;
  }
  throw new Error(`term ${t.op}`);
}
function printFunc(f) {
  const params = f.params.map(val).join(', ');
  const noinline = (f.noinline ? ' noinline' : '') + (f.host ? ' host' : '');
  let s = `func ${f.name}(${params}) -> ${f.ret}${noinline} {\n`;
  if (f.locals.length) s += `  local ${f.locals.join(', ')}\n`;
  for (const b of f.blocks) {
    const params = b.params.length ? `(${b.params.map(val).join(', ')})` : '';
    s += `${b.label}${params}:\n`;
    for (const i of b.insts) s += inst(i) + '\n';
    s += term(b.term) + '\n';
  }
  return s + '}\n';
}
function printGlobal(g) {
  let s = `global ${g.name} ${g.region} ${g.type}[${g.n}]`;
  if (g.data !== undefined)
    s +=
      typeof g.data === 'string'
        ? ` = base64:${g.data}`
        : ` = [${g.data.join(',')}]`;
  if (g.refs && g.refs.length)
    s += ` refs [${g.refs.map(([i, fn]) => `${i}:${fn}`).join(', ')}]`;
  return s + '\n';
}
const print = (m) =>
  m.globals.map(printGlobal).join('') +
  (m.globals.length ? '\n' : '') +
  m.funcs.map(printFunc).join('\n');

// ------------------------------------------------------------------ parsing
// Value names in the text are numbers (%12); a name that is not a number (%a,
// %cyc) is numbered on first sight, so hand-written code may use names.
function parse(text) {
  const m = { globals: [], funcs: [] };
  const lines = text.split('\n');
  let f = null,
    b = null,
    names = null,
    ln = 0;
  const fail = (msg) => {
    throw new Error(`Host IR text, line ${ln}: ${msg}\n  ${lines[ln - 1]}`);
  };
  const value = (s) => {
    s = s.trim();
    if (!s.startsWith('%')) fail(`expected a value, got "${s}"`);
    const n = s.slice(1);
    if (/^\d+$/.test(n)) {
      f.next = Math.max(f.next, +n + 1);
      return +n;
    }
    if (!names.has(n)) names.set(n, `?${n}`);
    return names.get(n);
  };
  const list = (s) => (s.trim() ? splitTop(s).map(value) : []);
  const edgeOf = (s) => {
    const mm = /^([\w.$]+)(?:\((.*)\))?$/.exec(s.trim());
    if (!mm) fail(`expected an edge, got "${s}"`);
    return { label: mm[1], args: mm[2] ? list(mm[2]) : [] };
  };
  const num = (s) => {
    const k = Number(s.trim());
    if (!Number.isFinite(k)) fail(`expected a number, got "${s}"`);
    return k >>> 0;
  };
  for (const raw of lines) {
    ln++;
    const line = raw.replace(/\s*;.*$/, '');
    if (!line.trim()) continue;
    let o,
      body = line;
    const om = / @(\S+)\s*$/.exec(line);
    if (om) {
      o = om[1];
      body = line.slice(0, om.index);
    }
    const s = body.trim();
    if (!f) {
      let mm = GLOBAL_LINE.exec(s);
      if (mm) {
        const g = { name: mm[1], region: mm[2], type: mm[3], n: +mm[4] };
        if (mm[5])
          g.data = mm[5].startsWith('base64:')
            ? mm[5].slice(7)
            : mm[5]
                .slice(1, -1)
                .split(',')
                .filter((x) => x.trim())
                .map(num);
        if (mm[6])
          g.refs = mm[6].split(',').map((x) => {
            const [i, fn] = x.trim().split(':');
            return [+i, fn];
          });
        m.globals.push(g);
        continue;
      }
      mm = FUNC_LINE.exec(s);
      if (!mm) fail('expected a global or a function');
      f = {
        name: mm[1],
        params: [],
        ret: +mm[3],
        locals: [],
        blocks: [],
        next: 0,
      };
      if (mm[4]) f.noinline = true;
      if (mm[5]) f.host = true;
      names = new Map();
      f.params = list(mm[2]);
      continue;
    }
    if (s === '}') {
      finish(f, names);
      m.funcs.push(f);
      f = null;
      b = null;
      continue;
    }
    let mm = /^local\s+(.*)$/.exec(s);
    if (mm && !b) {
      f.locals.push(...mm[1].split(',').map((x) => x.trim()));
      continue;
    }
    mm = /^([\w$.]+)(?:\((.*)\))?:$/.exec(s);
    if (mm) {
      b = {
        label: mm[1],
        params: mm[2] ? list(mm[2]) : [],
        insts: [],
        term: null,
      };
      f.blocks.push(b);
      continue;
    }
    if (!b) fail('an instruction outside a block');
    if (b.term) fail('an instruction after the terminator');
    const t = terminator(s);
    if (t) {
      if (o !== undefined) t.o = o;
      b.term = t;
      continue;
    }
    const i = instruction(s);
    if (o !== undefined) i.o = o;
    b.insts.push(i);
  }
  if (f) fail('a function without its closing brace');
  return m;

  function terminator(s) {
    let mm;
    if ((mm = /^jump\s+(.*)$/.exec(s)))
      return { op: 'jump', to: edgeOf(mm[1]) };
    if ((mm = /^br\s+(.*?)(?:\s+!(likely|unlikely))?$/.exec(s))) {
      const p = splitTop(mm[1]);
      if (p.length !== 3) fail('br takes a value and two edges');
      return {
        op: 'br',
        a: [value(p[0])],
        then: edgeOf(p[1]),
        else: edgeOf(p[2]),
        ...(mm[2] ? { hint: mm[2] } : {}),
      };
    }
    if ((mm = /^switch\s+(%[\w$]+)\s*\[(.*)\]\s*default\s+(.*)$/.exec(s))) {
      const cases = mm[2].trim()
        ? splitTop(mm[2]).map((c) => {
            const [k, e] = c.split('->');
            return [num(k), edgeOf(e)];
          })
        : [];
      return { op: 'switch', a: [value(mm[1])], cases, dflt: edgeOf(mm[3]) };
    }
    if ((mm = /^ret(?:\s+(.*))?$/.exec(s)))
      return { op: 'ret', a: mm[1] ? [value(mm[1])] : [] };
    if (s === 'trap') return { op: 'trap' };
    return null;
  }
  function instruction(s) {
    let v,
      rhs = s,
      mm = /^(%[\w$]+)\s*=\s*(.*)$/.exec(s);
    if (mm) {
      v = value(mm[1]);
      rhs = mm[2];
    }
    const withV = (i) => (v !== undefined ? { v, ...i } : i);
    if ((mm = /^const\s+(\S+)$/.exec(rhs)))
      return withV({ op: 'const', a: [], k: num(mm[1]) });
    if ((mm = /^gaddr\s+([\w$]+)$/.exec(rhs)))
      return withV({ op: 'gaddr', a: [], g: mm[1] });
    if ((mm = /^faddr\s+([\w$.]+)$/.exec(rhs)))
      return withV({ op: 'faddr', a: [], f: mm[1] });
    if (
      (mm =
        /^load\.([us]?)(8|16|32)\s+(\w+)\s+(%[\w$]+)(?:\s*\+\s*(\S+))?$/.exec(
          rhs,
        ))
    ) {
      const i = { op: 'load', a: [value(mm[4])], w: +mm[2], r: mm[3] };
      if (mm[1] === 's') i.s = true;
      i.off = mm[5] ? num(mm[5]) : 0;
      return withV(i);
    }
    if ((mm = STORE_LINE.exec(rhs)))
      return {
        op: 'store',
        a: [value(mm[3]), value(mm[5])],
        w: +mm[1],
        r: mm[2],
        off: mm[4] ? num(mm[4]) : 0,
      };
    if ((mm = /^call\s+([\w$.]+)\((.*)\)$/.exec(rhs)))
      return v !== undefined
        ? { v, op: 'call', a: list(mm[2]), f: mm[1] }
        : { op: 'call', a: list(mm[2]), f: mm[1], void: true };
    if ((mm = /^calli\s+(%[\w$]+)\((.*)\)$/.exec(rhs))) {
      const a = [value(mm[1]), ...list(mm[2])];
      return v !== undefined
        ? { v, op: 'calli', a }
        : { op: 'calli', a, void: true };
    }
    if ((mm = /^lget\s+([\w$]+)$/.exec(rhs)))
      return withV({ op: 'lget', a: [], l: mm[1] });
    if ((mm = /^lset\s+([\w$]+)\s*,\s*(%[\w$]+)$/.exec(rhs)))
      return { op: 'lset', a: [value(mm[2])], l: mm[1] };
    if (
      (mm = /^(\w+)\s+(.*)$/.exec(rhs)) &&
      IR.OPS[mm[1]] &&
      IR.OPS[mm[1]].pure
    )
      return withV({ op: mm[1], a: list(mm[2]) });
    fail(`unknown instruction "${rhs}"`);
  }
}
// split at top-level commas (not inside parentheses or brackets)
function splitTop(s) {
  const out = [];
  let depth = 0,
    cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
// named values (%a) get numbers after the numbered ones
function finish(f, names) {
  const map = new Map();
  for (const [, ph] of names) map.set(ph, f.next++);
  if (!map.size) return;
  const r = (v) => (map.has(v) ? map.get(v) : v);
  f.params = f.params.map(r);
  for (const b of f.blocks) {
    b.params = b.params.map(r);
    for (const i of b.insts) {
      i.a = i.a.map(r);
      if (i.v !== undefined) i.v = r(i.v);
    }
    const t = b.term;
    if (t) {
      if (t.a) t.a = t.a.map(r);
      for (const e of IR.edges(t)) e.args = e.args.map(r);
    }
  }
}

module.exports = { print, printFunc, parse, inst, term };
