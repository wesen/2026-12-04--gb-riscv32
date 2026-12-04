# Binding time

Every time an interpreter runs an instruction, it repeats work that depends only on the instruction's bytes. It fetches them, decodes them, chooses the code to run, and computes the address of the next instruction. The answers were the same the last time it ran that instruction, and they are known before the program starts. This chapter separates the work that depends on the code from the work that depends on the machine's state. It builds a specializer that does the first kind once, and measures four engines generated from the same specification, from a tree-walking evaluator to specialized blocks, in the cost unit of §P.5. It ends by showing that an interpreter, a JIT and a static recompiler are one program, the specializer, run at three different times. Of the three threads of §P.3, the chapter advances binding time.

## 3.1 Work that depends on the code

`step` (§2.2) runs one instruction in five parts. It fetches the opcode bytes, decodes them to a template, sets PC past the instruction, fetches the operand bytes, and runs the body. Only the body touches the registers and memory the instruction works on. The other four depend on the bytes at PC, and for a program in ROM those bytes never change.

The chapter measures three guest programs that keep the CPU busy, written for this book in `lib/gb/bench.js`. `sieve` counts the primes below 2,048 in work RAM. `crc` computes a 16-bit checksum of 4 KB of ROM, one bit at a time. `banks` switches among three ROM banks and calls a routine in each. `sieve` runs 47,895 instructions, but they come from only 55 addresses, so each address is fetched and decoded 871 times on average. Every decode after the first recomputes an answer that has not changed.

The **binding time** of a value is the earliest stage at which it is known. Three stages matter here. Some values are fixed when the specification is written, such as the width of A. Some are fixed when the program's code is known, before it runs: the bytes of an instruction in ROM, its template, and the address of the next instruction. The rest are known only while the program runs: the registers, RAM, and anything a device returns. A value's binding time decides the earliest moment its work can be done, and so how often it must be done. Work done at run time is repeated on every execution. Work done when the code is known is done once per instruction, or once per address.

An engine that runs guest code spends part of its time choosing what to run next. **Dispatch** is that choice: reading the next opcode, finding the code for it, and transferring control there. In the compiled-templates engine of §3.6, each instruction is one C function, and dispatch is a table lookup and an indirect call, in a loop that also tests for interrupts and the horizon, applies EI's delay and reads the opcode through the bus. On RV32, for `sieve`, that engine spends 19.6 host instructions per M-cycle in its dispatch loop, about 37 per guest instruction, and 14.5 in the templates themselves. Most of its work is dispatch, and dispatch depends only on the code.

## 3.2 Binding-time analysis

A template can be read with its inputs divided in two. Suppose the instruction's bytes and its address are known, and nothing else. Every expression whose leaves are constants, operand bytes or PC can then be computed before the program runs; every other expression must wait. This is a dataflow analysis over the two-point lattice static ⊑ dynamic: a leaf is static if it is a constant, an operand byte or PC, an operation is the join of its operands, and a statement whose expressions are all static can be done in advance.

<!-- fig: 03-bta -->

**Figure 3.1.** Three templates at known addresses with known bytes. Grey parts are static, computable before the program runs; black parts are dynamic. On the right, in red, is what the specializer of §3.3 leaves for run time. The opcode and operand fetches become `tick`: the bytes are known, but the CPU still spends the cycles. Grey marks values only: every fetch and tick keeps its cycle at run time, and a static assignment under a dynamic `if`, like JR's PC, is computed in advance but stays under the `if`.

