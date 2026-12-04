# New targets

Every host so far has been a CPU, RV32 or WebAssembly's stack machine, and every translation has been a block of guest instructions. This chapter takes the book's representation to targets of other kinds. WebAssembly as a whole-program host has no goto, so a program's blocks must be arranged as loops and nested blocks. The PPU's work is a picture, which can be computed as many independent pixels. A template can be built as hardware, with a register for each location and logic for each M-cycle. And sometimes the target is the guest program's meaning rather than its instructions: a host function that does what a routine does, or source code that assembles back into the program. Each section asks what the specification already provides for its target and checks the result against the machine. Of the three threads of §P.3, the chapter advances representation, by taking it to new hosts, and observation, since two of its targets, the picture from the trace (§8.3) and the host function (§8.5), change what an engine does inside and are judged by what stays visible outside.

## 8.1 One translation per content

The JIT of Chapter 6 and the recompiler of Chapter 7 key a translation by bank and address. The code of a translation made from a residual program, as Chapter 7's are, depends only on that program, and two blocks with the same residual program can share it. (Chapter 6's second tier copies a stencil per instruction from the bytes (§6.3) and makes no residual program.) A **content-addressed cache** keys each entry by a hash of what it was made from, so that equal content finds the same entry wherever, and whenever, it occurs, as Venti stores disk blocks under a hash of their contents ([Quinlan and Dorward, 2002](https://www.usenix.org/conference/fast-02/venti-new-approach-archival-data-storage)). `contentKey(blk)` in `lib/targets/cas.js` hashes a block's residual program, dead code removed, with 64-bit FNV-1a ([RFC 9923](https://www.rfc-editor.org/rfc/rfc9923)). The specializer numbers its temporaries in the order it defines them, so equal programs have equal text.

Only the code is shared. A translation's entry guard (§7.5) and its links to other blocks (§6.4, §7.5) depend on where it runs. `sieve`'s and `cold`'s blocks at 0x015D have the same residual program, but with known registers one is guarded on A, D, E and SP and the other on SP alone. `banks`'s blocks at 0x4005 have the same residual program in banks 1, 2 and 3, and each must jump on to its own bank's blocks. So the cache keeps guards and links under bank and address, and finding a translation from PC still goes through that table. The key also exists only after the specializer has run, so what sharing saves is the lowering and compiling that follow it.

Chapter 7 recompiled `disc` and five variants for differential testing (§7.8). Keyed by address, with a cache for each program, the six programs make 212 translations. One cache shared by all six makes 74 if it is keyed by bank, address and the instructions' bytes, because a variant's code is `disc`'s wherever its round count and arguments leave it unchanged. Keyed by content, it makes 68. Five of the six it saves are a `RET` or a `JP HL` at an address that moved: they name no address, so their residual programs are equal. The sixth is a block whose bytes differ only in a value it overwrites before reading it, so that its residual program never contains it.

Keyed by content, the variants add 11, 11, 7, 3 and 1 translations to `disc`'s 35. The two with one argument byte and with three add 11 each, because every address after the arguments moves, and the residual programs name those addresses as constants. The two with other argument bytes add 7 and 3: the round count's compare, and the blocks discovery decodes from those bytes (§7.8). The last, with 255 rounds and one argument, finds everything but its round count's compare already made by the first. Chapter 2's three programs share their setup code. Keyed by address they make 98 translations, shared and keyed by bytes 66, and keyed by content 63.

A content-addressed cache would also change what invalidation means (§6.5): a page rewritten to code it held before would find its old translation under the old key. This book's specializer makes no residual program for code in RAM (§3.4), so the case does not arise here, and `smc` would gain nothing in any case, since it writes a new value into its routine each round.

## 8.2 Structured control flow

WebAssembly has no goto. A function's control flow is written with `block`, `loop` and `if`, which nest. Each opens one frame, an `if`'s two arms sharing one, and `br n` names the n-th enclosing frame, the innermost being 0: it leaves a `block` or an `if`, or starts a `loop` again. `br_table` chooses among several frames by an index. Chapter 5 compiled one block at a time into WebAssembly (§5.6). A whole program in one function, as Chapter 7's direct jumps put it in C (§7.5), needs its graph of blocks arranged in that form. **Structured control flow** is control flow written only with nested constructs of this kind.

A graph can be arranged so without copying code or adding control state of its own if it is reducible. Its loops must be entered only at their header, a node that dominates every node of the loop. Formally, every edge that goes back in a depth-first order must go to a node that dominates its source. A graph in which some cycle can be entered at two places is **irreducible control flow**. **Control-flow structuring** turns a reducible graph into nested constructs. `structure(g)` in `lib/targets/structure.js` follows Ramsey's translation ([Ramsey, 2022](https://doi.org/10.1145/3547621)). It walks the dominator tree. A node that a back edge enters becomes a `loop`. A node that two forward edges enter gets a `block` that ends just before it, so that its predecessors reach it with `br`. Every other node is placed in the code of its only predecessor, inside the arm of the `if` that chooses it.

The graph here has a root, the dispatcher. It has an edge to every block that control can reach without a constant address: the program's entry, and each block that starts where a call returns to. Every exit whose address is not a constant goes to the dispatcher. The dispatcher is a `loop` around everything. Inside it, one `block` for each block it can enter is nested around a `br_table` on PC, and each entry's code follows the end of its `block`. The table's default is the fallback, which interprets one instruction, as Chapter 7's does (§7.6), and starts the dispatcher again. An edge that would make the graph irreducible goes through the dispatcher too, and the dispatcher then gets an edge to its target.

`crc` (§3.1, `lib/gb/bench.js`) shows the result. Its loop is two loops, one over the bytes and one over each byte's bits:

```
byte:
  ld a, [hl+]
  xor d
  ld d, a
  ld b, 8
bit:
  sla e
  rl d
  jr nc, nox
  ld a, d
  xor $10
  ld d, a
  ld a, e
  xor $21
  ld e, a
nox:
  dec b
  jr nz, bit
  ld a, h
  cp $20
  jr nz, byte
```

With blocks that end at every leader (§7.5), `show(prog)` prints its structured program in WebAssembly's text form. Each `call $block` runs one block and keeps the PC it leaves at, which the `if`s after it test:

```
loop ;; the dispatcher
  block ;; the fallback follows
    block ;; entry 0x0100 follows
      br_table 0 1 ;; on PC
    end
    call $block ;; 0x0100
    call $block ;; start
    call $block ;; 0x0151
    loop ;; byte
      call $block ;; byte
      loop ;; bit
        block ;; nox follows
          call $block ;; bit
          if ;; PC = 0x016D
            br 1 ;; nox
          else
            call $block ;; 0x0165
            br 1 ;; nox
          end
        end
        call $block ;; nox
        if ;; PC = 0x015F
          br 1 ;; bit
        else
          call $block ;; 0x0170
          if ;; PC = 0x015A
            br 3 ;; byte
          else
            call $block ;; 0x0175
            br 5 ;; the dispatcher
          end
        end
      end
    end
  end
  call $interpret
  br 0 ;; the dispatcher
end
```

`nox` is entered from two places, so it gets a `block` that ends just before it. Both arms of the test after `bit` reach it with `br 1`, past the `if`'s frame. The jump back to `byte` is `br 3`, past two `if`s and the `bit` loop. The block at 0x0175, which stores the CRC and halts, names no constant successor, so after it the program returns to the dispatcher, five frames out.

Three checks back the translation. `verify(prog, g)` resolves every `br`, and every arm of the `br_table`, by WebAssembly's frame rules without running anything, and checks that each reaches the block its edge names, whether a run takes it or not. `walk(prog, g, m)` runs the program by the same rules beside the machine, which runs each block, and checks at each block that the machine is there. `encode(prog, keys)` in `lib/targets/wasm.js` writes the program as a WebAssembly module, byte by byte, and Node's WebAssembly engine validates it and runs it. Its imports run each block, find the dispatcher's index for PC, and interpret one instruction. For `sieve`, `crc`, `banks`, `cold` and `disc`, each with both kinds of block, all three checks pass, and every run ends with the machine's state and M-cycles. The static check is the one that settles the indices. Changing any single index of the ten programs by one, 1,860 changes in all, makes it fail every time. Of `crc`'s 40 such changes, WebAssembly's validator accepts all 40, since each still names an enclosing frame, and running the module catches 26; the rest change branches the run does not take.

Only the control flow is WebAssembly here. Each block's code is still the JavaScript function of Chapter 3, called from the module, so the module's speed would not measure a translator that lowered the code as well. This section counts transitions between blocks, not host instructions.

The blocks of Chapter 7 make irreducible graphs for `sieve`, `crc` and `banks`, with 3, 4 and 6 irreducible edges. The specializer follows a jump to a known address and goes on through the code there (§3.3). So the block that starts at `crc`'s `byte` runs on through the first pass of the bit loop, up to its `JR NC`, and leaves at the XOR or at `nox`: it enters the bit loop at two places that are not its header. 32,831 of `crc`'s 69,629 transitions between blocks then go through the dispatcher. Blocks that end at every leader, made by `blocksOf(rom, disc, { basic: true })`, make reducible graphs for all five programs. `crc` then runs 90,012 blocks, 29 percent more, and none of its transitions goes through the dispatcher. `cold`'s and `disc`'s graphs are reducible with either kind of block. Their dispatcher is reached by returns and computed jumps: 6,648 times in `cold` with either kind, and 639 and 640 times in `disc`, whose fallback also interprets 192 instructions where the dispatcher has no block to enter (§7.6), three in each of its 64 rounds.

<!-- fig: 08-structure -->

**Figure 8.1.** How each block of a run reaches the next, when the program's blocks are arranged as structured control flow (`lib/targets/structure.js`, run beside the machine). Top bar of each pair: Chapter 7's blocks, which follow jumps through other blocks' code; bottom bar: blocks that end at every leader. Each bar splits the transitions, as the legend shows, into those that fall into code placed after the block, those that take a `br`, and those that go through the dispatcher, in red. In `sieve`, `crc` and `banks`, long blocks enter loops at their middle, and those edges go through the dispatcher. The rest of the dispatcher's share, all of it in `cold` and `disc`, is returns and computed jumps.

Which costs less, `crc`'s 32,831 dispatches or its 20,382 more blocks, depends on what a dispatch costs on the host, and this section does not measure it. The choice of block is a choice about the host all the same. Long blocks save transitions on a host with goto. On a host without it, they make loops with two entries, which go through the dispatcher unless the translator copies code until each loop has one entry. The guest programs' own graphs, at the level of instructions, are reducible: their assembly is written with loops entered at the top.

## 8.3 Pixels in parallel

Chapter 2's PPU draws pixel x of line y at dot 80 + x of that line, with the video registers as they are at that dot (§2.1). The frame-exact engine of §2.5 draws a whole frame at VBlank from the registers as they are then, and loses every change made during the frame. Neither engine is needed to get the picture right. The timed trace records every write to the video registers and to video RAM with its T-cycle (§2.3), and a T-cycle is a dot. So each pixel is a function of its coordinates and the trace: find the frame's first dot, 144 lines of 456 dots before the frame's VBlank request in the trace, add y × 456 + 80 + x, and read each register's last write at or before that dot. **Data-parallel lowering** turns a computation into the same function applied independently to every element of a collection, here the 23,040 pixels of a frame, which a GPU or a vector unit, running many copies of one function at once, can compute together. `frame(trace, k)` in `lib/targets/pixels.js` maps `pixel(log, vram, T0, x, y)` over the frame. It finds the value of each of the four registers the pixel reads, LCDC, SCY, SCX and BGP, by binary search in the list of that register's writes.

For `still`, `wave` and `split`, the fourth frame computed this way equals the cycle-exact PPU's, pixel for pixel. Reading all registers at the frame's VBlank instead reproduces the frame-exact engine's picture, flat `wave` included. `wave` writes SCX 144 times during the frame and `split` writes BGP twice in the middle of a line. The picture needs no PPU that draws while the CPU runs. The frame-exact engine, which draws nothing until VBlank, produces the same timed trace as the cycle-exact engine, entry for entry, because no program can read a pixel back. Drawing that trace's frame gives the cycle-exact picture in one pass per frame, after the CPU has run, as §2.5's engine draws, but with every write in the right place. The pass's 23,040 pixels are independent, so a data-parallel host could compute them at once. This book builds no such host. Computed one pixel at a time in JavaScript, as here, each pixel does the work the frame-exact engine's draw does for it, and up to four binary searches besides.

<!-- fig: 08-pixels -->

**Figure 8.2.** The fourth frame of `wave`, computed pixel by pixel from the timed trace (`lib/targets/pixels.js`), and, on the right, the value of SCX each line reads, from the trace's 144 writes during the frame. The picture equals the cycle-exact PPU's.

> **Try it.** Open [pixels from the trace](lab:sketch?id=08-targets/pixels&program=split&level=cycle-exact&line=48) and move to line 48 of `split`. The palette changes at the dot where the store happened. Switch the level to frame-exact: every pixel then reads the registers at VBlank, and the change is gone.

The function has two limits. It assumes video RAM does not change while the frame is drawn, which holds for these programs and is checked. A program that writes tiles during a frame would need the same lookup for video RAM. It also assumes the model's fixed timing, in which the pixel at x is drawn at dot 80 + x. On the hardware, sprites and scrolling stall the pixel pipeline (§2.1), so the dot at which a pixel is drawn depends on the line's contents. A longer mode 3 also moves the start of HBlank and its STAT interrupt, so on the hardware the CPU's trace itself depends on each line's contents. An engine would have to compute each line's length while the CPU runs, and only the pixels could wait.

## 8.4 A schedule for hardware

A template can be built as a circuit instead of compiled for a CPU. **High-level synthesis** is producing a register-transfer description of hardware from a description of behaviour. It schedules each operation in a clock cycle, allocates functional units such as adders, and binds operations to them ([Coussy et al., 2009](https://doi.org/10.1109/MDT.2009.69)). A **register-transfer level** description gives, for each cycle, the values held in registers at its start, the logic that computes from them, and the values written into registers at its end.

Part of the template is already scheduled. Its events say in which M-cycle each bus access happens (§1.4): the opcode fetch in cycle 0, and each later access or tick in the next cycle. `lower(tpl)` in `lib/targets/rtl.js` makes the rest explicit, with one clock cycle per M-cycle. Every location is a register, written at the end of a cycle, and a statement after event k computes in cycle k from the registers and that cycle's bus read. A value computed in one cycle and read in a later one needs a **pipeline register** to hold it across the cycle's end. An `if` whose arms contain no event becomes **multiplexers**, each of which passes one of two values on, chosen by a third. An `if` whose arms do contain an event becomes a choice of the next cycle's state. Each template thus becomes a small **finite-state machine**: a set of states, here one per cycle, with a rule that chooses each next state. `INC [HL]`'s is:

```
state 0
  rd1 = read pc0
state 1
  w4:16 = concat(H, L)
  rd5 = read w4
  w6:8 = add(rd5, 0x1)
state 2
  w9:16 = concat(H, L)
  w10:1 = eq(w6, 0x0)
  w11:4 = slice[0+4](rd5)
  w12:1 = eq(w11, 0xF)
  write w9, w6
  FZ <= w10
  FN <= 0x0
  FH <= w12
```

Each `w` is a wire, a value computed within the cycle, with its width in bits after the colon. `rd5 = read w4` is the bus read at the address on wire w4, `slice[0+4](v)` is the low four bits of v, and `FZ <= w10` writes register FZ at the end of the cycle. That is `INC [HL]`: the opcode in cycle 0, the load in cycle 1 with the increment after it, and the store in cycle 2, with the flags written at its end. The loaded byte and its increment cross from cycle 1 to cycle 2 in 16 bits of pipeline register, because the specification computes the flags after the store. Moved before it, the flags would be written at the end of cycle 1, and only the increment, 8 bits, would cross. Chapter 1 fixed the cycle of each bus access. The cycle of every other operation is where its statement stands, and choosing it against a cost, which is the scheduler's work in high-level synthesis, is not done here.

`simulate(rtl, st, pc0, mem)` runs the machine cycle by cycle: wires in order, the bus access, and then every register write of the cycle at once. For each of the 511 templates, on 200 states and memories, it ends in the template's state and makes the same bus accesses in the same M-cycles, 102,200 cases in all. Half the states are random. In the other half each location is 0, 1 or its largest value, so that 16-bit increments carry into their high byte. The comparison catches a multiplexer with its arms swapped, and every register write left out of a state but ten. Those ten write a location's own value: the seven `LD r, r` loads of a register into itself, A in `AND A, A` and `OR A, A`, and the carry in `SBC A, A`. No run can tell them apart.

Across the instruction set the machines have 1,032 states, one per M-cycle of each template's longest path, and 16 machines choose between two next states: the conditional jumps, calls and returns. No template needs more than 16 bits of pipeline register. No state computes more than four additions, which `ADC` and `SBC` reach with their 9-bit sum and 5-bit half-carry sum. When the operand is fetched in the same cycle, its address, `add(pc0, 0x1)`, is a fifth. The additions are from 5 to 17 bits wide, so five adders of 17 bits would serve every state. That bounds the adders of a datapath shared by the 511 machines, the units and wires every instruction's machine would use, and no more. Binding each addition to an adder, the multiplexers in front of the adders, PC's increment, which the step makes before the body runs (§1.3), and the decoder that chooses among the 511 machines are not built here. Nor is anything written in a hardware description language or synthesized.

## 8.5 High-level emulation

Every engine so far executes the guest's instructions, or code translated from them. **High-level emulation** replaces a piece of guest code with a host function that has the same effect, computed however the host likes, as GameCube emulators replace the audio processor's program with their own code ([Bourdon, 2012](https://delroth.net/posts/emulating-gamecube-audio-dolphin/)). Whether that is allowed depends on what can see the difference. An engine is an **observational refinement** of the machine for an observer if everything that observer can see of the engine's run, the machine's run could also show ([Filipović et al., 2010](https://doi.org/10.1016/j.tcs.2010.09.021)). Chapter 1's accuracy levels are observers of this kind (§1.5). A host call breaks §1.5's simulation relation at every instruction boundary inside the routine, since the engine never stops there; observational refinement, which compares only what the observer sees, is what is left to check.

`crc`'s loop, from `byte` to the `JR NZ` that closes it (§8.2), computes the CRC of the bytes from HL to 0x1FFF into DE. `crcHost` in `lib/targets/hle.js` computes the same final registers and flags, and returns the loop's M-cycles too. It runs only if HL is below 0x2000, so that every byte it reads is in ROM bank 0, and `withHLE` calls it only at an instruction boundary where no interrupt is due and EI's delay is not pending. Each pass of the bit loop takes M-cycles that depend only on whether the bit shifted out was 1. The cost of each instruction on each path is read from its template, `S.timing`, not written by hand. With it, the machine runs 11 instructions and one host call instead of 290,203 instructions, and ends with the same state, memory and M-cycles. In C, inside Chapter 7's emitted program, the host function uses two tables indexed by the CRC's high byte XOR the next data byte: one for the change to the CRC, and one for the M-cycles of that byte's eight passes of the bit loop, since every bit they shift out comes from that index. The C function takes no budget: `crc` runs with interrupts off. The run then costs 73,977 host instructions, 0.14 per M-cycle, against 4.65 for the emitted program alone with direct jumps and known registers (§7.5), and gives the machine's result and M-cycles.

`crc` runs with interrupts off. `crcirq` (`lib/gb/crcirq.js`) is `crc` with the VBlank interrupt on and a handler that counts frames in 0xC002. On the machine, the handler counts 30 frames while the CRC is computed: 29 VBlank requests, and the request already pending at reset. Three host functions show what an observer can see. A machine step is an instruction, an interrupt dispatch or a host call:

| Host function | Host calls | Machine steps | M-cycles | Frames counted | Timed trace |
|---|---|---|---|---|---|
| none: the machine | 0 | 290,449 | 520,372 | 30 | 29 VBlank requests |
| exact M-cycles, within the probe | 30 | 2,304 | 520,372 | 30 | the machine's |
| exact M-cycles, ignoring the probe | 1 | 34 | 519,560 | 2 | the machine's |
| no M-cycles | 32 | 57 | 68 | 1 | different |

The first function is told how many M-cycles remain before the next device event, the probe of §3.5, and stops after the last whole pass of the byte loop that fits, leaving the state the guest has at `byte`. The machine then steps through the event as it would, so the run is the machine's, observed in any way: state, memory, M-cycles and trace. The second computes the whole CRC at once. The PPU still requests each VBlank at its dot, so the trace of requests is the machine's. But the requests made during the host call are taken as one, the handler counts 2 frames instead of 30, and an observer that reads 0xC002 sees it. The run is 812 M-cycles shorter: the 28 runs of the handler it skipped, at 29 M-cycles each with the interrupt's dispatch. The third takes no time, so the program ends 520,304 M-cycles early, and every observer that can count time sees it. High-level emulation is safe where the observer cannot see inside the routine. The routine must make no access a device can see, no interrupt may fall inside a host call, and the call must take the guest's time.

## 8.6 From a ROM back to source

The last target is source code. A **matching disassembly** is assembly source that assembles to the original bytes, as the pret projects build the original Game Boy ROMs from theirs, checked by hash ([pret/pokered](https://github.com/pret/pokered)). A **matching decompilation** does the same with C and the original compiler ([n64decomp/perfect_dark](https://github.com/n64decomp/perfect_dark)). Matching alone is easy: any byte can be written as `db`. What makes a disassembly source is that it can be changed. Insert one byte early in the program, and every address after it moves, so every number that is an address must have become a name. Deciding which numbers are addresses, and of what, is **type recovery** ([Lee, Avgerinos and Brumley, 2011](https://www.ndss-symposium.org/wp-content/uploads/2017/09/lee.pdf)).

`typeFacts(rom, res, { run })` in `lib/targets/recover.js` collects that evidence for `disc`, from `res`, the result of Chapter 7's discovery, and `disassemble(rom, res, facts, { shift })` writes source for the book's assembler. Each instruction discovery found is written as an instruction, and everything else as data. The second of two overlapping instructions becomes a name for an address inside the first, `L_01AA + 1`. Every fact set below assembles to `disc`'s 65,536 bytes exactly. The test is to assemble again with one `NOP` inserted at 0x0150 and run the program. Only bank 0's addresses move, and its last run of zeros is one byte shorter, so the ROM keeps its size:

| Facts used | Source lines | Sum at 0xC000 |
|---|---|---|
| jump and call operands | 113 | never halts |
| and words a resolved jump table holds, and an immediate that a load reads through | 121 | 22,240 |
| and what a run shows: where `JP HL` went, and code found from there | 125 | 24,256, as `disc` |

With control-flow operands alone, the jump table still holds the old addresses, and the program never halts. The analysis of Chapter 7 knows more. The four words at 0x0177 are read by the loads that feed `JP HL`, and their values are that jump's targets, so they are addresses of code. `typeFacts` also follows the value of each `LD BC`, `LD DE` and `LD HL` with an immediate through the instructions discovery found, into every register computed from it. If the value reaches the address of a load, the immediate is the address of data. `LD HL, $0177` is followed by `ADD HL, DE` and then `LD A, [HL+]`, so it is named. The operand of a load from a constant address in ROM, `LD A, [n16]`, is named too, though `disc` has none. With both kinds of fact, the program halts but computes 22,240. The routine reached through RAM is still data to the analysis, and `LD HL, $01EB` still a number. A run shows where `JP HL` at 0x01E0 went. Discovery from there, Chapter 7's hybrid pass (§7.6), decodes the routine, so its call is renamed, and the immediate equal to that target becomes a name. The shifted program then computes `disc`'s sum. Each fact came from a place: the instruction set, the analysis, or a run. A fact the analysis cannot derive, because the value passes through RAM, had to come from running the program, and holds only for the paths that run took.

Two small programs in `lib/gb/typed.js` test the data rules. Each has a byte, 0x42, at `table`, 0x0200, that only an address finds. `count` reads it through `LD HL, table`, and also loads 0x0200 into BC as a loop count. A rule that named every immediate equal to an address some load reads would rename the count as well, and the shifted program would count once more, ending with 0x0243 instead of 0x0242. Following the value names HL's immediate alone. `absload` reads `table` with `LD A, [n16]`. Without the rule for that load, its shifted program reads the byte before the table, 0. With both rules, both programs compute their sums after the shift.

## 8.7 Toward a reusable API

- `contentKey(blk)` and `share(lists)` in `lib/targets/cas.js`: a translation's key from its residual program, and how many translations a cache makes across programs, keyed by address, by bytes or by content.
- `graph(blocks, entries)`, `entriesOf(disc, blocks, controlOf)`, `classify(g)`, `structure(g)`, `verify(prog, g)`, `show(prog, { names })` and `walk(prog, g, m)` in `lib/targets/structure.js`; `encode(prog, keys)` and `run(s, g, m)` in `lib/targets/wasm.js`, the same program as a WebAssembly module; `blocksOf(rom, disc, { known, basic, stops })` in `tools/host/static.js` (§7.9) also ends blocks at every leader, or at given addresses.
- `videoLog(trace)`, `at(list, T, init)`, `pixel(log, vram, T0, x, y)` and `frame(trace, k, { at })` in `lib/targets/pixels.js`: a frame as a function of the timed trace.
- `lower(tpl)`, `simulate(rtl, st, pc0, mem)`, `resources(rtl)` and `show(rtl)` in `lib/targets/rtl.js`: each template as a register-transfer machine.
- `loopOf`, `costs`, `crcHost`, `withHLE(m, entry, fn, { probe, cycles })` and `hleC` in `lib/targets/hle.js`; `hleProgram(rom, labels)` in `tools/host/targets.js`, which writes `checks/out/targets.json`.
- `typeFacts(rom, res, { run })` and `disassemble(rom, res, facts, { shift, use })` in `lib/targets/recover.js`; the test programs `typed.count` and `typed.absload` in `lib/gb/typed.js`.

## Key points

- A translation's code, keyed by a hash of its residual program, is shared wherever the same program occurs; its guard and its links stay keyed by bank and address. `disc` and five variants need 68 translations instead of 212, and 74 if keyed by bytes.
- WebAssembly expresses only reducible control flow directly; other edges go through a dispatcher. Ramsey's translation, checked by resolving every `br` and by running the programs as WebAssembly modules, arranges all five programs. Blocks that follow jumps through other blocks' code enter loops at their middle; blocks cut at every leader are reducible, and run 29 percent more often in `crc`.
- Every pixel is a function of its coordinates and the timed trace. Computed pixel by pixel from the frame-exact engine's trace, the frame is the cycle-exact picture for all three of Chapter 2's programs, and its pixels are independent, as a data-parallel host needs.
- Each template's bus accesses are already scheduled. Made explicit as registers and per-cycle logic, the 511 templates become machines with 1,032 states, checked against the templates in 102,200 cases. They need at most five adders of 17 bits, and, with their statements in the specification's order, 16 bits of pipeline register.
- A host function can replace a routine when its inputs are checked, it makes no access a device can see, it takes the routine's M-cycles, and it stops before the next device event. `crc` then costs 0.14 host instructions per M-cycle in all; a function that ignores either of the last two rules changes what the program shows.
- A matching disassembly is easy; one that survives an inserted byte needs every address recovered as a name. The ROM, the analysis and a run each supply some of those facts, and `disc` needs all three.

## Further reading

- Sean Quinlan and Sean Dorward, "[Venti: a new approach to archival storage](https://www.usenix.org/conference/fast-02/venti-new-approach-archival-data-storage)", FAST 2002: storage keyed by a hash of each block's contents.
- Glenn Fowler, Landon Curt Noll, Kiem-Phong Vo, Donald Eastlake and Tony Hansen, "[The FNV Non-Cryptographic Hash Algorithm](https://www.rfc-editor.org/rfc/rfc9923)", RFC 9923, 2026: the hash `contentKey` uses.
- Norman Ramsey, "[Beyond Relooper: Recursive Translation of Unstructured Control Flow to Structured Control Flow](https://doi.org/10.1145/3547621)", ICFP 2022: the translation `structure` follows.
- Philippe Coussy, Daniel Gajski, Michael Meredith and Andres Takach, "[An Introduction to High-Level Synthesis](https://doi.org/10.1109/MDT.2009.69)", IEEE Design & Test 2009: scheduling, allocation and binding.
- Pierre Bourdon, "[Emulating the Gamecube audio processing in Dolphin](https://delroth.net/posts/emulating-gamecube-audio-dolphin/)", 2012: high-level emulation of a coprocessor's program, and what its timing got wrong.
- Ivana Filipović, Peter O'Hearn, Noam Rinetzky and Hongseok Yang, "[Abstraction for concurrent objects](https://doi.org/10.1016/j.tcs.2010.09.021)", Theoretical Computer Science 2010: observational refinement defined.
- JongHyup Lee, Thanassis Avgerinos and David Brumley, "[TIE: Principled Reverse Engineering of Types in Binary Programs](https://www.ndss-symposium.org/wp-content/uploads/2017/09/lee.pdf)", NDSS 2011.
- [pret/pokered](https://github.com/pret/pokered): a disassembly of a Game Boy game that builds the original ROM; and [n64decomp/perfect_dark](https://github.com/n64decomp/perfect_dark), a matching decompilation in C.
