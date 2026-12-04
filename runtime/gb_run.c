/* gb_run.c — the dispatcher: compiled blocks where they exist and fit before the next event, the interpreter
 * everywhere else (code in RAM, code discovery missed, the instructions just before an interrupt).
 *
 *   loop:
 *     if now >= next_event:   catch every device up, recompute next_event
 *     if halted:              skip to next_event (or wake if an enabled interrupt is pending)
 *     if EI just ran:         run one more instruction, then IME = 1
 *     if IME and IE & IF:     dispatch the interrupt
 *     block = lookup(bank, PC)
 *     horizon = min(next_event, end of this frame's time budget)
 *     if block and now + block.maxcyc <= horizon:      PC = block(g)
 *     else:                                             interpret up to the next control transfer
 */
#include "gb.h"

void gb_interp_one(gb_t *g);

static const gb_block_ent *find(const gb_bank_blocks *bb, uint16_t pc) {
  uint32_t lo = 0, hi = bb->n;
  while (lo < hi) {
    uint32_t mid = (lo + hi) >> 1;
    if (bb->ents[mid].pc < pc) lo = mid + 1;
    else hi = mid;
  }
  return lo < bb->n && bb->ents[lo].pc == pc ? &bb->ents[lo] : NULL;
}

static const gb_block_ent *lookup(gb_t *g, uint16_t pc) {
  uint32_t bank;
  if (pc < 0x4000) bank = g->rom0_bank;
  else if (pc < 0x8000) bank = g->rom_bank;
  else return NULL; /* code in RAM is always interpreted */
  if (bank >= g->prog->nbanks) return NULL;
  uint32_t key = ((bank << 16) | pc) + 1;
  uint32_t i = (pc ^ (bank * 0x9e3u)) & (GB_LOOKUP_CACHE - 1);
  if (g->lcache[i].key == key) return g->lcache[i].e;
  g->stats.lookups++;
  const gb_block_ent *e = find(&g->prog->banks[bank], pc);
  g->lcache[i].key = key;
  g->lcache[i].e = e;
  if (!e) {
    g->stats.lookup_misses++;
    if (g->on_miss) g->on_miss(g, bank, pc);
  }
  return e;
}

int gb_run_frame(gb_t *g) {
  uint32_t limit = g->cyc + GB_CYCLES_PER_FRAME;
  g->frame_done = 0;
  for (;;) {
    /* Events due now come before the time limit: when the CPU halts until VBlank, the previous frame ended exactly at
     * VBlank, so this frame's VBlank falls exactly on the limit. Checking the limit first ended the frame one event
     * early, and the next call returned at once with only the VBlank: two calls per Game Boy frame, half speed. */
    if (!BEFORE(g->cyc, g->next_event)) {
      gb_service_events(g);
      if (g->frame_done) break;
    }
    if (!BEFORE(g->cyc, limit)) break;
    if (g->stopped) { /* STOP waits for a key; an illegal opcode locks the CPU */
      uint32_t t = BEFORE(g->next_event, limit) ? g->next_event : limit;
      g->cyc = t;
      continue;
    }
    if (g->halted) {
      if (g->hram[0x7f] & g->if_ & 0x1f) {
        g->halted = 0;
      } else {
        uint32_t t = BEFORE(g->next_event, limit) ? g->next_event : limit;
        if (BEFORE(g->cyc, t)) { g->stats.halt_cycles += t - g->cyc; g->cyc = t; }
        continue;
      }
    }
    if (g->ei_pending) { /* IME turns on after the instruction that follows EI */
      gb_interp_one(g);
      if (g->ei_pending) { g->ime = 1; g->ei_pending = 0; }
      g->resync = 0;
      continue;
    }
    if (g->ime && (g->hram[0x7f] & g->if_ & 0x1f)) {
      gb_service_interrupt(g);
      continue;
    }
    /* nothing may run past the next event, nor past the frame's time budget (which matters with the LCD off) */
    g->horizon = BEFORE(limit, g->next_event) ? limit : g->next_event;
    if (g->slice && g->slice(g)) { /* another engine ran up to an instruction boundary before the horizon */
      g->resync = 0;
      continue;
    }
    if (g->use_blocks) {
      const gb_block_ent *b = lookup(g, g->pc);
      if (b) {
        if (!BEFORE(g->horizon, g->cyc + b->maxcyc)) {
          uint32_t c0 = g->cyc;
          if (g->on_block) g->on_block(g, b, 0);
          g->pc = b->fn(g, b->entry);
          if (g->on_block) g->on_block(g, b, 1);
          g->stats.blocks_run++;
          g->stats.block_cycles += g->cyc - c0;
          g->resync = 0;
          continue;
        }
        g->stats.horizon_refusals++;
      }
    }
    gb_interp_run(g, g->horizon);
    g->resync = 0;
  }
  gb_apu_run(&g->snd, g->cyc); /* the frame's samples (GBRV-005) */
  return g->frame_done;
}

/* one step of the reference machine: an instruction, an interrupt dispatch or a HALT wait of one M-cycle */
void gb_interp_step(gb_t *g) {
  if (!BEFORE(g->cyc, g->next_event)) gb_service_events(g);
  if (g->stopped) { g->cyc += 4; return; }
  if (g->halted) {
    if (g->hram[0x7f] & g->if_ & 0x1f) g->halted = 0;
    else { g->cyc += 4; return; }
  }
  if (g->ei_pending) {
    gb_interp_one(g);
    if (g->ei_pending) { g->ime = 1; g->ei_pending = 0; }
    g->resync = 0;
    return;
  }
  if (g->ime && (g->hram[0x7f] & g->if_ & 0x1f)) { gb_service_interrupt(g); return; }
  gb_interp_one(g);
  g->resync = 0;
}
