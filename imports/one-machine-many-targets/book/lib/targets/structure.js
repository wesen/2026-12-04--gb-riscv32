'use strict';
// Chapter 8: structured control flow, for a host such as WebAssembly that has no goto. The input is the graph of a
// program's blocks: an edge for each successor a block's residual program names as a constant, and a dispatcher,
// the root, with an edge to every block that control can reach without such a constant (the program's entry, and
// every place a return, a computed jump or the fallback can land). Every exit without a constant goes to the root.
//
//   graph(blocks, entries)   { nodes, succ, root }: nodes are block keys plus 'D', the dispatcher
//   dominators(g)            the immediate dominator of each node (Cooper, Harvey and Kennedy's iteration)
//   classify(g)              reverse postorder, back edges, and the retreating edges whose target does not dominate
//                            their source, which make the graph irreducible
//   structure(g)             the structured program, by Ramsey's recursive translation: a tree of WebAssembly's
//                            loop / block / if / br / br_table items, with { node } items that run a block and
//                            { fallback } items that interpret one instruction. An irreducible edge goes through the
//                            dispatcher.
//   verify(prog, g)          resolves every br by WebAssembly's frame rules and checks it reaches its edge's target
//   show(prog)               the program as WebAssembly text
//   walk(prog, g, m, ...)    runs the structured program by WebAssembly's rules beside a machine whose block cache holds
//                            the same blocks, checking at each node that the machine is at that node; counts each kind
//                            of transfer. lib/targets/wasm.js encodes the same program as a WebAssembly module.

const ROOT = 'D';
const exitsOf = (body, out = new Set()) => {
  for (const s of body) {
    if (s.s === 'set' && s.name === 'PC' && s.e.k === 'const') out.add(s.e.v);
    if (s.s === 'if') { exitsOf(s.then, out); exitsOf(s.else, out); }
  }
  return out;
};
// does any path of the residual program end with PC not a constant?
function dynamicExit(body) {
  let end = null;
  for (const s of body) {
    if (s.s === 'set' && s.name === 'PC') end = s.e.k === 'const' ? 'const' : 'dynamic';
    if (s.s === 'if') { if (dynamicExit(s.then) || dynamicExit(s.else)) return true; }
  }
  return end === 'dynamic';
}

// the block a constant successor names, as the emitted program of Chapter 7 links it
function targetKey(blocks, from, pc) {
  const b = +from.split(':')[0];
  if (pc < 0x4000 && blocks.has(`0:${pc}`) && !blocks.get(`0:${pc}`).promise) return `0:${pc}`;
  if (pc >= 0x4000 && pc < 0x8000 && b && blocks.has(`${b}:${pc}`)) return `${b}:${pc}`;
  return null;
}
function graph(blocks, entries) {
  const nodes = [ROOT, ...blocks.keys()], succ = new Map(nodes.map((n) => [n, []])), labels = new Map();
  for (const k of entries) if (blocks.has(k)) succ.get(ROOT).push(k);
  for (const [k, blk] of blocks) {
    const out = [];
    for (const t of exitsOf(blk.tpl.body)) { const tk = targetKey(blocks, k, t); if (tk) out.push([t, tk]); else out.push([t, ROOT]); }
    if (dynamicExit(blk.tpl.body)) out.push([null, ROOT]);
    labels.set(k, out);
    for (const [, tk] of out) if (!succ.get(k).includes(tk)) succ.get(k).push(tk);
  }
  return { nodes, succ, root: ROOT, exits: labels, blocks };
}

// The blocks the dispatcher must be able to enter: any block no constant exit names, and every block that starts
// where a call returns to. Code discovery's result `disc` gives the calls.
function entriesOf(disc, blocks, controlOf) {
  const named = new Set();
  for (const [k, blk] of blocks) for (const t of exitsOf(blk.tpl.body)) { const tk = targetKey(blocks, k, t); if (tk) named.add(tk); }
  const out = new Set([...blocks.keys()].filter((k) => !named.has(k)));
  for (const [k, d] of disc.found) {
    const [b, pc] = k.split(':').map(Number);
    if (!controlOf(d.tpl, pc, d.bytes).call) continue;
    const n = pc + d.len;
    for (const kk of [`0:${n}`, ...[1, 2, 3].map((x) => `${x}:${n}`), `${b}:${n}`]) if (blocks.has(kk)) out.add(kk);
  }
  return [...out];
}

