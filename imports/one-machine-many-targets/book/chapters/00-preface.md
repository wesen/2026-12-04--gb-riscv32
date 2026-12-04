# Preface: How to read this book

A program written for one machine can run on another in two ways: by interpreting the first machine's instructions one at a time, or by translating them into the second machine's instructions and running those. This book teaches translation from first principles, with the Game Boy's CPU as the machine translated from, and it treats the intermediate representations that carry a translation as its main subject. This preface fixes what the rest of the book takes for granted: what it builds, which machine it uses, how to read its listings, what it counts, and how its numbers are checked.

## P.1 What the book builds

The machine whose programs we want to run is the **guest**. The machine they run on is the **host**. A program that runs guest code on a host is an engine, and every engine in this book is judged by one question: does the host produce what the guest would have produced, at the times the guest would have produced it? Chapter 1 makes that question precise.

The book builds three engines. An interpreter decodes and executes one guest instruction at a time. A dynamic translator, or JIT, translates a run of guest instructions into host code the first time the run executes and reuses the translation after that. A static recompiler translates the whole guest program before it runs. Chapter 3 shows that all three come from one program, a specializer for the guest's code, run at three different times (one of them never). That observation organizes the rest of the book.

Between the guest's instructions and the host's sits an intermediate representation, and most of the book is about designing it. It is built as a stack of dialects (Chapter 4), small languages that each lower to the next. Chapter 5 makes optimization, instruction selection and retargeting (§5.6) one mechanism: verified rewrite rules (§5.1) between the levels of that stack. Chapter 8 takes the specification and the specializer's blocks to targets that are not CPUs: whole-program WebAssembly, which has no goto; the picture processing unit as a data-parallel function; and each instruction as a register-transfer machine. It also shares translations by content, replaces a routine with a host function, and recovers source from a ROM.

| Chapter | The question it answers | What it builds |
|---|---|---|
| 1 | What exactly does the guest do? | the SM83 specification and its check |
| 2 | When does it do it, and who can see? | the scheduler, and effects and time in the IR |
| 3 | What does an interpreter know before it runs? | a specializer of the specification |
| 4 | What should the translation be written in? | the dialect stack |
| 5 | How do we optimize, select and retarget safely? | a verified rewrite engine |
| 6 | How do we translate while running? | a two-tier JIT |
| 7 | How do we translate before running? | a static recompiler and its runtime |
| 8 | What changes when the target is structured, parallel, hardware or source? | three more lowerings, a host function and a matching disassembly |

Appendix A puts the engines' costs in one table, lists each chapter's interfaces, and gives the glossary, all generated from the chapters and their measurements.

The hosts are, in order of appearance: JavaScript in this page, where every sketch runs; RV32 on the PicoCalc, a handheld built around an ESP32-P4; and WebAssembly. Chapter 8 also lowers to two targets that it checks but does not run on: the picture as a data-parallel function, the form a GPU computes, and register-transfer-level hardware.

## P.2 The guest

The guest is the SM83, the CPU of the original Game Boy (the DMG), with an MBC1 cartridge. Four properties make it the right machine to learn on.

It is small enough to specify whole: the specification fits in one 262-line file, `lib/sm83/spec.js`, short enough to read in a sitting, and Chapter 1 explains all of it.

Most of its operations are 8 bits wide, so most instructions can be checked on every input they read. An 8-bit addition has 65,536 pairs of operands, and a computer runs them all in milliseconds. Chapter 1 uses this to check the specification itself, sampling only the few instructions that combine a 16-bit address with more state, and Chapter 5 uses it to check rules found by search on every input (§5.3).

It has every hard problem a recompiler meets. Its cartridge maps a different ROM bank into the same addresses when a program writes to the right address. Its programs copy code into RAM and run it there. They jump through tables of addresses that only the running program knows. And its picture depends on when the CPU writes to a video register, not only on what it writes, counted in **M-cycles**: the time slot in which the CPU can make at most one memory access, 1,048,576 of them per second on a DMG.

