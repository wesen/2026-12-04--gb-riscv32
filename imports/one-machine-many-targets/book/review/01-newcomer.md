# Newcomer review: Preface and Chapter 1

Reader profile: has written compilers (SSA, lattice dataflow, liveness, dominance, register allocation, instruction selection, peepholes, interpreters); knows nothing about emulation, the Game Boy, binary translation, partial evaluation, abstract interpretation, e-graphs or hardware description.

Files read, in order: `chapters/00-preface.md`, `chapters/01-specifying.md`. Figures viewed at their markers: `01-bus`, `01-opmap`, `01-call`, `01-sim`, `01-inputs`. Code opened only to compare with the prose: `lib/sm83/spec.js` (header and bus map), `lib/sem/core.js` (`execStmts`, `compileStmts`, `readSet`), `checks/sem-core.js` (header).

Counts: **2 high, 14 medium, 10 low.**

Numbers I checked and found consistent: 511 = 255 + 256 templates; 19 locations; 13 operations; 500 legal opcodes = 511 − 11 and 500,000 = 1,000 × 500; 16 red cells and 11 filled cells in Figure 1.2; CALL NZ = 49 input bits, DAA = 11 bits; the bars of Figure 1.5 sum to 472 and 39; 1,181,175,058 exhaustive cases equals the sum of 2^bits over the left-hand bars; 4,096 × 511 = 2,093,056; 6,144 = 2,048 + 4,096 for DAA; `execStmts` is 14 lines; `reference.js` is 182 lines; `spec.js` is 262 lines. The numbers that disagree are in L4, L9 and L10.

---

## High

### F14. The word "reference" means three different things
- **Location:** `01-specifying.md` §1.6, "The **reference semantics** is the evaluator over the specification". It conflicts with §1.2, "The independent interpreter in `lib/sm83/reference.js`", with §1.7, "so that a reference reading some location the specification says the instruction does not read", and with Preface P.5, "the reference RV32 interpreter of the ds-js-os project".
- **Category:** confusing or contradictory.
- **What went wrong:** §1.6 names `execStmts` the reference semantics, "the definition every engine in the book is held to". But the file named `reference.js` is the *other* interpreter, the independent one that the definition is checked against. One section later, §1.7 calls that independent interpreter "a reference" and sets it against "the specification". After §1.7 I had it backwards: I thought `reference.js` was the authority and the specification was being tested against it. The check's own header comment also calls `reference.js` "the independent reference".
- **Smallest fix:** In prose, never call `reference.js` "reference". In §1.7, change "a reference reading" to "an independent interpreter reading". Better still, rename the file (for example `independent.js`). In P.5, write "the RV32 interpreter used for counting".

### F12. The simulation definition rules out the engine it was written for
- **Location:** §1.5. It says a JIT "runs many guest instructions as one block of host code", then gives the formula for "one guest instruction" and "one or more engine steps", then says "Read it as a promise kept one instruction at a time". The Figure 1.4 caption says "in as many steps as it likes".
- **Category:** confusing or contradictory.
- **What went wrong:** If a JIT runs a block of guest instructions as one piece of host code, it has no engine state between those instructions where R could hold again. As written, the definition would reject the motivating JIT. As a compiler reader I know CompCert's "star" and "plus" simulation diagrams, and I expected one of them here: several guest steps matched by one engine run, or R required only at block boundaries. The Key points repeat the problem: "a simulation relation holds at instruction boundaries". There is also a small mismatch: the formula says "one or more" engine steps, but the caption says "as many steps as it likes", which seems to allow zero.
- **Smallest fix:** Add one sentence: "For an engine that runs a block at once, read the guest arrow as the block's instructions in sequence; R must hold at block entry and exit, and the events along the way must still match." Make the caption and the formula say the same thing about the number of engine steps.

---

## Medium

