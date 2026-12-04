# Making the sound

Chapter 13 compiled the whole machine except one device. The full machine of §11.11 has no sound: its sound registers read 0xFF and writes to them are lost, so a game plays as it should and is silent. This chapter adds the fourth device, the audio processing unit. It writes the unit for the full machine in JavaScript, then as C for RV32, whose cost it takes from 227 instructions a sample to 24, and last adds it to Chapter 13's compiled machine, where the CPU's whole share of the work is a log of its writes. Of the three threads of §P.3, the chapter advances observation: the CPU sees almost nothing of the sound unit, and a listener sees only its samples, so the unit is free to run late, in large steps, on the far side of a call.

## 14.1 The sound unit

The DMG's **APU**, its audio processing unit, has four channels and a mixer, programmed through 21 registers between 0xFF10 and 0xFF26 and 16 bytes of wave RAM at 0xFF30–0xFF3F ([Pan Docs, "Audio"](https://gbdev.io/pandocs/Audio.html); [gbdev wiki, "Gameboy sound hardware"](https://gbdev.gg8.se/wiki/articles/Gameboy_sound_hardware)). Each channel has a timer, which counts T-cycles and clocks the channel each time its period runs out, and a digital output from 0 to 15:

| Channel | Timer period, T-cycles | What a clock does | Output |
|---|---|---|---|
| 1 and 2, pulse | 4 (2048 − p) | moves to the next of 8 duty steps | the step's bit times the volume |
| 3, wave | 2 (2048 − p) | moves to the next of 32 samples in wave RAM | the sample, shifted right by NR32's level |
| 4, noise | 8, 16, 32, 48 … 112, shifted left by NR43's shift | shifts a 15-bit register | its bit 0, inverted, times the volume |

Here p is the 11-bit period a program writes into NRx3 and NRx4, and the duty steps are a pattern of eight bits, one of four that NRx1 selects, high for one, two, four or six of them. Writing bit 7 of NRx4 triggers a channel: it turns on, and reloads its timer, its volume, and its length if that has run out. The noise comes from a **linear-feedback shift register**, or **LFSR**: each clock shifts the register right and puts the exclusive or of its two low bits into bit 14, and in NR43's narrow mode into bit 6 as well, so that its output repeats after 127 clocks instead of 32,767.

Three slower clocks change a channel's state between its own clocks: a length counter, when NRx4 enables it, turns the channel off after 64 − n steps of 1/256 s for an n written to NRx1 (256 − n for the wave channel), an envelope moves its volume one step every n/64 s, and channel 1's sweep moves its period by a fraction of itself every n/128 s and turns the channel off when the period passes 2047. All three are steps of the **frame sequencer**, which takes a step 512 times a second, at each falling edge of DIV's bit 4: steps 0, 2, 4 and 6 clock the lengths, 2 and 6 the sweep, 7 the envelopes. DIV is the high byte of a counter of T-cycles that a write to DIV clears (`Timer` in `lib/gb/machine.js`), so a program that writes DIV moves the sequencer, and a write while bit 4 is set is a falling edge of its own.

Each channel's output goes through a **DAC**, a digital-to-analog converter, which the model writes as 2d − 15 for an output d, and as 0 when the DAC is off: when the top five bits of NRx2 are 0 (bit 7 of NR30 for the wave channel). The mixer adds the channels that NR51 sends to each side, and multiplies each side by its volume in NR50 plus 1.

`lib/gb/apu.js` is the full machine's sound unit, written from those two descriptions, and `new FullMachine(rom, { apu: true })` has one. It makes a stereo sample every 128 T-cycles, 32,768 a second, at T = 128k: the mixer's value at that instant, two integers between −480 and 480. Things that happen at the same T happen in one order, a write first, then the frame sequencer, the channels' clocks from channel 1 to 4, and the sample, so that the samples are a function of the program's writes and their times. The host plays them at its own rate; moving them there is the resampling of §2.1, and outside the guest. The model leaves out the analog high-pass filter, what Pan Docs calls obscure behaviour, and a few details of wave RAM during playback, all listed at the top of the file. The check plays single notes through it: a pulse at period 1792 repeats every 64 samples, 512 Hz, as 131,072 / (2048 − p) says, and the noise repeats after 32,767 clocks, or 127 when narrow.

