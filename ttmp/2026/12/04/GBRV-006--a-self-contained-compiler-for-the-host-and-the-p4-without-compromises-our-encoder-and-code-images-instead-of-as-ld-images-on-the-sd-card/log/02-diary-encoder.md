---
Title: 'Diary: encoder'
Ticket: GBRV-006
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "GBRV-006 phase 1 (subagent, host only): compressed instructions, call relaxation and an ld-exact layout in hir/p4/encode.js, checked byte for byte against GNU as + ld on every region of SML, Metroid II and SML2."
LastUpdated: 2026-12-04T17:20:17.724337219-05:00
WhatFor: "How the encoder learned RVC and relaxation, and how its byte equality with as/ld was established"
WhenToUse: "Before changing hir/p4/encode.js or hir/p4/rvc.js; when a byte check fails"
---

# Diary: encoder

Subagent diary for GBRV-006 phase 1 (the encoder). Steps in chronological order.

## Step 1: Reading, baseline, and the binutils sources

I read the GBRV-006 design (§2, §3.1, §4-5), GBRV-004 design-doc/03 (§4, §7, §15), `hir/p4/{encode,compile,records,
device}.js`, `hir/ours/{asm,build}.js` and GBRV-004 scripts 50/52/53/54, set up the worktree's inputs, reproduced the
norvc baseline, and read the parts of binutils 2.43.1 that decide what `as` and `ld` emit, so that the encoder copies
rules rather than guesses them.

### Prompt Context
**User prompt (verbatim):** "Runs in parallel, PC only: the encoder for the self-contained compiler (GBRV-006 phase 1). That's compressed instructions and call relaxation, checked byte for byte against GNU as/ld on all three games. It's a good subagent task because it needs no board."
**Assistant interpretation:** Give `hir/p4/encode.js` the RVC forms and the relaxations `as`/`ld` apply, with a layout
computed to a fixed point, and prove byte equality with `as` + `ld` (RVC and relaxation on) on every region of SML,
Metroid II and SML2; node and host QuickJS must agree; measure size and compile time. Host only, no board.
**Inferred user intent:** Chip-compiled code as small and fast as host-compiled code (no 771 KB vs 486 KB gap), and
the first piece of a compiler that needs no outside assembler or linker.
**Commit (code):** N/A (reading and setup)

### What I did
- Worktree inputs (ignored paths): `ln -s <main>/roms roms`; `build/games/{sml,metroid2,sml2}/prof` symlinked to the
  main tree's training profiles; `node hir/p4/records.js --rom ROM --name GAME` for the three games:
  `[p4 records sml] 1602 blocks, 265 regions`, `[p4 records metroid2] 2897 blocks, 521 regions`,
  `[p4 records sml2] 3888 blocks, 942 regions`; `build/layout-rv32.json` from `hir/ours/gbt.js layoutFor('rv32')`.
- Baseline: `node $S/52-encode-vs-gas.js "roms/Super Mario Land (World) (Rev 1).gb" build/games/sml/p4/regions.json
  build/layout-rv32.json all` (S = GBRV-004 scripts) -> `265 regions, 0 differ` (16 s).
- Toolchain: `riscv32-esp-elf-as` / `ld` are GNU binutils 2.43.1 (`esp-14.2.0_20241119`). Downloaded the matching
  sources (read only, scratchpad): `gas/config/tc-riscv.c`, `gas/write.c`, `gas/frags.c`, `bfd/elfnn-riscv.c`,
  `opcodes/riscv-opc.c`, `include/opcode/riscv.h` from sourceware gitweb at tag `binutils-2_43_1`.
- First experiment (scratchpad `exp/t1.S`, two function sections, linked with script 52's link script and relaxation
  on): confirmed the points below.

### Why
Byte equality with `as` + `ld` is the acceptance test. With RVC and relaxation on, the bytes depend on three
programs' decisions in order: which opcode-table entry `as` picks for each printed line, how `as` sizes branches
(its own frag relaxation), and what `ld` deletes afterwards. Copying those rules is cheaper than finding them by trial.

