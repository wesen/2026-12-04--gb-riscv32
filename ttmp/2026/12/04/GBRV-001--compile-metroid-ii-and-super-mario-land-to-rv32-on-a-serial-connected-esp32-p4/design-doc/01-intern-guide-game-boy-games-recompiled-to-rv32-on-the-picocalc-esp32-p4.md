---
Title: 'Intern guide: Game Boy games recompiled to RV32 on the PicoCalc ESP32-P4'
Ticket: GBRV-001
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
    - serial
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: recomp/sm83.js
      Note: The instruction table both engines are generated from
    - Path: runtime/gb_run.c
      Note: The dispatcher and its event horizon
    - Path: runtime/gb_core.c
      Note: Memory map, MBC1, timer, interrupts, the scheduler
    - Path: recomp/discover.js
      Note: Hybrid code discovery and block cutting
    - Path: recomp/emit.js
      Note: C emission for blocks
    - Path: firmware/main/app_main.c
      Note: The ESP32-P4 firmware's tasks and console
    - Path: tools/gbrv.py
      Note: Host tool for the board (flash, shot, compare, bench)
ExternalSources: []
Summary: "How Metroid II, Super Mario Land and Super Mario Land 2 are compiled from their ROMs to RV32 machine code and run on the PicoCalc's ESP32-P4: the machine, the runtime, the recompiler, verification, the firmware and the tools, for a new intern."
LastUpdated: 2026-12-04T09:00:00-05:00
WhatFor: "Learning the whole GB -> RV32 -> ESP32-P4 system well enough to change any part of it."
WhenToUse: "Read first when joining GBRV work; keep open as the API and file reference."
---

# Intern guide: Game Boy games recompiled to RV32 on the PicoCalc ESP32-P4

## 1. What this system does

This repository takes a Game Boy cartridge ROM, such as *Metroid II: Return of Samus*, *Super Mario Land* or
*Super Mario Land 2*, and produces RISC-V (RV32) machine code that plays the game on a PicoCalc handheld built
around an Espressif ESP32-P4. The PicoCalc sits on the desk connected to the development machine by a USB serial
cable. The cable carries everything: the firmware is flashed over it, frames are captured over it, test runs are
started over it, and their results come back over it. On the device itself the game is drawn on the PicoCalc's
320x320 LCD and played with its keyboard.

The Game Boy's CPU (the SM83, an 8-bit relative of the Z80) is not the P4's CPU, so something has to bridge the two
instruction sets. There are two classic ways to do that. An **interpreter** reads one guest instruction at a time and
performs it. A **translator** (a recompiler) turns guest instructions into host instructions ahead of time and runs
those. This project does mostly the second: it statically recompiles each game into C functions, one per basic block of
SM83 code, and the ESP-IDF toolchain's `riscv32-esp-elf-gcc` turns those into RV32 machine code inside the firmware.
An interpreter generated from the same description of the instruction set catches everything the recompiler could not
find ahead of time.

The result today, measured on the board:

| Game | ROM | Recompiled RV32 code | Board time per Game Boy frame (CPU + drawing) | Share of executed cycles in compiled code |
|---|---|---|---|---|
| Super Mario Land | 64 KB, MBC1 | 392 KB | 1.41 ms of 16.74 ms (8%) | ~94% |
| Metroid II | 256 KB, MBC1 + 8 KB RAM | 580 KB | 1.80 ms (11%) | ~95% |
| Super Mario Land 2 | 512 KB, MBC1 + 8 KB RAM | 931 KB | 2.30 ms (14%) | ~94% |

