// 35-model-attrib.js --attrib OUT.json GBRUN-ARGS... — run costmodel/gbrun.js unchanged (same arguments, same
// output, same --out JSON) and additionally attribute every event and every cycle of every class to the function that
// was executing (GBRV-004 Stage 2 input: which event classes separate engine ours from gcc in the region code).
//
// The model counts events per class only globally (rv32p4.js: Float64Arrays ev and evCyc). This script wraps both in a
// Proxy right after the firmware is loaded: each write adds its delta to the function at m.lastPc (the instruction
// being charged). A host function ("stub", e.g. memcpy in ROM) is charged to its caller (ra), as gbrun.js does.
// Attribution starts at gbrun's resetProfile (just before the first frame), like the profile. The core and its
// arithmetic are untouched; the run is only slower. At the end the per-function sums are checked against the totals.
// --mix MIX.json: the region code's executed instruction mix (sp loads/stores, calls near/far, auipc, moves, ...)
// from the per-PC counts; cheap, and without --attrib the run is not slowed down at all.
//
//   node ttmp/.../scripts/35-model-attrib.js --attrib build/costmodel-stage2/attrib-ours.json \
//        --elf ELF --params costmodel/params/p4-v1.json --info BENCH.jsonl --off OFF.json --game sml --engine ours \
//        --frames 3000 --hashes build/games/sml/hashes.txt --top 100000 --out build/costmodel-stage2/model-ours.json
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "../../../../../..");
const idx = require(path.join(root, "costmodel/index.js"));
const { EV } = idx;

