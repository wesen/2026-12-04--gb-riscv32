// fit.js — calibrate the P4 cycle model's costs from the calibration kernels (GBRV-003, design §6.4).
//
// The model charges every cycle as count x cost of an event class (rv32p4.js EV), so one model run of the kernels
// (costmodel/calrun.js --out) gives, per kernel, the events of each class; the board gives the cycles. The costs of the
// classes in FIT, and a constant measurement overhead per kernel run (the counter reads around it), are found by
// non-negative least squares on relative errors. The ROM routines' base costs (stubs) are then derived per size from
// the memcpy/memset kernels. Hazard stalls (loadUse, mulUse, divUse) are not fitted: they are read directly from
// lw_chain, mul_dep and the divide kernels.
//
//   node costmodel/fit.js --model MODEL.jsonl --params IN.json --out OUT.json [--board-run NAME] [--exclude k1,k2]
"use strict";
const fs = require("fs");

const FIT = ["br.hit0", "br.hit1", "br.hit2", "br.nobtb", "br.mis", "ret.hit", "ret.miss", "jalr", "i.l2", "i.psram",
    "i.flash", "i.sram", "d.l2", "d.psram", "d.flash", "d.sram", "s.l2", "s.psram", "s.flash", "s.sram", "wb", "d.xl2",
    "d.xpsram"];

// non-negative least squares by cyclic coordinate descent on the normal equations
function nnls(A, b, w, iters = 20000) {
    const n = A[0].length, m = A.length;
    const AtA = Array.from({ length: n }, () => new Float64Array(n)), Atb = new Float64Array(n);
    for (let r = 0; r < m; r++) {
        const wr = w[r] * w[r];
        for (let i = 0; i < n; i++) {
            if (!A[r][i]) continue;
            Atb[i] += wr * A[r][i] * b[r];
            for (let j = 0; j < n; j++) AtA[i][j] += wr * A[r][i] * A[r][j];
        }
    }
    const x = new Float64Array(n);
    for (let it = 0; it < iters; it++) {
        let delta = 0;
        for (let i = 0; i < n; i++) {
            if (!AtA[i][i]) continue;
            let s = Atb[i];
            for (let j = 0; j < n; j++) if (j !== i) s -= AtA[i][j] * x[j];
            const v = Math.max(0, s / AtA[i][i]);
            delta = Math.max(delta, Math.abs(v - x[i]));
            x[i] = v;
        }
        if (delta < 1e-9) break;
    }
    return x;
}

