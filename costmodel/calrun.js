// calrun.js — run the board's calibration kernels in the P4 cycle model, exactly as `cal` ran them on the chip
// (firmware/main/calibrate.c): the same kernel function from the same ELF, the same iterations and argument, the same
// buffer contents at the same addresses, one warm-up run, then the measured run.
//
//   node costmodel/calrun.js --elf ELF --cal BOARD.jsonl --params PARAMS.json [--out MODEL.jsonl] [--only k1,k2]
//
// Each output line has the board's record, the model's cycles, instructions, events and cycles per class.
"use strict";
const fs = require("fs");
const { loadParams, loadFirmware, Machine } = require("./index");

const CELL = new Set(["lw_chain", "lw_ind", "lw_use2", "lw_use3", "lw_add", "lbu_add", "lb_add", "lhu_add", "sw_seq",
    "sw_same", "sb_seq", "sw_lw", "sw_alu", "ld_st", "st_ld_same", "st_ld_diff"]);
const DIV = new Set(["div_x", "divu_x", "rem_x", "remu_x", "mulx_x", "divu_ind", "divu_chain"]);

const hex = s => parseInt(s, 16) | 0;

function setup(m, r) {
    const k = r.k, a1 = hex(r.a1);
    if (CELL.has(k)) {
        for (let i = 0; i < 32; i++) m.mem.w32(a1 + 4 * i, 0);
        m.mem.w32(a1, a1);
    } else if (DIV.has(k)) {
        m.mem.w32(a1, r.x); m.mem.w32(a1 + 4, r.y);
    } else if (k === "jr_tab") {
        const ja = m.sym("cal_jt_a"), jb = m.sym("cal_jt_b");
        m.mem.w32(a1, ja); m.mem.w32(a1 + 4, r.x === "same" ? ja : jb);
    } else if (k === "chase") {
        m.call("cal_chain_build", [hex(r.buf), r.size]);
    } else if (k === "dstride" || k === "sstride") {
        m.mem.w32(a1, hex(r.buf)); m.mem.w32(a1 + 4, r.size - 1); m.mem.w32(a1 + 8, r.stride); m.mem.w32(a1 + 12, 0);
    } else if (k === "ctz") {
        for (let i = 0; i < 32; i++) m.mem.w32(a1 + 4 * i, 0);
        for (let i = 0; i < 8; i++) m.mem.w32(a1 + 4 * i, 1 << (i % 5));
    } else if (k === "memcpy" || k === "memset") {
        m.mem.w32(a1, hex(r.dst)); m.mem.w32(a1 + 4, hex(r.src)); m.mem.w32(a1 + 8, r.size);
    }
    return a1;
}

function runRecord(m, r) {
    const a1 = setup(m, r), fn = hex(r.fn);
    m.call(fn, [r.iters, a1]);
    const c0 = m.counters();
    m.call(fn, [r.iters, a1]);
    return Machine.diff(m.counters(), c0);
}

function main(argv) {
    const opt = {};
    for (let i = 0; i < argv.length; i += 2) opt[argv[i].replace(/^--/, "")] = argv[i + 1];
    const params = loadParams(opt.params);
    const recs = fs.readFileSync(opt.cal, "utf8").trim().split("\n").map(l => JSON.parse(l));
    const info = recs.find(r => r._tag === "#CALINFO");
    const m = loadFirmware(opt.elf, params, { stack: (hex(info.stack) - 256) & ~15 });
    const only = opt.only ? new Set(opt.only.split(",")) : null;
    const out = [];
    const t0 = Date.now();
    for (const r of recs) {
        if (r._tag !== "#CAL" || (only && !only.has(r.k))) continue;
        const d = runRecord(m, r);
        d.cycles += params.measurementOverhead ?? 0; // the counter reads around the kernel on the board (fitted)
        out.push({ k: r.k, mem: r.mem, size: r.size, x: r.x, dst: r.dst, src: r.src, iters: r.iters, board: { cyc: r.cyc, ins: r.ins, mis: r.mis, br: r.br, st: r.st },
            model: { stubIns: d.stubIns, cyc: d.cycles, ins: d.instret, mis: d.mispredicts, br: d.condBranches, st: d.stores, ev: d.ev, evc: d.cyc } });
    }
    if (opt.out) fs.writeFileSync(opt.out, out.map(o => JSON.stringify(o)).join("\n") + "\n");
    let worst = 0;
    for (const o of out) {
        const e = o.model.cyc / o.board.cyc - 1;
        worst = Math.max(worst, Math.abs(e));
        const tag = `${o.k}${o.mem && o.mem !== "-" ? " " + o.mem : ""}${o.size ? " " + o.size : ""}${o.x !== undefined ? " " + o.x : ""}`;
        console.log(`${tag.padEnd(34)} board ${(o.board.cyc / o.iters).toFixed(2).padStart(9)} model ${(o.model.cyc / o.iters).toFixed(2).padStart(9)}  ${(100 * e).toFixed(1).padStart(6)}%  ins ${o.board.ins === o.model.ins ? "=" : `${o.board.ins}/${o.model.ins}`}  mis ${o.board.mis}/${o.model.mis}`);
    }
    console.log(`${out.length} kernels, worst |error| ${(100 * worst).toFixed(1)}%, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { runRecord, setup };
