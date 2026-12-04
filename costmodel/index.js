// index.js — the P4 cycle model's public API (GBRV-003).
//
//   const { loadParams, loadFirmware } = require("./costmodel");
//   const m = loadFirmware("build/fw/gbrv-p4.elf", loadParams("costmodel/params/p4.json"), { stack: 0x4ff31120 });
//   const a = m.counters(); m.call("gb_run_frame", [m.sym("G")]); const d = Machine.diff(m.counters(), a);
//   d.cycles, d.instret, d.ev (events per class), d.cyc (cycles per class); m.profile() per function.
"use strict";
const fs = require("fs");
const { Machine, EV, EVI } = require("./rv32p4");
const { readElf } = require("./elf");
const stubs = require("./stubs");

// a parameter file: every entry may be a number or {value, unit, source}; only the values are kept
function loadParams(path) {
    const raw = JSON.parse(fs.readFileSync(path, "utf8"));
    const strip = v => (v && typeof v === "object" && !Array.isArray(v) && "value" in v) ? v.value
        : (v && typeof v === "object" && !Array.isArray(v)) ? Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith("_")).map(([k, w]) => [k, strip(w)])) : v;
    return strip(raw);
}

// the end of the image in PSRAM (text, rodata and their companions), for XIP-from-PSRAM builds
function xipEnd(elf) {
    let end = 0x48000000;
    for (const s of elf.sections)
        if ((s.flags & 2) && s.addr >= 0x48000000 && s.addr < 0x4c000000 && /^\.(flash|eh_frame)/.test(s.name))
            end = Math.max(end, s.addr + s.size);
    return end >>> 0;
}

function loadFirmware(elfPath, params, config = {}) {
    const elf = readElf(elfPath);
    const m = new Machine(params, { xipEnd: xipEnd(elf), ...config });
    m.loadElf(elf);
    m.elf = elf;
    // gp as the startup code sets it (gcc relaxes accesses to small data into gp-relative ones)
    const gp = elf.symbols.find(s => s.name === "__global_pointer$");
    if (gp) m.x[3] = gp.value | 0;
    stubs.install(m, params);
    return m;
}

module.exports = { Machine, EV, EVI, readElf, loadParams, loadFirmware, xipEnd };
