'use strict';
// Chapter 6's two-tier JIT, written in C, compiled by clang for RV32IM and run on the RV32 interpreter of §P.5, which
// counts every host instruction, those of the code the JIT writes at run time included (an executable window of
// memory: rv32-interp.js's exec option).
//
//   tier 1  a threaded interpreter: one C function per template, each ending in a tail call to the next
//           instruction's function, chosen by its opcode; no central loop until the block's last instruction
//   tier 2  a copy-and-patch translator: each instruction's stencil (tools/host/stencils.js) copied into a code
//           buffer and its holes patched, then an exit stencil that chains to the next block when it can
//
// The dispatcher counts how often each block starts; a block is translated when its count reaches the threshold
// (1: translate everything at once; 0: never, tier 1 only). Translated code lives in work RAM pages' shadow: a store
// to a page that holds translated code, or to the bank register, sets jit_stop, the store's stencil leaves its block
// after the instruction, and the dispatcher invalidates the blocks on that page. A page whose code is invalidated
// twice is not translated again.
//
//   node tools/host/jit.js        writes checks/out/jit.json

const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..', '..');
const S = require(path.join(root, 'lib/sem/core.js'));
const P = require(path.join(root, 'lib/sm83/spec.js'));
const C = require(path.join(root, 'lib/host/c.js'));
const ST = require(path.join(__dirname, 'stencils.js'));
const { Machine } = require(path.join(root, 'lib/gb/machine.js'));
const { bench, expected } = require(path.join(root, 'lib/gb/bench.js'));
const SMC = require(path.join(root, 'lib/gb/smc.js'));
const COLD = require(path.join(root, 'lib/gb/cold.js'));
vm.runInThisContext(fs.readFileSync(path.join(__dirname, 'rv32-interp.js'), 'utf8'));
const RV = globalThis.typedRv32Interp;

const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const writes = (ss, o = new Set()) => { for (const s of ss) { if (s.s === 'set') o.add(s.name); if (s.s === 'if') { writes(s.then, o); writes(s.else, o); } } return o; };
// an instruction that ends a block: it may change PC other than by falling through, or the CPU's control state
const CONTROL = ['IME', 'EIP', 'MODE', 'HBUG', 'IE', 'IF'];
const ends = (t) => { const w = writes(t.body); return ['PC', ...CONTROL].some((n) => w.has(n)); };
// an instruction after which the dispatcher must look at the CPU's control state before going on
const ctrl = (t) => { const w = writes(t.body); return CONTROL.some((n) => w.has(n)); };

