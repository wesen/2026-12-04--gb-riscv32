// 05-model-icache.js --report OUT.json [--mute-off N [--mute V]] [--iram SEL.json] GBRUN-ARGS...
// GBRV-007 item 3 in the P4 cycle model (GBRV-003): costmodel/gbrun.js runs unchanged (same arguments, output and
// --out JSON); this wrapper adds
//   - the sound unit's mode: --mute-off N writes V (default 1, GB_APU_MUTE) at G + N right after gb_init, so the model
//     runs what the board runs after `sound path 1; sound off` (scripts/03 condition m1off); without it gb_init leaves
//     GB_APU_PLAY and the model would synthesize samples on the emulator core;
//   - instruction misses per 64-byte line: m.ms.fetch is wrapped; each L1 I-miss is charged to its line as served by the
//     L2 (i.l2), by PSRAM (an L2 miss, i.psram) or by internal memory (i.sram);
//   - executed bytes per line, from the per-PC execution counts (d.n since resetProfile), so that each line's density
//     (executed bytes / 64) is known: what is in a fetched line but never runs;
//   - --iram SEL.json ({"funcs": [names]}): the A6 what-if. Fetches inside these functions go to an internal-RAM
//     address (0x4ff20000 upward, each function at the same offset mod 64 as in the ELF, so its lines are the same),
//     so the model charges them as internal memory (i.sram) and they no longer occupy the L2. Only the fetch address
//     changes; the code executed is the same.
// The report: per group and per function L1/L2/internal I-misses, sizes, executed bytes; line densities; the
// miss-weighted density (the share of L1 I-misses left if every fetched line held only executed code).
//
//   node ttmp/.../scripts/05-model-icache.js --report R.json --mute-off 107604 --elf ELF --params P.json \
//        --info BENCH.jsonl --off OFF.json --game sml2 --engine gcc --frames 3000 --hashes build/games/sml2/hashes.txt \
//        --out M.json
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "../../../../../..");
const idx = require(path.join(root, "costmodel/index.js"));

