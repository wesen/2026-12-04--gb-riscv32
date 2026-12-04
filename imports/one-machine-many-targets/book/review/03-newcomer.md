# Newcomer review: Chapter 3, Binding time

Reader profile: has written compilers (SSA, lattice dataflow, liveness, dominance, register allocation, instruction selection, peepholes, interpreters). Knows nothing about emulation, the Game Boy, binary translation, partial evaluation, abstract interpretation, e-graphs or hardware description beyond what the Preface and Chapters 1 and 2 teach.

Files read, in order: `review/02-newcomer.md` (for depth and tone); `chapters/00-preface.md`, `chapters/01-specifying.md` and `chapters/02-time.md` in full, with their Key points read closely; `review/01-notes.md` and `review/02-notes.md`; `harness/glossary.js`; then `chapters/03-binding.md` from first line to last. I rendered the figures once with `node harness/figpng.js 03` and viewed `03-bta`, `03-tiers` and `03-when` at their markers. I opened code only to compare it with the prose: `lib/sem/specialize.js` (all of it), `lib/gb/machine.js` (the devices' `nextEvent`, the bus handlers, `step`, `after`, `block`), `tools/host/tiers.js` and `checks/03-binding.js`. Four claims sent me slightly further: `lib/host/c.js` (how the eager variant writes locations, M5), `lib/gb/bench.js` (the programs' labels, L4), both sketch sources (two "Try it" claims depend on them, L1 and M4) and `figs/03-bta.js` (the figure's colouring rule, L5). I ran `node checks/03-binding.js` (it passes, in 0.7 s) and `node harness/check.js` (0 errors, 0 warnings). I also ran read-only `node -e` one-liners for five things: the dispatch/template split in `checks/out/tiers.json`, the blocks each program makes, statement counts per block, the residual of `wave`'s handler, and how many templates the block engine's check exercises. I wrote no files except this report and the figure PNGs.

Counts: **2 high, 9 medium, 10 low.**

Numbers I checked and found consistent:
- 47,895 / 55 = 870.8, so 871 decodes per address.
- 19.6 + 14.5 = 34.1, against the table's 34.2 (19.64 + 14.55 = 34.19 before rounding). 19.6 / 34.2 = 57%, so "most of its work is dispatch" holds.
- Figure 3.1: 0x016E + 2 = 0x0170, and 0x0170 − 5 (the byte FB) = 0x016B. 0xFF00 + 0x43 = 0xFF43. 0x0158 + 3 = 0x015B, pushed as 0x01 then 0x5B.
- `SLA E` 10 statements + `RL D` 10 + `JR NC` 5 = 25, counting the decode fetches. Cycles 2 + 2 + 2 = 6, or 7 when taken, which matches the residual's ticks.
- The `sieve` listing takes 3 + 1 = 4 M-cycles to its class-check exit and 4 + 2 + 2 + 2 + 1 = 11 on its taken path. Both are asserted as the block's minimum and maximum.
- Instructions per block run: 47,895 / 9,611 = 4.98, 290,203 / 69,630 = 4.17 and 47,287 / 12,738 = 3.71, so "every 3.7 to 5 instructions".
- `banks` has 23 blocks: 8 that depend on no bank and 15 with a promise. Each bank has 5 of the 15: the block that starts at the CALL, and the blocks at 0x4005, 0x400B, 0x400C and 0x400F. The three that start in bank 0 are at the CALLs at 0x015E, 0x0166 and 0x016E. Its 192 bank-select stores are 64 rounds × 3.
- 421.4 / 34.2 = 12.3, 409.4 / 33.4 = 12.3 and 449.3 / 37.9 = 11.9: "about 12".
- 1 − 31.4/34.2 = 8.1%, 1 − 29.8/33.4 = 10.8% and 1 − 33.8/37.9 = 10.8%: "8 to 11 percent".
- 31.4 / 10.2 = 3.09, 29.8 / 7.6 = 3.94 and 33.8 / 11.7 = 2.88: "2.9 to 3.9".
- The block loop costs 3.52, 4.42 and 5.75 per M-cycle, and the threaded loop 23.4, 24.6 and 25.9: "3.5 to 5.8" and "23 to 26".
- The eager variant costs 3.3%, 3.6% and 0.6% more than the deferring one: "within 4 percent".
- Flag writes: 262,024 / 523,456 = 50% and 38,432 / 60,787 = 63%.
- Figure 3.3's axis ends at 83,992 M-cycles, the length of `banks`'s run, and 22 of the 23 specializations come before M-cycle 1,500.
- The Key points' ranges (409–449, 33–38, 30–34, 7.6–11.7) match the table.

The numbers and claims that disagree with the code, or with each other, are in H2, M4, M5, M8, M9, L4 and L9. Two small ones are not worth an item:
- Block mode makes 9,612 probes, not 9,611. The first fails, because the machine starts with its horizon at 0, so it steps the NOP at 0x0100 and never runs the block it specialized there. "Probes then never fail" is off by the same one.
- "The same memory as stepping" is asserted only for this chapter's three programs. For Chapter 2's three, the check compares the picture instead.

---

## High

### H1. The Futamura paragraph gives the same objects two different roles
- **Location:** §3.7: "`compileStmts` is the evaluator specialized to one template".
- **Category:** confusing or contradictory.
- **Severity:** high.
- **What I did not understand:** The equations had just taught me to keep three things apart: the interpreter, the specializer and the specialized program, *target*. The next sentence says the chapter "uses the first projection twice". It then calls `compileStmts` the evaluator specialized to one template, and the block specializer "the CPU's step function specialized to a run of ROM". That makes both of them a *target*. Two sentences later, the block specializer is "a generating extension of the step function, written by hand instead of obtained by the second projection". That makes it a *compiler*, the product of the second projection. Both cannot be true.

  The code bears out the second reading. `compileStmts` takes a template and returns a function, and that function is the specialized evaluator. `specializeBlock` takes code and returns a residual block, and that block is the specialized step. On first reading I came away believing that a specializer *is* a specialized program, which is exactly the distinction the three equations exist to make. I sorted it out only by rereading §3.3 and the API list.
- **Smallest fix:** Replace the two sentences with: "This chapter uses the first projection twice, through its results: the function `compileStmts` returns for a template is the evaluator specialized to that template, and each residual block is the CPU's step function specialized to a run of ROM. The programs that produce them, `compileStmts` and the block specializer, take the static input and return the specialized program: each is a generating extension, written by hand instead of obtained by the second projection."

### H2. §3.6's explanation of the threaded result contradicts the chapter's own dispatch numbers
- **Location:** §3.6: "The cache lookup costs nearly as much as the decode it replaces."
- **Category:** confusing or contradictory; number noise.
- **Severity:** high.
- **What I did not understand:** §3.1 says the compiled-templates engine spends 19.6 host instructions per M-cycle in its dispatch loop on `sieve`. §3.6 says the threaded loop costs 23 to 26. Figure 3.2 shows the same thing: the light part of each threaded bar is longer than the compiled-templates one. So the cache lookup costs *more* than the decode it replaces, not "nearly as much".

  Then where do the 8 to 11 percent come from? The next sentence says the operand fetches it removes "are only a few instructions each", which led me to expect a small saving in the templates. `checks/out/tiers.json` says the opposite. Here are the host instructions per M-cycle, for compiled templates and then threaded:

  | | `sieve` | `crc` | `banks` |
  |---|---|---|---|
  | dispatch loop | 19.6 → 23.4 | 21.9 → 24.6 | 24.2 → 25.9 |
  | templates | 14.5 → 8.0 | 11.4 → 5.2 | 13.8 → 7.9 |

  The two engines' template functions differ in only one way: the threaded ones do not read their operand bytes (`templatesC('cycle')` in `tiers.js`). Dropping those reads cuts the template share by 42 to 55 percent, which is 10 to 12 host instructions per guest instruction. The dearer loop then takes back 30 to 57 percent of that. Until I divided the numbers myself, I took away the wrong lesson: "predecoding barely helps because the lookup costs as much as the decode".
- **Smallest fix:** Replace the two sentences with: "Its loop costs more than the one it replaces, 23 to 26 host instructions per M-cycle against 20 to 24, because finding the cache entry costs more than reading the opcode and indexing a table. The saving comes from the templates, which no longer read their operand bytes and cost 42 to 55 percent less; the dearer loop takes back part of it." (The first range is asserted already. The template shares would need an assertion in `checks/03-binding.js`.)

---

## Medium

### M1. The RV32 counts leave out specialization and the devices, and §3.6 does not say so
- **Location:** §3.6: "Each one is the previous one with one more input bound before the program runs."
- **Category:** missing motivation; cross-chapter.
- **Severity:** medium.
- **What I did not understand:** When I read 10.2 host instructions per M-cycle for specialized blocks, my first question was whether that includes the cost of specializing. §3.6 does not say. In `tools/host/tiers.js`, the C for the blocks is generated before the RV32 run, from the blocks the JavaScript machine specialized while running the same program (`engineBlocks(rom, m.blocks, …)`). So the count leaves out specialization entirely, and the C engine is in effect §3.7's static recompiler, fed with blocks found by a run.

  The threaded engine, by contrast, predecodes *during* the run, and its `predecode` is counted in its loop. So for that engine "bound before the program runs" is not true, and the two engines are not charged alike. None of the C engines simulates the devices either: `sync_at` only increments a counter.

  §3.7 eventually tells me that "Chapter 6 measures" the JIT's cost. But §P.5 had promised that "a translator also reports what translating costs, in the same unit", so I expected it here.
- **Smallest fix:** After the list of engines, add: "The C for the block engine is written before the run, from the blocks the JavaScript machine specialized while running the same program, so its counts leave out the cost of specializing; Chapter 6 measures that cost. The threaded engine decodes during the run, and its counts include the decoding. None of the C engines simulates the devices: these programs keep interrupts off, and an access that would be a sync point only calls an empty function." Change "before the program runs" to "earlier".

### M2. "Probe" is defined as an interrupt and horizon check, and then also names the class check
- **Location:** §3.5: "The class checks of §3.3 are the probes that cannot be folded."
- **Category:** confusing or contradictory; undefined term.
- **Severity:** medium.
- **What I did not understand:** Two paragraphs earlier, a probe is the check for "an interrupt that is pending and enabled, and a horizon … that the CPU has reached". A class check tests whether a store's address lies in a shared, device or remap region. That has nothing to do with interrupts or the horizon, so I tried to work out how a class check might be folded into the entry probe, and could not. The Key point repeats the merger ("the one probe that cannot be folded").

  The next sentence also overstates what the effect bitsets predict: the checks are "at the instructions whose bitset contains `unknown`". In the code, only *stores* with dynamic addresses get a class check. A load through HL or SP stays a plain load, and the bus handler looks up its region at run time. A store whose address the specializer has made constant gets no check at all: `sieve`'s block at 0x0151 runs `LD [HL+], A` five times with HL known, and has no check.
- **Smallest fix:** "The class checks of §3.3 are the other run-time test a block makes. A probe asks whether a device may need the CPU; a class check asks whether a store just reached a device. Unlike probes, class checks cannot be folded, because the address is known only when the store runs. Chapter 2's effect bitsets give the candidates: the stores whose bitset contains `unknown`, less those whose address the specializer made constant." In the Key point, write "keep a class check, which cannot be folded".

### M3. The rules for ending a block are incomplete: known branches are followed, loops are unrolled, and a length limit keeps it finite
- **Location:** §3.3: "It stops after an instruction that leaves PC unknown (`RET`, `JP HL`)".
- **Category:** missing motivation; unexplained figure or code.
- **Severity:** medium.
- **What I did not understand:** As listed, the rules never stop a loop whose branch condition is known. My first question was whether the specializer terminates on a `JR` to itself, or on a loop with a constant counter. It does, because `specializeBlock` stops after 32 instructions (`maxInstrs`, with end reason `length`), but neither the prose nor §3.8's API list says so. I found out from the "Try it" sketch.

  `sieve`'s block at 0x0151 has 32 instructions and "ends: length": with HL and BC still constants, it runs on through four and a half passes of the fill loop. `crc`'s block at 0x0151 turns 183 template statements into 13, because the first bits of the CRC are computed while specializing. That is the most striking partial evaluation in the chapter, and the text never shows it. The code also stops after a write to HBUG, which the list leaves out.
- **Smallest fix:** After the list of stops, add: "A branch whose condition is known is not a stop: the specializer follows the arm it takes, so a loop whose counter is still a constant is unrolled, as in the first passes of `sieve`'s fill loop. To keep this finite, a block also stops after 32 instructions." Add `opts.maxInstrs` to §3.8.

### M4. "Compare the statement counts" leads to residual programs as long as their templates, or longer
- **Location:** §3.3: "Their three templates have 25 statements between them". The "Try it" that follows ends: "compare the statement counts."
- **Category:** number noise; missing motivation.
- **Severity:** medium.
- **What I did not understand:** I expected the residual to be much shorter, so I counted. By the sketch's own count, in which an `if` counts with its arms, the `crc` residual has 24 statements against 25. The `sieve` listing has 38 against its templates' 26. Across the sketch, 8 of `sieve`'s 17 blocks and 2 of `crc`'s 9 have residuals longer than their templates, because every exit repeats the writes of every changed location.

  The chapter never says what the count should show, and for a moment I wondered whether specialization makes code bigger. What shrinks is the work on one path. In the `crc` block, a path runs 16 or 17 residual statements against 23 or 25 template statements, and none of the 16 or 17 is a fetch, a decode or a flag that is later overwritten.
- **Smallest fix:** After the listing, add: "By the same count the residual has 24 statements, because each exit repeats the writes; what shrinks is a path, 16 or 17 statements against 23 or 25, with no fetch, no decode and no flag that is overwritten." In the "Try it", write: "compare the statements on one path; where a block branches, the residual can be longer than its templates."

### M5. The deferred-writes paragraph explains a result that its own eager variant contradicts
- **Location:** §3.6: "every flag is a store to the state structure, which no compiler may delete".
- **Category:** confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** The paragraph credits the specializer with turning intermediate flags into temporaries, which clang can delete, where a flag stored to the state cannot be deleted. But the eager variant writes every location to the state structure as soon as its template does (`st->FZ = …`, `lib/host/c.js`), and it costs within 4 percent of the deferring one. So inside a block, stores to the state are apparently deleted, or cheap. What blocks the compiler seems to be the boundary of a separately called template function, not the lack of a temporary.

  The next paragraph then counts the flag writes halving (523,456 → 262,024 for `crc`), right after telling me that deferring is worth under 4 percent. I could not tell whether halving the flag writes matters. The text also does not say that these counts come from the JavaScript machine, while the 4 percent comes from RV32.
- **Smallest fix:** Replace the paragraph's last three sentences with: "What specialization contributes is that a block is one function. In the templates each flag is stored at the end of a separately called function, and the compiler must keep the store. In a block, eager or not, clang deletes a flag that a later one overwrites before anything reads it." In the next paragraph, write "the flag writes to the state, counted in the JavaScript machine, fall from …", and add "on RV32, clang already removes most of them, which is why deferring gains under 4 percent".

### M6. The "threaded" engine is not threaded code by the definition the text gives
- **Location:** §3.6: "each of which ends by jumping to the next".
- **Category:** confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** I know threaded interpreters. The point of threading is that there is no central loop: each handler ends by jumping to the next. The text gives Bell's definition to that effect, and then measures an engine whose `run` loop calls `e->f(…)` and returns to the loop after every instruction (`engineThreaded` in `tiers.js`). That is a predecoded call loop.

  The difference matters here. A reader who knows threading will take "saves only 8 to 11 percent" as a verdict on threaded code, when the engine measured keeps exactly the loop that threading removes. Figure 3.2 labels the row "threaded, predecoded"; the table and the text say "threaded".
- **Smallest fix:** Call the engine "predecoded" in the list, the table and the Key point. After the definition of threaded code, add: "This engine keeps a central loop that calls each handler and returns to it, so it measures predecoding alone; threading proper would also remove the loop's call and return."

### M7. §3.6 has four engines and §3.7 three, and "the residual programs are the same in all three"
- **Location:** §3.7: "The interpreter never runs it."
- **Category:** confusing or contradictory; cross-chapter.
- **Severity:** medium.
- **What I did not understand:** I tried to map §3.6's four engines onto §3.7's three and could not.
  - The threaded engine binds bytes "the first time its address is reached", which is §3.7's definition of a JIT, at the grain of one instruction.
  - The compiled templates are, by §3.7's own account, the evaluator specialized to each template before the program starts, which is what a static recompiler does.

  So which of the four is the interpreter that never runs the specializer? And "the residual programs are the same in all three" cannot include the interpreter, which has none. The Preface also names the one program differently: there it is "an interpreter specialized on the guest's code", here it is "the specializer". Together with H1, this left the chapter's headline claim fuzzier than its measurements.
- **Smallest fix:** "An interpreter, a JIT and a static recompiler then differ only in when the block specializer runs. The interpreter, any of the first three engines of §3.6, never runs it. … The JIT and the static recompiler run the same residual programs; what differs … The threaded engine is the same idea at the grain of one instruction: it binds each instruction's bytes when execution first reaches it." In the Preface, write "one specializer, run at three different times (one of them never)".

### M8. "The horizon itself became sharper in this chapter" contradicts Chapter 2
- **Location:** §3.5: "The horizon itself became sharper in this chapter."
- **Category:** cross-chapter; confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** Chapter 3 says Chapter 2's horizon covered any device and any interrupt, and that it now counts only interrupts enabled in IE. But §2.4 already ends its paragraph on halting with "With no enabled interrupt the horizon is infinite, and a halted CPU falls back to one M-cycle per step". That sentence holds only with the IE filter, because VBlank begins every frame. The code agrees with that sentence: `Machine.nextEvent` passes `this.st.IE` to both devices, and Chapter 2's numbers come from this same machine. I went back to Chapter 2 to find out which horizon its numbers used, and found both descriptions there.
- **Smallest fix:** Replace the first two sentences with: "The horizon counts only interrupts enabled in IE, which §2.4 stated only in passing ('With no enabled interrupt the horizon is infinite'). That is safe for three reasons:" and keep the reasons. Or fix §2.4's description of the PPU's horizon to say "an enabled interrupt".

### M9. Chapter 2's promises about unknown addresses are not taken up, and the machine does not bear them out
- **Location:** §3.5: "Chapter 2's effect bitsets predicted where they would be". Chapter 2 §2.6 promised: "Chapter 3 removes most of the unknowns".
- **Category:** cross-chapter.
- **Severity:** medium.
- **What I did not understand:** Chapter 2 told me that 41% of `wave`'s instructions have unknown addresses, and that Chapter 3 "removes most of the unknowns" because HL is often a known constant inside a block. It also said that both HL loads of `wave`'s handler would "leave the time chain". Chapter 3 never mentions `wave`'s handler, the time chain or these figures, so I checked with the block engine.

  In `wave`'s handler (the blocks at 0x0048 and 0x01AF), `ADD A, [HL]` does become `load 0xFF80`. But the four pushes and four pops still go through SP, which is never known when a block starts. And `LD A, [HL]` still loads from `{4, …}`, whose low byte is dynamic. So 9 of the handler's 10 unknown accesses remain. That is not "most removed", and the chapter is silent about it.
- **Smallest fix:** Add to §3.5, after the class-check paragraph: "Chapter 2 hoped (§2.6) that blocks would remove most unknown addresses. They remove those through HL where HL was set from a constant in the same block, like `wave`'s load from 0xFF80; stack accesses stay unknown because SP is not known when a block starts, so in `wave`'s handler 9 of the 10 unknown accesses remain." Then soften §2.6's "most".

---

## Low (the ten that would help most)

### L1. "Class check" is used in §3.2 before §3.3 introduces it, and the sketch cannot show what it claims
- **Location:** §3.2, "Try it": "a private address, so the load needs no class check."
- **Category:** order; unexplained figure or code. **Severity:** low.
- **What I did not understand:** This is where I first met "class check". When I opened the sketch with nothing known, the residual was `r0 = load {H, L}`, also with no check. In this specializer only stores get a class check in the residual. A load's region is looked up by the bus handler at run time; in the C engines, a load from a constant private address skips the lookup (`lib/host/c.js`). So the difference the text points to cannot be seen in the sketch.
- **Smallest fix:** "…loads from the constant address 0xC000, a private address, so the access can be a plain memory read, with no lookup of its region at run time."

### L2. "RL D overwrites all four before anything reads them", but RL D reads FC
- **Location:** §3.3: "`RL D` overwrites all four before anything reads them."
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** RL D's template is `let r = {v[6:0], FC}`, and the next sentence says the carry reaches RL D as `r1`. As a statement about liveness, the first sentence is false for FC, and I stopped to reconcile the two.
- **Smallest fix:** "and `RL D` overwrites all four; the only one it reads first is FC."

### L3. The `crc` listing skips `r2`, and the dead-code pass that removed it appears only in §3.6
- **Location:** §3.3: "The residual program computes only the second set."
- **Category:** order; unexplained figure or code. **Severity:** low.
- **What I did not understand:** The temporaries run r0, r1, r3, r4, r5. The specializer does emit `let r2 = (r0 == 0)` for SLA E's FZ, and `deadCode` then removes it. I learned about that pass two sections later, in "the specializer's own removal of dead temporaries" and in §3.8. Until then I believed the environment alone had avoided computing the flag.
- **Smallest fix:** Add: "(The specializer emits SLA E's FZ as `r2`. Once RL D's value replaces it in the environment nothing reads it, and a dead-code pass removes it. Every listing in this chapter is printed after that pass.)"

### L4. "The first block of `sieve`" is not the first block, and the "Try it" opens a different block from the one shown
- **Location:** §3.3: "The first block of `sieve`, which fills work RAM, shows it".
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** The listing is the block at the `fill` label, 0x015A. It is the fifth block specialized, and the fourth by address in the sketch. The first block that fills work RAM is at 0x0151, where HL is still the constant 0xC000, so its five stores have constant addresses and need no check. That would have made a nice contrast. Separately, the `crc` "Try it" link (`block=3`) opens "block 4 of 9 at 0x015A", not the 0x015F block printed just above it; `block=4` would open that one.
- **Smallest fix:** "The block at `sieve`'s loop head, 0x015A, which fills work RAM, shows it (the block before it, at 0x0151, runs the first passes with HL still constant and needs no check):". Change the link to `block=4`.

### L5. Figure 3.1 greys the fetches but blacks out `tick`, and the rule in the text covers neither
- **Location:** Figure 3.1 caption: "The opcode and operand fetches become `tick`".
- **Category:** unexplained figure or code. **Severity:** low.
- **What I did not understand:** By §3.2's rule, a statement is static if all its expressions are. A `tick` has no expressions, yet it is black, while `ifetch` is grey; both colours are hard-coded in `figs/03-bta.js`. Both end up as ticks in the residual. Also, `PC := (PC + sext16(imm1))` is grey inside the dynamic `if`, yet the residual keeps an assignment under that `if`. The rule says nothing about statements under a dynamic condition.
- **Smallest fix:** Add to the caption: "Grey marks values only: every fetch and tick keeps its cycle at run time, and a static assignment under a dynamic `if`, like JR's PC, is computed in advance but stays under the `if`."

### L6. "Static" has two meanings, often in one sentence
- **Location:** §3.3: "A load from a constant address in static memory becomes a constant".
- **Category:** undefined term (collision). **Severity:** low.
- **What I did not understand:** §3.2 uses "static" in the binding-time sense (static ⊑ dynamic). §3.3 and §3.4 use it in Chapter 1's effect-class sense ("static memory"). §3.5 goes back to binding time ("its cycle counts are static"). The chapter depends on the link between the two: a byte in a static region is a static value. It never states that link, so for a while I read "static memory" as "memory whose binding time is static", which made the rule circular.
- **Smallest fix:** Add one sentence to §3.3: "Static memory, the effect class of §1.4, is what makes a byte static in the binding-time sense: in ROM, its value is known as soon as the code is."

### L7. "The reference RV32 interpreter" brings back a word Chapter 1 reserved
- **Location:** §3.6 and the Figure 3.2 caption: "the reference RV32 interpreter".
- **Category:** cross-chapter. **Severity:** low.
- **What I did not understand:** Chapter 1 defines "reference semantics" in bold as the evaluator every engine is held to. The Chapter 1 triage (F14) removed "reference" from everything else, and §P.5 calls this program "the RV32 interpreter of ds-js-os". Here it is "reference" again, and for a moment I thought RV32 had become the definition that engines are checked against.
- **Smallest fix:** Write "the RV32 interpreter of §P.5" in both places.

### L8. The slice-of-concat sentence describes the opposite direction
- **Location:** §3.3: "a register pair split into its two registers vanish when the pair is put back together".
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** I read the sentence as describing `{x[15:8], x[7:0]}` → `x`: a pair split, then put back together. The rule (the `slice`/`concat` case in `specialize.js`) does the reverse. It fires on a pair put together and then split, as in `PUSH BC`'s `store (SP - 1), {B, C}[15:8]`, which becomes `B`. A pair that is split and then rejoined is never simplified, because each half is bound to a temporary.
- **Smallest fix:** "That second rule is what turns a register pair that is put together and then split again, as `PUSH BC` does with `{B, C}[15:8]`, back into the register it came from."

### L9. "A table lookup and an indirect call" comes to 37 host instructions, and the figure overstates dispatch's share
- **Location:** §3.1: "dispatch is a table lookup and an indirect call."
- **Category:** missing motivation; unexplained figure or code. **Severity:** low.
- **What I did not understand:** 19.6 host instructions per M-cycle × 90,253 / 47,895 is about 37 per guest instruction, far more than a lookup and a call. `step1` and `run` in `tiers.js` also test for interrupts and the horizon, apply EI's delay, read the opcode through the bus function with its region tests, test for the CB prefix and write PC, and all of it counts as the loop. Separately, Figure 3.2 stacks the dispatch share on a logarithmic axis. The compiled templates' 57 percent is drawn as about 84 percent of the bar, and the blocks' 35 percent as about 54 percent. Reading the figure, I overestimated dispatch until I used the numbers in the text.
- **Smallest fix:** "…a table lookup and an indirect call, in a loop that also tests for interrupts and the horizon, applies EI's delay and reads the opcode through the bus: about 37 host instructions per guest instruction." Add to the caption: "on this scale the light part's length overstates its share; the shares are in the text."

### L10. The staging argument is undercut by the specializer's own load folding
- **Location:** §3.2: "Had the specification computed jump targets from the bytes in memory".
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** §3.3's specializer folds "a load from a constant address in static memory". With PC known and the code in ROM, a target read by `load (PC + 1)` would be folded too, so it would not be dynamic. The sentence holds for §3.2's analysis, which treats loads as dynamic, but not for the specializer the chapter builds, and I was left unsure what staging actually buys.
- **Smallest fix:** "…every target would depend on a load. A binding-time analysis that knows nothing about memory, like the one above, would find each of them dynamic, and the specializer of §3.3 recovers them only for code in ROM. With `imm(i)`, the bytes are static by construction."

---

## Across the chapter boundary

- **Assumed but not established:**
  - Chapter 1 §1.5 explains how to read the simulation relation for a block: R holds at the block's entry and exit, and the events along the way must match. That reading is exactly what allows deferred writes. Chapter 3 never invokes it, and for a page I wondered whether deferring writes was allowed at all.
  - Chapter 1 §1.8 promised that `bindOperands`, which "folds constants", is "the first step of Chapter 3's specializer". `specialize.js` does not use it; it folds through its own `pe`.
  - Chapter 2 §2.2 promised that the block engine leaves an armed HALT bug to `step`. The machine does this, and also falls back while EIP is set (`!st.EIP && !st.HBUG` in `Machine.step`), but §3.3 says only "with no interrupt pending".
  - §P.5's promise that a translator reports what translating costs is not met here (M1).
  - The only new background is C, clang and indirect calls, all fine for this reader.
- **Re-explained, consistently:** `step` (§2.2); the effect classes, and "while the current bank mapping holds", quoted exactly from §1.4; sync points and remap stores; the compiled twin and the reference semantics (§1.6); the timing pass; M-cycles; the cost unit. The decode/operand split of §1.3 pays off exactly as Chapter 1 said it would.
- **Contradicted:**
  - The definition of the horizon (M8).
  - Chapter 2 §2.6's "Chapter 3 removes most of the unknowns" (M9).
  - "Reference" for the RV32 interpreter (L7).
  - The Preface's "one program, an interpreter specialized on the guest's code" against the chapter's "the same specializer" (M7).
  - §3.1's "five parts" put the operand fetches outside the body, while §1.3 says "the body then fetches whatever operand bytes the instruction has". This is minor, but it is the one place where Chapter 3 restates Chapter 1's model differently.
- **Rigor gap:** Chapter 1 trained me to expect a check per template, exhaustive or sampled, and its "Careful" box says that agreement proves only agreement. The specializer is checked by six whole programs, whose blocks use 70 of the 511 templates; the chapter does not give that number. "Constants are computed by the evaluator itself" covers constant folding. It does not cover the logic at the level of statements: deferred writes, exits at class checks, branch arms. One sentence on what is checked and what is not would help.
- **Difficulty jump:** downward, for this reader. §3.1 to §3.5 are home ground: a two-point lattice, an online specializer that is the evaluator with a second kind of value, dead-code elimination. The steep places are two. §3.7 packs three equations, two new notions and a role confusion into one paragraph (H1). §3.6 draws conclusions that depend on details of C and RV32 the text does not show (H2, M1, M5).
- **Ideas in the wrong place:**
  - "Class check" is used in §3.2 and introduced in §3.3 (L1).
  - The dead-code pass shows in §3.3's listing but is introduced in §3.6 and §3.8 (L3).
  - The horizon change in §3.5 is a fact about Chapter 2's machine (M8).
  - Lazy flag evaluation is defined in §3.6 but used by no engine; it serves only as a comparison, which is fine but brief.

---

## Term inventory

"Before def" marks a use that comes before the definition with no pointer to it.

| Term or notation | First use in Ch. 3 | Where defined | Note |
|---|---|---|---|
| binding time | title; opening | §3.1 ¶3 (bold); §P.3 as a thread | ok |
| dispatch | §3.1 ¶4 | §3.1 ¶4 (bold) | the glossary keeps it apart from "interrupt dispatch"; what the "dispatch loop" contains is not stated (L9) |
| compiled-templates engine | §3.1 ¶4 | §3.6 (pointer given) | ok |
| `sieve`, `crc`, `banks` | §3.1 ¶2 | §3.1 ¶2 | ok |
| static / dynamic (binding time) | §3.2 ¶1 | §3.2 ¶1 (the lattice) | collides with the effect class *static* (L6) |
| two-point lattice, join | §3.2 ¶1 | assumed (§P.7) | ok |
| partial evaluation | §3.2 ¶2 | §3.2 ¶2 (bold) | ok |
| residual program | Figure 3.1 caption ("what the specializer … leaves for run time") | §3.2 ¶2 (bold) | ok |
| class check | §3.2, "Try it" | §3.3 (inline, not bold) | **before def**; later called a probe (M2) |
| staging | §3.2 ¶3 | §3.2 ¶3 (bold) | ok; argument weakened by load folding (L10) |
| online / offline | §3.3 ¶1 | §3.3 ¶1 (inline) | ok |
| environment, residual temporary | §3.3 | §3.3 | ok |
| block | §3.3 | informal (used in Ch. 1 §1.5) | stop rules incomplete (M3) |
| specialization point | §3.3 | §3.3 (bold) | the key includes the bank only for blocks with a promise (§3.4) |
| `sync(...)` | §3.3 listing | §3.3, after the listing | ok |
| dead temporaries / `deadCode` | §3.3 (by its effect: `r2` missing) | §3.6 (mention), §3.8 | **before def** (L3) |
| memory promise | §3.4 ¶1 | §3.4 ¶1 (bold) | ok |
| self-modifying code | §3.4 | Chapter 6 (pointer) | ok |
| probe | §3.5 ¶1 | §3.5 ¶1 (inline, not bold; not in `glossary.js`) | promised by Ch. 2 §2.7; meaning widened (M2) |
| horizon | §3.5 | Ch. 2 §2.4 (pointer) | redescription conflicts with Ch. 2 (M8) |
| probe folding | §3.5 | §3.5 (bold) | ok |
| evaluator (engine) | §3.6 | Ch. 1 §1.6 (reference semantics) | ok |
| reference RV32 interpreter | §3.6 | §P.5 ("the RV32 interpreter of ds-js-os") | "reference" collides with §1.6 (L7) |
| predecoding | §3.6 | §3.6 (bold) | ok |
| threaded code | §3.6 (as the engine's name) | §3.6 (bold, same item) | the engine does not match the definition (M6) |
| tier | §3.6 | §3.6 (bold) | ok |
| deferred writes | §3.6 | §3.3 (described, not named) | ok |
| lazy flag evaluation | §3.6 | §3.6 (bold) | ok |
| Futamura projections; ⟦p⟧, *mix* | §3.7 | §3.7 (bold; inline) | ok |
| *int*, *source*, *target*, *compiler*, *cogen* | §3.7, equations | glossed by the sentences after them | ok |
| generating extension | §3.7 | §3.7 (inline; not in `glossary.js`) | roles conflated (H1) |
| code discovery | §3.7 | Chapter 7 (pointer) | ok |
| meta-tracing | §3.7 | §3.7 (inline) | ok |
| `opts.known`, `opts.eager` | §3.8 | §3.8 | `maxInstrs` missing (M3) |
| simulation relation | not used | Ch. 1 §1.5 | would justify deferred writes (see the boundary section) |

---

## What worked

- **The opening number.** 47,895 instructions from 55 addresses, so 871 decodes of each, motivates the whole chapter in one sentence, and it checks.
- **`pe` beside `evalExpr`.** "The evaluator with a second kind of value" is the clearest statement of online partial evaluation I have read. "Constants are computed by the evaluator itself" is a correctness argument a compiler writer accepts at once.
- **Figure 3.1's three examples.** A dynamic branch with static targets, a store to a constant device address, and a push whose values are static but whose address is not: between them they cover every outcome the analysis can have.
- **The `crc` residual.** The carry passes from SLA E to RL D as `r1` without ever touching FC. That is flag elimination across instructions, and I could check it by hand.
- **Memory promises (§3.4).** The promise is checked where the block is found, which is sound because the only write that can break it ends the block. The section is short and complete, and 23, 15 and 3 reproduce exactly from the machine's blocks.
- **Probe folding derived from the timing pass.** The static cycle count pays off a second time, and the argument about IE is careful.
- **The §3.6 table and its ratios.** Every factor and percentage in the prose checks. The eager variant is the control experiment a compiler reader wants, even though its explanation needs fixing (M5).
- **Figure 3.3 and the paragraph after it.** The figure makes "the same specializer at different times" visible. The paragraph says honestly what each column hides: code discovery for the static recompiler, the cost at run time for the JIT.
- **The check script.** It asserts the RV32 numbers, that the plain listings are what the specializer prints, that the `js` listings are copied verbatim from `lib/`, and that the block engine matches stepping on six programs. It runs in under a second.

---

## Top five issues, ranked by harm

1. **H1:** §3.7 calls `compileStmts` and the block specializer specialized programs (the first projection's product) and then generating extensions (the second's), blurring the distinction the projections exist to make.
2. **H2:** "The cache lookup costs nearly as much as the decode it replaces" contradicts the chapter's own 19.6 against 23 to 26. The threaded engine's saving comes from templates that no longer read their operand bytes, and its dearer loop takes back part of it.
3. **M1:** The RV32 counts leave out the cost of specializing (the C blocks are built from a JavaScript run) and the devices, while the threaded engine pays for its decoding, and §3.6 says none of this.
4. **M2:** "Probe" is defined as the interrupt and horizon check and then also names the class check on a store; the effect bitsets' "prediction" of where class checks fall is overstated.
5. **M7:** §3.6's four engines do not map onto §3.7's three; "the interpreter never runs it" and "the residual programs are the same in all three" leave the chapter's headline claim unclear.