All three run at the Game Boy's own speed: measured against the development machine's clock, the board executes
4.1935 million Game Boy cycles per second (the hardware's rate is 4,194,304).

Every frame the board produced in a 6,000-frame scripted run has the same hash as the frame the x86 development
machine produced from the same ROM and the same input, in both compiled and interpreted mode (§9.4). That equality is
the project's main correctness argument, and most of this guide explains what makes it possible.

> **Try it.** With the board connected and the firmware flashed (§11):
>
> ```sh
> python3 -I tools/gbrv.py cmd stats          # what the board is doing right now
> python3 -I tools/gbrv.py shot /tmp/now.png   # the current frame, read over serial
> python3 -I tools/gbrv.py compare metroid2 3000   # board versus host, frame hash by frame hash
> ```

### 1.1 How to read this guide

Sections 2 and 3 give the background: the Game Boy as a machine, and the ESP32-P4 as a host. Section 4 is the
architecture in one picture. Sections 5 to 8 follow the code from the instruction table through the runtime and the
recompiler to the dispatcher that joins them. Section 9 is about verification, section 10 about the firmware, section
11 about the tools and daily workflows, section 12 about measurements, section 13 relates the code to the book it grew
out of, and section 14 lists open work. Section 15 is the API and file reference, section 16 a glossary.

The project is ticket `GBRV-001`. Its diaries (`log/`) record how each part was built and what went wrong; the two
reference documents in `reference/` hold the evidence about the book's code and the PicoCalc hardware.

## 2. Background: the Game Boy as a machine

You need only a small part of the Game Boy to understand this project, but you need that part precisely, because the
whole design is about doing exactly what the hardware would do, at the times it would do it.

### 2.1 The CPU

The SM83 has eight 8-bit registers, `A F B C D E H L`, used in pairs as 16-bit registers `AF BC DE HL`, plus a 16-bit
stack pointer `SP` and program counter `PC`. `F` holds four flags: zero (Z), subtract (N), half-carry (H) and carry
(C). Instructions are one to three bytes long; the byte `0xCB` prefixes a second page of 256 bit and rotate
instructions. Time is counted in **T-cycles** (4,194,304 per second) or **M-cycles** (four T-cycles, the slot in which
the CPU can make at most one memory access). `LDH A, [n8]`, for example, takes three M-cycles: fetch the opcode, fetch
`n8`, read address `0xFF00 + n8`.

Interrupts are controlled by `IME` (a master enable the program sets with `EI` and clears with `DI`), `IE` (which
sources are enabled, at `0xFFFF`) and `IF` (which sources are requesting, at `0xFF0F`). When `IME` is set and
`IE & IF` is nonzero, the CPU pushes `PC` and jumps to a vector (`0x40` VBlank, `0x48` LCD STAT, `0x50` timer, `0x58`
serial, `0x60` joypad), which takes 20 T-cycles. `EI` takes effect one instruction late. `HALT` stops the CPU until
`IE & IF` becomes nonzero, which is how every one of these games waits for the next frame.

### 2.2 The address space and the cartridge

```
0x0000-0x3FFF  ROM bank 0 (fixed)
0x4000-0x7FFF  ROM bank N (switchable: the MBC chooses N)
0x8000-0x9FFF  video RAM (tiles and tile maps)
0xA000-0xBFFF  cartridge RAM (if the cartridge has it, and only after the program enables it)
0xC000-0xDFFF  work RAM          (0xE000-0xFDFF mirrors it)
0xFE00-0xFE9F  OAM: 40 sprites of 4 bytes
0xFF00-0xFF7F  IO registers (joypad, serial, timer, IF, sound, LCD)
0xFF80-0xFFFE  high RAM (HRAM)
0xFFFF         IE
```

All three games use the **MBC1** memory bank controller. Writing to ROM addresses does not change ROM; it talks to the
MBC. A write to `0x2000-0x3FFF` selects which 16 KB bank appears at `0x4000-0x7FFF`; a write of `0x0A` to
`0x0000-0x1FFF` enables cartridge RAM. This matters to a recompiler because the same address, say `0x4A3C`, holds
different code in different banks. Every piece of code in `0x4000-0x7FFF` is therefore identified by the pair
`(bank, pc)`, and code in `0x0000-0x3FFF` by `(0, pc)`.

| Game | Cartridge type (0x147) | ROM | Banks | Cartridge RAM |
|---|---|---|---|---|
| Super Mario Land (World) (Rev 1) | 0x01 MBC1 | 64 KB | 4 | none |
| Metroid II (World) | 0x03 MBC1+RAM+BATTERY | 256 KB | 16 | 8 KB |
| Super Mario Land 2 (USA, Europe) (Rev 2) | 0x03 MBC1+RAM+BATTERY | 512 KB | 32 | 8 KB |

Super Mario Land 2 keeps its *stack* in cartridge RAM (SP around `0xA8FD`; found by the book survey,
`reference/02`), so cartridge RAM is not a corner case for it.

### 2.3 The picture processing unit (PPU)

The screen is 160x144 pixels in four shades. The PPU draws it line by line: each of the 154 lines takes 456 dots (one
dot is one T-cycle), and a frame is 154 x 456 = 70,224 T-cycles, 59.73 frames per second. A visible line (0-143) spends
dots 0-79 in mode 2 (choosing sprites), dots 80-251 in mode 3 (drawing; this model fixes it at 172 dots), and the rest
in mode 0 (HBlank). Lines 144-153 are mode 1, VBlank, and line 144's start raises the VBlank interrupt. The register
`LY` says which line is being drawn; `STAT` can raise an interrupt when `LY` equals `LYC` or when a mode begins.

The picture depends on *when* the program writes the scroll and palette registers, not only on what it writes. Super
Mario Land's status bar, for example, stays still while the level scrolls because the game changes the scroll register
when the PPU reaches a particular line. An engine that runs the CPU and then draws a whole frame at the end gets that
wrong. This is why the runtime keeps exact time (§6).

### 2.4 The other devices

- **Timer**: `DIV` counts up at 16,384 Hz; `TIMA` counts at a rate chosen by `TAC` and raises an interrupt when it
  overflows, reloading from `TMA`.
- **Joypad**: register `P1` (`0xFF00`); the program selects the direction or the button group and reads four active-low
  bits.
- **OAM DMA**: writing `n` to `0xFF46` copies 160 bytes from `n * 0x100` into OAM. Games copy a tiny routine into HRAM
  and run it from there while the DMA happens, so **every one of these games executes code from RAM** each frame.
- **Serial**: link-cable transfers. Nothing is connected; a transfer completes with `0xFF` received.
- **Sound**: the registers exist and are read back with the right masks; no sound is produced yet (§14).

## 3. Background: the host

### 3.1 The PicoCalc with an ESP32-P4

The board (details and evidence in `reference/01-picocalc-esp32-p4-platform-reference.md`):

| Item | Value |
|---|---|
| SoC | ESP32-P4, revision v1.3, two RV32IMAFC cores at 360 MHz (the only normal clock for this revision in ESP-IDF 5.4.2) |
| Memory | 768 KB internal SRAM (about 390 KB free for the application), 32 MB PSRAM at 200 MHz, 32 MB flash |
| LCD | ST7365P, 320x320, RGB565 big-endian, on SPI2 (SCK 3, MOSI 2, CS 7, D/C 24, RST 25), no tearing signal |
| Keyboard | an STM32 at I2C address 0x1F on SDA 50 / SCL 49, 10 kHz, polled every 20 ms |
| Console | UART0 (GPIO 37/38) through a CH343 USB bridge, 115200 baud: `/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00` |
| SIMD | PIE, Espressif's 128-bit extension (`esp.vld.128.ip`, `esp.andq`, ...), assembled with `-march=..._xesppie` |

Code in the firmware image runs from flash through a cache (execute in place). Internal SRAM is fast for data; PSRAM
is large and reached through the same cache. This distinction shows up in the measurements (§12).

The CH343's DTR and RTS lines are wired to the P4's boot strap and reset pins, the usual Espressif auto-reset
circuit. Opening the serial port carelessly resets the board (§11.3).

### 3.2 What the board ran before

The board shipped running `picocalc-os-p4`, a JavaScript operating system from the `ds-js-os` project. This project
replaces only its application partition, keeping the partition table byte for byte (§10.6), so the user's files survive
and picocalc-os can be restored. A copy of its application image is in `backups/` (ignored by git).

## 4. Architecture in one picture

```
                 development machine (x86 Linux)                               PicoCalc (ESP32-P4)
 ┌─────────────────────────────────────────────────────────────┐     ┌───────────────────────────────────┐
 │ roms/GAME.gb (never committed)                              │     │ factory app partition (0x10000)   │
 │    │                                                        │     │  ┌─────────────────────────────┐  │
 │    ├─► gbrv-host-profile --monkey   (C runtime, interpreter)│     │  │ ROM (copied to PSRAM)       │  │
 │    │       │ profile: what ran, where control arrived       │     │  │ recompiled blocks (flash)   │  │
 │    │       ▼                                                │     │  │ runtime: devices, dispatcher│  │
 │    ├─► recomp/gbrv-recomp.js  discover → blocks → emit C    │     │  │ interpreter (generated)     │  │
 │    │       │ build/games/GAME/gen/bankNN.c, program.c       │     │  │ LCD / keyboard / console    │  │
 │    │       ▼                                                │     │  └─────────────────────────────┘  │
 │    ├─► gbrv-host-GAME  --lockstep, equivalence (x86 gcc)    │     │      core 1: emulation, 59.73 Hz  │
 │    │                                                        │     │      core 0: LCD, keyboard, UART  │
 │    └─► firmware (ESP-IDF, riscv32-esp-elf-gcc) ── esptool ──┼─USB─►                                   │
 │                                                             │serial                                   │
 │ tools/gbrv.py  cmd / shot / compare / bench ◄───────────────┼──────► console: commands, #HASH, #SHOT   │
 └─────────────────────────────────────────────────────────────┘     └───────────────────────────────────┘

 recomp/sm83.js ──gen-interp.js──► runtime/gen/interp_ops.inc   (the interpreter's cases)
        └────────────emit.js─────► per-block C                  (the same snippets, operands as constants)
```

The pieces, and the one-sentence job of each:

- **`recomp/sm83.js`, the instruction table.** Each of the 512 SM83 opcodes is described once, as a C snippet.
- **`runtime/`, the machine.** Portable C, compiled for x86 and for the P4. It holds the CPU state, the memory map,
  the devices, the interpreter, and the dispatcher that chooses between compiled blocks and the interpreter.
- **`recomp/discover.js`, `emit.js`, `gbrv-recomp.js`, the recompiler.** Node.js; it reads a ROM plus profiles and
  writes C for every block it finds.
- **`host/main.c`, the host harness (`gbrv-host`).** It runs a ROM headless on x86 and is the test bed: profiles,
  frame hashes, PNGs, lockstep checking.
- **`firmware/`, the ESP-IDF application.** The runtime, the drivers, the ROMs and the recompiled code, in one image.
- **`tools/`, the scripts that drive everything.** `recompile-game.sh`, `fw-build.sh`, `gbrv.py`, `shots.sh`.

## 5. One description of the instruction set

### 5.1 The idea

An interpreter and a recompiler both need to know what every instruction does. If each kept its own description,
the two would eventually disagree, and the bug would show up as a game that works interpreted and fails compiled. So
this project writes each instruction **once**, as a C snippet over a small set of macros, and generates both engines
from it. The imported book (§13) calls this binding time: the interpreter binds an instruction's operands when it runs,
a block binds them when it is compiled. Both use the same description of what the instruction does.

### 5.2 An entry of the table

`recomp/sm83.js` builds two arrays, `BASE[256]` and `CB[256]`. An entry looks like this (simplified):

```js
// LD A, [HL+]   (opcode 0x2A)
{ op: 0x2a, cb: false, len: 1, mn: 'LD A, [HL+]', kind: 'seq', maxcyc: 8,
  defs: ['A', 'H', 'L'], writes: 'none',
  code: () => 'TICK(4); A = RD(HL); SET_HL(HL + 1); TICK(4);' }

// JR NZ, e8   (opcode 0x20)
{ op: 0x20, len: 2, mn: 'JR NZ, e8', kind: 'jrcc', cond: '!FZ', maxcyc: 12,
  code: (o) => `TICK(8); if (!FZ) { TICK(4); npc = ${o.rel}; }` }
```

The fields:

| Field | Meaning | Who uses it |
|---|---|---|
| `len` | bytes, including a `0xCB` prefix | decoder, both engines |
| `kind` | control-flow class: `seq`, `jp`, `jr`, `jpcc`, `jrcc`, `call`, `callcc`, `rst`, `ret`, `retcc`, `reti`, `jphl`, `halt`, `stop`, `ei`, `illegal` | discovery, block cutting |
| `code(o)` | the C snippet; `o.n8`, `o.n16`, `o.next`, `o.rel` are the operand expressions | both engines |
| `maxcyc` | T-cycles on the longest path | the dispatcher's horizon check |
| `defs` | registers the snippet may write | a block stores back only these |
| `writes` | where it may write memory (`hl`, `n8`, `stack`, ...) | the emitter decides where a block must check `resync` |

The snippet language is plain C over these locals: `A B C D E H L` (8-bit registers), `SP`, the flags `FZ FN FH FC`
(each 0 or 1), `cyc` (the current time in T-cycles), `npc` (the next PC), and `g` (the machine). The macros live in
`runtime/gb_cpu.h`:

| Macro | Meaning |
|---|---|
| `TICK(n)` | advance `cyc` by n T-cycles |
| `RD(a)`, `WR(a, v)` | bus read and write at the current `cyc` (`gb_read8`/`gb_write8`) |
| `HL`, `SET_HL(v)` (and `BC`, `DE`) | register pairs |
| `ADD8 ADC8 SUB8 SBC8 AND8 XOR8 OR8 CP8` | ALU on A, setting the flags |
| `INC8 DEC8 ADDHL SPE DAA CPL SCF CCF RLCA ...` | the rest of the arithmetic |
| `RLC RRC RL RR SLA SRA SWAP SRL BIT` | the CB page |
| `PUSH16 POP16` | stack accesses, one M-cycle each |

Timing is part of the snippet. `TICK` calls are placed so that every memory access happens at the T-cycle the real
CPU would make it, because a read of `LY` at the wrong cycle returns the wrong line. That is why `LDH A, [n8]` is
`TICK(8); A = RD(0xff00 | n8); TICK(4);`: the read is in the third M-cycle.

### 5.3 From the table to the interpreter

`node recomp/gen-interp.js` writes `runtime/gen/interp_ops.inc`, one `case` per opcode:

```c
case 0x20: { /* JR NZ, e8 */ npc = (uint16_t)(pc + 2); uint8_t n8 = gb_peek(g, (uint16_t)(pc + 1));
  TICK(8); if (!FZ) { TICK(4); npc = (uint16_t)((uint16_t)(pc + 2) + (int8_t)n8); } ends = 1; } break;
```

`runtime/gb_interp.c` includes it inside a loop that keeps the registers in locals:

```c
static inline void interp(gb_t *g, uint32_t horizon, uint32_t max) {
  load registers from g into locals; cyc = g->cyc; pc = g->pc;
  for (;;) {
    op = gb_peek(g, pc); ends = 0;
    switch (op) { #include "gen/interp_ops.inc" }
    pc = npc;
    if (ends || g->resync || cyc >= horizon || ++n >= max) break;   // see §6 and §8
  }
  store locals back into g;
}
```

### 5.4 From the table to compiled code

The recompiler decodes the ROM with the same table (`decode(read, pc)` returns the entry, its bytes, operands and
static target) and asks for the snippet with constant operands (`constSnippet(d)`). §7.4 shows a whole generated block.

### 5.5 How we know the table is right

The book (§13) contains an executable SM83 specification that was itself checked against hardware test data. A
subagent built `make cpu-test` (`tests/cpu/`): it generates random machine states, runs one instruction with the book's
specification, and replays the same instruction through our interpreter, comparing registers, flags, the T-cycle count
and every memory access with its timing. Result: 500 opcodes (all 245 legal base opcodes and all 256 CB ones),
1,462,272 vectors, 0 mismatches. To show the test can fail, 19 deliberate bugs were injected one at a time into a copy;
each was caught at the right opcode (`log/04-diary-cpu-oracle-test.md`).

## 6. The runtime: a machine that keeps exact time

### 6.1 The state

Everything about the machine is in one struct, `gb_t` (`runtime/gb.h`), 107,776 bytes on the P4 and kept in internal
SRAM because it is touched constantly:

```c
struct gb {
  uint8_t a, b, c, d, e, h, l, fz, fn, fh, fc;  uint16_t sp, pc;   // CPU registers between blocks
  uint8_t ime, ei_pending, halted, stopped;
  uint32_t cyc;          // now, in T-cycles (wraps; compare with BEFORE(a, b))
  uint32_t next_event;   // earliest time a device may raise an enabled interrupt, or VBlank
  uint32_t horizon;      // min(next_event, end of this frame's time budget)
  volatile uint8_t resync; // a slow-path write changed the events or the ROM bank
  const uint8_t *rmap[256]; uint8_t *wmap[256];   // 256-byte pages; NULL = slow path
  ... MBC1 state, eram[32 KB], wram[8 KB], hram[128], timer, joypad, serial,
  struct ppu ppu;        // VRAM, OAM, LCD registers, the 160x144 frame of shades (from the book's span.c)
  ... PPU timing, the span renderer, the compiled program, a 4096-entry lookup cache, statistics, test hooks
};
```

### 6.2 The memory map: a fast path and a slow path

Every memory access goes through `gb_read8` / `gb_write8`:

```c
static inline uint8_t gb_read8(gb_t *g, uint16_t a, uint32_t cyc) {
  const uint8_t *p = g->rmap[a >> 8];                // one of 256 pages
  if (p) return p[a & 0xff];                         // ROM, VRAM, WRAM, enabled cartridge RAM
  return gb_read_slow(g, a, cyc);                    // IO registers, HRAM, OAM, disabled RAM
}
```

A page pointer is non-NULL when an access there has no side effect: ROM pages point into the current bank, WRAM pages
into `wram`. Writes to ROM pages are NULL in `wmap` because they talk to the MBC (`mbc_write` remaps pages 0x40-0x7F
and sets `resync`). Writes to VRAM and OAM take the slow path too, because the PPU must be caught up before the picture
data changes (§6.4). Cartridge-RAM writes take the slow path so the save RAM can be marked dirty.

The slow path, `gb_read_slow` / `gb_write_slow` in `runtime/gb_core.c`, dispatches on the address. IO registers go to
the devices, **with the time of the access**, so a device can bring itself up to that moment first.

### 6.3 Lazy devices

No device runs on its own. Each keeps the time it is caught up to and moves forward only when asked:

- `gb_ppu_catch_up(g, t)` processes every dot before `t` (`runtime/gb_ppu.c`);
- the timer computes how many `TIMA` ticks happened since it was last brought up to date (`timer_catch_up`);
- the serial port checks whether its transfer has finished (`serial_catch_up`).

They are asked when the CPU touches them (a read of `LY` catches the PPU up to the cycle of that read) and when the
dispatcher reaches `next_event`. This is the book's Chapter 2 design. It makes the common case cheap: most instructions
touch no device, and the devices do their work in bursts.

### 6.4 The PPU and the span renderers

`gb_ppu.c` implements the timing model of §2.3. Drawing is delegated to a **span renderer**: a function
`span(struct ppu *p, int y, int p0, int p1)` that draws pixels `p0..p1-1` of line `y` with the registers as they are now.
Pixel `x` of a visible line belongs to dot `80 + x`. When the PPU is caught up to time `t` during mode 3, it draws the
pixels whose dots have passed. A register write in the middle of a line catches the PPU up first, then changes the
register, so the line is drawn in two spans with different registers, exactly like the hardware.

Example, with times in dots from the start of line 40:

```
dot   0 ...  79 | 80 ............................ 239 | 240 ... 455
      mode 2     | mode 3: pixels 0 .. 159                | mode 0
game writes SCX at dot 150  ->  catch up to 150: span(40, 0, 70) with the old SCX
                                then SCX changes
end of mode 3 at dot 252   ->  span(40, 70, 160) with the new SCX
```

The renderers are the book's Chapter 12 code, vendored as `runtime/ppu_span.c`: `ppu_span_ref` (a pixel at a time),
`ppu_span` (a tile row at a time), `ppu_span_packed` and `ppu_span_words` (four pixels per 32-bit word, the default).
The book's fifth renderer, `ppu_span_vec`, is a *model* of PIE written in custom instruction encodings that only the
book's interpreter executes; it is compiled out here (`GBRV_BOOK_VECTOR_MODEL`) and a real-PIE port is open work (§14).

### 6.5 Interrupts, HALT and EI

`gb_service_interrupt` (`gb_core.c`) does the 20-cycle dispatch when `IME && (IE & IF)`. `HALT` just sets `halted`; the
dispatcher then skips time to the next event, so a halted Game Boy costs almost nothing (the games halt for 60-80% of
every frame). `EI` ends a block; the dispatcher then runs exactly one more instruction and sets `IME`.

Known gap: the DMG's "HALT bug" (HALT with `IME = 0` and an interrupt already pending re-reads the next byte) is not
modelled. None of the three games has been seen to need it.

### 6.6 The event horizon

This is the central idea that lets compiled code and the interpreter agree to the instruction.

`gb_reschedule` computes `next_event`: the earliest time at which any device could set an `IF` bit **whose `IE` bit is
set**, or begin VBlank (which ends a frame). For the PPU that is the start of line 144, the start of line `LYC` if the
LYC interrupt is enabled, or the next mode boundary if a mode interrupt is enabled. For the timer it is the next
`TIMA` overflow if the timer interrupt is enabled. A write that can change these (`IE`, `IF`, `STAT`, `LYC`, `LCDC`,
the timer registers, the serial control) recomputes `next_event` and sets `resync`.

The dispatcher runs a compiled block only if the block's longest path ends by the horizon:

```
horizon = min(next_event, end of this frame's time budget)
if block exists at (bank, PC) and cyc + block.maxcyc <= horizon:  run the block
else:                                                               interpret until a control transfer,
                                                                    the horizon, or a resync
```

So no interrupt can become pending in the middle of a block. Interrupts are taken at the first instruction boundary
at or after the event, and both engines find the same boundary. On the host, compiled code covered 93-95% of the
executed cycles even with this rule.

The "frame budget" part of the horizon came from a bug, recorded in diary Step 4. With the LCD off there is no event at
all, and a block that loops inside itself ran thousands of cycles past the end of the frame while the interpreter
returned to the dispatcher after every iteration. The frame boundary moved, so the next frame's key presses arrived at
a different time and the two runs diverged from frame 2. Both engines must agree not only on what instructions do but
also on where they stop.

## 7. The recompiler

### 7.1 Why discovery needs help

To compile a ROM ahead of time you must know which bytes are code. Walking from the entry point (`0x0100`) and the
interrupt vectors along every jump and call (recursive descent) finds very little in these games. The book survey
measured that the book's own discovery finds 8-42% of the code the games execute (`reference/02`). Two things hide the
rest:
- **Jump tables.** Code reaches its target through `JP HL` with `HL` read from a table, often placed right after an
  `RST` instruction that does the indexing.
- **Calls from bank 0 into `0x4000-0x7FFF`.** Which bank is mapped there depends on a run-time value.

So discovery here is **hybrid** (the book's §7.6): run the game first, record what executes, and walk statically from
there.

### 7.2 Profiling

`build/host/gbrv-host-profile` is the host harness compiled with `GB_PROFILE`: the interpreter calls a hook before
every instruction. `--profile FILE` writes two kinds of lines:

```
I 3 4a3c     instruction executed at bank 3, 0x4A3C
L 3 4a3c     control arrived here by a transfer (a jump, call, return or interrupt): a block must start here
```

Input comes from `--keys` (a script, `"300:start:5,400:start:5"`) and `--monkey SEED:START` (seeded random key segments,
`runtime/gb_script.c`). `tools/recompile-game.sh` runs six seeds of 20,000 frames each.

One kind of transfer is deliberately *not* recorded as a leader: the return from an interrupt handler. An interrupt
can arrive before any instruction, so its `RETI` can land anywhere. The first profiler recorded those landing points,
and in Super Mario Land's wait loops every single instruction became a block start: three one-instruction blocks were
called about 443,000 times each per 20,000 frames, and compiled SML ran slower than the interpreter. Now the runtime
reports each interrupt dispatch through the hook `on_irq(g, ret_pc)`, and the profiler skips the leader when a
`RET`/`RETI` lands on a recorded `ret_pc`. When such a return lands in the middle of a block, the dispatcher finds no
block there and interprets the few instructions up to the next transfer (diary Step 9).

### 7.3 Discovery and blocks (`recomp/discover.js`)

```
seeds = vectors (0x00-0x38 RST, 0x40-0x60 interrupts, 0x100)
      + every "I" line (instructions that ran) + every "L" line (leaders)
walk(bank, pc):
  decode the instruction with the table; stop at illegal opcodes and at instructions crossing 0x4000/0x8000
  follow the fall-through, unless the kind ends unconditionally (jp, jr, ret, reti, jp hl)
     after RST: only if the profile executed the next instruction (a jump table may follow)
  follow a constant target: in 0x0000-0x3FFF always; in 0x4000-0x7FFF only from code in that same bank
     (from bank 0 the bank is a run-time value; only the profile knows it)
leaders = targets of transfers, fall-throughs after block-ending instructions, profile leaders
blocks  = from each leader, through consecutive instructions, to the first that ends a block, the next leader,
          a gap, or 48 instructions (a cut block leaves its continuation as another block start)
```

The numbers for the three games (one profile set of 6 x 20,000 frames):

| | SML | Metroid II | SML2 |
|---|---|---|---|
| instructions the profile executed | 5,223 | 8,947 | 9,159 |
| instructions discovery found | 6,833 | 12,437 | 16,636 |
| blocks | 1,599 | 2,896 | 3,878 |
| mean block length (instructions) | 4.27 | 4.29 | 4.29 |
| generated C | 35k lines | 63k lines | 85k lines |
| RV32 code on the P4 | 392 KB | 580 KB | 931 KB |

### 7.4 Emission (`recomp/emit.js`)

A block becomes one C function. Here is a real one from Super Mario Land, a memory-copy loop at `0x05DE` in bank 0:

```c
static uint16_t b00_05de(gb_t *g) {
  uint32_t cyc = g->cyc;
  uint16_t npc;
  uint8_t A = g->a, B = g->b, C = g->c, D = g->d, E = g->e, H = g->h, L = g->l;
  uint8_t FZ = g->fz, FN = g->fn, FH = g->fh, FC = g->fc;
  uint16_t SP = g->sp;
top:
  /* 05de  LD A, [HL+] */
  TICK(4); A = RD(HL); SET_HL(HL + 1); TICK(4);
  /* 05df  LD [DE], A */
  TICK(4); WR(DE, A); TICK(4);
  if (g->resync) { npc = 0x05e0; goto out; }
  /* 05e0  INC DE */
  TICK(8); SET_DE(DE + 1);
  /* 05e1  DEC BC */
  TICK(8); SET_BC(BC - 1);
  /* 05e2  LD A, B */
  TICK(4); A = B;
  /* 05e3  OR A, C */
  TICK(4); OR8(C);
  /* 05e4  JR NZ, $05de */
  npc = 0x05e6;
  TICK(8); if (!FZ) { TICK(4); npc = 0x05de; }
  if (npc == 0x05de && !g->resync && !BEFORE(g->horizon, cyc + 52)) goto top;
  goto out;
out:
  g->cyc = cyc; g->a = A; g->b = B; ... g->fc = FC;     // only the registers the block can write
  return npc;
}
```

What to notice:
- **Locals.** Registers are loaded into locals, so gcc can keep them in RV32 registers and delete flag computations
  nothing reads. Loads of unused registers are dead and disappear.
- **Resync exits.** After `WR(DE, A)` the block checks `resync`, because `DE` could point at an IO register or at the
  MBC. A write whose constant address is ordinary RAM gets no check, and a constant WRAM or HRAM access becomes a direct
  array access (`g->wram[0x0123]`).
- **Self-loops.** A block whose last instruction jumps to its own start loops inside the function while the next
  iteration still fits before the horizon. Loops like this one run without returning to the dispatcher.
- **`maxcyc`.** The table entry carries 52, the longest path in T-cycles.

`emitProgram` writes one file per bank, `build/games/GAME/gen/bankNN.c`, ending in a sorted table:

```c
const gb_block_ent gbrv_sml_bank00[] = { {0x0000, 16, b00_0000}, ..., {0x05de, 52, b00_05de}, ... };
```

and `program.c` with the bank list and the ROM's CRC-32:

```c
const gb_program gbrv_program_sml = {"sml", 0x2c27ec70u, 4, banks};
```

Generated C is derived from the ROM, so it lives only under `build/` and is never committed.

### 7.5 Running the recompiler

```sh
tools/recompile-game.sh sml            # profile (if needed), recompile, build the host binary, check
node recomp/gbrv-recomp.js --rom ROM --name sml --out build/games/sml/gen --profile P1 --profile P2 ...
```

`gbrv-recomp.js` also reads `M bank pc` lines, the places where the dispatcher on the board found no block (the
`misses` console command), as leaders. That closes the hybrid loop (§14).

## 8. The dispatcher (`runtime/gb_run.c`)

`gb_run_frame(g)` runs until the PPU begins VBlank, or one frame's worth of time passes with the LCD off:

```
limit = cyc + 70224
loop:
    if cyc >= next_event:  catch every device up to cyc; recompute next_event; stop if VBlank began
    if cyc >= limit:       stop                      (only after the events due now were serviced)
    if stopped:            skip time (STOP waits for a key; an illegal opcode locks up)
    if halted:             wake if IE & IF, else skip to min(next_event, limit)
    if ei_pending:         interpret one instruction, then IME = 1
    if IME and IE & IF:    dispatch the interrupt (20 T-cycles)
    horizon = min(next_event, limit)
    block = lookup(bank of PC, PC)
    if block and cyc + block.maxcyc <= horizon:  PC = block.fn(g)
    else:                                         gb_interp_run(g, horizon)
```

The order of the first two tests matters. The games halt until VBlank, so a frame ends exactly at VBlank time `V`,
and the next frame's limit `V + 70224` is exactly the next VBlank. An earlier version tested the limit first: it
stopped at the limit with VBlank not yet serviced, and the next call serviced VBlank and returned at once. Every Game
Boy frame took two calls, and the board, paced at one call per 16.74 ms, ran the games at half speed until a
measurement against the host's clock exposed it (diary Step 7). None of the verification layers of §9 could catch it,
because each compares two runs of the same loop.

`lookup` checks a 4096-entry direct-mapped cache keyed by `(bank, pc)`. On a cache miss it binary-searches the bank's
sorted table, and a miss there is recorded through the `on_miss` hook. PCs at `0x8000` and above are always
interpreted: that is RAM, where code can change.

Statistics (`gb_stats`) count blocks run, the cycles spent in blocks, instructions and cycles interpreted, HALT cycles,
lookups and misses, and *horizon refusals* (a block existed but did not fit before the event).

## 9. Verification

Four checks, each catching a different class of mistake:

| Check | Command | What it proves | Result |
|---|---|---|---|
| CPU oracle | `make cpu-test` | each instruction equals the book's specification, including access timing | 1,462,272 vectors, 0 mismatches |
| Lockstep | `gbrv-host-GAME ROM --lockstep` | each compiled block leaves the machine exactly as the interpreter does | 0 mismatches in 1.0-3.6 M blocks per game |
| Equivalence | `tools/recompile-game.sh GAME` | the whole run (dispatcher, interrupts, frame boundaries) is identical compiled and interpreted | every frame hash and cycle count equal over 8,000 frames |
| Cross-machine | `tools/gbrv.py compare GAME 6000 compiled` | the P4 build equals the x86 build | 60 of 60 hashes equal per run, all games, both modes |

### 9.1 Lockstep

`host/main.c` installs an `on_block` hook. Before each block it copies the machine into a shadow; the copy rebases the
page pointers so they point into the shadow's own memory. After the block it runs the interpreter on the shadow until
the shadow reaches the same time, then compares registers, flags, `PC`, `cyc`, `IME`, the RAMs, VRAM, OAM, cartridge
RAM, `IF`, the ROM bank, `LY` and `TIMA`.

### 9.2 Equivalence

The same binary runs twice, with and without `--no-blocks`. It prints the frame hash (FNV-1a over the 23,040 shades)
and the cycle count for every frame, and the two outputs must be byte-identical.

### 9.3 Why bit-identical is possible

The runtime is deterministic: no wall-clock time, no threads, and input applied only at frame boundaries from a
deterministic script. The same C source compiled by two compilers for two ISAs gives the same results because it
avoids undefined behaviour and uses fixed-width types. So a hash mismatch is always a real bug, never noise.

### 9.4 Board versus host

`tools/gbrv.py compare GAME FRAMES MODE` runs `gbrv-host-GAME` with a key script and the monkey seed 77, then sends
`run FRAMES KEYS 77:500 100` to the board and compares each `#HASH frame hash cycles` line. All three games, compiled
and interpreted, 6,000 frames each: 0 differences.

## 10. The firmware (`firmware/`)

### 10.1 Tasks

| Task | Core | Priority | Job |
|---|---|---|---|
| `emu` | 1 | 5 | runs `gb_run_frame` paced to 59.73 Hz; executes every console command between frames |
| `lcd` | 0 | 4 | draws the newest finished frame (2x) on the LCD |
| `kbd` | 0 | 5 | polls the keyboard controller every 20 ms |
| `console` | 0 | 3 | reads lines from UART0 and queues them to `emu` |

Core 1 is not watched by the idle-task watchdog (`CONFIG_ESP_TASK_WDT_CHECK_IDLE_TASK_CPU1=n`), so the emulation never
has to yield. Running every command on the `emu` task means nothing else ever touches `gb_t`, so no locks are needed.

### 10.2 The frame hand-off and the LCD

After each frame `emu` calls `offer_frame()`, which hands the frame over through a triple buffer: `emu` copies the
23,040 shades into its own buffer and swaps it with the middle buffer under a spinlock; the LCD task, when it is ready
for a new picture, swaps the middle buffer with the one it draws from. The LCD therefore always draws the newest
finished frame, neither task waits for the other, and frames are skipped on screen only, never in the emulation. `lcd_draw_gb` maps shades
through a four-colour palette (default DMG green) into RGB565 big-endian, two panel pixels per Game Boy pixel and every
line twice. It fills two 32 KB DMA-capable bounce buffers in internal RAM alternately while the other is on the wire,
and sends only the Game Boy lines that changed since the last picture. ESP-IDF would copy a PSRAM buffer into a fresh
internal one for every transaction, which is why the bounce buffers exist (`reference/01` §1.5).

The SPI clock starts at 60 MHz, where a full 2x picture (184,320 bytes) takes 25.1 ms, so a fully changing screen is
redrawn about 40 times per second while the game runs at 59.73; F7 or `lcd mhz 80` raises it to the SPI peripheral's
ceiling (18.9 ms per picture, 53 pictures/s). 80 MHz once showed ghosting on this board and the cause was never found
(`reference/03`), so it is not the default. §12 has the measurements.

The strips above and below the picture (rows 0-15 and 304-319) hold two status bars drawn with a 5x7 font
(`font5x7.h`, `lcd_text_colors`): the game, the mode (COMPILED in green, INTERP in orange) and the renderer at the top;
`CPU n%` (emulation time per frame as a share of core 1), Game Boy frames per second and LCD pictures per second at
the bottom. A bar is redrawn only when its text changes.

### 10.3 The keyboard

Every register read is: write the register number, wait 2 ms, read (`kbd.c`, `read_reg`). Each 20 ms poll reads the
status register `0x04` (FIFO count in bits 0-4), then that many FIFO entries from `0x09` (state 1 down, 3 up; key code).
Mapping: arrows → D-pad, X/K/L → A, Z/J → B, Enter → START, Space/Backspace → SELECT. Function keys: F1-F3 choose a
game, F4 shows or hides the status bars, F5 switches compiled/interpreted, F6 cycles the renderer, F7 cycles the SPI
clock (40/60/80 MHz), F8 switches the palette, F9 shows a help page with every key and the current status (and pauses
the game), Esc resets the game.

Hazard: a P4 reset in the middle of an I2C transaction can leave the controller not acknowledging until the PicoCalc
is power-cycled. The firmware's `hold` command stops polling between transactions; `tools/gbrv.py flash` sends it
before flashing. The driver also tries to recover by keeping the bus quiet for 3.5 s and recreating it.

### 10.4 The console protocol

One command per line; every reply ends with `#OK <command>`. Machine-readable lines start with `#`:

| Command | Reply |
|---|---|
| `help`, `games` | text |
| `game N\|NAME`, `reset` | `#GBRV {"ev":"game",...}` |
| `mode compiled\|interp` | `mode ...` |
| `keys SPEC\|none`, `press SPEC FRAMES` | (console-held keys, e.g. `keys start+a`) |
| `stats` | `#GBRV {"ev":"stats","fps":..,"emu_us":..,"load":..,"compiled_share":..,"lcd_fps":..,...}` |
| `hash` | `#HASH frame hash cycles` |
| `shot` | `#SHOT 160 144 2bpp frame=.. hash=..`, base64 lines of 5,760 bytes (2 bits per pixel), `#END crc32` |
| `run FRAMES [KEYS\|-] [SEED:START] [EVERY]` | resets the game, runs unpaced, `#HASH` every EVERY frames, then `#GBRV {"ev":"run",...,"us_per_frame":..}` |
| `renderer none\|ref\|span\|packed\|words`, `palette green\|gray`, `lcd on\|off`, `lcd mhz N`, `turbo on\|off` | |
| `lcd full on\|off` (redraw every line, to measure), `lcd sync latest\|skip` (frame hand-off), `status on\|off` | |
| `misses [clear]` | `M bank pc` lines: where the dispatcher found no block |
| `hold`, `reboot` | |

The board also prints a `#GBRV {"ev":"status",...}` line every 10 s.

### 10.5 Building

`firmware/main/CMakeLists.txt` adds the runtime sources and, for each game in `GBRV_GAMES` (default
`metroid2;sml;sml2`), embeds `roms/GAME.gb` with `EMBED_FILES` and globs `build/games/GAME/gen/*.c`. It writes a table
`gbrv_games.c` into the build directory: name, title, ROM start and end, and the program (or NULL to interpret). At
startup and on `game N` the firmware copies the ROM into PSRAM and calls `gb_init`, which checks the program's CRC
against the ROM.

ESP-IDF runs a component's CMake file twice, first in script mode to learn its requirements; that pass must not touch
the game logic (`if(CMAKE_BUILD_EARLY_EXPANSION) ... return()`).

### 10.6 Flash layout and safety

The partition table is a byte-for-byte copy of picocalc-os's (`firmware/partitions.csv`, SHA-256 of the built table
`72721dc3…`), so `tools/gbrv.py flash` writes **only** the application at `0x10000`. The bootloader, NVS and the FAT
`files` partition are untouched. To go back to picocalc-os:

```sh
cd ~/code/wesen/2026-10-20--ds-js-os && source ~/esp/esp-idf-5.4.2/export.sh &&
  PICOCALC_PORT=/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00 make restore-playable
# or, from this repository's backup:
esptool --port /dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00 write-flash 0x10000 backups/picocalc-os-factory-0x10000.bin
```

## 11. Tools and workflows

### 11.1 First-time setup

```sh
source ~/esp/esp-idf-5.4.2/export.sh       # for firmware builds (riscv32-esp-elf-gcc 14.2)
make host                                  # build/host/gbrv-host and gbrv-host-profile
make cpu-test                              # the CPU oracle
```

ROMs are not in git. Put them in `roms/` (the ticket's `sources/local/*.zip` hold the user's copies).

### 11.2 The everyday loop

```sh
tools/recompile-game.sh metroid2           # profile, recompile, host lockstep + equivalence
tools/fw-build.sh                          # all three games -> build/fw/gbrv-p4.bin
python3 -I tools/gbrv.py flash             # hold the keyboard, write the app at 0x10000
python3 -I tools/gbrv.py compare metroid2 3000
python3 -I tools/gbrv.py bench metroid2,sml,sml2 3000 words,none
```

### 11.3 Serial-port rules

- Open the port so that it does not reset the board. On open the kernel raises DTR and RTS together, which the
  auto-reset circuit ignores. Clearing DTR first would leave (DTR=0, RTS=1) for a moment and pull EN low, so
  `gbrv.py open_port` clears RTS first, then DTR.
- One process at a time owns the port; close monitors before flashing.
- `tools/gbrv.py reset` pulses EN on purpose and prints the boot log.

### 11.4 Looking at frames

`tools/shots.sh BIN FRAMES KEYS F1,F2 OUTDIR` writes host PNGs and a contact sheet (`tools/contact_sheet.py`);
`tools/gbrv.py shot OUT.png` captures from the board. Game images stay in ignored `build/` directories.

## 12. Measurements

All numbers are from the commits named in the diary (Steps 6, 7 and 9); a real-time Game Boy frame is 16,742 µs.

**Host (x86, gcc -O2), 20,000 frames with scripted input, best of three.** Compiled / interpreted: Super Mario Land
0.479 s / 0.498 s, Metroid II 0.571 s / 0.718 s, Super Mario Land 2 0.578 s / 0.720 s; that is 35,000 frames per second
and more, because the games halt for most of each frame.

**Board, real time.** Measured against the host's clock: 4.1935 M Game Boy cycles per second (hardware: 4.1943 M).

**Board, unpaced runs: CPU versus drawing.** `tools/gbrv.py bench` runs 3,000 frames of scripted input per row. The
renderer `none` draws nothing, so its column is the cost of the CPU, the devices and the dispatcher alone; `words` is
the default renderer. Microseconds per Game Boy frame:

| Game | none (CPU only): compiled / interp | words: compiled / interp |
|---|---|---|
| Metroid II | 588.1 / 945.2 (−38%) | 1,795.1 / 1,996.7 |
| Super Mario Land | 419.6 / 698.0 (−40%) | 1,409.4 / 1,650.4 |
| Super Mario Land 2 | 1,183.2 / 1,333.3 (−11%) | 2,298.0 / 2,288.0 |

What the table says:

- **Compiled code is faster than the interpreter for every game**, by 11-40% of CPU time. SML2 gains least; its
  frames spend more time in code the profile did not reach and in cartridge-RAM accesses (its stack is in cartridge
  RAM, which takes the slow path on every push).
- **Drawing costs about 1.0-1.2 ms per frame**, more than the whole CPU emulation of SML or Metroid II. The
  renderers are the book's scalar C; a PIE renderer (§14) would help every game.
- **Everything is far inside real time**: the slowest row uses 14% of one core.

**The panel.** With `lcd full on` every line of every picture is sent; the table gives the time to send one 2x picture
(320x288 pixels, 184,320 bytes) and, with the newest-frame hand-off, the pictures per second for a fully changing
screen:

| SPI clock (actual) | time per picture | wire time alone | pictures/s |
|---|---|---|---|
| 40 MHz | 37.3 ms | 36.9 ms | 26.9 |
| 48 MHz | 31.2 ms | 30.7 ms | — |
| 60 MHz (default) | 25.1 ms | 24.6 ms | 39.7 |
| 80 MHz | 18.9 ms | 18.4 ms | 52.9 |

The software adds only about 0.5 ms per picture; the clock is the limit. In normal play only changed lines are sent,
so a static screen costs nothing. The SPI clock comes from a 480 MHz PLL through an integer divider, so 80, 60, 48 and
40 MHz are the reachable steps.

**Two bugs found by measuring.** Both were invisible to the equivalence checks, because both engines and both
machines shared them: the frame loop that ran the games at half speed (§8), found by timing the board against the
host's clock, and the profiler that made one-instruction blocks (§7.2), found by counting calls per block.

## 13. Relation to the book "One Machine, Many Targets"

The imported workspace `imports/one-machine-many-targets/book/` is a book, with its code, about translating the
Game Boy's CPU to other machines. Its hosts are JavaScript, RV32 *as counted by an interpreter*, and WebAssembly. This
project takes its ideas onto the real PicoCalc with commercial games. What was reused, and where it lives here:

| Book | What it is | Here |
|---|---|---|
| Ch. 1 `lib/sm83/spec.js` | the executable SM83 specification | the oracle of `make cpu-test` (§5.5) |
| Ch. 2 `lib/gb/machine.js` | lazy devices, catch-up, lookahead scheduling | `gb_core.c`, `gb_ppu.c`, the event horizon (§6) |
| Ch. 3 | interpreter and translator as one specializer at two binding times | one table, two engines (§5) |
| Ch. 7 `lib/static/discover.js`, `tools/host/static.js` | discovery, blocks, fallback dispatcher, hybrid recompilation | `discover.js`, `gb_run.c` (§7, §8); the book's discovery measured on these games in `reference/02` |
| Ch. 11 `lib/hir/host.js` | devices stay in the host, the CPU is compiled | the same split |
| Ch. 12 `lib/ppu/span.c` | span renderers, the PIE model | `runtime/ppu_span.c`; the real-PIE port is open (§14) |
| `lib/gb/full.js` | the full machine (sprites, window, DMA, MBC1/3/5) | the reference behaviour `gb_ppu.c` follows |

Two things differ on purpose. The book's own RV32 backend (Chapters 9-11) is not used yet: blocks go through C and
gcc, which was the fastest path to correct code on real hardware. And the book counts instructions in an interpreter,
while this project measures microseconds on the chip.

## 14. Open work

Ranked by value:

1. **Make compiled code faster still.** It now beats the interpreter for every game (§12), but blocks are short
   (mean 4.3 instructions) and each pays the dispatcher and a register load/store. Chain blocks with statically known
   successors and compile whole regions (loops, multi-block functions) as one function; the updated book workspace
   describes region- and block-based optimisations, studied in ticket GBRV-002. Also try
   `CONFIG_SPIRAM_XIP_FROM_PSRAM`: recompiled code (0.4-0.9 MB) runs from flash through the cache. Use
   `tools/gbrv.py bench` with `renderer none` to measure CPU time alone.
2. **A faster panel.** `lcd mhz 80` checked by eye, dirty-line updates (done), and the prior measurements collected
   in the LCD survey reference.
3. **PIE renderer.** Port `ppu_span_vec`'s eleven model operations to real PIE instructions (`esp.vld.l.64.ip`,
   `esp.andq`, `esp.xorq`, `esp.src.q`, ...). Check on the board that every pixel equals `ppu_span_words`, and measure.
