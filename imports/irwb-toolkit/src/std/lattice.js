// std/lattice.js — lattices to spread into a dataflow problem.

export const sets = {
  bottom: () => new Set(),
  join: (a, b) => {
    const u = new Set(a);
    for (const x of b) u.add(x);
    return u;
  },
  equal: (a, b) => a.size === b.size && [...a].every(x => b.has(x)),
};

/** a flat lattice of constants: undefined (nothing yet) < a value < TOP (not a constant) */
export const TOP = Symbol('top');
export const constants = {
  bottom: () => new Map(),
  join: (a, b) => {
    const m = new Map(a);
    for (const [k, v] of b) m.set(k, !m.has(k) || m.get(k) === v ? v : TOP);
    return m;
  },
  equal: (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v),
};