The book's games make no sound. `lib/gb/tune.js` is a program written for the book that does: a routine called once a frame plays four bars on all four channels, 64 rows of six frames, a lead on channel 1 with vibrato, chords on channel 2 played as arpeggios, a bass from a triangle in wave RAM on channel 3, and drums on channel 4. Vibrato and arpeggio rewrite a pulse's period every frame, and the bass and the hi-hat are cut short by their length counters. The keys play sound effects over the tune, as a game's would: A a rising jump made by channel 1's sweep, which ends when the period overflows; B a burst of noise that lasts as long as its length counter and that the program waits out by reading NR52; SELECT moves the channels apart in stereo; START turns the unit off, which clears its registers, and on again. A screen of meters shows each channel. In 600 frames with a script of keys, the tune makes 330,467 samples from 2,843 writes, 4.7 a frame.

## 14.2 A device that never interrupts

The PPU and the timer are lazy (§2.3). Each holds the time it has reached, and the machine brings it up to date at a sync access and when the CPU passes the horizon, the earliest time at which a device could request an interrupt (§2.4). The DMG's sound unit requests no interrupt, so it has no place in the horizon, and the CPU sees it only through its registers. A read of a register returns the bits last written, with its write-only and unused bits set to 1, except for NR52's low four bits, which say which channels are on. Those change by themselves, when a length counter or the sweep turns a channel off.

So the unit can wait longer than the other devices. The full machine brings it up to date only when the program writes one of its registers or DIV, when it reads NR52, and at the end of each frame, which takes the frame's samples: about six times a frame on the tune. The check runs a second full machine whose unit is brought up to date after every step of the CPU, 181 times a frame, and the two make the same 330,467 samples. Without `{ apu: true }` the full machine is what it was, and every earlier chapter's runs are unchanged.

The rest of the chapter uses one consequence. Everything between two of the program's writes, and everything after the last write of a frame, can be computed when the host likes, in one call, by code that is not the CPU's. In §8.5's terms, an engine that does so is an observational refinement of the machine for two observers: the CPU, which reads NR52, and a listener, who hears the samples.

## 14.3 Spans of samples

`lib/apu/apu.c` is the same unit in C, compiled by clang -O2 for RV32IM. `tools/apu/samples.js` runs the tune on the full machine and gives every write, DIV write and NR52 read that the machine's unit sees to the C unit too, at the same T, on the interpreter of §P.5. At the end of each frame both make the frame's samples, and every sample and every value read must be the same. The file holds four ways to make the samples, chosen when it is compiled, and each made all 330,467 samples of the tune as the JavaScript did. The cost is the RV32 instructions the C retires, per sample made.

Stage 1 is the JavaScript loop, line for line: it finds the earliest of the next sample, the next sequencer step and each channel's next clock, does what happens then, and looks again. Most of what it finds are clocks. A pulse at 440 Hz is clocked 3,520 times a second, and the tune's hi-hat, noise with a period of 16 T-cycles, 262,144 times, eight times a sample.

Stage 2 makes the samples in spans, as the PPU draws a line in spans (§12.1). Between two writes, and between two steps of the frame sequencer, nothing changes a channel but its own timer, so the samples of a span are made by one loop, in which each channel's timer is a countdown to its next clock, compared with the sample's time. Everything else is made once per span. A channel's output takes few levels, two for a pulse, and each level is made with the DAC, NR51's routing and NR50's volume folded in; a channel that is off but whose DAC is on adds a constant, and all such channels add one constant. The two sides of a sample are added in one word, left in the low half and right in the high half, so that a level is one 32-bit number, a·gl + 65,536·a·gr for a DAC output a and the two sides' gains, and one addition puts a channel into both sides. A negative level would borrow from the high half, so the sum starts at 0x80008000, which keeps each half between 0 and 65,535; at the end, one exclusive or with 0x80008000 turns the word into two int16, left first in memory, the form a host's audio output takes.

