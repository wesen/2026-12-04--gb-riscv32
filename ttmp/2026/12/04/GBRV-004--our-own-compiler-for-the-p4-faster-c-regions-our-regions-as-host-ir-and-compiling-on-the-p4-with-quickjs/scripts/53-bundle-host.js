// 53-bundle-host.js — GBRV-004 Stage 3: run the P4 bundle (build/p4/p4c.js, hir/p4/bundle.js) on the host QuickJS
// with a stand-in for the firmware's P4 object, as the chip would run it. No Node shim: the bundle must be
// self-contained. Prints the same "#P4 {...}" lines as the board; scripts/54 checks them.
//
//   build/qjs/qjs-run 53-bundle-host.js -- BUNDLE ROM RECORDS LAYOUT.json JOB...
//     e.g.  ... -- build/p4/p4c.js "roms/Super Mario Land (World) (Rev 1).gb" build/games/sml/p4/regions.json \
//                  build/games/sml/p4/layout.json "p4 compile 0-5"
// The stand-in: the ROM and records from files; the layout from LAYOUT.json (hir/ours/gbt.js for the firmware's
// definitions); gb_read_slow/gb_write_slow at fixed addresses; a code cache from 0x4a000000 handing out 64-byte
// aligned blocks as p4jit.c does; place/install only count. Heap numbers are the runner's tracking allocator's.
const [bundlePath, romPath, recPath, layPath, ...jobs] = scriptArgs;
const t0 = now();
let next = 0x4a000000;
const placed = [];
globalThis.P4 = {
  print: (s) => print(s),
  now: () => now(),
  rom: () => readBinary(romPath),
  records: () => readFile(recPath),
  layout: () => JSON.parse(readFile(layPath)),
  syms: () => ({ gb_read_slow: 0x480946fa, gb_write_slow: 0x48094a00 }),
  program: (nbanks, crc, caps) => print(`# program nbanks=${nbanks} crc=${(crc >>> 0).toString(16)} caps=${caps.join(',')}`),
  alloc: (n) => {
    const a = next;
    next = (next + n + 63) & ~63;
    return a;
  },
  place: (addr, bytes) => placed.push([addr, bytes.length]),
  install: () => true,
  wanted: () => -1,
  stopped: () => false,
  heap: () => {
    const h = heapStats();
    return { live: h.live, peak: h.peak, limit: 0 };
  },
  heapReset: () => heapReset(),
};
evalScript(readFile(bundlePath), bundlePath);
print(`# bundle evaluated in ${(now() - t0).toFixed(1)} ms, heap live ${Math.round(heapStats().live / 1024)} KB`);
for (const j of jobs) P4C.job(j);
print(`# ${placed.length} regions placed, ${next - 0x4a000000} bytes of code cache`);