function order(g) {
  const seen = new Set(), post = [];
  const dfs = (n) => { seen.add(n); for (const s of g.succ.get(n)) if (!seen.has(s)) dfs(s); post.push(n); };
  dfs(g.root);
  const rpo = post.reverse(), num = new Map(rpo.map((n, i) => [n, i]));
  return { rpo, num };
}
function dominators(g) {
  const { rpo, num } = order(g), preds = new Map(rpo.map((n) => [n, []]));
  for (const n of rpo) for (const s of g.succ.get(n)) if (num.has(s)) preds.get(s).push(n);
  const idom = new Map([[g.root, g.root]]);
  const meet = (a, b) => { while (a !== b) { while (num.get(a) > num.get(b)) a = idom.get(a); while (num.get(b) > num.get(a)) b = idom.get(b); } return a; };
  for (let changed = true; changed;) {
    changed = false;
    for (const n of rpo) {
      if (n === g.root) continue;
      let d = null;
      for (const p of preds.get(n)) if (idom.has(p)) d = d === null ? p : meet(p, d);
      if (idom.get(n) !== d) { idom.set(n, d); changed = true; }
    }
  }
  return { idom, rpo, num, preds };
}
const dominates = (idom, a, b) => { for (let x = b; ; x = idom.get(x)) { if (x === a) return true; if (x === idom.get(x)) return false; } };
function classify(g) {
  const d = dominators(g), back = [], irreducible = [];
  for (const n of d.rpo) for (const s of g.succ.get(n)) {
    if (d.num.get(s) <= d.num.get(n)) (dominates(d.idom, s, n) ? back : irreducible).push([n, s]);
  }
  return { ...d, back, irreducible };
}

