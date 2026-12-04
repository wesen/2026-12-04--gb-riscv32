// stubs.js — host functions for the ESP32-P4 ROM routines the firmware calls (esp_rom/esp32p4/ld/esp32p4.rom.newlib.ld:
// memset 0x4fc00268, memcpy 0x4fc0026c, memmove 0x4fc00270, memcmp 0x4fc00274). Their code is in the chip's ROM, not
// in the ELF, so the model performs them on its memory and charges
//   a base cost per call, interpolated in a table of (bytes, cycles) measured on the chip with L1-resident buffers
//   (params.stubs.<name>, calibrated by the memcpy/memset kernels of the `cal` command), plus
//   the cache effects of the bytes they touch: one data access per 64-byte line read or written.
// They also report the instructions the ROM code retires (params.stubs.<name>Ins, from the same kernels), so the
// model's instruction count can be compared with the chip's minstret.
"use strict";

function interp(table, n) {
    if (!table || !table.length) return 0;
    if (n <= table[0][0]) return table[0][1];
    for (let i = 1; i < table.length; i++) {
        const [x1, y1] = table[i];
        if (n <= x1) {
            const [x0, y0] = table[i - 1];
            return y0 + (y1 - y0) * (n - x0) / (x1 - x0);
        }
    }
    const [x0, y0] = table[table.length - 2], [x1, y1] = table[table.length - 1];
    return y1 + (y1 - y0) * (n - x1) / (x1 - x0);
}

// one data access per line of [a, a + n)
function touch(m, a, n, store) {
    let c = 0;
    if (n <= 0) return 0;
    const end = (a >>> 0) + n;
    for (let l = (a >>> 0) & ~63; l < end; l += 64) c += m._mem(l | 0, store);
    return c;
}