const argv = process.argv.slice(2);
const take = flag => { const i = argv.indexOf(flag); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const outPath = take("--attrib"), mixPath = take("--mix");
if (!outPath && !mixPath) { console.error("usage: 35-model-attrib.js [--attrib OUT.json] [--mix MIX.json] GBRUN-ARGS..."); process.exit(2); }

let M = null, on = false;
const byFn = new Map(); // function name -> { ev: Float64Array, cyc: Float64Array }
const pcCache = new Map(); // pc -> bucket, or STUB
const STUB = {};
const bucket = name => {
    let b = byFn.get(name);
    if (!b) byFn.set(name, b = { ev: new Float64Array(EV.length), cyc: new Float64Array(EV.length) });
    return b;
};
const at = pc => {
    let b = pcCache.get(pc);
    if (b === undefined) { b = M.stubs.has(pc | 0) ? STUB : bucket(M.funcAt(pc) ?? "?"); pcCache.set(pc, b); }
    return b === STUB ? bucket(M.funcAt(M.x[1]) ?? "?") : b;
};
const wrap = (arr, which) => new Proxy(arr, {
    set(t, k, v) {
        const i = +k, d = v - t[i];
        t[i] = v;
        if (on && d) at(M.lastPc)[which][i] += d;
        return true;
    },
});

const loadFirmware = idx.loadFirmware;
idx.loadFirmware = (...a) => {
    const m = loadFirmware(...a);
    M = m;
    if (outPath) { m.ev = wrap(m.ev, "ev"); m.evCyc = wrap(m.evCyc, "cyc"); }
    const reset = m.resetProfile.bind(m);
    m.resetProfile = () => { reset(); byFn.clear(); pcCache.clear(); on = true; };
    return m;
};
const gbrun = require(path.join(root, "costmodel/gbrun.js")); // after the patch: gbrun takes loadFirmware from idx
gbrun.main(argv);
on = false;

// instruction mix of the region code: executions per category, from the per-PC counts (d.n since resetProfile;
// d.w is the 32-bit form, RVC expanded)
const cat = d => {
    const op = d.w & 0x7f, f3 = (d.w >>> 12) & 7, f7 = d.w >>> 25;
    switch (op) {
    case 0x03: return d.rs1 === 2 ? "load sp" : "load";
    case 0x23: return d.rs1 === 2 ? "store sp" : "store";
    case 0x17: return "auipc";
    case 0x37: return "lui";
    case 0x6f: return d.rd === 1 ? "call jal" : "jump";
    case 0x67: return d.rd === 1 ? "call jalr" : d.rd === 0 && d.rs1 === 1 ? "ret" : "jump indirect";
    case 0x63: return "branch";
    case 0x13: return d.rd === 2 && d.rs1 === 2 ? "sp adjust" : f3 === 0 && (d.w >>> 20) === 0 ? "move" : "alu imm";
    case 0x33: return f7 === 1 ? "mul/div" : f3 === 0 && f7 === 0 && d.rs1 === 0 ? "move" : "alu reg";
    default: return "other";
    }
};
// Stack traffic is split by where it sits: "store sp entry" = in the function's first straight-line run (the
// prologue: from the entry to the first control transfer); "load sp exit" = in the straight-line run that ends in a
// `ret` (the epilogue; a run is cut at every control transfer and every instruction that never ran, not at labels,
// so a run entered by a jump in its middle is still counted whole); "store sp call" = in a run that ends in a call,
// "load sp call" = in a run that starts right after a call (saves and restores around a call); the rest is
// "store sp other" / "load sp other" (spills in the body).
const mix = {};
const add = (k, n) => { mix[k] = (mix[k] ?? 0) + n; };
const isCtl = op => op === 0x63 || op === 0x6f || op === 0x67;
for (const f of M.funcs) {
    if (!/ regions$/.test(gbrun.groupOf(f.name))) continue;
    let entry = true, afterCall = false, loads = [], stores = [];
    const flush = (endK) => {
        for (const n of stores) add(entry ? "store sp entry" : /^call/.test(endK) ? "store sp call" : "store sp other", n);
        for (const n of loads) add(endK === "ret" ? "load sp exit" : afterCall ? "load sp call" : "load sp other", n);
        loads = []; stores = [];
    };
    for (let pc = f.value; pc < f.value + f.size;) {
        const pg = M.dec[pc >>> 16], d = pg && pg[(pc & 0xffff) >>> 1];
        if (!d || !d.n || d.stub) { flush(""); entry = false; afterCall = false; pc += 2; continue; }
        const k = cat(d), op = d.w & 0x7f;
        if (k === "store sp") stores.push(d.n);
        else if (k === "load sp") loads.push(d.n);
        else add(k, d.n);
        if (isCtl(op)) { flush(k); entry = false; afterCall = /^call/.test(k); }
        pc += d.len;
    }
    flush("");
}
if (mixPath) {
    fs.writeFileSync(mixPath, JSON.stringify({ mix }) + "\n");
    console.log(`  mix: ${Object.entries(mix).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")} -> ${mixPath}`);
}
if (!outPath) process.exit(process.exitCode ?? 0);

// per function: nonzero classes only; the group as gbrun.js names it
const funcs = {};
const tot = { ev: new Float64Array(EV.length), cyc: new Float64Array(EV.length) };
for (const [name, b] of byFn) {
    const ev = {}, cyc = {};
    let any = false;
    for (let i = 0; i < EV.length; i++) {
        tot.ev[i] += b.ev[i]; tot.cyc[i] += b.cyc[i];
        if (b.ev[i] || b.cyc[i]) { ev[EV[i]] = b.ev[i]; cyc[EV[i]] = b.cyc[i]; any = true; }
    }
    if (any) funcs[name] = { group: gbrun.groupOf(name), ev, cyc };
}
// entries: executions of each function's first instruction since resetProfile (its calls, including tail calls into
// it; a loop that jumps back to the very first instruction would also count, which no prologue does)
for (const f of M.funcs) {
    const pg = M.dec[f.value >>> 16], d = pg && pg[(f.value & 0xffff) >>> 1];
    if (d && d.n && funcs[f.name]) funcs[f.name].entries = d.n;
}
const sumCyc = tot.cyc.reduce((a, b) => a + b, 0);
// the check: per class, the attributed sums against the run's totals (gbrun's --out JSON, if given)
const oi = argv.indexOf("--out");
let check = "";
if (oi >= 0) {
    const res = JSON.parse(fs.readFileSync(argv[oi + 1], "utf8"));
    let worst = 0;
    for (let i = 0; i < EV.length; i++) worst = Math.max(worst, Math.abs(tot.cyc[i] - res.cyc[EV[i]]), Math.abs(tot.ev[i] - res.ev[EV[i]]));
    check = `, run total ${res.cycles} cycles, largest per-class difference ${worst}`;
}
fs.writeFileSync(outPath, JSON.stringify({ classes: EV, attributedCycles: sumCyc, funcs }, null, 0) + "\n");
console.log(`  attribution: ${Object.keys(funcs).length} functions, ${sumCyc.toFixed(0)} cycles attributed${check} -> ${outPath}`);
