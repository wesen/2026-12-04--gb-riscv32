---
Title: 'Intern guide: the book''s sound unit in our runtime and on the PicoCalc''s speakers'
Ticket: GBRV-005
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - sound
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: imports/one-machine-many-targets/book/chapters/14-sound.md
      Note: Chapter 14, the book's sound unit and its four stages
    - Path: imports/one-machine-many-targets/book/lib/apu/apu.c
      Note: the C unit this ticket forks
    - Path: imports/one-machine-many-targets/book/lib/gb/apu.js
      Note: the JS reference unit the fork is checked against
    - Path: imports/one-machine-many-targets/book/lib/gb/full.js
      Note: FullMachine with { apu: true }
    - Path: runtime/gb_core.c
      Note: io_read/io_write, where the unit joins our runtime
    - Path: runtime/gb.h
      Note: gb_t, which will hold the unit's state
    - Path: firmware/main/app_main.c
      Note: the emu task, pacing, console commands, status bars
ExternalSources: []
Summary: "How the book's DMG sound unit (Chapter 14) joins our runtime and every engine, what it changes in what games read, how its samples reach the PicoCalc's speakers from the ESP32-P4, and how all of it is verified."
LastUpdated: 2026-12-04T12:31:05.321962013-05:00
WhatFor: "Read before changing runtime/gb_apu.c, the sound hooks in gb_core.c, or the firmware's audio driver."
WhenToUse: "Implementing or reviewing sound; re-baselining frame hashes after a device change."
---

# Intern guide: the book's sound unit in our runtime and on the PicoCalc's speakers

## 1. What this ticket is about

The user asked whether we ever did music. We did not. Our runtime keeps every write to the sound registers
(0xFF10-0xFF3F) in a byte array, `g->apu[]` (`runtime/gb_core.c`, `io_write`), returns them on reads with the
right read masks, and makes no sound at all. GBRV-001 left sound out on purpose: no game needs it to run.

The book's workspace v4 (imported in commit 85003ee) adds Chapter 14, "Making the sound": a complete model of the
DMG's sound unit in JavaScript (`lib/gb/apu.js`), the same unit in C for RV32 (`lib/apu/apu.c`) made about nine
times cheaper in four stages, and a way to attach it to a compiled machine without slowing the CPU down.

This ticket brings that unit to our three games, in three layers:

```
   game code (SM83, run by any engine)
          |  writes NR10..NR52, wave RAM, DIV; reads NR52 and the others
          v
   runtime/gb_core.c  io_read / io_write  ------------------>  runtime/gb_apu.c   (the book's C unit, forked)
                                                                     |  32,768 stereo samples a second,
   runtime/gb_run.c   gb_run_frame(): at its end, run the unit       |  ~549 per frame, int16 left/right
                                                                     v
   host/main.c  --wav / --sound-hash          firmware/main/sound.c: I2S0 PDM, two lines, DMA
                                                                     |
                                                       GPIO23 (left), GPIO22 (right)
                                                                     v
                                     PicoCalc mainboard: buffer, RC filter -> headphone jack
                                                         -> two AW8010 amplifiers -> two speakers
```

Read this guide in order the first time. Sections 2-3 explain the hardware and the book; 4-5 explain the join with
our runtime and what it changes; 6-7 the PicoCalc and the P4; 8-9 cost and verification; 10 risks; 11 the task
list; 12 references. Section 13 is filled in at the end with what was measured.

## 2. The DMG sound unit in one page

The DMG's **APU** (audio processing unit) has four channels and a mixer. A program controls it through 21
registers at 0xFF10-0xFF26 and 16 bytes of **wave RAM** at 0xFF30-0xFF3F (Pan Docs, "Audio" and "Audio
Registers"; the book's §14.1 has the same material).

| Channel | Registers | Timer period (T-cycles) | What one clock of its timer does | Output, 0-15 |
|---|---|---|---|---|
| 1, pulse with sweep | NR10-NR14 (FF10-FF14) | 4 (2048 - p) | next of 8 duty steps | the step's bit x volume |
| 2, pulse | NR21-NR24 (FF16-FF19) | 4 (2048 - p) | next of 8 duty steps | the step's bit x volume |
| 3, wave | NR30-NR34 (FF1A-FF1E) | 2 (2048 - p) | next of 32 4-bit samples in wave RAM | the sample >> NR32's level |
| 4, noise | NR41-NR44 (FF20-FF23) | {8,16,32,48,...,112} << shift | shifts a 15-bit LFSR | LFSR bit 0 inverted x volume |

`p` is the 11-bit period written to NRx3 (low 8 bits) and NRx4 (bits 0-2). Writing bit 7 of NRx4 **triggers** the
channel: it turns on and reloads its timer, volume and (if expired) its length.

Three slow clocks change channel state between the channels' own clocks. All three come from the **frame
sequencer**, which takes a step 512 times a second, at each falling edge of bit 4 of DIV (every 8,192 T-cycles):

```
step:      0      1      2      3      4      5      6      7
length     x             x             x             x            (256 Hz: a channel with NRx4 bit 6 set stops at 0)
sweep                    x                           x            (128 Hz: channel 1's period moves; >2047 stops it)
envelope                                                    x     (64 Hz: volume +-1 every NRx2&7 steps)
```

Each channel's digital output goes through a **DAC**, modelled as `2d - 15` (so -15..15), or 0 when the DAC is off
(NRx2's top five bits zero; NR30 bit 7 for the wave channel). The mixer adds the channels NR51 routes to each side
and multiplies each side by its NR50 volume + 1 (1-8). A sample is therefore two integers in **-480..480**.

NR52 (FF26) is the master switch: bit 7 turns the unit on and off (off clears NR10-NR51 and ignores writes except
to the length counters), and its bits 0-3, read-only, say which channels are on. Those four bits are the only
thing the unit changes by itself that the CPU can see.

The unit requests **no interrupt**. That one fact is what makes everything below cheap.

## 3. The book's design (Chapter 14)

### 3.1 A lazy device that never limits the horizon

Our runtime's devices are **lazy** (the book's Chapter 2): each keeps the time it has reached, and is brought up to
date when the CPU touches it or when an event it could raise is due. The PPU and the timer can raise interrupts, so
the dispatcher must stop compiled code before their next event (the **horizon**, `g->next_event`). The sound unit
raises none, so it never enters the horizon: it is brought up to date only

- when the program writes a sound register or DIV (its state changes at that T),
- when the program reads NR52 (its channel bits may have changed),
- at the end of each frame, to make the frame's samples.

The book proves this is safe by running two machines, one whose unit is brought up to date after every CPU step and
one lazy; both make the same 330,467 samples of its test tune (`tools/apu/samples.js` `lazy()`).

Within one T the order is fixed: a write first, then a frame-sequencer step, then the channels' clocks (channel 1
first), then the sample. Samples are taken at T = 128k exactly, so they are a pure function of the program's writes
and their times.