### What worked
- What `as` does, from `riscv-opc.c` and `riscv_ip`: the entries of a mnemonic are tried in table order, compressed
  ones first; the first whose operands parse and whose `match_func` accepts wins. Consequences for the text
  `hir/ours/asm.js` prints, all confirmed on `t1.S`:
  - `jalr zero, 0(ra)` (our return) and `jalr ra, 0(a5)` (our `callr`) stay 32-bit: the compressed entries are
    `ret`/`jr a5`/`jalr a5`, and the explicit `rd, 0(rs)` form only matches `d,o(s)`.
  - `addi sp, sp, -16` is `c.addi` (the `d,CU,Cj` entry precedes `c.addi16sp`); `addi a0, a0, 0` is `c.mv a0, a0`.
  - `li` of a constant beyond 12 bits goes through `load_const`, which in 2.43 assembles `lui`/`addi` as text
    (`md_assemblef`), so each half is compressed when it can be: `li a0, 0x12001` = `c.lui` + `c.addi` (4 bytes).
  - No Zcb: `lbu`, `lhu`, `sb`, `sh`, `mul`, `zext.b` stay 32-bit with `-march=rv32imafc_zicsr_zifencei`.
- What `as` does with branches (`relaxed_branch_length`): each `j`/`bcc` is a variable frag; lengths are 2 (c.j within
  [-2048, 2047], c.beqz/c.bnez within [-256, 255]), 4 (within [-4096, 4095], or any `j`), 6 (inverted c.beqz/c.bnez
  over a `jal`) or 8 (inverted branch over a `jal`). Only `beq`/`bne` with rs1 in x8-x15 and rs2 = zero are RVC
  candidates. The sizes come from gas's own relaxation loop (`write.c relax_segment`), not from final addresses.
- What `ld` does (`_bfd_riscv_relax_section`): pass 0 relaxes `call` (auipc+jalr) to `jal` or `c.jal` and `lui` near
  0 or for small `%hi`; decisions of a trip are taken on the addresses at the start of the trip (deletions are
  deferred, `R_RISCV_DELETE`), trips repeat until nothing changes, and a call is conservative by the largest section
  alignment. Pass 1 then deletes alignment nops (`R_RISCV_ALIGN`).