// Ramsey's translation. A node is a loop header if a back edge enters it, and a merge node if two or more forward
// edges do. A node's code is placed inside one `block` for each of its children in the dominator tree that is a
// merge node, so that a branch to that child is a `br` out of the block; any other child is placed where its only
// predecessor branches to it.
//
// The result uses WebAssembly's constructs and counts its frames by WebAssembly's rules: `loop`, `block` and `if`
// each make one frame (an `if`'s two arms share one), and `br n` names the n-th enclosing frame, 0 the innermost.
// A node is { node, key, exits }, exits naming the dispatcher for an irreducible edge: it runs the block and keeps the PC it leaves at, which the `if` chain after it tests,
// constant exits first; the last arm is the `else`. The dispatcher is a `loop` whose body nests one `block` per arm
// around a `br_table` on PC: arm i's code follows the i-th block's end, and the last arm, the table's default, is the
// fallback, which interprets one instruction and starts the dispatcher again.
function structure(g) {
  // An irreducible edge enters a cycle away from its header. It goes through the dispatcher instead, which must then
  // be able to enter its target: add that edge to the root and look again, until no edge is irreducible.
  const irr = new Set();
  let c = classify(g);
  while (c.irreducible.length) {
    for (const [a, t] of c.irreducible) { irr.add(`${a}>${t}`); if (!g.succ.get(g.root).includes(t)) g.succ.get(g.root).push(t); }
    const keep = g.succ;
    g = { ...g, succ: new Map([...keep].map(([n, ss]) => [n, ss.filter((t) => !irr.has(`${n}>${t}`))])) };
    g.succ.set(g.root, keep.get(g.root));
    c = classify(g);
  }
  const children = new Map(c.rpo.map((n) => [n, []]));
  for (const n of c.rpo) if (n !== g.root) children.get(c.idom.get(n)).push(n);
  const fwdIn = new Map(c.rpo.map((n) => [n, 0])), header = new Set([g.root]);
  for (const n of c.rpo) for (const s of g.succ.get(n)) {
    if (irr.has(`${n}>${s}`)) continue;
    if (c.num.get(s) <= c.num.get(n)) header.add(s); else fwdIn.set(s, fwdIn.get(s) + 1);
  }
  const merge = (n) => fwdIn.get(n) >= 2;
  // ctx: the enclosing frames, innermost first: { loop: x }, { follow: y } for a block that ends before y, { if: 1 }
  const doTree = (x, ctx) => {
    const ms = children.get(x).filter(merge).sort((a, b) => c.num.get(b) - c.num.get(a));
    return header.has(x) ? [{ loop: true, label: x, body: nodeWithin(x, ms, [{ loop: x }, ...ctx]) }] : nodeWithin(x, ms, ctx);
  };
  const nodeWithin = (x, ys, ctx) => {
    if (!ys.length) return x === g.root ? dispatcher(ctx) : [{ node: true, key: x, exits: g.exits.get(x).map(([pc, t]) => [pc, irr.has(`${x}>${t}`) ? g.root : t]) }, ...chain(x, ctx)];
    const [y, ...rest] = ys;
    return [{ block: true, label: y, body: nodeWithin(x, rest, [{ follow: y }, ...ctx]) }, ...doTree(y, ctx)];
  };
  // the tests of PC after node x: constants first, then the exit with no constant
  const chain = (x, ctx) => {
    const arms = g.exits.get(x).slice().sort((a, b) => (a[0] === null) - (b[0] === null));
    const go = (i, ctx2) => {
      const [pc, t] = arms[i];
      if (i === arms.length - 1) return doBranch(x, t, ctx2);
      const inner = [{ if: 1 }, ...ctx2];
      return [{ if: true, pc, then: doBranch(x, t, inner), else: go(i + 1, inner) }];
    };
    return arms.length ? go(0, ctx) : [];
  };
  const dispatcher = (ctx) => {
    const keys = g.succ.get(g.root), n = keys.length;
    // blocks B_0 (innermost) to B_n; arm i's code follows B_i's end and lies inside B_{i+1} to B_n
    const frames = (i) => [...Array(n - i)].map((_, j) => ({ follow: `arm ${i + 1 + j}` }));
    let items = [{ br_table: true, keys, depths: keys.map((_, i) => i), default: n }];
    for (let i = 0; i <= n; i++) {
      const inner = [...frames(i), ...ctx];
      const code = i < n ? doBranch(g.root, keys[i], inner) : [{ fallback: true }, { br: depth(inner, (e) => e.loop === g.root), to: g.root, viaDispatch: true }];
      items = [{ block: true, label: `arm ${i}`, arm: i, to: i < n ? keys[i] : 'fallback', body: items }, ...code];
    }
    return items;
  };
  const depth = (ctx, f) => { const d = ctx.findIndex(f); if (d < 0) throw new Error('no enclosing frame'); return d; };
  const doBranch = (x, t, ctx) => {
    if (t === g.root || irr.has(`${x}>${t}`)) return [{ br: depth(ctx, (e) => e.loop === g.root), to: g.root, viaDispatch: true }];
    if (c.num.get(t) <= c.num.get(x)) return [{ br: depth(ctx, (e) => e.loop === t), to: t }];
    if (merge(t)) return [{ br: depth(ctx, (e) => e.follow === t), to: t }];
    return doTree(t, ctx);
  };
  return { prog: doTree(g.root, []), classes: c, irreducible: [...irr].map((e) => e.split('>')), entries: g.succ.get(g.root).slice(), header, merge: [...fwdIn].filter(([, v]) => v >= 2).map(([k]) => k) };
}

