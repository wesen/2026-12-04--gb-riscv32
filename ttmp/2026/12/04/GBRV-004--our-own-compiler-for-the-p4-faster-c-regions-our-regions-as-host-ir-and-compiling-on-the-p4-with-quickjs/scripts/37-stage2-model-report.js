// 37-stage2-model-report.js RUN... [--diff A/B ...] > tables.md — markdown tables from scripts/36's model runs
// (build/costmodel-stage2/model-LABEL-sml-ENGINE.json and attrib-LABEL-sml-ENGINE.json). RUN is LABEL:ENGINE.
//
//   - per run: model µs/frame against the board (various/board-bench-*.txt, SML, renderer none, compiled), instructions
//     per frame, CPI, region calls per frame (gb_stats.blocks_run), region text bytes (ELF symbol sizes);
//   - per --diff A/B: a group table (µs and instructions per frame: region code, dispatcher, slow paths, devices,
//     interpreter, other), the region code's cycles and events per class, and the ten regions with the largest cycle
//     difference (gbrv_sml_rN, gbrv_sml_ours_rN and gbrv_sml_oursc_rN are the same region rN).
//
// Groups (finer than gbrun.js's): "slow paths" = gb_read_slow + gb_write_slow (their own cycles, not their callees');
// "devices" = gbrun's devices without those two, plus dma_* and ppu_frame_* (gbrun counts them as other);
// "other" = driver, renderer and the rest. Group cycles come from the profile (they add up to the run's total, stub
// cycles go to the caller's group as in gbrun); per-class cycles come from scripts/35's attribution (the model's
// classes add up to about 1 % more than the total cycles, in every run).
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "../../../../../..");
const { readElf } = require(path.join(root, "costmodel/elf.js"));
const { groupOf } = require(path.join(root, "costmodel/gbrun.js"));
const T = path.resolve(__dirname, "..");
const O = path.join(root, "build/costmodel-stage2");

const argv = process.argv.slice(2);
const runs = [], diffs = [];
for (let i = 0; i < argv.length; i++) argv[i] === "--diff" ? diffs.push(argv[++i].split("/")) : runs.push(argv[i]);

// the board's numbers (µs per frame, SML, renderer none, compiled mode)
const board = {};
for (const l of fs.readFileSync(path.join(T, "various/board-bench-gcc-tracka.txt"), "utf8").split("\n")) {
    const m = /^sml\s+none\s+compiled\s+([\d.]+)/.exec(l); if (m) board.gcc = +m[1];
}
for (const l of fs.readFileSync(path.join(T, "various/board-bench-ours.txt"), "utf8").split("\n")) {
    const m = /^(ours|oursc)\s+sml\s+none\s+compiled\s+([\d.]+)/.exec(l); if (m) board[m[1]] = +m[2];
}

const sizes = new Map();
const textOf = elf => {
    if (!sizes.has(elf)) sizes.set(elf, new Map(readElf(path.join(root, elf)).symbols.filter(s => s.type === 2).map(s => [s.name, s.size])));
    return sizes.get(elf);
};
const regionKey = n => { const m = /^gbrv_sml_(?:ours_|oursc_)?(r\d+)$/.exec(n); return m ? m[1] : null; };
const myGroup = n => {
    const base = n.replace(/\.(part|isra|constprop|cold|lto_priv)\.\d+.*$/, "");
    const g = groupOf(n);
    if (/ regions$/.test(g)) return "region code";
    if (g === "dispatcher" || g === "interpreter") return g;
    if (/^(gb_read_slow|gb_write_slow)$/.test(base)) return "slow paths";
    if (g === "devices" || /^(dma_\w+|ppu_frame_\w+)$/.test(base)) return "devices";
    return "other";
};
const GROUPS = ["region code", "dispatcher", "slow paths", "devices", "interpreter", "other"];