| Stage | Instructions per sample | Code |
|---|---|---|
| 1, the reference loop | 227.23 | 3.8 KB |
| 2, spans | 61.04 | 4.5 KB |

The tune's 600 frames make 7,241 spans, twelve a frame, of which 8.6 are ended by a step of the sequencer and the rest by writes.

## 14.4 Runs

Within a span, a sample is the sum of four outputs, and an output changes far less often than a sample is taken. A pulse's output changes only twice in a duty cycle, where its high steps begin and end. The sum is therefore the same over a **run** of samples, the samples between one change of any channel's output and the next, and stage 3 stores a run's samples without looking at the channels. For each channel it keeps the time its output changes next. After a pulse's first change, its changes come alternately one run of high steps and one run of low steps apart, so the time of the next change is an addition, the change it makes to the sum is the last one negated, and an exclusive or with the exclusive or of the two run lengths turns one length into the other. The wave channel's output changes at most once a clock, as does the noise's. A loop takes the earliest change, stores the samples before it, and applies it. A channel whose timer clocks more often than every 128 T-cycles would make runs of one sample; it is left out of the runs and added afterwards, a sample at a time, as stage 2 adds every channel.

A step of the frame sequencer needs to end a span only if it changes something the span reads. Most do not: a length counter that counts down without reaching 0, an envelope between two of its volume steps, a sweep whose time has not come. Before each step, stage 3 asks whether the step will turn a channel off, move a volume or run the sweep. If not, it takes the step where the span begins and lets the span go on. Of the tune's 5,163 steps, 4,513 change nothing a span reads, and the spans fall from 7,241 to 2,755. Figure 14.1 shows a stretch of them.

<!-- fig: 14-runs -->

**Figure 14.1.** 9.5 ms of the tune, 0.91 s from its start, recorded from the full machine's sound unit: each channel's digital output at each sample, 0 to 15, and the left side of the mix. Red lines end a span: the step of the envelopes at 1 ms, which lowers channel 4's volume from 10 to 9, and the program's four writes at 5.9 ms, the vibrato's period for channel 1 and the arpeggio's for channel 2, two pairs too close together to tell apart. The dashed steps change nothing a span reads, and the span goes on through them. Ticks under the mix mark its runs; the pulses' edges and the triangle's 32 steps make most of them.

| Stage | Instructions per sample | Code |
|---|---|---|
| 3, runs | 36.71 | 6.6 KB |

The tune's runs average 4.1 samples. Of its samples, 12 percent are still made one at a time, almost all for the hi-hat.

## 14.5 The noise as linear algebra

The LFSR shifts right, so its next outputs are already in it: bit 0 now, bit 1 after one clock, and so on up to bit 14, until the first feedback bit reaches the bottom. The number of clocks until the output changes is the number of equal bits at the bottom of the register: one more than the index of the lowest set bit of x ⊕ (x ≫ 1) within its low 14 bits, or its low 6 when narrow, where bit 6 takes the feedback; if none is set, the output stands still for 14 clocks, or 6, and the bits are looked at again. Those m clocks need no loop either. The feedback bit of clock j is the exclusive or of bits j and j + 1 of the register as it is now, so m clocks shift x right by m and put the low m bits of x ⊕ (x ≫ 1) into its top m bits, and when narrow into the m bits that end at bit 6 as well. Stage 4 makes the noise's runs as long as its output stands still, instead of one clock.

