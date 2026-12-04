# The RV32 backend

Chapter 10 ended with Host IR that is as good as the book's passes make it. This chapter turns it into RV32 machine code: instruction selection, an estimate of how often each block runs, register allocation, clean-up and emission, each written for the book in `lib/hir/rv32/`, with nothing from outside the book between the IR and the bytes. It describes each step in enough detail to rebuild it, measures what each part is worth by taking it away, and counts where the retired instructions go, kind by kind, against clang compiling exactly the same IR. It ends by running the book's two games through the compiled engine, with the full machine's devices around it. Of the three threads of §P.3, the chapter advances representation one level down: the machine instructions are themselves an IR, with virtual registers, until the allocator gives them registers.

## 11.1 Machine instructions

`compile(m)` in `lib/hir/rv32/index.js` takes a module through these steps for each function: `select` turns it into machine instructions over virtual registers, `dead` removes what nothing reads, `allocate` gives the registers, `reuse`, `thread`, `layout` and `thread` again clean up and order the blocks, and at the end `emit` lays out every function and encodes the image. The functions are compiled callees first, so that each call knows which registers its callee writes (§11.6). The image has the form clang's images have, text from address 0 and data from 0x100000 laid out as `layout(m)` lays them out for the evaluator, so that the interpreter of §P.5 runs and counts it exactly as it runs clang's.

A machine instruction is an object `{ op, rd, rs1, rs2, imm }`. `op` is one of the RV32IM instructions that `isa.js` encodes, or one of a few pseudo-instructions that later steps expand:

| Pseudo-instruction | Meaning | Becomes |
|---|---|---|
| `li rd, k` | a constant | `addi`, or `lui` and `addi`, or `lui` alone |
| `la rd, sym` | an address known only after layout: a function or a jump table | `lui` and `addi` |
| `lahi rd, sym` | the upper 20 bits of such an address, for a load that adds the lower 12 itself (`lw rd, rs, 0, sym`) | `lui` |
| `mv rd, rs` | a copy | `addi rd, rs, 0` |
| `pcopy [[d, s], ...]` | a parallel copy | moves, in the allocator |
| `call f`, `callr rs` | a call, its arguments already in a0 to a7 | `jal ra`, `jalr ra` |
| `bcc cc rs1 rs2 L` | a conditional branch to block L, with the Host IR's hint if it had one | a branch, or the opposite branch over `jal` |
| `j L` | a jump to block L | `jal zero`, or nothing |
| `jr rs [L...]` | a jump through a jump table to one of the blocks L | `jalr zero` |
| `ret` | return | the epilogue and `jalr zero, ra` |

Registers below 100 are physical, by their RV32 numbers. Each Host IR value v is virtual register 100 + v, and selection makes more as it needs them. Physical registers appear before allocation only where the calling convention fixes them: arguments in a0 to a7, the result in a0, and `zero`. For `run` of the direct-jump engine on `crc`, selection makes 12,216 machine instructions, `dead` leaves 12,213, allocation makes 23,328 of them, and `thread` leaves 23,044 in 2,732 blocks, counting each pseudo-instruction once. Nearly all of them are the interpreter that Chapter 10's passes copied into the fallback (§10.3).

## 11.2 Instruction selection

`select(f, { layout })` in `select.js` visits the blocks in order and turns each instruction into one or a few machine instructions. Most operations are one: `add` is `add`, `load.u8` is `lbu`, `shru` is `srl`. The choices it makes are these.