function source(rom, stencilTable) {
  const T = [...P.templates.values()];
  const maxc = (t) => Math.max(...S.timing(t).map((x) => x.cycles));
  const tname = (pre, t) => `${pre}_${t.id.replace(':', '_')}`;
  let src = `#include <stdint.h>
void *memset(void *d, int c, unsigned n) { uint8_t *p = d; while (n--) *p++ = (uint8_t)c; return d; }
void *memcpy(void *d, const void *s, unsigned n) { uint8_t *p = d; const uint8_t *q = s; while (n--) *p++ = *q++; return d; }
typedef struct { uint8_t A, B, C, D, E, H, L, FZ, FN, FH, FC, IME, EIP, MODE, HBUG, IE, IF; uint16_t SP, PC; } St;
const uint8_t ROM[${rom.length}] = {${Array.from(rom).join(',')}};
uint8_t RAM[0x8000];
St st;
uint32_t bank = 1, T = 0, horizon = 0xffffffffu, syncs = 0;
uint32_t jit_stop = 0, chain_limit = 0xffffffffu, last_exit = 0xffffffffu;
#define NPAGES 128                          /* RAM pages of 256 bytes that may hold translated code */
uint8_t code_page[NPAGES], page_kills[NPAGES];
uint32_t dirty[NPAGES / 32];                /* the pages stores wrote since the dispatcher last looked, if they held code */
__attribute__((noinline)) static void sync_at(uint32_t cyc) { syncs += 1 + (cyc & 0); }
// The bus of Chapter 3's runtime, with the machine's echo RAM (0xE000-0xFDFF is work RAM again) and its IE and IF,
// both on the path for addresses that are not plain RAM, so that work RAM and high RAM cost no more than in
// Chapter 3. Two more jobs: a store to the bank register, or to a page that holds translated code, sets jit_stop,
// which tells a translated block to stop after its instruction, and the page is recorded for the dispatcher.
static inline uint32_t ram(uint32_t a) { return (a >= 0xe000u && a < 0xfe00u ? a - 0x2000u : a) & 0x7fffu; }
#define PLAIN(a) (!((a) < 0xa000u || ((a) >= 0xe000u && ((a) < 0xff80u || (a) == 0xffffu))))
__attribute__((noinline)) static uint32_t rd_other(uint32_t a, uint32_t cyc) {
  if (a < 0xa000u || (a >= 0xfe00u && a < 0xfea0u) || (a >= 0xff00u && a < 0xff80u) || a == 0xffffu) sync_at(cyc);
  if (a == 0xffffu) return st.IE;
  if (a == 0xff0fu) return 0xe0u | (st.IF & 0x1fu);
  return RAM[ram(a)];
}
static inline uint32_t rd(uint32_t a, uint32_t cyc) {
  if (a < 0x8000u) return a < 0x4000u ? ROM[a] : ROM[(bank << 14) | (a & 0x3fffu)];
  if (PLAIN(a)) return RAM[a & 0x7fffu];
  return rd_other(a, cyc);
}
__attribute__((noinline)) static void wr_other(uint32_t a, uint32_t v, uint32_t cyc) {
  if (a < 0xa000u || (a >= 0xfe00u && a < 0xfea0u) || (a >= 0xff00u && a < 0xff80u) || a == 0xffffu) sync_at(cyc);
  if (a == 0xffffu) { st.IE = (uint8_t)v; return; }
  if (a == 0xff0fu) { st.IF = (uint8_t)(v & 0x1fu); return; }
  const uint32_t r = ram(a), p = r >> 8;
  RAM[r] = (uint8_t)v;
  if (code_page[p]) { dirty[p >> 5] |= 1u << (p & 31); jit_stop = 1; }
}
static inline void wr(uint32_t a, uint32_t v, uint32_t cyc) {
  if (a < 0x8000u) { sync_at(cyc); if (a >= 0x2000u && a < 0x4000u) { bank = (v & 0x1fu) ? (v & 0x1fu) : 1u; jit_stop = 1; } return; }
  if (!PLAIN(a)) { wr_other(a, v, cyc); return; }
  const uint32_t p = (a & 0x7fffu) >> 8;
  RAM[a & 0x7fffu] = (uint8_t)v;
  if (code_page[p]) { dirty[p >> 5] |= 1u << (p & 31); jit_stop = 1; }
}
// the stencils call the bus; tier 1 has it inlined, as Chapter 3's engines do
__attribute__((noinline)) uint32_t bus_rd(uint32_t a, uint32_t cyc) { return rd(a, cyc); }
__attribute__((noinline)) void bus_wr(uint32_t a, uint32_t v, uint32_t cyc) { wr(a, v, cyc); }
static void boot(void) {
  st.A = 0x01; st.B = 0x00; st.C = 0x13; st.D = 0x00; st.E = 0xd8; st.H = 0x01; st.L = 0x4d; st.SP = 0xfffe; st.PC = 0x0100;
  st.FZ = 1; st.FN = 0; st.FH = 1; st.FC = 1;
}

// ---------------------------------------------------------------- tier 1: threaded code
// Code in ROM is decoded once per address, into an entry holding its handler and operand bytes (Chapter 3's
// predecoded cache). Each handler ends by finding the next instruction's entry and jumping to its handler: no loop,
// no return, until the instruction that ends the block. Code outside ROM is decoded at every visit, by handlers
// that read their bytes from the bus; it may be rewritten, and these need no invalidation.
typedef struct Pre Pre;
typedef uint32_t (*H)(St *st, const Pre *e, uint32_t cyc);
struct Pre { H f; uint8_t i1, i2; };
uint32_t decodes = 0;
static const H POP[256], PCB[256], HOP[256], HCB[256];
static uint32_t r_fetch(St *st, const Pre *e, uint32_t cyc);
static uint32_t predecode(St *st, const Pre *e, uint32_t cyc);
static const Pre RAMPRE = { r_fetch, 0, 0 };
// every entry starts out as a call to predecode, which fills it in and goes on to the handler it chose
Pre PRE[${rom.length}] = { [0 ... ${rom.length - 1}] = { predecode, 0, 0 } };
static uint32_t predecode(St *st, const Pre *e, uint32_t cyc) {
  Pre *w = (Pre *)e;
  const uint32_t pc = st->PC, b0 = rd(pc, 0); decodes++;
  if (b0 == 0xcbu) { const uint32_t b1 = rd((pc + 1) & 0xffffu, 0); w->f = PCB[b1]; w->i1 = (uint8_t)b1; w->i2 = 0; }
  else { w->f = POP[b0]; w->i1 = (uint8_t)rd((pc + 1) & 0xffffu, 0); w->i2 = (uint8_t)rd((pc + 2) & 0xffffu, 0); }
  __attribute__((musttail)) return w->f(st, w, cyc);
}
static inline const Pre *pre_of(uint32_t pc) {
  if (pc >= 0x8000u) return &RAMPRE;
  return &PRE[pc < 0x4000u ? pc : (bank << 14) | (pc & 0x3fffu)];
}
// the end of a handler: the probe of Chapter 3, then the next instruction's handler
#define NEXT(cyc) do { if (T + (cyc) >= horizon) return (cyc); const Pre *n_ = pre_of(st->PC); __attribute__((musttail)) return n_->f(st, n_, (cyc)); } while (0)
`;
  for (const t of T) {
    const temps = [...C.tempsOf(t.body)], cb = t.id.startsWith('cb'), decl = temps.length ? `  uint32_t ${temps.map((x) => `t_${x} = 0`).join(', ')};\n` : '';
    const tail = ends(t) ? '  return cyc;\n' : '  NEXT(cyc);\n';
    // predecoded: the bytes come from the entry, and a fetch only takes its cycle
    src += `static uint32_t ${tname('p', t)}(St *st, const Pre *e, uint32_t cyc) {\n  const uint32_t pc0 = st->PC; uint32_t imm[3]; imm[0] = 0; imm[1] = e->i1; imm[2] = e->i2;\n${decl}` +
      `  (void)pc0; (void)imm;\n  cyc += ${t.fetch.length};\n  st->PC = (uint16_t)(pc0 + ${t.length});\n${C.stmtsC(t.body, { fetch: 'cycle' })}${tail}}\n`;
    // decoded at every visit: the opcode was read by r_fetch (and the CB prefix's second byte by h_prefix)
    src += `static uint32_t ${tname('h', t)}(St *st, const Pre *e, uint32_t cyc) {\n  const uint32_t pc0 = st->PC; uint32_t imm[3]; imm[0] = 0x${cb ? 'CB' : t.id.slice(3)}u; imm[1] = ${cb ? `0x${t.id.slice(3)}u` : '0'}; imm[2] = 0;\n${decl}` +
      `  (void)pc0; (void)imm; (void)e;\n  st->PC = (uint16_t)(pc0 + ${t.length});\n${C.stmtsC(t.body, { fetch: 'read' })}${tail}}\n`;
  }
  src += `static uint32_t r_fetch(St *st, const Pre *e, uint32_t cyc) { const uint32_t op = rd(st->PC, cyc++); __attribute__((musttail)) return HOP[op](st, e, cyc); }
static uint32_t h_prefix(St *st, const Pre *e, uint32_t cyc) { const uint32_t op = rd((st->PC + 1) & 0xffffu, cyc++); __attribute__((musttail)) return HCB[op](st, e, cyc); }
`;
  const tab = (pre, kind) => Array.from({ length: 256 }, (_, i) => (pre === 'op' && i === 0xcb ? (kind === 'h' ? 'h_prefix' : '0') : tname(kind, P.templates.get(`${pre}:${hex2(i)}`)))).join(',');
  src += `static const H POP[256] = {${tab('op', 'p')}};\nstatic const H PCB[256] = {${tab('cb', 'p')}};\n`;
  src += `static const H HOP[256] = {${tab('op', 'h')}};\nstatic const H HCB[256] = {${tab('cb', 'h')}};\n`;
  const col = (pre, f) => Array.from({ length: 256 }, (_, i) => (pre === 'op' && i === 0xcb ? 0 : f(P.templates.get(`${pre}:${hex2(i)}`)))).join(',');
  src += `static const uint8_t LEN[256] = {${col('op', (t) => t.length)}};
static const uint8_t ENDS[256] = {${col('op', (t) => (ends(t) ? 1 : 0))}};
static const uint8_t ENDS_CB[256] = {${col('cb', (t) => (ends(t) ? 1 : 0))}};
static const uint8_t MAXC[256] = {${col('op', maxc)}};
static const uint8_t CTRL[256] = {${col('op', (t) => (ctrl(t) ? 1 : 0))}};
static const uint8_t MAXC_CB[256] = {${col('cb', maxc)}};
`;
  src += stencilTable + `
// ---------------------------------------------------------------- tier 2: copy and patch
#define CODE_WORDS 32768
uint32_t CODE[CODE_WORDS];                  /* the code buffer, executable: the interpreter's exec window */
uint32_t code_top = 0;
typedef struct { uint32_t key, count, code, exitAt, pages[NPAGES / 32]; uint16_t pc, ninstr, maxc; uint8_t nochain, used, slots; } Blk;
typedef uint32_t (*TB)(St *st, uint32_t cyc);  /* translated code, and the exit stencil's chain targets */
#define NBLK 4096
Blk BLK[NBLK];
uint16_t LIVE[NBLK];                        /* the translated blocks, in order of translation */
uint32_t EXITAT[NBLK];                      /* where each translation's exit stencil starts, for the measurements */
uint8_t ORACLE[0x10000];                    /* in oracle mode, the addresses to translate at their first run */
uint32_t no_chaining = 0;                   /* set by a measurement: every block returns to the dispatcher */
uint32_t invalidations = 0;                 /* pages invalidated */
uint32_t nlive = 0, nblocks = 0, translated = 0, translatedInstrs = 0, invalidated = 0, chained = 0, tier1Runs = 0, tier2Runs = 0;
uint32_t jit_return(St *s, uint32_t cyc) { (void)s; return cyc; }
#define NO_PC 0x10000u
static uint32_t key_of(uint32_t pc) { return pc >= 0x4000u && pc < 0x8000u ? (bank << 16) | pc : pc; }
static Blk *find(uint32_t key) {
  uint32_t h = (key * 2654435761u) >> 20;
  for (;;) { Blk *b = &BLK[h & (NBLK - 1)]; if (!b->used) { b->used = 1; b->key = key; b->pc = (uint16_t)key; nblocks++; return b; } if (b->key == key) return b; h++; }
}
// the byte at a guest address, as the code is now; work RAM and high RAM hold code too
static uint32_t peek(uint32_t a) {
  a &= 0xffffu;
  if (a < 0x8000u) return a < 0x4000u ? ROM[a] : ROM[(bank << 14) | (a & 0x3fffu)];
  return RAM[ram(a)];
}
uint32_t max_kills = 2;                     /* a page whose code was invalidated this often stays in tier 1 */
static int inRAM(uint32_t pc) { return (pc >= 0xc000u && pc < 0xe000u) || (pc >= 0xff80u && pc < 0xffffu); }
static int translatable(uint32_t pc) { return pc < 0x8000u || (inRAM(pc) && page_kills[ram(pc) >> 8] < max_kills); }
// one hole: an instruction's immediate field, or an auipc and jalr pair, given the value it must hold
static void patch(uint32_t *p, uint32_t type, uint32_t v) {
  switch (type) {
    case 0: *p = (*p & 0xfffu) | ((v + 0x800u) & 0xfffff000u); break;                                 /* HI20 */
    case 1: *p = (*p & 0xfffffu) | ((v & 0xfffu) << 20); break;                                       /* LO12_I */
    case 2: *p = (*p & 0x01fff07fu) | ((v & 0x1fu) << 7) | (((v >> 5) & 0x7fu) << 25); break;          /* LO12_S */
    case 3: { const uint32_t d = v - (uint32_t)(uintptr_t)p;                                           /* CALL */
      p[0] = (p[0] & 0xfffu) | ((d + 0x800u) & 0xfffff000u); p[1] = (p[1] & 0xfffffu) | ((d & 0xfffu) << 20); break; }
    default: { const uint32_t d = v - (uint32_t)(uintptr_t)p;                                         /* JAL */
      *p = (*p & 0xfffu) | (d & 0xff000u) | (((d >> 11) & 1u) << 20) | (((d >> 1) & 0x3ffu) << 21) | (((d >> 20) & 1u) << 31); }
  }
}
typedef struct { uint32_t pc, b1, b2, next, pca, pcb, cha, chb, id; } Fill;
static uint32_t value(uint32_t what, const Fill *f) {
  switch (what) {
    case H_B1: return f->b1; case H_B2: return f->b2; case H_PC: return f->pc; case H_NEXT: return f->next;
    case H_PCA: return f->pca; case H_PCB: return f->pcb; case H_CHA: return f->cha; case H_CHB: return f->chb; case H_ID: return f->id;
    case H_bus_rd: return (uint32_t)(uintptr_t)&bus_rd; case H_bus_wr: return (uint32_t)(uintptr_t)&bus_wr;
    case H_jit_stop: return (uint32_t)(uintptr_t)&jit_stop; case H_T: return (uint32_t)(uintptr_t)&T;
    case H_chain_limit: return (uint32_t)(uintptr_t)&chain_limit; default: return (uint32_t)(uintptr_t)&last_exit;
  }
}
// the copy, a function of its own so that the profile shows what copying costs apart from patching
__attribute__((noinline)) static void copy_words(uint32_t *to, const uint32_t *from, uint32_t n) { for (uint32_t i = 0; i < n; i++) to[i] = from[i]; }
// copy stencil s to the end of the code buffer and fill its holes; returns where it starts
static uint32_t emit(uint32_t s, Fill *f, int fall) {
  const Stencil *t = &STC[s];
  const uint32_t at = code_top, n = (t->len - (fall && t->fall ? 8u : 0u)) >> 2;
  copy_words(&CODE[at], &STC_CODE[t->code], n);
  code_top = at + n;
  f->next = (uint32_t)(uintptr_t)&CODE[code_top];
  for (uint32_t h = t->hole; h < t->hole + t->nholes; h++) {
    const Hole *x = &STC_HOLE[h];
    if (x->offset >= 4 * n) continue;                              /* the dropped jump to the next stencil */
    patch(&CODE[at + (x->offset >> 2)], x->type, value(x->what, f) + (uint32_t)x->addend);
  }
  return at;
}
static void fill_exit(Blk *b) {
  Fill f = {0}; f.pca = f.pcb = NO_PC; f.cha = f.chb = (uint32_t)(uintptr_t)&jit_return; f.id = (uint32_t)(b - BLK);
  const Stencil *t = &STC[STC_EXIT];
  for (uint32_t h = t->hole; h < t->hole + t->nholes; h++) { const Hole *x = &STC_HOLE[h]; patch(&CODE[b->exitAt + (x->offset >> 2)], x->type, value(x->what, &f) + (uint32_t)x->addend); }
  b->slots = 0;
}
// chain block b's exit to block to, which starts at pc, in its next free slot
__attribute__((noinline)) static void chain(Blk *b, uint32_t pc, Blk *to) {
  const Stencil *t = &STC[STC_EXIT];
  const uint32_t hpc = b->slots ? H_PCB : H_PCA, hch = b->slots ? H_CHB : H_CHA;
  for (uint32_t h = t->hole; h < t->hole + t->nholes; h++) {
    const Hole *x = &STC_HOLE[h];
    if (x->what == hpc) patch(&CODE[b->exitAt + (x->offset >> 2)], x->type, pc + (uint32_t)x->addend);
    if (x->what == hch) patch(&CODE[b->exitAt + (x->offset >> 2)], x->type, to->code + (uint32_t)x->addend);
  }
  b->slots++; chained++;
}
__attribute__((noinline)) static void translate(Blk *b) {
  uint32_t pc = b->pc, n = 0, nochain = 0, mc = 0;
  for (uint32_t i = 0; i < NPAGES / 32; i++) b->pages[i] = 0;
  const uint32_t start = code_top;
  if (code_top + 64 * 64 > CODE_WORDS) return;                    /* the buffer is full: stay in tier 1 */
  for (;;) {
    const uint32_t op = peek(pc), cb = op == 0xcbu, op2 = cb ? peek(pc + 1) : 0, len = cb ? 2 : LEN[op];
    const uint32_t end = cb ? ENDS_CB[op2] : ENDS[op];
    Fill f = {0}; f.pc = pc; f.b1 = cb ? op2 : peek(pc + 1); f.b2 = peek(pc + 2);
    // every page that holds a byte of the instruction, in work RAM or high RAM, is marked
    for (uint32_t i = 0; i < len; i++) if (inRAM((pc + i) & 0xffffu)) { const uint32_t p = ram((pc + i) & 0xffffu) >> 8; code_page[p] = 1; b->pages[p >> 5] |= 1u << (p & 31); }
    emit(cb ? STC_CB[op2] : STC_OP[op], &f, 1);
    n++; pc = (pc + len) & 0xffffu; mc += cb ? MAXC_CB[op2] : MAXC[op];
    if (end) { nochain = cb ? 0 : CTRL[op]; break; }                /* after EI, DI, HALT ...: back to the dispatcher */
    if (n >= 32 || !translatable(pc) || (pc ^ b->pc) & 0xc000u) break;  /* stay within one region of the map */
  }
  b->exitAt = code_top;
  Fill f = {0};
  emit(STC_EXIT, &f, 0);
  fill_exit(b);
  b->code = (uint32_t)(uintptr_t)&CODE[start]; b->ninstr = (uint16_t)n; b->nochain = (uint8_t)nochain; b->maxc = (uint16_t)mc;
  EXITAT[translated] = b->exitAt; LIVE[nlive++] = (uint16_t)(b - BLK); translated++; translatedInstrs += n;
}
// a store changed the code on page p: forget every block on it, and every chain into one
__attribute__((noinline)) static void invalidate(uint32_t p) {
  uint32_t k = 0;
  for (uint32_t i = 0; i < nlive; i++) {
    Blk *b = &BLK[LIVE[i]];
    if ((b->pages[p >> 5] >> (p & 31)) & 1u) { b->code = 0; b->count = 0; invalidated++; }
    else { fill_exit(b); LIVE[k++] = LIVE[i]; }                   /* drop every chain: some may lead to the page */
  }
  nlive = k;
  code_page[p] = 0; page_kills[p]++;
}

// ---------------------------------------------------------------- the dispatcher
// threshold: translate a block when its count of runs reaches it; 0: never; ORACLE_MODE: at its first run if ORACLE
// marks its address. kills: how many invalidations a page of RAM may have before its code stays in tier 1.
#define ORACLE_MODE 0xffffffffu
uint32_t run(uint32_t threshold, uint32_t kills) {
  boot();
  max_kills = kills;
  chain_limit = horizon > 256u ? horizon - 256u : 0u;               /* no block of 32 instructions takes 256 M-cycles */
  Blk *b = find(key_of(st.PC));
  while (st.MODE == 0) {
    if ((st.IME && (st.IE & st.IF & 0x1fu)) || T >= horizon) break;
    const uint32_t pc = st.PC;
    last_exit = 0xffffffffu;
    if (b->code && !st.EIP && !st.HBUG && T + b->maxc <= horizon) {
      ((TB)(uintptr_t)b->code)(&st, 0);                              /* T is counted inside */
      tier2Runs++;
    } else {
      b->count++;
      if (!b->code && threshold && (threshold == ORACLE_MODE ? ORACLE[pc] : b->count >= threshold) && translatable(pc) && !st.EIP && !st.HBUG) {
        translate(b);
        if (b->code) continue;
      }
      st.IME |= st.EIP; st.EIP = 0;
      const Pre *e = pre_of(pc);
      T += e->f(&st, e, 0);
      tier1Runs++;
    }
    if (jit_stop) {
      jit_stop = 0;
      // a bank switch stops a block too, with no page dirty: look at the pages only if one is
      for (uint32_t w = 0; w < NPAGES / 32; w++) if (dirty[w]) {
        for (uint32_t i = 0; i < 32; i++) if ((dirty[w] >> i) & 1u) { invalidate(32 * w + i); invalidations++; }
        dirty[w] = 0;
      }
      b = find(key_of(st.PC)); continue;
    }
    Blk *to = find(key_of(st.PC));
    // the block that just returned found no chain for this PC: give it one, if the next block is translated. A chain
    // compares PC alone, so it may enter the switchable bank only from a block in it, which runs only in its own bank
    if (last_exit != 0xffffffffu && !no_chaining && !BLK[last_exit].nochain && BLK[last_exit].slots < 2 && st.MODE == 0 &&
        (st.PC < 0x4000u || st.PC >= 0x8000u || (BLK[last_exit].pc >= 0x4000u && BLK[last_exit].pc < 0x8000u)) && to->code)
      chain(&BLK[last_exit], st.PC, to);
    b = to;
  }
  return T;
}
`;
  return src;
}

