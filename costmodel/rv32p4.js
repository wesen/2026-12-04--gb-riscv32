// rv32p4.js — the executor of the P4 cycle model (GBRV-003).
//
// A fork of the book's tools/host/rv32-interp.js (One Machine, Many Targets): the same RV32IM semantics and the same
// bit-exact RV32F (costmodel/rv32f.js, copied from it), extended with
//   - the C extension (costmodel/rvc.js): 16-bit instructions are expanded to their 32-bit equivalents, length 2;
//   - Zicsr reads of the counters, the A extension, fence;
//   - a memory that is the chip's address space (ELF segments at their addresses, SRAM, PSRAM, SPM);
//   - host functions ("stubs") for ROM routines whose bytes are not available (memcpy, memset, ...);
//   - a cost model: every instruction is charged its issue cycle plus the stalls it causes (operand interlocks,
//     branch penalties, I-cache and D-cache misses through costmodel/memsys.js, branch prediction through
//     costmodel/bpred.js). Each charge is counted as an event of a class (EV_*) and as cycles of a category; the
//     cycle cost of a class comes from the parameter file, so the event counts of a run can be refitted without
//     running it again (costmodel/fit.js).
//
// The calling-convention checks of the book's interpreter are not kept: the model runs whole firmware functions,
// which use gp/tp and their own conventions.
"use strict";
const { expand } = require("./rvc");
const F = require("./rv32f");
const { MemSys, memOf, M_NONE, M_FLASH, P_HIT, P_L2, P_EXT, P_XL2, P_XEXT } = require("./memsys");
const { BranchPredictor } = require("./bpred");

const SENTINEL = 0xfffffff0 | 0;

// ---- operations
let n = 0;
const O = {};
for (const name of ["LUI", "AUIPC", "JAL", "JALR", "BEQ", "BNE", "BLT", "BGE", "BLTU", "BGEU", "LB", "LH", "LW", "LBU",
    "LHU", "SB", "SH", "SW", "ADDI", "SLTI", "SLTIU", "XORI", "ORI", "ANDI", "SLLI", "SRLI", "SRAI", "ADD", "SUB", "SLL",
    "SLT", "SLTU", "XOR", "SRL", "SRA", "OR", "AND", "MUL", "MULH", "MULHSU", "MULHU", "DIV", "DIVU", "REM", "REMU",
    "FENCE", "CSR", "FLW", "FSW", "FMA", "OPFP", "AMO", "LR", "SC", "EBREAK", "ECALL", "ILLEGAL"]) O[name] = n++;

// ---- timing kinds of producers (for hazard attribution)
const P_ALU = 0, P_LOAD = 1, P_MUL = 2, P_DIV = 3;

// ---- event classes: the model's cycles are sum over classes of count x cost (costs from params.cost)
const EV = ["retire", "hz.load", "hz.mul", "hz.div", "hz.other", "br.hit0", "br.hit1", "br.hit2", "br.nobtb",
    "br.mis", "ret.hit", "ret.miss", "jalr", "i.l2", "i.psram", "i.flash", "i.sram", "d.l2", "d.psram", "d.flash",
    "d.sram", "s.l2", "s.psram", "s.flash", "s.sram", "wb", "stub", "fetch.straddle", "d.xl2", "d.xpsram"];
const EVI = Object.fromEntries(EV.map((k, i) => [k, i]));

class Insn {
    constructor(pc, w, len) {
        this.pc = pc; this.w = w; this.len = len;
        this.op = O.ILLEGAL; this.rd = 0; this.rs1 = 0; this.rs2 = 0; this.rs3 = 0; this.imm = 0; this.f3 = 0;
        this.f7 = 0; this.src1 = 0; this.src2 = 0; this.dst = 0;
        this.n = 0; this.cyc = 0; // executions and cycles charged here
        this.stub = null;
        this.md = false;    // a mul/div (consumes through readyMd)
        this.store = false; // a store: its data operand (src2) is needed storeDataLate cycles later
    }
}