// libgcc routines in the ROM (esp32p4.rom.libgcc.ld, esp32p4.rom.rvfp.ld): soft double arithmetic and 64-bit
// helpers, executed with JavaScript numbers (IEEE binary64, the same results) at a flat, uncalibrated cost
// (params.stubs.libgcc, default 60 cycles): they are not expected on any measured path, and every call is counted.
const dv = new DataView(new ArrayBuffer(8));
const toD = (lo, hi) => { dv.setInt32(0, lo, true); dv.setInt32(4, hi, true); return dv.getFloat64(0, true); };
const fromD = (v) => { dv.setFloat64(0, v, true); return [dv.getInt32(0, true), dv.getInt32(4, true)]; };
const u64 = (lo, hi) => (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);
const s64 = (lo, hi) => BigInt.asIntN(64, u64(lo, hi));
const ret64 = (v) => { const u = BigInt.asUintN(64, v); return [Number(u & 0xffffffffn) | 0, Number(u >> 32n) | 0]; };
const cmp = (a, b, unordered) => (Number.isNaN(a) || Number.isNaN(b)) ? unordered : a < b ? -1 : a > b ? 1 : 0;
const LIBGCC = {
    __adddf3: x => fromD(toD(x[10], x[11]) + toD(x[12], x[13])),
    __subdf3: x => fromD(toD(x[10], x[11]) - toD(x[12], x[13])),
    __muldf3: x => fromD(toD(x[10], x[11]) * toD(x[12], x[13])),
    __divdf3: x => fromD(toD(x[10], x[11]) / toD(x[12], x[13])),
    __negdf2: x => fromD(-toD(x[10], x[11])),
    __eqdf2: x => [cmp(toD(x[10], x[11]), toD(x[12], x[13]), 1) !== 0 ? 1 : 0],
    __nedf2: x => [cmp(toD(x[10], x[11]), toD(x[12], x[13]), 1) !== 0 ? 1 : 0],
    __ltdf2: x => [cmp(toD(x[10], x[11]), toD(x[12], x[13]), 1)],
    __ledf2: x => [cmp(toD(x[10], x[11]), toD(x[12], x[13]), 1)],
    __gtdf2: x => [cmp(toD(x[10], x[11]), toD(x[12], x[13]), -1)],
    __gedf2: x => [cmp(toD(x[10], x[11]), toD(x[12], x[13]), -1)],
    __unorddf2: x => [Number.isNaN(toD(x[10], x[11])) || Number.isNaN(toD(x[12], x[13])) ? 1 : 0],
    __floatsidf: x => fromD(x[10]),
    __floatunsidf: x => fromD(x[10] >>> 0),
    __floatdidf: x => fromD(Number(s64(x[10], x[11]))),
    __floatundidf: x => fromD(Number(u64(x[10], x[11]))),
    __fixdfsi: x => { const v = Math.trunc(toD(x[10], x[11])); return [v > 2147483647 ? 2147483647 : v < -2147483648 ? -2147483648 : v | 0]; },
    __fixunsdfsi: x => { const v = Math.trunc(toD(x[10], x[11])); return [v <= 0 ? 0 : v >= 4294967295 ? -1 : v >>> 0 | 0]; },
    __fixdfdi: x => ret64(BigInt(Math.trunc(toD(x[10], x[11])))),
    __udivdi3: x => ret64(u64(x[12], x[13]) ? u64(x[10], x[11]) / u64(x[12], x[13]) : -1n),
    __umoddi3: x => ret64(u64(x[12], x[13]) ? u64(x[10], x[11]) % u64(x[12], x[13]) : u64(x[10], x[11])),
    __divdi3: x => ret64(s64(x[12], x[13]) ? s64(x[10], x[11]) / s64(x[12], x[13]) : -1n),
    __moddi3: x => ret64(s64(x[12], x[13]) ? s64(x[10], x[11]) % s64(x[12], x[13]) : s64(x[10], x[11])),
    __muldi3: x => ret64(u64(x[10], x[11]) * u64(x[12], x[13])),
    __ashldi3: x => ret64(u64(x[10], x[11]) << BigInt(x[12] & 63)),
    __lshrdi3: x => ret64(u64(x[10], x[11]) >> BigInt(x[12] & 63)),
    __ashrdi3: x => ret64(s64(x[10], x[11]) >> BigInt(x[12] & 63)),
    __clzsi2: x => [Math.clz32(x[10])],
    __ctzsi2: x => [x[10] ? 31 - Math.clz32(x[10] & -x[10]) : 32],
    __popcountsi2: x => { let v = x[10] >>> 0, c = 0; while (v) { c += v & 1; v >>>= 1; } return [c]; },
};

// string routines in the ROM (esp32p4.rom.newlib.ld), used by gb_script_init outside the timed loop: performed on the
// model's memory at an uncalibrated 3 cycles per byte examined
const cstr = (mem, a) => { let n = 0; while (mem.r8(a + n)) n++; return n; };
const STRS = {
    strlen: (mem, x) => { const n = cstr(mem, x[10]); return [n, n]; },
    strcspn: (mem, x) => {
        const rej = new Set(); for (let b = x[11], c; (c = mem.r8(b)); b++) rej.add(c);
        let n = 0; for (let c; (c = mem.r8(x[10] + n)) && !rej.has(c); n++);
        return [n, n];
    },
    strspn: (mem, x) => {
        const acc = new Set(); for (let b = x[11], c; (c = mem.r8(b)); b++) acc.add(c);
        let n = 0; for (let c; (c = mem.r8(x[10] + n)) && acc.has(c); n++);
        return [n, n];
    },
    strncmp: (mem, x) => {
        const lim = x[12] >>> 0;
        for (let i = 0; i < lim; i++) { const u = mem.r8(x[10] + i), v = mem.r8(x[11] + i); if (u !== v || !u) return [u - v, i]; }
        return [0, lim];
    },
    strcmp: (mem, x) => {
        for (let i = 0; ; i++) { const u = mem.r8(x[10] + i), v = mem.r8(x[11] + i); if (u !== v || !u) return [u - v, i]; }
    },
    strchr: (mem, x) => {
        const ch = x[11] & 255;
        for (let i = 0; ; i++) { const c = mem.r8(x[10] + i); if (c === ch) return [(x[10] + i) | 0, i]; if (!c) return [0, i]; }
    },
};