- A constant operand that fits a signed 12-bit immediate is folded into the instruction that uses it: `addi`, `andi`, `ori`, `xori`, `slti`, `sltiu`, the shifts by a constant, and `sub` of a constant as `addi` of its negation. A constant first operand of a commutative operation is folded the same way. This is the one choice of tiles the selector makes on its own (§5.5); the constant's own `li` is still emitted, and the clean-up removes it if nothing else reads it (§11.8).
- A value known before the program runs, a constant, a global's address from `layout`, or a sum of two such, is one `li`, whatever operation made it.
- A load or store whose offset fits 12 bits uses it as the instruction's offset. At a known address it is `lui` of the address's upper part and the access with the lower part as its offset, and accesses near each other in one block share the `lui`. At `add x, K` with K plus the offset small enough, it uses x with that offset. A stored 0 comes from `zero`.
- RV32 compares only by `slt` and `sltu`. `ltu` and `lts` are one instruction; `leu` and `les` are the swapped comparison and `xori` 1; `eq` and `ne` are `xor` with the other operand, or the operand itself when that is 0, followed by `sltiu` 1 or `sltu` from zero.
- A comparison whose only use is a `br` is not computed: the branch compares its operands, `beq`, `bne`, `bltu` or `blt`, and `bgeu` or `bge` with the operands swapped for `leu` and `les`. The comparison may be in an earlier block, as branch splitting leaves it (§10.8); its operands are values that reach the branch as they reached the comparison. The branch keeps the Host IR's hint, `!likely` or `!unlikely`.
- `select c, a, b` is `b xor ((a xor b) and -(c != 0))`, five instructions and no branch, or four when `c` is known to be 0 or 1 (§10.4). `sext8` and `sext16` shift left and then arithmetically right.
- A `switch` becomes a jump table when it has at least four keys and its range is at most 8,192 and at most 64 times the number of keys. The index is the value less the lowest key, or the value itself when that key is 0. An unsigned test sends an index past the last key to the default, unless the value's bound (§10.4) says it cannot be past it: a switch on an opcode over all 256 keys has no test. The table's address is a `lahi` and the load of the target adds the lower part: `slli`, `lui`, `add`, `lw`, `jr`. A switch with sparser keys becomes a binary search of compares, testing up to three keys in a row at the leaves.
- A call moves its arguments into a0 to a7 by one parallel copy, so that an argument already in an argument register is not overwritten before it is read, and copies the result out of a0. The function's own parameters arrive the same way, by a parallel copy from a0 to a7 at the entry.
- An edge's arguments become a parallel copy to the target's parameters. An edge from a block with one successor puts the copy at the end of the block; an edge from a block with several gets a block of its own for the copy, so that each path copies only its own arguments.

Each machine block remembers the Host IR block it was made for, and an edge's block the edge's target, so that a profile's counts (§11.5) find their blocks. Selection is the only step that knows Host IR. After it, the backend sees machine instructions over registers, and every later step is the same whatever engine the module came from.

## 11.3 Liveness and intervals

`allocate(mf)` in `regalloc.js` numbers the instructions of a function in block order, and gives each instruction two positions: its uses at 2n and its definitions at 2n + 1, so that a register read by an instruction and one written by it are not live at the same position. Liveness over the blocks comes from the framework's solver (§10.2), with each block's uses and definitions of virtual registers.

Each virtual register gets an interval: a list of ranges of positions where it is live, with holes where it is not. The ranges are built backwards over each block, starting from what is live out of it; a use extends a range back to the start of the block or to the definition, and a definition ends it. This is the interval of Wimmer and Mössenböck's linear scan ([Wimmer and Mössenböck, 2005](https://doi.org/10.1145/1064979.1064998)); the original algorithm of Poletto and Sarkar gave each register one range from its first position to its last ([Poletto and Sarkar, 1999](https://doi.org/10.1145/330249.330250)). The holes matter here because the engines lay out hundreds of guest blocks in one function: a value live in a guest block near the top and another near the bottom would occupy its register through every block between them, and two such values could never share one.

## 11.4 Coalescing

Every block parameter costs a copy on each edge that enters its block, unless the argument and the parameter end up in the same register. Before any register is assigned, the allocator joins the two sides of each copy in a parallel copy into one interval, when their intervals do not meet. Copies in deeper loops are joined first, ten times as important per loop level, since they run more often. The joined interval takes one register, or one stack slot, and the copy between its two halves disappears when the parallel copy is resolved.

This is aggressive coalescing, limited only by interference, and it matters most on the loops' back edges. Before it, the guest's registers rotated through a temporary register at the end of each trip around the direct-jump engine's loop, because each guest register's value arrived in one register and the loop's parameter for it had been given another.

## 11.5 How often each block runs