4. **Close the hybrid loop.** Pull `misses` from the board after real play, feed it to `gbrv-recomp.js`, rebuild.
5. **Saves.** Write cartridge RAM to flash (NVS or the FAT partition) when `eram_dirty`.
6. **Sound.** An APU and the PicoCalc's audio output.
7. **The book's backend.** Emit the book's Host IR instead of C and use its RV32 backend (`lib/hir/rv32`). Then the
   recompiled code could also be loaded over serial into PSRAM at run time (`reference/01` §5.3) instead of being
   flashed.
8. **The HALT bug** and other DMG quirks (LY=153, STAT write).

## 15. Reference

### 15.1 C API (`runtime/gb.h`)

| Function | Purpose |
|---|---|
| `int gb_init(gb_t *g, const uint8_t *rom, uint32_t size, const gb_program *prog)` | set up a machine for a ROM (ROM-only or MBC1); `prog` may be NULL; returns 0, -1 (size) or -2 (cartridge type) |
| `void gb_reset(gb_t *g)` | the post-boot-ROM state at `0x0100` |
| `int gb_run_frame(gb_t *g)` | run one frame (§8); 1 if a new frame is in `g->ppu.fb` |
| `void gb_set_keys(gb_t *g, uint8_t keys)` | `GB_RIGHT ... GB_START` bits; raises the joypad interrupt on a new press |
| `void gb_interp_step(gb_t *g)` | the reference step: one instruction, interrupt dispatch or HALT M-cycle |
| `void gb_interp_run(gb_t *g, uint32_t horizon)` | interpret to a control transfer, the horizon or a resync |
| `uint8_t gb_read8 / void gb_write8 (g, addr, [v], cyc)` | bus access with the page-table fast path |
| `void gb_catch_up(gb_t *g, uint32_t t)`, `void gb_reschedule(gb_t *g)` | devices to time t; recompute `next_event` |
| `uint32_t gb_frame_hash(const gb_t *g)`, `uint32_t gb_crc32(p, n)` | FNV-1a of the frame; CRC-32 |
| `gb_program`, `gb_bank_blocks`, `gb_block_ent {pc, maxcyc, fn}` | what the recompiler generates |
| hooks `on_miss`, `on_insn` (`GB_PROFILE`), `on_irq`, `on_block` | hybrid feedback, profiling (instructions, interrupt return points), lockstep and block statistics |

