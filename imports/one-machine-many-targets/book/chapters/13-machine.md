# The whole machine

Chapter 11 ended with the book's games running on the compiled CPU, its devices in the host (§11.11), and Chapter 12 made the picture cheap. Two things still stand between the book's compiler and a whole Game Boy on RV32. A game's CPU runs one instruction at a time, through the templates, the first and slowest engine of Chapter 3. And the devices, the PPU's timing, the timer and the interrupts, are JavaScript that no measurement counts. This chapter compiles a game's code in blocks, grouped by where a run of the game went. It then writes the devices in Host IR, so that everything the machine does but drawing is compiled and counted, and it ends with a whole frame's cost beside Peanut-GB's and gnuboy's. Of the three threads of §P.3, it advances binding time: the cartridge's kind and the game's code are known before the run, and the devices' timing becomes code the compiler can see.

## 13.1 Blocks for a game

Chapters 3 and 7 compiled a program's blocks before it ran: discovery found the code (§7.1), the specializer made each block's residual program (§3.3), and the engines found a block by its address. A game differs from the book's benchmarks in three ways.

- It never ends. `run` is a slice of the machine's run (§11.11): it starts from the state the host left, without boot, and stops at the next device event, a pending interrupt, a halt or the halt bug.
- It may jump where recursive descent cannot follow, through a table of addresses or a return. On the book's two games, recursive descent alone finds every instruction the measured run executes, 358 of 358 in `snake` and 399 of 399 in `breakout`.
- It may run code from RAM, which no analysis of the ROM sees. `breakout` copies the routine that starts OAM DMA to HRAM, as games do, and runs it there for 169 M-cycles a frame; until §13.6, the fallback runs it.

`lib/hir/game.js` adds a **training run**: the full machine plays the game once, with keys of its own, before the code is compiled. It records three things. The places where control arrived other than by falling through become discovery's entry points, §7.6's hybrid recompilation done before the first compile; on the book's games they add no instruction. How often each instruction started, its **heat**, and where control went from each arrival decide how the blocks are grouped (§13.2). `tools/hir/machine.js` trains on 400 frames with keys pressed at other frames than the measured script's, and measures the 600 frames of §11.11's script, so the run measured is not the run that found the code.

`gameBlocks(rom, trained, { basic })` makes the blocks with Chapter 7's `blocksOf`. A block of Chapter 7 runs on past the start of another block, up to 32 instructions, so an instruction is in as many blocks as reach it: `snake`'s 167 blocks hold 2,043 instructions. With `basic`, each block ends where another starts, and `snake`'s 150 blocks hold 666, each instruction once.

`hosted(rom, { engine, blocks })` in `lib/hir/hosted.js` makes any of the earlier engines for the whole machine: `'templates'`, the engine of §11.11; `'blocks'`, Chapter 3's, a function per block found through a table; and `'static'`, Chapter 7's, every block in one function with direct jumps. A block's access to a constant address in WRAM or HRAM is a plain access to RAM, as the specializer's private regions are in Chapter 7. The bus tests the common cases, ROM, WRAM and HRAM, first. The rest, `rd_far` and `wr_far`, is a call of its own in the block engines, where every access would otherwise copy it, and is inlined in the templates. Every engine played both games for 600 frames, and at the end of each frame the full machine, brought to the same M-cycle, had the same picture. Per awake M-cycle, with the code each engine makes:

| Engine | `snake` | `breakout` | Code, `snake` |
|---|---|---|---|
| templates (§11.11) | 22.49 | 24.32 | 97 KB |
| blocks, found through a table | 11.43 | 16.82 | 192 KB |
| direct jumps, one function | 9.86 | 15.47 | 255 KB |
| regions (§13.2) | 9.90 | 17.48 | 158 KB |

Blocks take half the templates' cost on `snake`. Direct jumps take another seventh, because the guest's registers stay in host registers from one block to the next, and Chapter 7's engine is the cheapest of the three. It is also one function that holds every block: 31,405 Host IR instructions after `O2` for `snake`'s 167 blocks, a function that grows with the game and that the passes and the allocator handle whole.

## 13.2 Regions

