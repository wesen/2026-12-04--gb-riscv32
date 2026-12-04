// An RV32IM interpreter in C, compiled to WebAssembly for the workbench (tools/wb/rv32wasm.sh). It follows the
// reference interpreter, tools/host/rv32-interp.js, rule for rule where a run can tell: the code image is its own
// address space starting at 0, fetched from the image; data memory is separate and starts at 0; a window of data
// memory may be executable (a JIT's translations), fetched from memory as it is at that moment; the stack is placed
// above the data, sp starts at the top, ra starts at RETURN_TO_HOST (-4), and the run ends when control reaches it.
// Every retired instruction counts one step. Instructions are counted per word of the image and of the window, so
// the page can split a run by function as the reference's profile() does. The calling-convention checks are left
// out: they stop a broken program but never change a step count or a result.
//
// The page lays out the buffers in this module's memory with wb_alloc and calls wb_setup, then wb_run(n) to retire
// up to n instructions. wb_run returns 0 while the program runs, 1 when it has returned to the host, 2 at an
// EBREAK, 3 at a fault (wb_fault_code and wb_fault_at say which and where), 4 when wb_break_at was reached.
#include <stdint.h>

#define RETURN_TO_HOST (-4)
#define EBREAK 0x00100073u

extern unsigned char __heap_base;
static uint32_t heap_top = 0;

// a bump allocator over the module's memory, growing it as needed
__attribute__((export_name("wb_alloc"))) uint32_t wb_alloc(uint32_t n) {
  if (!heap_top) heap_top = ((uint32_t)&__heap_base + 15) & ~15u;
  uint32_t at = heap_top;
  heap_top = (heap_top + n + 15) & ~15u;
  uint32_t pages = __builtin_wasm_memory_size(0);
  if (heap_top > pages * 65536u) {
    uint32_t need = (heap_top - pages * 65536u + 65535u) / 65536u;
    if (__builtin_wasm_memory_grow(0, need) == (uint32_t)-1) return 0;
  }
  return at;
}
__attribute__((export_name("wb_reset_heap"))) void wb_reset_heap(void) { heap_top = 0; }

static const uint8_t *img; static uint32_t img_len;
static uint8_t *mem; static uint32_t mem_size;
static uint32_t exec_base, exec_size;
static uint32_t *counts, *exec_counts;
static int32_t x[32];
static int32_t pc;
static uint64_t steps;
static uint32_t fault_code; static int32_t fault_at;
static int32_t break_at = -8;

__attribute__((export_name("wb_regs"))) int32_t *wb_regs(void) { return x; }
__attribute__((export_name("wb_pc"))) int32_t wb_pc(void) { return pc; }
__attribute__((export_name("wb_set_pc"))) void wb_set_pc(int32_t p) { pc = p; }
__attribute__((export_name("wb_steps"))) double wb_steps(void) { return (double)steps; }
__attribute__((export_name("wb_fault_code"))) uint32_t wb_fault_code(void) { return fault_code; }
__attribute__((export_name("wb_fault_at"))) int32_t wb_fault_at(void) { return fault_at; }
__attribute__((export_name("wb_break_at"))) void wb_break_at_set(int32_t at) { break_at = at; }

// image and memory are buffers wb_alloc gave; counts has one word per image word, exec_counts one per window word
// (either may be 0); args are a0..a3
__attribute__((export_name("wb_setup")))
void wb_setup(uint32_t image, uint32_t image_len, uint32_t memory, uint32_t size, uint32_t ebase, uint32_t esize,
              uint32_t cnt, uint32_t ecnt, int32_t entry, int32_t a0, int32_t a1, int32_t a2, int32_t a3) {
  img = (const uint8_t *)image; img_len = image_len; mem = (uint8_t *)memory; mem_size = size;
  exec_base = ebase; exec_size = esize; counts = (uint32_t *)cnt; exec_counts = (uint32_t *)ecnt;
  static const int callee[15] = {2, 3, 4, 8, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27};
  for (int i = 0; i < 32; i++) x[i] = 0;
  for (int i = 0; i < 15; i++) x[callee[i]] = 0x12340000 + callee[i];
  x[2] = (int32_t)size; x[1] = RETURN_TO_HOST;
  x[10] = a0; x[11] = a1; x[12] = a2; x[13] = a3;
  pc = entry; steps = 0; fault_code = 0; fault_at = 0; break_at = -8;
}

