# Drawing the picture

Chapter 11 ended with the book's games running on the compiled engine, its devices in the host. There the CPU was cheap, a few percent of the time awake, and the picture was free, since the host drew it. On a microcontroller nothing is free: the picture is 23,040 pixels sixty times a second, and drawing them is the larger part of the work. This chapter writes the full machine's PPU drawing again in C, measures it on RV32 the way the book measures everything, and takes its cost down from about fifty instructions per pixel to about five. It ends on a model of a SIMD unit like the one in ESP32-P4's cores. Of the three threads of §P.3, the chapter advances representation in the data rather than the code: a tile's row is two bytes, and the question is how many pixels one instruction can turn them into.

## 12.1 What the picture costs

The full machine's PPU (§11.11) draws pixel x of a visible line at dot 80 + x, with the registers as they are at that dot. Its devices are lazy: when something catches them up to a time T, the PPU draws every pixel whose dot has passed. So it draws each line in **spans**, one for each catch-up, and the registers are fixed within a span. A game that writes a scroll register in the middle of a line splits that line into two spans, each drawn with its own value.

`FullPPU.draw(y, p0, p1)` in `lib/gb/full.js` draws one span a pixel at a time. For each pixel it finds the background or window tile under it, reads the two bytes of the tile's row, takes one bit from each, maps the 2-bit colour through the palette, and then walks the line's sprites, the first in drawing priority with a nonzero colour deciding the pixel. `lib/ppu/span.c` holds the same loop in C, `ppu_span_ref`, and the faster renderers of this chapter beside it. Each takes the same arguments, a span of one line, and keeps the same state between spans: the window's own line counter, and the line's sprites, chosen from OAM at its first span.

`tools/ppu/spans.js` checks them. It runs the full machine and replaces its PPU's `draw` with one that first has a renderer draw the span, compiled by clang -O2 for RV32IM and run on the interpreter of §P.5, and then draws it as the machine does; every pixel must be the same. The machine's VRAM and OAM are views of the interpreter's memory, so the renderer reads exactly what the PPU reads. The cost is the RV32 instructions the renderer retires, per pixel drawn. On the book's two games, 600 frames each with the key script of §11.11, every renderer of this chapter drew every pixel as the machine did, and the per-pixel loop costs:

| Renderer | `snake` | `breakout` |
|---|---|---|
| a pixel at a time | 46.40 | 52.77 |

At sixty frames a second, 46 instructions per pixel is 64 million instructions a second for the picture. The CPU that runs these games costs 0.41 and 0.90 instructions per M-cycle (§11.11), about half a million and one million a second. The picture costs between seventy and a hundred and fifty times the program.

## 12.2 A tile row at a time

Most of the per-pixel loop is repeated work. Eight neighbouring background pixels share a tile, its address and its row's two bytes, and every pixel of a span shares the palette. `ppu_span` draws the background and the window a tile row at a time. A table, `SPREAD`, spreads a byte's eight bits to the even bits of a 16-bit word, so that `SPREAD[lo] | SPREAD[hi] << 1` holds the row's eight colours, two bits each, the leftmost pixel on top; a loop shifts them out. A four-entry palette, made once for the span, turns colours into shades. Each sprite's row is decoded once, flipped in x by reversing its two bytes, and laid over the pixels it covers in the span.

| Renderer | `snake` | `breakout` |
|---|---|---|
| a tile row at a time | 17.96 | 24.00 |

## 12.3 Four pixels to a word

RV32 moves four bytes as cheaply as one. `ppu_span_packed` makes the shades themselves four at a time. A tile row's two bit planes, taken a nibble from each, index a table of 256 words, `SHADE4`, whose four bytes are the shades of those four pixels under the current palette. Two lookups make a tile's eight shades. The table depends on the palette, and is made again, 256 words, only when the palette changes, which a game does at a fade and seldom otherwise. The background and the window are drawn whole tiles at a time into a buffer aligned to the tile grid, and the span is copied out of it at the fine scroll's offset.

