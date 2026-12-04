# Newcomer review: Chapter 2, Time and effects

Reader profile: has written compilers (SSA, lattice dataflow, liveness, dominance, register allocation, instruction selection, peepholes, interpreters). Knows nothing about emulation, the Game Boy, binary translation, partial evaluation, abstract interpretation, e-graphs or hardware description beyond what the Preface and Chapter 1 teach.

Files read, in order: `chapters/00-preface.md` and `chapters/01-specifying.md` (both in full, since they are short), `harness/glossary.js`, and then `chapters/02-time.md` from first line to last. I viewed each figure at its marker: `02-frame`, `02-pictures`, `02-line`, `02-split`, `02-cost`. I opened code only to compare it with the prose: `lib/gb/machine.js` (header, `Machine` constructor, `step`, `request`), `lib/sm83/step.js` (the three templates) and `checks/02-time.js` (the assertions behind §2.1–2.5). To see what the 3,139/4,437/3,161 trace counts contain (M4), I ran the machine once with a throwaway `node -e` command. It wrote no files.

Counts: **1 high, 8 medium, 10 low.**

Numbers I checked and found consistent:
- 4,194,304 / 4 = 1,048,576, and 4,194,304 / 256 = 16,384.
- 456 × 154 = 70,224 T-cycles, and 70,224 / 4 = 17,556 M-cycles.
- 4,194,304 / 70,224 = 59.73, and 1 / (60 − 59.73) = 3.67 s.
- 80 + 172 = 252, which is the HBlank start in Figures 2.1 and 2.3.
- The dispatch template takes 2 + 1 + 1 + 1 = 5 M-cycles.
- 2 · 2 · 4 · 2 · 32 · 32 · 5 = 163,840 step cases.
- The token-form cycles @2, @8, @13 and @16 all agree with Chapter 1's per-instruction timing.
- PUSH AF + PUSH HL + the 8 listed instructions + POP HL + POP AF = 12 instructions and 4 + 4 + 17 + 3 + 3 = 31 M-cycles. Their 10 unknown accesses plus 2 device accesses give 12 time-chain tokens and 10 memory-chain tokens.
- 289 = 2 × 144 + 1, and 434 = 289 + 145. Catch-ups with lookahead equal sync accesses plus interrupt requests for all three programs.
- The shifts in Figure 2.4 are 104 − 96 = 8 = 4 × 2 and 96 − 84 = 12 = 4 × 3, and 46 × 4 − 80 = 104.

The numbers that disagree or cannot be reconciled from the text are in M3, M4, L5, L6 and L7.

---

## High

### H1. In §2.5, "accuracy level" stops meaning what §1.5 defined, and the two meanings conflict
- **Location:** §2.5: "On this machine, each level is one choice of when a sync access acts on the devices, or when the PPU draws". The table row "`wave` | equal to cycle-exact | flat: every line drawn with the last SCX". "Every access is moved within its instruction, which is exactly what this level permits." Compare Chapter 1 §1.5: "frame-exact | the picture at the end of each frame | any reordering that leaves the frame the same".
- **Category:** cross-chapter; confusing or contradictory.
- **Severity:** high.
- **What I did not understand:** Chapter 1 taught me that an accuracy level is a correctness criterion: what must match between guest and engine. By that definition, an engine that draws `wave` flat is not frame-exact for `wave`, because the picture at the end of the frame differs. Likewise, the "instruction-exact" engine changes `split`'s pixels, which are events in the timed trace (§2.3). So the move this level "permits" produces a trace its own comparison would reject. Chapter 2 uses the level names for implementation strategies instead, and then asks which programs "need" which level. For most of §2.5 I could not tell whether the engines in the table were *correct at a coarser level* or *incorrect*. I worked it out afterwards: a level is a promise about which differences the engine introduces, and it is correct only for programs those differences do not affect. The text never says this. One more thing blurs it: the machine stamps every recorded access at `m.t + 4 * cyc` even when the access acted at `m.t` (`lib/gb/machine.js`, `io.read`/`io.write`). So the CPU side of an instruction-exact run's trace is identical to the cycle-exact one. Chapter 1's own sentence "A finer one runs more games correctly" supports the Chapter 2 reading, so Chapter 1 already contains both meanings. Chapter 2 is where the conflict becomes visible. (This is the Chapter 2 consequence of F13 in the Chapter 1 review.)
- **Smallest fix:** Open §2.5 with two sentences: "§1.5's table lists what an engine at each level is allowed to change. The engines below are the cheapest ones that make exactly those changes, and they are correct for a program only when those changes leave its timed trace (or, at frame level, its picture) unchanged: that is what 'a program needs a finer level' means." Then change the column header in Chapter 1's table from "What must match" to something like "What the engine keeps", so the two chapters say the same thing.