function main(argv) {
    const opt = {};
    for (let i = 0; i < argv.length; i += 2) opt[argv[i].replace(/^--/, "")] = argv[i + 1];
    const recs = fs.readFileSync(opt.model, "utf8").trim().split("\n").map(l => JSON.parse(l));
    const params = JSON.parse(fs.readFileSync(opt.params, "utf8"));
    const exclude = new Set((opt.exclude || "").split(",").filter(Boolean));
    const stubK = new Set(["memcpy", "memset", "ctz"]);
    const rows = recs.filter(r => !stubK.has(r.k) && !exclude.has(r.k));
    // which classes have events at all; --only c1,c2: fit just these, every other cost and the overhead stay as in
    // the input parameters (e.g. the flash classes, from kernels run on a flash-XIP build)
    const only = opt.only ? new Set(opt.only.split(",")) : null;
    const used = FIT.filter(c => (!only || only.has(c)) && rows.some(r => r.model.ev[c] > 0));
    const ov0 = params.measurementOverhead ? (params.measurementOverhead.value ?? params.measurementOverhead) : 0;
    const cols = only ? used : [...used, "_overhead"];
    const A = [], b = [], w = [];
    for (const r of rows) {
        let fixed = r.model.cyc - (only ? 0 : ov0); // calrun adds the overhead of the input parameters
        for (const c of used) fixed -= r.model.evc[c];
        A.push(only ? used.map(c => r.model.ev[c]) : [...used.map(c => r.model.ev[c]), 1]);
        b.push(r.board.cyc - fixed);
        w.push(1 / r.board.cyc);
    }
    const x = nnls(A, b, w);
    const fitted = Object.fromEntries(cols.map((c, i) => [c, x[i]]));
    if (only) fitted._overhead = 0; // already inside "fixed"
    // residuals after the fit
    const res = rows.map((r, k) => {
        let pred = b[k] - (b[k] - (r.board.cyc - (r.board.cyc - b[k]))); // = b[k] + fixed - ... (kept explicit below)
        let fixed = r.model.cyc - (only ? 0 : ov0);
        for (const c of used) fixed -= r.model.evc[c];
        pred = fixed + used.reduce((s, c) => s + r.model.ev[c] * fitted[c], 0) + fitted._overhead;
        return { r, pred, err: pred / r.board.cyc - 1 };
    });
    // stub base costs per size: board cycles minus overhead minus everything else the model charged
    const stubs = {};
    for (const r of recs.filter(r => stubK.has(r.k))) {
        let other = r.model.cyc - r.model.evc.stub;
        for (const c of used) other += r.model.ev[c] * fitted[c] - r.model.evc[c];
        // other includes the overhead calrun added (ov0); the fitted one replaces it
        const per = (r.board.cyc - other + ov0 - (only ? ov0 : fitted._overhead)) / r.model.ev.stub;
        if (r.k === "ctz") { // the ROM's __ctzsi2: one number per call
            (stubs.ctzsi2 ??= []).push(per);
            (stubs.ctzsi2Ins ??= []).push((r.board.ins - 52 - (r.model.ins - (r.model.stubIns ?? 0))) / r.model.ev.stub);
            continue;
        }
        const mis = r.k === "memcpy" && ((parseInt(r.dst, 16) ^ parseInt(r.src, 16)) & 3) !== 0;
        const key = r.k + (mis ? "Mis" : "");
        (stubs[key] ??= {});
        (stubs[key][r.size] ??= []).push(per);
        // instructions the ROM routine retires per call: the board's minus the model's (the loop around the calls and
        // the counter reads), with the model's stub instructions taken out
        const insPer = (r.board.ins - 52 - (r.model.ins - (r.model.stubIns ?? 0))) / r.model.ev.stub; // 52: the counter reads
        (stubs[key + "Ins"] ??= {});
        (stubs[key + "Ins"][r.size] ??= []).push(insPer);
    }
    const run = opt["board-run"] || opt.model;
    const out = JSON.parse(JSON.stringify(params));
    out._about = `P4 cycle model parameters, calibrated by costmodel/fit.js from ${run} (${rows.length} kernels; ` +
        `excluded: ${[...exclude].join(",") || "none"}). Values not fitted are kept from ${opt.params}.`;
    for (const c of used) {
        out.cost[c] = { value: +fitted[c].toFixed(3), unit: "cycles per event",
            source: `NNLS fit over ${rows.length} calibration kernels (${run})` };
    }
    if (!only) out.measurementOverhead = { value: +fitted._overhead.toFixed(1), unit: "cycles per measured kernel run",
        source: "fitted intercept: the counter reads around each kernel (calibrate.c measure)" };
    for (const [k, bySize] of Object.entries(stubs)) {
        if (Array.isArray(bySize)) { out.stubs[k] = +(bySize.reduce((a, b) => a + b, 0) / bySize.length).toFixed(1); continue; }
        out.stubs[k] = Object.entries(bySize).map(([n, v]) => [+n, +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1)])
            .sort((a, b) => a[0] - b[0]);
    }
    out.stubs._source = `base cycles per call of the ROM routines, from the memcpy/memset kernels (${run}), mean over buffer placements`;
    fs.writeFileSync(opt.out, JSON.stringify(out, null, 2) + "\n");
    // report
    console.log("fitted costs:");
    for (const c of cols) console.log(`  ${c.padEnd(12)} ${fitted[c].toFixed(3)}`);
    let worst = 0, sum2 = 0;
    for (const { r, pred, err } of res) {
        worst = Math.max(worst, Math.abs(err)); sum2 += err * err;
        if (Math.abs(err) > 0.03 || opt.all)
            console.log(`  ${(r.k + " " + (r.mem || "") + " " + (r.size || "") + " " + (r.x ?? "")).padEnd(32)} board ${(r.board.cyc / r.iters).toFixed(2).padStart(9)} fit ${(pred / r.iters).toFixed(2).padStart(9)} ${(100 * err).toFixed(1).padStart(6)}%`);
    }
    console.log(`${res.length} kernels: rms ${(100 * Math.sqrt(sum2 / res.length)).toFixed(2)}%, worst ${(100 * worst).toFixed(1)}%`);
    console.log("stubs:", JSON.stringify(out.stubs));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { nnls };