The allocator spends registers where they are used most, and the block layout lets the likely path fall through; both need to know how often each block runs. `frequencies(mf)` in `freq.js` estimates it without running anything. The entry runs once. Each conditional branch splits its block's frequency between its two targets: by the hint when the Host IR gave one, 15/16 and 1/16; else, for an edge that leaves the innermost loop the block is in against one that stays, 1/8 and 7/8; else by the comparison, as LLVM's static heuristics do, `beq` taken 3/8 of the time and `bne` 5/8, any other half. A jump table splits evenly among its targets. Blocks are visited in reverse postorder, summing what flows in on every edge that is not a back edge, and a loop's header runs ten times what enters it, so that a block in two nested loops weighs about a hundred times one outside them when nothing else is known.

The allocator does not trust these guesses fully. A block weighs ten times per loop level, times its estimated share of its loop's trips, but never less than a quarter of the loop's weight: the estimate decides between the paths of one loop, and is not allowed to make a path of the loop nearly free. The quarter applies to what is left of the loop's weight once the guesses are set aside, and a jump table still splits that evenly. Without that last rule, every one of the templates' 256 inlined handlers weighed a quarter of the loop, and the guest's registers, used in hundreds of handlers, took every register from `T` and the horizon, which the dispatch uses on every trip.

The engines' hints carry most of the estimate's knowledge. The probe's stop is unlikely, the dispatcher's halt test likely to go on, a busy block's jump to the fallback unlikely, a device access in `rd` and `wr` unlikely, and so is the CB prefix. The C printer passes the same hints to clang as `__builtin_expect`, so both compilers see them.

A **profile** replaces the guesses with counts. The evaluator, given `{ count: true }`, counts how often each block ran and each edge was taken, and `compile(m, { profile })` takes those counts. A machine block made for a Host IR block runs as often as that block, and an edge's own block as often as the edge; a block selection made inside one, such as a jump table's second half or a binary search's step, runs as often as what flows into it; a branch to a Host IR block is taken as often as the Host IR edge, and what is left of the block's count goes to its other successors. With a profile, the allocator uses the counts as they are, with no floor. A profile from the same run is what a just-in-time compiler would have, and Chapter 10 reports it apart (§10.10): it makes the book's compiler retire fewer instructions than clang on all fifteen runs.

## 11.6 Assigning registers

The allocator has 24 registers to give: t0 to t3 and a0 to a7, which a callee may change, and s0 to s11, which a callee must preserve. It keeps t4 to t6 for loading and storing values that live on the stack, and never touches gp and tp, which the interpreter checks are preserved at every return.

Intervals are taken in order of their first position. Each register keeps the list of intervals it holds that have not yet ended. A register is free for a new interval if no interval it holds meets it, whether that interval is live at the new one's start or in a hole there, so a register can hold several intervals that interleave without overlapping. The first free register is taken, in the order t0 to t3, a0 to a7, s0 to s11, except that a register hinted by a copy comes first: if the interval is one side of a parallel copy or move whose other side already has a register, and that register is free, the copy will cost nothing. Each use and definition weighs as much as its block (§11.5).

An interval that is live across a call needs a register that survives the call. A callee-saved register survives at the cost of saving it once in the function's prologue. A caller-saved register survives too if no callee of the calls it crosses writes it: the functions are compiled callees first, and each records the registers its code writes, the callee-saved ones it restores aside, so that a call clobbers only its callee's registers and the argument registers its copy fills. This is interprocedural register allocation in its simplest form; a call to `sync_at`, which writes two registers, leaves the other caller-saved ones alone. A call through an address, and a call of a function the host provides (§11.11), clobbers every caller-saved register.

The allocator tries those registers first, unless the value's calls are rarer than the function's entry: then saving the value around them costs less than saving a callee-saved register at every entry, and it tries the caller-saved registers first. When no register survives the calls for free, it may take a caller-saved one and store the value before each call that may change it and load it again after, when that costs less than keeping the value on the stack: a call counts 2, times its block's weight, against the value's uses. The store goes before the call's argument copy and the load after the call and the copy of its result, so that a value in an argument register is safe while the arguments overwrite it. A value that is live inside that span without crossing the call, such as the address an indirect call jumps to, may not be in an argument register at all. And a value whose calls are not rare, left with a register it must save around them, takes a callee-saved register away from holders worth less than those saves: mostly constants that code motion hoisted out of the loop for the interpreter in the fallback, which come back for nothing but an `li`.