---

## Medium

### M1. Which parts of the machine step are in `sem` and which are JavaScript
- **Location:** §2.2: "Chapter 1 left all three to the machine step. They are written here in `sem`". Later: "The remaining pieces are small enough to write in the function that chooses among the templates." After the listing: "`boundary` is the two-statement template". Key points: "Interrupt dispatch, HALT and EI's delay are written in `sem` beside the instructions."
- **Category:** confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** The section first says all three pieces are in `sem`. It then says the "remaining pieces" (EI's delay and the HALT bug) are written in the JavaScript function. Then it shows that EI's delay is in fact a `sem` template, `boundary`. The HALT bug really is only JavaScript (`base = st.HBUG ? (pc0 - 1) & 0xffff : pc0`). So is the order of interrupt check, then boundary, then fetch. As a compiler reader this matters to me. §1.2 sold `sem` as data so that passes can answer questions about it, and Chapter 3 specializes `sem`. Logic that lives only in `step` is invisible to those passes, and I am left wondering how the specializer will handle a step with HBUG set.
- **Smallest fix:** Replace "The remaining pieces are small enough to write in the function…" with: "Three templates are `sem`: `cpu:halted`, `cpu:boundary` (EI's delay) and `irq:dispatch`. Choosing among them, and the HALT bug's one-byte step back, are JavaScript in `step`." Add half a sentence saying how later chapters deal with the JavaScript part, for example "a translated block never starts while HBUG is set".

### M2. "Fetches the next opcode during the last M-cycle of the current instruction" contradicts the timing model just taught
- **Location:** §2.2: "Chapter 1 left two decisions open that this step settles. The first is where an instruction begins. The SM83 fetches the next opcode during the last M-cycle of the current instruction … Moving the boundary moves no bus access; it only changes which instruction an M-cycle is charged to."
- **Category:** confusing or contradictory; cross-chapter.
- **Severity:** medium.
- **What I did not understand:** In Chapter 1 every template starts with its own fetch at cycle 0 (§1.4: "starting from the opcode fetch at cycle 0"). The last M-cycle of a taken `CALL NZ` is a store, and §P.2 allows at most one memory access per M-cycle. How can the next fetch happen "during" a store? I needed a while to see that the sentence switches to the hardware's other view, in which an instruction's final internal work overlaps the next fetch. Chapter 1 had also not "left this open": it chose cycle 0 = own fetch. Finally, the claim that the choice changes nothing is not true for §2.5. The instruction-exact engine moves accesses to `m.t`, the start of the step, so the 8- and 12-pixel shifts of Figure 2.4 are measured from this boundary and would change if it moved.
- **Smallest fix:** "On the hardware, an instruction finishes its internal work during the M-cycle that fetches the next opcode, so the boundary can be drawn before that fetch or after it. Chapter 1 drew it before (each template starts with its own fetch at cycle 0), as the single-step vectors do. The choice moves no bus access, but it does fix where an instruction-exact engine (§2.5) moves accesses to."

### M3. The timed trace is defined to include pixels, but the one that is recorded and compared does not
- **Location:** §2.3: "The other components contribute their interrupt requests and the pixels they draw. Two runs of the same program agree when their timed traces are equal." Against §2.4: "The machine records the timed trace of a run when asked: every sync access with its T-cycle, and every interrupt request…" and "identical timed traces and identical pictures". Key points: "stamps every observable event of every component".
- **Category:** confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** After §2.3 I believed every pixel was a trace event. Then §2.4 records a trace without pixels and compares pictures separately. Four frames hold 4 × 23,040 = 92,160 pixels, so the counts in §2.3 (3,139…) cannot include them. I had to choose which definition the equivalence claims ("same timed traces") rest on.
- **Smallest fix:** In §2.3, write "…and the pixels they draw, which the machine keeps as the finished picture rather than as events: the recorded trace holds the CPU's sync accesses and the devices' interrupt requests, and pictures are compared alongside it."

### M4. The trace sizes in §2.3 cannot be reconciled with the per-frame counts in §2.7
- **Location:** §2.3: "Run for four frames, the programs produce timed traces of 3,139, 4,437 and 3,161 events."
- **Category:** number noise.
- **Severity:** medium.
- **What I did not understand:** §2.7 says `still` has 2 sync accesses and 1 interrupt request per frame, which is 3 trace events per frame. Four frames should then give about 12 events, not 3,139. I could not resolve this from the text. Running the machine showed that the first two frame windows hold 2,178 and 954 events. These are one-time setup: 1,072 writes to video RAM and about 2,000 reads of device registers. After that each frame adds 3 (`still`), 434 (`wave`) and 9 (`split`). The three numbers in §2.3 therefore measure the start-up code and say nothing about raster effects, yet they appear in the section about raster effects.
- **Smallest fix:** Either drop the sentence, or write "…of 3,139, 4,437 and 3,161 events, most of them the one-time writes that draw the checkerboard; from the third frame on, a frame adds 3, 434 and 9."

### M5. "Schedule" names two different things, and §2.5's title conflicts with the API
- **Location:** §2.4: "four frames run with both schedules" (the first technical use, never defined). The Figure 2.5 caption: "under three schedules". The §2.5 heading and Key points: "Accuracy levels are schedules". §2.8: "`access` and `render` select the accuracy level, `sched` the schedule".
- **Category:** undefined term; confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** In §2.4 a schedule is the catch-up policy: lockstep, after every step, or lookahead. In §2.5 a schedule is the time at which an access acts, or at which the PPU draws. The API then says the accuracy level and the schedule are separate options. "Accuracy levels are schedules" and "`sched` the schedule" cannot both be true with one meaning of the word, and this makes H1 harder to untangle.
- **Smallest fix:** Define the word once in §2.4: "a **schedule** is the rule for when the devices are caught up". Retitle §2.5 "Accuracy levels are choices of time" (and change the Key point to match), keeping "schedule" for `sched` only.

### M6. "Needs cycle-exactness exactly when it writes a register at a time the PPU is reading it" is too strong
- **Location:** §2.5: "A program needs cycle-exactness exactly when it writes a register at a time the PPU is reading it. That is a property of the program's timed trace, not of its source, so in general it can be found only by running the program at both levels and comparing."
- **Category:** confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** "Exactly when" reads as a characterization, and I found counterexamples in this same chapter. `wave` reads LY (0xFF44), and the value of that read depends on its cycle, so a read near a line change can return a different line at instruction-exact level. The same holds for STAT and the timer's 0xFF04, and for writes to the timer. "Only by running … and comparing" also settles the question for one run with one input, not "in general".
- **Smallest fix:** "A program needs cycle-exactness when moving one of its sync accesses within its instruction changes its timed trace: for the PPU, typically a write to a video register during mode 3, or a read of LY or STAT near a mode change. Running both levels and comparing shows this for one run; it is not decidable from the source in general."

### M7. Chapter 1 promised a measurement of each level's cost and of which games need which; Chapter 2 delivers neither as promised
- **Location:** Chapter 1 §1.5: "A coarser level … permits more transformations and runs faster … Chapter 2 measures what each level costs and which games need which." Chapter 2 §2.5: "A real frame-exact renderer draws the picture once, in a loop that runs fast". §2.7: "Chapter 6 measures how many in the cost unit; this chapter counts the calls."
- **Category:** cross-chapter; missing motivation.
- **Severity:** medium.
- **What I did not understand:** Chapter 2 measures schedules (Figure 2.5), all at the cycle-exact level, rather than levels. It argues, but does not measure, that cycle-exact costs no more than instruction-exact. That result contradicts Chapter 1's "coarser … runs faster", and the chapter never says it is overturning that expectation. Frame-exact's cost is not quantified. In this machine frame-exact still catches up at each access's own cycle ("Accesses act at their own cycle"), so I cannot tell what it saves here. And "which games" became three 143- to 428-byte book programs. I finished the chapter unsure whether the headline result ("costs no more") was measured or only argued.
- **Smallest fix:** In §2.5, add one sentence: "This overturns the expectation of §1.5 for the two finer levels." Add one line to the §2.7 table, or one sentence after it, giving catch-ups per frame at instruction-exact level (identical, if the argument holds) and saying what frame-exact saves: PPU drawing, not catch-ups. In Chapter 1, change "which games need which" to "which of its programs need which".

### M8. "What a frame costs" counts calls, but the calls do very different amounts of work
- **Location:** §2.7: "The number of catch-ups per frame is a measure of synchronization cost that does not depend on the host." Figure 2.5, on a log scale: 17,556 against 3.
- **Category:** missing motivation; number noise.
- **Severity:** medium.
- **What I did not understand:** A lockstep catch-up advances the devices by 4 T-cycles. A lookahead catch-up may advance them by a whole frame, during which the PPU draws every pixel. The devices' total work is the same under every schedule. From the section title and the log-scale bars I first read lookahead as making a frame thousands of times cheaper. The real saving is per-call overhead, plus the halted CPU's steps (17,535 down to 12 for `still`), and the chapter does not say this.
- **Smallest fix:** Add after the table: "The devices do the same work under every schedule (the PPU still draws 23,040 pixels a frame). What lookahead removes is the per-call overhead and, above all, the halted CPU's one-M-cycle steps."

---

## Low (the ten that would help most)

### L1. 70,224 is used four paragraphs before it is derived
- **Location:** §2.1: "the DMG draws 4,194,304 / 70,224 = 59.73 frames per second".
- **Category:** order. **Severity:** low.
- **What I did not understand:** I had to take 70,224 on trust until the PPU paragraph derives it as 456 × 154.
- **Smallest fix:** Write "4,194,304 / 70,224 (a frame's T-cycles, derived below)", or move the clock-domain paragraph after the PPU paragraph.

### L2. STAT and LY are used but never tied to their addresses
- **Location:** §2.2: "the PPU's STAT conditions". The Figure 2.3 caption: "the read of LY and the write of SCX". §2.6: "from the read of LY to the write of SCX".
- **Category:** undefined term. **Severity:** low.
- **What I did not understand:** §2.1 gives 0xFF41 and 0xFF44 without names, while TIMA, SCX, SCY and BGP do get names. I matched LY to 0xFF44 only when the token listing showed `load.device … 0xFF44`. §2.1 names ten register addresses, and only four are used again, so this is where the hardware density peaks.
- **Smallest fix:** In §2.1, write "at 0xFF41 (STAT) and 0xFF44 (LY)".

### L3. "The jump at the vector" uses a term never defined
- **Location:** §2.5: "Then come the interrupt dispatch, the jump at the vector, and each instruction of the handler".
- **Category:** undefined term. **Severity:** low.
- **What I did not understand:** §2.2 shows `PC := … 0x40 … 0x48 …` but never says that these addresses are called vectors, or that a program usually puts a jump there to reach its real handler. I guessed both.
- **Smallest fix:** In §2.2, after the listing: "The five addresses 0x40 to 0x60 are the interrupt vectors; each has room for only a few bytes, so a program usually puts a jump there to its handler."

### L4. A truncated listing in §2.4
- **Location:** §2.4: the listing that begins `if (this.opts.sched === 'lookahead' && st.MODE === 1 && … && this.horizon !== Infinity …` and stops after `const c = …`.
- **Category:** unexplained figure or code. **Severity:** low.
- **What I did not understand:** The listing opens a block and never closes it, so I had to guess what is done with `c`. `this.horizon !== Infinity` also raises the question of what a halted CPU does when no interrupt is enabled.
- **Smallest fix:** Show the block through its `return` (`this.t += 4 * c; … catchUp(this.t); this.horizon = this.nextEvent(); return c;`), and add "(with no enabled interrupt the horizon is infinite, and the CPU steps one M-cycle at a time)".

### L5. The text and caption on "after every step" do not match the table, and the Key point miscounts
- **Location:** The Figure 2.5 caption: "catching up after every CPU step costs one per step". §2.7: "Catching up after every step costs one catch-up per CPU step". Key points: "with tens or hundreds of catch-ups per frame instead of thousands".
- **Category:** number noise. **Severity:** low.
- **What I did not understand:** The table shows steps plus sync accesses: 17,535 + 2 = 17,537, 13,061 + 289 = 13,350 and 17,470 + 6 = 17,476. That schedule catches up at sync points as well, which only `lib/gb/machine.js` says ("after every CPU step as well"). In the Key point, `still` and `split` have 3 and 9 catch-ups, not "tens", and the alternative is 13,000 to 17,500.
- **Smallest fix:** In the caption and text, write "one per step plus one per sync access". In the Key point, write "with 3 to 434 catch-ups per frame instead of 13,000 or more".

### L6. 2,464 instructions against 2,754 steps
- **Location:** §2.6: "Of the 2,464 instructions `wave` executes in a frame". Compare the §2.7 table: "CPU steps, with lookahead | … | 2,754".
- **Category:** number noise. **Severity:** low.
- **What I did not understand:** Two counts of the same frame disagree until you reason that 2,464 instructions + 145 dispatches + 145 halted skips = 2,754. I worked it out, but only because I suspected an error.
- **Smallest fix:** In §2.7, add "(2,464 instructions, 145 dispatches and 145 halted skips)".

### L7. §2.5's arithmetic cannot be redone from the page
- **Location:** §2.5: "Added up, that is 46 M-cycles, or 184 dots". The Figure 2.4 heading: "a store in M-cycle 2 of 3".
- **Category:** number noise. **Severity:** low.
- **What I did not understand:** §2.5 says the position "can be computed", but the `split` handler is not shown, so I could not check 46. I also could not derive line 96's pixel 96. `checks/02-time.js` has the breakdown (dispatch 5, JP 4, PUSH AF 4, LDH 3, CP 2, JR 2, …). "M-cycle 2 of 3" reads as the second of three. That reading gives 1 M-cycle early, which is 4 pixels, not 8. The count is 0-based, as in Chapter 1, but the "of 3" suggests 1-based.
- **Smallest fix:** Print the sum in one line: "1 (wake) + 5 + 4 + 4 + 3 + 2 + 2 + … = 46". In the figure, write "the store at M-cycle 2 (of 0–2)".

### L8. Both of the opening's "two results" are stated more strongly than the chapter supports, and "static" is overloaded
- **Location:** Opening: "The effect classes of Chapter 1 say exactly where the components must be brought up to date. And because the M-cycle of every access is known before the program runs…" Key points: "since every access's M-cycle is static".
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** §2.4 shows that effect classes give only the sync points. Interrupts need horizon catch-ups, which no effect class predicts. An access's M-cycle is known before the run only relative to the start of its instruction, and only per path (CALL NZ), not as an absolute time. In the Key point, "static" collides with the effect class *static* that §2.6 uses a dozen times.
- **Smallest fix:** In the opening, write "say exactly which accesses must bring the components up to date", and "the M-cycle of every access, counted from the start of its instruction on each path, is known before the program runs". In the Key point, write "known before the run" in place of "static".

### L9. "It is exact": what about a request that arrives during the dispatch's wait states?
- **Location:** §2.4: "The simple remedy is to catch the devices up after every CPU step. It is exact". Compare §2.2: "The template reads IE and IF after the first push, not before … the order of a `let` and a `store` is a statement about the hardware."
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** §2.2 makes a point of when, inside the dispatch, IE & IF is read. But `let p = (IE & IF)` reads locations, not the bus, so no catch-up happens before it unless the push hit 0xFFFF. A request raised by the PPU or timer between the start of the step and that read is therefore invisible in both schedules. Both schedules would agree, so the §2.4 trace check cannot detect this. I could not tell whether "exact" means exact to the hardware or exact to the step-by-step machine.
- **Smallest fix:** Write "It is exact at instruction boundaries; a request that arrives during the dispatch's own wait states is seen at the next step, a simplification this model shares with …", or explain why the case cannot arise.

### L10. Test ROMs: Chapter 1's promise, and a puzzling sentence
- **Location:** Further reading: "running them on this machine needs your approval to download them." Compare Chapter 1 §1.6: "test ROMs need the whole machine, which Chapter 2 also builds."
- **Category:** cross-chapter; confusing. **Severity:** low.
- **What I did not understand:** I expected Chapter 2 to run at least `ie_push`, which §2.2 cites. The chapter never says whether the machine passes it. The check in `checks/02-time.js` uses a hand-built state instead. "Needs your approval" reads like a note from the build tooling: whose approval, and through what?
- **Smallest fix:** Write "The machine has not been run against them here; `checks/02-time.js` reproduces `ie_push`'s case from a constructed state", and drop the approval clause or say what it means for a reader.

---

## Across the chapter boundary

- **Assumed but not established:** "STAT", "LY" and "vector" (L2, L3). The SM83's fetch overlap (M2). "Wait states" and "sprite" lean on hardware vocabulary that Chapter 1 did not give, but context is enough for them. The Preface (P.3) says "each chapter says which [thread] it advances"; Chapter 2 does not say. The answer is observation and representation, which can be guessed.
- **Re-explained, consistently:** M-cycle (now with the T-cycle beneath it), the HALT bug, IE and IF as locations behind bus addresses, effect classes, and the timing pass. All agree with Chapter 1.
- **Contradicted:** the accuracy levels (H1). "Chapter 1 left open where an instruction begins" (M2). The promised cost measurement and the expectation that coarser levels are faster (M7). Chapter 1's promise that Chapter 2 writes the machine step in `sem` (M1, for the HALT bug).
- **Difficulty jump:** small overall. The steepest part is §2.1, which brings ten register addresses and a dozen PPU terms in three paragraphs after Chapter 1's slow pace. The rest (the step code, discrete-event simulation, lookahead, token form) is comfortable for this reader. §2.6 is the easiest section in the chapter for a compiler person.
- **Ideas in the wrong place:** none serious. §2.6's token form previews Chapter 4 and says so. The "probe" is named as Chapter 3's term and is used only as a pointer.

---

## Term inventory

"Before def" marks a use that comes before the definition with no pointer to it.

| Term or notation | First use in Ch. 2 | Where defined | Note |
|---|---|---|---|
| T-cycle | §2.1 ¶1 | §2.1 ¶1 (bold) | ok |
| clock domain | §2.1 ¶2 | §2.1 ¶2 (bold) | ok |
| resampling | §2.1 ¶2 | §2.1 ¶2 (inline) | ok |
| frame | §2.1 ¶2 | Ch. 1 §1.5 | ok; 70,224 used before derived (L1) |
| timer | opening | §2.1 (bold) | bold, but not in `glossary.js` |
| TIMA; 0xFF04/05/06/07 | §2.1 | §2.1 | only TIMA is named; DIV/TMA/TAC are not |
| picture processing unit (PPU) | opening (and Ch. 1 §1.1, informally) | §2.1 (bold) | bold, but not in `glossary.js` |
| dot, line, VBlank, HBlank, modes 0/2/3 | §2.1 | §2.1 (inline) | mode 1 appears only in Figure 2.1 |
| sprite table, sprite, OAM | §2.1 | Ch. 1 Figure 1.1 caption ("the sprite table") | "sprite" itself never defined |
| background layer, tile, map, window | §2.1 | §2.1 (inline) | ok |
| SCX, SCY, BGP | §2.1 | §2.1 | ok |
| 0xFF41, 0xFF44, 0xFF45 | §2.1 | §2.1 (unnamed) | see STAT, LY |
| STAT | §2.2 ¶2 | never | **before def / undefined** (L2) |
| interrupt dispatch | §2.2 ¶2 | §2.2 ¶2 (bold) | ok |
| wait states | §2.2 ¶2 | never (glossed by `tick 2`) | jargon |
| handler | §2.2 ¶2 | informal | ok |
| `~` (bitwise not) | §2.2 dispatch listing | not in §P.4 table | inferable |
| `cpu:halted`, `irq:dispatch` | §2.2 listings | §2.2 | ok |
| `boundary` / `cpu:boundary` | §2.2 `step` listing | §2.2 (line after listing); named `cpu:boundary` only in §2.8 | **before def** by a few lines |
| instruction boundary | §2.2 | §2.2 ¶ after listing | conflicts with Ch. 1 framing (M2) |
| timed trace | §2.3 ¶1 | §2.3 ¶1 (bold) | contents contradicted in §2.4 (M3) |
| raster effect | §2.3 ¶2 | §2.3 ¶2 (bold) | ok |
| `still`, `wave`, `split` | §2.3 | §2.3 | ok |
| lockstep | §2.4 ¶1 | §2.4 ¶1 (inline) | ok |
| discrete-event simulation | §2.4 ¶2 | §2.4 ¶2 (bold) | ok |
| change points | §2.4 ¶2 | never | vague |
| sync point | §2.4 ¶3 | §2.4 ¶3 (bold) | ok |
| catch-up | §2.4 heading "Catching up" | §2.4 ¶3 (bold) | heading only, before def |
| horizon (`m.horizon`, `nextEvent`) | §2.4 bus-handler listing | §2.4 lookahead ¶ (inline) | **before def** (in code) |
| lookahead | §2.4 | §2.4 (bold) | ok |
| schedule | opening (informal), §2.4 "both schedules" (technical) | never | **undefined**, two meanings (M5) |
| cooperative thread | §2.4 | not defined | assumed background; fine for this reader |
| LY | Figure 2.3 caption | never | **before def / undefined** (L2) |
| cycle-, instruction-, frame-exact | §2.5 | Ch. 1 §1.5 | meaning shifts (H1) |
| vector | §2.5 "the jump at the vector" | never | **undefined** (L3) |
| effect bitset; `unknown` bit | §2.6 | §2.6 (bold) | ok |
| no check / known sync point / unknown address | §2.6 | §2.6 | ok |
| effect token | §2.6 | §2.6 (bold) | ok |
| sea-of-nodes | §2.6 | cited | assumed compiler background; fine |
| memory chain `m`, time chain `t`, `@n` | §2.6 | §2.6 | ok |
| `load.device`, `load.unknown`, `store.device` | §2.6 listing | not stated | inferable |
| "start of the run" (in token form) | §2.6 | — | means "first listed instruction", not the program's run as in Ch. 1 |
| probe | §2.7 | Chapter 3 (pointer given) | ok |
| static (binding-time sense) | Key points | — | collides with effect class *static* (L8) |

---

## What worked

- **The `ie_push` example in §2.2.** It is the best demonstration so far that "time is position in the body": moving one `let` between two stores *is* the hardware behaviour, and the check reproduces it.
- **Three tiny programs that separate the levels.** The table in §2.5 plus Figure 2.4 made raster effects concrete at once. Deriving the 8- and 12-pixel shifts directly from Chapter 1's timing pass is the strongest link between the two chapters.
- **Figure 2.3.** One line under both catch-up policies explained lookahead faster than the prose did.
- **Sync points come directly from Chapter 1's effect classes.** The reuse is clean, and the bus-handler listing is short enough to read whole.
- **§2.6 token form.** It is immediately legible to a compiler reader, and every number in it (@2, @8, @13, @16; 12 instructions, 31 M-cycles, 10 + 12 tokens) checks out against Chapter 1.
- **The §2.7 table is internally consistent** (289 = 2 × 144 + 1; 434 = 289 + 145), and its numbers match Figure 2.5.
- **The 163,840-case check** can be reproduced by hand from the sentence that describes it.

---

## Top five issues, ranked by harm

1. **H1:** in §2.5 the accuracy levels become engine strategies whose pictures differ, which contradicts §1.5's definition of a level as what must match.
2. **M3 (with M4):** the timed trace is defined to include pixels, but the recorded trace holds only sync accesses and interrupt requests, and its sizes (3,139…) are dominated by setup and do not match the per-frame counts.
3. **M5:** "schedule" means both the catch-up policy and the accuracy level, so "Accuracy levels are schedules" contradicts the API's separate `sched` option.
4. **M2:** "fetches the next opcode during the last M-cycle" conflicts with Chapter 1's own-fetch-at-cycle-0 model, and the claim that the boundary choice changes nothing is false for instruction-exact.
5. **M7:** Chapter 1 promised a measured cost per level. Chapter 2 measures schedules, only argues cycle-exact = instruction-exact, never quantifies frame-exact, and does not flag that this overturns "coarser runs faster".