A **compilation region**, or region, is a group of blocks compiled into one function, with direct jumps among them; a block whose successor is in another region leaves the function. Compilers for VLIW machines chose such units by profile instead of by the program's functions, to keep each unit to a size their passes could afford ([Hank, Hwu and Rau, 1997](https://doi.org/10.1007/BF02700049)); here the reason is the same. `regions(rom, blocks, groups)` in `lib/hir/engines.js` emits each group as `statics()` emits all of them. A block whose successor is known and in the group jumps to it, after the dispatcher's checks. Any other successor, a return or a jump through a table, goes through the group's own switch on PC, and a PC not in the group returns to `run`. `run` finds the group of the block at PC through a table, as Chapter 3's blocks engine finds a block, and calls it. A group's function returns whether it ran a block: when the first could not run whole before the horizon, `run` steps one instruction instead.

`groupsOf(blocks, trained, cap)` makes the groups. It starts each group at the hottest block not yet in one, and takes in, a block at a time, the block's known successors and the places the training run went from it, the most travelled first, until the group holds `cap` blocks. A loop and the routines it calls tend to share a group; a block the training run never reached is a group's last, or a group of its own. It is trace compilation's choice (§6.4), the blocks a run actually went through, made from a training run before the game runs instead of during it. With at most 32 blocks to a group, `snake`'s 150 blocks make 27 groups, and the largest group's function has 3,265 Host IR instructions after `O2`. Per awake M-cycle, by how many blocks a group may hold:

| Blocks to a group, at most | `snake` | `breakout` |
|---|---|---|
| 1 | 18.67 | 22.51 |
| 8 | 13.62 | 18.77 |
| 32 | 9.90 | 17.48 |
| any number | 10.17 | 17.12 |

A group of one block costs more than the blocks engine's block: the group's switch, and the return to `run` after every block, are paid without a direct jump to repay them. With 32, `snake` costs what the direct jumps cost, in 158 KB of code instead of 255. On `breakout`, groups of 32 blocks cost 13 percent more than its direct jumps, and groups of any size 11 percent more. Its routine in HRAM runs in the fallback in every engine here, and is much of what its CPU costs beyond its blocks (§13.4).

## 13.3 The devices in Host IR

The devices of §11.11 are JavaScript, and the compiled code reaches them through two host functions whose bodies only tell the passes what they may change. Their instructions are not counted, so a cost per M-cycle there is the CPU's alone; and the passes cannot see into them, so a read of LY costs a call however simple the read is. `lib/hir/devices.js` writes them in Host IR, as `lib/gb/machine.js` and `lib/gb/full.js` write them in JavaScript:

- the PPU's timing: its position, the line and the M-cycle within it, LY, the modes, the STAT interrupt line and its rising edges, VBlank, the window's line counter, and `nextEvent`, the earliest M-cycle at which it could request an interrupt that IE enables;
- the timer: DIV, TIMA counting from a base, its overflows, and its own `nextEvent`;
- IF and IE, the joypad's register, OAM DMA, and the cartridge's registers and RAM;
- the machine's `catchUp`, the horizon, and the bus: an access to VRAM, OAM, a register or IE first brings the devices to its M-cycle, as the full machine's sync points do, and a write then finds the horizon again.

Time is in M-cycles, four T-cycles each: every point at which the full machine's devices act falls on an M-cycle. The PPU keeps its position as it moves instead of computing it from the M-cycle the LCD was switched on, and each source of `nextEvent` finds its first point by arithmetic instead of walking the frame's points in order. The cartridge's kind is known when the module is made, so the module holds only that kind's registers, one of MBC1, MBC3 or MBC5, with the ROM's bank count as a constant. The text is Host IR's own with two abbreviations, which `asm()` expands: `#K` is a constant, and `ld ppu.ly` and `st ppu.ly, %v` load and store a field of a global, with the fields' places and widths in `FIELDS`.

`run` is now the machine's step around the engine, in Host IR. When T reaches the horizon, the devices catch up and the horizon is found again. A halted CPU wakes when an interrupt is pending, and otherwise skips to the horizon, as the full machine's lookahead does. A pending interrupt is dispatched by the specification's own template, `irq:dispatch` (§2.2), emitted into Host IR as every template is. The halt bug takes a step of its own; anything else is the engine's step. The run ends when the PPU finishes a frame.

Two things stay with the host. Drawing a span is `ppu_draw(y, p0, p1)`, which Chapter 12's renderers do, and handing over a finished picture is `ppu_vblank()`. `machineHost(rom, img)` gives both, and the drawing reads the image's own VRAM, OAM and registers.

`tools/hir/machine.js` checks the result as it checks the engines of §13.1: at the end of each of 600 frames, the full machine is brought to the same M-cycle and caught up, and the picture, the frame count, the CPU's registers, IE and IF must be the same. They were for both games, in every configuration of this chapter. Catching up earlier than the full machine would changes nothing a program can see. A request is recorded at its own M-cycle and becomes visible to the CPU only once T is past it, and a span is drawn with the registers of its own time.

