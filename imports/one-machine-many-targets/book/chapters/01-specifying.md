# Specifying the machine

Every engine in this book is checked against one definition of what the Game Boy's CPU does. This chapter writes that definition as data, in a small language called `sem`, generates an interpreter from it, and checks the interpreter against an independently written one: on every input for 472 of the 511 instructions, and on a million sampled inputs for each of the rest. By the end you can read any of the SM83's 511 instruction templates, say which of its effects other hardware can observe and at which M-cycle, and state precisely what a faster engine must preserve. Of the three threads of §P.3, the chapter advances observation.

## 1.1 A machine is a transition function

An engine that runs Game Boy programs must do what the Game Boy does, so the first task is to say what that is in a form a program can check. Two familiar forms fall short. A hardware manual describes each instruction in prose and tables, and leaves out what its authors thought obvious: the order of two writes, the cycle on which a read happens. An existing emulator's source code is precise, but it mixes what the hardware does with how that emulator chose to compute it, and nothing in the code says which is which. This book needs a definition that is precise like code and says only what the hardware does.

Start with what the CPU holds. A **location** is a named piece of state with a width in bits. The SM83 has 19:

| Locations | Width | Meaning |
|---|---|---|
| `A B C D E H L` | 8 | the general registers; `H` and `L` together hold an address |
| `SP PC` | 16 | stack pointer and program counter |
| `FZ FN FH FC` | 1 | the four flags: zero, subtract, half carry, carry |
| `IME` | 1 | interrupt master enable |
| `EIP` | 1 | set by EI; it becomes `IME` one instruction later |
| `MODE` | 2 | running, halted, stopped, or locked by an illegal opcode |
| `HBUG` | 1 | the HALT bug is armed (§1.3, Chapter 2) |
| `IE IF` | 8 | which interrupts are enabled, and which are requested |

The hardware keeps the four flags in the upper half of one 8-bit register, F. Splitting them into four locations costs nothing, because F can always be assembled from them, and it lets a later pass say "nobody reads `FH`" without reasoning about bit 5 of F. Chapter 5 depends on exactly that.

The CPU reaches everything else through its **bus**: a 16-bit address goes out, and a byte comes back or is written. Not every address is memory. In **memory-mapped I/O**, some addresses select registers of other hardware, so reading or writing them acts on that hardware. On the Game Boy the addresses 0xFF00 to 0xFF7F are such registers; reading 0xFF44, for example, returns the line the picture processing unit is drawing, which changes while the CPU runs. Two of the locations above are such registers too: IE is also at 0xFFFF and IF at 0xFF0F. The specification keeps them as locations so that the CPU's interrupt logic, and the passes of later chapters, can read them directly, and a bus access to either address reads or writes the location.

The cartridge also sits on the bus, and it can change what the bus shows. In **bank switching**, a write to a control address selects which part of a larger memory appears in a fixed address window. The MBC1 cartridge controller maps one 16 KB bank of the ROM at 0x4000 to 0x7FFF, and a write to any address from 0x2000 to 0x3FFF selects which bank that is. After such a write, the same address returns different bytes.

The **machine state** is the CPU's 19 locations together with everything behind the bus: memory, the cartridge's bank register, and the state of the other hardware. This chapter specifies the CPU's part. The **transition function** takes the CPU's locations, and the answers its bus reads receive, to its next locations and the list of bus accesses it made, each stamped with the M-cycle at which it happened. It does this by executing one instruction. A definition of the SM83 is a definition of this function. Because a load returns whatever is behind its address, and a store may act on other hardware, the bus is part of the definition, not a detail to add later. The specification therefore declares its bus as data, one region at a time, with what a read and a write of each region may do. Chapter 2 adds the state behind the bus and the time since the run began.

<!-- fig: 01-bus -->

**Figure 1.1.** The bus map the specification declares, drawn from `lib/sm83/spec.js`. The top strip is all 65,536 addresses to scale; the bottom strip enlarges the last 512, where the small regions are. The regions: `rom0`, the fixed ROM bank; `romx`, the switchable bank; `vram`, video RAM; `sram`, RAM on the cartridge; `wram`, work RAM; `echo`, a mirror of work RAM; `oam`, the sprite table; `unusable`; `io`, device registers; `hram`, high RAM; and `ie`, the interrupt enable register at 0xFFFF. Under each name is the effect class (§1.4) of its reads and of its writes. The red regions, `io` and `ie`, are device registers; with writes to ROM addresses, which remap the cartridge, they are where one access acts on other hardware at once.