Real recompilers exist for it and for larger guests, so later chapters can compare their designs with ones that ship: [gb-recompiled](https://github.com/sp00nznet/gb-recompiled) for the Game Boy, [N64: Recompiled](https://github.com/N64Recomp/N64Recomp) for the Nintendo 64, [XenonRecomp](https://github.com/hedge-dev/XenonRecomp) for the Xbox 360.

The book ships no commercial game. Its figures and checks run the book's own programs and published **test ROMs**: guest programs written to exercise one behaviour of the hardware and report whether an engine reproduces it. To run a game, you supply its ROM.

## P.3 Three threads

Three questions run through every chapter, and each chapter says which it advances.

- **Observation: what may an engine change?** An engine may compute anything in any order, provided what other hardware can see stays the same. Chapter 1 defines what can be seen, and every later transformation is justified by what it leaves unseen.
- **Binding time: when does work happen?** Decoding an instruction depends only on its bytes, so it can happen once, before the program runs. Computing a sum depends on registers, so it cannot. Chapter 3 separates the two and derives all three engines from the separation.
- **Representation: how is a translation written down?** A representation decides which facts are easy to state and which transformations are easy to check. Chapters 4 and 5 design one so that a new CPU host costs a selector, a set of rules and a cost model (§5.6) rather than a new compiler; Chapter 8's targets that are not CPUs each need a lowering of their own.

## P.4 How to read the listings

Every listing of guest semantics in this book is printed from the specification by its printer, never typed by hand. The language is `sem`, which Chapter 1 defines (§1.2). Its listings use this notation:

| Written | Means |
|---|---|
| `A := e` | the location A gets the value of e |
| `let t = e` | t names the value of e for the rest of the body |
| `v[6:0]`, `v[7]` | bits 6 down to 0 of v; bit 7 of v |
| `{hi, lo}` | hi and lo side by side, hi in the upper bits |
| `zext9(x)`, `sext16(x)` | x widened to 9 bits with zeros, or to 16 bits with copies of its sign bit |
| `x <u y` | 1 if x is less than y as unsigned numbers, else 0 |
| `c ? x : y` | x if c is 1, else y |
| `ifetch 1` | read byte 1 of the instruction from the bus, one M-cycle |
| `v = load a`, `store a, v` | read or write the bus at address a, one M-cycle each |
| `tick` | one M-cycle with no bus access |

Hexadecimal is written `0xFF40` in prose, and byte sequences as `E0 40`. Instructions are named as the [RGBDS instruction reference](https://rgbds.gbdev.io/docs/v1.0.4/gbz80.7) names them: `LD [n16], A`, `LDH [n8], A`, `JR NZ, e8`.

## P.5 What the book counts

Speed in this book is a count, not a time. The **cost unit** is the host instruction retired on RV32IM, the 32-bit RISC-V base with multiplication. The count comes from the RV32 interpreter of ds-js-os, the author's operating system and compiler project for the PicoCalc, which counts every instruction it retires; the book carries a copy as `tools/host/rv32-interp.js`. An engine reports host instructions per guest M-cycle; a translator also reports what translating costs, in the same unit.

The unit is chosen for three reasons. A count is exact and repeats, where a time depends on the machine and its load. RV32 is a real host here: the PicoCalc runs it. And the compiler workbench, the author's tool for measuring compiler changes, already reports this unit, so results from the two can be compared.

Chapter 1 builds no engine for speed, so it counts other things: the cases a check runs and the seconds it takes.

## P.6 How the book is checked

The book is written so that a reader can rerun every claim in it.

- **Figures are computed.** A script evaluates the specification or a check and prints each figure; nothing is placed by eye. The scripts are in `figs/`.
- **Numbers are asserted.** Every number a reader reasons with is asserted by the chapter's check script in `checks/`, which reruns on every build.
- **Sketches run.** A link marked with ▸ opens a sketch in a bench under the paragraph: a small program with parameters you can change, using the same library as the book.

> **Try it.** Open Chapter 1's [template explorer](lab:sketch?id=01-specifying/explorer&op=196) (§1.3) and change the opcode. Each instruction shows what it reads and writes and the M-cycle of each of its memory accesses, all derived from the specification.

## P.7 What you need to know

The book assumes you have written a compiler. It uses SSA form, dataflow analysis over a lattice to a fixpoint, liveness, dominance, register allocation, instruction selection and interpreters without defining them. It assumes nothing about emulation, binary translation, partial evaluation (Chapter 3), abstract interpretation (Chapter 7), e-graphs (Chapter 5) or hardware description (Chapter 8), and defines each where it is first needed. The code is plain JavaScript that runs unchanged in Node 22 and in this page.

## Key points

- The guest is the machine whose programs run; the host is the machine they run on; an engine runs one on the other.
- The book builds an interpreter, a JIT and a static recompiler, and shows in Chapter 3 that they are one specializer run at three different times.
- Its main subject is the intermediate representation between guest and host, built as a stack of dialects (Chapter 4) with verified rewrites between them.
- The guest is the Game Boy's SM83, chosen because it is small, 8 bits wide and has every hard problem a recompiler meets.
- Speed is counted in RV32 host instructions retired per guest M-cycle, not measured in seconds.
- Every figure is generated, every number is asserted by a script, and every sketch runs in this page.

## Further reading

- [Pan Docs](https://gbdev.io/pandocs/): the community's reference to the Game Boy's hardware, and the first place to check a claim about it.
- Gekkio, [*Game Boy: Complete Technical Reference*](https://gekkio.fi/files/gb-docs/gbctr.pdf): the CPU's behaviour M-cycle by M-cycle, with the memory accesses of each instruction.
- [RGBDS instruction reference](https://rgbds.gbdev.io/docs/v1.0.4/gbz80.7): bytes, cycles and flags for every SM83 instruction, in the names this book uses.
- James E. Smith and Ravi Nair, *Virtual Machines: Versatile Platforms for Systems and Processes* (Morgan Kaufmann, 2005): interpretation and binary translation as one subject, chapters 2 to 4.
- Rodrigo Copetti, [*Game Boy Architecture*](https://www.copetti.org/writings/consoles/game-boy/): the whole machine at the level of its chips, for the parts this book does not specify.