const load = id => {
    const [label, engine] = id.split(":");
    const r = JSON.parse(fs.readFileSync(path.join(O, `model-${label}-sml-${engine}.json`), "utf8"));
    const a = JSON.parse(fs.readFileSync(path.join(O, `attrib-${label}-sml-${engine}.json`), "utf8"));
    const mhz = 360, F = r.frames, us = c => c / F / mhz;
    const groups = Object.fromEntries(GROUPS.map(g => [g, { cyc: 0, ins: 0 }]));
    for (const f of r.top) { if (/@rom$/.test(f.name)) continue; const g = groups[myGroup(f.name)]; g.cyc += f.cycles; g.ins += f.instret; }
    for (const [caller, e] of Object.entries(r.stubBy)) groups[myGroup(caller)].cyc += e.cycles;
    const regions = new Map(); // rN -> {name, cyc, ins, ev{}, ecyc{}, size}
    const text = textOf(r.elf);
    for (const f of r.top) { const k = regionKey(f.name); if (k) regions.set(k, { name: f.name, cyc: f.cycles, ins: f.instret, ev: {}, ecyc: {}, size: text.get(f.name) ?? 0 }); }
    const cls = { ev: {}, cyc: {} };
    for (const [name, f] of Object.entries(a.funcs)) {
        if (myGroup(name) !== "region code") continue;
        for (const [k, v] of Object.entries(f.ev)) cls.ev[k] = (cls.ev[k] ?? 0) + v;
        for (const [k, v] of Object.entries(f.cyc)) cls.cyc[k] = (cls.cyc[k] ?? 0) + v;
        const g = regions.get(regionKey(name));
        if (g) { g.ev = f.ev; g.ecyc = f.cyc; g.calls = f.entries ?? 0; }
    }
    let textBytes = 0, nfun = 0;
    for (const [n, s] of text) if (regionKey(n) && (engine === "gcc" ? /^gbrv_sml_r\d+$/ : new RegExp(`^gbrv_sml_${engine}_r\\d+$`)).test(n)) { textBytes += s; nfun++; }
    const mp = path.join(O, `mix-${label}-sml-${engine}.json`);
    const mix = fs.existsSync(mp) ? JSON.parse(fs.readFileSync(mp, "utf8")).mix : null;
    return { id, label, engine, r, a, F, us, groups, regions, cls, textBytes, nfun, mix };
};
const R = new Map(runs.concat(diffs.flat()).map(id => [id, null]));
for (const id of R.keys()) R.set(id, load(id));

const f1 = x => x.toFixed(1), f0 = x => x.toFixed(0), sg = (x, d = 1) => (x >= 0 ? "+" : "") + x.toFixed(d);
const out = [];
const p = s => out.push(s);

p("| run | model µs/frame | board µs/frame | model vs board | instructions/frame | CPI | region calls/frame | region code µs/call | region text (functions) | guest clocks |");
p("|---|---|---|---|---|---|---|---|---|---|");
for (const id of runs) {
    const x = R.get(id), r = x.r, b = board[x.engine];
    const calls = r.stats.blocks_run / x.F, rc = x.groups["region code"].cyc / r.stats.blocks_run / 360;
    p(`| ${id} | ${f1(r.us_per_frame)} | ${b && x.label === "base" ? f1(b) : "-"} | ${b && x.label === "base" ? sg(100 * (r.us_per_frame / b - 1)) + "%" : "-"} | ${f0(r.instret / x.F)} | ${r.cpi.toFixed(3)} | ` +
        `${f1(calls)} | ${rc.toFixed(3)} | ${x.textBytes} B (${x.nfun}) | ${r.hashes ? `${r.hashes.checked} equal${r.hashes.bad ? ", DIFFER" : ""}` : "-"} |`);
}