## 13.4 What the devices cost

Written as the full machine writes them, the devices cost three to twelve times what the CPU costs. Per frame, in RV32 instructions, with the regions of §13.2:

| Devices | `snake` | `breakout` |
|---|---|---|
| as the full machine writes them | 41,004 | 55,333 |
| STAT's line looked at only when a source is selected | 34,585 | 48,914 |
| and the rest of a line in one step | 18,171 | 32,489 |
| and DMA from WRAM a word at a time | 18,192 | 28,281 |

Each change is an option of `machine(rom, opts)`, and each keeps every frame the same. The first returns at once from the STAT line's update when no source is selected and the line is low; neither game writes STAT, so neither selects one. The second brings the PPU to the end of a line in one step when the target is past it: the line's start, its two modes and one span of its pixels, where the full machine stops at each of the three points in turn. The third copies an OAM DMA from WRAM forty words at a time instead of reading 160 bytes through the bus. `breakout` starts one every frame; `snake` starts none, and there the change costs 21 instructions a frame, from code that moved.

What is left goes to three places:

| Per frame | `snake` | `breakout` |
|---|---|---|
| the CPU's blocks | 2,870 | 4,166 |
| the rest of the CPU: `run`, the fallback, dispatch | 272 | 8,315 |
| the devices | 15,050 | 15,800 |

The devices' 15 thousand instructions are mostly the PPU: 154 line starts a frame, and a call to draw each of 144 lines. On `breakout`, the rest of the CPU is mostly the routine in HRAM, which only the fallback runs. With the templates engine instead of regions, the CPU's part is 11,430 and 23,930 a frame, and the whole 26,480 and 39,730.

