// rv32f.js — RV32F arithmetic on binary32 bit patterns, exact through BigInt, rounded once.
// Forked unchanged from the book's tools/host/rv32-interp.js (One Machine, Many Targets), lines noted in
// costmodel/rv32p4.js; only the module wrapper and the exported `fstate` (the accrued flags) are new.
"use strict";
const fstate = { flags: 0 };
// ---- RV32F: binary32 arithmetic on bit patterns, exact through BigInt, rounded once ----
const NX = 1, UF = 2, OF = 4, DZ = 8, NV = 16, NAN = 0x7fc00000, SIGN = 0x80000000;
// flags: fstate.flags (the exception flags the current instruction raises)
const isNaN32 = b => (b & 0x7fffffff) > 0x7f800000;
const isSNaN = b => isNaN32(b) && !(b & 0x400000);
const isInf = b => (b & 0x7fffffff) === 0x7f800000;
const isZero = b => (b & 0x7fffffff) === 0;
const sigOf = b => BigInt(b & 0x7f800000 ? (b & 0x7fffff) | 0x800000 : b & 0x7fffff);
const expOf = b => b & 0x7f800000 ? ((b >>> 23) & 255) - 150 : -149;
const bitLength = n => n.toString(2).length;
const signed0 = sign => sign ? SIGN : 0;
const invalid = () => { fstate.flags |= NV; return NAN; };
// NaN operands give the canonical NaN; a signaling one raises NV.
const nanOf = (...ops) => { if (ops.some(isSNaN)) fstate.flags |= NV; return NAN; };

// sig >> shift rounded with rm, for a value of the given sign; sticky: nonzero bits below sig. [result, inexact]
function shiftRound(sign, sig, shift, sticky, rm) {
    if (shift <= 0) {
        if (sticky) throw new Error("rv32-interp: rounding with too few guard bits");
        return [sig << BigInt(-shift), false];
    }
    const q = sig >> BigInt(shift), r = sig - (q << BigInt(shift)), half = 1n << BigInt(shift - 1);
    if (r === 0n && !sticky) return [q, false];
    const up = rm === 0 ? r > half || (r === half && (sticky || (q & 1n) === 1n)) :
        rm === 2 ? sign === 1 : rm === 3 ? sign === 0 : rm === 4 ? r >= half : false;
    return [up ? q + 1n : q, true];
}

// The binary32 nearest to (-1)^sign * sig * 2^exp (plus sticky) under rm, with NX, UF (tininess after rounding), OF.
function round(sign, sig, exp, sticky, rm) {
    const top = exp + bitLength(sig) - 1;
    let lsb = top - 23, tiny = false;
    if (top < -126) {
        tiny = top < -127 || shiftRound(sign, sig, lsb - exp, sticky, rm)[0] < 1n << 24n;
        lsb = -149;
    }
    let [q, inexact] = shiftRound(sign, sig, lsb - exp, sticky, rm);
    if (inexact) fstate.flags |= NX | (tiny ? UF : 0);
    if (q === 1n << 24n) { q >>= 1n; lsb++; }
    const m = Number(q);
    if (m < 0x800000) return ((sign << 31) | m) >>> 0;
    if (lsb + 150 >= 255) {
        fstate.flags |= OF | NX;
        const toInf = rm === 0 || rm === 4 || (rm === 2 && sign) || (rm === 3 && !sign);
        return ((sign << 31) | (toInf ? 0x7f800000 : 0x7f7fffff)) >>> 0;
    }
    return ((sign << 31) | ((lsb + 150) << 23) | (m - 0x800000)) >>> 0;
}

// sa * 2^ea + sb * 2^eb exactly, rounded; an exact zero is +0 (-0 when rounding down).
function sum(sa, ea, sb, eb, rm) {
    const e = Math.min(ea, eb), s = (sa << BigInt(ea - e)) + (sb << BigInt(eb - e));
    if (s === 0n) return signed0(rm === 2);
    return s < 0n ? round(1, -s, e, false, rm) : round(0, s, e, false, rm);
}
const signedSig = b => b & SIGN ? -sigOf(b) : sigOf(b);

function fadd(a, b, rm) {
    if (isNaN32(a) || isNaN32(b)) return nanOf(a, b);
    if (isInf(a)) return isInf(b) && (a ^ b) & SIGN ? invalid() : a;
    if (isInf(b)) return b;
    if (isZero(a) && isZero(b)) return (a & b & SIGN) ? SIGN : (a | b) & SIGN ? signed0(rm === 2) : 0;
    return sum(signedSig(a), expOf(a), signedSig(b), expOf(b), rm);
}

function fmul(a, b, rm) {
    if (isNaN32(a) || isNaN32(b)) return nanOf(a, b);
    const sign = (a ^ b) >>> 31;
    if (isInf(a) || isInf(b)) return isZero(a) || isZero(b) ? invalid() : ((sign << 31) | 0x7f800000) >>> 0;
    if (isZero(a) || isZero(b)) return signed0(sign);
    return round(sign, sigOf(a) * sigOf(b), expOf(a) + expOf(b), false, rm);
}