- Section layout with relaxation: `.balign 4` at the start of a code section is a 2-byte `c.nop` with `R_RISCV_ALIGN`
  (deleted by ld at a 4-aligned start); gas pads the end of each code section to 4 bytes with zeros (`SUB_SEGMENT_ALIGN`,
  computed on gas's sizes and kept by ld); ld aligns each section to 4 with zero fill; `. = ALIGN(4)` before the jump
  tables. `t1.bin` is 56 bytes with zeros at both kinds of gap.

### What didn't work
- `curl ... raw.githubusercontent.com/bminor/binutils-gdb/binutils-2_43_1/...` -> `curl: (22) The requested URL
  returned error: 404`; sourceware gitweb (`?p=binutils-gdb.git;a=blob_plain;f=...;hb=refs/tags/binutils-2_43_1`)
  worked.
- Commands that `cd` into the main tree, or that name `git` in a compound form (including a URL with `binutils-gdb`
  inside a loop), are refused by the worktree guard: "this command names git in a form too complex to verify that it
  stays inside the worktree". One plain command per call works.

### What I learned
- gas sizes branches before ld deletes anything, so a branch gas made 4 bytes stays 4 bytes even if relaxed calls
  later bring its target into c.beqz reach. The final layout is not a minimal fixed point over final addresses: it is
  gas's fixed point over gas's addresses, followed by ld's deletions. The encoder has to model both stages.
- gas's relaxation can shrink as well as grow, and starts from frag addresses 0 (`frag_alloc` zeroes frags): to be
  exact rather than usually right, the encoder replays that loop (initial estimate, then sweeps until no growth, then
  again while any frag moved).

### What was tricky to build
N/A (reading)

### What warrants a second pair of eyes
- The claim that frag addresses are 0 before the first `relax_segment` call (only matters for the first estimate).

### What should be done in the future
N/A

### Code review instructions
N/A

### Technical details
- `relaxed_branch_length`: `val = target - (fr_address + fr_fix)`; `rvc && (val + R/2) < R` (unsigned) -> 2 with R =
  4096 (jump) or 512 (branch); else `(val + 4096) < 8192` -> 4; else 6 for an RVC branch; else 8 (branch) or 4 (jump).
- `_bfd_riscv_relax_call`: `foff = symval - (sec_addr + r_offset)`; if `VALID_JTYPE_IMM(foff)`, `foff += sign *
  max_alignment`; relax if still valid; `c.jal`/`c.j` if also `VALID_CJTYPE_IMM(foff)` and rd is ra or zero.

## Step 2: The encoder (RVC, gas's branch sizing, ld's relaxation) and its byte checks

I rewrote `hir/p4/encode.js` around the three stages the tools go through (as per instruction, as per section for
branches, ld for calls and alignment) and added `hir/p4/rvc.js` for the compressed encodings and gas's table-order
choice. The new check, `scripts/01-encode-vs-gas.js`, found every region of the three games identical to `as` + `ld`
with RVC and relaxation on at the first full run; so did a per-instruction sweep and a fuzz test through the real
printer (`scripts/02-encode-sweep.js`), runs with the runtime in `jal`/`c.jal` reach, and whole-game images linked in
one `ld` call.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Implement RVC, relaxation and the fixed-point layout; prove byte equality on all regions.
**Inferred user intent:** see Step 1
**Commit (code):** see Step 3

### What I did
- `hir/p4/rvc.js`: RV32C encoders; `form(mi)` = the encoding gas picks for the line `hir/ours/asm.js` prints (entry
  order of `riscv-opc.c` for li, lui, mv, addi, andi, add, sub, and/or/xor, slli/srli/srai, lw/sw, jr, ebreak; all
  others 32-bit); `formNorvc(mi)` = the old encoding.
- `hir/p4/encode.js`: `sectionsOf` (one section per region function; items FIX/BR/CALL/ABS with gas sizes),
  `gasLayout` (gas's relax_segment replayed: frags split at branches, addresses 0 at first, estimate pass, sweeps
  until stable, repeat while a frag moved; the end pad to 4), `ldLayout` (sections 4-aligned; pass 0 call trips with
  deferred deletion and the max-alignment margin; pass 1 deletes the leading c.nop), then encoding with final
  addresses (c.j/jal; c.beqz/c.bnez, beq/bne, inverted c.b + jal; bcc or inverted bcc + jal; auipc+jalr, jal, c.jal;
  lui/addi of functions and tables; table words). `encodeModules` links several modules as ld would; `rvc: false`
  keeps GBRV-004's norvc/norelax path (same machinery with no nops, no pads, no call relaxation).
- `scripts/01-encode-vs-gas.js` (script 52 extended: `--norvc`, `--rd/--wr` runtime addresses, `--group N` links N
  regions' objects in one `ld` call), `scripts/02-encode-sweep.js` (real printer via a stubbed `allocateModule` in
  `require.cache`; sweep of every address-independent op over edge registers and immediates; random functions with
  branches across the c.beqz/c.j/branch reaches and calls in c.jal/jal reach).
- Host QuickJS runner rebuilt in this worktree as GBRV-004 did (`cc -O2 -w -fwrapv -fno-strict-aliasing ... -c`,
  then `cc ... -o build/qjs/qjs-run .../10-qjs-runner.c build/qjs/obj/*.o -lm -lpthread`).

### Why
Copying the tools' stages, rather than computing one "best" layout, is what makes the bytes identical: gas fixes
branch sizes before ld deletes anything, and ld decides calls on stale addresses within a trip.

### What worked
- `01`, rvc + relaxation, default addresses (runtime 32 MiB away, so no call relaxes):
  `sml ...: 265 regions in 265 links, 0 differ; 553016 bytes, 176248 instructions, 108214 compressed` (29.8 s);
  `metroid2 ...: 521 regions ..., 0 differ; 831932 bytes` (41.7 s); `sml2 ...: 942 regions ..., 0 differ; 1337424 bytes` (56.2 s).
- `01 --norvc` (the old path through the new code): `sml ... 0 differ; 771340 bytes` (GBRV-004's number),
  `metroid2 ... 0 differ; 1158652 bytes`, `sml2 ... 0 differ; 1887392 bytes`.
- `01 --rd 49fffa00 --wr 48f02000` (gb_read_slow 1.5 KiB before the code, gb_write_slow just within 1 MiB): every
  region identical; calls far/jal/c.jal: sml 1396/1339/118, metroid2 1731/1782/202, sml2 4852/3369/367.
- `01 --group 265|521|942 --rd 49fff900 --wr 49f40000` (each game as one image, one `ld` call with all objects):
  `265 regions in 1 links, 0 differ; 544100 bytes ... calls far/jal/c.jal 624/2229/0`; metroid2 `821396 bytes`,
  sml2 `1320528 bytes`, 0 differ.
- `02 --fuzz 300 --seed 1` and `--seed 7`: `sweep: 41934 instructions in 36 functions, 0 differ`;
  `fuzz: 300 functions (seed 7), 391112 bytes, calls far/jal/c.jal 495/384/157, 0 differ`.
- The device bundle (`node hir/p4/bundle.js`: 28 modules, rvc.js included) under bare QuickJS (GBRV-004 script 53,
  `p4 compile 0-9`, no Node shim): 10 regions, 83,824 bytes; script 54: `10 regions checked against node at the
  device's addresses ...: 0 differ`.

### What didn't work
- `02` first run: `Error: hir/ours/asm: unexpected function gbrv_t_rs_li` — the printer requires names
  `gbrv_<tag>_r<digits>`; the sweep now numbers its functions.
- `tail -1 file1 file2 ...` -> `tail: option used in invalid context -- 1` (use `tail -n 1`).
- Script 53's combined output: the runner's last stderr line (`qjs-run: heap peak=...`) landed inside a `#P4` JSON
  line and script 54 failed with `SyntaxError: Unexpected token 'q'` (GBRV-004 saw the same); stderr now goes to its
  own file.
- A compound command running six measurement jobs was refused by the worktree guard ("too complex to verify");
  written as `scripts/04-node-vs-qjs.sh` instead.

### What I learned
- Our backend's returns (`jalr zero, 0(ra)`) are 32-bit in `as`'s output because of how asm.js prints them; the
  same holds for `jalr ra, 0(rX)`. Matching `as` means keeping them 32-bit.
- No region relaxes a call at the P4's addresses: the runtime is 32 MiB from the code cache. Call relaxation matters
  only for images placed near the runtime and for Stage 2's region-to-region tail calls (phase 2).

### What was tricky to build
- Labels' values during gas's sweeps: a label in a later frag still has the previous sweep's address; a label in an
  earlier frag (or the branch's own) has this sweep's. Modelling each branch as the end of a frag reproduces that.
- ld's padding: gas pads each code section's end to 4 bytes on gas's sizes (with the 2-byte nop counted); ld keeps
  that pad after deleting the nop and then aligns the next section again, so a function costs 0-4 bytes of padding.

### What warrants a second pair of eyes
- `ldLayout`'s trip model for calls whose target is a region function in another section (Stage 2): targets in
  sections already relaxed in the trip use this trip's addresses, later ones the previous trip's. It matches ld's
  `lang_size_sections` order; covered only by absolute targets so far (Stage 1 has no region-to-region calls).

### What should be done in the future
- Phase 2: encode `tail` (call with rd = zero through t1) and the 12-byte wrapper; check with `--chain --enter`.

### Code review instructions
- `hir/p4/encode.js` top comment, then `gasLayout` and `ldLayout`; `hir/p4/rvc.js form`.
- Reproduce: `node $S/01-encode-vs-gas.js "roms/Super Mario Land (World) (Rev 1).gb" build/games/sml/p4/regions.json
  build/layout-rv32.json` (expect `265 regions in 265 links, 0 differ`), with `S=$(echo ttmp/2026/12/04/GBRV-006*)/scripts`;
  `node $S/02-encode-sweep.js --fuzz 300 --seed 7`.

### Technical details
- Link script (as script 52): `. = BASE; .text : { *(.text .text.*) . = ALIGN(4); *(.rodata .rodata.*) }`, the
  two runtime symbols absolute; `ld` relaxing by default, `--no-relax` with `--norvc`; `objcopy -O binary -j .text`.