`ppu_span_words` writes the frame buffer a word at a time too. Each word of the frame buffer is two of the row's shade words, shifted by the fine scroll; the stream of shade words starts a tile early, so that the frame buffer's first aligned word, which may begin before the span, begins inside it. The first and last words of a span keep the bytes that lie outside it, so that a span never changes a pixel another span drew.

The sprites change too. They are drawn last in drawing priority first, so that the first sprite with a nonzero colour at a pixel is the last to decide it, with no record of which pixels are taken. A sprite that hides behind the background needs the background's colour, not its shade; the renderer works it out again only for the pixels such a sprite covers.

| Renderer | `snake` | `breakout` |
|---|---|---|
| four pixels to a word, through a line buffer | 9.04 | 12.03 |
| four pixels to a word, straight into the frame buffer | 7.35 | 10.34 |

The two games now differ by what is not the background. In `snake`, which shows no sprites, the background costs 6.75 instructions per pixel and everything else 0.60. In `breakout` the background costs the same and the rest 3.59: the line's sprites, chosen by scanning all 40 entries of OAM at each line's first span, and drawn.

## 12.4 Sixteen pixels to a register

ESP32-P4's two cores add to RV32IMAFC a SIMD unit that Espressif calls PIE: eight 128-bit registers, each 16 bytes, 8 halfwords or 4 words, and instructions that load or store a whole register at once ([Espressif, 2024](https://developer.espressif.com/blog/2024/12/pie-introduction/)). The interpreter of §P.5 does not run PIE, and the P4's own manual did not yet document it at the time of writing. So this section measures a **model**: a SIMD unit with PIE's registers and a few operations of the kinds PIE has, each counted as one instruction, under an encoding of the book's own. With `{ vector: true }`, `tools/host/rv32-interp.js` runs it as custom-0 instructions:

| Operation | Effect |
|---|---|
| `vldl q, a`, `vldh q, a` | the low or high 8 bytes of q from memory at a |
| `vld q, a`, `vst q, a` | 16 bytes, aligned to 16 |
| `vor`, `vand`, `vxor` | bitwise, 16 lanes |
| `vcmpeq` | 0xff in each lane where the two are equal, else 0 |
| `vsplat q, x` | a byte in every lane |
| `vsar x`, `vsrc q, a, b` | set a byte shift; then 16 bytes from that offset in a followed by b |

`ppu_span_vec` draws sixteen pixels at a time, two tiles to a register. A table of 256 rows, `EXPM`, turns a byte into eight mask bytes, 0xff where its bit is set; two `vldl`/`vldh` pairs fill one register with the two tiles' low planes and another with their high planes. The shade of a pixel with bits l and h is

S0 ^ (l & A) ^ (h & B) ^ (l & h & C)

with S0 the shade of colour 0, A = S0 ^ S1, B = S0 ^ S2 and C = S0 ^ S1 ^ S2 ^ S3, made from the palette once per span and kept in four registers. Seven operations turn the two masks into sixteen shades, with no table and no compare. A `vsrc` with the fine scroll as its byte shift lines the shades up with the frame buffer, and a `vst` writes sixteen pixels. At the span's two ends a mask made from a table keeps the bytes outside it. The sprites are drawn as in §12.3.

| Renderer | `snake` | `breakout` |
|---|---|---|
| sixteen pixels to a register, modelled | 4.54 | 7.53 |

The background costs 3.87 instructions per pixel in either game, against 6.75 a word at a time. Most of what is left is not vector work: finding the two tiles and their rows, which is ordinary RV32 code, takes more instructions per block than the eleven vector operations that make its shades. On `breakout`, what is not the background now costs about as much as the background.

## 12.5 What each renderer costs

All five renderers, on the same spans:

| Renderer | `snake` | `breakout` | Instructions a second at 60 frames, `breakout` |
|---|---|---|---|
| a pixel at a time | 46.40 | 52.77 | 72.9 million |
| a tile row at a time | 17.96 | 24.00 | 33.2 million |
| four pixels to a word, through a line buffer | 9.04 | 12.03 | 16.6 million |
| four pixels to a word, straight into the frame buffer | 7.35 | 10.34 | 14.3 million |
| sixteen pixels to a register, modelled | 4.54 | 7.53 | 10.4 million |