for (const [ia, ib] of diffs) {
    const A = R.get(ia), B = R.get(ib);
    p("");
    p(`### ${ib} against ${ia}`);
    p("");
    p(`| group | ${ia} µs | ${ib} µs | Δ µs | ${ia} instr | ${ib} instr | Δ instr |`);
    p("|---|---|---|---|---|---|---|");
    let ta = 0, tb = 0, na = 0, nb = 0;
    for (const g of GROUPS) {
        const a = A.groups[g], b = B.groups[g];
        ta += a.cyc; tb += b.cyc; na += a.ins; nb += b.ins;
        p(`| ${g} | ${f1(A.us(a.cyc))} | ${f1(B.us(b.cyc))} | ${sg(B.us(b.cyc) - A.us(a.cyc))} | ${f0(a.ins / A.F)} | ${f0(b.ins / B.F)} | ${sg(b.ins / B.F - a.ins / A.F, 0)} |`);
    }
    p(`| total | ${f1(A.us(ta))} | ${f1(B.us(tb))} | ${sg(B.us(tb) - A.us(ta))} | ${f0(na / A.F)} | ${f0(nb / B.F)} | ${sg(nb / B.F - na / A.F, 0)} |`);
    p("");
    // calls of the slow paths: executions of their first instruction (scripts/35 "entries")
    const ent = (X, fn) => { const f = X.a.funcs[fn]; return f && f.entries ? f.entries / X.F : 0; };
    const sus = (X, fn) => { const f = X.r.top.find(t => t.name === fn); return f ? f.cycles / X.F / 360 : 0; };
    for (const fn of ["gb_read_slow", "gb_write_slow"])
        p(`- ${fn}: ${f0(ent(A, fn))} -> ${f0(ent(B, fn))} calls/frame; ${f1(sus(A, fn))} -> ${f1(sus(B, fn))} µs/frame own cycles` +
            ` (${ent(A, fn) ? (sus(A, fn) / ent(A, fn) * 360).toFixed(1) : "-"} -> ${ent(B, fn) ? (sus(B, fn) / ent(B, fn) * 360).toFixed(1) : "-"} cycles/call)`);
    p("");
    p(`Region code by event class (cycles as µs/frame, events per frame):`);
    p("");
    p(`| class | ${ia} µs | ${ib} µs | Δ µs | ${ia} events | ${ib} events | Δ events |`);
    p("|---|---|---|---|---|---|---|");
    const keys = [...new Set([...Object.keys(A.cls.cyc), ...Object.keys(B.cls.cyc)])]
        .sort((x, y) => Math.abs((B.cls.cyc[y] ?? 0) / B.F - (A.cls.cyc[y] ?? 0) / A.F) - Math.abs((B.cls.cyc[x] ?? 0) / B.F - (A.cls.cyc[x] ?? 0) / A.F));
    let sa = 0, sb = 0;
    for (const k of keys) {
        const ca = A.cls.cyc[k] ?? 0, cb = B.cls.cyc[k] ?? 0, ea = A.cls.ev[k] ?? 0, eb = B.cls.ev[k] ?? 0;
        sa += ca; sb += cb;
        if (Math.abs(A.us(ca)) < 0.05 && Math.abs(B.us(cb)) < 0.05) continue;
        p(`| ${k} | ${f1(A.us(ca))} | ${f1(B.us(cb))} | ${sg(B.us(cb) - A.us(ca))} | ${f0(ea / A.F)} | ${f0(eb / B.F)} | ${sg(eb / B.F - ea / A.F, 0)} |`);
    }
    p(`| sum of classes | ${f1(A.us(sa))} | ${f1(B.us(sb))} | ${sg(B.us(sb) - A.us(sa))} | | | |`);
    p("");
    if (A.mix && B.mix) {
        p(`Region code, executed instruction mix (per frame; "store sp entry" = stack stores in the prologue (the entry's ` +
            `straight-line run), "load sp exit" = stack loads in a straight-line run that ends in ret, "sp call" = stores in ` +
            `a run that ends in a call and loads in the run after it (saves/restores around a call), "other" = the rest ` +
            `(spills in the body); "call jalr" = auipc + jalr ra, a far call; "move" = register copy):`);
        p("");
        p(`| kind | ${ia} | ${ib} | Δ |`);
        p("|---|---|---|---|");
        const mk = [...new Set([...Object.keys(A.mix), ...Object.keys(B.mix)])]
            .sort((x, y) => Math.abs((B.mix[y] ?? 0) / B.F - (A.mix[y] ?? 0) / A.F) - Math.abs((B.mix[x] ?? 0) / B.F - (A.mix[x] ?? 0) / A.F));
        let ma = 0, mb = 0;
        for (const k of mk) {
            const a = (A.mix[k] ?? 0) / A.F, b = (B.mix[k] ?? 0) / B.F;
            ma += a; mb += b;
            p(`| ${k} | ${f0(a)} | ${f0(b)} | ${sg(b - a, 0)} |`);
        }
        p(`| all | ${f0(ma)} | ${f0(mb)} | ${sg(mb - ma, 0)} |`);
        p("");
    }
    p(`The ten regions with the largest cycle difference (µs/frame; instructions and i-fetch events (i.l2 + i.psram + i.sram) per frame; text bytes):`);
    p("");
    p(`| region | calls | ${ia} µs | ${ib} µs | Δ µs | ${ia} instr | ${ib} instr | ${ia} i-fetch | ${ib} i-fetch | ${ia} bytes | ${ib} bytes |`);
    p("|---|---|---|---|---|---|---|---|---|---|---|");
    const ks = [...new Set([...A.regions.keys(), ...B.regions.keys()])];
    const z = { cyc: 0, ins: 0, ev: {}, size: 0, calls: 0 };
    const ifet = g => ((g.ev["i.l2"] ?? 0) + (g.ev["i.psram"] ?? 0) + (g.ev["i.sram"] ?? 0) + (g.ev["i.flash"] ?? 0));
    const rows = ks.map(k => ({ k, a: A.regions.get(k) ?? z, b: B.regions.get(k) ?? z }))
        .map(o => ({ ...o, d: B.us(o.b.cyc) - A.us(o.a.cyc) })).sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
    for (const o of rows.slice(0, 10))
        p(`| ${o.k} | ${f1((o.a.calls || o.b.calls) / A.F)} | ${f1(A.us(o.a.cyc))} | ${f1(B.us(o.b.cyc))} | ${sg(o.d, 2)} | ${f0(o.a.ins / A.F)} | ${f0(o.b.ins / B.F)} | ${f0(ifet(o.a) / A.F)} | ${f0(ifet(o.b) / B.F)} | ${o.a.size} | ${o.b.size} |`);
    const top10 = rows.slice(0, 10).reduce((s, o) => s + o.d, 0), all = rows.reduce((s, o) => s + o.d, 0);
    const pos = rows.filter(o => o.d > 0).length, neg = rows.filter(o => o.d < 0).length;
    p("");
    p(`Region code Δ ${sg(all)} µs/frame over ${rows.length} executed regions (${pos} slower, ${neg} faster); the ten above: ${sg(top10)} µs.`);
}
console.log(out.join("\n"));