function decode(pc, w, len) {
    const d = new Insn(pc, w, len);
    const op = w & 0x7f, rd = (w >>> 7) & 31, f3 = (w >>> 12) & 7, rs1 = (w >>> 15) & 31, rs2 = (w >>> 20) & 31,
        f7 = w >>> 25;
    d.rd = rd; d.rs1 = rs1; d.rs2 = rs2; d.f3 = f3; d.f7 = f7;
    const immI = w >> 20, immS = ((w >> 25) << 5) | ((w >>> 7) & 31);
    const immB = ((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 63) << 5) | (((w >>> 8) & 15) << 1);
    const immJ = ((w >> 31) << 20) | (w & 0xff000) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 0x3ff) << 1);
    switch (op) {
    case 0x37: d.op = O.LUI; d.imm = w & 0xfffff000; d.dst = rd; break;
    case 0x17: d.op = O.AUIPC; d.imm = w & 0xfffff000; d.dst = rd; break;
    case 0x6f: d.op = O.JAL; d.imm = immJ; d.dst = rd; break;
    case 0x67: if (f3 === 0) { d.op = O.JALR; d.imm = immI; d.src1 = rs1; d.dst = rd; } break;
    case 0x63:
        if (f3 !== 2 && f3 !== 3) { d.op = [O.BEQ, O.BNE, 0, 0, O.BLT, O.BGE, O.BLTU, O.BGEU][f3]; d.imm = immB; d.src1 = rs1; d.src2 = rs2; }
        break;
    case 0x03:
        if (f3 !== 3 && f3 < 6) { d.op = [O.LB, O.LH, O.LW, 0, O.LBU, O.LHU][f3]; d.imm = immI; d.src1 = rs1; d.dst = rd; }
        break;
    case 0x23: if (f3 < 3) { d.op = [O.SB, O.SH, O.SW][f3]; d.imm = immS; d.src1 = rs1; d.src2 = rs2; d.store = true; } break;
    case 0x13:
        d.imm = immI; d.src1 = rs1; d.dst = rd;
        if (f3 === 1) d.op = f7 === 0 ? O.SLLI : O.ILLEGAL;
        else if (f3 === 5) d.op = f7 === 0 ? O.SRLI : f7 === 0x20 ? O.SRAI : O.ILLEGAL;
        else d.op = [O.ADDI, 0, O.SLTI, O.SLTIU, O.XORI, 0, O.ORI, O.ANDI][f3];
        if (f3 === 1 || f3 === 5) d.imm = rs2;
        break;
    case 0x33:
        d.src1 = rs1; d.src2 = rs2; d.dst = rd;
        if (f7 === 1) { d.op = [O.MUL, O.MULH, O.MULHSU, O.MULHU, O.DIV, O.DIVU, O.REM, O.REMU][f3]; d.md = true; }
        else if (f7 === 0x20) d.op = f3 === 0 ? O.SUB : f3 === 5 ? O.SRA : O.ILLEGAL;
        else if (f7 === 0) d.op = [O.ADD, O.SLL, O.SLT, O.SLTU, O.XOR, O.SRL, O.OR, O.AND][f3];
        break;
    case 0x0f: d.op = O.FENCE; break;
    case 0x73:
        if (w === 0x00100073) d.op = O.EBREAK;
        else if (w === 0x00000073) d.op = O.ECALL;
        else if (f3 & 3) { d.op = O.CSR; d.imm = w >>> 20; d.src1 = f3 & 4 ? 0 : rs1; d.dst = rd; }
        break;
    case 0x07: if (f3 === 2) { d.op = O.FLW; d.imm = immI; d.src1 = rs1; } break;
    case 0x27: if (f3 === 2) { d.op = O.FSW; d.imm = immS; d.src1 = rs1; } break;
    case 0x43: case 0x47: case 0x4b: case 0x4f: d.op = O.FMA; d.rs3 = w >>> 27; break;
    case 0x53:
        d.op = O.OPFP;
        if (f7 === 0x68 || f7 === 0x78) d.src1 = rs1;            // int -> float
        if (f7 === 0x60 || f7 === 0x70 || f7 === 0x50) d.dst = rd; // float -> int
        break;
    case 0x2f:
        if (f3 === 2) {
            const f5 = w >>> 27;
            d.op = f5 === 2 ? O.LR : f5 === 3 ? O.SC : O.AMO;
            d.src1 = rs1; d.src2 = rs2; d.dst = rd;
        }
        break;
    }
    return d;
}