### F1. "Every input" is claimed twice and contradicted in §1.7
- **Location:** Preface P.2, "Its operations are 8 bits wide, so every one of them can be checked on every input." Chapter 1 opening: "checks the interpreter against an independently written one on every input each instruction can read." Against these: §1.7, "Above 2^25 it draws 1,000,000 cases", and Figure 1.5, "The 39 to its right are sampled."
- **Category:** confusing or contradictory.
- **What went wrong:** I came into §1.7 believing the whole specification was checked exhaustively. In fact 39 templates (7.6%) are sampled, including a 16-bit operation (`ADD HL, r16`). An SM83 with 16-bit adds, pushes and calls does not have only 8-bit operations.
- **Smallest fix:** In the Preface, write: "most of its instructions can be checked on every input; the few that combine a 16-bit address with more state are sampled (§1.7)." In the Chapter 1 opening, write: "on every input for 472 of the 511 templates, and on a million sampled inputs for the rest".

### F2. Undefined project names in the definition of the cost unit
- **Location:** Preface P.5, "as counted by the reference RV32 interpreter of the ds-js-os project" and "And it is the unit the compiler workbench already reports, so results from the two can be compared."
- **Category:** undefined term / assumed background.
- **What went wrong:** "The compiler workbench" uses a definite article, as if I should already know it, and "ds-js-os" is never introduced. One of the three stated reasons for the book's cost unit means nothing to me.
- **Smallest fix:** Add a clause for each, such as "ds-js-os, the companion project whose RV32 interpreter …" and "the compiler workbench (the companion compiler book/tool, …)". Or drop the third reason.

### F3. Figure 1.1 appears in §1.1 but its labels are only explained in §1.4
- **Location:** §1.1, Figure 1.1 caption, "Each region shows the effect class of its reads and of its writes (§1.4)." The figure labels are `rom0`, `romx`, `vram`, `sram`, `wram`, `echo`, `oam`, `hram`, `unusable`, `io`, and the classes `static/remap`, `shared/shared`, `private/private`, `none/none`, `device/device`.
- **Category:** unexplained figure / order.
- **What went wrong:** None of the region names is expanded at the figure. §1.4 later glosses most of them only by example ("work RAM, high RAM, cartridge RAM", "video RAM and the sprite table, OAM"). It never says which label is which; I had to guess that `sram` is cartridge RAM. `echo` is never explained anywhere. The class pairs cannot be read at all until three sections later.
- **Smallest fix:** In the caption, add a one-line gloss for each name (rom0 = fixed ROM bank, romx = switchable bank, vram = video RAM, sram = cartridge RAM, wram = work RAM, echo = a mirror of wram, oam = sprite table, hram = high RAM). Add one line saying "the label under each name is read class/write class; §1.4 defines them". Alternatively, move the figure to §1.4.

### F4. The Figure 1.1 caption is contradicted by the text, and the 11th region is missing
- **Location:** Figure 1.1 caption, "The red region is device registers: the only place where a single access can act on other hardware immediately." This conflicts with §1.1, "a write to any address from 0x2000 to 0x3FFF selects which bank that is", with §1.4, "**remap**: … (any write to ROM addresses on an MBC1 cartridge)", and with §1.4, "(the `io` region and the interrupt enable register at 0xFFFF)".
- **Category:** confusing or contradictory.
- **What went wrong:** The paragraph just before the figure shows a single ROM write acting on the cartridge controller at once, yet the caption says device registers are the only such place. §1.4 then reveals a second device region at 0xFFFF. In the figure it is only an unlabelled sliver at the right edge, so "the red region" (singular) is also wrong. The Preface promised "a bus map of 11 regions (§1.1)", but I could count only 10 labels.
- **Smallest fix:** Label `ie` at 0xFFFF in the bottom strip. Change the caption to: "The red regions (`io`, and `ie` at 0xFFFF) are device registers. With writes to ROM, which remap the cartridge, they are the places where one access acts on other hardware at once."

### F5. IE and IF are both CPU locations and bus addresses
- **Location:** §1.1 table, "`IE IF` | 8 | which interrupts are enabled, and which are requested". The next paragraph says "The CPU reaches everything else through its **bus**", and §1.4 lists "the interrupt enable register at 0xFFFF" as a device region.
- **Category:** confusing or contradictory.
- **What went wrong:** I could not tell whether a store to 0xFFFF writes the location `IE`, whether reading `IE` in a template is a bus access, or why an access to CPU-held state counts as an observable device event. The only explanation is a code comment in `spec.js` ("also at 0xFFFF and 0xFF0F on the bus"), and the chapter never says it.
- **Smallest fix:** Add one sentence in §1.1: "IE and IF also appear on the bus, at 0xFFFF and 0xFF0F. The specification keeps them as locations so that passes can see them, and a bus access to those addresses reads or writes the location."

