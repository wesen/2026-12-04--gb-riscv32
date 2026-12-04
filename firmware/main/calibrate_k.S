/* calibrate_k.S — micro-benchmark kernels for the P4 cycle model (GBRV-003).
 *
 * Every kernel is `void cal_k_NAME(uint32_t iters, void *arg)`: it runs its body `iters` times. The bodies are written
 * instruction by instruction so that the kind and number of every instruction is known; the cost model runs these
 * same kernels from the firmware ELF and is calibrated by comparing (calibrate.c, costmodel/calrun.js).
 *
 * Unless a kernel says otherwise its body is 32-bit instructions (.option norvc), it uses only a0-a7 and t0-t6, and
 * every kernel starts on a 32-byte boundary (64 would move .flash.text off 0x48000020, which IDF's
 * .flash_rodata_dummy reservation does not allow: "section .flash.text VMA [48000040,...] overlaps section
 * .flash_rodata_dummy"). The loop is `addi a0,a0,-1; bnez a0,top` after the body (kernel `loop`
 * measures it alone).
 */
    .section .text.gbrv_cal, "ax"
    .option push
    .option norvc

    .macro kernel name
    .balign 32
    .global cal_k_\name
    .type cal_k_\name, @function
cal_k_\name:
    .endm
    .macro loop
    addi a0, a0, -1
    bnez a0, 1b
    .endm
    .macro endk name
    ret
    .size cal_k_\name, . - cal_k_\name
    .endm

/* ------------------------------------------------------------------ the loop alone */
kernel loop
1:  loop
    endk loop

/* ------------------------------------------------------------------ ALU */
kernel alu_dep             /* 32 dependent adds */
    li a2, 1
    li a3, 3
1:  .rept 32
    add a2, a2, a3
    .endr
    loop
    endk alu_dep

kernel alu_ind             /* 32 independent adds, four destinations */
    li a3, 3
1:  .rept 8
    add a2, a3, a3
    add a4, a3, a3
    add a5, a3, a3
    add a6, a3, a3
    .endr
    loop
    endk alu_ind

/* ------------------------------------------------------------------ loads (arg: a word holding its own address, zero after it) */
kernel lw_chain            /* 32 dependent loads: lw a2, 0(a2) */
    mv a2, a1
1:  .rept 32
    lw a2, 0(a2)
    .endr
    loop
    endk lw_chain

kernel lw_ind              /* 32 independent loads */
1:  .rept 8
    lw t0, 0(a1)
    lw t1, 0(a1)
    lw t2, 0(a1)
    lw t3, 0(a1)
    .endr
    loop
    endk lw_ind

kernel lw_use2             /* a load, one independent instruction, then its use: 16 x */
    mv a2, a1
1:  .rept 16
    lw a2, 0(a2)
    addi t1, t1, 1
    .endr
    loop
    endk lw_use2

kernel lw_use3             /* a load, two independent instructions, then its use: 16 x */
    mv a2, a1
1:  .rept 16
    lw a2, 0(a2)
    addi t1, t1, 1
    addi t2, t2, 1
    .endr
    loop
    endk lw_use3

/* load + add chains on a zero word (arg + 4): the narrow loads against lw */
kernel lw_add
    addi a2, a1, 4
1:  .rept 16
    lw t0, 0(a2)
    add a2, a2, t0
    .endr
    loop
    endk lw_add

kernel lbu_add
    addi a2, a1, 4
1:  .rept 16
    lbu t0, 0(a2)
    add a2, a2, t0
    .endr
    loop
    endk lbu_add

kernel lb_add
    addi a2, a1, 4
1:  .rept 16
    lb t0, 0(a2)
    add a2, a2, t0
    .endr
    loop
    endk lb_add

kernel lhu_add
    addi a2, a1, 4
1:  .rept 16
    lhu t0, 0(a2)
    add a2, a2, t0
    .endr
    loop
    endk lhu_add

/* ------------------------------------------------------------------ stores (arg: 128 bytes of scratch) */
kernel sw_seq              /* 32 stores to consecutive words */
1:  .set off, 0
    .rept 32
    sw a2, off(a1)
    .set off, off + 4
    .endr
    loop
    endk sw_seq

kernel sw_same             /* 32 stores to one word */
1:  .rept 32
    sw a2, 0(a1)
    .endr
    loop
    endk sw_same

kernel sb_seq              /* 32 byte stores */
1:  .set off, 0
    .rept 32
    sb a2, off(a1)
    .set off, off + 1
    .endr
    loop
    endk sb_seq