// ---- memory: 64 KB pages over the 32-bit space; only the chip's memories may be touched
class Memory {
    constructor() {
        this.p8 = new Array(65536);
        this.p16 = new Array(65536);
        this.p32 = new Array(65536);
    }
    page(a) {
        const k = a >>> 16;
        let p = this.p8[k];
        if (p === undefined) {
            if (memOf(a) === M_NONE) throw new Error(`access to unmapped address 0x${(a >>> 0).toString(16)}`);
            p = this.p8[k] = new Uint8Array(65536);
            this.p16[k] = new Uint16Array(p.buffer);
            this.p32[k] = new Int32Array(p.buffer);
        }
        return k;
    }
    r8(a) { return this.p8[this.page(a)][a & 0xffff]; }
    w8(a, v) { this.p8[this.page(a)][a & 0xffff] = v; }
    r16(a) { return (a & 1) ? this.r8(a) | (this.r8(a + 1) << 8) : this.p16[this.page(a)][(a & 0xffff) >>> 1]; }
    w16(a, v) { if (a & 1) { this.w8(a, v & 255); this.w8(a + 1, (v >>> 8) & 255); } else this.p16[this.page(a)][(a & 0xffff) >>> 1] = v; }
    r32(a) {
        if (a & 3) return (this.r16(a) | (this.r16(a + 2) << 16)) | 0;
        return this.p32[this.page(a)][(a & 0xffff) >>> 2];
    }
    w32(a, v) {
        if (a & 3) { this.w16(a, v & 0xffff); this.w16(a + 2, (v >>> 16) & 0xffff); }
        else this.p32[this.page(a)][(a & 0xffff) >>> 2] = v;
    }
    writeBytes(a, bytes) { for (let i = 0; i < bytes.length; i++) this.w8(a + i, bytes[i]); }
    readBytes(a, n) { const o = new Uint8Array(n); for (let i = 0; i < n; i++) o[i] = this.r8(a + i); return o; }
}

class Machine {
    constructor(params, config = {}) {
        this.params = params;
        this.config = config;
        this.mem = new Memory();
        this.ms = new MemSys(params, config);
        this.bp = new BranchPredictor(params.predictor);
        this.x = new Int32Array(32);
        this.f = new Uint32Array(32);
        this.fcsr = 0;
        this.dec = new Array(65536); // decode pages: Array(32768) of Insn per 64 KB page
        this.stubs = new Map();      // address -> host function (m, args) => {ret, cycles, ins}
        this.stubIns = 0;            // instructions the stubs reported (part of instret)
        this.symbols = [];
        this.symByName = new Map();
        this.ev = new Float64Array(EV.length);   // events per class
        this.evCyc = new Float64Array(EV.length); // cycles per class
        this.cycles = 0;
        this.instret = 0;
        this.stores = 0;
        this.ready = new Float64Array(32);
        this.rkind = new Uint8Array(32);
        this.readyMd = new Float64Array(32); // when a value is ready for a mul/div consumer
        this.lastStoreWord = -1; this.lastStoreIns = -10;
        this.lastTaken = -10;
        this.curLine = -1;
        this._dCls = ["d.l2", "d.psram", "d.flash", "d.sram"].map(k => EVI[k]);
        this._sCls = ["s.l2", "s.psram", "s.flash", "s.sram"].map(k => EVI[k]);
        this._xCls = ["d.xl2", "d.xpsram"].map(k => EVI[k]);
        this.setCosts(params.cost);
    }

    setCosts(cost) {
        this.cost = new Float64Array(EV.length);
        for (const [k, v] of Object.entries(cost)) {
            if (!(k in EVI)) throw new Error(`unknown cost class ${k}`);
            this.cost[EVI[k]] = typeof v === "object" ? v.value : v;
        }
        const c = this.params.cpu;
        this.loadUse = c.loadUse; this.mulUse = c.mulUse; this.divUse = c.divUse;
        this.divToMd = c.divToMd ?? 0;           // extra stall when a mul/div consumes a divide's result
        this.storeDataLate = c.storeDataLate ?? 0; // cycles later than an address operand that store data is needed
        this.storeLoadSame = c.storeLoadSame ?? 0; // stall of a load right after a store to the same word
    }