function fdiv(a, b, rm) {
    if (isNaN32(a) || isNaN32(b)) return nanOf(a, b);
    const sign = (a ^ b) >>> 31;
    if (isInf(a)) return isInf(b) ? invalid() : ((sign << 31) | 0x7f800000) >>> 0;
    if (isInf(b)) return signed0(sign);
    if (isZero(b)) {
        if (isZero(a)) return invalid();
        fstate.flags |= DZ;
        return ((sign << 31) | 0x7f800000) >>> 0;
    }
    if (isZero(a)) return signed0(sign);
    const n = sigOf(a) << 50n, d = sigOf(b), q = n / d;
    return round(sign, q, expOf(a) - expOf(b) - 50, q * d !== n, rm);
}

function isqrt(n) {
    if (n < 2n) return n;
    let x = 1n << BigInt((bitLength(n) >> 1) + 1);
    for (;;) { const y = (x + n / x) >> 1n; if (y >= x) return x; x = y; }
}

function fsqrt(a, rm) {
    if (isNaN32(a)) return nanOf(a);
    if (isZero(a)) return a;
    if (a & SIGN) return invalid();
    if (isInf(a)) return a;
    let s = sigOf(a), e = expOf(a);
    if (e & 1) { s <<= 1n; e--; }
    const n = s << 80n, r = isqrt(n);
    return round(0, r, (e - 80) / 2, r * r !== n, rm);
}

// (-1)^negP * a * b + (-1)^negC * c, rounded once (fmadd, fmsub, fnmsub, fnmadd).
function fma(a, b, c, negP, negC, rm) {
    if (isNaN32(a) || isNaN32(b)) return nanOf(a, b, c);
    if ((isInf(a) && isZero(b)) || (isZero(a) && isInf(b))) { if (isSNaN(c)) fstate.flags |= NV; return invalid(); }
    if (isNaN32(c)) return nanOf(c);
    const signP = ((a ^ b) >>> 31) ^ negP, cc = (c ^ (negC << 31)) >>> 0;
    if (isInf(a) || isInf(b)) return isInf(cc) && (cc >>> 31) !== signP ? invalid() : ((signP << 31) | 0x7f800000) >>> 0;
    if (isInf(cc)) return cc;
    if (isZero(a) || isZero(b)) return isZero(cc) ? (signP === cc >>> 31 ? signed0(signP) : signed0(rm === 2)) : cc;
    const p = sigOf(a) * sigOf(b);
    return sum(signP ? -p : p, expOf(a) + expOf(b), signedSig(cc), expOf(cc), rm);
}

// -0 < +0; neither operand is a NaN.
const order = b => b & SIGN ? -(b & 0x7fffffff) - 1 : b;
function fminmax(a, b, max) {
    if (isSNaN(a) || isSNaN(b)) fstate.flags |= NV;
    if (isNaN32(a)) return isNaN32(b) ? NAN : b;
    if (isNaN32(b)) return a;
    return (order(a) < order(b)) === max ? b : a;
}

const f32 = new Float32Array(1), f32bits = new Uint32Array(f32.buffer);
const valueOf = b => { f32bits[0] = b; return f32[0]; };
function fcompare(a, b, f3) { // fle (0), flt (1), feq (2)
    if (isNaN32(a) || isNaN32(b)) {
        if (f3 !== 2 || isSNaN(a) || isSNaN(b)) fstate.flags |= NV;
        return 0;
    }
    const x = valueOf(a), y = valueOf(b);
    return Number(f3 === 2 ? x === y : f3 === 1 ? x < y : x <= y);
}

function fclass(a) {
    const sign = a >>> 31, e = (a >>> 23) & 255, m = a & 0x7fffff;
    if (e === 255) return m ? (m & 0x400000 ? 1 << 9 : 1 << 8) : sign ? 1 : 1 << 7;
    if (e === 0) return m ? (sign ? 1 << 2 : 1 << 5) : sign ? 1 << 3 : 1 << 4;
    return sign ? 1 << 1 : 1 << 6;
}

// fcvt.w.s and fcvt.wu.s: out of range (after rounding) and NaN saturate with NV alone.
function toInt(a, rm, unsigned) {
    const sign = a >>> 31;
    const saturated = () => { fstate.flags |= NV; return unsigned ? (sign && !isNaN32(a) ? 0 : -1) : (sign && !isNaN32(a) ? -0x80000000 : 0x7fffffff); };
    if (isNaN32(a) || isInf(a)) return saturated();
    if (isZero(a)) return 0;
    const [q, inexact] = shiftRound(sign, sigOf(a), -expOf(a), false, rm);
    const v = sign ? -q : q;
    if (unsigned ? v < 0n || v > 0xffffffffn : v < -0x80000000n || v > 0x7fffffffn) return saturated();
    if (inexact) fstate.flags |= NX;
    return Number(BigInt.asIntN(32, v));
}

function fromInt(v, rm, unsigned) {
    if (v === 0) return 0;
    const sign = !unsigned && v < 0 ? 1 : 0;
    return round(sign, BigInt(unsigned ? v >>> 0 : Math.abs(v)), 0, false, rm);
}

module.exports = { fstate, fadd, fmul, fdiv, fsqrt, fma, fminmax, fcompare, fclass, toInt, fromInt, SIGN };