// The static check: resolve every `br` and every arm of the `br_table` by WebAssembly's frame rules, without running
// anything, and confirm it reaches the node its graph edge names. A `br` to a loop reaches the loop's first node; a
// `br` to a block reaches the first node after the block's end; a branch to the dispatcher reaches its `br_table`.
// Every edge of every node, taken or not in a run, is checked, and the fallback's return to the dispatcher. Returns
// the number of edges checked.
function verify(prog, g) {
  let edges = 0;
  // the node (or 'dispatch', 'fallback') control first reaches from items, with frames the enclosing frames
  const arrive = (items, frames) => {
    const it = items[0];
    if (!it) { if (!frames.length || frames[0].kind === 'if') throw new Error('falls off the end'); const f = frames[0]; return f.kind === 'block' ? arrive(f.after, f.outer) : arrive([], f.outer); }
    if (it.node) return it.key;
    if (it.br_table) return 'dispatch';
    if (it.fallback) return 'fallback';
    if (it.loop) return arrive(it.body, [{ kind: 'loop', it, outer: frames }, ...frames]);
    if (it.block) return arrive(it.body, [{ kind: 'block', it, after: items.slice(1), outer: frames }, ...frames]);
    if (it.br !== undefined) {
      const f = frames[it.br];
      if (!f || f.kind === 'if') throw new Error(`br ${it.br} names no loop or block`);
      return f.kind === 'loop' ? arrive([f.it], f.outer) : arrive(f.after, f.outer);
    }
    throw new Error('an if before a node');
  };
  const want = (t) => (t === g.root ? 'dispatch' : t);
  const visit = (items, frames) => {
    items.forEach((it, i) => {
      if (it.loop) visit(it.body, [{ kind: 'loop', it, outer: frames }, ...frames]);
      else if (it.block) visit(it.body, [{ kind: 'block', it, after: items.slice(i + 1), outer: frames }, ...frames]);
      else if (it.br_table) {
        it.keys.forEach((k, j) => { const f = frames[it.depths[j]]; if (arrive(f.after, f.outer) !== k) throw new Error(`br_table arm ${j} misses ${k}`); edges++; });
        const f = frames[it.default]; if (arrive(f.after, f.outer) !== 'fallback') throw new Error('br_table default misses the fallback');
      } else if (it.node) {
        // walk the if chain that follows: each arm must reach its exit's target
        let rest = items.slice(i + 1), fr = frames;
        const arms = it.exits.slice().sort((a, b) => (a[0] === null) - (b[0] === null));
        arms.forEach(([pc, t], j) => {
          if (j < arms.length - 1) {
            const iff = rest[0];
            if (!iff || !iff.if || iff.pc !== pc) throw new Error(`no test for 0x${pc.toString(16)} after ${it.key}`);
            const inner = [{ kind: 'if', outer: fr }, ...fr];
            if (arrive(iff.then, inner) !== want(t)) throw new Error(`${it.key} to ${t} arrives elsewhere`);
            rest = iff.else; fr = inner;
          } else if (arrive(rest, fr) !== want(t)) throw new Error(`${it.key} to ${t} arrives elsewhere`);
          edges++;
        });
      } else if (it.fallback) {
        if (arrive(items.slice(i + 1), frames) !== 'dispatch') throw new Error('the fallback does not return to the dispatcher');
      } else if (it.if) { visit(it.then, [{ kind: 'if', outer: frames }, ...frames]); visit(it.else, [{ kind: 'if', outer: frames }, ...frames]); }
    });
  };
  visit(prog, []);
  return edges;
}