const argv = process.argv.slice(2);
const take = flag => { const i = argv.indexOf(flag); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const reportPath = take("--report"), muteOff = take("--mute-off"), muteVal = +(take("--mute") ?? 1), iramSel = take("--iram");
if (!reportPath) { console.error("usage: 05-model-icache.js --report OUT.json [--mute-off N] [--iram SEL.json] GBRUN-ARGS..."); process.exit(2); }

let M = null, on = false;
const l1 = new Map(), l2 = new Map(), lint = new Map(); // line -> L1 misses (any), L2 misses, misses to internal memory
const inc = (mp, k) => mp.set(k, (mp.get(k) ?? 0) + 1);
const lineFn = new Map(); // line -> the function of the first PC seen fetching or executing in it
const IRAM_BASE = 0x4ff20000;
let remap = null; // [{lo, hi, to}] sorted by lo, for --iram

const loadFirmware = idx.loadFirmware;
idx.loadFirmware = (...a) => {
    const m = loadFirmware(...a);
    M = m;
    if (iramSel) {
        const want = new Set(JSON.parse(fs.readFileSync(iramSel, "utf8")).funcs);
        let at = IRAM_BASE;
        remap = [];
        for (const f of m.funcs) {
            if (!want.has(f.name)) continue;
            at += ((f.value & 63) - (at & 63) + 64) & 63; // same offset in its line as in the ELF
            remap.push({ lo: f.value >>> 0, hi: (f.value + f.size) >>> 0, to: at });
            at += f.size;
        }
        remap.sort((x, y) => x.lo - y.lo);
        console.log(`  iram what-if: ${remap.length} functions, ${at - IRAM_BASE} bytes at 0x${IRAM_BASE.toString(16)}`);
    }
    const ms = m.ms, fetch = ms.fetch.bind(ms);
    const where = addr => { // the function range holding addr, by binary search
        let lo = 0, hi = remap.length - 1;
        while (lo <= hi) { const mid = (lo + hi) >> 1, r = remap[mid]; if (addr < r.lo) hi = mid - 1; else if (addr >= r.hi) lo = mid + 1; else return r; }
        return null;
    };
    ms.fetch = addr => {
        let a = addr >>> 0;
        if (remap) { const r = where(a); if (r) a = r.to + (a - r.lo); }
        const p = fetch(a);
        if (on && p !== 0) {
            const ln = addr >>> 6; // charged to the line of the ELF address
            if (!lineFn.has(ln)) lineFn.set(ln, M.funcAt(addr >>> 0) ?? "?");
            inc(l1, ln);
            if (p === 2) inc(l2, ln); else if (p === 3) inc(lint, ln);
        }
        return p;
    };
    const reset = m.resetProfile.bind(m);
    m.resetProfile = () => { reset(); l1.clear(); l2.clear(); lint.clear(); lineFn.clear(); on = true; };
    if (muteOff !== null) {
        const call = m.call.bind(m);
        m.call = (fn, args, o) => { const r = call(fn, args, o); if (fn === "gb_init") m.mem.w8(m.sym("G") + +muteOff, muteVal); return r; };
    }
    return m;
};
const gbrun = require(path.join(root, "costmodel/gbrun.js"));
gbrun.main(argv);
on = false;

// executed bytes per line (instructions that ran since resetProfile; a 4-byte instruction across a line boundary
// counts 2 bytes in each line)
const exec = new Map();
for (const pg of M.dec) {
    if (!pg) continue;
    for (const d of pg) {
        if (!d || !d.n || d.stub) continue;
        const a = d.pc >>> 0, b = a + d.len;
        if (!lineFn.has(a >>> 6)) lineFn.set(a >>> 6, M.funcAt(a) ?? "?");
        for (let ln = a >>> 6; ln <= (b - 1) >>> 6; ln++) {
            const s = Math.max(a, ln << 6 >>> 0), e = Math.min(b, ((ln + 1) << 6) >>> 0);
            exec.set(ln, (exec.get(ln) ?? 0) + (e - s));
        }
    }
}
const fnOfLine = ln => lineFn.get(ln) ?? M.funcAt(ln << 6 >>> 0) ?? "?";
const groupOfLine = ln => gbrun.groupOf(fnOfLine(ln));

const groups = {}, funcs = {};
const tot = { l1: 0, l2: 0, int: 0, lines: 0, execBytes: 0, l1dens: 0 };
const allLines = new Set([...exec.keys(), ...l1.keys()]);
for (const ln of allLines) {
    const e = exec.get(ln) ?? 0, n1 = l1.get(ln) ?? 0, n2 = l2.get(ln) ?? 0, ni = lint.get(ln) ?? 0;
    const g = groupOfLine(ln), f = fnOfLine(ln);
    const G = (groups[g] ??= { l1: 0, l2: 0, int: 0, lines: 0, execBytes: 0, l1dens: 0 });
    const F = (funcs[f] ??= { group: g, l1: 0, l2: 0, int: 0, lines: 0, execBytes: 0, l1dens: 0 });
    for (const o of [G, F, tot]) {
        o.l1 += n1; o.l2 += n2; o.int += ni; o.l1dens += n1 * Math.min(e, 64) / 64;
        if (e) { o.lines++; o.execBytes += Math.min(e, 64); }
    }
}
for (const f of M.funcs) if (funcs[f.name]) { funcs[f.name].size = f.size; funcs[f.name].addr = "0x" + (f.value >>> 0).toString(16); }
const res = JSON.parse(fs.readFileSync(argv[argv.indexOf("--out") + 1], "utf8"));
const frames = res.frames;
const summary = o => ({
    l1_per_frame: o.l1 / frames, l2_per_frame: o.l2 / frames, int_per_frame: o.int / frames,
    exec_lines: o.lines, exec_kb: o.lines * 64 / 1024, density: o.lines ? o.execBytes / (o.lines * 64) : 0,
    l1_left_if_dense: o.l1 ? o.l1dens / o.l1 : 0,
});
const report = {
    game: res.game, engine: res.engine, frames, l2: res.l2, iram: iramSel ? { sel: iramSel, funcs: remap.length } : null,
    us_per_frame: res.us_per_frame, cycles_per_frame: res.cycles / frames, instret_per_frame: res.instret / frames,
    cyc_per_frame_by_class: Object.fromEntries(Object.entries(res.cyc).filter(([, v]) => v).map(([k, v]) => [k, v / frames])),
    ev_per_frame_by_class: Object.fromEntries(Object.entries(res.ev).filter(([, v]) => v).map(([k, v]) => [k, v / frames])),
    total: summary(tot), groups: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, summary(v)])),
    funcs: Object.fromEntries(Object.entries(funcs).sort((a, b) => b[1].l1 - a[1].l1).map(([k, v]) => [k, { ...v }])),
};
fs.writeFileSync(reportPath, JSON.stringify(report) + "\n");
const c = report.cyc_per_frame_by_class, cyc = report.cycles_per_frame;
const ist = (c["i.l2"] ?? 0) + (c["i.psram"] ?? 0) + (c["i.sram"] ?? 0);
console.log(`  icache: cycles/frame ${cyc.toFixed(0)}; I-fetch stall ${ist.toFixed(0)} (${(100 * ist / cyc).toFixed(1)}%): ` +
    `i.l2 ${(c["i.l2"] ?? 0).toFixed(0)}, i.psram ${(c["i.psram"] ?? 0).toFixed(0)} (${(100 * (c["i.psram"] ?? 0) / cyc).toFixed(1)}%), i.sram ${(c["i.sram"] ?? 0).toFixed(0)}; ` +
    `L1 I-misses/frame ${report.total.l1_per_frame.toFixed(0)}, L2 I-misses/frame ${report.total.l2_per_frame.toFixed(1)}; ` +
    `executed code ${report.total.exec_kb.toFixed(0)} KB in lines, density ${(100 * report.total.density).toFixed(0)}%, ` +
    `L1 misses left if dense ${(100 * report.total.l1_left_if_dense).toFixed(0)}% -> ${reportPath}`);