kernel sw_lw               /* store then load of the same word, dependent: 16 x */
    li a2, 0
1:  .rept 16
    sw a2, 0(a1)
    lw a2, 0(a1)
    .endr
    loop
    endk sw_lw

kernel sw_alu              /* store, then three ALU instructions: 8 x (store buffer drain) */
1:  .rept 8
    sw a2, 0(a1)
    addi t0, t0, 1
    addi t1, t1, 1
    addi t2, t2, 1
    .endr
    loop
    endk sw_alu

/* ------------------------------------------------------------------ multiply and divide */
kernel mul_dep
    li a2, 7
    li a3, 3
1:  .rept 32
    mul a2, a2, a3
    .endr
    loop
    endk mul_dep

kernel mul_ind
    li a2, 7
    li a3, 3
1:  .rept 8
    mul t0, a2, a3
    mul t1, a2, a3
    mul t2, a2, a3
    mul t3, a2, a3
    .endr
    loop
    endk mul_ind

kernel mul_use1            /* mul, then an independent add, then the use */
    li a2, 7
    li a3, 1
1:  .rept 16
    mul a2, a2, a3
    addi t1, t1, 1
    .endr
    loop
    endk mul_use1

/* divide chains: arg points at {x, y}; t0 = x op y; x ^= t0; x ^= t0 (x is unchanged, the chain is serial) */
    .macro divk name, op
    kernel \name
    lw a2, 0(a1)
    lw a3, 4(a1)
1:  .rept 16
    \op t0, a2, a3
    xor a2, a2, t0
    xor a2, a2, t0
    .endr
    loop
    endk \name
    .endm
    divk div_x, div
    divk divu_x, divu
    divk rem_x, rem
    divk remu_x, remu
    divk mulx_x, mul

kernel divu_ind            /* independent divides */
    lw a2, 0(a1)
    lw a3, 4(a1)
1:  .rept 8
    divu t0, a2, a3
    divu t1, a2, a3
    .endr
    loop
    endk divu_ind

/* ------------------------------------------------------------------ branches */
kernel br_nt               /* 32 never-taken branches */
    li a2, 1
1:  .rept 32
    bne a2, a2, 9f
    .endr
    loop
9:
    endk br_nt

    .macro brt name, n
    kernel \name
1:  .rept \n
    beq x0, x0, 2f
2:
    .endr
    loop
    endk \name
    .endm
    brt br_t4, 4
    brt br_t8, 8
    brt br_t12, 12
    brt br_t14, 14
    brt br_t16, 16
    brt br_t24, 24
    brt br_t32, 32
    brt br_t64, 64

    .macro jn name, n
    kernel \name
1:  .rept \n
    j 2f
2:
    .endr
    loop
    endk \name
    .endm
    jn j_4, 4
    jn j_8, 8
    jn j_16, 16
    jn j_32, 32
    jn j_64, 64

/* taken branches with a gap of independent instructions between them (BTB miss penalty in a long loop) */
kernel br_t64_gap
1:  .rept 64
    beq x0, x0, 2f
2:  addi t0, t0, 1
    addi t1, t1, 1
    .endr
    loop
    endk br_t64_gap

/* one data-dependent branch per iteration: baseline (never taken), alternating, 1 in 4, pseudo-random */
kernel br_base
1:  andi t0, a0, 0
    bnez t0, 2f
    addi t1, t1, 1
2:
    loop
    endk br_base

kernel br_alt
1:  andi t0, a0, 1
    bnez t0, 2f
    addi t1, t1, 1
2:
    loop
    endk br_alt

kernel br_pat4
1:  andi t0, a0, 3
    bnez t0, 2f
    addi t1, t1, 1
2:
    loop
    endk br_pat4

kernel br_pat16
1:  andi t0, a0, 15
    bnez t0, 2f
    addi t1, t1, 1
2:
    loop
    endk br_pat16

/* LFSR: 32-bit Galois, taps 0x80200003; branch on the low bit after the step */
kernel lfsr_base
    li a2, 0x12345678
    li a3, 0x80200003
1:  srli t0, a2, 1
    andi t1, a2, 1
    neg t1, t1
    and t1, t1, a3
    xor a2, t0, t1
    andi t2, a2, 0
    bnez t2, 2f
    addi t3, t3, 1
2:
    loop
    endk lfsr_base

kernel br_rand
    li a2, 0x12345678
    li a3, 0x80200003
1:  srli t0, a2, 1
    andi t1, a2, 1
    neg t1, t1
    and t1, t1, a3
    xor a2, t0, t1
    andi t2, a2, 1
    bnez t2, 2f
    addi t3, t3, 1