## 1.2 Semantics as data

The independent interpreter in `lib/sm83/independent.js` is a definition of the transition function too: 182 lines of JavaScript that run one instruction. It answers one question well: given this state, what is the next one? This book asks more questions than that. Which locations does an instruction read? Which of its bus accesses could other hardware observe, and at which cycle? Which of its work depends only on the instruction's own bytes, so that it could be done once, before the program runs? Which flags does nothing ever read? Answering any of these from the JavaScript would mean parsing JavaScript. If the semantics are data, each question is a pass of a few dozen lines over that data.

Writing instruction semantics as data is an established practice. Sail ([Armstrong et al., 2019](https://github.com/rems-project/sail)) is a full language in which the Arm, RISC-V and CHERI architectures are specified and from which emulators and theorem-prover definitions are generated. Arm publishes its architecture in its own specification language, ASL. Ghidra's SLEIGH describes processors for disassembly and translates each instruction to p-code, a small intermediate language; QEMU's TCG does the same for dynamic translation ([Bellard, 2005](https://www.usenix.org/legacy/event/usenix05/tech/freenix/bellard.html)). This book uses a much smaller language, because the same language will also be what Chapter 3's specializer produces, and a language a program must produce should have few constructs.

That language is **sem**. A value is an unsigned integer of a declared width, from 1 to 32 bits. Expressions are trees with four kinds of leaf and thirteen operations, and every operation states the width of its result:

| Group | Members | Widths |
|---|---|---|
| Leaves | `const(w, v)`, `loc(name)`, `tmp(name)`, `imm(i)` | as declared; `imm(i)` is byte i of the instruction, 8 bits |
| Arithmetic and bitwise | `add` `sub` `and` `or` `xor` `not` | w → w, wrapping modulo 2^w |
| Comparison | `eq` `ult` | w, w → 1 |
| Selection | `ite(c, x, y)` | 1, w, w → w |
| Bit layout | `slice(x, lo, n)` `concat(hi, lo)` `zext(x, n)` `sext(x, n)` | as named |

Statements run in order: `let t = e` names a value, `loc := e` writes a location, `ifetch i` reads byte i of the instruction from the bus, at the instruction's start address plus i, and makes it available as `imm(i)` to the statements after it, `t = load a` and `store a, v` read and write the bus, `tick n` spends n cycles with no access, and `if c then … else …` chooses between two lists of statements.

Listings print these operations in the shorter forms of the table in §P.4: `slice(v, 0, 7)` prints as `v[6:0]`, `zext(x, 9)` as `zext9(x)`, `concat(hi, lo)` as `{hi, lo}`, and `imm(1)` as `imm1`. The language has no shifts, rotates or carry flags; they are bit layout. A rotate left through carry is `concat(v[6:0], FC)`. A carry out of bit 7 is the top bit of a 9-bit sum, `slice(add(zext(a, 9), zext(b, 9)), 8, 1)`. Writing carries as wider additions keeps one fact visible that a later pass needs: a flag is a bit of a sum the instruction already computes.

Here is how the specification builds the sixteen INC and DEC instructions on 8-bit operands, exactly as `spec.js` writes them. `z` and `y` are fields of the opcode, bits 2 to 0 and 5 to 3 (§1.3), and `R8[y]` is the operand that field selects; `T(mnemonic, length, body)` makes a template (§1.3), `c8(1)` is the 8-bit constant 1, `let_` writes a `let`, and `t('v')` reads the temporary `v`:

```js
if (z === 4 || z === 5) {
  const inc = z === 4;
  return T(`${inc ? 'INC' : 'DEC'} ${R8[y]}`, 1, [
    ...readR8(y, 'v'), let_('r', inc ? add(t('v'), c8(1)) : sub(t('v'), c8(1))), ...writeR8(y, t('r')),
    ...flags({ z: isZero(t('r')), n: inc ? 0 : 1, h: inc ? eq(slice(t('v'), 0, 4), c(4, 15)) : isZero(slice(t('v'), 0, 4)) }),
  ]);
}
```

`readR8` and `writeR8` turn the operand field into a location, or into a bus access when the field names `[HL]`. `flags` writes the flags it is given and leaves the others untouched: INC does not mention `FC`, so it neither reads nor writes it. For `INC B` the builder produces the following, as the printer lists it:

```
op:04  INC B  (1 byte)
  decode: ifetch 0
  let v = B
  let r = (v + 1)
  B := r
  FZ := (r == 0)
  FN := 0
  FH := (v[3:0] == 0xF)
```

Follow it with `B = 0x0F`: `v` is 0x0F and `r` is 0x10, so `B` becomes 0x10, `FZ` 0 and `FN` 0, and `FH` is 1 because the low four bits of `v` are 0xF, so adding 1 carries out of bit 3. `FC` keeps whatever it held. The evaluator in `lib/sem/core.js` computes exactly this; the printed values come from running it.

The builder checks widths while it builds, so a mistake cannot reach a run. Asking it to write the 16-bit `SP` into the 8-bit `A` fails at once with `set A: width 16, location 8`. It also refuses to read a temporary before the `let` that defines it; while the specification was being written, that rule caught two instructions whose statements were assembled in the wrong order.

## 1.3 Templates and the decoder

A **template** is the semantics of one instruction: an id, a mnemonic, a length in bytes, the fetches that read its opcode bytes, and a body. The SM83 has 511. The 256 one-byte opcodes give 255 templates, because 0xCB is not an instruction but a prefix: it selects a second table of 256 instructions, each two bytes long. Eleven one-byte opcodes are illegal, and their body is the single statement `MODE := 3`, which locks the CPU. HALT is a write to MODE too: it stops the CPU until an interrupt is requested. If interrupts are disabled and one is already pending, it does not stop; it arms the HALT bug instead, and the next opcode byte is read twice. Templates describe instructions only. What the CPU does between them, turning EIP into IME, entering a requested interrupt, and waiting while halted, is the machine step, which Chapter 2 writes in `sem` beside them.

The **decoder** reads only opcode bytes: one, or two after the prefix. It names a template, and the body then fetches whatever **operand bytes** the instruction has and reads them as `imm(1)`, `imm(2)`. Before the body runs, `PC` is set to the address after the instruction. This order matches what a jump needs. In `JR NZ, e8`, the target is the address of the next instruction plus a signed offset:

```
op:20  JR NZ, e8  (2 bytes)
  decode: ifetch 0
  ifetch 1
  if (FZ == 0)
    tick
    PC := (PC + sext16(imm1))
```

The separation of decoding from operands looks like bookkeeping, but it is the property Chapter 3 is built on. When the instruction's bytes are known before the program runs, every `imm(i)` is a constant, and everything computed only from constants can be computed then. `lib/sem/fold.js` does that and nothing else: it replaces each `imm(i)` with a byte and evaluates every subtree whose leaves are all constants, using the evaluator itself. Bound to the bytes `E0 40`, the template of `LDH [n8], A` becomes:

```
op:E0  LDH [n8], A                     bound to the bytes E0 40
  ifetch 1                             ifetch 1
  store (0xFF00 + zext16(imm1)), A     store 0xFF40, A
```

The address is now a constant, so a pass can look it up in the bus map: 0xFF40 is in the `io` region, a device register (the LCD's control register). The fetch stays: knowing the byte does not remove the cycle the hardware spends reading it.

The one-byte table is regular. Splitting an opcode into fields x (bits 7 and 6), y (5 to 3) and z (2 to 0), the quarter with x = 1 is `LD r, r'` with y and z naming the registers, and the quarter with x = 2 applies the ALU operation y to `A` and register z. The specification is written along those fields, so 63 load templates come from one line of code (the 64th cell, 0x76, is HALT) and 64 ALU templates from another. The CB table is more regular still: rotates and shifts, then BIT, RES and SET, each over the eight operands.

<!-- fig: 01-opmap -->

**Figure 1.2.** The M-cycles each template takes, computed by the timing pass (§1.4) over all 511 templates. Red cells take a different number of cycles depending on a condition, shown as taken/not taken; there are 16, the conditional forms of JR, JP, CALL and RET. Filled cells are the 11 illegal opcodes, and CB marks the prefix. In the CB table, the columns ending in 6 and E operate on memory at `[HL]` and take 3 or 4 cycles, where the register forms take 2.

> **Try it.** Open [the template explorer](lab:sketch?id=01-specifying/explorer&op=196) and step through the opcodes. Each template shows what it reads and writes, and the M-cycle of each of its bus accesses, all derived from the specification.

## 1.4 Time and effects

Other hardware on the Game Boy runs on the same clock as the CPU and reads the same memory. Whether a game's picture is right can depend on the cycle at which the CPU wrote a video register, so a definition that gives only the final state of each instruction is not enough. It must also say when each bus access happens.

The CPU's unit of time is the M-cycle (§P.2), one bus cycle. Each `ifetch`, `load` and `store` takes one M-cycle and `tick n` takes n. The body of a template is one ordered sequence of statements, so the M-cycle of an access is the number of cycles spent by the timed statements before it, starting from the opcode fetch at cycle 0. Time needs no construct of its own: it is position in the body. The timing pass in `lib/sem/core.js` walks every path through a body and returns each timed statement with its cycle. For `CALL NZ, n16`:

```
op:C4  CALL NZ, n16  (3 bytes)
  decode: ifetch 0
  ifetch 1
  ifetch 2
  if (FZ == 0)
    tick
    store (SP - 1), PC[15:8]
    store (SP - 2), PC[7:0]
    SP := (SP - 2)
    PC := {imm2, imm1}
```

<!-- fig: 01-call -->

**Figure 1.3.** `CALL NZ, n16` M-cycle by M-cycle, from the timing pass. When `FZ` is 0 the call is taken: three fetches, one internal cycle, and two stores that push the return address, high byte first, six M-cycles in all. When `FZ` is 1 it stops after the fetches, at three. The red boxes are the two stores, the only accesses here whose address depends on the machine's state rather than on where the instruction is: their class depends on where `SP` points.

Timing says when an access happens; the bus map says what it can do. Each region declares an **effect class** for its reads and one for its writes:

- **static**: the bytes do not change while the current bank mapping holds, so a read may be computed before the program runs (ROM);
- **private**: only the CPU sees the memory (work RAM, high RAM, cartridge RAM);
- **shared**: other hardware reads the memory on its own clock, so the time of an access is observable (video RAM and the sprite table, OAM);
- **device**: a hardware register whose access may act at once (the `io` region and the interrupt enable register at 0xFFFF);
- **remap**: a write that changes the mapping itself, after which static reads may return other bytes (any write to ROM addresses on an MBC1 cartridge);
- **none**: nothing answers.

From timing and classes, the specification defines what other hardware can see. An **observable event** is a bus access to a shared or device region, or a write to a remap region, recorded as its direction, address, value and the M-cycle at which it happens. A read counts as well as a write, because what a read of shared or device memory returns depends on when it happens. The **observable trace** of a run is the sequence of its observable events, each stamped with its M-cycle counted from the start of the run: the M-cycles of all the instructions before it, plus its position in its own. A store to work RAM is not an observable event: no other hardware reads work RAM, and a later load by the CPU will see the value however it got there. A store to 0xFF40 is one, and so is a store to video RAM. An access through `HL` or `SP` has a class only once the address is known, which is why the two pushes in Figure 1.3 are marked.

## 1.5 What an engine must preserve

An interpreter generated from the specification computes the transition function directly. A JIT does not: it keeps guest registers in host registers, skips flags nobody reads, and runs many guest instructions as one block of host code. To call such an engine correct, it is not enough to say that it computes "the same thing", because its state looks nothing like the guest's. The standard way to compare two systems whose states differ is to relate their states.

A **simulation relation** R relates guest states to engine states. Writing $s \xrightarrow{\tau} s'$ for one guest instruction taking $s$ to $s'$ with observable trace $\tau$, and $m \xRightarrow{\tau} m'$ for one or more engine steps taking $m$ to $m'$ with trace $\tau$, the engine simulates the guest if

$$
R(s, m) \;\wedge\; s \xrightarrow{\tau} s' \;\Longrightarrow\; \exists\, m'.\;\; m \xRightarrow{\tau} m' \;\wedge\; R(s', m')
$$

Read it as a promise kept one instruction at a time: if the engine's state corresponds to the guest's before an instruction, then after the engine's steps for that instruction it corresponds again, and on the way it produced the same observable events at the same M-cycles. Everything else the engine does is its own business. An engine stamps its events with the guest M-cycle it has computed, not with the host's time. For an engine that runs a block of guest instructions as one piece of host code, read the guest arrow as the block's instructions in sequence: R must hold at the block's entry and exit, and the events along the way must still match, at their M-cycles. That is the form of the diagram CompCert uses when one source step corresponds to several target steps or the reverse. This is the idea behind the proofs of the verified C compiler CompCert ([Leroy, 2009](https://xavierleroy.org/publi/compcert-CACM.pdf)), and it goes back to Milner's definition of simulation between programs (1971).

<!-- fig: 01-sim -->

**Figure 1.4.** The simulation relation for one instruction. The specification takes guest state s to s′; the engine takes its own state m to m′ in one or more steps of its own. R must hold before and after, and the observable events on the two arrows must be equal, in order, at the same M-cycles. Between the arrows' ends, nothing is compared.

For the interpreter generated in this chapter, R is the identity: the engine's state is the 19 locations themselves. In Chapter 6 (§6.6), R maps each guest location to the value that holds it inside a translated block, and says that a flag nobody reads may hold anything.

How strictly to compare traces is a choice, and the choice is the engine's **accuracy level**:

| Accuracy level | What the engine keeps | What it may change |
|---|---|---|
| cycle-exact | every observable event at its M-cycle | nothing |
| instruction-exact | every observable event in order, and the state at instruction boundaries | the M-cycle at which an access acts, within its instruction |
| frame-exact | the CPU's events in order, and the state at the end of each frame | when, within its frame, a write reaches the picture |

A frame is one complete picture on the screen, about 60 per second. A coarser level moves the points where R must hold, from instruction boundaries to frame ends, and gives an engine more freedom, which it may use to run faster. An engine is correct at its level for every program. Whether it also runs a given program as the hardware does depends on the program: moving an access within its instruction changes nothing for most programs, and changes the picture of one that times a write to land at a particular point of the screen. A finer level runs more games correctly. Chapter 2 builds an engine at each level, finds which of its programs need which, and measures what the finer levels cost.

## 1.6 Oracles

The specification is a definition, but a definition can be wrong: it can disagree with the hardware it describes. Some program has to be the final word on what an engine should produce, and the chapter needs two names for the two roles involved.

The **reference semantics** is the evaluator over the specification: `execStmts` in `lib/sem/core.js`, 14 lines that run a body statement by statement. It is the definition every engine in the book is held to. The functions that `compileStmts` generates from the same templates are its compiled twin, the same meaning as JavaScript functions, and a check holds the two to identical results. When this chapter speaks of the interpreter generated from the specification, it means this twin: the long checks run it, because it is faster than walking trees.

An **oracle** is an executable source of answers used to judge an engine: run the engine and the oracle on the same input, compare. The reference semantics is the oracle for every later engine. It needs oracles of its own, and each catches a different kind of error:

| Oracle | Where it comes from | What it catches |
|---|---|---|
| an independent interpreter | `lib/sm83/independent.js`, written separately from the same documentation | transcription errors: a wrong constant, a swapped operand, a missed cycle |
| [SingleStepTests/sm83](https://github.com/SingleStepTests/sm83) | 1,000 tests per opcode with bus activity per M-cycle, generated from the ares emulator's SM83 core | readings of the hardware that differ from ares's |
| vectors captured on hardware | a program on a real DMG that runs one instruction and records the result | readings that differ from the hardware itself |
| test ROMs | guest programs that check one behaviour and report it | whole-machine behaviour: interrupts, timing against the video hardware |

This chapter uses the first two. The independent interpreter is imperative JavaScript that decodes opcodes by their x, y and z fields, computes flags with its own arithmetic, and implements DAA in the textbook form (add 0x60, then test the low digit, then add 6), where the specification decides both corrections first and applies them as one addition. DAA, decimal adjust A, corrects A after an addition or subtraction of two binary-coded-decimal bytes, which hold two decimal digits each: it uses FN, FH and FC to tell whether the operation was a subtraction and which digit overflowed, and adds or subtracts 6 for the low digit and 0x60 for the high one. Its independence catches transcription errors; it cannot catch a misreading that both share, because one author read the same documentation for both. §1.7 gives its result.

The second oracle was written by other people from another implementation, so it can catch a shared misreading. Its tests give a state, the RAM an instruction touches, the state after it, and what the bus does in each M-cycle: a read, a write, or nothing. Run on all 500,000 of them (`checks/sst-sm83.js`), the specification agrees in final state, RAM and every M-cycle's bus activity on all 1,000 tests of 498 of the 500 legal opcodes. The two that differ are HALT and STOP. In the tests each takes 3 M-cycles with nothing on the bus after the opcode fetch, where the specification ends each at its fetch; both put the CPU into a low-power mode, and how many cycles a single-instruction test spends in that mode is a choice of the harness, not a fact about the instruction. Chapter 2 writes what the CPU does while halted. STOP also differs in length: the tests treat it as one byte, the specification as the two bytes the RGBDS reference gives, skipping the second without reading it, a case that reference calls fragile on hardware. Hardware captures would close the last gap, a misreading that ares shares, and test ROMs need the whole machine, which Chapter 2 also builds.

> **Careful.** Two implementations agreeing proves they agree. When the specification and the independent interpreter match on every case, the remaining risk is a mistake both make, and only an outside oracle can find it.

## 1.7 The check in full

The acceptance check of the specification, `checks/sem-core.js`, runs the interpreter generated from the specification, the compiled twin, and the independent interpreter on the same inputs and compares three things: the final value of all 19 locations; every bus access, as its kind, address, value written and M-cycle; and the number of M-cycles the instruction took. A difference in any of them is a mismatch.

Which inputs? An instruction's result can depend only on what it reads, so its inputs are the locations it reads, its operand bytes, and the bytes its loads return. The read-set pass derives exactly that list from the template, so nothing is chosen by hand:

```js
function inputsOf(tpl) {
  const rs = S.readSet(tpl);
  const ins = rs.locs.map((name) => ({ kind: 'loc', name, w: W[name] }));
  for (const i of rs.imms) if (i >= tpl.fetch.length) ins.push({ kind: 'imm', i, w: 8 });
  for (let k = 0; k < rs.maxLoads; k++) ins.push({ kind: 'mem', k, w: 8 });
  return ins;
}
```

For `INC B` the list is `B` alone: 8 bits, 256 inputs. For `CALL NZ, n16` it is `FZ`, `PC`, `SP` and two operand bytes: 49 bits. For `DAA` it is `A` and three flags: 11 bits, 2,048 inputs. The test bus answers reads in order, the instruction's bytes first and then one input byte per load, and records every access.

The check then runs each template in one of two ways. If its inputs number at most 2^25, it runs every one: the check is **exhaustive**, and for that template it is a proof that the two interpreters agree, not a sample. Above 2^25 it draws 1,000,000 cases, each input taking either a random value or a boundary value: 0, 1, the maximum, and the edges of nibbles and bytes, where carries happen. Every template also runs 4,096 cases with all 19 locations random, so that an independent interpreter reading some location the specification says the instruction does not read would show up as a mismatch.

<!-- fig: 01-inputs -->

**Figure 1.5.** The size of each template's input space, in bits, as the read-set pass derives it. 289 templates read 8 bits; the largest read 49. Left of the red line the check runs every input: 472 templates. The 39 to its right are sampled. They combine a 16-bit address with 12 or more bits: the stack pointer with a return address or a register pair (CALL, RET, RETI, PUSH, POP, RST, `LD [n16], SP`; `PUSH AF` reads A and the four flags), `HL` with another pair (three of the four `ADD HL, r16`), or `HL` with `A` and the byte loaded (the eight ALU operations on `[HL]`).

The run on two cores:

| Measure | Result |
|---|---|
| Templates checked exhaustively | 472, with 1,181,175,058 cases |
| Templates sampled | 39, with 1,000,000 cases each |
| Cases with every location random | 4,096 per template, 2,093,056 in all |
| Mismatches | 0 |
| Evaluator against compiled functions | 256 cases per template, 0 differences |
| Time | 1,319 seconds |

A check that never fails is only worth something if it can fail. With one line removed from the independent interpreter's DAA, the low-digit correction when `FN` is set, the same check reports 1,536 mismatching cases for `DAA` out of 6,144 run.

Here is DAA as the printer lists it. Its body has eight statements, numbered from 0 after the decode line; statement 5 is `FZ := (A == 0)` and statement 6 is `FH := 0`:

```
op:27  DAA  (1 byte)
  decode: ifetch 0
  let a = A
  let hi = (FN ? FC : (FC | (0x99 <u a)))
  let lo = (FN ? FH : (FH | (9 <u a[3:0])))
  let fix = ((hi ? 0x60 : 0) | (lo ? 6 : 0))
  A := (FN ? (a - fix) : (a + fix))
  FZ := (A == 0)
  FH := 0
  FC := hi
```

> **Try it.** Open [the check on one template](lab:sketch?id=01-specifying/check&op=39&drop=-1). It runs `DAA` against the independent interpreter on 512 random states, and every square is grey. Set **delete body statement** to 5 to remove `FZ := (A == 0)` from the specification: 261 of the 512 squares turn red, and the first difference names `FZ`. Set it to 6, which deletes `FH := 0`, and 248 turn red. In both cases a square stays grey when the flag's random starting value happens to equal the value the deleted statement would have written, which is about half the time.

A statement on one path is exercised only by the inputs that take that path. The tick in `JR NZ, e8` runs only when `FZ` is 0, so a mistake in it shows only in the cases that jump. The exhaustive check runs every path by construction; a sampled one runs a path only if its sampler reaches it, which is why boundary values are part of every draw.

> **Exercise.** The 39 sampled templates are large because they combine an address with a value. For `PUSH BC`, argue that the addresses of its two stores depend only on `SP` and the values they write only on `B` and `C`, then check the two halves separately: 2^16 cases for the addresses and 2^16 for the values. What property of the template does the argument rely on, and how would you check that property from the template rather than by reading it?

## 1.8 Toward a reusable API

The core's vocabulary, as later chapters will use it:

- `defineMachine({ name, locations, bus })` declares the state and the bus map, and rejects a map with gaps or overlaps.
- `builder(machine)` returns the constructors for expressions and statements; each checks widths as it builds.
- `template({ id, mnemonic, length, fetch, body })` packages one instruction.
- `execStmts(body, env, io)` is the reference semantics; `compileStmts(body)` returns its compiled twin as a JavaScript function.
- `readSet(tpl)`, `writeSet(tpl)` and `timing(tpl)` are the analyses: what a template reads, what it writes, and the M-cycle of each access on each path.
- `effectOf(machine, addr, dir)` gives the region and effect class of a constant address.
- `bindOperands(tpl, bytes)` in `lib/sem/fold.js` binds operand bytes and folds constants; Chapter 2's `effectSet` and `tokenForm` use it, and Chapter 3's specializer folds constants in the same way as it runs a block.
- `decode(b0, b1)` names the template the opcode bytes select.

## Key points

- The SM83's transition function takes 19 locations and a bus to the next state; the bus is part of the definition, because loads return whatever is behind an address and stores can act on other hardware.
- `sem` writes instruction semantics as data: typed value trees under ordered statements, with carries and rotates written as bit layout and the flags as four 1-bit locations.
- The decoder reads only opcode bytes, and operand bytes are fields of the body; this is what will let Chapter 3 treat a program's bytes as known before it runs.
- Time is position in the body: each fetch, load and store takes one M-cycle, so a pass can compute the cycle of every access on every path.
- Each bus region declares an effect class for reads and writes, and an observable event is an access to a shared or device region, or a remapping write, at a known M-cycle.
- An engine is correct when a simulation relation holds wherever the engine stops, at every instruction for an interpreter and at every block for a JIT, and the observable traces are equal; the accuracy level decides how strictly the traces are compared.
- The specification agrees with an independent interpreter on all 511 templates, exhaustively for 472, which rules out transcription errors; it agrees with 1,000 third-party vectors per opcode on 498 of the 500 legal opcodes, M-cycle by M-cycle, and the two that differ, HALT and STOP, enter a low-power mode whose length the machine step decides.

## Further reading

- Gekkio, [*Game Boy: Complete Technical Reference*](https://gekkio.fi/files/gb-docs/gbctr.pdf): the bus accesses of every SM83 instruction M-cycle by M-cycle; the source to compare `timing` against.
- [Pan Docs](https://gbdev.io/pandocs/): the memory map, the MBC1 controller and every I/O register behind the bus map of Figure 1.1.
- Alasdair Armstrong et al., "ISA Semantics for ARMv8-A, RISC-V, and CHERI-MIPS", POPL 2019, and the [Sail](https://github.com/rems-project/sail) language: what a full specification language for instruction sets looks like.
- Fabrice Bellard, "[QEMU, a Fast and Portable Dynamic Translator](https://www.usenix.org/legacy/event/usenix05/tech/freenix/bellard.html)", USENIX 2005: a translator built on a small intermediate language of the kind `sem` will become.
- Xavier Leroy, "[Formal verification of a realistic compiler](https://xavierleroy.org/publi/compcert-CACM.pdf)", Communications of the ACM, 2009: simulation diagrams as the statement of compiler correctness.
- [SingleStepTests/sm83](https://github.com/SingleStepTests/sm83): per-instruction test vectors with the bus activity of every M-cycle, generated from ares; the second oracle of §1.6.