// ------------------------------------------------------------------ build and run
const LINK = `SECTIONS {
  . = 0;
  .text : { *(.text .text.*) }
  . = 0x100000;
  .rodata : { *(.rodata .rodata.* .srodata .srodata.*) }
  .data : { *(.data .data.* .sdata .sdata.*) }
  .bss : { *(.bss .bss.* .sbss .sbss.* COMMON) }
  /DISCARD/ : { *(.comment) *(.riscv.attributes) }
}`;
function build(src, dir, name, cflags = []) {
  const c = path.join(dir, `${name}.c`), o = path.join(dir, `${name}.o`), elf = path.join(dir, `${name}.elf`), ld = path.join(dir, 'link.ld');
  fs.writeFileSync(c, src); fs.writeFileSync(ld, LINK);
  execFileSync('clang', ['--target=riscv32-unknown-elf', '-march=rv32im', '-mabi=ilp32', '-O2', '-ffreestanding', '-nostdlib', '-fno-builtin',
    '-mno-relax', '-msmall-data-limit=0', '-Wno-unused-function', ...cflags, '-c', c, '-o', o]);
  execFileSync('ld.lld', ['-T', ld, '--no-relax', '-e', 'run', o, '-o', elf]);
  const tb = path.join(dir, `${name}.text`), db = path.join(dir, `${name}.data`);
  execFileSync('llvm-objcopy', ['-O', 'binary', '--only-section=.text', elf, tb]);
  execFileSync('llvm-objcopy', ['-O', 'binary', '--only-section=.rodata', '--only-section=.data', '--only-section=.bss',
    '--set-section-flags', '.bss=alloc,load,contents', elf, db]);
  const nm = execFileSync('llvm-nm', ['-S', elf], { encoding: 'utf8' }).trim().split('\n').map((l) => l.split(/\s+/));
  const syms = Object.fromEntries(nm.map((r) => [r[r.length - 1], parseInt(r[0], 16)]));
  const funcs = Object.fromEntries(nm.filter((r) => /^[tT]$/.test(r[r.length - 2]) && !r[r.length - 1].startsWith('.L')).map((r) => [r[r.length - 1], parseInt(r[0], 16)]));
  return { text: fs.readFileSync(tb), data: fs.readFileSync(db), syms, funcs };
}
// one run: threshold and kills as the dispatcher takes them; opts.oracle, a set of addresses to translate at their
// first run (the threshold is then ORACLE_MODE); opts.noChaining. Returns the counts and the blocks.
const ORACLE_MODE = 0xffffffff;
function run(b, threshold, kills = 2, opts = {}) {
  const mem = new Uint8Array(0x100000 + b.data.length); mem.set(b.data, 0x100000);
  if (opts.oracle) for (const pc of opts.oracle) mem[b.syms.ORACLE + pc] = 1;
  if (opts.noChaining) mem[b.syms.no_chaining] = 1;
  const exec = { base: b.syms.CODE, size: 32768 * 4 };
  const r = RV.run({ image: new Uint8Array(b.text), entries: { run: b.syms.run }, relocations: [] }, 'run', [opts.oracle ? ORACLE_MODE : threshold, kills], mem, { limit: 4e9, exec });
  if (r.trap) throw new Error('trap');
  const prof = RV.profile({ image: new Uint8Array(b.text), entries: b.funcs }, r.counts);
  const split = { dispatch: 0, tier1: 0, translate: 0, tier2: 0, bus: 0 };
  // translation's parts: copying words, finding and patching holes, the translator's own loop (decoding, marking
  // pages), chaining and invalidating
  const parts = { copy: 0, holes: 0, loop: 0, chain: 0, invalidate: 0 };
  const PART = { copy_words: 'copy', emit: 'holes', patch: 'holes', value: 'holes', fill_exit: 'holes', translate: 'loop', peek: 'loop', translatable: 'loop', inRAM: 'loop', chain: 'chain', invalidate: 'invalidate' };
  for (const row of prof) {
    if (PART[row.name]) parts[PART[row.name]] += row.steps;
    if (/^([ph]_|r_fetch$|h_prefix$|predecode$)/.test(row.name)) split.tier1 += row.steps;
    else if (PART[row.name]) split.translate += row.steps;
    else if (/^(bus_rd|bus_wr|sync_at|rd_other|wr_other)$/.test(row.name)) split.bus += row.steps;
    else split.dispatch += row.steps;
  }
  split.tier2 = r.execCounts.reduce((s, x) => s + x, 0);
  const dv = new DataView(r.bytes.buffer, r.bytes.byteOffset);
  const u32 = (sym, i = 0) => dv.getUint32(b.syms[sym] + 4 * i, true);
  // the exit stencils' share of the translated code's instructions
  const exitWords = b.exitLen >> 2;
  let exits = 0;
  for (let i = 0; i < u32('translated'); i++) { const at = u32('EXITAT', i); for (let w = 0; w < exitWords; w++) exits += r.execCounts[at + w]; }
  // the block table: Blk is { key, count, code, exitAt, pages[4]; pc, ninstr, maxc; nochain, used, slots }, 44 bytes
  const blocks = [];
  for (let i = 0; i < 4096; i++) {
    const o = b.syms.BLK + 44 * i;
    if (!r.bytes[o + 39]) continue;
    blocks.push({ key: dv.getUint32(o, true), count: dv.getUint32(o + 4, true), translated: dv.getUint32(o + 8, true) !== 0, pc: dv.getUint16(o + 32, true), ninstr: dv.getUint16(o + 34, true) });
  }
  return { steps: r.steps, mcycles: r.result >>> 0, split, parts, exits, u32, blocks, byte: (sym, off) => r.bytes[b.syms[sym] + off] };
}