Most of the gain is in the data, not the hardware: the tables that turn two bytes into eight colours, or four shades into one word, take the cost from about fifty to about ten instructions per pixel on any RV32 core. The modelled SIMD unit takes off another quarter to two fifths, and more of the background than of the rest.

Two emulators written for small machines draw the same games at higher cost. `tools/ppu/others.js` builds Peanut-GB ([Peanut-GB](https://github.com/deltabeard/Peanut-GB)), one header of C meant for microcontrollers, and gnuboy as retro-go ships it for ESP32 handhelds ([retro-go](https://github.com/ducalex/retro-go)), with clang -O2 for RV32IM as the book builds its own C. It runs each game for the same frames with the same keys, once drawing and once not, with sound off in both. The difference, divided by the pixels the machine drew, is the drawing's cost per pixel:

| Emulator | `snake` | `breakout` |
|---|---|---|
| Peanut-GB | 31.44 | 33.54 |
| gnuboy | 34.65 | 39.99 |

Both draw a line at a time and decode each tile's row a bit at a time, which puts them between this chapter's first renderer and its second. Peanut-GB's line callback, which a program must supply, here copies the line into a frame buffer and is counted with it. Neither is checked against the book's machine; both drew the games' title screens and play correctly.

On a 400 MHz core, sixty frames of `breakout` take about 4 percent of the core with the word renderer, or about 3 percent with the modelled SIMD unit, against 18 percent drawn a pixel at a time. These are instruction counts, not cycles on the chip: loads that miss a cache and branches that go the wrong way cost more than one cycle each, and the model counts every vector operation as one.

## 12.6 Toward a reusable API

`lib/ppu/` offers:

- `span.c`: `struct ppu`, the state a renderer keeps between spans; `ppu_frame_start(p)`, at line 0; and five renderers of one span with the same arguments, `ppu_span_ref`, `ppu_span`, `ppu_span_packed`, `ppu_span_words` and `ppu_span_vec(p, y, p0, p1)`; `PPU_OFFSETS`, where the struct's parts are, for a host;
- `tools/ppu/spans.js`: `play(rom, renderer, { frames, script })`, the full machine with a renderer drawing every span beside it, pixel for pixel, and its cost; `build()`, the renderers' image;
- `tools/ppu/others.js`: Peanut-GB and gnuboy built for RV32 and run on the book's games, drawing and not, by the drivers `run-peanut.c` and `run-gnuboy.c`, with `libc.c` and the headers of `tools/ppu/shim/` for the little of a C library they use and `gnuboy-sound.c` for gnuboy's sound, switched off;
- `tools/host/rv32-interp.js`: `{ vector: true }`, the SIMD model of §12.4.

## Key points

- A Game Boy's picture is 23,040 pixels sixty times a second, and for the book's games drawing it a pixel at a time costs seventy to a hundred and fifty times what their CPU costs.
- The full machine's lazy PPU draws each line in spans with fixed registers, and five C renderers of a span draw every pixel as the machine does.
- Tables do most of the work: two bytes into eight colours, a nibble from each plane into four shades in one word. They take the cost from about fifty to about ten RV32 instructions per pixel.
- A model of a SIMD unit with ESP32-P4's PIE registers takes the background from 6.75 to 3.87 instructions per pixel; the scalar work of finding tiles, and the sprites, then make up most of what is left.
- Two emulators for small machines draw the same games at 31 to 40 instructions per pixel.

## Further reading

- Espressif, [Introduction to the ESP32-S3 and ESP32-P4 PIE](https://developer.espressif.com/blog/2024/12/pie-introduction/), 2024: the SIMD unit the model of §12.4 follows.
- [Pan Docs](https://gbdev.io/pandocs/Rendering.html), "Rendering": the PPU's modes, its fetcher, and the timing the book's model simplifies.
- [Peanut-GB](https://github.com/deltabeard/Peanut-GB) and [retro-go](https://github.com/ducalex/retro-go): the two emulators of §12.5.
