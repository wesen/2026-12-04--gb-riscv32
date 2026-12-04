// bpred.js — branch prediction of the P4 HP core as the TRM describes it (§2.12): a BHT of 2-bit saturating counters
// indexed by global branch history, a small BTB for the targets of conditional branches and direct jumps, and a
// return address stack. Sizes come from the TRM; the index function and the BTB replacement are parameters chosen by
// calibration (bht.index: "ghr" = history only, "gshare" = history XOR pc bits, "concat" = pc bits above history).
"use strict";

class BranchPredictor {
    constructor(p) {
        this.histBits = p.bht.histBits;
        this.indexBits = p.bht.indexBits;
        this.indexKind = p.bht.index;
        this.pcShift = p.bht.pcShift ?? 1;
        this.pcBits = p.bht.pcBits ?? 0;
        this.ctr = new Uint8Array(1 << this.indexBits).fill(p.bht.init ?? 1); // 0 SNT, 1 WNT, 2 WT, 3 ST
        this.hist = 0;
        this.btbN = p.btb.entries;
        this.btbPc = new Int32Array(this.btbN).fill(-1);
        this.btbTgt = new Int32Array(this.btbN);
        this.btbStamp = new Float64Array(this.btbN);
        this.btbClock = 0;
        this.btbPolicy = p.btb.policy ?? "lru";
        this.btbAssoc = p.btb.assoc ?? this.btbN; // full associativity by default
        this.rasN = p.ras.entries;
        this.ras = new Int32Array(this.rasN);
        this.rasTop = 0;   // number of valid entries (saturating at rasN; the oldest is dropped on overflow)
        this.condBranches = 0;
        this.mispredicts = 0;
    }

    reset() {
        this.ctr.fill(1);
        this.hist = 0;
        this.btbPc.fill(-1);
        this.btbClock = 0;
        this.rasTop = 0;
        this.condBranches = this.mispredicts = 0;
    }

    _index(pc) {
        const h = this.hist & ((1 << this.histBits) - 1), mask = (1 << this.indexBits) - 1;
        if (this.indexKind === "gshare") return (h ^ (pc >>> this.pcShift)) & mask;
        if (this.indexKind === "concat")
            return ((((pc >>> this.pcShift) & ((1 << this.pcBits) - 1)) << this.histBits) | h) & mask;
        return h & mask;
    }

    // a conditional branch: returns true if its direction was mispredicted; updates counter and history
    cond(pc, taken) {
        this.condBranches++;
        const i = this._index(pc), c = this.ctr[i], pred = c >= 2;
        this.ctr[i] = taken ? (c < 3 ? c + 1 : 3) : (c > 0 ? c - 1 : 0);
        this.hist = ((this.hist << 1) | (taken ? 1 : 0)) & 0xffff;
        if (pred !== taken) { this.mispredicts++; return true; }
        return false;
    }

    _set(pc) {
        if (this.btbAssoc >= this.btbN) return 0;
        return ((pc >>> 1) % (this.btbN / this.btbAssoc)) * this.btbAssoc;
    }

    // BTB lookup: true if pc is present with this target
    btbHit(pc, target) {
        const b = this._set(pc), e = b + this.btbAssoc;
        for (let k = b; k < e; k++) {
            if (this.btbPc[k] === pc) {
                if (this.btbPolicy === "lru") this.btbStamp[k] = ++this.btbClock;
                return this.btbTgt[k] === target;
            }
        }
        return false;
    }

    btbInsert(pc, target) {
        const b = this._set(pc), e = b + this.btbAssoc;
        let v = b;
        for (let k = b; k < e; k++) {
            if (this.btbPc[k] === pc) { this.btbTgt[k] = target; return; }
            if (this.btbPc[k] === -1) { v = k; break; }
            if (this.btbStamp[k] < this.btbStamp[v]) v = k;
        }
        this.btbPc[v] = pc;
        this.btbTgt[v] = target;
        this.btbStamp[v] = ++this.btbClock;
    }

    rasPush(a) {
        if (this.rasTop === this.rasN) { this.ras.copyWithin(0, 1); this.rasTop--; }
        this.ras[this.rasTop++] = a;
    }

    rasPop() {
        if (this.rasTop === 0) return -1;
        return this.ras[--this.rasTop];
    }
}

module.exports = { BranchPredictor };