The hi-hat is clocked eight times between two samples, and each sample needs those eight clocks at once. A clock is linear over GF(2), the field of two elements: each bit of the result is the exclusive or of some bits of x. So k clocks of x are k clocks of its low byte, exclusive-ored with k clocks of its high seven bits, and two tables, of 256 and 128 entries, turn k clocks into two lookups and an exclusive or. It is Sarwate's table method for cyclic redundancy checks, which are linear in the same way ([Sarwate, 1988](https://cacm.acm.org/research/computation-of-cyclic-redundancy-checks-via-table-look-up/)); random-number generators jump far ahead along the same linearity ([Haramoto et al., 2008](https://doi.org/10.1287/ijoc.1070.0251)). Stage 4 makes the two tables when k or the width changes. It uses them when the noise's period is 8, 16, 32 or 64 T-cycles, which divide 128, so that every sample needs the same number of clocks, and for other periods it jumps by m.

| Stage | Instructions per sample | Code |
|---|---|---|
| 4, the noise by linearity | 24.42 | 7.8 KB |

The noise's longer runs take the tune's runs from 80,351 to 59,349, 5.6 samples each. From the reference loop to stage 4 is a factor of 9.3, in twice the code.

## 14.6 Sound in the whole machine

Chapter 13's compiled machine drops writes to the sound registers. `machine(rom, { apu: true })` keeps them instead: a write to a sound register, or to DIV, appends an entry to a log in the image, `SND`, eight bytes holding the M-cycle and the value above the address's low byte. The CPU's code never waits for the sound unit. The log goes to the host when it is full, at 512 entries, before a sound register is read (`apu_read`, a host call that returns the value), and at the end of each frame, when the host's sound unit, stage 4 of §14.5 on the interpreter, takes it through `apu_log` and makes the frame's samples. The log lies in the region `io`, so the passes keep every store to it (§9.2). `tools/apu/machine.js` compiles the tune as §13.6's last configuration does, its code found by a training run of 400 frames with other keys, and checks each of the 600 frames against the full machine with its sound unit: the picture, the frame count, the CPU's registers and the frame's samples. All are the same.

| Instructions a frame | Silent | With sound |
|---|---|---|
| the image: the CPU, the devices, the log | 39,273 | 39,382 |
| the sound unit | | 13,544 |
| drawing, with §12.3's word renderer | 170,144 | 170,144 |

The log costs the CPU 109 instructions a frame, for 4.7 writes, and 240 bytes of code; in 600 frames the program reads NR52 16 times. The sound unit takes 6 percent of the frame, and drawing three quarters of it.

The two emulators of §12.5 make sound too, and `tools/apu/machine.js` measures them on the tune, drawing, with their sound on and off. Peanut-GB's example sound unit, minigb_apu, makes a frame's samples after the frame, from the registers as they are then, so that a write anywhere in a frame acts from the frame's start ([Peanut-GB](https://github.com/deltabeard/Peanut-GB)). gnuboy's `sound.c`, as retro-go ships it, mixes up to each write as the book's unit does, and moves every counter at every sample ([retro-go](https://github.com/ducalex/retro-go)). Both are built at 32,768 samples a second, by clang -O2 for RV32IM.

| Instructions a frame | Sound | The whole frame |
|---|---|---|
| the book's whole machine | 13,544 | 223,070 |
| Peanut-GB with minigb_apu | 108,604 | 980,564 |
| gnuboy with its `sound.c` | 72,522 | 1,222,073 |

With sound, the whole machine retires 4.4 times fewer instructions a frame than Peanut-GB and 5.5 times fewer than gnuboy, and its sound unit 8.0 and 5.4 times fewer than theirs.

## 14.7 Toward a reusable API

The chapter's code offers:

- `lib/gb/apu.js`: `new APU()`, the DMG's sound unit, with `advance(T)`, `read(a, T)`, `write(a, v, T)`, `div(T)` for a write to DIV, and `take()`, the samples made since the last take, left and right in turn; `SAMPLE` and `SEQ`, the T-cycles of a sample and of a frame-sequencer step;
- `lib/gb/full.js`: `new FullMachine(rom, { apu: true })`, the full machine with its sound unit, `m.apu`, and each frame's samples in `m.sound`;
- `lib/gb/tune.js`: `tune`, the program of §14.1, with `tune.script` and `tune.train`, its measured and training keys; `note(name)` and `periods`, its notes;
- `lib/apu/apu.c`: the sound unit in C, in four stages chosen when it is compiled, with `apu_start()`, `apu_write(T, a, v)`, `apu_div(T)`, `apu_read(T, a)`, `apu_run(T)` and `apu_log(n)`, a log of n writes as the compiled machine keeps it;
- `lib/hir/devices.js`: `machine(rom, { apu })`, the whole machine keeping a log of the writes to its sound unit, and `machineHost(rom, img, { sound })`, its host, which hands the log to a sound unit and keeps each frame's samples;
- `tools/apu/samples.js`: `capu(stage)`, a C sound unit of stage `'ref'`, `'spans'`, `'runs'` or `'noise'` on the interpreter, with the instructions it takes; `play(rom, stage, opts)`, a run of the full machine with it beside the machine's own, every sample compared; `lazy(rom, opts)`, the same machine with its unit brought up to date after every step;
- `tools/apu/machine.js`: `play(rom, opts, { apu, stage, draw, script, frames })`, the whole compiled machine with sound against the full machine, frame for frame;
- `tools/ppu/others.js`: `measure(which, rom, draw, dir, { script, frames, sound })`, Peanut-GB or gnuboy on any program, with its sound on or off.

## Key points

- The DMG's sound unit is four channels clocked by their own timers, and a frame sequencer clocked by DIV; its output, a stereo sample every 128 T-cycles, is a function of the program's writes and their times.
- It requests no interrupt and shows the CPU only NR52's four status bits, so the full machine brings it up to date at its registers, at DIV and at the end of a frame; brought up to date after every step of the CPU instead, it makes the same samples.
- Spans between writes and sequencer steps, levels with the mixer folded in, and both sides of a sample in one word take the C from 227 instructions a sample to 61.
- The sum of the channels is constant over runs of samples, and most sequencer steps change nothing a span reads; storing runs, and taking those steps without ending the span, takes it to 37.
- The noise register's next outputs are its own low bits, and k of its clocks are linear, two table lookups; that takes it to 24, about 13,500 instructions a frame.
- In the compiled machine the CPU keeps a log of its writes to the sound unit, which the host takes at the end of a frame; with sound, the whole machine is exact frame for frame and retires 4.4 to 5.5 times fewer instructions than Peanut-GB and gnuboy with theirs.

## Further reading

- [Pan Docs](https://gbdev.io/pandocs/Audio.html), the pages "Audio", "Audio Registers" and "Audio details", and the gbdev wiki's [Gameboy sound hardware](https://gbdev.gg8.se/wiki/articles/Gameboy_sound_hardware): the descriptions `lib/gb/apu.js` is written from, with the obscure behaviour it leaves out.
- Shay Green, [blip_buf](https://code.google.com/archive/p/blip-buf/), and its larger sibling Blip_Buffer: a sound chip's emulator gives the library the times at which its output changes and their amounts, and the library makes band-limited samples from them; the runs of §14.4 do the same with point samples.
- Dilip V. Sarwate, [Computation of Cyclic Redundancy Checks via Table Look-Up](https://cacm.acm.org/research/computation-of-cyclic-redundancy-checks-via-table-look-up/), Communications of the ACM 31(8), 1988: a linear shift register advanced a byte at a time through a table, the method of §14.5.
- Hiroshi Haramoto, Makoto Matsumoto, Takuji Nishimura, François Panneton and Pierre L'Ecuyer, [Efficient Jump Ahead for F2-Linear Random Number Generators](https://doi.org/10.1287/ijoc.1070.0251), INFORMS Journal on Computing 20(3), 2008: jumping a linear recurrence modulo 2 far ahead, the general case of §14.5's k clocks.