enum { F_FETCH = 1, F_UNALIGNED, F_LOAD, F_STORE, F_ILLEGAL };
#define FAULT(c) do { fault_code = (c); fault_at = pc; return 3; } while (0)
#define CHECK(addr, w, c) do { if ((addr) < 0 || (uint32_t)(addr) + (w) > mem_size) FAULT(c); } while (0)

static inline uint32_t rd32(const uint8_t *p) { return p[0] | (p[1] << 8) | (p[2] << 16) | ((uint32_t)p[3] << 24); }

__attribute__((export_name("wb_run")))
uint32_t wb_run(uint32_t n) {
  while (n--) {
    if (pc == RETURN_TO_HOST) return 1;
    if (pc == break_at) { break_at = -8; return 4; }
    uint32_t w;
    if (exec_size && (uint32_t)pc >= exec_base && (uint32_t)pc < exec_base + exec_size) {
      if (pc & 3) FAULT(F_UNALIGNED);
      w = rd32(mem + pc);
      if (exec_counts) exec_counts[((uint32_t)pc - exec_base) >> 2]++;
    } else {
      if (pc < 0 || (uint32_t)pc >= img_len || (pc & 3)) FAULT(F_FETCH);
      w = rd32(img + pc);
      if (counts) counts[(uint32_t)pc >> 2]++;
    }
    steps++;
    uint32_t op = w & 0x7f, rd = (w >> 7) & 31, f3 = (w >> 12) & 7, f7 = w >> 25, rs1 = (w >> 15) & 31, rs2 = (w >> 20) & 31;
    int32_t a = x[rs1], b = x[rs2], imm = (int32_t)w >> 20;
    int32_t next = pc + 4;
    if (w == EBREAK) return 2;
    switch (op) {
    case 0x03: { // loads
      int32_t ad = a + imm;
      switch (f3) {
      case 0: CHECK(ad, 1, F_LOAD); x[rd] = (int8_t)mem[ad]; break;
      case 1: CHECK(ad, 2, F_LOAD); x[rd] = (int16_t)(mem[ad] | (mem[ad + 1] << 8)); break;
      case 2: CHECK(ad, 4, F_LOAD); x[rd] = (int32_t)rd32(mem + ad); break;
      case 4: CHECK(ad, 1, F_LOAD); x[rd] = mem[ad]; break;
      case 5: CHECK(ad, 2, F_LOAD); x[rd] = mem[ad] | (mem[ad + 1] << 8); break;
      default: FAULT(F_ILLEGAL);
      }
      break;
    }
    case 0x23: { // stores
      int32_t ad = a + (((int32_t)((f7 << 5) | rd) << 20) >> 20);
      switch (f3) {
      case 0: CHECK(ad, 1, F_STORE); mem[ad] = (uint8_t)b; break;
      case 1: CHECK(ad, 2, F_STORE); mem[ad] = (uint8_t)b; mem[ad + 1] = (uint8_t)(b >> 8); break;
      case 2: CHECK(ad, 4, F_STORE); mem[ad] = (uint8_t)b; mem[ad + 1] = (uint8_t)(b >> 8); mem[ad + 2] = (uint8_t)(b >> 16); mem[ad + 3] = (uint8_t)((uint32_t)b >> 24); break;
      default: FAULT(F_ILLEGAL);
      }
      break;
    }
    case 0x13: { // immediate ALU
      uint32_t sh = imm & 31;
      switch (f3) {
      case 0: x[rd] = a + imm; break;
      case 1: if (f7) FAULT(F_ILLEGAL); x[rd] = (int32_t)((uint32_t)a << sh); break;
      case 2: x[rd] = a < imm; break;
      case 3: x[rd] = (uint32_t)a < (uint32_t)imm; break;
      case 4: x[rd] = a ^ imm; break;
      case 5: if (f7 == 0x20) x[rd] = a >> sh; else if (f7 == 0) x[rd] = (int32_t)((uint32_t)a >> sh); else FAULT(F_ILLEGAL); break;
      case 6: x[rd] = a | imm; break;
      case 7: x[rd] = a & imm; break;
      }
      break;
    }
    case 0x33: { // register ALU and M
      if (f7 == 1) {
        int64_t sa = a, sb = b; uint64_t ua = (uint32_t)a, ub = (uint32_t)b;
        switch (f3) {
        case 0: x[rd] = (int32_t)((uint32_t)a * (uint32_t)b); break;
        case 1: x[rd] = (int32_t)((sa * sb) >> 32); break;
        case 2: x[rd] = (int32_t)((uint64_t)(sa * (int64_t)ub) >> 32); break;
        case 3: x[rd] = (int32_t)((ua * ub) >> 32); break;
        case 4: x[rd] = b == 0 ? -1 : (a == INT32_MIN && b == -1) ? a : a / b; break;
        case 5: x[rd] = b == 0 ? -1 : (int32_t)((uint32_t)a / (uint32_t)b); break;
        case 6: x[rd] = b == 0 ? a : (a == INT32_MIN && b == -1) ? 0 : a % b; break;
        case 7: x[rd] = b == 0 ? a : (int32_t)((uint32_t)a % (uint32_t)b); break;
        }
      } else if (f7 == 0 || f7 == 0x20) {
        uint32_t sh = b & 31;
        switch (f3) {
        case 0: x[rd] = f7 ? a - b : a + b; break;
        case 1: if (f7) FAULT(F_ILLEGAL); x[rd] = (int32_t)((uint32_t)a << sh); break;
        case 2: if (f7) FAULT(F_ILLEGAL); x[rd] = a < b; break;
        case 3: if (f7) FAULT(F_ILLEGAL); x[rd] = (uint32_t)a < (uint32_t)b; break;
        case 4: if (f7) FAULT(F_ILLEGAL); x[rd] = a ^ b; break;
        case 5: x[rd] = f7 ? a >> sh : (int32_t)((uint32_t)a >> sh); break;
        case 6: if (f7) FAULT(F_ILLEGAL); x[rd] = a | b; break;
        case 7: if (f7) FAULT(F_ILLEGAL); x[rd] = a & b; break;
        }
      } else FAULT(F_ILLEGAL);
      break;
    }
    case 0x37: x[rd] = (int32_t)(w & 0xfffff000u); break; // lui
    case 0x17: x[rd] = pc + (int32_t)(w & 0xfffff000u); break; // auipc
    case 0x6f: { // jal
      int32_t off = (((int32_t)w >> 31) << 20) | (((w >> 12) & 0xff) << 12) | (((w >> 20) & 1) << 11) | (((w >> 21) & 0x3ff) << 1);
      x[rd] = next; next = pc + off;
      break;
    }
    case 0x67: { // jalr
      if (f3) FAULT(F_ILLEGAL);
      int32_t t = (a + imm) & ~1;
      x[rd] = next; next = t;
      break;
    }
    case 0x63: { // branches
      int32_t off = (((int32_t)w >> 31) << 12) | (((w >> 7) & 1) << 11) | (((w >> 25) & 0x3f) << 5) | (((w >> 8) & 0xf) << 1);
      int t;
      switch (f3) {
      case 0: t = a == b; break; case 1: t = a != b; break;
      case 4: t = a < b; break; case 5: t = a >= b; break;
      case 6: t = (uint32_t)a < (uint32_t)b; break; case 7: t = (uint32_t)a >= (uint32_t)b; break;
      default: FAULT(F_ILLEGAL);
      }
      if (t) next = pc + off;
      break;
    }
    case 0x0f: break; // fence
    default: FAULT(F_ILLEGAL);
    }
    x[0] = 0;
    pc = next;
  }
  return pc == RETURN_TO_HOST ? 1 : 0;
}