When no register is free, one interval goes to the stack for its whole life. Each register's intervals that meet the new one are its rivals; the register whose rivals have the lowest density, their weighted uses divided by their length, is taken from them if that density is below the new interval's, and otherwise the new interval goes to the stack. The allocator does not split an interval, keeping it in a register where it is used and on the stack between, as LLVM's greedy allocator and Wimmer and Mössenböck's both do, except at calls, by the saves above. With the weights of §11.5 the values the hot path uses get the registers, and the long quiet ones go to the stack.

A value made by one instruction from a constant is never stored: if it has no register, each use makes it again, `li` or `lahi` into a scratch register instead of a load. This is rematerialization ([Briggs, Cooper and Torczon, 1992](https://doi.org/10.1145/143095.143143)) in its simplest form.

## 11.7 Rewriting

The last step of allocation rewrites every instruction to physical registers. A use of a value on the stack loads it into t5 or t6 first, and a definition of one writes t4 and stores it after. A parallel copy becomes moves between registers and stack slots: a move whose destination no other move still reads goes first, and when every remaining destination is still read the copies form a cycle, which one copy into t6 breaks. A move whose two sides are the same register is dropped.

The frame holds `ra` if the function calls anything, then each callee-saved register it uses, then the stack slots, rounded up to 16 bytes. The prologue lowers `sp` and stores the saved registers; each `ret` loads them and raises `sp`. An offset that does not fit 12 bits goes through a scratch register. A function that spills nothing and uses no callee-saved register, and whose calls together run less often than it is entered, makes its frame only around each call instead: `ra` and the values saved around the call, stored before it and loaded after, so that the paths without a call touch the stack not at all. This is shrink-wrapping in its simplest form ([Chow, 1988](https://doi.org/10.1145/53990.53999)); the templates' handlers needed it, since each had a rare path to `sync_at` and paid a frame on every call before it.

## 11.8 Clean-up and emission

The clean-ups are in `cleanup.js`. Before allocation, `dead` removes every instruction without an effect whose result nothing reads, and every move of a parallel copy to such a register; selection leaves these behind when it folds a constant into every use. After it, `reuse` keeps a scratch register's content in mind within a block, a constant or a stack slot, and drops a reload of what the register already holds; a spill store leaves the slot's value in the stored register, and a reload of it into another scratch register renames the next uses instead, unless the holder changes first. `thread` makes every branch, jump and jump-table entry that goes to a block holding nothing but `j L` go to `L` directly. The blocks made for an edge's copies are often left so, once coalescing has given both sides of every copy the same register. Blocks that nothing reaches then go.

`layout` then orders the blocks by Pettis and Hansen's chains ([Pettis and Hansen, 1990](https://doi.org/10.1145/93542.93550)). Every block starts as a chain of its own; the edges are taken heaviest first, by §11.5's frequencies, and an edge from the last block of one chain to the first block of another joins the two. The entry's chain comes first and the others follow in the order of their first blocks. `thread` runs again, and turns a conditional branch to the next block followed by a jump into the opposite branch to the jump's target, so that the jump can be dropped. A greedy order, taking each block's likeliest successor next, did worse: the engines' own order is already good, and the greedy one broke more of it than it mended.

`emit(m, mfs)` in `emit.js` lays out the functions in module order. `li` becomes `addi` from zero when the constant fits 12 bits, and `lui` and `addi` otherwise, or `lui` alone when the low part is 0; `la` is always `lui` and `addi`, since the address is not known until layout, and `lahi` its `lui`; `j` to the block that follows is nothing. A conditional branch reaches 4 KB either way. One that does not reach its target becomes the opposite branch over a `jal`, and since that lengthens the code, layout repeats until no branch changes length. Then every instruction is encoded, and the data are written: the globals where `layout` put them, the handler tables holding the functions' real addresses, and after them each jump table, holding its blocks' addresses.

## 11.9 Where the instructions go

`tools/hir/mix.js` sorts the instructions a run retired by kind, from the interpreter's count for each word of the image. A load or store with `sp` as its base is counted as stack traffic; the book's backend and clang both address their frames only from `sp`. Here is the direct-jump engine on `crc`, per M-cycle: clang on the raw module, clang on the book's `O2` output, and the book's backend on the same output.

| Compiler | Total | Moves | Constants | Stack loads | Stack stores | Loads | Stores | ALU | Branches | Jumps |
|---|---|---|---|---|---|---|---|---|---|---|
| clang, raw module | 5.16 | 0.09 | 0.11 | 0.00 | 0.00 | 0.41 | 1.10 | 2.73 | 0.63 | 0.09 |
| clang, `O2` output | 4.15 | 0.60 | 0.67 | 0.17 | 0.12 | 0.01 | 0.00 | 1.81 | 0.69 | 0.09 |
| the book's, `O2` output | 3.78 | 0.11 | 0.70 | 0.28 | 0.00 | 0.01 | 0.00 | 1.42 | 1.13 | 0.14 |

The first two rows show promotion at work: the loads and stores of the guest's locations are gone. The last two compile the same IR. The book's backend retires more branches, one for each part of a condition that branch splitting divided, and fewer moves and ALU instructions, with about as much stack traffic.

The templates engine on `sieve` is the other end:

| Compiler | Total | Moves | Constants | Stack loads | Stack stores | Loads | Stores | ALU | Branches | Jumps |
|---|---|---|---|---|---|---|---|---|---|---|
| clang, raw module | 35.41 | 1.02 | 2.31 | 0.97 | 0.97 | 6.97 | 4.12 | 13.03 | 4.14 | 0.83 |
| clang, `O2` output | 20.88 | 0.27 | 2.61 | 0.52 | 0.91 | 1.31 | 0.06 | 9.37 | 3.61 | 2.22 |
| the book's, `O2` output | 20.43 | 0.23 | 4.74 | 1.61 | 0.00 | 1.31 | 0.06 | 7.10 | 3.61 | 1.79 |

Here the two backends retire nearly the same, but differently. The book's retires 2.27 fewer ALU instructions per M-cycle, and makes up most of it in constants: the dispatch's bounds of the memory map, 0x8000 and 0x4000, and the ROM's address are made again with `lui` on every trip, since the allocator gives their registers to the guest's. clang keeps them in registers, and retires more stack stores and more jumps; the book's retires more stack loads.

LLVM's own machine code for `run` of the direct jumps on `crc` shows the same shape at the start of its backend. Its instruction selection makes 1,179 machine instructions, 466 of them phis and 34 copies, and after its allocator has coalesced the phis away, 613 remain, with no load or store of a stack slot. That `run` does not hold the interpreter, which the book's does.

## 11.10 What each part is worth

`tools/hir/ablate.js` also compiles the `O2` output of the same three runs with one part of the backend turned off at a time:

| Backend | direct jumps, `crc` | templates, `sieve` | blocks, `banks` |
|---|---|---|---|
| all of it | 3.78 | 20.43 | 11.39 |
| no compare fused into its branch | 4.71 | 23.78 | 12.87 |
| no clean-up before and after allocation | 4.76 | 22.16 | 12.42 |
| intervals without holes | 23.70 | 69.37 | 13.00 |
| no coalescing | 4.26 | 31.88 | 11.40 |
| no caller-saved registers across calls | 3.78 | 20.43 | 11.39 |
| no rematerialization | 3.78 | 20.44 | 11.39 |
| weights by loop depth alone | 4.30 | 22.74 | 12.29 |
| a quarter of the loop under every block | 4.30 | 22.33 | 12.00 |
| no taking registers from cheap holders | 3.78 | 20.43 | 14.12 |
| every call clobbers every caller-saved register | 3.78 | 20.43 | 11.41 |
| no shrink-wrapping | 3.78 | 20.43 | 11.68 |
| blocks in selection's order | 3.83 | 20.97 | 11.39 |

Holes are worth the most on the direct jumps and the templates, where the loop spans every guest block or every handler: without them `crc` costs more than six times as much. Coalescing is worth most on the templates, whose handlers end in copies to the loop's parameters. Fusing comparisons into branches is worth 13 to 25 percent everywhere, since branch splitting turns most tests into branches on comparisons. The frequencies are worth 8 to 14 percent, and the jump-table rule for their floor most of that. Taking registers from cheap holders is worth a quarter on the blocks engine, whose loop calls a block function on every trip. Rematerialization changes almost nothing measurable on these three runs, though without it 272, 262 and 20 more values go to stack slots; neither do saving caller-saved registers around calls nor the interprocedural rule of §11.6, which matter on functions these three runs spend little time in.

Compiling the same `O2` output, the book's backend retires 0.91 to 1.27 times clang's instructions, and with a profile 0.80 to 1.16 times:

| Engine | Compiler | `sieve` | `crc` | `banks` | `smc` | `cold` | `disc` |
|---|---|---|---|---|---|---|---|
| templates | clang | 20.88 | 21.88 | 23.10 | 22.07 | 21.26 | 19.75 |
| templates | the book's | 20.43 | 21.15 | 23.50 | 24.48 | 20.98 | 20.39 |
| templates | the book's, with a profile | 18.89 | 19.40 | 21.47 | 22.80 | 20.18 | 19.73 |
| blocks | clang | 10.59 | 7.35 | 11.49 | | | |
| blocks | the book's | 10.48 | 7.62 | 11.39 | | | |
| blocks | the book's, with a profile | 10.11 | 7.23 | 10.79 | | | |
| direct jumps | clang | 5.16 | 4.15 | 6.78 | 22.44 | 6.06 | 7.28 |
| direct jumps | the book's | 6.57 | 3.78 | 6.43 | 25.48 | 7.35 | 9.00 |
| direct jumps | the book's, with a profile | 5.98 | 3.34 | 5.66 | 23.75 | 6.22 | 7.97 |

Without a profile the two backends are within 5 percent of each other on the templates and the blocks but for `smc`, and the book's is ahead on `crc` and `banks` of the direct jumps. Where it is behind, on the direct jumps' `sieve`, `smc`, `cold` and `disc`, the function is the largest the book compiles, `run` with the interpreter inside it, and the difference is the one §11.6 names: an allocator that spills a whole interval, where LLVM's splits it.

## 11.11 A whole machine

Every program so far ran without devices: an access a device would see only called `sync_at`, which counts. A game needs the PPU, the timer and the joypad, and never halts. `hosted(rom)` in `lib/hir/hosted.js` makes the templates engine for a whole machine. Every address but WRAM and HRAM goes to the host, through two functions the host provides, `dev_rd(a, t)` and `dev_wr(a, v, t)`, with t the access's M-cycle. A function marked `host` in Host IR is never inlined, and its body is a stand-in that tells the passes what a call may read and write: the guest's RAM and the bank, which an OAM transfer copies from, and IE, IF and the horizon, which a device access may change. IE and IF move from `st` into a global of their own, so that a device call makes promotion reload those two values and not every register. The backend compiles a call of a host function like any other and records its address, and the interpreter calls the host there instead.

`host(rom, img)` in `lib/hir/host.js` keeps the rest: the full machine of `lib/gb/full.js`, with its PPU, timer, joypad and cartridge, whose WRAM and HRAM are views of the compiled program's memory. `run` is now a slice. It runs from the state the host left until the next device event is due, an enabled interrupt is pending, or the CPU halts. The machine's own step then does what the slice stops for: an interrupt's dispatch, a halt skipped to the next device event, the halt bug. After a slice, the host catches the devices up when T has passed the horizon, as the machine does after a step. A device access that finishes a frame ends the slice after its instruction, as the machine's frame loop stops after the step that finished the frame.

`tools/hir/hosted.js` plays each of the book's games for 600 frames with the same keys on both sides, and every frame's picture and T match the machine's:

| Game | Awake | Unoptimized, per awake M-cycle | `O2`, per awake M-cycle | `O2`, per M-cycle |
|---|---|---|---|---|
| snake | 1.8% | 61.59 | 22.49 | 0.41 |
| breakout | 3.7% | 63.90 | 24.32 | 0.90 |

A game halts until the next frame once it has done a frame's work, and a halted CPU costs the compiled code nothing. Both games are small, so the CPU is awake for a few percent of the time; awake, the compiled engine costs about what it costs on the benchmarks.

## 11.12 Toward a reusable API

`lib/hir/rv32/` offers:

- `index.js`: `compile(m, { ra, cleanup, fuse, order, profile, ipra })`, an image for the interpreter of §P.5, with `stats` (values spilled, frame bytes), `mfs`, each function's allocated machine instructions, and `imports` and `relocations` for the host's functions;
- `select.js`: `select(f, { layout, fuse, returns })`, a function's machine instructions over virtual registers; `useDef(m)` and `succOf(b)`;
- `freq.js`: `frequencies(mf)`, each block's estimated frequency, its share once the guesses are set aside, and each edge's, from a profile when `mf.profile` holds one;
- `regalloc.js`: `allocate(mf, { holes, coalesce, callSaves, remat, frequencies, shrinkWrap, share, calleeSteal, clobbers })`, the same over physical registers, with its frame;
- `cleanup.js`: `dead(mf)`, `reuse(mf)`, `thread(mf)` and `layout(mf)`;
- `emit.js`: `emit(m, mfs)`, the laid-out, relaxed and encoded image;
- `isa.js`: the registers, their roles in the calling convention, and `encode(m)`;
- `lib/hir/hosted.js` and `lib/hir/host.js`: `hosted(rom)`, the templates engine for a whole machine, and `host(rom, img)`, the full machine's devices around its image;
- `tools/hir/mix.js`: `mix(text, counts)`, the retired instructions by kind;
- `tools/hir/ablate.js`, `tools/hir/llvm-passes.js` and `tools/hir/hosted.js`: the measurements of this chapter and Chapter 10.

## Key points

- The backend is selection, a clean-up, linear scan, three clean-ups and a block layout, and emission, over machine instructions with virtual registers and a few pseudo-instructions, including parallel copies.
- Selection folds constants into immediates and known addresses into offsets, fuses a comparison into the branch that is its only use, and lowers switches to jump tables, with no bounds test where the value's range makes one useless, or binary searches.
- Every block's frequency is estimated from hints, loops and comparisons, or taken from a profile; the allocator's weights and the block layout both use it.
- The allocator builds intervals with holes, coalesces copies when their intervals do not meet, gives call-crossing values callee-saved registers, caller-saved registers no callee writes, or saves around the calls, and spills a whole interval when it must.
- Holes, coalescing and fusion are worth the most; without holes, the direct jumps cost more than six times as much.
- On the same IR, the book's backend retires 0.91 to 1.27 times clang's instructions, and 0.80 to 1.16 times with a profile; it is furthest behind on the largest function, for want of splitting.
- With its devices in the host, the compiled engine plays the book's games frame for frame as the machine does.

## Further reading

- Massimiliano Poletto and Vivek Sarkar, [Linear Scan Register Allocation](https://doi.org/10.1145/330249.330250), ACM TOPLAS, 1999: the algorithm the allocator starts from.
- Christian Wimmer and Hanspeter Mössenböck, [Optimized Interval Splitting in a Linear Scan Register Allocator](https://doi.org/10.1145/1064979.1064998), VEE 2005: intervals with holes, and the splitting this allocator still lacks.
- Omri Traub, Glenn Holloway and Michael D. Smith, [Quality and Speed in Linear-scan Register Allocation](https://doi.org/10.1145/277650.277714), PLDI 1998: second-chance binpacking, another way for linear scan to give a value a register again after spilling it.
- Preston Briggs, Keith Cooper and Linda Torczon, [Rematerialization](https://doi.org/10.1145/143095.143143), PLDI 1992: recomputing a value instead of reloading it.
- Fred Chow, [Minimizing Register Usage Penalty at Procedure Calls](https://doi.org/10.1145/53990.53999), PLDI 1988: shrink-wrapping, and allocating registers across procedures so that a call saves only what its callee uses.
- Karl Pettis and Robert Hansen, [Profile Guided Code Positioning](https://doi.org/10.1145/93542.93550), PLDI 1990: the chains of §11.8.