Compiling the devices with the CPU lets the passes see across the boundary between them. On these games the boundary is seldom crossed: the CPU's code calls the far half of the bus 6.2 times a frame to read and 8.9 and 10.1 times to write. A game that waits for a line by reading LY in a loop would cross it on every pass of the loop. There the boundary is the hot path, and recognizing such a loop and moving T straight to the line it waits for is what Simics calls hypersimulation ([Simics User's Guide](https://intel.github.io/simics/docs/simics-user-guide/simulation-performance.html), §4.1.5). The book's games halt instead.

## 13.5 The whole machine

With Chapter 12's renderers drawing every span the PPU asks for, the whole frame is counted. Per frame, in RV32 instructions, beside the two emulators of §12.5, drawing and not:

| Per frame | `snake` | `breakout` |
|---|---|---|
| the compiled machine, not drawing | 18,192 | 28,281 |
| drawing a pixel at a time | 1,070,744 | 1,217,884 |
| drawing four pixels to a word | 169,687 | 238,685 |
| drawing sixteen pixels to a register, modelled | 104,746 | 173,775 |
| the whole machine, four pixels to a word | 187,879 | 266,966 |
| Peanut-GB, not drawing | 60,067 | 90,013 |
| Peanut-GB | 785,633 | 864,082 |
| gnuboy, not drawing | 321,555 | 333,075 |
| gnuboy | 1,121,292 | 1,255,874 |

With four pixels to a word, the whole machine retires 4.2 and 3.2 times fewer instructions than Peanut-GB on the same frames, and 6.0 and 4.7 times fewer than gnuboy. Not drawing, it retires 3.3 and 3.2 times fewer than Peanut-GB, though the two emulators keep their LCD's timing when they do not draw. The picture is nine tenths of the whole: 90 percent of `snake`'s frame and 89 percent of `breakout`'s. At sixty frames a second the whole machine is 11.3 and 16.0 million instructions a second, about 3 and 4 percent of a 400 MHz core; as in §12.5, these are instructions, not the cycles of a chip.

## 13.6 What the code costs

Peanut-GB is 15,460 bytes of RV32 code without its drawing and 17,516 with it (§12.5). It is an interpreter, with one copy of each instruction's code, whatever the game. Compiled code grows with the game. The whole machine's code, by part:

| Part | `snake` | `breakout` |
|---|---|---|
| the groups' functions | 77 KB | 82 KB |
| `run`, with the interpreter the passes inlined into it | 48 KB | 48 KB |
| the devices and the rest | 6 KB | 6 KB |
| in all | 131 KB | 136 KB |

The interpreter is the templates engine's. Devirtualization (§10.3) turns `step1`'s call through the table of handlers into a switch, and the inliner copies each template, called from that one place, into it; the machine's `step1` takes the halt bug too, so that no second call keeps a template apart. The table is then read by no code, and the passes drop it with the handlers that only it held, so each template is in the image once. That changes no instruction count of Chapters 9 to 11. With the templates engine alone, the whole machine is 54 KB.

Most of a game's time is in a few groups, and a group the training run never reached holds code the run did not need. `hottest(groups, trained, share)` takes the hottest groups that together hold `share` of the training run's instructions; the rest of the game runs in the interpreter. Per frame, with the devices compiled and no drawing:

| Game | Groups compiled, by share of the training run | Groups | Code | Per frame |
|---|---|---|---|---|
| `snake` | all | 27 | 131 KB | 18,192 |
| `snake` | those the training run reached | 15 | 126 KB | 18,192 |
| `snake` | 99.9 percent | 9 | 118 KB | 18,201 |
| `snake` | 99 percent | 3 | 104 KB | 18,240 |
| `snake` | 90 percent | 2 | 83 KB | 18,432 |
| `breakout` | all | 27 | 136 KB | 28,281 |
| `breakout` | those the training run reached | 18 | 133 KB | 28,281 |
| `breakout` | 99.9 percent | 9 | 124 KB | 28,285 |
| `breakout` | 99 percent | 6 | 122 KB | 28,819 |
| `breakout` | 90 percent | 3 | 106 KB | 31,119 |

With the groups that hold 99.9 percent of the training run, both games retire what they retire with every group, within a tenth of a percent, in about a tenth less code. With 90 percent, `snake` keeps 63 percent of its code for 1.3 percent more instructions, and `breakout` pays 10 percent more, most of it in the interpreter. What no share removes is the interpreter and the devices, 54 KB.

The interpreter can be smaller. Most templates differ from another only in the registers they name, or in one constant: `LD B, C` and `LD D, E`, `BIT 0, A` and `BIT 5, A`, `RST 0x08` and `RST 0x38`. `addCompact` in `lib/hir/compact.js` groups the 511 templates by **template shape**, a template's body with its registers renamed in the order it first names them and its constants' values hidden, and finds 147 shapes; in no shape do the templates differ in more than one constant. Each shape is one function, which takes its registers' places in `st` as an argument, a byte each, and the constant that differs as another, from tables beside the table of handlers. It is binding time again (Chapter 3), with part of the opcode left dynamic on purpose. The handlers call one copy of the bus instead of each carrying its own, and the table of handlers stays a table: devirtualized, it would be a switch of 256 calls. The whole machine with only this interpreter is 25 KB: 17 KB of handlers, 1 KB of `run` and 6 KB of devices. Alone it retires more than the templates do, 29,819 and 46,461 instructions a frame against 26,480 and 39,730; under the regions it runs only what no block covers, and `snake` retires 18,197 instructions a frame with it and 18,192 with the templates.

What no block covered on `breakout` was its routine in HRAM. The training run records where control arrived in HRAM and the bytes HRAM held, and `gameBlocks(rom, trained, { ram: true })` makes blocks of that code: the specializer, given `codeAt(pc)`, fetches instructions from the recorded bytes, while data read from HRAM stays dynamic. Each such block compares the bytes in HRAM with its own before it runs, and falls back when they differ; the region engine finds such a block through a table of HRAM's 127 addresses. `breakout`'s routine is 4 blocks, and with them its frame costs 22,189 instructions instead of 29,897, with the compact interpreter both times. Everything together, per frame:

| | `snake` | `breakout` |
|---|---|---|
| every group, the compact interpreter, code in HRAM: code | 102 KB | 109 KB |
| instructions a frame | 18,197 | 22,189 |
| the groups that hold 99.9 percent: code | 88 KB | 93 KB |
| instructions a frame | 18,209 | 22,198 |
| and drawing four pixels to a word | 187,896 | 260,883 |

The last configuration retires 4.2 and 3.3 times fewer instructions a frame than Peanut-GB, in 5.0 and 5.3 times its code. Of that code, the handlers, `run` and the devices are 25 KB, 1.4 times Peanut-GB's whole emulator; the rest is the game's own code, compiled.

## 13.7 Toward a reusable API

The chapter's code offers:

- `lib/hir/game.js`: `train(rom, script, frames)`, a training run's entry points, heat and flow; `gameBlocks(rom, trained, { basic })`, the blocks discovery finds from them; `groupsOf(blocks, trained, cap)`, the groups of a region engine; `hottest(groups, trained, share)`, the hottest of them; `keyOf(bank, pc)`; and `train`'s `ramEntries` and `hram` with `gameBlocks`'s `{ ram: true }`, blocks of the code it ran in HRAM, which check their bytes;
- `lib/hir/engines.js`: `regions(rom, blocks, groups, opts)`, the region engine; `successors(blocks)`, each block's known successors; and for every engine, `opts.slice`, a slice of a whole machine's run, `opts.privateAt`, the constant addresses that are plain RAM, and `opts.loop`, a loop of its own around the engine's step;
- `lib/hir/hosted.js`: `hosted(rom, { engine, blocks, groups })`, an engine for a whole machine with its devices in the host; `LOCAL`, WRAM and HRAM;
- `lib/hir/compact.js`: `addCompact(mb)`, the compact interpreter, a handler per shape of template with its registers and constant as arguments; `shapes(prefix)` and `shapeOf(t)`;
- `lib/sem/specialize.js`: `opts.codeAt(pc)`, code outside static memory specialized from the bytes `code.read` gives, its data left dynamic;
- `lib/hir/devices.js`: `machine(rom, { engine, blocks, groups, quiet, lines, dma, compact })`, the whole machine in Host IR; `machineHost(rom, img, { draw, counts })`, its host, which draws and takes the picture; `asm(text)` and `FIELDS`, the abbreviations its text is written in;
- `tools/ppu/spans.js`: `renderer(fn)`, a C renderer of Chapter 12 drawing for another host, with its instructions;
- `tools/hir/machine.js`: `measure(rom)`, this chapter's measurements of one game, each run checked against the full machine; `TRAIN`, the training run's keys.

## Key points

- A game's code is found before it is compiled, from discovery and a training run with other keys than the measured run's; on the book's games recursive descent alone finds every instruction they execute.
- Blocks halve the templates' cost per awake M-cycle on `snake`, and direct jumps take another seventh, in one function that holds every block.
- Regions keep direct jumps within groups of at most 32 blocks, grouped by the training run's heat and flow, and match Chapter 7's one function on `snake` in less code.
- Code a game runs from RAM is found by no analysis of its ROM; compiled from the bytes the training run saw, each block checking them before it runs, `breakout`'s DMA routine stops costing it a quarter of the instructions of a frame it does not draw.
- The PPU's timing, the timer, the interrupts, the joypad, DMA and the cartridge are Host IR too, compiled and counted with the CPU, and both games play frame for frame as the full machine does.
- Written as the full machine writes them, the devices cost three to twelve times what the CPU costs; checking STAT's line only when it can change, a whole line at a step and DMA a word at a time take them from 38 or 43 thousand instructions a frame to 15 or 16 thousand.
- The code grows with the game. An interpreter of 147 handlers, one per shape of template, with the devices takes 25 KB; with the groups that hold 99.9 percent of the training run, `snake` is 88 KB against Peanut-GB's 18 KB, for under a quarter of its instructions.
- With Chapter 12's word renderer, the whole machine retires 3.2 to 4.2 times fewer instructions a frame than Peanut-GB and 4.7 to 6.0 times fewer than gnuboy, and drawing is nine tenths of it.

## Further reading

- Bernard P. Zeigler, Alexandre Muzy and Ernesto Kofman, [Theory of Modeling and Simulation](https://shop.elsevier.com/books/theory-of-modeling-and-simulation/zeigler/978-0-12-813370-5), 3rd edition, Academic Press, 2018: DEVS, whose time-advance function is what `nextEvent` computes.
- Richard E. Hank, Wen-mei W. Hwu and B. Ramakrishna Rau, [Region-Based Compilation: Introduction, Motivation, and Initial Experience](https://doi.org/10.1007/BF02700049), International Journal of Parallel Programming 25(2), 1997: compilation units chosen by profile rather than by function, to bound the passes' work.
- Intel, [Simics User's Guide](https://intel.github.io/simics/docs/simics-user-guide/simulation-performance.html), §4.1.5, "Hypersimulation": an industrial simulator that finds idle loops, busy waits and device polling and produces their effects without running them.
- Vasanth Bala, Evelyn Duesterwald and Sanjeev Banerjia, [Dynamo: A Transparent Dynamic Optimization System](https://doi.org/10.1145/349299.349303), PLDI 2000: fragments chosen by where a run went, the idea `groupsOf` takes ahead of time.