    // ---- loading
    // Loads by section, not by segment: IDF's rodata segment starts with .flash_rodata_dummy, a reservation that
    // overlaps the text, so its file bytes must not land on the code. NOBITS sections are zeroed first, then every
    // allocated section with contents is copied.
    loadElf(elf) {
        const alloc = elf.sections.filter(s => (s.flags & 2) && s.size && memOf(s.addr) !== M_NONE);
        for (const s of alloc) if (s.type === 8) for (let a = s.addr; a < s.addr + s.size; a++) this.mem.w8(a, 0);
        const file = require("fs").readFileSync(elf.path);
        for (const s of alloc) if (s.type !== 8) this.mem.writeBytes(s.addr, file.subarray(s.offset, s.offset + s.size));
        this.symbols = elf.symbols.filter(s => s.type === 2 || s.type === 1 || s.type === 0)
            .sort((a, b) => a.value - b.value);
        for (const s of elf.symbols) if (!this.symByName.has(s.name)) this.symByName.set(s.name, s);
        this.funcs = elf.symbols.filter(s => s.type === 2 && s.size > 0).sort((a, b) => a.value - b.value);
    }
    sym(name) {
        const s = this.symByName.get(name);
        if (!s) throw new Error(`no symbol ${name}`);
        return s.value >>> 0;
    }
    funcAt(pc) {
        const f = this.funcs;
        let lo = 0, hi = f.length - 1, best = -1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (f[mid].value <= (pc >>> 0)) { best = mid; lo = mid + 1; } else hi = mid - 1; }
        if (best >= 0 && (pc >>> 0) < f[best].value + f[best].size) return f[best].name;
        return null;
    }
    addStub(addr, fn) { this.stubs.set(addr | 0, fn); }

    // ---- counters: absolute since the machine was made; take snapshots and subtract them
    counters() {
        const ev = {}, cyc = {};
        for (let i = 0; i < EV.length; i++) { ev[EV[i]] = this.ev[i]; cyc[EV[i]] = this.evCyc[i]; }
        const ms = this.ms;
        return {
            cycles: this.cycles, instret: this.instret, stubIns: this.stubIns, stores: this.stores,
            condBranches: this.bp.condBranches, mispredicts: this.bp.mispredicts,
            l1i: { hits: ms.l1i.hits, misses: ms.l1i.misses }, l1d: { hits: ms.l1d.hits, misses: ms.l1d.misses },
            l2: { hits: ms.l2.hits, misses: ms.l2.misses }, mem: { ...ms.count }, ev, cyc,
        };
    }
    static diff(b, a) {
        const sub = (x, y) => {
            if (typeof x === "number") return x - y;
            const o = {};
            for (const k of Object.keys(x)) o[k] = sub(x[k], y[k]);
            return o;
        };
        return sub(b, a);
    }
    // forget the per-PC charges (the profile), keeping caches, predictor and counters
    resetProfile() {
        for (const pg of this.dec) if (pg) for (const d of pg) if (d) { d.n = 0; d.cyc = 0; }
        this.stubBy = new Map();
    }
    // the nearest function symbol at or below pc, sized or not (assembler labels of the book's image have no size)
    funcNear(pc) {
        const f = this.near ??= this.elf.symbols.filter(s => (s.type === 2 || (s.type === 0 && s.bind !== undefined &&
            this.elf.sections[s.shndx] && (this.elf.sections[s.shndx].flags & 4))) && s.name && !/^[.$]|^L/.test(s.name))
            .sort((a, b) => a.value - b.value);
        let lo = 0, hi = f.length - 1, best = -1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (f[mid].value <= (pc >>> 0)) { best = mid; lo = mid + 1; } else hi = mid - 1; }
        return best >= 0 ? f[best].name : null;
    }
    // cycles and executions per function (and per PC if wanted)
    profile() {
        const by = new Map();
        for (const pg of this.dec) {
            if (!pg) continue;
            for (const d of pg) {
                if (!d || !d.n) continue;
                const name = (d.stub ? d.stubName : this.funcAt(d.pc)) ?? `?0x${(d.pc >>> 0).toString(16)}`;
                let r = by.get(name);
                if (!r) by.set(name, r = { name, cycles: 0, instret: 0 });
                r.cycles += d.cyc;
                r.instret += d.stub ? 0 : d.n;
            }
        }
        return [...by.values()].sort((a, b) => b.cycles - a.cycles);
    }

    _decodeAt(pc) {
        const lo = this.mem.r16(pc);
        let d;
        if ((lo & 3) !== 3) {
            const w = expand(lo);
            d = decode(pc, w, 2);
            if (!w) d.op = O.ILLEGAL;
        } else {
            const w = (lo | (this.mem.r16(pc + 2) << 16)) | 0;
            d = decode(pc, w, 4);
        }
        const st = this.stubs.get(pc | 0);
        if (st) { d.stub = st; d.stubName = st.stubName || "stub"; }
        let pg = this.dec[pc >>> 16];
        if (!pg) pg = this.dec[pc >>> 16] = new Array(32768);
        pg[(pc & 0xffff) >>> 1] = d;
        return d;
    }

    // charge `c` cycles of class i
    _ch(i, c) { this.ev[i] += 1; this.evCyc[i] += c; return c; }

    // run fn(args) to its return; returns a0. `sp` defaults to config.stack.
    call(fn, args = [], opts = {}) {
        try { return this._call(fn, args, opts); } catch (e) {
            if (!e.modelPc) { e.modelPc = true; e.message += ` (last pc 0x${(this.lastPc >>> 0).toString(16)} in ${this.funcNear(this.lastPc)}, ra 0x${(this.x[1] >>> 0).toString(16)} in ${this.funcNear(this.x[1])})`; }
            throw e;
        }
    }
    _call(fn, args = [], opts = {}) {
        const x = this.x;
        x[1] = SENTINEL;
        x[2] = (opts.sp ?? this.config.stack) | 0;
        for (let i = 0; i < args.length; i++) x[10 + i] = args[i] | 0;
        const pc = typeof fn === "string" ? this.sym(fn) : fn >>> 0;
        this.run(pc | 0, opts.limit ?? Infinity);
        return x[10];
    }

    fault(msg, pc) {
        const f = this.funcAt(pc);
        throw new Error(`${msg} at 0x${(pc >>> 0).toString(16)}${f ? ` (${f})` : ""}`);
    }

    run(pc, limit) {
        const x = this.x, mem = this.mem, ms = this.ms, bp = this.bp, ready = this.ready, rkind = this.rkind;
        const ev = this.ev, evCyc = this.evCyc, cost = this.cost, dec = this.dec, readyMd = this.readyMd;
        const loadUse = this.loadUse, mulUse = this.mulUse, divUse = this.divUse, divToMd = this.divToMd;
        const storeDataLate = this.storeDataLate, storeLoadSame = this.storeLoadSame;
        const cRetire = cost[EVI["retire"]];
        let cyc = this.cycles, ins = this.instret, curLine = this.curLine, lastTaken = this.lastTaken;
        let steps = 0;
        const H = [EVI["hz.other"], EVI["hz.load"], EVI["hz.mul"], EVI["hz.div"]];
        const charge = (i) => { ev[i]++; evCyc[i] += cost[i]; return cost[i]; };
        const iL2 = EVI["i.l2"], iPsram = EVI["i.psram"], iFlash = EVI["i.flash"], iSram = EVI["i.sram"];
        while (pc !== SENTINEL) {
            if (++steps > limit) this.fault(`step limit ${limit}`, pc);
            let pg = dec[pc >>> 16];
            let d = pg === undefined ? undefined : pg[(pc & 0xffff) >>> 1];
            if (d === undefined) d = this._decodeAt(pc);
            const c0 = cyc;
            this.lastPc = pc;
            if (d.stub) {
                // a host function: args in a0..a7, returns to ra like `ret` (RAS-predicted)
                const r = d.stub(this, x);
                const sc = r.cycles;
                if (this.stubBy) { // stub cycles by calling function (resetProfile clears it)
                    const k = this.funcAt(x[1]) ?? "?";
                    const e = this.stubBy.get(k) ?? { calls: 0, cycles: 0 };
                    e.calls++; e.cycles += sc; this.stubBy.set(k, e);
                }
                ev[EVI["stub"]]++; evCyc[EVI["stub"]] += sc;
                cyc += sc;
                if (r.ret !== undefined) x[10] = r.ret | 0;
                if (r.ins) { ins += Math.round(r.ins); this.stubIns += Math.round(r.ins); }
                const target = x[1];
                const pred = bp.rasPop();
                cyc += charge(pred === target ? EVI["ret.hit"] : EVI["ret.miss"]);
                d.n++; d.cyc += cyc - c0;
                pc = target;
                continue;
            }
            // ---- front end: a fetch of each new I-cache line
            let t = cyc;
            const line = pc >>> 6;
            if (line !== curLine) {
                const p = ms.fetch(pc);
                if (p !== P_HIT) t += charge(p === P_L2 ? iL2 : p === P_EXT ? (ms.lastMem === M_FLASH ? iFlash : iPsram) : iSram);
                curLine = line;
            }
            if (d.len === 4 && (pc & 63) === 62) {
                const p = ms.fetch(pc + 2);
                if (p !== P_HIT) t += charge(p === P_L2 ? iL2 : p === P_EXT ? (ms.lastMem === M_FLASH ? iFlash : iPsram) : iSram);
                curLine = (pc + 2) >>> 6;
            }
            // ---- operand interlocks
            let r1, r2;
            if (d.md) { r1 = readyMd[d.src1]; r2 = readyMd[d.src2]; }
            else { r1 = ready[d.src1]; r2 = ready[d.src2]; if (d.store) r2 -= storeDataLate; }
            if (r1 > t || r2 > t) {
                const r = r1 > r2 ? r1 : r2;
                const k = H[r1 > r2 ? rkind[d.src1] : rkind[d.src2]];
                ev[k]++; evCyc[k] += r - t;
                t = r;
            }
            let next = pc + d.len, a, rv = 0, prod = P_ALU, lat = 1, pen = 0, ras = false, tk = false;
            const s1 = x[d.rs1], s2 = x[d.rs2];
            switch (d.op) {
            case O.LUI: rv = d.imm; break;
            case O.AUIPC: rv = (pc + d.imm) | 0; break;
            case O.ADDI: rv = (s1 + d.imm) | 0; break;
            case O.SLTI: rv = s1 < d.imm ? 1 : 0; break;
            case O.SLTIU: rv = (s1 >>> 0) < (d.imm >>> 0) ? 1 : 0; break;
            case O.XORI: rv = s1 ^ d.imm; break;
            case O.ORI: rv = s1 | d.imm; break;
            case O.ANDI: rv = s1 & d.imm; break;
            case O.SLLI: rv = s1 << d.imm; break;
            case O.SRLI: rv = s1 >>> d.imm; break;
            case O.SRAI: rv = s1 >> d.imm; break;
            case O.ADD: rv = (s1 + s2) | 0; break;
            case O.SUB: rv = (s1 - s2) | 0; break;
            case O.SLL: rv = s1 << (s2 & 31); break;
            case O.SLT: rv = s1 < s2 ? 1 : 0; break;
            case O.SLTU: rv = (s1 >>> 0) < (s2 >>> 0) ? 1 : 0; break;
            case O.XOR: rv = s1 ^ s2; break;
            case O.SRL: rv = s1 >>> (s2 & 31); break;
            case O.SRA: rv = s1 >> (s2 & 31); break;
            case O.OR: rv = s1 | s2; break;
            case O.AND: rv = s1 & s2; break;
            case O.MUL: rv = Math.imul(s1, s2); prod = P_MUL; lat = 1 + mulUse; break;
            case O.MULH: rv = Number((BigInt(s1) * BigInt(s2)) >> 32n) | 0; prod = P_MUL; lat = 1 + mulUse; break;
            case O.MULHSU: rv = Number((BigInt(s1) * BigInt(s2 >>> 0)) >> 32n) | 0; prod = P_MUL; lat = 1 + mulUse; break;
            case O.MULHU: rv = Number((BigInt(s1 >>> 0) * BigInt(s2 >>> 0)) >> 32n) | 0; prod = P_MUL; lat = 1 + mulUse; break;
            case O.DIV: rv = s2 === 0 ? -1 : (s1 === -2147483648 && s2 === -1 ? s1 : (s1 / s2) | 0); prod = P_DIV; lat = 1 + divUse; break;
            case O.DIVU: rv = s2 === 0 ? -1 : ((s1 >>> 0) / (s2 >>> 0)) | 0; prod = P_DIV; lat = 1 + divUse; break;
            case O.REM: rv = s2 === 0 ? s1 : (s1 === -2147483648 && s2 === -1 ? 0 : s1 % s2); prod = P_DIV; lat = 1 + divUse; break;
            case O.REMU: rv = s2 === 0 ? s1 : ((s1 >>> 0) % (s2 >>> 0)) | 0; prod = P_DIV; lat = 1 + divUse; break;
            case O.LB: case O.LH: case O.LW: case O.LBU: case O.LHU: {
                a = (s1 + d.imm) | 0;
                if (storeLoadSame && this.lastStoreIns === ins - 1 && (a >>> 2) === this.lastStoreWord) {
                    ev[H[0]]++; evCyc[H[0]] += storeLoadSame; t += storeLoadSame;
                }
                t += this._mem(a, false);
                if (d.op === O.LW) rv = mem.r32(a);
                else if (d.op === O.LBU) rv = mem.r8(a);
                else if (d.op === O.LHU) rv = mem.r16(a);
                else if (d.op === O.LB) rv = (mem.r8(a) << 24) >> 24;
                else rv = (mem.r16(a) << 16) >> 16;
                prod = P_LOAD; lat = 1 + loadUse;
                break;
            }
            case O.SB: case O.SH: case O.SW:
                a = (s1 + d.imm) | 0;
                t += this._mem(a, true);
                if (d.op === O.SW) mem.w32(a, s2); else if (d.op === O.SB) mem.w8(a, s2 & 255); else mem.w16(a, s2 & 0xffff);
                this.stores++;
                this.lastStoreWord = a >>> 2; this.lastStoreIns = ins;
                break;
            case O.BEQ: case O.BNE: case O.BLT: case O.BGE: case O.BLTU: case O.BGEU: {
                let taken;
                switch (d.op) {
                case O.BEQ: taken = s1 === s2; break;
                case O.BNE: taken = s1 !== s2; break;
                case O.BLT: taken = s1 < s2; break;
                case O.BGE: taken = s1 >= s2; break;
                case O.BLTU: taken = (s1 >>> 0) < (s2 >>> 0); break;
                default: taken = (s1 >>> 0) >= (s2 >>> 0);
                }
                const target = (pc + d.imm) | 0;
                const mis = bp.cond(pc, taken);
                if (mis) pen = charge(EVI["br.mis"]);
                else if (taken) {
                    if (bp.btbHit(pc, target)) {
                        const dist = ins - lastTaken - 1;
                        pen = charge(dist <= 0 ? EVI["br.hit0"] : dist === 1 ? EVI["br.hit1"] : EVI["br.hit2"]);
                    } else pen = charge(EVI["br.nobtb"]);
                }
                if (taken) { bp.btbInsert(pc, target); next = target; tk = true; }
                break;
            }
            case O.JAL: {
                const target = (pc + d.imm) | 0;
                if (bp.btbHit(pc, target)) {
                    const dist = ins - lastTaken - 1;
                    pen = charge(dist <= 0 ? EVI["br.hit0"] : dist === 1 ? EVI["br.hit1"] : EVI["br.hit2"]);
                } else pen = charge(EVI["br.nobtb"]);
                bp.btbInsert(pc, target);
                if (d.rd === 1 || d.rd === 5) bp.rasPush((pc + d.len) | 0);
                rv = (pc + d.len) | 0;
                next = target;
                tk = true;
                break;
            }
            case O.JALR: {
                const target = (s1 + d.imm) & ~1;
                const link = d.rd === 1 || d.rd === 5, src = d.rs1 === 1 || d.rs1 === 5;
                if (src) { // RAS pop (a return, or a call through ra: pop and push)
                    ras = true;
                    const p = bp.rasPop();
                    pen = charge(p === target ? EVI["ret.hit"] : EVI["ret.miss"]);
                } else pen = charge(EVI["jalr"]);
                if (link) bp.rasPush((pc + d.len) | 0);
                rv = (pc + d.len) | 0;
                next = target;
                tk = true;
                break;
            }
            case O.FENCE: break;
            case O.CSR: rv = this._csr(d, s1, pc); break;
            case O.FLW:
                a = (s1 + d.imm) | 0;
                t += this._mem(a, false);
                this.f[d.rd] = mem.r32(a);
                break;
            case O.FSW:
                a = (s1 + d.imm) | 0;
                t += this._mem(a, true);
                mem.w32(a, this.f[d.rs2] | 0);
                this.stores++;
                break;
            case O.FMA: case O.OPFP: rv = this._fp(d, s1, pc); break;
            case O.LR: a = s1; t += this._mem(a, false); rv = mem.r32(a); this.resv = a; prod = P_LOAD; lat = 1 + loadUse; break;
            case O.SC: a = s1; t += this._mem(a, true); if (this.resv === a) { mem.w32(a, s2); rv = 0; } else rv = 1; this.resv = -1; this.stores++; break;
            case O.AMO: {
                a = s1;
                t += this._mem(a, true);
                const old = mem.r32(a), f5 = d.w >>> 27;
                let nv;
                switch (f5) {
                case 1: nv = s2; break;                                  // amoswap
                case 0: nv = (old + s2) | 0; break;                      // amoadd
                case 4: nv = old ^ s2; break;
                case 12: nv = old & s2; break;
                case 8: nv = old | s2; break;
                case 16: nv = Math.min(old, s2); break;
                case 20: nv = Math.max(old, s2); break;
                case 24: nv = Math.min(old >>> 0, s2 >>> 0) | 0; break;
                case 28: nv = Math.max(old >>> 0, s2 >>> 0) | 0; break;
                default: this.fault("unsupported AMO", pc);
                }
                mem.w32(a, nv); rv = old; this.stores++; prod = P_LOAD; lat = 1 + loadUse;
                break;
            }
            default:
                this.fault(`unsupported instruction 0x${(d.w >>> 0).toString(16)} (len ${d.len})`, pc);
            }
            if (d.dst !== 0) {
                x[d.dst] = rv;
                ready[d.dst] = t + lat;
                readyMd[d.dst] = prod === P_DIV ? t + lat + divToMd : t + lat;
                rkind[d.dst] = prod;
            }
            // retire, then the branch penalty delays what follows
            ev[0]++; evCyc[0] += cRetire;
            cyc = t + cRetire + pen;
            ins++;
            // a RAS-predicted transfer is redirected at pre-decode, not through the BTB: it does not count as the
            // previous taken transfer for the distance classes (calibration: depth1..4, call8)
            if (tk && !ras) lastTaken = ins - 1;
            d.n++; d.cyc += cyc - c0;
            pc = next;
        }
        this.cycles = cyc; this.instret = ins; this.curLine = curLine; this.lastTaken = lastTaken;
    }

    // a data access through the memory system; charges the cost of the path the access took
    _mem(a, store) {
        const ms = this.ms, p = ms.data(a, store);
        let c = 0;
        if (p !== P_HIT) {
            const base = store ? this._sCls : this._dCls;
            const i = p === P_L2 ? base[0] : p === P_EXT ? (ms.lastMem === M_FLASH ? base[2] : base[1])
                : p === P_XL2 ? this._xCls[0] : p === P_XEXT ? this._xCls[1] : base[3];
            this.ev[i]++; this.evCyc[i] += this.cost[i];
            c = this.cost[i];
        }
        if (ms.wb) {
            const w = EVI["wb"], wc = this.cost[w] * ms.wb;
            this.ev[w] += ms.wb; this.evCyc[w] += wc;
            c += wc;
        }
        return c;
    }

    _csr(d, s1, pc) {
        const csr = d.imm, f3 = d.f3;
        let old;
        if (csr === 1) old = this.fcsr & 31;
        else if (csr === 2) old = this.fcsr >> 5;
        else if (csr === 3) old = this.fcsr;
        else if (csr === 0xb00 || csr === 0xc00) return Math.floor(this.cycles) | 0;
        else if (csr === 0xb02 || csr === 0xc02) return this.instret | 0;
        else this.fault(`unsupported CSR 0x${csr.toString(16)}`, pc);
        const src = f3 & 4 ? d.rs1 : s1;
        if ((f3 & 3) === 1 || d.rs1 !== 0) {
            const v = (f3 & 3) === 1 ? src : (f3 & 3) === 2 ? old | src : old & ~src;
            this.fcsr = csr === 1 ? (this.fcsr & 0xe0) | (v & 31) : csr === 2 ? (this.fcsr & 31) | ((v & 7) << 5) : v & 0xff;
        }
        return old;
    }

    _fp(d, s1, pc) {
        // RV32F, as the book's interpreter executes it
        const f = this.f, w = d.w, f7 = d.f7, f3 = d.f3, rd = d.rd, rs2 = d.rs2;
        const rounding = rm => { const m = rm === 7 ? this.fcsr >> 5 : rm; if (m > 4) this.fault("unsupported rounding mode", pc); return m; };
        F.fstate.flags = 0;
        let rv = 0;
        if (d.op === O.FMA) {
            const op = w & 0x7f;
            if (f7 & 3) this.fault("unsupported F instruction", pc);
            f[rd] = F.fma(f[d.rs1], f[rs2], f[w >>> 27], op >= 0x4b ? 1 : 0, op === 0x47 || op === 0x4f ? 1 : 0, rounding(f3));
        } else {
            const p = f[d.rs1], q = f[rs2];
            if (f7 === 0x00) f[rd] = F.fadd(p, q, rounding(f3));
            else if (f7 === 0x04) f[rd] = F.fadd(p, (q ^ F.SIGN) >>> 0, rounding(f3));
            else if (f7 === 0x08) f[rd] = F.fmul(p, q, rounding(f3));
            else if (f7 === 0x0c) f[rd] = F.fdiv(p, q, rounding(f3));
            else if (f7 === 0x2c && rs2 === 0) f[rd] = F.fsqrt(p, rounding(f3));
            else if (f7 === 0x10 && f3 < 3) f[rd] = ((p & 0x7fffffff) | ((f3 === 0 ? q : f3 === 1 ? ~q : p ^ q) & F.SIGN)) >>> 0;
            else if (f7 === 0x14 && f3 < 2) f[rd] = F.fminmax(p, q, f3 === 1);
            else if (f7 === 0x60 && rs2 < 2) rv = F.toInt(p, rounding(f3), rs2 === 1);
            else if (f7 === 0x68 && rs2 < 2) f[rd] = F.fromInt(s1, rounding(f3), rs2 === 1);
            else if (f7 === 0x70 && rs2 === 0 && f3 === 0) rv = p | 0;
            else if (f7 === 0x70 && rs2 === 0 && f3 === 1) rv = F.fclass(p);
            else if (f7 === 0x50 && f3 < 3) rv = F.fcompare(p, q, f3);
            else if (f7 === 0x78 && rs2 === 0 && f3 === 0) f[rd] = s1 >>> 0;
            else this.fault("unsupported F instruction", pc);
        }
        this.fcsr |= F.fstate.flags;
        return rv;
    }
}

module.exports = { Machine, Memory, decode, O, EV, EVI, SENTINEL };