2:
    loop
    endk br_rand

/* ------------------------------------------------------------------ calls, returns, indirect jumps */
    .balign 32
    .global cal_leaf
    .type cal_leaf, @function
cal_leaf:
    ret
    .size cal_leaf, . - cal_leaf
    .balign 16
cal_leaf2: ret
    .balign 16
cal_leaf3: ret
    .balign 16
cal_leaf4: ret

kernel call8               /* 8 calls of a leaf per iteration */
    mv t6, ra
1:  .rept 8
    jal ra, cal_leaf
    .endr
    loop
    mv ra, t6
    endk call8

/* nested calls: cal_dN calls cal_d(N-1) ... cal_d1 returns. Each level keeps ra on the stack. */
    .balign 32
cal_d1: ret
    .macro dlevel n, m
    .balign 16
cal_d\n:
    addi sp, sp, -16
    sw ra, 12(sp)
    jal ra, cal_d\m
    lw ra, 12(sp)
    addi sp, sp, 16
    ret
    .endm
    dlevel 2, 1
    dlevel 3, 2
    dlevel 4, 3
    dlevel 5, 4
    dlevel 6, 5
    dlevel 7, 6
    dlevel 8, 7

    .macro depthk name, n
    kernel \name
    mv t6, ra
1:  jal ra, cal_d\n
    loop
    mv ra, t6
    endk \name
    .endm
    depthk depth1, 1
    depthk depth2, 2
    depthk depth3, 3
    depthk depth4, 4
    depthk depth5, 5
    depthk depth6, 6
    depthk depth8, 8

kernel jalr1               /* 8 indirect calls per iteration to one leaf */
    mv t6, ra
    la t5, cal_leaf
1:  .rept 8
    jalr ra, 0(t5)
    .endr
    loop
    mv ra, t6
    endk jalr1

/* a computed jump (as a jump table dispatch) to one of two targets chosen by the iteration's low bit;
 * arg points at a table of two target addresses (calibrate.c fills it with cal_jt_a/cal_jt_b, or twice the same) */
kernel jr_tab
1:  andi t0, a0, 1
    slli t0, t0, 2
    add t0, t0, a1
    lw t0, 0(t0)
    jalr x0, 0(t0)
    .global cal_jt_a
cal_jt_a:
    addi t1, t1, 1
    j 2f
    .global cal_jt_b
cal_jt_b:
    addi t2, t2, 1
2:
    loop
    endk jr_tab

/* ------------------------------------------------------------------ instruction encodings and alignment */
kernel c_add               /* 32 dependent compressed adds */
    li a2, 1
    li a3, 3
    .option rvc
1:  .rept 32
    c.add a2, a3
    .endr
    .option norvc
    loop
    endk c_add

kernel c_mix               /* 16 x: a compressed add, a 32-bit add (every 32-bit add at 2 mod 4) */
    li a2, 1
    li a3, 3
1:  .option rvc
    .rept 16
    c.add a2, a3
    .option norvc
    add a2, a2, a3
    .option rvc
    .endr
    .option norvc
    loop
    endk c_mix

kernel w32_mis             /* 32 dependent 32-bit adds starting at 2 mod 4 */
    li a2, 1
    li a3, 3
    .option rvc
    c.nop
    .option norvc
1:  .rept 32
    add a2, a2, a3
    .endr
    loop
    endk w32_mis

/* 8 jumps per iteration whose targets are 32-bit adds at 0 mod 4 (tgt_al) or 2 mod 4 (tgt_mis) */
kernel tgt_al
1:  .rept 8
    .balign 8
    j 2f
    .option rvc
    c.nop
    c.nop
    .option norvc
2:  add a2, a2, a3
    .endr
    loop
    endk tgt_al

kernel tgt_mis
1:  .rept 8
    .balign 8
    j 2f
    .option rvc
    c.nop
    .option norvc
2:  add a2, a2, a3
    .option rvc
    c.nop
    .option norvc
    .endr
    loop
    endk tgt_mis

/* ------------------------------------------------------------------ memory footprints */
/* pointer chase: arg is the first line of a chain built by cal_chain_build (each line's first word points to the
 * next line); 16 dependent loads per iteration */
kernel chase
    mv a2, a1
1:  .rept 16
    lw a2, 0(a2)
    .endr
    loop
    endk chase

/* strided dependent loads over any memory, read-only: arg = {base, mask, stride, off0}; address = base + off,
 * off = (off + stride + 0 * loaded) & mask. 8 loads per iteration. */
