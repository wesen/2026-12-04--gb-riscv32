// elf.js — a minimal ELF32 (little-endian) reader for the P4 cycle model: loadable segments and the symbol table.
"use strict";
const fs = require("fs");

function readElf(path) {
    const buf = fs.readFileSync(path);
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (buf.readUInt32BE(0) !== 0x7f454c46 || buf[4] !== 1 || buf[5] !== 1) throw new Error(`${path}: not an ELF32 LE file`);
    const u16 = o => dv.getUint16(o, true), u32 = o => dv.getUint32(o, true);
    const phoff = u32(28), shoff = u32(32), phentsize = u16(42), phnum = u16(44), shentsize = u16(46),
        shnum = u16(48), shstrndx = u16(50);
    const segments = [];
    for (let i = 0; i < phnum; i++) {
        const o = phoff + i * phentsize;
        if (u32(o) !== 1) continue; // PT_LOAD
        const off = u32(o + 4), vaddr = u32(o + 8), filesz = u32(o + 16), memsz = u32(o + 20), flags = u32(o + 24);
        segments.push({ vaddr, filesz, memsz, flags, data: buf.subarray(off, off + filesz) });
    }
    const sections = [];
    for (let i = 0; i < shnum; i++) {
        const o = shoff + i * shentsize;
        sections.push({ name: u32(o), type: u32(o + 4), flags: u32(o + 8), addr: u32(o + 12), offset: u32(o + 16),
            size: u32(o + 20), link: u32(o + 24), entsize: u32(o + 36) });
    }
    const shstr = sections[shstrndx];
    const cstr = (off) => { let e = off; while (buf[e]) e++; return buf.toString("latin1", off, e); };
    for (const s of sections) s.name = cstr(shstr.offset + s.name);
    const symbols = [];
    const symtab = sections.find(s => s.type === 2);
    if (symtab) {
        const strtab = sections[symtab.link];
        for (let o = symtab.offset; o < symtab.offset + symtab.size; o += 16) {
            const name = cstr(strtab.offset + u32(o)), value = u32(o + 4), size = u32(o + 8), info = buf[o + 12];
            const shndx = u16(o + 14);
            if (!name) continue;
            symbols.push({ name, value, size, type: info & 15, bind: info >> 4, shndx });
        }
    }
    return { path, entry: u32(24), segments, sections, symbols };
}

module.exports = { readElf };
