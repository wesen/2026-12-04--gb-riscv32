# A compiler of the book's own

Every cost the book has measured since Chapter 3 is the cost of code that clang compiled. The engines wrote C, clang turned it into RV32, and the interpreter of §P.5 counted what clang's code retired. This chapter replaces clang with a compiler the book writes, and asks how close it can come. It defines an intermediate representation for whole programs, gives it a meaning by an evaluator, writes the engines of Chapters 3 and 7 in it, and compiles each program two ways: printed as C for clang, which stays the reference, and through the book's own backend. Of the three threads of §P.3, the chapter advances representation: the IR of Chapter 4 describes one block, and this one describes the whole host program, runtime included.

## 9.1 Why a compiler of our own

Two things depend on clang that the book cannot see into. The first is every number in the tables of Chapters 3 to 8: when a block costs 7.85 RV32 instructions per M-cycle (§7.5), part of that is what the specializer left and part is what clang made of it, and the book has measured only the sum. Chapter 5's instruction selector (§5.5) compiled the blocks themselves, but clang still compiled the runtime around them, and clang's assembler and linker made the image. The second is where the book's programs can run. The reader page has no C compiler, so the workbench ships each engine prebuilt, and a program written in the page can be recompiled to C text but never to RV32.

A compiler of the book's own needs a representation below Chapter 4's. Chapter 4's IR describes one block as a tree of regions in which no two paths join (§4.1), which is all a residual program needs. A host program needs more: loops, as in the dispatcher and in Chapter 7's program of direct jumps; joins; calls, some of them through tables of handlers; and data the program lays out itself, such as the ROM, the guest's RAM and its locations. **Host IR** is the book's representation for whole host programs, below Chapter 4's dialects and above RV32 or C. It is close in level to LLVM's IR ([Lattner and Adve, 2004](https://llvm.org/pubs/2004-01-30-CGO-LLVM.html)) and closer still to Cranelift's ([Cranelift IR reference](https://github.com/bytecodealliance/wasmtime/blob/main/cranelift/docs/ir.md)), with one type and with memory divided by what touches it.

How close can a small compiler come to an industrial one? QBE, a compiler backend written for that question, states its aim as 70% of the performance of industrial optimizing compilers in 10% of the code ([QBE](https://c9x.me/compile/)). The programs here are narrower than a C compiler's: they are generated, they touch memory through a few named arrays, and their hot code is short blocks of loads, stores, masks and compares. The chapter measures what the book's compiler reaches on them, in the book's cost unit, against clang on the same program.

## 9.2 Host IR

A module of Host IR is a list of globals and a list of functions. A global is an array of 8-, 16- or 32-bit elements with a name, a size, optional initial elements, and a **memory region**: what the program does with it. `rom` is never written, `ram` is the guest's RAM, `state` holds the guest's locations and the engine's variables, `table` holds tables of handlers, and `io` is anything that something outside the program can see. Two accesses to different regions never touch the same byte. That is the IR's whole alias analysis, and it is enough here because generated code reaches memory through globals it names: a store to the guest's RAM cannot change a location, and a load from the ROM is never changed by any store. The evaluator (§9.3) holds every program to it: each access must lie inside one global of the region it names. An access to `io` is never removed and never moved past another `io` access or a call.

A function is a graph of blocks in SSA form, and every value is 32 bits wide. A **block parameter** is a value that a block receives from each edge that enters it, the edge supplying it as an argument; block parameters do the work of phi nodes. Appel showed that a program in SSA form is a functional program in which each block is a function and each jump a call with arguments ([Appel, 1998](https://doi.org/10.1145/278283.278285)); a block parameter is that function's parameter. An edge's arguments move to the parameters at once, as a parallel copy. Each block ends in one terminator: `jump`, `br` on a value, `switch` over constants with a default, `ret` or `trap`. A `br` may carry a hint, `!likely` or `!unlikely`, about how often its first edge is taken: what the program's author knows and a compiler cannot see, such as that a probe rarely stops the loop. The C printer passes a hint to clang as `__builtin_expect`, and the book's backend uses it to estimate how often each block runs (§11.5). The operations are these:

| Kind | Operations |
|---|---|
| constants and addresses | `const k`, `gaddr G` (a global's address), `faddr f` (a function's) |
| arithmetic | `add sub mul divu remu and or xor shl shru shrs`, on 32 bits; a shift's amount is taken mod 32 |
| comparisons | `eq ne ltu lts leu les`, giving 0 or 1; `select c, a, b` |
| widening | `sext8 sext16` |
| memory | `load.u8 load.s8 load.u16 load.s16 load.32 R a + k`, `store.8 store.16 store.32 R a + k, v`, with R a memory region |
| calls | `call f(...)`, `calli p(...)` through an address |
| variables | `lget x`, `lset x, v` |

`lget` and `lset` read and write a variable that the function declares and that may be assigned more than once. A front end writes them where it has variables rather than values, as LLVM's front ends allocate stack slots and leave them to `mem2reg`. The book's SSA pass turns them into values and block parameters.

Here is the runtime's bus read, `rd`, as `lib/hir/runtime.js` writes it in Host IR's text form. It is Chapter 3's C (§3.5) in Host IR: an address below 0x8000 reads the ROM, below 0x4000 from bank 0 and above from the bank the MBC selects; any other address reads the guest's RAM, after calling `sync_at` if a device could see the access:

```
func rd(%a, %cyc) -> 1 {
b0:
  %k8000 = const 0x8000
  %c = ltu %a, %k8000
  br %c, rom, other
rom:
  %k4000 = const 0x4000
  %c0 = ltu %a, %k4000
  br %c0, bank0, banked
bank0:
  %g = gaddr ROM
  %p = add %g, %a
  %x = load.u8 rom %p + 0x0
  ret %x
banked:
  %gb = gaddr bank
  %b = load.32 state %gb + 0x0
  %k14 = const 0xe
  %hi = shl %b, %k14
  %k3fff = const 0x3fff
  %lo = and %a, %k3fff
  %i = or %hi, %lo
  %g2 = gaddr ROM
  %p2 = add %g2, %i
  %y = load.u8 rom %p2 + 0x0
  ret %y
other:
  %d = call is_device(%a)
  br %d, sync, ram !unlikely
sync:
  call sync_at(%cyc)
  jump ram
ram:
  %k7fff = const 0x7fff
  %j = and %a, %k7fff
  %gr = gaddr RAM
  %q = add %gr, %j
  %z = load.u8 ram %q + 0x0
  ret %z
}
```

The text has no immediate operands: every constant is a `const`, which is why the three statements of the C become 31 instructions. A later pass folds them into the instructions that can take them. The text form is what each pass prints and what the tests are written in; `print` and `parse` in `lib/hir/text.js` round-trip it exactly.

`verify(m)` in `lib/hir/ir.js` checks a module before anything uses it. Every value is defined once and only in its function; each use is in the block that defines the value, after the definition, or in a block the definition dominates, with dominators computed by the framework's standard library (§9.7); every edge passes as many arguments as its target has parameters; every operation has its operand count; and every call, address and access names a function, global and region that exist.

## 9.3 The meaning of Host IR

What a Host IR program means is what `evaluator(m)` in `lib/hir/eval.js` computes, and every other way of running it is checked against that. The evaluator lays the globals out in one byte array from address 0x100000, each aligned to at least four bytes, as the RV32 backend will. Every load and store must lie inside one global of the region it names, or the evaluator traps. A function's address, which `faddr` gives and a table of handlers holds, is 0x10000 plus 16 times its index, so that `calli` can map the number back to the function. Every pure operation is computed by `fold` in `lib/hir/ir.js`, the same function the constant-folding pass uses. A division by zero gives RISC-V's results, all ones for the quotient and the dividend for the remainder, so that the evaluator, the C printer and the backend agree without a special case.

The evaluator decodes each function once into arrays of small records with numeric operation codes and resolved branch targets, and then interprets those. It counts the instructions it executes, terminators included: the size of a run before any compiler has touched it. Chapter 3's interpreter of templates, written in Host IR (§9.4), executes 31,385,019 of them on `crc`.

## 9.4 The engines in Host IR

Three engines are written in Host IR, each generated from the specification as its C was. `lib/hir/runtime.js` holds the runtime they share, written by hand in the text form: the guest's locations in a global `st` with the C struct's layout, the ROM, the RAM, the bank register, the M-cycle counter `T`, and five functions, `sync_at`, `is_device`, `rd`, `wr` and `boot`, 116 instructions in all. `sync_at` is declared `noinline`, as it is in the C, because a full machine would catch the devices up there (§2.4).

`emitStmts` in `lib/hir/sem.js` turns `sem` statements into Host IR through a builder, as `lib/host/c.js` turns them into C. A location is a load or a store at its offset in `st`, a temporary and the block's M-cycle counter `cyc` are variables, and every operation's result is masked to its width. Every instruction records its origin: the template or the block it comes from and the statement's path. This is the template of `INC A` as the templates engine has it:

```
func op_3C(%0, %1) -> 1 {
  local pc0, cyc, t_v, t_r
b0:
  lset pc0, %0
  lset cyc, %1
  %2 = gaddr st @op:3C/body/0
  %3 = load.u8 state %2 + 0x0 @op:3C/body/0
  lset t_v, %3 @op:3C/body/0
  %4 = lget t_v @op:3C/body/1
  %5 = const 0x1 @op:3C/body/1
  %6 = add %4, %5 @op:3C/body/1
  %7 = const 0xff @op:3C/body/1
  %8 = and %6, %7 @op:3C/body/1
  lset t_r, %8 @op:3C/body/1
  %9 = gaddr st @op:3C/body/2
  %10 = lget t_r @op:3C/body/2
  store.8 state %9 + 0x0, %10 @op:3C/body/2
  %11 = gaddr st @op:3C/body/3
  %12 = lget t_r @op:3C/body/3
  %13 = const 0x0 @op:3C/body/3
  %14 = eq %12, %13 @op:3C/body/3
  store.8 state %11 + 0x7, %14 @op:3C/body/3
  %15 = gaddr st @op:3C/body/4
  %16 = const 0x0 @op:3C/body/4
  store.8 state %15 + 0x8, %16 @op:3C/body/4
  %17 = gaddr st @op:3C/body/5
  %18 = lget t_v @op:3C/body/5
  %19 = const 0xf @op:3C/body/5
  %20 = and %18, %19 @op:3C/body/5
  %21 = const 0xf @op:3C/body/5
  %22 = eq %20, %21 @op:3C/body/5
  store.8 state %17 + 0x9, %22 @op:3C/body/5
  %23 = lget cyc
  ret %23
}
```

Nothing has been simplified: `st`'s address is taken six times and the constant 0xF twice. The emitter is kept this plain on purpose, so that everything a reader sees removed later is removed by a pass whose work can be inspected.

`lib/hir/engines.js` builds the three engines as modules.

- `templates(rom)` is Chapter 3's interpreter of compiled templates (§3.5): one function per template, 511 of them, found through tables of function addresses indexed by the opcode, `OPS` and `CBS`, and called with `calli`.
- `blocks(rom, blocks)` is Chapter 3's engine of specialized blocks: one function per residual program, found through two tables, by address for a block that read nothing from the switchable bank and by bank and address for any other, with the templates for an address that has no block.
- `statics(rom, blocks)` is Chapter 7's program of direct jumps (§7.5): every block of the static recompiler a few blocks of one function `run`, the dispatcher two `switch`es on PC, and each block's known successors reached by a `br` straight to their blocks.

For `sieve`, `statics` makes a module of 520 functions and 18,166 instructions, in which `run` alone has 170 blocks and 3,143 instructions.

Each engine was run by the evaluator on each program it is made for: the templates and the direct jumps on all six, the blocks on Chapter 3's three. Every run left the program's result, its M-cycles, every byte of work RAM and every location but IF exactly as the JavaScript machine leaves them.

## 9.5 One program, two compilers

`toC(m)` in `lib/hir/c.js` prints a module as C, and clang compiles the C to RV32 as it compiled the engines' C since Chapter 3. The printer says what the IR says and no more. Every value is a `uint32_t`, and every operation is the C operation on it with the IR's meaning: a shift amount is masked to five bits, and a division by zero is written out to give RISC-V's results. A global is a C array of its element type. An address made from a global, `gaddr` plus an offset, is printed as a pointer into that array, so that clang knows which object an access touches, as it knows in the C the engines wrote. A block is a label, and an edge's arguments are assigned to the target's parameters through temporaries.

clang on the printed C is the reference for the book's backend: one program, two compilers. It is not the same as clang on the C that Chapters 3 and 7 wrote by hand, which was written for clang. The table compares the two in RV32 instructions per guest M-cycle; every run was correct.

| Engine | Source | `sieve` | `crc` | `banks` | `smc` | `cold` | `disc` |
|---|---|---|---|---|---|---|---|
| templates | C of Chapter 3 | 34.18 | 33.38 | 37.92 | 35.63 | 34.14 | 33.23 |
| templates | Host IR | 35.41 | 35.31 | 38.84 | 36.18 | 35.74 | 33.70 |
| blocks | C of Chapter 3 | 10.17 | 7.56 | 11.73 | | | |
| blocks | Host IR | 10.82 | 8.18 | 12.05 | | | |
| direct jumps | C of Chapter 7 | 7.85 | 4.73 | 9.28 | 35.05 | 6.46 | 9.69 |
| direct jumps | Host IR | 7.27 | 5.16 | 8.35 | 30.48 | 6.27 | 9.20 |

Clang compiles the Host IR engines, hints included, to up to 9 percent more than the C the chapters wrote for the templates, the blocks and the direct jumps' `crc`, and to 3 to 13 percent less for the direct jumps' other five programs. They compute the same things in the same order, but they are written differently in several places: the probe is a function the loop calls rather than an expression in it, a template finds its operand bytes in a global rather than in an array on the stack, and every template and block reaches the locations through the global `st` rather than through a pointer it is given. The table measures each engine as a whole, so it does not say how much each of these choices costs. The comparison this chapter is about is a different one: clang and the book's own backend, on exactly the same Host IR.

## 9.6 The book's backend

`compile(m)` in `lib/hir/rv32/` turns a module into an RV32IM image in the form clang's images take, text from address 0 and data from 0x100000 laid out as the evaluator lays them out, so that it is run and counted as they are. It selects instructions, allocates registers by linear scan, and lays out, relaxes and encodes the code, and nothing from outside the book runs between the Host IR and the bytes. Chapter 11 describes each step in full.

Every engine compiled this way ran every program it is made for correctly, by the same test as clang's images. Without any optimization of the Host IR, it retires 1.75 to 3.27 times as many instructions as clang does on the same module:

| Engine | Compiler | `sieve` | `crc` | `banks` | `smc` | `cold` | `disc` |
|---|---|---|---|---|---|---|---|
| templates | clang | 35.41 | 35.31 | 38.84 | 36.18 | 35.74 | 33.70 |
| templates | the book's | 64.71 | 61.71 | 68.58 | 72.58 | 65.31 | 60.40 |
| blocks | clang | 10.82 | 8.18 | 12.05 | | | |
| blocks | the book's | 22.35 | 14.91 | 22.00 | | | |
| direct jumps | clang | 7.27 | 5.16 | 8.35 | 30.48 | 6.27 | 9.20 |
| direct jumps | the book's | 21.39 | 13.56 | 21.14 | 71.78 | 20.49 | 26.06 |

Where the difference comes from shows in a profile. In the direct jumps on `crc`, clang's image spends all of its 5.16 instructions per M-cycle in `run`: it has copied `probe`, `add_T` and `rd` into it and simplified the result. The book's spends 10.14 in `run` and 3.35 more in `probe` and `add_T`, which it calls. Inside `run`, every variable is a register that `lset` and `lget` copy to and from, and every `gaddr st` loads the address of `st` again in two instructions. Each of these is work for an optimization pass. Chapter 10 writes the passes, and with them the book's compiler retires 0.58 to 1.17 times clang's instructions over the same fifteen runs (§10.10).

## 9.7 Host IR in the framework

Host IR is also an IR of the compiler workbench's framework ([Compiler Workbench, research/r5](https://github.com/wesen/2026-11-24--compiler-workbench/tree/research/r5)), which the book vendors in `vendor/irwb` as one file, from the commit `VENDOR.json` names. The framework separates an IR's native value from a projection of it into entities and typed relations, on which its generic tools work: views, diffs, edits, the correspondence between two revisions, and transformations that declare what they read and what they may change. `lib/hir/fw.js` defines Host IR there. `defineIR` validates a module with `verify`, and the adapter presents globals, functions, blocks, values and instructions as entities, with containment, operand, control-flow, call and address relations between them. The direct-jump module for `sieve` becomes an artifact with 19,727 entities and 35,822 relations.

The framework's standard library supplies the algorithms the passes need over any graph: depth-first orders, dominators and the dominator tree, natural loops, strongly connected components, liveness, and a worklist solver for dataflow over a lattice. `verify` already uses its dominators. A Host IR function presents itself as the library's graph through `digraph(f)`: its blocks are the nodes, its first block the entry, and a block's successors are the targets of its terminator.

## 9.8 Toward a reusable API

The reader shows every file of the compiler in its code view, listed under Source at the end of the contents, and a file or function that Chapters 9 to 11 name opens there. `lib/hir/` offers:

- `ir.js`: `createModule(m?)` and its builder (`func`, `block`, `at`, an operation per method, the terminators), `verify(m)`, `layout(m)`, `fold(op, a, b, c)`, `digraph(f)`, `OPS` and `REGIONS`;
- `text.js`: `print(m)`, `printFunc(f)`, `parse(text)`;
- `eval.js`: `evaluator(m)`, with `call(name, args)`, `read(global, index)` and `steps`;
- `sem.js`: `emitStmts(builder, statements, opts)`;
- `runtime.js`: `runtimeText(rom)` and `OFF`, the locations' offsets in `st`;
- `engines.js`: `templates(rom)`, `blocks(rom, blocks)`, `statics(rom, blocks)`;
- `c.js`: `toC(m)`;
- `fw.js`: `HostIR`, `adapter`, `artifact(id, m)`;
- `rv32/index.js`: `compile(m)`, an image for the interpreter of §P.5, by `select`, `allocate` and `emit` (Chapter 11);
- `tools/hir/measure.js`: each engine on each program, by the evaluator, by clang and by the book's backend, before and after the passes of Chapter 10, checked against the machine.

## Key points

- Host IR describes whole host programs: globals in memory regions, functions as graphs of blocks in SSA form with block parameters, every value 32 bits, every memory access with its width and region.
- Memory regions are the IR's alias analysis: accesses to two regions never overlap, which holds because generated code reaches memory only through globals it names.
- The evaluator is Host IR's meaning, and the C printer and the backend are checked against it.
- The engines of Chapters 3 and 7 are generated in Host IR from the specification, each instruction carrying its origin, and they agree with the machine on every program.
- clang on Host IR printed as C is the reference for the book's own compiler: one program, two compilers.
- The book's backend, selection, linear scan and emission with branch relaxation, compiles every engine correctly with nothing from outside the book; without optimization it retires 1.75 to 3.27 times clang's instructions, most of the difference being calls clang inlines and copies and addresses it simplifies away.

## Further reading

- Chris Lattner and Vikram Adve, [LLVM: A Compilation Framework for Lifelong Program Analysis and Transformation](https://llvm.org/pubs/2004-01-30-CGO-LLVM.html), CGO 2004: the IR whose level Host IR shares.
- The [Cranelift IR reference](https://github.com/bytecodealliance/wasmtime/blob/main/cranelift/docs/ir.md): an IR with block parameters in place of phi nodes, and a text form close to Host IR's.
- Andrew W. Appel, [SSA is Functional Programming](https://doi.org/10.1145/278283.278285), ACM SIGPLAN Notices, 1998: why a block parameter is the same thing as a phi node.
- [QBE](https://c9x.me/compile/): a small compiler backend that sets out to reach most of an industrial compiler's performance with a fraction of its code.
- The [Compiler Workbench](https://github.com/wesen/2026-11-24--compiler-workbench/tree/research/r5), branch `research/r5`: the framework of checked transformations and the standard library of compiler algorithms that the book vendors.