// ------------------------------------------------------------------ main
const THRESHOLDS = [0, 1, 2, 4, 8, 16, 32, 64, 128, 256];
const COUNTERS = ['translated', 'translatedInstrs', 'invalidated', 'invalidations', 'chained', 'tier1Runs', 'tier2Runs', 'nblocks', 'code_top', 'decodes'];
function measure(name, rom, exp, b, ref, th, kills, opts) {
  const r = run(b, th, kills, opts);
  const value = r.byte('RAM', exp.at - 0x8000) | (r.byte('RAM', exp.at - 0x8000 + 1) << 8);
  if (value !== exp.value) throw new Error(`${name}@${th}: result ${value}, expected ${exp.value}`);
  if (r.mcycles !== ref.stats.mcycles) throw new Error(`${name}@${th}: ${r.mcycles} M-cycles, expected ${ref.stats.mcycles}`);
  const st = { hostInstructions: r.steps, perMcycle: +(r.steps / r.mcycles).toFixed(2), ...r.split, exits: r.exits, parts: r.parts };
  for (const k of COUNTERS) st[k] = r.u32(k);
  return { st, r };
}
if (require.main === module) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jit-'));
  const stencils = ST.stencils(), table = ST.tableC(stencils);
  const progs = { ...Object.fromEntries(Object.entries(bench).map(([k, v]) => [k, { rom: v.rom, exp: expected[k] }])),
    smc: { rom: SMC.smc.rom, exp: SMC.expected }, cold: { rom: COLD.cold.rom, exp: COLD.expected } };
  const out = { stencils: { count: stencils.size, bytes: [...stencils.values()].reduce((s, x) => s + x.code.length, 0), exitBytes: stencils.get('s_exit').code.length }, programs: {} };
  for (const [name, { rom, exp }] of Object.entries(progs)) {
    const ref = new Machine(rom, {});
    while (ref.st.MODE !== 1) ref.step();
    const b = build(source(rom, table), dir, name);
    b.exitLen = stencils.get('s_exit').code.length;
    const P = out.programs[name] = { mcycles: ref.stats.mcycles, instructions: ref.stats.steps, runs: {} };
    for (const th of THRESHOLDS) {
      const { st, r } = measure(name, rom, exp, b, ref, th, 2);
      P.runs[th] = st;
      if (th === 0) P.blockRuns = r.blocks.map((x) => [x.pc, x.count]);
      if (th === 1) P.blockSizes = r.blocks.filter((x) => x.translated).map((x) => [x.pc, x.ninstr]);
      console.log(`${name.padEnd(6)} threshold ${String(th).padStart(3)}: ${String(st.hostInstructions).padStart(9)} host instructions, ${st.perMcycle} per M-cycle; translate ${st.translate}, tier 1 ${st.tier1}, tier 2 ${st.tier2} (exits ${st.exits}); ${st.translated} blocks, ${st.invalidated} invalidated, ${st.chained} chains`);
    }
    P.unchained = measure(name, rom, exp, b, ref, 1, 2, { noChaining: true }).st;
    console.log(`${name.padEnd(6)} unchained: ${P.unchained.hostInstructions} (${P.unchained.tier2Runs} returns to the dispatcher)`);
    if (name === 'smc') {
      P.kills = {};
      for (const k of [0, 1, 2, 4, 1e9]) { P.kills[k] = measure(name, rom, exp, b, ref, 1, k).st; console.log(`smc kills ${k}: ${P.kills[k].hostInstructions}, ${P.kills[k].invalidated} invalidated`); }
    }
    if (name === 'cold') {
      // the clairvoyant policy: translate, at its first run, every block that will run at least k times
      P.oracle = {};
      for (const k of [1, 2, 4, 8, 16, 24, 32, 48, 64, 128, 256]) {
        const set = new Set(P.blockRuns.filter(([, n]) => n >= k).map(([pc]) => pc));
        P.oracle[k] = measure(name, rom, exp, b, ref, ORACLE_MODE, 2, { oracle: set }).st;
        console.log(`cold oracle ${k}: ${P.oracle[k].hostInstructions}`);
      }
    }
  }
  // the self-modifying patterns of smc.js's tests: every threshold must give the machine's result
  out.tests = {};
  for (const [name, t] of Object.entries(SMC.tests)) {
    const ref = new Machine(t.rom, {});
    while (ref.st.MODE !== 1) ref.step();
    const b = build(source(t.rom, table), dir, `t-${name}`);
    out.tests[name] = {};
    for (const th of [0, 1, 2, 4]) {
      const { st } = measure(name, t.rom, t.expected, b, ref, th, 2);
      out.tests[name][th] = { invalidated: st.invalidated, invalidations: st.invalidations, translated: st.translated };
    }
    console.log(`test ${name}: the machine's result at every threshold`, JSON.stringify(out.tests[name]));
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.writeFileSync(path.join(root, 'checks/out/jit.json'), JSON.stringify(out, null, 1));
  // the cold program's profile and costs, for the tier-economics sketch
  const C = out.programs.cold, n = C.instructions, r0 = C.runs[0], r1 = C.runs[1];
  const data = {
    instructions: n, mcycles: C.mcycles, runs: C.blockRuns, sizes: C.blockSizes,
    // host instructions per guest instruction: in tier 1 (dispatch included), in tier 2 (dispatch, bus and exits
    // included), and per guest instruction translated
    c1: +(r0.hostInstructions / n).toFixed(2), c2: +((r1.hostInstructions - r1.translate) / n).toFixed(2), X: +(r1.translate / r1.translatedInstrs).toFixed(1),
    measured: Object.fromEntries(Object.entries(C.runs).map(([k, v]) => [k, v.hostInstructions])),
    oracle: Object.fromEntries(Object.entries(C.oracle).map(([k, v]) => [k, v.hostInstructions])),
  };
  fs.writeFileSync(path.join(root, 'lib/host/jit-data.js'), `'use strict';\n// Written by tools/host/jit.js: the cold program's blocks and the JIT's measured costs (Chapter 6). Do not edit.\nmodule.exports = ${JSON.stringify(data)};\n`);
}

module.exports = { source, build, run, ends, ctrl };
