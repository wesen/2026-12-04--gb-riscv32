# Time and effects

Chapter 1 defined what the CPU does to its own state and when each of its bus accesses happens. This chapter puts the CPU inside the machine. The CPU now shares a clock with a timer and a picture processing unit, which read the same memory and request interrupts at times of their own. This chapter writes the CPU's behaviour between instructions in `sem`, builds those components, and shows how a simulator keeps them in step without advancing each of them on every cycle. Two results organise the rest of the book. The effect classes of Chapter 1 say exactly which accesses must bring the components up to date. And because the M-cycle of every access, counted from the start of its instruction, is known before the program runs, matching the hardware cycle for cycle costs no more than matching it instruction by instruction. Of the three threads of §P.3, the chapter advances observation, by adding the other components to what can be seen, and representation, by giving effects and time a form a compiler can use.

## 2.1 The clock and the other components

A DMG has one crystal, and every component counts its ticks. A **T-cycle** is one tick of that clock: 4,194,304 per second. The CPU's M-cycle is 4 T-cycles, which gives the 1,048,576 M-cycles per second of §P.2. The other components count T-cycles directly, so this chapter measures time in T-cycles and converts the CPU's M-cycles by multiplying by 4.

A **clock domain** is a set of components whose times are counted by one clock. Everything inside a DMG is in one clock domain, so a simulator can keep a single integer as the time of every component, and two components are in step when their integers are equal. The host is in other domains. Its display refreshes at its own rate, usually 60 Hz, and its audio device takes samples at another, such as 48 kHz. Moving guest output into a host domain is resampling, and its errors are visible: the DMG draws 4,194,304 / 70,224 = 59.73 frames per second (70,224 T-cycles is one frame, as the PPU's description below shows), so a host that shows one guest frame per 60 Hz refresh must show some frame twice every 3.67 seconds. Only the boundary between domains needs that care; inside the guest, time is exact.

Two components besides the CPU matter in this chapter, and the machine in `lib/gb/machine.js` builds both from their descriptions in Pan Docs.

The **timer** has a 16-bit counter that counts T-cycles. The register at 0xFF04 shows its high byte, so it increments 16,384 times per second. A second register, TIMA at 0xFF05, counts once every 1,024, 16, 64 or 256 T-cycles, as the register at 0xFF07 selects. When TIMA overflows, it is reloaded from 0xFF06 and requests an interrupt. The hardware delays that reload by one M-cycle and can count an extra tick when the counter is written. This model does neither, and the chapter's programs do not depend on either.

The **picture processing unit** (PPU) draws the picture, 160 by 144 pixels in four shades, one line after another. It counts in dots, one dot per T-cycle. A line takes 456 dots and a frame 154 lines: the 144 visible lines, then 10 lines of a period called VBlank (mode 1), during which nothing is drawn. One frame is therefore 70,224 T-cycles, or 17,556 M-cycles. Within a visible line the PPU passes through three modes. It scans the sprite table, the list of small movable images drawn over the background (mode 2, dots 0 to 79), draws (mode 3), and then waits for the next line (mode 0, called HBlank). The PPU reports its mode in the register STAT (0xFF41) and the current line in LY (0xFF44). It requests interrupts at the start of VBlank and on conditions the program selects in STAT: entering a mode, or reaching the line the program wrote at 0xFF45.

<!-- fig: 02-frame -->

**Figure 2.1.** One frame of this book's PPU model as time, drawn by running the model and recording its mode at every dot. Each row is one line of 456 dots; the red line marks the start of VBlank, where the PPU requests the VBlank interrupt.

The model draws only the background layer, which is a 32 by 32 map of 8 by 8 tiles scrolled by the registers SCX (0xFF43) and SCY (0xFF42) and coloured through the palette register BGP (0xFF47). It gives mode 3 a fixed length of 172 dots and draws pixel x of a line at dot 80 + x, using the registers as they are at that dot. The hardware's mode 3 is longer when sprites or scrolling stall its pixel pipeline, and its first pixel comes out a few dots after mode 3 starts. Neither changes anything this chapter measures. The model leaves out sprites and the window layer. Chapter 8 returns to the PPU as a target in its own right.

## 2.2 Between instructions

The CPU does three things that are not instructions. It takes interrupts, it waits in HALT, and it turns on interrupts one instruction after EI. Chapter 1 left all three to the machine step. This section writes them as three templates in `sem`, `irq:dispatch`, `cpu:halted` and `cpu:boundary`, beside the instruction templates, so the same printer lists them and the same kind of check tests them. Choosing among them is the step function's work, in JavaScript.

An interrupt is requested by setting a bit in IF, and enabled by the same bit in IE. The bits are VBlank, the PPU's STAT conditions, the timer, the serial port and the joypad, in that order. When IME is set and some bit is set in both, the CPU stops fetching instructions and runs an **interrupt dispatch**. Pan Docs describes it as two wait states (M-cycles in which the CPU does nothing), a push of PC, and a jump to the handler of the lowest requested bit, five M-cycles in all ([Pan Docs, Interrupts](https://gbdev.io/pandocs/Interrupts.html)). In `sem` it is a template with no opcode bytes:

```
irq:dispatch  interrupt dispatch
  IME := 0
  tick 2
  store (SP - 1), PC[15:8]
  let p = (IE & IF)[4:0]
  store (SP - 2), PC[7:0]
  SP := (SP - 2)
  let low = (p & (0 - p))
  IF := (IF & ~zext8(low))
  tick
  PC := (p[0] ? 0x40 : (p[1] ? 0x48 : (p[2] ? 0x50 : (p[3] ? 0x58 : (p[4] ? 0x60 : 0)))))
```

`p & (0 - p)` isolates the lowest set bit of p, which is the request served first. The five addresses 0x40 to 0x60 are the interrupt vectors. Each has room for only eight bytes before the next, so a program usually puts a jump there to its handler. The template reads IE and IF after the first push, not before. That position matters when SP is 0x0000. The high byte of PC is then pushed to 0xFFFF, which is IE, and the interrupt the CPU has begun to serve may no longer be enabled. If no enabled request remains, PC becomes 0x0000 and the request stays set in IF. The `ie_push` test of the [mooneye test suite](https://github.com/Gekkio/mooneye-test-suite) checks this on hardware. Because time is position in the body, the order of a `let` and a `store` is a statement about the hardware, and here it is the whole of the behaviour.

HALT is the instruction Chapter 1 wrote as a write to MODE. While MODE is 1, each step of the CPU is one idle M-cycle, until an interrupt is both requested and enabled. Then the CPU leaves HALT, and takes the interrupt if IME is set:

```
cpu:halted  halted
  if ~((IE & IF)[4:0] == 0)
    MODE := 0
  else
    tick
```

EI's delay is the third template, `cpu:boundary`, two statements: `IME := (IME | EIP)`, `EIP := 0`. EI sets EIP. At the next instruction boundary, after the check for interrupts, `cpu:boundary` moves EIP into IME, so the instruction after EI always runs before any interrupt. The HALT bug is the one piece written only in JavaScript. Armed when HALT finds an interrupt already pending with IME clear, it makes the next opcode fetch fail to advance PC, so the instruction reads its operand bytes from one address earlier. In the step it is the line that sets `base`. A translated block never starts while the bug is armed: Chapter 3's block engine leaves that instruction to this step. `step` in `lib/sm83/step.js` is the transition function of Chapter 1, extended from one instruction to one step of the CPU:

```js
function step(st, io, evaluator = false) {
  const run = (x, pc0, imm, cyc) => {
    if (!evaluator) return compiled.get(x.id)(st, io, pc0, imm, cyc);
    const env = { st, tmp: {}, imm, pc0, cyc };
    S.execStmts(x.body, env, io);
    return env.cyc;
  };
  let cyc = 0;
  if (st.MODE === 1) { cyc = run(halted, st.PC, [], 0); if (st.MODE === 1) return cyc; }
  else if (st.MODE !== 0) return 1; // stopped or locked: idle (nothing in this book wakes a stopped CPU)
  if (st.IME && (st.IE & st.IF & 0x1f)) return run(dispatch, st.PC, [], cyc);
  run(boundary, st.PC, [], cyc);
  const pc0 = st.PC, imm = [], base = st.HBUG ? (pc0 - 1) & 0xffff : pc0;
  st.HBUG = 0;
  imm[0] = io.read(pc0, cyc++, 'fetch');
  if (imm[0] === 0xcb) imm[1] = io.read((base + 1) & 0xffff, cyc++, 'fetch');
  const x = P.decode(imm[0], imm[1]);
  st.PC = (base + x.length) & 0xffff;
  return run(x, base, imm, cyc);
}
```

The step also settles two questions that Chapter 1 did not need to ask. The first is where an instruction begins. On the hardware, an instruction finishes its internal work during the M-cycle that fetches the next opcode, so a boundary can be drawn before that fetch or after it. Chapter 1 drew it before, with each template starting from its own fetch at cycle 0, as the single-step vectors of §1.6 do: every one of their tests begins with the opcode read. The choice moves no bus access. It does fix the point to which an instruction-exact engine (§2.5) moves accesses. The second is the length of HALT. In this step a halted CPU spends one M-cycle per step until it wakes, which is the behaviour the vectors could not show.

The step is checked the way Chapter 1 checked the instructions. `lib/sm83/independent-machine.js` writes the same behaviour imperatively, around the independent interpreter, without the templates. The check runs both from every combination of IME, EIP, MODE, HBUG and the low five bits of IE and IF. It uses five values of SP, among them 0x0000 and 0xFFFF, and random registers and code. All 163,840 cases agree in final state, bus accesses and cycle count. The evaluator and the compiled templates agree on the same cases.

## 2.3 Timed traces and raster effects

With more than one component, the observable trace of §1.4 is no longer enough. It records what the CPU does on the bus. But the PPU also produces output, the picture, and the timer and PPU request interrupts that change what the CPU does next. The **timed trace** of a run is the sequence of every observable event of every component, each stamped with the T-cycle at which it happens. The CPU contributes its accesses to shared, device and remap regions. The other components contribute their interrupt requests and the pixels they draw. The machine keeps the pixels as the finished picture rather than as events, so the trace it records holds the CPU's accesses and the devices' requests. Two runs of the same program agree when their recorded traces and their pictures are both equal. The simulation relation of §1.5 still applies, with timed traces in place of the CPU's trace.

Most programs on a DMG are insensitive to the exact cycle of most of their accesses, and some are not. A **raster effect** is a change to the picture made by writing a video register while the PPU is drawing, so that different parts of one frame are drawn with different values. Whether a raster effect comes out right depends on when, within a frame, the write lands.

The chapter's three programs make the point. They are written for this book in assembly, and assembled by `lib/gb/asm.js`, whose instruction table is the specification's own mnemonics. All three draw the same checkerboard of 8 by 8 tiles and then halt, waking only for interrupts. They differ in when they write video registers:

- `still` (143 bytes) scrolls the picture one line per frame by writing SCY in its VBlank handler, so it never writes a video register while the PPU draws.
- `wave` (428 bytes, with a 256-byte sine table) asks for an interrupt at the start of every HBlank and writes SCX there, for the next line, so each line is drawn with its own horizontal offset.
- `split` (181 bytes) asks for an interrupt when the PPU starts line 48. It waits a fixed number of cycles, then writes an inverted palette into BGP while line 48 is being drawn. At line 96 it does the same with the original palette.

<!-- fig: 02-pictures -->

**Figure 2.2.** The picture each program leaves after four frames, from runs of the machine in which every component is exact to the cycle. `wave` bends the checkerboard because each line has its own SCX; `split` changes palette partway through lines 48 and 96.

Run for four frames, the programs record timed traces of 3,139, 4,437 and 3,161 events. Most of them come from the first two frames. In the first, each program reads LY 2,052 times while it waits for VBlank; in the second, it writes the checkerboard's 1,072 bytes into video RAM. From the third frame on, a frame adds 3, 434 and 9 events. The next two sections ask how cheaply those traces can be produced, and what an engine that produces a different trace gets wrong.

> **Try it.** Open [the machine running a program](lab:sketch?id=02-time/frame&program=wave&level=cycle-exact) and change the program. The counts on the right are for the last frame drawn. They show how little of each frame the CPU spends running: most of the time it is halted.

## 2.4 Catching up

The direct way to simulate several components is lockstep: advance every component by one M-cycle, in turn, forever. Lockstep is exact, but it advances the PPU and the timer 17,556 times per frame, whether or not anything depends on them.

A **discrete-event simulation** represents a system by the times at which its state changes, and advances each part from one event to the next, never through the time in between. The machine in `lib/gb/machine.js` is built that way. Each device holds the time it has been advanced to and can advance itself to any later time. The PPU walks the dots at which its mode changes and draws pixels between them. The timer computes how many times TIMA counted, by division, without visiting the cycles in between. The CPU runs ahead, and the devices stay behind it until something needs them.

Two things need them. The first is a bus access that a device takes part in. A read of 0xFF44 must return the line the PPU is on at the moment of the read, and a write to 0xFF47 must reach the PPU before it draws the next pixel. A **sync point** is an access whose region has the effect class shared, device or remap. **Catch-up** is advancing the devices to the time of a sync point before the access is performed. Chapter 1's bus map already says which accesses are sync points: the machine looks up the class of each address and catches up only on those. A store to work RAM, a private region, never stops the CPU. The bus handlers are the whole mechanism:

```js
    const at = (cyc) => (m.opts.access === 'instruction' ? m.t : m.t + 4 * cyc);
    this.io = {
      read(a, cyc) {
        const sync = SYNC.has(regionClass.read[a]);
        if (sync) m.sync(at(cyc));
        const v = m.read(a, at(cyc));
        if (m.trace && sync) m.trace.push([at(cyc), 'r', a, v]);
        return v;
      },
      write(a, v, cyc) {
        const sync = SYNC.has(regionClass.write[a]);
        if (sync) m.sync(at(cyc));
        if (m.trace && sync) m.trace.push([at(cyc), 'w', a, v]);
        m.write(a, v, at(cyc));
        if (sync) m.horizon = m.nextEvent();
      },
    };
```

`m.t` is the T-cycle at which the current CPU step began, and `cyc` is the M-cycle of the access within the step, the number the timing pass of §1.4 computes. With the default option, `at(cyc)` is the access's exact time. §2.5 explains the other option. The last line of `write` keeps the horizon up to date, a time defined two paragraphs below.

The second thing that needs the devices is an interrupt. A device can request one at any time, and the CPU checks for requests at every instruction boundary. If the devices were caught up only at sync points, a program that halts and waits for VBlank, with no sync point in sight, would wait forever. The simple remedy is to catch the devices up after every CPU step, as well as at sync points. It costs one catch-up per step. It is exact for this machine, in which a request is seen at the first step boundary after it. On the hardware, a request that arrives during an interrupt dispatch, before it reads IE and IF, can change which interrupt is served; this model sees it one step later. No two requests in the book's programs come within 204 T-cycles of each other, so none of them can tell. Lockstep and this remedy are two **schedules**, rules for when the devices are caught up. The next paragraph gives a third.

**Lookahead** is the better remedy: each device reports the earliest time at which it could next request an interrupt that IE enables, and the CPU runs without catching up until it passes the earliest of those times, the horizon. A request IE does not enable can change only IF, which the CPU reads through a sync point. The timer computes its horizon by arithmetic, from TIMA and the counting rate. The PPU walks forward over the dots at which its mode changes until it finds one at which an enabled request happens: VBlank begins, or a STAT condition the program selected becomes true. A write to a device register can move the horizon, so the bus handler recomputes it after every sync write. The term comes from conservative parallel simulation ([Chandy and Misra, 1979](https://doi.org/10.1109/TSE.1979.230182)), where it is a promise by one process to send nothing before a given time, which lets the others run safely up to it.

Lookahead also makes HALT cheap. A halted CPU touches nothing, and it can be woken only by an interrupt request, which cannot happen before the horizon. With lookahead the machine moves a halted CPU straight to the first M-cycle boundary after the horizon, in one step:

```js
    if (this.opts.sched === 'lookahead' && st.MODE === 1 && !(st.IE & st.IF & 0x1f) && this.horizon !== Infinity && this.horizon >= this.t) {
      const c = Math.floor((this.horizon - this.t) / 4) + 1;
      if (this.log) this.log.push(['step', this.t, c, 'halt']);
      this.t += 4 * c; this.stats.steps++; this.stats.mcycles += c;
      if (this.catchUp(this.t)) this.stats.atHorizon++;
      this.horizon = this.nextEvent();
      return c;
    }
```

With no enabled interrupt the horizon is infinite, and a halted CPU falls back to one M-cycle per step.

<!-- fig: 02-line -->

**Figure 2.3.** Line 60 of the `wave` program in the fourth frame, from the machine's own event log. With lookahead the CPU sleeps until the HBlank request at dot 252, catches the devices up once there and once at each of its two sync accesses, the read of LY and the write of SCX, and sleeps again. Catching up after every step does it 85 times in the same line.

Catch-up with lookahead gives the same answers as catching up after every step, and that can be checked rather than argued. The machine records the timed trace of a run when asked: every sync access with its T-cycle, and every interrupt request with the T-cycle the device computed for it. For each of the three programs, four frames run with both schedules produce identical timed traces and identical pictures.

[Near](https://archive.ares-emu.net/near.sh/articles/design/schedulers.html), who wrote the higan and ares emulators, describes the same structure in other words. Each chip runs ahead until it touches something shared, then lets the others catch up. Higan implements it with one cooperative thread per chip. Here a device is a plain object with an `advance(T)` method, because nothing in the DMG's devices needs to stop in the middle of advancing.

> **Try it.** Open [one line of a program under both schedules](lab:sketch?id=02-time/line&program=wave&line=60) and step through the lines. In VBlank, from line 144 on, `wave` has no HBlank interrupts, and lookahead does not catch up at all.

## 2.5 An engine for each accuracy level

§1.5 lists, for each accuracy level, what an engine keeps and what it may change. On this machine the cheapest engine at each level is one choice of when a sync access acts on the devices, or of when the PPU draws:

- **Cycle-exact.** A sync access catches the devices up to its own M-cycle and acts there. This is `at(cyc) = m.t + 4 * cyc` in the bus handler above.
- **Instruction-exact.** A sync access acts at the start of its instruction: `at(cyc) = m.t`. Every access moves within its instruction, which is the change this level allows.
- **Frame-exact.** Accesses act at their own cycle, but the PPU does not draw while the CPU runs. It draws the whole picture at the start of VBlank, from the registers as they are at that moment. That is the same as letting each write to a video register reach the PPU at the end of its frame, the change this level allows. A real frame-exact renderer draws the picture once, in a loop that runs fast, instead of pixel by pixel as the CPU runs.

Each engine is correct at its own level for every program, because it changes only what its level allows. It runs a particular program as the hardware does only if those changes leave the program's picture the same. That is what it means for a program to need a finer level. Run at each level, the three programs separate:

| Program | Instruction-exact picture | Frame-exact picture |
|---|---|---|
| `still` | equal to cycle-exact | equal to cycle-exact |
| `wave` | equal to cycle-exact | flat: every line drawn with the last SCX |
| `split` | each change moved left | no change in the frame |

`still` writes its register only during VBlank, so no level can tell where the write lands. `wave` writes SCX during HBlank, between two lines. An instruction-exact engine moves the write a few dots earlier, still within HBlank, and draws the same picture. A frame-exact engine draws every line with the value SCX holds at the end of the frame, and the wave disappears. `split` writes in the middle of a line, and only the cycle-exact engine draws it as the hardware would.

<!-- fig: 02-split -->

**Figure 2.4.** Pixels 64 to 127 of lines 48 and 96 of `split` at the three accuracy levels. At line 48 the instruction-exact engine changes palette 8 pixels early, at line 96 12 pixels early; the frame-exact engine draws neither line with a change.

The two shifts can be computed without running the program. At line 48 the palette write is `LDH [n8], A`, whose store, by the timing pass, is at M-cycle 2 of the instruction, counting from the fetch at 0. An instruction-exact engine performs it 2 M-cycles early, which is 8 dots and so 8 pixels. At line 96 the write is `LD [n16], A`, with its store at M-cycle 3: 12 pixels. The position of the change itself can be computed the same way. The interrupt for line 48 is requested at dot 0 of the line. Then, in M-cycles at the counts the specification gives: 1 for the halted CPU to reach the next M-cycle boundary, 5 for the interrupt dispatch, 4 for the jump at the vector, 4 for `PUSH AF`, 3 for `LDH A, [n8]`, 2 for `CP`, 2 for a `JR` not taken, 2 for `LD A, n8`, 19 for a delay loop of `DEC A` and `JR` (4 per pass for four passes, 3 for the last), 2 for another `LD A, n8`, and 2 into the store's own instruction. That is 46 M-cycles, or 184 dots, which puts the change at pixel 184 − 80 = 104. The chapter's check carries out this arithmetic and compares it with the run.

The table answers the question §1.5 left for this chapter, which programs need which level, for these three programs. A program needs cycle-exactness when moving one of its sync accesses within its instruction changes what it shows: for the PPU, typically a write to a video register during mode 3, or a read of LY or STAT near a change of line or mode. Running the program at both levels and comparing shows this for one run with one input. In general it cannot be decided from the source.

The cost of the levels is the other half of the question, and here the representation decides it. Cycle-exact and instruction-exact catch up at the same sync points. They differ only in the time they catch up to, and the cycle-exact time `m.t + 4 * cyc` adds a number the timing pass computed from the template before the program ran. A JIT that compiles a block of instructions knows the M-cycle of every access in the block at compile time, so it can pass the exact time to each catch-up at no cost. Cycle-exactness costs more only when the M-cycle of an access is not known in advance, and Chapter 1 arranged for it always to be known.

This overturns, for the two finer levels, the expectation of §1.5 that a coarser level runs faster. In the fourth frame, the cycle-exact and instruction-exact engines both catch up 3, 434 and 9 times on the three programs. The frame-exact engine catches up as often. What it saves is drawing: its PPU draws each frame in one pass at VBlank rather than pixel by pixel as the CPU runs, and Chapter 8 makes that pass draw the cycle-exact picture, as a function of the trace whose pixels a data-parallel host could compute at once.

## 2.6 Effects in the IR

The machine decides at run time, access by access, whether an access is a sync point. A translator wants to decide it once, when it translates the instruction. Chapter 3 binds an instruction's bytes before the program runs, and with its bytes bound, many accesses have constant addresses and so known classes.

The **effect bitset** of an instruction is the set of effect classes its bus accesses can have, once its bytes and address are bound: one bit per class, and one bit, `unknown`, for an access whose address depends on a location. `effectSet` in `lib/sem/effects.js` computes it from the template, by folding the operand bytes (§1.3) and looking up every constant address. Three instructions of `wave`'s HBlank handler:

| Instruction | Effect bitset |
|---|---|
| `INC A` | static (its own fetch from ROM) |
| `LDH A, [n8]` bound to `F0 44` | static, device |
| `PUSH AF` | static, unknown (the stores go wherever SP points) |

Instructions whose bitset is static and private only can run with no check at all. Those with a device or shared bit are sync points at known cycles. Only those with an unknown bit need a check of the address at run time. Of the 2,464 instructions `wave` executes in a frame, 47% need no check, 12% are known sync points and 41% have unknown addresses, all of them stack accesses and accesses through HL. Chapter 3 removes some of the unknowns: once a block's instructions are bound together, HL is sometimes a known constant at the access.

Inside a translator the instructions of a block become one program in SSA form, and the order of their effects must be represented in it too. SSA orders computations by their data dependences; effects have none, so a compiler adds one. An **effect token** is a value that each effectful operation takes and returns, so that the order of effects becomes a chain of data dependences, as in Click and Paleczny's sea-of-nodes IR, whose memory and control edges serve this role ([Click and Paleczny, 1995](https://doi.org/10.1145/202529.202534)). The effect classes say that one chain is too many. Accesses only the CPU sees need to be ordered only with respect to each other, and only when they may touch the same address. Accesses other hardware sees need to be ordered in time, at fixed M-cycles, whatever else happens. `tokenForm` in `lib/sem/effects.js` therefore threads two tokens: `m` through static and private accesses, and `t` through shared, device and remap ones, each of which carries its M-cycle as `@n`. An access whose class is unknown takes and returns both. Eight instructions of `wave`'s HBlank handler, from the read of LY to the write of SCX:

```
; 01A2  LDH A, [n8]
  v1, t1 = load.device t0 @2, 0xFF44
  A1 = v1
; 01A4  INC A
  v2 = (A1 + 1)
  A2 = v2
  FZ1 = (v2 == 0)
  FN1 = 0
  FH1 = (A1[3:0] == 0xF)
; 01A5  LD HL, n16
  H1 = 0xFF
  L1 = 0x80
; 01A8  ADD A, [HL]
  v3, m1, t2 = load.unknown m0, t1 @8, {H1, L1}
  v4 = (zext9(A2) + zext9(v3))
  v5 = (zext5(A2[3:0]) + zext5(v3[3:0]))[4]
  A3 = v4[7:0]
  FZ2 = (A3 == 0)
  FN2 = 0
  FH2 = v5
  FC1 = v4[8]
; 01A9  LD L, A
  L2 = A3
; 01AA  LD H, n8
  H2 = 4
; 01AC  LD A, [HL]
  v6, m2, t3 = load.unknown m1, t2 @13, {H2, L2}
  A4 = v6
; 01AD  LDH [n8], A
  t4 = store.device t3 @16, 0xFF43, A4
```

The two device accesses sit on the time chain with their cycles, 2 and 16 from the start of the listing. Everything else is ordinary SSA, and a compiler may move, merge or delete it under the usual rules. The two loads through HL are on both chains only because this form does not propagate constants. `H1` and `L1` are the constants 0xFF and 0x80, so the first load reads 0xFF80, a private address, and belongs only on `m`. The second reads 0x04 followed by `A3`, which is in ROM, so it is static. Chapter 3's specializer propagates those constants, and both loads leave the time chain. What remains on it then are the accesses the hardware observes, and a translated block may do anything it likes between them, provided each happens at its cycle.

For the whole handler, 12 instructions and 31 M-cycles from the push of AF to the pop, `tokenForm` produces 10 tokens on the memory chain and 12 on the time chain. Two of the time-chain accesses are device accesses; the other ten are unknown. Every one of the unknowns is a stack access or an access through HL. This form is the shape Chapter 4's IR gives to effects: SSA for values, a memory token for the private state, and an explicit time chain for what other hardware can see.

## 2.7 What a frame costs

The number of catch-ups per frame is a measure of synchronization cost that does not depend on the host. Each catch-up is a call that brings the PPU and timer to a new time, and a host spends instructions on each, more the further it runs them. This chapter counts the calls, which is the part that does not depend on the host.

<!-- fig: 02-cost -->

**Figure 2.5.** Catch-ups per frame for each program under three schedules, in the fourth frame, on a logarithmic scale. Lockstep advances the devices once per M-cycle, 17,556 times; catching up after every CPU step costs one per step plus one per sync access; sync points with lookahead cost one per sync access and one per horizon reached.

| Per frame | `still` | `wave` | `split` |
|---|---|---|---|
| CPU steps, after every step | 17,535 | 13,061 | 17,470 |
| CPU steps, with lookahead | 12 | 2,754 | 59 |
| sync accesses | 2 | 289 | 6 |
| interrupt requests | 1 | 145 | 3 |
| catch-ups, after every step | 17,537 | 13,350 | 17,476 |
| catch-ups, with lookahead | 3 | 434 | 9 |

The 2,754 steps of `wave` with lookahead are its 2,464 instructions, 145 interrupt dispatches and 145 jumps of a halted CPU to the horizon; for `still` and `split` they are 10 + 1 + 1 and 53 + 3 + 3.

Two counts set the cost with lookahead: the sync accesses and the interrupt requests. `wave` has 289 sync accesses per frame, two in each of 144 HBlank handlers and one in the VBlank handler. It also has 145 interrupts, so it catches up 434 times; `still` and `split` catch up fewer than ten times. Catching up after every step costs one catch-up per CPU step, plus one per sync access, however little the program does, and a halted CPU takes one step per M-cycle. Lookahead turns a frame of HALT into a few steps, because the CPU jumps from one horizon to the next.

The devices do the same work under every schedule: the PPU draws 23,040 pixels a frame however often it is called. What lookahead removes is the cost of each call and, above all, the halted CPU's steps of one M-cycle each. `still` takes 12 steps a frame instead of 17,535.

The counts also show where a translator has to stop. Every sync access is a point at which translated code must hand control to the devices, at a known M-cycle. Every horizon is a point at which it must check whether a device has requested an interrupt. Chapter 3 calls that check a probe, and makes it cheap when the cycle counts are known.

## 2.8 Toward a reusable API

The machine's vocabulary, as later chapters use it:

- `step(st, io)` in `lib/sm83/step.js` is one step of the CPU: a halted M-cycle, an interrupt dispatch or an instruction. Its pieces are the templates `cpu:halted`, `cpu:boundary` and `irq:dispatch`.
- `new Machine(rom, { access, render, sched, trace })` builds a DMG around the step. `access` and `render` select the accuracy level, `sched` the schedule, and `trace` records the timed trace.
- A device is an object with `advance(T)`, `nextEvent(ie)`, which takes the interrupt enable mask, `read(a, T)` and `write(a, v, T)`; the machine catches every device up with `catchUp(T)`.
- `effectSet(machine, tpl, bytes, pc)` and `category(set)` give an instruction's effect bitset and whether it needs no check, is a sync point, or has an unknown address.
- `tokenForm(machine, instrs)` writes a run of bound instructions in SSA form with a memory token and a time token.
- `assemble(source)` in `lib/gb/asm.js` builds ROMs from assembly, using the specification's mnemonics as its instruction table.

## Key points

- Everything in a DMG counts one clock, so time is a single integer in T-cycles; only the host's display and audio are other clock domains.
- Interrupt dispatch, HALT and EI's delay are written in `sem` beside the instructions. The position of a `let` between two stores captures how the interrupt dispatch reacts to a push into IE. The step agrees with an independent version on all 163,840 cases checked.
- The timed trace of a run stamps every observable event of every component with its T-cycle. The machine records the CPU's sync accesses and the devices' interrupt requests, and keeps the pixels as the picture. A raster effect is a picture change caused by a write's timing.
- A discrete-event simulation catches the devices up only at sync points, which the effect classes identify, and at the lookahead horizon. It produces the same timed traces as catching up after every step, with 3 to 434 catch-ups per frame instead of 13,000 or more.
- Each accuracy level is a choice of when an access reaches the devices. A program needs a finer level when the changes a coarser one allows alter its picture. Cycle-exact and instruction-exact catch up at the same points, and since every access's M-cycle is known before the run, the exact level costs no more.
- An instruction's effect bitset tells a translator which accesses need no check, which are sync points at known cycles, and which need a check at run time. In SSA, observable accesses go on a time chain with their cycles, and private ones on a memory chain.

## Further reading

- [Pan Docs](https://gbdev.io/pandocs/): the PPU's modes and STAT interrupts, the timer, interrupts and HALT, as this chapter's models implement them.
- Near, "[Schedulers](https://archive.ares-emu.net/near.sh/articles/design/schedulers.html)" and "[Cooperative Threading](https://archive.ares-emu.net/near.sh/articles/design/cooperative-threading.html)": the synchronization problem in multi-chip emulators, and the scheduler design of higan and ares.
- K. M. Chandy and J. Misra, "[Distributed Simulation: A Case Study in Design and Verification of Distributed Programs](https://doi.org/10.1109/TSE.1979.230182)", IEEE Transactions on Software Engineering, 1979: conservative discrete-event simulation and lookahead.
- Cliff Click and Michael Paleczny, "[A Simple Graph-Based Intermediate Representation](https://doi.org/10.1145/202529.202534)", IR '95: SSA with explicit memory and control as values, the ancestor of effect tokens in later compilers.
- The [mooneye test suite](https://github.com/Gekkio/mooneye-test-suite): hardware-verified test ROMs for the CPU, interrupts and timer, including `ie_push`. The machine has not been run against them here; `checks/02-time.js` reproduces `ie_push`'s case from a constructed state.