Running the static parts in advance is partial evaluation. **Partial evaluation** runs a program on part of its input and produces a program that, given the rest of the input, computes what the original would have computed on all of it ([Jones, Gomard and Sestoft, 1993](https://www.itu.dk/people/sestoft/pebook/)). The program it produces is the **residual program**. Here the program is a template, the part of its input given early is the instruction's bytes and address, and the residual programs are the red listings of Figure 3.1. `JR NZ, e8` keeps its test of FZ, because FZ is dynamic, but both of its possible next addresses are constants. `LDH [n8], A` becomes a store to the constant address 0xFF43, whose class the bus map gives without running anything. `CALL n16` pushes the constant return address 0x015B and sets PC to 0x4000; only SP remains to be computed.

> **Try it.** Open [one instruction, specialized](lab:sketch?id=03-binding/known&op=134&known=HL&value=49152) and change what else is known. With HL known, `ADD A, [HL]` loads from the constant address 0xC000, a private address, so the access can be a plain memory read, with no lookup of its region at run time. With A known instead, the address is dynamic again, and only the operand that came from A is folded into the addition.

**Staging** is writing a program so that each part of it is in the stage where its inputs become known ([Taha and Sheard, 2000](https://doi.org/10.1016/S0304-3975%2800%2900053-0)). The specification was staged in Chapter 1, by one decision: the decoder reads only opcode bytes, operand bytes are `imm(i)` in the body, and PC is set past the instruction before the body runs. Each of these puts a value that depends on the code where the analysis can see it. Had the specification computed jump targets from the bytes in memory at run time, every target would depend on a load. An analysis that knows nothing about memory, like the one above, would find each of them dynamic, and the specializer of §3.3 recovers them only for code in ROM. With `imm(i)`, the bytes are static by construction.

## 3.3 A specializer for sem

The specializer in `lib/sem/specialize.js` does not perform the binding-time analysis as a separate pass. It decides while it runs, value by value: if every input to an operation turned out to be known, it computes the result; otherwise it emits the operation. A partial evaluator that decides as it goes is called online, and one that runs the analysis first is called offline. An online specializer for `sem` is the evaluator with a second kind of value. Here is Chapter 1's evaluator for expressions, which computes a number:

```js
function evalExpr(e, env) {
  switch (e.k) {
    case 'const': return e.v;
    case 'loc': return env.st[e.name];
    case 'tmp': return env.tmp[e.name];
    case 'imm': return env.imm[e.i];
  }
```

And here is the specializer's version, which returns a constant when it can and an expression for run time when it cannot:

```js
  const pe = (e, env, tmps) => {
    switch (e.k) {
      case 'const': return e;
      case 'loc': return env.get(e.name);
      case 'tmp': return tmps.get(e.name);
      case 'imm': return Object.freeze({ k: 'const', w: 8, v: tmps.get(`#imm${e.i}`) });
    }
    if (e.op === 'ite') {
      const c = pe(e.a[0], env, tmps);
      if (c.k === 'const') return pe(c.v ? e.a[1] : e.a[2], env, tmps);
    }
    const a = e.a.map((x) => pe(x, env, tmps));
    if (e.op === 'slice' && a[0].k === 'op' && a[0].op === 'concat') {
      const [hi, lo] = a[0].a;
      if (e.lo === 0 && e.n === lo.w) return lo;
      if (e.lo === lo.w && e.n === hi.w) return hi;
    }
    const node = Object.freeze({ ...e, a: Object.freeze(a) });
    if (a.every((x) => x.k === 'const')) return Object.freeze({ k: 'const', w: e.w, v: S.evalExpr(node, { st: {}, tmp: {}, imm: [] }) });
    return node;
  };
```

Constants are computed by the evaluator itself, so the specializer cannot disagree with the definition about what an operation means. The specializer adds two simplifications of its own. It chooses the arm of an `ite` whose condition is known, and it recognizes that a slice selecting exactly one half of a concatenation is that half. That second rule turns a register pair that is put together and then split again, as `PUSH BC` does with `{B, C}[15:8]`, back into the register it came from.

For statements, the specializer keeps an environment in which each location has one of three values. It may be a constant, a residual temporary that holds a value computed at run time, or the location itself, unchanged since the block began. Writes to locations go into the environment, not into the residual program. The residual program writes each changed location once, at the exit. Fetches from static memory become ticks. A load from a constant address in static memory becomes a constant and a tick, and every other load stays a load. Stores always stay. Static memory, the effect class of §1.4, is what makes a byte static in the binding-time sense: in ROM, its value is known as soon as the code is.

The specializer follows the guest's instructions from a starting address, carrying the environment from one instruction to the next. PC stays a constant as long as each instruction's successor is known. It stops after an instruction that leaves PC unknown (`RET`, `JP HL`), that branches on a dynamic condition, or that writes IME, EIP, MODE, HBUG, IE or IF. It also stops after a store to a shared, device or remap region, because such a store can change what the devices do next. It stops before an instruction whose bytes are not in static memory. A branch whose condition is known is not a stop: the specializer follows the arm it takes, so a loop whose counter is still a constant is unrolled. To keep that finite, a block also stops after 32 instructions. The address at which a block starts, together with the ROM bank it was specialized under, is its **specialization point**: the key under which the machine keeps the block and finds it again.

Here is the residual program for the inner loop of `crc`, which starts at 0x015F with `SLA E; RL D; JR NC, e8`. Their three templates have 25 statements between them:

```
  tick 2
  let r0 = {E[6:0], 0}
  let r1 = E[7]
  tick 2
  let r3 = {D[6:0], r1}
  let r4 = D[7]
  let r5 = (r3 == 0)
  tick 2
  if (r4 == 0)
    tick
    D := r3
    E := r0
    PC := 0x16D
    FZ := r5
    FN := 0
    FH := 0
    FC := r4
  else
    D := r3
    E := r0
    PC := 0x165
    FZ := r5
    FN := 0
    FH := 0
    FC := r4
```

`SLA E` computes all four flags, and `RL D` overwrites all four; the only one it reads first is FC. The residual program computes only the second set. (The specializer emits SLA E's FZ as `r2`. Once RL D's value replaces it in the environment nothing reads it, and a dead-code pass removes it; every listing in this chapter is printed after that pass.) The bit that `SLA E` shifts out reaches `RL D` as the temporary `r1`, without passing through FC. The two possible next addresses are constants, and each exit writes each changed location once. The ticks keep the M-cycles at the counts the timing pass gives for the templates: 6 M-cycles when the jump is not taken, 7 when it is. An analysis that keeps the timing pass exact for the residual program keeps it exact for every sync access in it. Counted whole, the residual is barely shorter than its templates, 24 statements against 25, because each exit repeats the writes. What shrinks is a path: 16 or 17 statements against 23 or 25, with no fetch, no decode and no flag that is overwritten.

> **Try it.** Open [the blocks a program runs](lab:sketch?id=03-binding/blocks&program=crc&block=4) and step through them with the arrows. Each block shows its guest instructions and the residual program the machine compiled for it. Compare the statements on one path; where a block branches, the residual can be longer than its templates.

A store through HL raises a question the specializer cannot answer: the address is dynamic, so its class is too. A store to a device register must end the block, and a store to work RAM need not. The specializer emits a class check after such an instruction and goes on in the check's other arm. A **class check** is that test: whether a store's address, known only at run time, lies in a shared, device or remap region. The block at `sieve`'s loop head, 0x015A, which fills work RAM, shows it. (The block before it, at 0x0151, runs the first passes of the loop with HL still a constant, and needs no check.)

```
  tick 3
  store {H, L}, 1
  let r0 = ({H, L} + 1)[15:8]
  let r1 = ({r0, L} + 1)[7:0]
  if sync({H, L})
    A := 1
    H := r0
    L := r1
    PC := 0x15D
  else
    tick 2
    let r2 = ({B, C} - 1)[15:8]
    let r3 = ({r2, C} - 1)[7:0]
    tick 2
    let r4 = (r2 | r3)
    let r5 = (r4 == 0)
    tick 2
    if (r5 == 0)
      tick
      A := r4
      B := r2
      C := r3
      H := r0
      L := r1
      PC := 0x15A
      FZ := r5
      FN := 0
      FH := 0
      FC := 0
    else
      A := r4
      B := r2
      C := r3
      H := r0
      L := r1
      PC := 0x162
      FZ := r5
      FN := 0
      FH := 0
      FC := 0
```

`sync(...)` is how the listing prints a 1-bit expression of the address: true if the address lies in a shared, device or remap region. It is built from the bus map's own ranges. `LD A, 1` made A the constant 1, so the store's value is a constant too. Chapter 6 turns this check into a general mechanism, and here it is the only place a block can leave early.

The machine of Chapter 2 runs these blocks when asked to (`engine: 'blocks'`). At an instruction boundary with no interrupt pending, it looks up the block at PC under the current mapping, specializing one the first time, compiles its residual program to a JavaScript function, and runs it in place of single steps. For all six of the book's programs, the three of Chapter 2 over four frames and the three here to completion, the block engine produces the same timed trace and the same final state as stepping, and the same memory or the same picture. `sieve` runs as 9,611 block executions in place of 47,895 instruction steps, from 17 specialization points.

## 3.4 Memory promises

A static region is static only "while the current bank mapping holds" (§1.4). The specializer folds a fetch or a load from 0x4000 to 0x7FFF using the bytes of whichever bank is mapped there when it runs. The block it produces is valid only while that bank stays mapped. A **memory promise** is such a condition: a fact about memory that a residual program assumes and that a later write could make false. The specializer records one whenever it reads a byte from the switchable bank, and the machine keeps those blocks per bank. A block whose bytes all came from 0x0000 to 0x3FFF, which every mapping shows, is kept once.

`banks` exercises this. Its main loop maps bank 1, calls 0x4000, maps bank 2, calls 0x4000, and so on, and the routine at 0x4000 in each bank sums a different table. The specializer makes 23 blocks for it, and 15 of them carry a promise. Three of those start in bank 0, at the three `CALL n16` instructions. A `CALL` to a constant address leaves PC known, so each block runs on into the routine of the bank that was just mapped, and promises that bank. The store to 0x2000 that selects the bank is a store to a remap region, so it ends the block before it. The next block is looked up under the new mapping.

The promise is checked where the block is found: the machine looks up a block under the bank mapped at that moment, and a block made under another bank is simply not found. Nothing inside the residual program checks it. This works because the only write that can break the promise, the bank-select store, ends the block that contains it.

Code in RAM gets no blocks. Its bytes are in a private region, so the specializer finds them dynamic and stops before the first instruction. The machine steps such code instruction by instruction. A promise about RAM would have to be broken by any store to the bytes it covers, the problem of self-modifying code (§6.5).

## 3.5 Folding the probes

Before running each instruction, an interpreter must check for two things: an interrupt that is pending and enabled, and a horizon (§2.4) that the CPU has reached. Call that check a probe. A block of instructions has the same obligation at each of its instruction boundaries, but its cycle counts are static: the timing pass gives the longest path through the residual program. If the CPU's time plus the block's longest path does not reach the horizon, no device can request an interrupt before the block ends. And no instruction inside the block can enable one, because writes to IME, IE and IF end blocks. **Probe folding** replaces the probes at a block's instruction boundaries with one probe at its entry. The test is `t + 4 × max cycles ≤ horizon`, and if it fails the machine steps one instruction instead. `sieve` makes 47,895 probes when stepped and 9,612 as blocks. All but the first succeed: the machine starts with its horizon at 0, so its first instruction is always stepped.

The horizon counts only interrupts that IE enables (§2.4), and that is what makes it safe to fold the probes. A request whose bit is clear in IE changes nothing but IF, and a program that reads IF does so through a sync point, which catches the devices up. IE can change only through the bus, at a sync point, where the horizon is recomputed. For Chapter 2's programs nothing changes, since they enable the interrupts their devices request. For this chapter's programs, which run with IE clear, the horizon is infinite. Probes then never fail, and blocks are never cut short by a VBlank.

The class checks of §3.3 are the other run-time test a block makes. A probe asks whether a device may need the CPU; a class check asks whether a store just reached a device. Unlike probes, class checks cannot be folded, because the address is known only when the store runs. Chapter 2's effect bitsets give the candidates: the stores whose bitset contains `unknown`, less those whose address the specializer made constant. A load with an unknown address gets no check in the residual program; the bus handler looks its region up when it runs.

Chapter 2 hoped (§2.6) that blocks would remove most of the unknown addresses. They remove those through HL where HL was set from a constant in the same block, like the load from 0xFF80 in `wave`'s handler. Stack accesses stay unknown, because SP is not known when a block starts, and so does a load through HL whose low byte was computed at run time. Of the 10 unknown accesses in `wave`'s handler, 9 remain. Chapter 7 returns to them: a static recompiler that analyses the whole program can often bound SP.

## 3.6 Four engines

Each engine below is generated from the specification. Each one is the previous one with one more input bound earlier. `tools/host/tiers.js` writes each as C, compiles it with clang for RV32IM at `-O2`, runs each guest program to completion on the RV32 interpreter of §P.5, and checks the program's result and the total M-cycles against the JavaScript machine.

- **evaluator**: Chapter 1's reference semantics in C. The templates are serialized as tables, and a tree-walking evaluator interprets them: nothing is bound in advance, not even the template.
- **compiled templates**: one C function per template, generated from it, chosen by a table indexed by the opcode. The template is bound: this is the compiled twin of §1.6, written in C for RV32.
- **predecoded**: the same functions, but each instruction is decoded once, the first time its address is reached, and kept in a cache indexed by address with its operand bytes. **Predecoding** is this: decoding each instruction once and storing the result for later visits. Here the instruction's bytes and its handler are bound per address. **Threaded code**, in Bell's original sense, is a program stored as a sequence of addresses of routines, each of which ends by jumping to the next ([Bell, 1973](https://doi.org/10.1145/362248.362270)); an emulator's predecoded cache of handler addresses is its descendant. This engine keeps a central loop that calls each handler and returns to it, so it measures predecoding alone. Threading proper would also remove the loop's call and return; Chapter 6 builds that.
- **specialized blocks**: one C function per block from the specializer's residual programs, chosen by a table indexed by address and bank. The bytes, PC and every value computed from them are bound per specialization point, across instructions.

The C for the block engine is written before the run, from the blocks the JavaScript machine specialized while running the same program, so its counts leave out the cost of specializing; Chapter 6 measures what translating during the run costs (§6.3). The predecoded engine decodes during the run, and its counts include the decoding. None of the C engines simulates the devices: these programs keep interrupts off, and an access that would be a sync point only calls an empty function.

A **tier** is one of several engines that a system keeps for the same guest code, each spending more on translation to run faster. The four engines are candidate tiers. Chapter 6's JIT threads the predecoded engine for its first tier and compiles the templates ahead of time for its second.

<!-- fig: 03-tiers -->

**Figure 3.2.** Host instructions per guest M-cycle for the four engines on the three programs, on RV32IM, counted by the RV32 interpreter of §P.5. Each bar ends at the total; its light part ends at the count spent in the dispatch loop alone, which chooses what to run next. The scale is logarithmic, so the light part's length overstates its share; the shares are in the text.

| RV32 instructions per M-cycle | `sieve` | `crc` | `banks` |
|---|---|---|---|
| evaluator | 421.4 | 409.4 | 449.3 |
| compiled templates | 34.2 | 33.4 | 37.9 |
| predecoded | 31.4 | 29.8 | 33.8 |
| specialized blocks | 10.2 | 7.6 | 11.7 |

Binding the template is worth a factor of about 12: the evaluator walks a tree for every operation, and a compiled template is straight-line C. Binding the bytes per address, as the predecoded engine does, saves only 8 to 11 percent, and not where one might expect. Its loop costs more than the one it replaces, 23 to 26 host instructions per M-cycle against 20 to 24, because finding the cache entry costs more than reading the opcode and indexing a table. The saving comes from the templates, which no longer read their operand bytes and cost 42 to 55 percent less; the dearer loop takes back 30 to 57 percent of that. Binding PC and the bytes across a whole block is worth another factor of 2.9 to 3.9. Its dispatch loop runs once per block, once every 3.7 to 5 instructions, and it costs 3.5 to 5.8 host instructions per M-cycle, where the predecoded loop costs 23 to 26.

The deferred writes contribute little on their own. A variant of the block engine that writes every location as soon as its template does, as an interpreter must, costs 10.5, 7.8 and 11.8 host instructions per M-cycle, within 4 percent of the deferring one. clang removes the computations whose results nothing reads, so the specializer's own removal of dead temporaries changes no count either. What specialization contributes is that a block is one function. In the templates each flag is stored at the end of a separately called function, and the compiler must keep the store. In a block, eager or not, clang deletes a flag store that a later one overwrites before anything reads it. Deferring the writes matters more in the JavaScript machine, which has no such compiler behind it, and in any translator without one; Chapter 6's second tier is one, and does not defer them (§6.3).

**Lazy flag evaluation** is the interpreter's way to save that work at run time. An instruction that sets flags records its operands and its operation, and the flags are computed only when some instruction reads them. QEMU's translator keeps the condition codes of the x86 this way ([Bellard, 2005](https://www.usenix.org/legacy/event/usenix05/tech/freenix/bellard.html)). Specialization does the same at translation time, within a block: the flag writes to the state, counted in the JavaScript machine, fall from 523,456 to 262,024 for `crc`, and from 60,787 to 38,432 for `sieve`. On RV32, clang already removes most of them, which is why deferring gains under 4 percent there. Across block boundaries, which flags are dead is a question for a liveness analysis, which Chapter 5 asks.

## 3.7 One specializer, three times

Futamura observed that specializing an interpreter to a program compiles the program ([Futamura, 1971; reprinted 1999](https://doi.org/10.1023/A:1010095604496)). Write $[\![p]\!]$ for the function a program $p$ computes, and $\mathit{mix}$ for a specializer, so that $[\![\mathit{mix}]\!](p, s)$ is $p$ specialized to its static input $s$. The **Futamura projections** are three equations:

$$
\begin{aligned}
\mathit{target} &= [\![\mathit{mix}]\!](\mathit{int}, \mathit{source}) \\
\mathit{compiler} &= [\![\mathit{mix}]\!](\mathit{mix}, \mathit{int}) \\
\mathit{cogen} &= [\![\mathit{mix}]\!](\mathit{mix}, \mathit{mix})
\end{aligned}
$$

The first says that a specialized interpreter is a compiled program. The second says that a specializer specialized to an interpreter is a compiler. The third says that a specializer specialized to itself turns interpreters into compilers. This chapter uses the first projection twice, through its results. The function `compileStmts` returns for a template is the evaluator specialized to that template, and each residual block is the CPU's step function specialized to a run of ROM. A program that takes the static input of $p$ and returns $p$ specialized to it is a **generating extension** of $p$. The programs that produce those results, `compileStmts` and the block specializer, are generating extensions of the evaluator and of the step function, written by hand instead of obtained by the second projection. Writing program generators by hand rather than by self-application is an established route, chosen for the control it gives over the residual code ([Birkedal and Welinder, 1994](https://doi.org/10.1007/3-540-58402-1_15)).

An interpreter, a JIT and a static recompiler then differ only in when the block specializer runs. The interpreter, any of the first three engines of §3.6, never runs it. The JIT runs it when execution first reaches a specialization point, under the mapping in force at that moment; the machine's block engine is such a JIT, in JavaScript. (Chapter 6's JIT, built in C to be measured on RV32, runs only the specializer's first step at that moment, binding each instruction's bytes and address.) A static recompiler runs it on every specialization point before the program starts. This JIT and the static recompiler run the same residual programs; what differs is who pays for producing them, and what is known at the moment they are produced. Chapter 6's JIT does not, since it keeps no value in a register from one instruction to the next. (Chapter 7's static recompiler uses that difference: its analysis knows registers at a block's start that a JIT meeting the block for the first time does not, §7.5.) The predecoded engine is the same idea at the grain of one instruction: it binds each instruction's bytes when execution first reaches it.

<!-- fig: 03-when -->

**Figure 3.3.** When the specializer runs, for `banks`, by guest time. The JIT, the machine's block engine, specializes 22 of its 23 blocks in the program's first 1,500 M-cycles and the last one at the end, where the program stores its result. A static recompiler would specialize them all before the first instruction. The red marks are blocks that depend on the ROM bank mapped at 0x4000.

The static recompiler's column hides a difficulty. Figure 3.3 gives it the blocks the JIT found by running the program, and a static recompiler has no run to learn from. It must find every specialization point, and every bank each one can run under, from the ROM alone. That is code discovery (Chapter 7). The JIT's column hides the opposite cost: it pays for translation while the program runs, which Chapter 6 measures in the cost unit.

Two other routes lead from an interpreter to compiled code, and both start from an interpreter rather than a specification. Meta-tracing, as in PyPy's RPython toolchain, records the operations an interpreter performs while it runs a hot loop of the guest program, and compiles that trace ([Bolz et al., 2009](https://doi.org/10.1145/1565824.1565827)). Truffle and Graal partially evaluate an interpreter written as an abstract syntax tree at run time, which is the first projection applied while the program runs ([Würthinger et al., 2017](https://doi.org/10.1145/3062341.3062381)). Both work for any interpreter, at the cost of recovering, by observation or by analysis of the interpreter's code, what a specification in `sem` states directly: which values are static, and when each access happens.

## 3.8 Toward a reusable API

- `specializeBlock(machine, code, pc, opts)` returns a block: its instructions, its residual program as a template (`tpl`), its longest and shortest paths in M-cycles, why it ended, and its memory promise, if any. `opts.known` adds known locations; `opts.eager` writes locations as the templates do; `opts.maxInstrs` (default 32) bounds its length.
- `deadCode(stmts)` removes residual temporaries nothing reads; `showResidual(stmts)` prints a residual program with its class checks as `sync(...)`.
- `new Machine(rom, { engine: 'blocks' })` runs blocks where it can, with one folded probe each, and keeps them by specialization point.
- `stmtsC` and `exprC` in `lib/host/c.js` write `sem` as C; `tools/host/tiers.js` builds the four engines for RV32, and Chapters 4 and 5's engines with them, and counts their host instructions; `node tools/host/tiers.js` writes `checks/out/tiers.json`.

## Key points

- An instruction's bytes, template and successor address are known when the code is known; everything an interpreter does with them is repeated work, and in a compiled-templates interpreter it is most of the work.
- A binding-time analysis divides each template into parts computable before the program runs and parts left for run time; partial evaluation runs the first and emits the second as a residual program.
- The specializer is the evaluator with a second kind of value, so it agrees with the definition about every constant it computes. It keeps locations in an environment and writes each changed one once, at the block's exit.
- Folding a read from switchable ROM is valid only under a memory promise about the mapping; keying blocks by bank and address checks it, because the only write that breaks it ends its block.
- A block's static cycle count lets one probe at its entry replace one per instruction. Stores to addresses known only at run time keep a class check, which cannot be folded.
- On RV32, the evaluator costs 409 to 449 host instructions per M-cycle, compiled templates 33 to 38, predecoded templates 30 to 34 and specialized blocks 7.6 to 11.7.
- An interpreter, a JIT and a static recompiler are the same block specializer run never, at first execution, and before the program starts.

## Further reading

- Neil D. Jones, Carsten K. Gomard and Peter Sestoft, [*Partial Evaluation and Automatic Program Generation*](https://www.itu.dk/people/sestoft/pebook/) (Prentice Hall, 1993; free online): binding-time analysis, online and offline specialization, and the Futamura projections, in full.
- Yoshihiko Futamura, "[Partial Evaluation of Computation Process: An Approach to a Compiler-Compiler](https://doi.org/10.1023/A:1010095604496)", reprinted in Higher-Order and Symbolic Computation, 1999: the three projections, in the original.
- James R. Bell, "[Threaded Code](https://doi.org/10.1145/362248.362270)", Communications of the ACM, 1973: the dispatch technique, from the source.
- Carl Friedrich Bolz, Antonio Cuni, Maciej Fijałkowski and Armin Rigo, "[Tracing the Meta-Level: PyPy's Tracing JIT Compiler](https://doi.org/10.1145/1565824.1565827)", ICOOOLPS 2009: meta-tracing.
- Thomas Würthinger et al., "[Practical Partial Evaluation for High-Performance Dynamic Language Runtimes](https://doi.org/10.1145/3062341.3062381)", PLDI 2017: partial evaluation of interpreters at run time, in production.