`runtime/gb_script.h`: `gb_script_init(s, "F:KEYS:D,...", seed, start)`, `gb_script_keys(s, frame)`,
`gb_key_bits("a+right")`.

`runtime/ppu_span.h`: `struct ppu`, `ppu_frame_start`, `ppu_span_ref`, `ppu_span`, `ppu_span_packed`,
`ppu_span_words`.

### 15.2 JavaScript (`recomp/`)

| Module | Exports |
|---|---|
| `sm83.js` | `BASE`, `CB`, `KINDS`, `ENDS`, `entryOf(b0, b1)`, `decode(read, pc)`, `constSnippet(d)`, `interpSnippet(e)`, `mnemonic(d)` |
| `discover.js` | `parseProfile(text)`, `discover(rom, profile)` → `{insns, leaders, stats}`, `blocks(found, {maxLen})`, `keyOf`, `readerOf` |
| `emit.js` | `emitBlock(b)`, `emitProgram(name, crc32, nbanks, blocks)` → `{ 'bank00.c': text, ..., 'program.c': text }`, `specialize(code)` |
| `gbrv-recomp.js` | CLI: `--rom --name --out --profile... --max-len` |
| `gen-interp.js` | CLI: writes `runtime/gen/interp_ops.inc` |

### 15.3 Host harness (`build/host/gbrv-host[-GAME|-profile] ROM ...`)

