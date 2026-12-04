#!/usr/bin/env bash
# 01-rvc-expand-check.sh — check costmodel/rvc.js against the GNU assembler: every RVC form the firmware can contain,
# assembled compressed, must expand to the word the assembler produces for its 32-bit equivalent.
set -euo pipefail
cd "$(dirname "$0")"/../../../../../..
out=build/cm/rvc-check; mkdir -p "$out"
source ~/esp/esp-idf-5.4.2/export.sh > /dev/null 2>&1
# pairs: compressed form | 32-bit equivalent (pc-relative targets are relative, so both files agree)
cat > "$out/pairs.txt" <<'P'
c.addi4spn a0, sp, 16|addi a0, sp, 16
c.lw a1, 4(a2)|lw a1, 4(a2)
c.flw fa0, 8(a3)|flw fa0, 8(a3)
c.sw a4, 12(a5)|sw a4, 12(a5)
c.fsw fa1, 64(s0)|fsw fa1, 64(s0)
c.addi a0, -3|addi a0, a0, -3
c.jal .+0x10|jal ra, .+0x10
c.li t0, 7|addi t0, x0, 7
c.addi16sp sp, -64|addi sp, sp, -64
c.addi16sp sp, 496|addi sp, sp, 496
c.lui s1, 0xfffe1|lui s1, 0xfffe1
c.lui a5, 0x1f|lui a5, 0x1f
c.srli a0, 3|srli a0, a0, 3
c.srai a1, 31|srai a1, a1, 31
c.andi a2, -1|andi a2, a2, -1
c.sub a3, a4|sub a3, a3, a4
c.xor a3, a4|xor a3, a3, a4
c.or s0, s1|or s0, s0, s1
c.and a5, a0|and a5, a5, a0
c.j .-0x20|jal x0, .-0x20
c.j .+0x7fe|jal x0, .+0x7fe
c.beqz a0, .+0x40|beq a0, x0, .+0x40
c.bnez a1, .-0x8|bne a1, x0, .-0x8
c.bnez s1, .-0x100|bne s1, x0, .-0x100
c.slli t1, 5|slli t1, t1, 5
c.lwsp ra, 12(sp)|lw ra, 12(sp)
c.lwsp s0, 252(sp)|lw s0, 252(sp)
c.flwsp fa2, 60(sp)|flw fa2, 60(sp)
c.jr ra|jalr x0, 0(ra)
c.mv a0, a1|add a0, x0, a1
c.ebreak|ebreak
c.jalr t0|jalr ra, 0(t0)
c.add a2, a3|add a2, a2, a3
c.swsp ra, 252(sp)|sw ra, 252(sp)
c.fswsp fs0, 8(sp)|fsw fs0, 8(sp)
c.nop|addi x0, x0, 0
P
{ echo ".option rvc"; cut -d'|' -f1 "$out/pairs.txt" | sed 's/^/ /'; } > "$out/c.S"
{ echo ".option norvc"; cut -d'|' -f2 "$out/pairs.txt" | sed 's/^/ /'; } > "$out/w.S"
for f in c w; do
  riscv32-esp-elf-as -march=rv32imafc "$out/$f.S" -o "$out/$f.o"
  riscv32-esp-elf-objcopy -O binary -j .text "$out/$f.o" "$out/$f.bin"
done
node -e '
const fs = require("fs"), { expand } = require("./costmodel/rvc.js");
const c = fs.readFileSync(process.argv[1]), w = fs.readFileSync(process.argv[2]);
const names = fs.readFileSync(process.argv[3], "utf8").trim().split("\n").map(l => l.split("|")[0]);
let bad = 0;
for (let k = 0; k < names.length; k++) {
  const half = c.readUInt16LE(2 * k), want = w.readUInt32LE(4 * k) | 0, got = expand(half);
  if (got !== want) { bad++; console.log("MISMATCH", names[k], half.toString(16), "got", (got >>> 0).toString(16), "want", (want >>> 0).toString(16)); }
}
console.log(`${names.length} RVC forms checked, ${bad} mismatches`);
process.exit(bad ? 1 : 0);
' "$out/c.bin" "$out/w.bin" "$out/pairs.txt"