// The structured program as WebAssembly text, with each `br`'s target and each node's block in comments. A block is
// named by its address (and its bank, in the switchable region), or by names.get(key) when given.
function show(prog, { names = new Map() } = {}, ind = '') {
  const out = [], hex = (v) => `0x${v.toString(16).toUpperCase().padStart(4, '0')}`;
  const nm = (k) => { if (names.has(k)) return names.get(k); if (!/^\d+:\d+$/.test(k)) return k; const [b, pc] = k.split(':').map(Number); return pc >= 0x4000 && pc < 0x8000 ? `${b}:${hex(pc)}` : hex(pc); };
  const sub = (items) => show(items, { names }, ind + '  ');
  for (const it of prog) {
    if (it.loop) { out.push(`${ind}loop ;; ${it.label === ROOT ? 'the dispatcher' : nm(it.label)}`); out.push(...sub(it.body)); out.push(`${ind}end`); }
    else if (it.block) { out.push(`${ind}block ;; ${it.arm !== undefined ? (it.to === 'fallback' ? 'the fallback follows' : `entry ${nm(it.to)} follows`) : `${nm(it.label)} follows`}`); out.push(...sub(it.body)); out.push(`${ind}end`); }
    else if (it.br_table) out.push(`${ind}br_table ${it.depths.join(' ')} ${it.default} ;; on PC`);
    else if (it.fallback) out.push(`${ind}call $interpret`);
    else if (it.br !== undefined) out.push(`${ind}br ${it.br} ;; ${it.viaDispatch ? 'the dispatcher' : nm(it.to)}`);
    else if (it.node) out.push(`${ind}call $block ;; ${nm(it.key)}`);
    else if (it.if) {
      out.push(`${ind}if ;; PC = ${hex(it.pc)}`); out.push(...sub(it.then));
      out.push(`${ind}else`); out.push(...sub(it.else)); out.push(`${ind}end`);
    }
  }
  return out;
}

const keyAt = (g, m) => { const pc = m.st.PC; const own = `0:${pc}`, banked = `${m.bank}:${pc}`; return g.blocks.has(own) && !g.blocks.get(own).promise ? own : g.blocks.has(banked) ? banked : null; };

// Run the structured program by WebAssembly's rules beside the machine m, whose block cache holds g's blocks, until
// the CPU halts. Each node checks that the machine is at its block. Counts how each block reached the next: by code
// placed after it ('inline'), by a br, or through the dispatcher; and the instructions the fallback interprets.
function walk(prog, g, m, { limit = 1e7 } = {}) {
  const count = { inline: 0, br: 0, dispatch: 0, fallback: 0, nodes: 0 };
  let pc = 0, pending = false;
  // run a list of items; returns { depth } for a br out of the list, { halt } when the CPU stops, null when it falls through
  const runList = (items) => { for (const it of items) { const r = runItem(it); if (r) return r; } return null; };
  const leave = (r) => (r.halt ? r : r.depth === 0 ? null : { depth: r.depth - 1 });
  const runItem = (it) => {
    if (it.loop) { for (;;) { const r = runList(it.body); if (r && !r.halt && r.depth === 0) continue; return r && leave(r); } }
    if (it.block) { const r = runList(it.body); return r && leave(r); }
    if (it.if) { const r = runList(pc === it.pc ? it.then : it.else); return r && leave(r); }
    if (it.br !== undefined) { if (pending) { count[it.viaDispatch ? 'dispatch' : 'br']++; pending = false; } return { depth: it.br }; }
    if (it.br_table) { const i = it.keys.indexOf(keyAt(g, m)); return { depth: i < 0 ? it.default : it.depths[i] }; }
    if (it.fallback) { m.step(); count.fallback++; return m.st.MODE !== 0 ? { halt: true } : null; }
    if (it.node) {
      const k = keyAt(g, m);
      if (k !== it.key) throw new Error(`structured program at ${it.key}, machine at ${k}`);
      if (++count.nodes > limit) throw new Error('limit');
      if (pending) { count.inline++; pending = false; }
      // the block runs whole, as in Chapter 7's emitted program, which has no devices to stop it
      m.after(g.blocks.get(k).fn(m.st, m.io, 0, [], 0), 'block');
      if (m.st.MODE !== 0) return { halt: true };
      pc = m.st.PC; pending = true;
      return null;
    }
    throw new Error('unknown item');
  };
  runList(prog);
  return count;
}

module.exports = { ROOT, entriesOf, graph, dominators, classify, structure, verify, show, walk, keyAt, exitsOf, dynamicExit };