### 3.2 The C unit in four stages (`lib/apu/apu.c`, selected by `APU_STAGE`)

| Stage | Idea | RV32 instructions per sample (tune) | Code |
|---|---|---|---|
| 1, reference | the JS loop, line for line: find the earliest event, do it, repeat | 227.23 | 3.8 KB |
| 2, spans | between two writes or two sequencer steps only the channels' own timers act; one loop per span, levels precomputed with DAC, NR51 and NR50 folded in, both sides in one 32-bit word | 61.04 | 4.5 KB |
| 3, runs | the sum changes only where one channel's output changes; store a run of equal samples at once; sequencer steps that change nothing a span reads do not end the span | 36.71 | 6.6 KB |
| 4, noise by linearity (default) | the LFSR's next outputs are its own low bits; k clocks are two table lookups (Sarwate's CRC method) | 24.42 | 7.8 KB |

Stage 4 costs about 13,500 instructions per frame (549 samples). The packed sample word is the format the P4's
I2S wants: `left` int16 in the low half, `right` in the high half, so in memory an int16 pair, left first.

### 3.3 The book's compiled machine keeps a write log

In the book's compiled machine (`lib/hir/devices.js` 1529-1620, `machine(rom, { apu: true })`) the CPU does not call
the unit. Each write to a sound register or DIV appends `(M-cycle, value << 8 | address low byte)` to a log `SND` in
the image. The host takes the log when 512 entries fill (`apu_flush`), before any sound register is read
(`apu_read`, which flushes, then reads), and at VBlank (`ppu_vblank`, which flushes, runs the unit to the frame's end
and keeps the frame's samples). The C unit's `apu_log(n)` replays a log. The reason is the book's setting: the image
is RV32 code under an interpreter, and a host call per write is expensive. The log costs the CPU 109 instructions a
frame for 4.7 writes.

### 3.4 The book's API (what we fork)

```c
void     apu_start(void);                          /* power-up state, as the boot ROM leaves it */
void     apu_write(uint32_t T, uint32_t addr, uint32_t v);
void     apu_div(uint32_t T);                      /* a write to DIV at T */
uint32_t apu_read(uint32_t T, uint32_t addr);      /* NR52 advances the unit first */
void     apu_run(uint32_t T);                      /* make every sample before T */
void     apu_log(uint32_t n);                      /* replay LOG[0..n) */
extern uint32_t OUT[OUT_MAX], NOUT;                /* the samples made, a word each */
```

## 4. Joining our runtime

### 4.1 Where every engine meets the sound registers

Page 0xFF is never mapped in `g->rmap`/`g->wmap` (`gb_core.c` `map_all`), so every access to 0xFF00-0xFFFF takes
the slow path. All of our engines end there with the exact T of the access:

| Engine | Path to the device |
|---|---|
| interpreter (`gb_interp.c`) | `gb_read8`/`gb_write8` -> `gb_read_slow`/`gb_write_slow` |
| our gcc regions (`build/games/G/gen`, `recomp/emit.js`) | same; `specialize()` inlines only WRAM and HRAM (`emit.js:33-45`) |
| `ours`, `oursc` (GBRV-004 Track B) | same functions, called from the module |
| `book`, `bookc` (the book's images, `hir/gbx.c`) | `gbx_dev_rd/wr` -> `gb_read8/gb_write8` at `base + 4t` |

`grep -i apu` over `recomp hir runtime host firmware tools costmodel` finds only `runtime/gb_core.c` and `gb.h`.
So the unit joins in **one place**, `io_read`/`io_write`, and every engine gets it for free.

### 4.2 A write log, or direct calls at write time?

| | Log (the book's §14.6) | Direct calls (chosen) |
|---|---|---|
| CPU cost per write | an 8-byte append | a call that first brings the unit to T (makes the samples since the last access) |
| Total unit work | the same: every sample is made once | the same |
| NR52 read | flush the log, then read | read (the unit is up to date at every write) |
| Can the unit run on the other core? | in principle, but NR52 reads must still synchronize | no |
| Fits our runtime | a new mechanism (log, flush points) | the pattern of the PPU and the timer: catch up at the access |

We choose **direct calls**. Our runtime is C linked in one binary: a sound write is already a function call
(`gb_write_slow` -> `io_write`), so the log saves nothing the book's interpreter-hosted image needed to save. The
unit's work per frame is identical either way (the samples between two writes are made exactly once), and its cost
(§8, about 0.3% of a frame) does not justify moving it to core 0, where NR52 reads would need a cross-core
handshake. Games write the unit in bursts in their VBlank handlers; the first write of a burst makes most of a
frame's samples and the rest make a few each, so the cache behaviour is close to a batch.

### 4.3 The state lives in `gb_t`

`host/main.c --lockstep` copies the whole `gb_t` before each compiled block and runs the interpreter on the copy. A
unit with global state (as the book's `struct apu A`, `OUT`, `NOUT`) would see the copy's writes too. So the fork
puts all of its state, sample buffer included, in a struct that lives in `gb_t`:

```c
/* runtime/gb_apu.h */
typedef struct gb_apu {
  /* the book's struct apu, field for field */
  uint8_t r[0x30];                     /* 0xFF10-0xFF3F as written; NR52 keeps bit 7 only */
  uint32_t now, seq_at, sample_at, step;
  struct gb_apu_chan ch[4];            /* next, len, on, pos, vol, up, pace, env */
  uint32_t shadow, sweep_t, sweep_on, buf, lfsr;
  /* ours */
  uint32_t base;                       /* the runtime time of the unit's time 0 (4.4) */
  uint8_t mute;                        /* keep the state, make no samples (4.6) */
  uint32_t n, dropped;                 /* samples in out[]; samples nobody took */
  uint32_t out[GB_APU_OUT_MAX];        /* left int16 low half, right high half */
} gb_apu;

struct gb { ... ; gb_apu snd; };       /* appended at the end of gb_t; g->apu[0x30] is removed */
```

Removing `g->apu[]` moves the fields after it (`prog`, `lcache`, `stats`, ...). `hir/ours/gbt.js` asserts the
offsets it compiled against (`stats.region_blocks` among them), so `ours`/`oursc` modules must be regenerated after
this change, which their build scripts do (GBRV-004 scripts 15, 26, 28). Nothing else bakes `gb_t` offsets in.

### 4.4 Time: wrapping, a base, and the first sequencer step

Our time `g->cyc` is a wrapping `uint32_t` (compare with `BEFORE`); it wraps every 2^32 T-cycles, 1,024 seconds.
The book's C compares times with `<`. Rather than rewrite every comparison, the fork keeps the book's code and gives
it times relative to a **base**:

```c
static inline uint32_t unit_time(const gb_apu *a, uint32_t cyc) { return cyc - a->base; }

/* at the end of a frame (gb_apu_run): keep unit times far below 2^32 */
if (a->now >= GB_APU_REBASE /* 2^30 */) {
  uint32_t d = a->now & ~(GB_APU_SAMPLE - 1);     /* a multiple of 128: samples stay at T = 128k */
  a->base += d; a->now -= d; a->seq_at -= d; a->sample_at -= d;
  for (i = 0; i < 4; i++) a->ch[i].next -= d;      /* read only while a channel is on */
}
```

Unit times stay below 2^30 plus a frame plus the longest noise period (112 << 15 = 3.7 M), far from the book's
`NEVER = 0xffffffff` sentinel. A test build with `-DGB_APU_REBASE=(1u<<20)` (a rebase every 15 frames) must make the
same samples (§9).

**The first sequencer step.** The book's timer starts with DIV's 16-bit counter at 0, so its unit takes its first
step at T = 8192. Ours starts at 0xABCC (`gb_reset`: `div_base = -0xabcc`, DIV reads 0xAB, as Pan Docs' power-up
table says), so DIV's bit 4 first falls at `8192 - (0xABCC & 0x1FFF) = 0x1434 = 5172`. The fork's reset takes the
first step's time as a parameter, and `gb_reset` computes it from `div_base`. A write to DIV then works as in the
book: `apu_div(T)` takes an extra step if bit 4 was set, and the next step comes 8,192 T-cycles later.

### 4.5 The hooks

```c
/* gb_core.c io_read */
if (r >= 0x10 && r < 0x40) return gb_apu_read(&g->snd, cyc, 0xff00 | r);

/* gb_core.c io_write */
case 0x04: timer_catch_up(g, cyc); gb_apu_div(&g->snd, cyc); g->div_base = cyc; g->tima_t = cyc; break;
default:   if (r >= 0x10 && r < 0x40) { gb_apu_write(&g->snd, cyc, 0xff00 | r, v); return; }  /* no resync */

/* gb_core.c gb_reset */
gb_apu_reset(&g->snd, GB_APU_SEQ - ((0u - g->div_base) & (GB_APU_SEQ - 1)));

/* gb_run.c gb_run_frame, after the loop */
gb_apu_run(&g->snd, g->cyc);        /* the frame's samples are now in g->snd.out[0 .. n) */
```

A sound write needs no `resync`: it cannot change when an interrupt comes. Inside `gb_apu_*` the time is converted
with `cyc - base`, and the book's functions run unchanged.

### 4.6 The frame's samples, and "sound off"

`gb_run_frame` ends at VBlank (or after 70,224 T-cycles with the LCD off) and brings the unit to `g->cyc`, so after
it returns the buffer holds the samples between the previous frame's end and this one: 548 or 549. The consumer (the
host's `--wav`, the firmware's driver) takes them:

```c
const uint32_t *gb_apu_take(gb_apu *a, uint32_t *n);   /* the samples since the last take; empties the buffer */
```

If nobody takes them, the unit never traps (the book's `__builtin_trap` on overflow): `gb_apu_run` advances in
pieces that fit the buffer and drops a full buffer (`dropped` counts the samples). That is exact, because advancing
to T1 and then to T2 is the same as advancing to T2 (§3.1).

**Mute.** "Sound off" must not change what the game sees, or frame hashes would depend on a user setting. With
`a->mute = 1` the unit keeps every piece of state up to date (sequencer steps, channels' timers, LFSR, length and
envelope) but writes no samples: its span function is replaced by the clocks alone (`clocks_to` for each channel,
which is what every stage does after its samples anyway). The CPU-visible state, NR52's bits, is therefore the same
with sound on or off, and turning sound on resumes the channels exactly where they are.

## 5. What the CPU sees, and what that does to frame hashes

### 5.1 Reads

| Address | Register | Read today (old runtime) | Read with the unit |
|---|---|---|---|
| FF10-FF25 | NR10-NR51 | `value | mask` | `value | mask`, same masks (`MASK` = our `APU_OR`) |
| FF26 | NR52 | `0x70 | power` | `0x70 | power | channels on (bits 0-3)` |
| FF27-FF2F | unused | 0xFF | 0xFF |
| FF30-FF3F | wave RAM | as written | as written |
| FF04 | DIV | `(cyc - div_base) >> 8` | unchanged (the unit does not own DIV; a DIV write also informs it) |

The read masks (what a read ORs into the stored value; write-only and unused bits read as 1):

```
FF10 80  FF11 3F  FF12 00  FF13 FF  FF14 BF  FF15 FF  FF16 3F  FF17 00  FF18 FF  FF19 BF
FF1A 7F  FF1B FF  FF1C 9F  FF1D FF  FF1E BF  FF1F FF  FF20 FF  FF21 00  FF22 00  FF23 BF
FF24 00  FF25 00  FF26 70  FF27-FF2F FF
```

Two things differ from the old runtime:

1. **NR52's channel bits.** At power-up the book's unit has channel 1 on (the boot ROM's beep, faded out but not
   stopped), so NR52 reads 0xF1, not 0xF0; later the bits follow triggers, length counters, the sweep and DACs.
2. **Power-off.** Writing NR52 bit 7 = 0 clears NR10-NR51 and ignores writes (except length) until power returns.
   The old runtime kept every write. A game that writes, or reads back, registers while the unit is off sees a
   difference.

Every other register reads exactly as before, including the power-up values through the masks (the old `apu0`
table and the book's `power_up` differ only in bits the masks set).

### 5.2 What our games read (measured)

A scratch build with counters in `io_read`/`io_write`, 8,000 frames of the standard input (start keys,
`--monkey 77:500`), interpreter:

| Game | Sound writes | per frame | DIV writes | NR52 reads | Other sound reads |
|---|---|---|---|---|---|
| SML | 6,046 | 0.8 | 0 | 0 | none |
| Metroid II | 10,715 | 1.3 | 0 | 0 | NR51 (FF25) x 214 |
| SML2 | 18,129 | 2.3 | 0 | 0 | none |

No game reads NR52 in this input. Metroid II reads NR51 back (a read-modify-write of the stereo routing, most
likely); that read changes only if Metroid II writes NR51 while the unit is off.

### 5.3 Frame hashes: the plain statement

A real sound unit changes what a game can read. **If any game's behaviour depends on NR52's channel bits or on
registers written while the unit is off, its frames change, in every engine alike**, and the reference hash lists
(`build/hir/ref/GAME-{compiled,interp}.txt`, copied from the main tree) no longer apply. Then:

1. The new references must be generated with the new runtime by the **interpreter** (the reference engine).
2. Every engine (gcc regions, `ours`, `oursc`, `book`, `bookc` where linked) must be shown to agree with the new
   interpreter lists, on the host, and on the board (`tools/gbrv.py compare`, GBRV-002 script 24).
3. The diary must record exactly which frames changed first and why (which read, which value).

The measurement of §5.2 predicts that the lists will **not** change for this input; the gate (§9) decides. Either
way, the main tree's references must be replaced by the ones this branch validates when it merges, because the old
runtime is no longer the machine.

**Outcome (§13.2):** the lists did not change. Every engine's frame hashes, on the host and on the board, equal the
reference lists made before the unit existed, with sound on and with sound off. The reference lists stay as they are;
no re-baselining was needed for this input. A different input that makes a game read NR52 could still differ from a
pre-sound list, and would then be right.

## 6. The PicoCalc's audio hardware with the ESP32-P4 core

Facts found by a read-only survey of local sources (the user's ds-js-os, a cloned PicoCalc repository, the P4
adapter's pin map). Confidence: **medium-high** for the pins; nobody has driven them on this board yet.

| Fact | Source |
|---|---|
| The mainboard's audio nets are `PWM_L` on the Pico's GP26 and `PWM_R` on GP27 | `~/code/wesen/2026-05-05--ulisp-picocalc/PicoCalc/clockwork_Mainboard_V2.0_Schematic.pdf` (pdftotext lines 18-19); `.../PicoCalc/Code/picocalc_helloworld/pwm_sound/pwm_sound.h:10-11` (`AUDIO_PIN_L 26`, `AUDIO_PIN_R 27`) |
| On the P4 adapter, GP27 lands on **GPIO22** (right) and GP26 on **GPIO23** (left) | `~/code/wesen/go-go-golems/esp32-s3-m5/ttmp/2026/06/01/ESP32-P4-PICOCALC--*/design-doc/03-full-rpico-socket-to-waveshare-esp32-p4-pin-map.md:110-111` (and 194-197); the same document's mapping is proven on hardware for the LCD and keyboard (ds-js-os PICOCALC-P4-PORT design doc 127-138) |
| Signal path: NC7WZ16 buffer (U501, powered from the PMIC's ALDO4), RC low-pass (220 ohm / 100 nF, about 7.2 kHz, then 100 ohm / 100 nF), 47 uF DC blocking, out as `PCM_AUDIO_L/R` | schematic, U501 and R501-R506, C501-C505 (read from extracted text: topology and values may be wrong in detail) |
| Headphones: `PCM_AUDIO_L/R` to a jack (JC101GV01) with a detect line `HP_DET` | schematic, R508 |
| Speakers: each side through 15 nF + 47 kohm into its own **AW8010** class-D amplifier (U502 left, U503 right) on `PICO_VSYS`, sharing one enable `PA_EN` | schematic lines 305-378 |
| The keyboard STM32 owns `PA_EN` and `HP_DET`: it enables the amplifiers at boot and turns them off while headphones are plugged in; the host cannot read or change either | `.../PicoCalc/Code/picocalc_keyboard/picocalc_keyboard.ino:497, 503-504, 603-612` |
| ds-js-os has no audio code | survey of `~/code/wesen/2026-10-20--ds-js-os/firmware` (`port/esp32p4/main/p4.h:9-15` defines only LCD and keyboard pins) |
| The ESP32-P4 has no DAC | `components/soc/esp32p4/include/soc/soc_caps.h` (no `SOC_DAC`) |
| GPIO22 and GPIO23 are free in our firmware (LCD SPI 2/3/7/24/25, keyboard I2C 49/50, console UART 37/38) | `firmware/main/lcd.c:20-24`, `kbd.c:72-73`, `console.c` |

Two local documents disagree and are ignored: an early bring-up README gives GPIO27/32 (superseded by the pin map
document) and the MP3Player's `config.h` gives GP28 for left (contradicts the schematic). If the mainboard revision of
this unit is not V2.0, the analog path may differ; the pins do not.

**What this means for us:** the PicoCalc expects a **digital pulse stream** on two pins (PWM on the Pico), filters it
to analog, and amplifies it. Any 1-bit modulation fast enough for the 7.2 kHz filter works: PWM, sigma-delta, or
PDM. Volume and the speaker/headphone switch are ours only in software (scaling the samples); the STM32 does the
rest. The amplifiers' enable is already high at boot unless headphones are in.

## 7. The output path on the P4

### 7.1 Which peripheral

| Option | How | Per-sample CPU | Resolution | Verdict |
|---|---|---|---|---|
| **I2S0 PDM TX, two-line DAC mode** | DMA feeds 16-bit stereo PCM; the I2S block up-samples, high-pass filters and sigma-delta modulates in hardware, left on `dout` (GPIO23), right on `dout2` (GPIO22), no clock pin | none (DMA) | 16-bit in, 1-bit PDM out at 128 x Fs = 4.19 MHz | **chosen** |
| SDM (sigma-delta modulator) | `sdm_channel_set_pulse_density(int8)` from a 32,768 Hz GPTimer interrupt | one ISR per sample | 8 bits | fallback |
| LEDC PWM | duty from a 32,768 Hz ISR; 80 MHz / 2^bits: 8-bit at 312.5 kHz | one ISR per sample | 8-10 bits | fallback |

Sources: `esp_driver_i2s/include/driver/i2s_pdm.h:223-238` (stereo selects `I2S_PDM_TX_TWO_LINE_DAC`), `:359-364`
(`clk`, `dout`, `dout2`), `esp_driver_i2s/i2s_pdm.c:132-174` (I2S0 only for PDM TX; clock pin may be -1),
`soc_caps.h:326-337` (`SOC_I2S_PDM_MAX_TX_LINES 2`, APLL); `esp_driver_sdm/include/driver/sdm.h:94-107`;
`esp_driver_ledc/include/driver/ledc.h`. PDM needs no interrupt per sample and gives 16-bit input with hardware
noise shaping: it is the natural fit for an RC filter designed for PWM.

### 7.2 Sample rate and clock

The unit makes **32,768** stereo samples a second (one per 128 T-cycles of 4,194,304 Hz). We play them at that rate:
no resampling at all.

`i2s_pdm.c` computes the PDM bit clock as `bclk = rate x 64 x (fp / fs)` with integer division and then programs an
**integer** divider from the source clock (`i2s_pdm_tx_calculate_clock`, and the "work around" in
`i2s_pdm_tx_set_clock` that writes the raw divider with no fraction). Two consequences:

- `up_sample_fs` must divide `fp = 960` exactly, or the driver's clock is computed for the wrong ratio (the DAC
  default `fs = rate / 100 = 327` gives 960/327 = 2.94, rounded to 2: the stream would play at about 22.3 kHz). We
  use the codec configuration's **fp = 960, fs = 480** (ratio 2, `Fpdm = 128 x Fs`).
- The default source on the P4 is XTAL, 40 MHz (`clk_tree_defs.h:341`). For 32,768 Hz, `bclk = 4,194,304`,
  `mclk = bclk x bclk_div >= 33.5 MHz`, and the driver needs `sclk > 1.99 mclk`: XTAL is too slow ("sample rate is
  too large"). The **APLL** source works: the driver sets the APLL to an integer multiple of `mclk`
  (`i2s_common.c:535-557`): with `bclk_div = 13`, `mclk = 54,525,952 Hz`, APLL = 2 x mclk = 109,051,904 Hz, within
  its 5.3-125 MHz range (`clk_tree_ll.h:66-67`). The rate is then exact up to the APLL's synthesis precision.

```c
i2s_pdm_tx_config_t cfg = {
  .clk_cfg  = { .sample_rate_hz = 32768, .clk_src = I2S_CLK_SRC_APLL, .mclk_multiple = I2S_MCLK_MULTIPLE_256,
                .up_sample_fp = 960, .up_sample_fs = 480, .bclk_div = 13 },
  .slot_cfg = I2S_PDM_TX_SLOT_DAC_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO),  /* two lines, HPF on */
  .gpio_cfg = { .clk = GPIO_NUM_NC, .dout = GPIO_NUM_23, .dout2 = GPIO_NUM_22 },
};
```

The slot configuration's high-pass filter (35.5 Hz) removes the DC level the DMG's DACs produce (all four DACs on and
silent sum to -60 x gain): the mainboard's 47 uF capacitors would block it too, but a DC step at power-up would click.
The actual rate is **measured on the board** (samples accepted per second of steady state).

### 7.3 Pacing and buffering between the cores: the audio clock is the master

Today the emu task (core 1) paces itself with `esp_timer` to 59.73 frames a second (`app_main.c` `emu_task`), and
the LCD task (core 0) takes the newest frame from a triple buffer. A second clock for sound would drift against the
first (two dividers of one crystal: a few ppm with the APLL, hundreds of ppm without it), and the gap would have to be
closed by dropping or interpolating samples.

We avoid the problem: **with sound on, the audio DMA paces the emulator.** After each frame the emu task hands the
frame's samples to `i2s_channel_write`, which copies them into the DMA buffers and blocks only while they are full.
The game then runs at exactly the audio rate (32,768 / 548.625 = 59.73 frames a second, the DMG's rate), every
sample is played once, and nothing is resampled. With sound off, the `esp_timer` pacing is unchanged.

```
 core 1: emu task                                   DMA (no CPU)                    pins
 ┌────────────────────────────┐   copy ~2.2 KB   ┌──────────────────────────┐   PDM 4.19 MHz
 │ gb_run_frame()  (~5-9 ms)  │ ───────────────> │ 6 descriptors x 256 samp │ ─────────────> GPIO23 L
 │ gb_apu_take() -> scale     │  blocks while    │ = 1,536 samples = 47 ms  │ ─────────────> GPIO22 R
 │ i2s_channel_write(...)     │  all are full    └──────────────────────────┘
 │ offer_frame() -> lcd task  │
 └────────────────────────────┘
```

- **Buffer:** 6 DMA descriptors of 256 stereo samples (6 KB of internal RAM): 47 ms.
- **Latency:** a sample written now is heard after the samples queued before it: at most the buffer (47 ms) plus the
  frame being computed (up to 16.7 ms); in steady state the queue is full, so about 47 ms. The LCD path is one to two
  frames behind as well, so picture and sound stay within about two frames of each other.
- **Underrun** (a frame computed slower than real time, the help page's pause, a long console command): the driver's
  `auto_clear` plays zeros (silence) instead of repeating stale buffers.
- **Turbo and `run`** (unpaced benchmarks): the write uses a zero timeout and drops what does not fit, so they stay
  unpaced and still pay the copy.
- **Volume:** samples are -480..480 a side; the driver multiplies by `4 x volume` (volume 0-16; 16 gives +-30,720,
  close to full scale; default 8). Clipping cannot occur. Scaling happens after the sample hash (§9).

### 7.4 Controls

- Console: `sound on|off` (on: `mute = 0`, I2S enabled, audio pacing; off: `mute = 1`, I2S disabled, timer pacing),
  `volume N` (0-16), `sound tone [HZ] [MS]`, `sound clear` (restarts the statistics), `sound` alone prints a
  `#SOUND {...}` line: on, volume, samples accepted and dropped, DMA buffers sent, the measured `played_hz`,
  underruns, the longest blocking write.
- Key: **F10** (code 0x90 in the PicoCalc keyboard firmware, `keyboard.h:59`) toggles sound.
- Status bar: the bottom bar's right side shows `SND 8` (on, volume 8) or `SND OFF`, where the LCD rate was (26
  columns hold no more); the LCD rate moved to the help page (F9), which also lists F10.
- With `sound hash on`, `run` prints `#SND frame hash chained-hash n` beside each `#HASH`: the frame's own sample hash
  and the hash of every sample so far, so that a print every 50 frames still covers every sample. The host prints the
  same per frame with `--sound-hash` (`{"sframe":F,"shash":H,"scum":C,"n":N}`).

## 8. CPU cost

| Item | Estimate | Basis |
|---|---|---|
| making samples (stage 4) | ~13,500 RV32 instructions per frame on the book's tune | §14.5; our games are lighter (1-2 channels most of the time) |
| a sound write | a call, a catch-up of the unit, a switch | ~0.8-2.3 writes per frame (§5.2) |
| scaling and the I2S copy | 549 samples x ~4 instructions + a 2.2 KB copy | driver |
| mute (sound off) | the channels' clocks only, per write and per frame | `clocks_to` x 4 |

At the P4's 360 MHz this is on the order of 50-100 us per 16.7 ms frame, under 1% of core 1. The board measures it:
`tools/gbrv.py bench` with sound on and with sound off, same games, same input, `us_per_frame` compared.

## 9. Verification plan

| # | Check | How | Pass |
|---|---|---|---|
| V1 | the fork equals the book's JS unit on the access streams of our three ROMs | `FullMachine(rom, { apu: true })` runs each ROM for many frames with a key script; a node script records every access the JS unit sees (write, DIV write, NR52 read, frame end with T) and every frame's samples; a C replayer feeds the same accesses to `runtime/gb_apu.c` (stage 4, and 1-3) | every sample and every NR52 value identical |
| V2 | our runtime feeds the unit correctly | the host writes the same kind of trace from our runtime (with our first-step time); a node replayer feeds it to `lib/gb/apu.js` | every sample identical to the host's |
| V3 | rebasing is exact | the host built with `-DGB_APU_REBASE=(1u<<20)` | per-frame sample hashes identical to the default build |
| V4 | mute keeps the state | frame hash lists with `--sound off` and `--sound on` | identical |
| V5 | the GBRV-004 gate | `make cpu-test`; `tools/recompile-game.sh GAME` (lockstep 0, equivalence identical); GBRV-002 `scripts/19-hash-lists.sh check build/hir/ref`; `ours`/`oursc` with GBRV-004 scripts 15-16 | all identical, or §5.3's re-baselining |
| V6 | every engine makes the same samples | per-frame sample hashes: interpreter, gcc regions, `ours`, `oursc` | identical |
| V7 | board equals host | `run` with sound on prints `#SND` lines; compared with the host's `--sound-hash` | identical |
| V8 | board cost | `tools/gbrv.py bench`, sound on vs off | measured, recorded |
| V9 | real sound | the user listens (we cannot) | §13's steps |

The traces are text, one access per line (`P first_seq`, `W T addr v`, `D T`, `R T addr v`, `F T n`), with T as an
unwrapped 64-bit count, so either side can write and either side can replay.

## 10. Risks and open questions

| Risk | Effect | Mitigation |
|---|---|---|
| Frame hashes change (NR52 bits, power-off) | all references invalid | §5.3: regenerate with the interpreter, re-check every engine, host and board, record the first changed frame |
| GPIO22/23 wrong, ALDO4 (buffer power) off, or a different mainboard revision | silence | a tone test first (`sound tone`), then a game; the user listens |
| APLL rate not exact, or APLL busy | game speed off by the rate error (audio pacing) | log the driver's real rate; measure samples per second; fall back to XTAL is impossible at 32,768 Hz, so the fallback is SDM or a 48 kHz rate with resampling |
| PDM noise or whine through the 7.2 kHz filter | hiss | the DAC slot defaults (dither, HPF); lower volume; PDM at 4.19 MHz is far above the filter |
| Audio pacing blocks the emu task | console commands wait up to a frame | commands are taken between frames anyway |
| Underruns in interpreter mode on heavy scenes | gaps | measured; with compiled code frames take well under 16.7 ms |
| Internal RAM | 6 KB DMA buffers, ~4.4 KB more in `gb_t` | ~164 KB internal heap free today |
| `gb_t` layout change | `ours` modules fail their static asserts until regenerated | regenerated by their scripts; noted for the merge |
| The book's model omits obscure behaviour (zombie mode, wave RAM conflicts, the HPF) | small differences from a real DMG | accepted, as in the book; the reference is the book's unit |

## 11. Task list

1. Fork `lib/apu/apu.c` into `runtime/gb_apu.{c,h}` with a provenance header; state in a struct; base and rebase;
   first-step parameter; overflow without trap; mute.
2. V1: node trace writer on `FullMachine`, C replayer, three ROMs.
3. Hooks in `gb_core.c` (read, write, DIV, reset) and `gb_run.c` (frame end); remove `g->apu[]`.
4. Host: `--sound on|off`, `--wav FILE`, `--sound-hash`, `--sound-trace FILE`; V2-V4.
5. V5-V6: the gate, all engines; re-baseline if needed (§5.3).
6. Firmware: `sound.c` (I2S PDM), pacing, `sound`/`volume` commands, F10, status bar, `#SND` lines, tone test.
7. Board: flash, tone, V7, V8 (bench on and off).
8. Results (§13), upload, report with listening steps.

## 12. Reference

### 12.1 API (`runtime/gb_apu.h`)

```c
void            gb_apu_reset(gb_apu *a, uint32_t first_seq);              /* power-up; first sequencer step's T */
uint8_t         gb_apu_read(gb_apu *a, uint32_t cyc, uint16_t addr);      /* FF10-FF3F */
void            gb_apu_write(gb_apu *a, uint32_t cyc, uint16_t addr, uint8_t v);
void            gb_apu_div(gb_apu *a, uint32_t cyc);                      /* DIV written at cyc */
void            gb_apu_run(gb_apu *a, uint32_t cyc);                      /* every sample before cyc */
const uint32_t *gb_apu_take(gb_apu *a, uint32_t *n);                      /* the samples since the last take */
uint32_t        gb_apu_hash(const uint32_t *s, uint32_t n);               /* FNV-1a of the samples' bytes */
```

`cyc` is always the runtime's time (`g->cyc` at the access).

### 12.2 Files

| Path | What |
|---|---|
| `imports/one-machine-many-targets/book/chapters/14-sound.md` | the chapter |
| `imports/.../book/lib/apu/apu.c`, `lib/gb/apu.js`, `lib/gb/full.js`, `tools/apu/samples.js` | the book's units and checks |
| `runtime/gb_apu.c`, `runtime/gb_apu.h` | the fork |
| `runtime/gb_core.c`, `runtime/gb_run.c`, `runtime/gb.h` | the hooks |
| `host/main.c` | sound options |
| `firmware/main/sound.c`, `sound.h`, `app_main.c`, `kbd.c` | the driver, commands, key, bar |
| `ttmp/2026/12/04/GBRV-005--*/scripts/` | V1-V8 scripts |

### 12.3 Commands

| Command | Purpose |
|---|---|
| `build/host/gbrv-host ROM --frames N --wav out.wav` | listen on the PC |
| `... --sound-hash` | per-frame sample hashes |
| GBRV-005 `scripts/` (see the diary) | V1-V4, V6 |
| `python3 -I tools/gbrv.py cmd "sound on"`, `"volume 10"` | board |
| `python3 -I tools/gbrv.py bench` | board cost |

## 13. Results

All numbers below were measured in this ticket; the commands are in the diary (`log/02-diary-sound.md`) and the
scripts in `scripts/`.

### 13.1 The fork equals the book's unit

| Check | Input | Result |
|---|---|---|
| V1: fork vs `lib/gb/apu.js` on FullMachine's streams (`scripts/03-v1-fork-vs-js.sh 10000`) | 10,000 frames per game | SML 5,505,462 samples, 7,650 writes; Metroid II 5,496,186 samples, 13,151 writes, 280 reads; SML2 5,567,952 samples, 21,769 writes: **identical**, for stages 1, 2, 3, 4 and stage 4 rebasing every 2^20 T-cycles; a muted twin kept the same state at every frame end |
| V2: our runtime's streams through the JS unit (`scripts/04-apu-replay.js`) | 8,000 frames per game | SML 4,387,619 samples; Metroid II 4,388,512 samples, 214 reads; SML2 4,387,060 samples: **identical** |

### 13.2 Frame hashes and engines

| Check | Result |
|---|---|
| `make cpu-test` | PASS |
| `tools/recompile-game.sh` x3 | lockstep 0 failures (163,512 / 182,408 / 238,730 blocks); equivalence IDENTICAL over 8,000 frames |
| GBRV-002 `19-hash-lists.sh check build/hir/ref` | all six lists identical (no re-baselining) |
| interpreter, `--sound on` and `--sound off`, against the reference lists | identical, all three games |
| GBRV-004 Stage 0 (`ours` host build, scripts 15-16) | compiled and interp identical over 8,000 frames, lockstep 0 failures (modules regenerated for the new `gb_t`) |
| V6, per-frame sample hashes, 8,000 frames (`scripts/05-v6-engines-sound.sh`) | gcc regions and `oursc` = interpreter on all three games; the book's Host IR as C (`bookc` on the host) = interpreter on SML |
| V7, board = host (`scripts/06-board-sound.py check`) | 3,000 frames, every 50th: frame hashes and chained sample hashes identical for SML, Metroid II, SML2 (compiled) and SML2 (interpreted); 1.64 M samples each |

Why nothing changed: no game reads NR52 in 8,000 frames of the standard input, no game writes DIV, and Metroid II's
214 reads of NR51 return what it wrote while the unit was on.

### 13.3 The P4 output

- The driver starts: `I2S0 PDM TX: 32768 Hz from the APLL, L GPIO23 R GPIO22, 6 x 256 samples`.
- Measured rate: `played_hz` **32,768.0** (DMA buffers finished per second, 10 s and 20 s windows); in 20 s of paced
  SML play, 0 underruns, 0 dropped samples, longest blocking write 22.8 ms; the game runs at **59.73** frames a
  second paced by the audio clock; core 1 load 3.9%.
- The rest of the analog path (pins -> buffer -> filter -> amplifiers -> speakers) cannot be observed from the
  console: the user must listen (§13.6).

### 13.4 Cost

Board, `scripts/06-board-sound.py bench`, 3,000 unpaced frames, us per frame (sound off -> on); frames identical in
every pair:

| Game | renderer none, compiled | none, interp | pie, compiled | pie, interp | share of a 16.74 ms frame |
|---|---|---|---|---|---|
| Metroid II | 227.5 -> 286.0 | 853.1 -> 912.4 | 671.5 -> 731.4 | 1298.8 -> 1359.4 | +0.35% |
| SML | 202.4 -> 280.3 | 644.3 -> 724.0 | 557.4 -> 636.4 | 998.4 -> 1078.8 | +0.47% |
| SML2 | 270.2 -> 389.1 | 1071.8 -> 1192.3 | 629.2 -> 749.4 | 1429.8 -> 1550.3 | +0.72% |

Sound costs **58-121 us a frame**, independent of the engine and the renderer: the unit's samples, the volume
scaling and the copy to the DMA.

Host, x86 instructions per frame (cachegrind, GBRV-002 `03-instr-count.sh GAME 3000 --renderer none`):

| Game | before (220b0dc) | `--sound off` (mute) | `--sound on` |
|---|---|---|---|
| SML | 42,052 | 47,804 (+5,752) | 70,265 (+28,213) |
| Metroid II | 58,300 | 61,261 (+2,961) | 73,710 (+15,410) |
| SML2 | 84,839 | 88,511 (+3,672) | 122,866 (+38,027) |

The games cost more than the book's tune (13,544 RV32 instructions a frame) because their noise channel often runs
with a period shorter than a sample: stage 4 then adds it a sample at a time (`each()`; the hottest line in SML is
the jump-table lookup `x4 = JUMP_LO[...] ^ JUMP_HI[...]`), and with the sound muted `clocks_to` still clocks the
LFSR 14 clocks per step. **For anyone comparing host instruction counts across this change** (GBRV-004 Track A/B):
counts made after it include the unit; compare like with like (`--sound off` on both sides is still +3-6k a frame
against a pre-sound binary).

### 13.5 What went wrong

- A `tools/gbrv.py reset` (EN pulse) taken to read the boot log, while the firmware was polling the keyboard,
  wedged the keyboard controller (as GBRV-001 recorded); the PicoCalc needs a power cycle. `gbrv.py reset` should send
  `hold` first.
- The fork needed one robustness change found by V1 (`unit_time`: a time behind the unit is "now"), and the host's
  per-frame hash had to be made optional (it cost as much as the samples).

### 13.6 Listening (the user)

We cannot hear the speaker. After a power cycle (which also clears the wedged keyboard): the status bar shows
`SND 8`; `python3 -I tools/gbrv.py cmd "sound tone 440 2000"` should give a 2-second A4 square wave on both speakers;
then the games' music; F10 toggles; `volume 0-16`; headphones in the jack should silence the speakers (the keyboard
controller does that). The PC alternative: `build/host/gbrv-host ROM --frames 2400 --keys K --wav out.wav`.