`--frames N`, `--keys SCRIPT`, `--monkey SEED:START`, `--hash-every K`, `--png F1,F2 --png-dir D`,
`--renderer ref|span|packed|words`, `--no-blocks`, `--step`, `--lockstep`, `--profile FILE`, `--misses FILE`,
`--block-stats FILE` (calls, cycles and usual successor per block, most-called first), `--sav FILE`. Output: JSON lines.

### 15.4 Files

| Path | What |
|---|---|
| `AGENTS.md` | rules for agents, including the mandatory diary |
| `recomp/sm83.js`, `gen-interp.js` | the instruction table; the interpreter generator |
| `recomp/discover.js`, `emit.js`, `gbrv-recomp.js` | the recompiler |
| `runtime/gb.h`, `gb_cpu.h` | machine state and API; instruction macros |
| `runtime/gb_core.c` | memory map, MBC1, timer, joypad, serial, interrupts, scheduler, init |
| `runtime/gb_ppu.c`, `ppu_span.[ch]` | PPU timing; the book's span renderers |
| `runtime/gb_interp.c`, `gen/interp_ops.inc` | the interpreter |
| `runtime/gb_run.c` | the dispatcher |
| `runtime/gb_script.[ch]` | deterministic input |
| `host/main.c` | `gbrv-host` |
| `tests/cpu/` | the CPU oracle (`make cpu-test`) |
| `firmware/main/app_main.c`, `lcd.c`, `kbd.c`, `console.c` | the ESP32-P4 application |
| `firmware/main/CMakeLists.txt`, `firmware/sdkconfig.defaults`, `firmware/partitions.csv` | build configuration |
| `tools/recompile-game.sh`, `fw-build.sh`, `gbrv.py`, `shots.sh`, `contact_sheet.py` | workflows |
| `imports/one-machine-many-targets/book/` | the imported book workspace |
| `ttmp/2026/12/04/GBRV-001--*/` | the ticket: this guide, references, diaries, scripts |

## 16. Glossary

| Term | Meaning here |
|---|---|
| block | a straight run of SM83 instructions from a leader to the first control transfer; one C function |
| leader | an address where control arrives other than by falling through; a block must start there |
| discovery | finding which ROM bytes are code |
| hybrid recompilation | discovery seeded by what a run executed, with an interpreter for the rest |
| dispatcher | the loop that chooses, at each PC, between a compiled block and the interpreter |
| horizon | the time by which a compiled block must finish: the next possible interrupt, or the frame's end |
| lazy device | a device that computes its state only when it is asked, up to the asking time |
| span | pixels of one line drawn with fixed registers |
| resync | a flag set by a write that changed the machine's events or ROM bank; blocks exit when they see it |
| lockstep | running each block and the interpreter from the same state and comparing |
| T-cycle / M-cycle | 1/4,194,304 s / four T-cycles |
| MBC1 | the cartridge's bank controller |
| PIE | the ESP32-P4's 128-bit SIMD extension |
| profile | the record of instructions executed and leaders reached in a host run |