function install(m, params) {
    const st = params.stubs || {};
    const mk = (name, fn) => { fn.stubName = `${name}@rom`; return fn; };
    const mem = m.mem;
    m.addStub(0x4fc0026c, mk("memcpy", (m, x) => {
        const d = x[10], s = x[11], n = x[12] >>> 0;
        for (let i = 0; i < n; i++) mem.w8(d + i, mem.r8(s + i));

        // the ROM's memcpy copies words when destination and source are equally aligned (after a short head), byte by
        // byte otherwise: rev. 3 kernels, 127 bytes 0:1 665 cycles, 0:0 148, 3:3 151
        const mis = ((d ^ s) & 3) !== 0 && st.memcpyMis;
        return { ret: d, cycles: interp(mis ? st.memcpyMis : st.memcpy, n) + touch(m, s, n, false) + touch(m, d, n, true),
            ins: interp(mis ? st.memcpyMisIns : st.memcpyIns, n) };
    }));
    m.addStub(0x4fc00270, mk("memmove", (m, x) => {
        const d = x[10], s = x[11], n = x[12] >>> 0;
        const tmp = mem.readBytes(s, n);
        mem.writeBytes(d, tmp);
        return { ret: d, cycles: interp(st.memmove || st.memcpy, n) + touch(m, s, n, false) + touch(m, d, n, true), ins: interp(st.memcpyIns, n) };
    }));
    m.addStub(0x4fc00268, mk("memset", (m, x) => {
        const d = x[10], v = x[11] & 255, n = x[12] >>> 0;
        for (let i = 0; i < n; i++) mem.w8(d + i, v);
        return { ret: d, cycles: interp(st.memset, n) + touch(m, d, n, true), ins: interp(st.memsetIns, n) };
    }));
    for (const sym of m.elf ? m.elf.symbols : []) {
        const f = STRS[sym.name];
        if (!f || (sym.value >>> 0) < 0x4fc00000 || (sym.value >>> 0) >= 0x4fc20000) continue;
        m.addStub(sym.value, mk(sym.name, (m, x) => { const [r, n] = f(mem, x); return { ret: r, cycles: 10 + 3 * n }; }));
    }
    // libgcc in ROM: at every absolute ROM symbol of the ELF with one of these names
    const lc = (st.libgcc ?? 60);
    for (const sym of m.elf ? m.elf.symbols : []) {
        const f = LIBGCC[sym.name];
        if (!f || (sym.value >>> 0) < 0x4fc00000 || (sym.value >>> 0) >= 0x4fc20000) continue;
        // calibrated where a kernel exists (__ctzsi2 as "ctzsi2": parameter keys starting with _ are comments)
        const key = sym.name.replace(/^_+/, ""), c = st[key] ?? lc, ni = st[key + "Ins"] ?? 0;
        m.addStub(sym.value, mk(sym.name, (m, x) => {
            const r = f(x);
            if (r.length > 1) x[11] = r[1];
            return { ret: r[0], cycles: c, ins: ni };
        }));
    }
    m.addStub(0x4fc00274, mk("memcmp", (m, x) => {
        const a = x[10], b = x[11], n = x[12] >>> 0;
        let r = 0, i = 0;
        for (; i < n; i++) { const u = mem.r8(a + i), v = mem.r8(b + i); if (u !== v) { r = u - v; break; } }
        return { ret: r, cycles: interp(st.memcmp || st.memcpy, i) + touch(m, a, i, false) + touch(m, b, i, false) };
    }));
}

module.exports = { install, interp };