### F6. "Machine state" includes the bus, but the chapter then treats the bus as an environment
- **Location:** §1.1, "The **machine state** is then the value of every location together with whatever the bus would return at every address."
- **Category:** confusing or contradictory.
- **What went wrong:** The previous paragraph says 0xFF44 "changes while the CPU runs", so "what the bus would return" is not a fixed snapshot. The MBC1's bank register determines what the bus returns, but no address returns the bank register itself. Later the chapter treats the bus as an outside party: §1.7 says "The test bus answers reads in order, … one input byte per load", and §1.5 says R "is the identity: the engine's state is the 19 locations themselves". I could not tell whether memory and devices are part of the state the transition function maps, or an environment that answers the CPU's accesses.
- **Smallest fix:** In §1.1, write: "The CPU's state is its 19 locations. Everything else sits behind the bus and answers each access. A template is a function of the locations and of what its loads return; Chapter 2 adds the devices' own state."

### F7. The trace is stamped with absolute time, but no state holds the time
- **Location:** §1.1, "takes a machine state to the next one by executing one instruction"; §1.4, "a definition that gives only the final state of each instruction is not enough" and "each stamped with its M-cycle counted from the start of the run"; §1.5, "at the same M-cycles".
- **Category:** confusing or contradictory.
- **What went wrong:** §1.1 defines the SM83 as a function from state to state. §1.4 quietly changes that to state to (state, timed accesses) without saying the earlier definition has been widened. None of the 19 locations is a cycle counter, so I could not see how one instruction step produces events stamped "from the start of the run". In §1.5 I could not tell what an engine's "M-cycle" is: a JIT runs on a host with its own clock.
- **Smallest fix:** In §1.1, say the transition function also produces the list of bus accesses, each with its M-cycle. In §1.4, say time since the start of the run is part of the state (or that each step's stamps are offset by the cycles so far). In §1.5, add: "an engine stamps its events with the guest M-cycle it has computed, not with host time."

### F8. The HALT bug is cited to §1.3, which never mentions it
- **Location:** §1.1 table, "`HBUG` | 1 | the HALT bug is armed (§1.3)". Other mentions: §1.3, "(the 64th cell, 0x76, is HALT)"; §1.6, "both put the CPU into a low-power mode".
- **Category:** undefined term / order.
- **What went wrong:** I went to §1.3 expecting the HALT bug and found nothing. HALT itself is never described beyond "a low-power mode", so a 1-bit location in the CPU's state stays a mystery.
- **Smallest fix:** Fix the reference, and in §1.3 add the sentence `spec.js` already carries: "HALT stops the CPU until an interrupt is requested. If interrupts are disabled and one is already pending, it does not halt; it arms the HALT bug, and the next opcode byte is read twice."

### F9. The chapter never says what runs between templates (interrupts, EI delay, halted mode, "machine step")
- **Location:** §1.1 table, "`EIP` | set by EI; it becomes `IME` one instruction later". Key points: "enter a low-power mode whose length the machine step decides".
- **Category:** missing motivation / undefined term.
- **What went wrong:** Five of the 19 locations concern interrupts and CPU mode (`IME`, `EIP`, `MODE`, `HBUG`, `IE`/`IF`), but no listing uses them, and nothing says who turns `EIP` into `IME`, who dispatches an interrupt, or what happens while `MODE` is halted. §1.1 says the transition function is "executing one instruction", which suggests templates are the whole machine. Then "the machine step" appears for the first time in the Key points, as if it had been defined. §1.6 instead says "a choice of the harness".
- **Smallest fix:** Add one paragraph in §1.3: "Templates describe instructions. A machine step around them, built in Chapter 2, promotes EIP to IME, enters a requested and enabled interrupt, and decides what happens while MODE is halted or stopped." That also defines the Key-points term.

### F10. The first code listing uses opcode fields that are only explained in §1.3
- **Location:** §1.2 listing, "if (z === 4 || z === 5) {" and "return T(`${inc ? 'INC' : 'DEC'} ${R8[y]}`, 1, [".
- **Category:** order / unexplained code.
- **What went wrong:** `z`, `y`, `R8`, `T`, `c8`, `t('v')`, `let_` and `isZero` appear without introduction. The prose after the listing explains only `readR8`, `writeR8` and `flags`. I guessed that `z` and `y` were opcode bit fields; that is confirmed only in §1.3. I also guessed `T(mnemonic, length, body)`, `c8(1)` = 8-bit constant 1, and `t` = the `tmp` leaf. §1.8 later lists `template(...)`, not `T`.
- **Smallest fix:** Add one sentence before the listing: "`z` and `y` are fields of the opcode, bits 2–0 and 5–3 (§1.3); `R8[y]` is the register that field selects; `T(mnemonic, length, body)` makes a template; `c8(1)` is the 8-bit constant 1 and `t('v')` reads the temporary `v`."

### F11. How `ifetch i` relates to `imm(i)`, and where `ifetch` reads
- **Location:** §1.2 table, "`imm(i)` is byte i of the instruction, 8 bits"; §1.2 statements, "`ifetch i` reads byte i of the instruction from the bus"; §1.3, "Before the body runs, `PC` is set to the address after the instruction."
- **Category:** confusing or contradictory.
- **What went wrong:** The same byte appears twice, once as a leaf and once as a statement. I could not tell whether `imm(i)` is valid before `ifetch i`, or why both exist. After §1.3 I also wondered which address `ifetch` reads, since `PC` has already moved past the instruction. The §1.3 sentence "knowing the byte does not remove the cycle the hardware spends reading it" partly clears this up, a section and a half later. The evaluator (`env.pc0 + i`) answers the address question, but the prose does not.
- **Smallest fix:** In §1.2, write: "`ifetch i` is the bus read of byte i, at the instruction's start address plus i. It takes one M-cycle and makes the byte available as `imm(i)`; a body reads `imm(i)` only after its `ifetch`."

### F13. The accuracy-level table mixes up R with the trace, and frame-exact does not fit the definition
- **Location:** §1.5 table, column header "R compares", and the row "frame-exact | the picture and sound at the end of each frame".
- **Category:** confusing or contradictory.
- **What went wrong:** Two paragraphs earlier, R relates states and the traces are compared separately. Now "R compares" lists events. Frame-exact compares only at frame ends, so it cannot be the per-instruction diagram just given, and the Key points say correctness means R "holds at instruction boundaries". "Frame" is never defined, and sound has not been mentioned anywhere before.
- **Smallest fix:** Rename the column to "What must match". Add a sentence: "coarser levels move the points where R must hold (instruction boundaries, then frame ends) and shrink what a trace records". Gloss frame as "one complete picture on the screen".

### F15. Which interpreter does the 1.18-billion-case check actually run?
- **Location:** Chapter opening, "generates an interpreter from it"; §1.5, "An interpreter generated from the specification"; §1.6, "a check holds the two to identical results"; §1.7, "runs the interpreter generated from the specification and the independent interpreter"; §1.7 table, "Evaluator against compiled functions | 256 cases per template, 0 differences"; §1.7, "for that template it is a proof that the two interpreters agree".
- **Category:** confusing or contradictory.
- **What went wrong:** I read the chapter with three interpreters in mind: the evaluator (`execStmts`), its compiled twin (`compileStmts`), and `reference.js`. "The interpreter generated from the specification" is never tied to one of them. The table suggests the exhaustive run used the compiled functions. If so, the "definition every engine in the book is held to" is tied to that proof by only 256 random cases per template, and "a proof that the two interpreters agree" is a proof about the twin, not about the definition. The "check" that ties evaluator to twin is not named in §1.6.
- **Smallest fix:** In §1.6, add "the interpreter generated from the specification is this compiled twin". In §1.7, add one sentence saying which interpreter ran the exhaustive cases, and why 256 cases per template are enough to tie the evaluator to it.

### F16. DAA is the running example of §1.6–1.7 and is never defined
- **Location:** §1.6, "implements DAA in the textbook form (add 0x60, then test the low digit, then add 6)". It is also the subject of §1.7's input example, the planted bug ("the low-digit correction when `FN` is set") and the Try it ("Set **delete body statement** to 5 to remove `FZ := (A == 0)` from the specification").
- **Category:** undefined term.
- **What went wrong:** I don't know what DAA does, so "add 0x60 … add 6", "low digit" and "the low-digit correction when FN is set" were opaque to me. The Try it numbers statements of a body that is never printed, so "statement 5" and "statement 6" have nothing to point at.
- **Smallest fix:** Add one sentence: "DAA (decimal adjust A) corrects A after adding or subtracting two binary-coded-decimal bytes, two decimal digits per byte, using FN, FH and FC to tell which digit overflowed." Print the DAA listing (it is short) before the Try it.

---

## Low (the ten that would help most)

### L1. The definition of M-cycle conflicts with `tick`
- **Location:** Preface P.2, "counted in **M-cycles**: the cycle in which the CPU makes one memory access", against P.4, "`tick` | one M-cycle with no bus access".
- **Category:** confusing or contradictory.
- **Problem:** The definition says every M-cycle has an access; the next table defines an M-cycle without one.
- **Fix:** Write "the time slot in which the CPU can make at most one memory access".

### L2. Numbers before the terms they count
- **Location:** Preface P.2, "Its specification is 262 lines in `lib/sm83/spec.js`: 511 instruction templates (§1.3), 19 state locations (§1.1) and a bus map of 11 regions (§1.1). Chapter 1 shows all of it."
- **Category:** number noise.
- **Problem:** Four counts of things not yet defined. 262 lines holding 511 templates puzzled me until §1.3 explains that templates are generated from opcode fields. "Chapter 1 shows all of it" overclaims: Chapter 1 prints five templates and the bus map.
- **Fix:** Write "fits in one 262-line file, short enough to read in a sitting", leave the counts to Chapter 1, and change "shows all of it" to "explains all of it".

### L3. The Try it points to a section without a sketch
- **Location:** Preface P.6, "Open Chapter 1's [template explorer](lab:sketch?id=01-specifying/explorer&op=196) (§1.3)".
- **Category:** confusing or contradictory.
- **Problem:** Chapter 1 §1.3 has no template explorer; the chapter's only sketch is the check in §1.7.
- **Fix:** Add the explorer link to §1.3 (after Figure 1.2 is a natural place), or correct the reference.

### L4. "Eight" INC and DEC instructions are sixteen
- **Location:** §1.2, "Here is how the specification builds the eight INC and DEC instructions on 8-bit operands".
- **Category:** confusing or contradictory.
- **Problem:** The code makes 8 INC and 8 DEC templates. I confirmed there are 16 with `readSet` over `spec.js`.
- **Fix:** Write "the sixteen INC and DEC instructions", or "INC and DEC on the eight 8-bit operands".

### L5. Two notations for the same tree, mixed in one expression
- **Location:** §1.2, "A rotate left through carry is `concat(v[6:0], FC)`".
- **Category:** confusing or contradictory.
- **Problem:** Printed listings use P.4 forms: `v[6:0]` (high:low, inclusive), `zext9(x)`, `{imm2, imm1}`, `imm1`, `tick`. Constructors use `slice(x, lo, n)` (low bit and count), `zext(x, 9)`, `concat`, `imm(1)`, `tick n`. The text never says these are two spellings of the same thing, and this example mixes them.
- **Fix:** Add a "printed as" column to the §1.2 operations table, and one sentence saying listings use the printed forms.

### L6. Figure 1.3 caption: the fetches' addresses are also decided at run time
- **Location:** Figure 1.3 caption, "the only accesses here whose address is decided at run time".
- **Category:** confusing or contradictory.
- **Problem:** The three `ifetch` addresses depend on `PC`, and the Preface stresses that programs run code copied into RAM.
- **Fix:** Add "the fetch addresses are known as soon as the instruction's own address is".

### L7. What an observable event records, and why a CPU read counts as one
- **Location:** §1.4, "An **observable event** is a bus access to a shared or device region, or a write to a remap region, together with the M-cycle at which it happens."
- **Category:** undefined term.
- **Problem:** The section does not say whether an event includes direction, address and value; I learned that only from §1.7's list of what the check compares. The reason given for shared regions ("other hardware reads the memory on its own clock") explains why writes are observable, not why a CPU read of video RAM is.
- **Fix:** Add "An event records direction, address, value and M-cycle." Add a clause on reads, for example "what a read of shared memory returns depends on when it happens".

### L8. Red means something different in each figure
- **Location:** Figures 1.1–1.5.
- **Category:** unexplained figure.
- **Problem:** Red means a device region (1.1), conditional timing (1.2), an address known only at run time (1.3), observable events (1.4) and the exhaustive/sampled threshold (1.5). After Figure 1.1, I first read the red pushes in Figure 1.3 as device writes.
- **Fix:** Keep red for "observable/device" and use another accent for the other meanings. Or say what red means in every caption.

### L9. STOP is "two bytes" but its second byte is never fetched
- **Location:** §1.6, "the specification as the two bytes the RGBDS reference gives".
- **Category:** confusing or contradictory.
- **Problem:** §1.3 says "the body then fetches whatever operand bytes the instruction has", but Figure 1.2 shows 0x10 taking 1 M-cycle, and the STOP template (length 2) contains no `ifetch 1`.
- **Fix:** Add one clause: "its second byte is skipped, not fetched".

### L10. Figure 1.5 caption: "with 16 more bits" is not true for every sampled template
- **Location:** Figure 1.5 caption, "They combine a 16-bit address with 16 more bits".
- **Category:** confusing or contradictory.
- **Problem:** The bar at 28 bits is `PUSH AF`, which combines `SP` with `A` and four 1-bit flags, 12 more bits. I confirmed this with `readSet`.
- **Fix:** Write "with 12 or more bits (PUSH AF reads A and the four flags)".

---

## Term inventory

"First used" is the first occurrence in reading order. **BEFORE** marks a term used before it is defined. "—" means not defined in the Preface or Chapter 1.

| Term / notation | First used | Defined | Note |
|---|---|---|---|
| intermediate representation | Preface intro | assumed | known to reader |
| guest, host, engine | P.1 | P.1 | clear |
| interpreter, dynamic translator / JIT, static recompiler | P.1 | P.1 | clear |
| "interpreter specialized on the guest's code", specializer | P.1 | — (Ch 3) | **BEFORE**; also used in §1.2, §1.8; Key points say "one specializer", P.1 says "one program, an interpreter specialized" |
| dialect, lowering | P.1 | — (Ch 4) | **BEFORE**; "dialect" is MLIR jargon |
| verified rewrite rules, retargeting | P.1 | — (Ch 5) | preview |
| SM83 | P.1 table | P.2 | **BEFORE** (one section) |
| scheduler; "effects and time in the IR" | P.1 table | — (Ch 2) | preview |
| two-tier JIT | P.1 table | — | preview |
| structured target; "four more lowerings" | P.1 table | — | count unclear against the three host kinds named |
| RV32 | P.1 | P.5 (RV32IM) | **BEFORE** |
| PicoCalc, ESP32-P4 | P.1 | partly (handheld) | ESP32-P4 not needed |
| picture processing unit | P.1 | §1.1, by behaviour | acronym PPU never used |
| register-transfer-level hardware | P.1 | — (Ch 8) | preview |
| DMG | P.2 | P.2 ("the original Game Boy") | gloss only |
| MBC1 / cartridge controller | P.2 | §1.1 (behaviour) | acronym never expanded |
| instruction template | P.2 | §1.3 | **BEFORE** |
| state location | P.2 | §1.1 | **BEFORE** |
| bus map, region | P.2 | §1.1 (bus); region implicit | "bus map" never defined explicitly |
| ROM bank, bank switching | P.2 | §1.1 | **BEFORE** (described loosely in P.2) |
| M-cycle | P.2 | P.2 | definition conflicts with `tick` (L1) |
| video register | P.2 | §1.1 (memory-mapped I/O) | **BEFORE** |
| test ROM | P.2 | P.2 | clear |
| "what other hardware can see" | P.3 | §1.4 (observable event) | **BEFORE** |
| binding time | P.3 | P.3 | clear example |
| sem | P.4 | §1.2 | **BEFORE**, forward ref given |
| printer | P.4 | — | never described; not in §1.8 API |
| location (in `A := e`) | P.4 | §1.1 | **BEFORE** |
| bus (in `ifetch`, `load`) | P.4 | §1.1 | **BEFORE** |
| `:=`, `let`, `v[6:0]`, `{hi, lo}`, `zext9`, `sext16`, `<u`, `?:`, `ifetch`, `load`, `store`, `tick` | P.4 | P.4 | clear; differs from constructor spellings (L5) |
| `n16`, `n8`, `e8`, `[ ]`, LDH | P.4 | — | RGBDS operand notation never explained; inferable from §1.3 |
| cost unit, retired instruction, RV32IM | P.5 | P.5 | clear |
| ds-js-os project, compiler workbench | P.5 | — | F2 |
| check / check script | P.1 table, P.6 | §1.7 (acceptance check) | overloaded: spec check vs chapter's number-asserting script |
| sketch, bench, ▸ | P.6 | P.6 (sketch); bench — | bench undefined |
| partial evaluation, abstract interpretation, e-graphs, hardware description | P.7 | — (Ch 3, 7, 5, 8) | stated as deferred |
| transition function | §1.1 | §1.1 | widened silently in §1.4 (F7) |
| A B C D E H L, SP, PC | §1.1 | §1.1 | clear |
| FZ FN FH FC; zero, subtract, half carry, carry | §1.1 | §1.1 | half carry made concrete in the §1.2 INC B trace |
| F register | §1.1 | §1.1 | clear |
| IME, EI, EIP | §1.1 | §1.1 (table only) | EI instruction and interrupts never explained (F9) |
| MODE: running, halted, stopped, locked | §1.1 | §1.1 | "stops the CPU" in §1.3 refers to locked, not stopped |
| HBUG, HALT bug | §1.1 | — | cited to §1.3, absent there (F8) |
| IE, IF | §1.1 | §1.1 | also bus registers, unexplained (F5) |
| memory-mapped I/O | §1.1 | §1.1 | clear |
| machine state | §1.1 | §1.1 | ill-defined (F6) |
| effect class | Fig 1.1 caption | §1.4 | **BEFORE** |
| rom0, romx, vram, sram, wram, echo, oam, unusable, io, hram | Fig 1.1 | partly §1.4 | echo never; ie not drawn (F3, F4) |
| static, remap, private, shared, device, none | Fig 1.1 | §1.4 | **BEFORE** |
| independent interpreter (`reference.js`) | §1.2 | §1.2 | name clash (F14) |
| Sail, ASL, SLEIGH, p-code, TCG | §1.2 | §1.2 (glossed) | fine |
| value, width | §1.2 | §1.2 | clear |
| leaves `const`, `loc`, `tmp`, `imm` | §1.2 | §1.2 | `tmp` vs `let` not stated; `t(...)` in code |
| `add`…`sext` (13 operations) | §1.2 | §1.2 | binary ops listed as "w → w"; bit-layout widths "as named" |
| statements `let`, `:=`, `ifetch i`, `load`, `store`, `tick n`, `if` | §1.2 | §1.2 | `ifetch`/`imm` relation (F11) |
| `T`, `z`, `y`, `R8`, `c8`, `t`, `let_`, `isZero` | §1.2 listing | §1.3 (z, y); others — | **BEFORE** (F10) |
| `readR8`, `writeR8`, `flags` | §1.2 listing | §1.2 | clear |
| builder | §1.2 | §1.2 (by use), §1.8 | fine |
| evaluator | §1.2 | §1.6 (`execStmts`) | **BEFORE** |
| `decode: ifetch 0` (listing line) | §1.2 listing | §1.3 | **BEFORE** |
| template (fields id, mnemonic, length, fetch, body) | Ch 1 opening, P.2 | §1.3 | **BEFORE** |
| prefix 0xCB, CB table | §1.3 | §1.3 | clear |
| illegal opcode | §1.1 (MODE) | §1.3 | fine |
| decoder, operand bytes | §1.3 | §1.3 | clear |
| fold, "bound to the bytes" | §1.3 | §1.3 | clear; §1.8 calls it `bindOperands` |
| LCD | §1.3 | — | inferable |
| opcode fields x, y, z | §1.2 code | §1.3 | **BEFORE** |
| ALU, `LD r, r'` | §1.3 | assumed / §1.3 | fine |
| BIT, RES, SET, rotates, shifts | §1.3 | — | named only |
| HALT | §1.3 | — | "low-power mode" in §1.6 only |
| timing pass | Fig 1.2 caption | §1.4 | **BEFORE** |
| bus cycle | §1.4 | §1.4 (= M-cycle) | fine |
| observable event, observable trace | §1.4 | §1.4 | contents unstated (L7) |
| sprite table / OAM | §1.4 | §1.4 (gloss) | "sprite" assumed |
| simulation relation R; `→τ`, `⇒τ` | §1.5 | §1.5 | see F12 |
| CompCert, Milner simulation | §1.5 | cited | fine for this reader |
| accuracy level: cycle-exact, instruction-exact, frame-exact | §1.5 | §1.5 | see F13 |
| frame; sound | §1.5 | — | undefined |
| reference semantics | §1.6 | §1.6 | name clash (F14) |
| compiled twin, `compileStmts` | §1.6 | §1.6 | link to "generated interpreter" unclear (F15) |
| oracle | §1.6 | §1.6 | clear |
| transcription error | §1.6 | §1.6 (table) | clear |
| SingleStepTests, ares | §1.6 | §1.6 (ares only as "emulator") | fine |
| hardware vectors / captures | §1.6 | §1.6 | fine |
| DAA | §1.6 | — | F16 |
| STOP | §1.6 | — | "low-power mode"; length issue (L9) |
| harness | §1.6 | assumed | fine |
| acceptance check | §1.7 | §1.7 | fine |
| read-set pass, `readSet` | §1.7 (question asked in §1.2) | §1.7, §1.8 | fine |
| test bus | §1.7 | §1.7 | fine |
| exhaustive, boundary value | §1.7 | §1.7 | clear; the 2^25 threshold is unmotivated |
| `defineMachine`, `builder`, `template`, `execStmts`, `compileStmts`, `readSet`, `writeSet`, `timing`, `effectOf`, `bindOperands`, `decode` | §1.8 (some earlier) | §1.8 | `template` vs `T` in §1.2 |
| machine step | Key points (Ch 1) | — | F9 |

---

## What worked

- P.1 sets up guest, host and engine with a single correctness question, and Chapter 1 pays it off in §1.5.
- P.3 explains binding time with the right example: decoding depends only on bytes, a sum depends on registers.
- The P.4 notation table up front meant I could read every printed listing.
- §1.1 motivates a specification well: manual prose omits things, and emulator source mixes hardware with implementation. Splitting F into four flag locations, with the payoff "nobody reads `FH`", is pitched exactly at a compiler reader.
- Memory-mapped I/O and bank switching are each explained in one sentence with a concrete address (0xFF44; 0x2000–0x3FFF selects the bank).
- §1.2 "carries as wider additions" and the INC B trace with `B = 0x0F` made the half-carry flag concrete.
- §1.3's folding example (`E0 40` → `store 0xFF40, A`), followed by "the fetch stays", is the clearest early sight of binding time.
- §1.4 "Time is position in the body" is a strong, memorable idea, and Figure 1.3 shows it cleanly.
- Grounding §1.5's simulation diagram in CompCert suits this reader. The preview of Chapter 6's R (host registers, unread flags) is concrete.
- The §1.6 oracle table's "what it catches" column and the "Careful" box make the limits of each check explicit.
- §1.7 derives inputs from the read set rather than choosing them by hand. The planted DAA bug shows the check can fail, and the PUSH BC exercise is well chosen.
- Almost every number is internally consistent and reproducible (see the list at the top).

---

## Top five issues, ranked by harm to a newcomer

1. **F14 (high):** "reference" names both the definition (`execStmts`, "reference semantics") and the independent interpreter it is checked against (`reference.js`, "a reference" in §1.7). The reader inverts which artefact is authoritative.
2. **F12 (high):** the simulation definition is per instruction, which excludes the block-at-a-time JIT it was written for, so the chapter's central correctness criterion misleads.
3. **F6 + F7 (medium):** the machine state is ill-defined. It includes "whatever the bus would return", which is time-varying and leaves out the bank register, and it holds no time, yet traces are stamped "from the start of the run". The reader cannot say what the transition function maps.
4. **F9 + F8 (medium):** interrupts, the EI delay, HALT, the HALT bug and the "machine step" are in the state but never explained. The §1.3 cross-reference for the HALT bug is broken.
5. **F16 (medium):** DAA is never defined, yet it carries the §1.6 independence argument, the §1.7 input example, the planted-bug demonstration and the Try it (whose statement numbers point at an unprinted body).