kernel dstride
    lw a4, 0(a1)
    lw a5, 4(a1)
    lw a3, 8(a1)
    lw a2, 12(a1)
1:  .rept 8
    add t2, a4, a2
    lw t0, 0(t2)
    and t0, t0, x0
    add a2, a2, t0
    add a2, a2, a3
    and a2, a2, a5
    .endr
    loop
    endk dstride

/* strided stores: arg = {base, mask, stride, off0}; 8 stores per iteration */
kernel sstride
    lw a4, 0(a1)
    lw a5, 4(a1)
    lw a3, 8(a1)
    lw a2, 12(a1)
1:  .rept 8
    add t2, a4, a2
    sw x0, 0(t2)
    add a2, a2, a3
    and a2, a2, a5
    .endr
    loop
    endk sstride

/* code footprint: calls into cal_code_block at arg; the block is 512 KB of 32-bit adds ending in a ret */
kernel code
    mv t6, ra
1:  jalr ra, 0(a1)
    loop
    mv ra, t6
    endk code

    .balign 32
    .global cal_code_block
cal_code_block:
    .rept 131072
    addi t0, t0, 1
    .endr
    .global cal_code_block_end
cal_code_block_end:
    ret

#ifdef GBRV_CAL_IRAM
/* GBRV-007 item 3: the same straight-line code in internal RAM (.iram1.* goes to .iram0.text), 32 KB = twice the L1
 * I-cache, for `cal run code ITERS SIZE - iram`: the cost of an L1 I-miss served by HP SRAM (the cost model's i.sram,
 * a guess until now), which decides what hot code in internal RAM (GBRV-004 A6) can gain per miss. Only in variant
 * builds (-D GBRV_DEFS=GBRV_CAL_IRAM): it takes 32 KB of internal RAM. */
    .pushsection .iram1.gbrv_cal_iram, "ax"
    .balign 64
    .global cal_code_iram
cal_code_iram:
    .rept 8192
    addi t0, t0, 1
    .endr
    .global cal_code_iram_end
cal_code_iram_end:
    ret
    .popsection
#endif

/* ------------------------------------------------------------------ added in the second revision (diary Step 6) */
kernel divu_chain           /* 32 dependent divides: divu a2, a2, a3 with a3 = 1 (arg: {x, 1}) */
    lw a2, 0(a1)
    li a3, 1
1:  .rept 32
    divu a2, a2, a3
    .endr
    loop
    endk divu_chain

kernel ld_st                /* a load whose value is stored by the next instruction (store data from a load) */
1:  .rept 16
    lw a2, 0(a1)
    sw a2, 64(a1)
    .endr
    loop
    endk ld_st

kernel st_ld_same           /* a store, then a load of the same word (independent data) */
1:  .rept 16
    sw a2, 0(a1)
    lw t0, 0(a1)
    .endr
    loop
    endk st_ld_same

kernel st_ld_diff           /* a store, then a load of another line */
1:  .rept 16
    sw a2, 0(a1)
    lw t0, 64(a1)
    .endr
    loop
    endk st_ld_diff

/* 8 taken conditional branches per iteration, each followed by k independent instructions (BTB hits) */
    .macro brg name, k
    kernel \name
1:  .rept 8
    beq x0, x0, 2f
2:
    .rept \k
    addi t0, t0, 1
    .endr
    .endr
    loop
    endk \name
    .endm
    brg br_g1, 1
    brg br_g2, 2
    brg br_g3, 3
    brg br_g5, 5

/* the same with unconditional jumps */
    .macro jg name, k
    kernel \name
1:  .rept 8
    j 2f
2:
    .rept \k
    addi t0, t0, 1
    .endr
    .endr
    loop
    endk \name
    .endm
    jg j_g1, 1
    jg j_g2, 2
    jg j_g3, 3

/* far calls as gcc emits them when the callee is out of jal range: auipc ra; jalr ra, lo(ra) (the RAS pops and
 * pushes on jalr with rd = rs1 = ra). 8 per iteration. */
kernel callfar8
    mv t6, ra
    .option push
    .option norelax
1:  .rept 8
    call cal_leaf
    .endr
    .option pop
    loop
    mv ra, t6
    endk callfar8

/* a call, two instructions, and the return (a short leaf), 8 per iteration */
kernel call_leaf3
    mv t6, ra
1:  .rept 8
    jal ra, cal_leaf3i
    .endr
    loop
    mv ra, t6
    endk call_leaf3
    .balign 16
cal_leaf3i:
    addi t0, t0, 1
    addi t1, t1, 1
    ret

    .option pop
