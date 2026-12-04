---
Title: 'Game Boy games as apps on ds-js-os: app model, lifecycle, resources, options and a phased plan'
Ticket: GBRV-009
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: abs:///home/manuel/code/wesen/2026-10-20--ds-js-os/apps/js/picocalc/system/compositor.js
      Note: Focus/blur, key routing (up dropped, F1 home), the gallery's full-screen path the games follow
    - Path: abs:///home/manuel/code/wesen/2026-10-20--ds-js-os/firmware/nucleus/kernel_supervision.c
      Note: 'World boot, crash backoff, stop, restart, spawn: the lifecycle (section 4)'
    - Path: abs:///home/manuel/code/wesen/2026-10-20--ds-js-os/firmware/port/esp32p4/main/bus_p4.c
      Note: The SPI and I2C workers on core 0 the games must share (never re-init the buses)
    - Path: abs:///home/manuel/code/wesen/2026-10-20--ds-js-os/firmware/port/esp32p4/main/candela_gallery_p4.c
      Note: 'Precedent: a firmware renderer task feeding the compositor, paused when not on screen'
    - Path: abs:///home/manuel/code/wesen/2026-10-20--ds-js-os/firmware/sdk/nw.h
      Note: 'The native world API: what a C world can and cannot do (no pixels, no audio)'
    - Path: repo://firmware/main/sound.c
      Note: Our I2S0 PDM driver on GPIO23/22, added to ds-js-os (it has no audio)
    - Path: repo://runtime/gb.h
      Note: Our runtime's API and gb_t, which moves to PSRAM inside ds-js-os
ExternalSources: []
Summary: How ds-js-os (picocalc-os-p4) defines, lists, launches and closes apps; what its services can and cannot do while not in front; its flash, RAM and core budget; five ways to run our three games inside it, compared with measured numbers; the recommendation (our runtime as firmware C, games and compiled code as files in /files) and a phased plan, with the questions only the board can answer.
LastUpdated: 2026-12-04T17:27:01.471615736-05:00
WhatFor: Deciding how our Game Boy games become launcher tiles on the operating system the PicoCalc shipped with
WhenToUse: Before any work that puts our runtime or games into ds-js-os; when reviewing GBRV-006's image format for use outside our firmware
---

# Game Boy games as apps on ds-js-os

This document is written for someone new to both code bases. It explains how ds-js-os (the PicoCalc's own operating
system, `picocalc-os-p4`) runs apps, answers whether its services can be stopped and started while they are not on
screen, measures what room it leaves for our games, compares five ways to put the games in, and recommends one with a
phased plan.

Two repositories are involved:

- **ds-js-os:** `/home/manuel/code/wesen/2026-10-20--ds-js-os`. Paths below that start with `firmware/`, `apps/` or
  `ttmp/PICOCALC-...` are in this repository. This research did not change it.
- **gb-riscv32** (this repository): `runtime/`, `firmware/main/`, and the GBRV tickets. Paths that start with
  `runtime/`, `firmware/main/` or `GBRV-` are here.

## 1. The answer in one page

**Can services be stopped and started when they are not open in the UI?** Not system ones.

- Every world in the boot manifest starts at boot and runs until the board is switched off. This covers drivers,
  services and apps alike.
- No operation stops a system world on purpose:
  - `sys.stop` stops only apps loaded from storage;
  - `sys.fault` kills a world, and the supervisor restarts it 100 ms later;
  - only five crashes in ten seconds leave a world stopped.
- Apps loaded from storage (`u-NAME`) can be started and stopped by the Loader. Stopping one frees its heap, handles
  and timers.
- An app that leaves the screen is not paused. It receives a `blur` message, the compositor stops drawing it, and its
  heap, state and timers stay alive. On the PicoCalc's JavaScript binding a world cannot even switch off its own
  timers. Idling is each app's own job.
- Firmware C workers (the Candela gallery's renderer, the cache writer) are FreeRTOS tasks that pause themselves.

**Can a full-screen app own the display, keyboard, audio and both cores while open?** No such mechanism exists, and
the games do not need one:

- **Display.** Nothing owns the display except the compositor (the framebuffer) and the display driver (SPI2). But the
  compositor already lets one firmware renderer, the Candela gallery, fill the whole screen.
- **Keyboard.** The keyboard is shared through one I2C worker. A world with the `keys.raw` claim hears every key event,
  key releases included.
- **Audio.** ds-js-os has no audio at all, so ours would be the only user.
- **Cores.** A whole Game Boy frame takes 3.8-5.5% of one core on our firmware, and about 6-10% if interpreted. The
  games need a share of one core, not both cores.

**Room.**

- **Flash.** The shipped ds-js-os image is 6,752,320 bytes, which leaves 1,636,288 bytes (1.56 MiB) in the 8 MiB
  factory partition.
  - Our runtime is about 70 KB: it fits.
  - Three games' compiled code and ROMs (2.7-3.2 MB) do not fit.
  - Code linked into ds-js-os would run from flash. There, GBRV-002 measured compiled regions slower than the
    interpreter.
- **RAM.** The internal heap has about 70 KB free, so our `gb_t` (over 100 KB) must move to PSRAM. PSRAM has 17-26 MB
  free.
- **Background load.** The JavaScript lane is 8-20% busy in the background. Most of that is the keyboard driver's
  polling (8.4%).

**Recommendation: option (b), "the runtime in the firmware, the games as files".**

- Our portable runtime becomes C inside ds-js-os's firmware, as a build option, the way the Candela gallery is built in.
- Each game is a launcher tile: a small JavaScript world in the boot manifest.
- ROMs and compiled code images (GBRV-006's format, made relocatable) live in `/files` and are loaded into PSRAM when
  the tile opens. ds-js-os's PSRAM heap is executable.
- The emulator runs as a firmware task on core 1, above the JavaScript lane, and pauses on `blur`.
- Frames go through the compositor at first, as the gallery's do, and later straight to the SPI worker.
- Sound is our I2S PDM driver, added to their firmware.
- Phase 1 runs the games interpreted, which is already full speed. Compiled images come in phase 3.

**Phases.**

| Phase | Where | What |
|---|---|---|
| 0 | our repository and firmware | measure the ds-js-os conditions |
| 1 | ds-js-os | one game interpreted, through the compositor |
| 2 | ds-js-os | sound, pause and resume, save games, three tiles |
| 3 | ds-js-os | compiled images from `/files` |
| 4 | ds-js-os | a direct display path at 60 MHz |
| 5 (optional) | ds-js-os | the on-device compiler, and the SD card |

Section 9 lists the questions only the board can answer. Section 10 lists the decisions that are the user's.

## 2. The two systems at a glance

### 2.1 ds-js-os

ds-js-os is a JavaScript operating system:

- **Worlds.** Every driver, service and app is a *world*: its own QuickJS runtime, heap limit and turn budget.
- **The nucleus.** A C nucleus runs the worlds on one *lane* (one at a time). It delivers their messages, hands out
  hardware as *handles* checked against the claims the manifest gives each world, and restarts worlds that crash.
- **Its own words.**
  - A *turn* is one message handled to completion.
  - A *claim* is a right the manifest gives a world, such as `i2c0:0x1f` or `keys.raw`.
  - The *lane* is the single kernel task that runs every JavaScript world.
  - These are explained in `firmware/README.md` ("The virtual clock", "Turns, effects and supervision", "Hardware as
    handles").

```
 core 1                                                core 0
 +---------------------------------------------+      +--------------------------------------+
 | kernel task (priority 5, 80 KB stack)       |      | bus_i2c0 worker (p6)  STM32 at 0x1F  |
 |   the lane: one world turn at a time        |      | bus_spi2 worker (p6)  ST7365P panel  |
 |   drivers (prio 3) > services (2) > apps (1)|      | console (p3), agent-net (p3),        |
 |                                             |      | shot (p2), compile tasks (p1-2)      |
 |  keyboard.js --keys--> compositor.js        |      +--------------------------------------+
 |      ^ i2c reads          | key to focused app             ^ queued transfers
 |  power.js                 v                                 |
 |  apps publish ui trees -> compositor draws focused app -> display.js flush rects (SPI2 40 MHz)
 | fs worker (p4), tcache writer (p3), gallery renderer (p1), painter build: below the kernel
 +---------------------------------------------+
```

The task layout is in `firmware/port/esp32p4/main/main_p4.c:299-302` (console, shot, kernel), `bus_p4.c:312-313` (bus
workers), `fs_p4.c:66` (fs worker), `typed_cache_p4.c:189,255` (cache writer) and `candela_gallery_p4.c:57,450`
(gallery renderer).

Its image runs from flash. It does not set `CONFIG_SPIRAM_XIP_FROM_PSRAM`, and its L2 cache is the default 128 KB
(`firmware/port/esp32p4/sdkconfig.defaults`, `sdkconfig.smooth-chess`). Its world heaps and framebuffers live in PSRAM.

### 2.2 Our firmware

Our firmware (`firmware/main/app_main.c:1-40`) is one program with fixed tasks:

| Task | Core | Priority | What it does |
|---|---|---|---|
| `emu` | 1 | 5 | runs the Game Boy |
| `snd` | 0 | 6 | sound synthesis and the I2S driver (`snd0.c`, GBRV-008) |
| `kbd` | 0 | 5 | polls the keyboard |
| `lcd` | 0 | 4 | draws the newest finished frame, 2x, through its own `spi_master` at 60 MHz |
| `console` | 0 | 3 | reads commands from UART0 |

The image runs from PSRAM (`CONFIG_SPIRAM_XIP_FROM_PSRAM=y`) with a 256 KB L2 cache (`firmware/sdkconfig.defaults`).
The machine state `gb_t` (`runtime/gb.h:85-170`; 107,776 bytes at GBRV-001, more since the sound unit was added) lives
in internal SRAM.

Both firmwares have the same partition table (`firmware/partitions.csv`, identical to ds-js-os's):

```
nvs        0x009000   24 KB
phy_init   0x00f000    4 KB
factory    0x010000    8 MB      <- ds-js-os (6,752,320 B) or ours (3.9-7.1 MB), never both
agentstore 0x810000  128 KB
files      0x830000  0x7D0000    FAT with wear levelling, mounted at /files; ends at 16 MiB
(16-32 MiB unused: ESP-IDF 5.4.2 cannot access flash beyond 16 MB on this board)
```

The last line comes from `ttmp/PICOCALC-FS/design-doc/01-*.md:138`: "Detected flash size > 16 MB, but access beyond
16 MB is not supported".

## 3. Question 1: the app model

### 3.1 How an app is defined

An app is a world of kind `app`, written against the prelude (`apps/js/picocalc/prelude.js`; the API is summarized in
`firmware/README.md`, "The world API"):

```js
app("snake")
  .title("Snake").key("s").about("A game on a 22 x 18 grid.")    // launcher text and shortcut letter
  .icon([["fill", 2, 20, 26, 6], ...])                           // at most 32 drawing ops in a 40 x 30 box
  .state({ score: 0 })                                           // kept until the world restarts
  .needs("keys")                                                 // channels it hears (keys needs the keys.raw claim)
  .on("focus", (s) => ...).on("blur", (s) => ...)                // sent by the compositor
  .on("key", (s, k) => ...)                                      // keys for the app in front: down and hold only
  .every(110, (s) => ...)                                        // timers
  .screen((s) => ui.col(...))                                    // a tree of ui nodes, never pixels
  .hints("←→↑↓ steer");
```

The boot manifest (`apps/js/picocalc/system.json`) lists the worlds with their file, claims, turn budget (`budget_ms`)
and heap limit (`mem_kb`). The firmware bundles the JavaScript tree (`port/esp32p4/main/bundle_js.cmake`). Typed apps
replace or append manifest entries at build time (`port/esp32p4/README.md`, "Typed apps"; `cmake/typed-apps.cmake:48-55`
appends the Candela worlds).

### 3.2 How apps are listed, launched and closed

**Listing.** The launcher (`apps/js/picocalc/apps/launcher.js`) has no list of its own. It reads
`sys.worlds("name,kind,title,state,user,icon,about,key")` and shows every world of kind `app`:
- the manifest's apps first, in manifest order, then apps from storage (`launcher.js:35-56`);
- it re-reads the list every 2 s and on `focus` (`launcher.js:60-64,84`);
- the title, icon, description and letter are what the world declared when it started.

**Launching.** Enter on a tile, or the tile's letter, sends `open {app}` to the compositor (`launcher.js:92-95`). The
compositor's `focus()` sends `blur` to the old app and `focus` to the new one, and redraws
(`system/compositor.js:527-533`). Only system worlds may send `open`; apps from storage may not (`compositor.js:608-610`).

**Closing.** There is no close. F1 brings the launcher to the front (`compositor.js:590`): the app gets `blur` and keeps
running. A world stops only when it crashes, or when it is an app from storage and the Loader stops it (section 4).

**Keys.** The keyboard driver polls the STM32 every 20 ms (`drivers/keyboard.js:73-92`) and publishes every event on
the `keys` channel with `state` set to `down`, `hold` or `up`. The compositor:
- drops `up` (`compositor.js:589`);
- keeps F1 and the power key for itself;
- sends the rest to the focused app as `key` messages (`compositor.js:606`).

A world that needs key releases, as a game does, must hold the `keys.raw` claim and hear `keys` itself. The Keys app
does exactly this and ignores events while it is not focused (`apps/keys.js:2-16`).

**The screen.** Apps never draw. They publish ui trees, and the compositor lays out the focused app's tree between a
22-pixel status bar and an 18-pixel hint bar (`compositor.js:5,437-495`). Three apps get special treatment, where
firmware C fills the compositor's framebuffer:

- **The Candela gallery** draws the whole 320 x 320 screen without bars. The compositor calls
  `fb.raytrace(skip, 0, 0, 0, 1000)` (`compositor.js:435,448`). This is the host operation `gfx.raytrace`, which only
  the compositor may call (`firmware/nucleus/vm_ops.c:354-361,421`; `prelude.js:72`). It copies the newest frame of the
  gallery's renderer task into the back buffer (`nucleus/gfx.c:45-70`; `port/esp32p4/main/candela_gallery_p4.c:1-25`).
- **The ray tracer** draws through the same operation.
- **Chess's 3D painter** draws through `fb.paintView`.

The gallery is the precedent this design follows.

### 3.3 What a native (C) component can do, and how one is added

There are three kinds of native code, with different powers:

1. **Native worlds** (`firmware/sdk/nw.h`). A module defines `nw_init` and `nw_on_event` and gets:
   - messages, asks, channels, timers (`nw_every`, `nw_timer`), the world's store, file handles;
   - I2C through claims;
   - launcher declarations (`nw_kind("app")`, `nw_title`, `nw_icon`, `nw_about`, `nw_key`, `nw.h:59-73`);
   - a screen given as a ui tree in JSON of at most 16 KB (`nw_screen`, `nw.h:54-57`).

   It gets no pixels, no SPI, no audio and no tasks. There are three engines:
   - a host process (on Linux only);
   - WebAssembly in WAMR's fast interpreter (host and device; also from storage through the Loader);
   - machine code: ELF modules that Espressif's `elf_loader` loads into PSRAM (`optional/native_elf/native_elf_p4.c:1-17`).

   ELF modules link only to a C-library subset and soft-float helpers, "nothing of ESP-IDF" (`native_elf_p4.c:7-9`).
   They come only from the firmware's manifest (`system.elf.json`), never from storage (`kernel_supervision.c:171-173`).
2. **Firmware C with a host operation**, as the gallery does:
   - a portable core (`nucleus/candela_gallery.c`);
   - a device side with its own FreeRTOS task (`port/esp32p4/main/candela_gallery_p4.c`);
   - a host operation that the compositor calls (`vm_ops.c:354-361`);
   - a JavaScript world for the tile (`apps/js/worlds/candela-gallery/gallery.js`);
   - a build switch (`PICOCALC_CANDELA_GALLERY`, `cmake/candela.cmake`).

   This code is part of the firmware. It may use ESP-IDF, tasks, any memory and any peripheral nobody else drives.
3. **Run-time machine code in an ELF slot.** Typed programs compiled on the handheld are written into reserved `.text`
   of an ELF module (`main/candela_typed_slot.S`, `mobile_painter_slot.S`), loaded by `elf_loader` into PSRAM, and
   cached in `/files/.cache/typed`. Worlds cannot name that hidden directory (`nucleus/fs.c:22-34`). The cache checks
   every entry's SHA-256 before use (`port/esp32p4/README.md`, "The compiled-module cache").

Our games need ESP-IDF (I2S, tasks, cache maintenance), full frames, and code loaded at run time. So they are of the
second kind, with the third kind's loading model:

- **To add one:**
  - a `cmake/gameboy.cmake` behind `PICOCALC_GAMEBOY`;
  - the C files in `port/esp32p4/main/` (device) and `nucleus/` (portable);
  - host operations in `vm_ops.c`;
  - manifest entries appended in `typed-apps.cmake`;
  - a profile in `profiles/`.
- **The language rule.** ds-js-os's AGENTS.md accepts C for "vendored engines" and hardware access, which covers our
  runtime. Candela's pinned `third_party/candela/PIN.json` is the model for vendoring it.

## 4. Question 2: services and lifecycle

This section answers the user's question in detail. Everything here is in `firmware/nucleus/kernel_supervision.c` and
`vm_sys.c`.

**Boot.**
- `kernel_boot` reads the manifest and adds each world (`add_world`, `kernel_supervision.c:279-300`).
- `boot_world` creates its VM, sets its lane priority from its kind (driver 3, service 2, app 1:
  `kernel_supervision.c:251`), and queues `start`.
- Worlds past `MAX_WORLDS` (32, `nucleus.h:68`) are skipped without an error (`kernel_supervision.c:281`).

**Running in the background.**
- A world that is not in front runs exactly as one that is. It gets messages, its timers fire, and it can publish.
- Only the compositor's choice of which frame to draw differs (`sys.front`, `compositor.js:527-533`).
- Snake keeps its 110 ms timer and checks a `focused` flag (`apps/snake.js:78-82`). It still used 1.53% of the lane
  while another app was in front (`ttmp/PICOCALC-CANDELA-GALLERY/design-doc/01-*.md:250`).
- On the PicoCalc's QuickJS binding (`vm_ops.c`) there is no `timer.set` operation, so a JavaScript world cannot switch
  off its timers. Other bindings can:
  - native worlds have `nw_timer` (`nw.h:82`, `native.c:385`);
  - PaperS3's MicroQuickJS has `timers.stop` (`apps/js/papers3/prelude.js:219-220`).

**Stopping and starting.**

| Operation | Who may call it | What it does |
|---|---|---|
| `sys.spawn(name, src)`, `sys.spawn(name, fileHandle)` | claim `sys.spawn` (the Loader) | starts `u-NAME` from storage: JavaScript or WebAssembly, never machine code (`vm_sys.c:113-158`, `kernel_supervision.c:171-191`) |
| `sys.stop(name)` | claim `sys.spawn` | stops a `u-` world only; "only an app from storage can be stopped this way" (`vm_sys.c:166-176`) |
| `sys.fault(name)` | claim `sys.admin` (the Faults app) | kills any world; the supervisor restarts it after 100 ms, doubling to 2 s (`kernel_supervision.c:58-100`) |
| `sys.restart(name)` | claim `sys.admin` | restarts a running or stopped world (`kernel_supervision.c:103-111`) |
| five crashes in 10 s | the supervisor | the world stays stopped until `sys.restart` (`kernel_supervision.c:81-92`) |

**What stopping frees.** `teardown` (`kernel_supervision.c:25-50`) disposes of the VM and its heap, drops the world's
handles, pending replies and retained posts, and moves to a new epoch so that stale timers miss it. A stopped world
costs its `world_t` slot and nothing else.

**Firmware workers** are the port's own tasks, and the kernel does not manage them:
- the gallery's renderer runs "only while the gallery is on screen (a paint in the last 2 s)"
  (`candela_gallery_p4.c:11-12`);
- the cache writer runs only in the kernel's idle gaps (`typed_cache_p4.c:13-16`).

**Owning hardware.**
- Claims are static, from the manifest.
- The display driver holds `spi2`; the keyboard and power drivers share `i2c0:0x1f` through one worker that keeps each
  register read (write, 2 ms, read) atomic (`bus_p4.c:1-5`).
- No operation suspends other worlds or reserves a core.

**What this means for the games.**
- The emulator should be a firmware task that the game's tile starts on `focus` and pauses on `blur`.
- The machine state stays in PSRAM, so the game resumes exactly where it was.
- The task frees its memory when the user opens another game, or after a time to be chosen.
- Nothing in the kernel needs to change for this.

## 5. Question 3: resources

### 5.1 Flash

| Item | Bytes | Source |
|---|---:|---|
| factory partition | 8,388,608 | `partitions.csv` |
| ds-js-os playable image (commit `3df1fc7`, the board's factory image) | 6,752,320 | `firmware/PLAYABLE.json`; the first 6,752,320 bytes of our backup `backups/picocalc-os-factory-0x10000.bin` hash to its digest |
| **free in the factory partition** | **1,636,288** | |
| our runtime (`gb_interp` 40,126, `ppu_span_pie` 9,931, `gb_apu` 6,226, `ppu_span` 5,970, `gb_core` 3,912, `gb_ppu` 1,730, `gb_script` 863, `gb_run` 858) | 69,616 | `scripts/01-runtime-size-from-map.py` on `build/fw/gbrv-p4.map` |
| P4 glue we would reuse (`sound.c` 1,826, `snd0.c` 2,102, the line expander from `lcd.c` 3,258) | about 7,000 | same |
| ROMs: SML, Metroid II, SML2 | 65,536; 262,144; 524,288 | |
| region text, gcc (SML, M2, SML2) | 364,742; 532,006; 885,610 | GBRV-004 design-doc/02 §9.3 |
| region text, `ours` Stage 2 (SML, M2, SML2) | 446,760; 685,426; 1,114,426 | same; jump tables add about 86 KB (M2) and 106 KB (SML2) |
| hot code covering 99% of executions (SML, M2, SML2) | 201 KB; 282 KB; 362 KB | GBRV-007 design-doc §3 |

`/files` is a FAT partition of 0x7D0000 = 8,192,000 bytes, less wear levelling. It is shared with:
- the user's notes and files;
- the compiled-module cache, which may use 4 MB and refuses to write if less than 1 MB would stay free
  (`typed_cache_p4.c:38`, `typed_cache.c:336-357`).

How much is free today is a board question (section 9).

### 5.2 RAM

| Memory | Free | Source |
|---|---|---|
| internal heap, playable, gallery running | about 70 KB (`internalFree0` 70,479-71,283) | `ttmp/PICOCALC-CANDELA-GALLERY/design-doc/01-*.md:253`; `typed_cache_p4.c:70` "about 70 KB free" |
| internal heap, 30 worlds, ELF build | 88 KB | `ttmp/PICOCALC-NATIVE/log/01-diary.md:726` |
| PSRAM | 26.35 MB (30 worlds); 17.9 MB during the Typed gallery compile, 18.95 MB after | `PICOCALC-NATIVE` diary:726; `PICOCALC-COMPILE-CACHE/reference/01-diary.md:438-439` |

Our `gb_t` (over 100 KB) does not fit in 70 KB of internal heap, next to the SPI worker's two 32 KB DMA bounce buffers
that must stay internal. So it goes to PSRAM. What that costs is phase 0's first measurement. The L2 cache cannot grow
to our 256 KB either, because it is carved out of the same internal SRAM.

A game needs in PSRAM:
- the ROM (at most 512 KB);
- the code image (0.2-1.3 MB);
- `gb_t`;
- 3 x 23,040 bytes of frames.

That is under 2 MB of 17-26 MB.

### 5.3 Cores and what competes with the emulator

| Load | Measured | Source |
|---|---|---|
| lane busy, home screen | about 8% | `ttmp/PICOCALC-P4-PORT/design-doc/01-*.md:831` |
| lane busy, gallery in front for 988 s | 19.6%: keyboard driver 8.40% (polling, I2C 29.4% busy), compositor 4.13%, Snake 1.53%, sysmon 1.12% | `PICOCALC-CANDELA-GALLERY` design-doc:250 |
| a priority-1 task on core 1 loses to other tasks and interrupts | 16.94%, 917 gaps/s, longest 35.5 ms | same, :248 |
| sharing core 1 with the kernel costs a renderer | 28-36% (17% preemption, 11-19% cache refills) | same, :246-251 |
| a flash erase or write | stops both cores' caches for tens of ms | `typed_cache_p4.c:11-15`; `fs_p4.c:8-10` |

A whole Game Boy frame on our firmware (PSRAM XIP, 256 KB L2, PIE renderer) takes:

| Mode | Metroid II | SML | SML2 | Source |
|---|---:|---:|---:|---|
| compiled (gcc regions) | 798.1 µs | 629.3 µs | 926.7 µs | GBRV-002 design-doc/01 §8.3 |
| interpreted | 1,353.4 µs | 1,034.3 µs | 1,638.5 µs | same |

That is 3.8-9.8% of a 16,742 µs frame.

The conditions inside ds-js-os differ in three ways. The measured configurations closest to them, CPU only (no
drawing), in µs per frame:

| Configuration (GBRV-002 design-doc/01 §8.2) | Metroid II | SML | SML2 |
|---|---:|---:|---:|
| interpreter, flash XIP, 128 KB L2 (the runtime linked into ds-js-os) | 933.0 | 694.8 | 1,322.0 |
| gcc regions, flash XIP, 128 KB L2 (option a) | 1,849.5 | 621.5 | 2,498.3 |
| gcc regions, PSRAM, 128 KB L2 (option b's images) | 501.9 | 310.8 | 787.7 |
| gcc regions, PSRAM, 256 KB L2 (our firmware) | 346.9 | 275.4 | 567.9 |

Drawing with PIE adds about 0.36-0.45 ms. So inside ds-js-os:
- an interpreted frame is about 1.05-1.7 ms;
- a frame with images is about 0.65-1.2 ms;
- both before the unknown costs of `gb_t` in PSRAM and of sharing core 1. The gallery's 28-36% is the only measured
  share penalty.

Even doubled, a frame stays under 21% of one core.

**Sound** adds 38-99 µs of synthesis and 20 µs of driver per frame on core 0 (GBRV-008 phase 1). On core 0 it competes
only with the bus workers (priority 6) and the console.

### 5.4 The display

The panel is the bottleneck in both firmwares. A full 2x picture (320 x 288 RGB565, 184,320 bytes) takes:

| SPI clock | One picture | Displayed frames/s with a newest-frame hand-off |
|---|---:|---:|
| 40 MHz (ds-js-os's display driver) | 37.3 ms | 26.8 |
| 60 MHz (our firmware) | 25.1 ms | 39.9 |
| 80 MHz (ghosting seen once on both firmwares) | 18.9 ms | 52.9 |

Source: GBRV-001 reference/03 §2 and R1.

Both firmwares send only changed lines. ds-js-os's path costs more than ours:
- the compositor's turn copies into a 320 x 320 back buffer and diffs 16-row bands (`nucleus/gfx.c`, `gfx_commit`);
- the display world builds four SPI jobs per rectangle (`drivers/display.js:30-48`);
- the SPI worker byte-swaps every pixel in a loop with a row/column check (`bus_p4.c:187-220`);
- SPI efficiency was measured at about 78% (`PICOCALC-P4-PORT` design-doc:830).

## 6. Question 4: the integration options

### 6.1 (a) The runtime and compiled games linked into ds-js-os's image

One firmware build per set of games, with tiles calling into linked code.

- **Flash.** gcc regions for three games plus ROMs plus the runtime come to 1,782,358 + 851,968 + 69,616 = 2.70 MB
  before tables. `ours` comes to 3.17 MB. Both exceed the 1.56 MiB free.
  - SML alone (about 0.5 MB) fits.
  - SML plus Metroid II (about 1.4 MB with tables) barely fits.
- **Speed.** Linked code runs from flash through a 128 KB L2. GBRV-002 measured exactly this case: compiled regions
  were slower than the interpreter.
  - Metroid II: 1,849.5 µs compiled against 933.0 µs interpreted.
  - SML2: 2,498.3 µs against 1,322.0 µs.
  - Turning on XIP from PSRAM in ds-js-os would copy its whole 6.4 MB image into PSRAM at boot. It would also change
    the PMP layout that `elf_loader` relies on: with XIP from PSRAM, our own firmware's PSRAM heap is read/write only
    (GBRV-004 design-doc/03 §6.1). That is a large change to their system for our benefit.
- **Verdict:** no. Only the runtime itself belongs in the image.

### 6.2 (b) The runtime in the image, games and compiled code as files

- **Flash in the image:** about 100-150 KB. That is the runtime, sound, the loader and the presenter (an estimate: 70 KB
  of runtime measured, the rest to write).
- **`/files`:** one directory per game:
  - its ROM;
  - optionally a GBRV-006 code image, loaded into PSRAM when the tile opens.

  Per game, ROM plus `ours` image is about 0.51 MB (SML), 0.95 MB (Metroid II) and 1.64 MB (SML2), plus jump tables:
  about 3.3 MB for three games. That competes with the compiled-module cache. Hot-region images (201 / 282 / 362 KB)
  bring the three to about 1.7 MB plus tables.
- **Speed.**
  - Interpreted, the runtime runs from flash, but its hot loop fits the L1 cache: 933 / 695 / 1,322 µs CPU at 128 KB
    L2, against 904 / 674 / 1,278 on our firmware.
  - Compiled images execute from PSRAM, at 501.9 / 310.8 / 787.7 µs CPU for gcc regions at 128 KB L2.
  - Either is a small share of a core.
- **Executable memory.** ds-js-os's PSRAM heap is executable. Its `elf_loader` puts module text in a plain PSRAM block
  (`managed_components/espressif__elf_loader/src/esp_elf_adapter.c:36-78`), writes it back with `esp_cache_msync`
  (`:132-140`) and calls it. So the loader needs no MMU alias, unlike our `p4jit.c:41-70`.
- **Requirement on GBRV-006.** The image must be relocatable: a heap block's address is not fixed, whereas GBRV-006
  §3.3 encodes code for a fixed `link_base`. Either jump tables and absolute words carry *base* relocations, or the code
  uses only PC-relative addressing.
- **Policy.** ds-js-os never starts machine code from storage. The one exception is its own compile cache: in a hidden
  directory, keyed and verified. Our images should follow the same rules:
  - in `/files/.gbrv/`, which no world can name;
  - written only by the firmware (a console upload, or the on-device compiler);
  - checked (magic, `abi_hash`, ROM CRC, a SHA-256 of the body) before they are mapped.

  ROMs are data. They can stay visible (`/files/gameboy/`), but the runtime must treat them as untrusted input.
- **Verdict:** yes, recommended (section 7).

### 6.3 (c) Our firmware in its own partition, booted from the launcher

A ds-js-os tile would set the boot partition to ours and restart. Ours would set it back on exit.

- **Partition table.** This needs a new table: an `otadata` partition (8 KB) and an app partition for our firmware.
  - Today ours is 3.9 MB (gcc), or 7.1 MB with `ours`.
  - With GBRV-006 images on `/files` it would be about 1-1.5 MB: runtime plus ROMs. Without ROMs in the image, about
    0.2 MB.
  - Flash above 16 MiB cannot be used, and the first 16 MiB are full. So the room must come out of `files`, which
    means a backup and restore of the user's files, or out of `factory`, which has 1.56 MiB spare.
  - ds-js-os's install flow checks the partition table's digest (`firmware/PLAYABLE.json` `partitionTable.sha256`;
    `port/esp32p4/README.md`, "The playable release"). It would refuse the new table until updated.
- **Switching.** A reboot each way:
  - ds-js-os's warm boot shows its first frame in 3.6-6.4 s (`ttmp/PICOCALC-TYPED-NEXT/reference/01-program-diary.md:467`);
  - ours copies its image into PSRAM at boot before it starts; its boot time was not measured for this document.
- **I2C.** Before each restart, the running firmware must stop polling the keyboard and let the transfer in flight
  finish. Our `kbd_hold()` (`firmware/main/kbd.h:8`) does this; ds-js-os has no such call yet. Otherwise the STM32 can
  wedge (AGENTS.md).
- **Gains.** Our firmware unchanged: 60 MHz panel, 256 KB L2, `gb_t` in internal RAM, nothing else on core 1, the
  best numbers.
- **Costs.** The partition change, a reboot to play, and no `/files` access from our firmware without a FAT driver of
  its own (ESP-IDF's would do).
- **Verdict:** possible, and the user's call because of the partition table. It is the fallback if (b) disappoints on
  the board.

### 6.4 (d) WebAssembly or JavaScript

- **WebAssembly.**
  - ds-js-os measured WAMR's fast interpreter (2.4.5, no AOT or JIT) on the P4 at 26 times slower than machine code on
    the same loop: 13,884 against 535 µs (`ttmp/PICOCALC-NATIVE/design-doc/01-*.md:1088-1096`). A turn of the Dial app
    took about 20 ms in WAMR against 1.3 ms as machine code (`PICOCALC-APPUI` diary:510).
  - Our interpreter with the portable `words` renderer (PIE has no WebAssembly form) takes 1,630-2,235 µs a whole
    frame natively. At 26 times that is 42-58 ms: 0.29-0.40 of real time.
  - Our compiled code is RV32 and has no WebAssembly form at all.
  - A native world also has no pixel or audio API (`nw.h`).
- **JavaScript.** QuickJS runs a 100,000-iteration loop in 115 ms on the P4 (`PICOCALC-P4-PORT` design-doc:824). An
  emulator in it would be slower than in WebAssembly.
- **Typed.** Typed compiled to RV32 on the device came within 1.42 times C on the ray tracer
  (`docs/typed-compiler-and-the-ray-tracer.md:304`). So a Typed port of our runtime could keep real time, but it would
  mean rewriting about 70 KB of C in a language that still lacks features, without PIE.
- **Verdict:** no, not now.

### 6.5 (e) What else

- **Interpreter first.** Without any compiled code, the interpreter runs all three games at full speed in ds-js-os
  (section 5.3). This makes phase 1 small: the runtime and ROMs only, no loader, no images. Compiled code is then an
  optimization that frees CPU and battery, not a condition for playing.
- **A direct display path.** While a game is in front, the compositor could hand the panel's body to a C presenter. The
  presenter would queue a new request kind to the existing SPI worker: Game Boy lines as shades plus a palette,
  expanded 2x into the bounce buffers, as our `lcd.c:send_lines` does. That skips the JavaScript turns, the 320 x 320
  copy and the band diff. It keeps one owner of SPI2, so no second driver ever touches the bus.
- **Not recommended:**
  - apps from storage (`u-` worlds get no claims, so they cannot hear raw keys or call our operations);
  - storing data in the unused tail of the factory partition (fragile across app flashes).

### 6.6 Comparison

| | (a) linked | (b) runtime + files | (c) own partition | (d) WASM / JS |
|---|---|---|---|---|
| flash in factory | 2.7-3.2 MB for 3 games: does not fit | about 0.1-0.15 MB | 0 (needs its own partition) | small |
| `/files` | 0 | 1.7-3.3 MB | 0 | ROMs |
| CPU per frame | worse than interpreted (flash XIP) | 0.65-1.7 ms + PSRAM/sharing costs | 0.6-0.9 ms | 42-58 ms: too slow |
| display | through ds-js-os | through ds-js-os (40 MHz), later direct | ours, 60 MHz | through ds-js-os |
| sound | ours, added | ours, added | ours | none possible |
| partition change | no | no | **yes** | no |
| time to play | instant | instant (load 0.1-1 s) | a reboot each way | instant |
| changes to ds-js-os | build option, tiles | build option, tiles, host ops, loader | a tile and a boot switch | none |
| verdict | no | **yes** | fallback, user's call | no |

## 7. Question 5: recommendation and design

### 7.1 Architecture

```
 launcher tile "Super Mario Land"            (JS world gb-sml: kind app, claims keys.raw + gameboy)
   focus  -> gameboy.open("sml"); gameboy.run(true)
   blur   -> gameboy.keys(0); gameboy.run(false)
   keys   -> held-button mask -> gameboy.keys(mask)               (only while focused; up events clear bits)
        |
        | host operations (vm_ops.c, claim "gameboy")
        v
 firmware C, nucleus/gameboy.c (portable) + port/esp32p4/main/gameboy_p4.c (device)
   loader:  /files/gameboy/<game>.gb  (ROM)  + /files/.gbrv/<crc>/<abi>.img (code, phase 3)  -> PSRAM
   emu task (core 1, priority 6, above the kernel):  gb_run_frame -> triple buffer of 160x144 shades
            pauses on run(false): blocks on a notification, uses no CPU, keeps gb_t
   snd task (core 0): snd0.c synthesis from the frame's log, sound.c I2S0 PDM GPIO23/22 at 32,768 Hz;
            paces the emu task through the DMA queue while sound is on
   frame ready -> p4_kq message -> kernel task -> "gb.frame" to the compositor (at most one outstanding)
        |
        v
 compositor.js, when a gb-* world is in front and no banner is shown:
   phase 1: fb.gameboy()  copies the newest frame 2x into rows 16-303 with two 16-row bars, commit, flush
            through display.js (40 MHz; 60 MHz if decided)
   phase 4: fb.gameboy("own")  hands the body to the C presenter, which queues REQ_SPI_GB to bus_spi2;
            on blur the compositor takes the panel back and invalidates its front buffer
```

### 7.2 How display, sound and keys plug in: their drivers or ours

| Device | ds-js-os today | Our firmware | In the integration |
|---|---|---|---|
| Panel, SPI2 (SCK 3, MOSI 2, CS 7, DC 24, RST 25) | `display.js` at 40 MHz; `bus_spi2` worker on core 0; compositor diff | `lcd.c`, own `spi_master` at 60 MHz, line diff | **Theirs.** Never call `spi_bus_initialize` again. Phase 1 uses the compositor path; phase 4 adds a request kind in `bus_p4.c` |
| Keyboard, I2C0 at 0x1F (SDA 50, SCL 49, 10 kHz) | `keyboard.js` polls every 20 ms through `bus_i2c0`; each register read is one atomic transaction | `kbd.c`, own `i2c_master`, 20 ms | **Theirs.** Never create a second I2C master on port 0 and never reset it: the STM32 wedges if a transaction is cut. Keys arrive through the `keys` channel |
| Audio, I2S0 PDM on GPIO23/22 | none (no I2S, PDM or speaker code in the port) | `sound.c`, `snd0.c` | **Ours,** added to their firmware; the channel is enabled only while a game is in front |
| Console, UART0 | ds-js-os's console (`stats`, `put`, `typed`, ...) | ours | **Theirs.** Add `gb ...` commands (status, `run N KEYS` with frame hashes, image upload) |
| Backlight, battery | `power.js` | none | **Theirs** |
| Files | FAT `/files`, fs worker (core 1, p4) | none (SD card planned in GBRV-006) | **Theirs.** ROMs and images in `/files`; saves written on pause or exit only, because a flash write stalls both cores' caches |

### 7.3 API sketch

New host operations (`firmware/nucleus/vm_ops.c`, claim `gameboy`; device side in `port_gb_*`), and the compositor
operation:

```c
// nucleus.h, port API
int   port_gb_open(const char *game, char *why, size_t n);   // starts loading (fs worker); settles a promise
void  port_gb_run(bool on);                                  // resume / pause the emu task
void  port_gb_keys(uint8_t mask);                            // GB_A, GB_B, GB_SELECT, GB_START, D-pad (runtime/gb.h)
bool  port_gb_take(const uint8_t **shades, uint16_t pal[4], uint32_t *seq);  // newest finished frame (kernel task)
char *port_gb_status_json(void);                             // {"game","engine","image","fps","emu_us","sound"}
void  port_gb_close(void);                                   // free ROM, image, gb_t
// gfx.c: the compositor's operation, as gfx_raytrace(..., 1000) is for the gallery
bool  gfx_gameboy(dmabuf_t *b);                              // draw the newest frame 2x at rows 16-303, bars above/below
```

The tile world, one file shared by the three manifest entries (`gb-sml`, `gb-metroid2`, `gb-sml2`):

```js
const GAMES = { "gb-sml": ["sml", "Super Mario Land", "1"], "gb-metroid2": ["metroid2", "Metroid II", "2"],
                "gb-sml2": ["sml2", "Super Mario Land 2", "3"] };
const [game, title, letter] = GAMES[self];
const BUTTON = { right: 1, left: 2, up: 4, down: 8, x: 16, k: 16, l: 16, z: 32, j: 32, space: 64, backspace: 64,
                 enter: 128 };                       // GB_* bits as in runtime/gb.h; letters by e.ch, lower case
app(self).title(title).key(letter).about("Game Boy, recompiled to RV32").icon([...])
  .needs("keys")                                     // raw keys (claim keys.raw): we need the "up" events
  .state({ focused: false, held: 0, seq: 0, why: "" })
  .on("focus", async (s) => {
    s.focused = true;
    try { await gameboy.open(game); gameboy.run(true); s.why = ""; } catch (e) { s.why = e.message; }
  })
  .on("blur", (s) => { s.focused = false; s.held = 0; gameboy.keys(0); gameboy.run(false); })
  .on("keys", (s, e) => {
    if (!s.focused) return;
    const b = BUTTON[e.key] || BUTTON[(e.ch || "").toLowerCase()] || 0;
    if (!b) return;
    s.held = e.state === "up" ? s.held & ~b : s.held | b;
    gameboy.keys(s.held);
  })
  .screen((s) => s.why ? ui.text(s.why, { wrap: true }) : { t: "gameboy", game })   // "gameboy" frames: compositor only
  .hints("arrows  X/K/L A  Z/J B  Enter start  Space select  F1 home");
```

The compositor, next to its gallery case (`compositor.js:448`):

```js
const isGb = (n) => n && n.t === "gameboy" && typeof n.game === "string";
// in paint():  if (s.focus.startsWith("gb-") && isGb(app && app.tree) && !s.banner) { fb.gameboy(); return; }
// a native kernel message (msg.from === null) when a new frame is ready; dirty() already coalesces draws
.on("gb.frame", (s, _, msg) => { if (msg.from === null && s.focus.startsWith("gb-")) dirty(s); })
```

The emulator task (device):

```c
static void emu_task(void *arg) {
  for (;;) {
    if (!running) { ulTaskNotifyTake(pdTRUE, portMAX_DELAY); continue; }   // paused: no CPU at all
    gb_set_keys(G, keys);
    if (gb_run_frame(G)) {                       // runtime/gb.h: runs to VBlank
      publish_shades(G->ppu.fb);                 // triple buffer, as app_main.c's tb[]
      if (!frame_posted) { frame_posted = true; post_kq(KQ_GB_FRAME); }   // cleared when the kernel takes it
    }
    if (sound_on) snd0_frame(G);                 // blocks when the I2S DMA queue is full: the audio clock paces us
    else pace_until(next_frame_us += FRAME_US);  // 16,742.706 µs
  }
}
```

The image loader (phase 3) has the same steps as GBRV-006 §3.4, but against a heap block:

```
load_image(game):
  hdr = read /files/.gbrv/<rom_crc>/<abi_hash>.img header
  refuse unless magic, version, abi_hash == GBRV_ABI_HASH, rom_crc == ROM's CRC-32, sha256(body) == hdr.sha256
  code = heap_caps_aligned_alloc(64, code_size, MALLOC_CAP_SPIRAM)          // executable in ds-js-os
  read code; for each reloc:
     BASE: *(uint32_t *)(code + off) += (uintptr_t)code                     // jump tables, absolute words
     CALL: patch auipc+jalr at off for runtime_symbol[idx]                  // a table compiled into the firmware
  esp_cache_msync(code, code_size, C2M | TYPE_DATA); invalidate the I-cache range
  G->prog = program built from the tables; on any failure: free it and run interpreted
```

### 7.4 Where the work lives

The implementation changes ds-js-os, so it happens in that repository, under its rules:

- a profile and build option;
- reproducible builds;
- host gates;
- a board study for speed claims;
- `make install-playable` only when the user wants the games in the everyday image.

Our runtime would be pinned there the way Candela is, with a `PIN.json` naming our commit. Its host simulator
(`firmware/host/`, `make shots`) can run phase 1 without the board, because our runtime is portable C. A host
`port_gb_*` would run one Game Boy frame per virtual 16.7 ms tick. Captures from the simulated panel then show the game
frame by frame.

## 8. Phased plan

| Phase | Where | Content | Acceptance |
|---|---|---|---|
| 0 | gb-riscv32, our board | Measure ds-js-os's conditions on our firmware: build variants with (1) `gb_t` in PSRAM, (2) a 128 KB L2, (3) no XIP from PSRAM (runtime from flash), (4) the panel at 40 MHz with a per-pixel byte swap. Add an embedding API to the runtime (`gbrv_embed.h`: open, run, keys, frame sink, sound sink, no globals from `app_main.c`). Make GBRV-006 images relocatable (BASE relocations). | µs per frame for each variant and game, interpreted and compiled; frame hashes unchanged |
| 1 | ds-js-os, host simulator then board | `PICOCALC_GAMEBOY` with the runtime (interpreter only), one tile (`gb-sml`), the ROM from `/files/gameboy/sml.gb`, `fb.gameboy()` in the compositor, keys through `keys.raw`, no sound | 59.7 emulated frames/s; ≥ 20 displayed frames/s while scrolling; the lane's other worlds do not overrun; `gb run N KEYS` frame hashes equal our host's; no I2C errors in `stats` |
| 2 | ds-js-os | sound (I2S0 PDM, `snd` task on core 0), pause and resume on blur and focus, save games (`.sav` written on blur or exit), three tiles | sound heard and its rate measured; resume is frame-exact; a save survives a reboot; the keyboard poll rate stays at about 49.5/s |
| 3 | ds-js-os | GBRV-006 images: hidden directory, verification, relocation, the `ours` engine, a fast console upload command (`gb recv`); fall back to the interpreter on any refusal | image-loaded frames hash equal to interpreted ones; stale and corrupt images refused; µs per frame within the phase 0 prediction |
| 4 | ds-js-os | the direct presenter (`REQ_SPI_GB` in `bus_p4.c`), the panel handed over on focus and taken back on blur, 60 MHz while a game is in front if decided | displayed frames/s against phase 1; no artefacts after leaving the game; compositor banners still show |
| 5 (optional) | ds-js-os | the on-device compiler (GBRV-004 Stage 3) as a background task writing images to `/files/.gbrv`; the SD card once its pins are known (shared with GBRV-006) | a chip-compiled image survives a reboot and loads |

Phase 0 needs no change to ds-js-os and no board session beyond ours. Phase 1 can begin in the simulator in parallel.

## 9. Open questions only the board can answer

1. **World count.** `worlds` on the playable firmware's console. The derived count is 23 manifest worlds, plus Chess
   and the gallery, plus five ELF worlds: 30 of `MAX_WORLDS` = 32. Is there room for three tiles?
2. **Free space in `/files`.** `df`, and how much the compiled-module cache holds (`typed cache`).
3. **Internal heap with a game running.** `heap` on the console (free and largest block). Is there room for the hot
   part of `gb_t` (registers, maps, the lookup cache) in internal SRAM?
4. **The cost of ds-js-os's conditions.** µs per frame with `gb_t` in PSRAM, a 128 KB L2, the runtime from flash, and
   the kernel lane on the same core. Phase 0 predicts these on our firmware; the board inside ds-js-os confirms them.
5. **The emulator above the kernel.** With the emu task at priority 6 on core 1, do any worlds overrun their turn
   budgets? Does the keyboard keep polling at about 49.5/s?
6. **Displayed frame rate** through the compositor at 40 MHz. Is 60 MHz clean on this panel under ds-js-os? Ghosting
   was seen once at 80 MHz.
7. **Flash stalls during play.** How long a `/files` write or a cache-writer piece stalls the game, and whether it is
   audible.
8. **Executable heap blocks in the playable build.** `elf_loader` proves it for its own modules; confirm it for a block
   allocated by our loader, with `esp_cache_msync`.
9. **Audio pins under ds-js-os.** I2S0 PDM on GPIO23/22, with no conflict in the Wi-Fi (ESP-Hosted SDIO) build.
10. **Key latency** from a key press, through the keyboard driver, the `keys` channel and the tile world, to
    `gb_set_keys`.
11. **Load time** of a ROM and an image from FAT on flash (up to 1.7 MB for SML2).
12. **The SD slot's P4 pins** (shared with GBRV-006). The PicoCalc's slot is wired to the Pico socket's SPI0
    (GP16-19); its P4 GPIOs through the adapter are unknown (`PICOCALC-FS` design-doc:136).

## 10. Decisions for the user

1. **Implement in ds-js-os?** Implementing option (b) means commits in the ds-js-os repository: a build option, C files,
   host operations, compositor and manifest changes. Should it go there, or into a fork of it?
2. **Machine code from storage.** Loading compiled images from `/files/.gbrv/` extends ds-js-os's "never machine code
   from storage" rule. It is done the way its compile cache already does it: hidden, written only by the firmware,
   verified.
3. **Tiles.** Three tiles need three of the two or so free world slots. The choices:
   - raise `MAX_WORLDS`;
   - drop the five test ELF worlds from the playable profile;
   - use one "Game Boy" tile with a game list.
4. **Panel clock.** Run the panel at 60 MHz while a game is in front (ds-js-os uses 40 MHz everywhere)?
5. **Option (c) instead.** Only with a partition change and a backup and restore of `/files`.
6. **The everyday image.** Should the Game Boy build become ds-js-os's playable (everyday) image once it passes their
   install health checks?

## 11. References

**ds-js-os** (`/home/manuel/code/wesen/2026-10-20--ds-js-os`):

- `AGENTS.md` (Typed first, C for vendored engines); `firmware/README.md` (worlds, lane, handles, screen, native worlds,
  device notes); `firmware/port/esp32p4/README.md` (ELF natives, Typed apps, compile cache, playable release).
- `apps/js/picocalc/system.json`; `apps/launcher.js:35-113`; `system/compositor.js:5,435-495,527-533,586-610`;
  `drivers/display.js:9,30-48`; `drivers/keyboard.js:52-92`; `apps/keys.js:2-16`; `apps/snake.js:78-82`;
  `apps/loader.js:1-20`; `apps/js/worlds/candela-gallery/gallery.js`.
- `firmware/nucleus/kernel_supervision.c:25-50,58-111,116-207,238-260,279-300`; `vm_sys.c:84-176`;
  `vm_ops.c:354-361,421`; `vm_mqjs_gfx.c:142-160`; `nucleus.h:68,312-336,358-400`; `gfx.c:45-100,319-360`;
  `fs.c:22-34`; `native.c:385`.
- `firmware/sdk/nw.h:1-103`; `firmware/port/esp32p4/optional/native_elf/native_elf_p4.c:1-17`, `system.elf.json`.
- `firmware/port/esp32p4/main/main_p4.c:230-304`; `bus_p4.c:1-5,149-226,270-316`; `fs_p4.c:8-10,66,70-98`;
  `typed_cache_p4.c:9-16,38,189,255`; `candela_gallery_p4.c:1-25,57`; `p4.h:9-15`; `candela_typed_slot.S`;
  `mobile_painter_slot.S`.
- `firmware/port/esp32p4/partitions.csv`; `sdkconfig.defaults`; `sdkconfig.smooth-chess`; `profiles/playable.env`;
  `firmware/PLAYABLE.json`.
- `firmware/port/esp32p4/managed_components/espressif__elf_loader/src/esp_elf_adapter.c:36-140`.
- Tickets (under `ttmp/`):
  - PICOCALC-P4-PORT design-doc §15.3 (:824-834);
  - PICOCALC-FS design-doc:134-138;
  - PICOCALC-NATIVE design-doc:1088-1096 and diary:724-727;
  - PICOCALC-CANDELA-GALLERY design-doc:244-253;
  - PICOCALC-COMPILE-CACHE;
  - PICOCALC-LOADER;
  - PICOCALC-AGENT design-doc:186-193;
  - PICOCALC-EDIT design-doc:302-308.

**gb-riscv32:**

- `firmware/main/app_main.c:1-40,823-834`; `lcd.c`; `kbd.c`; `kbd.h:8`; `sound.c:1-60`; `snd0.c`; `p4jit.c:1-90`;
  `firmware/sdkconfig.defaults`; `firmware/partitions.csv`.
- `runtime/gb.h:85-200`.
- GBRV-001 reference/03 (panel throughput); GBRV-002 design-doc/01 §8.2-8.3 (flash against PSRAM, L2 size, whole
  frames); GBRV-004 design-doc/02 §8-9 (region text, µs per frame) and design-doc/03 §5-6 (RAM, flash, PMP and the
  executable alias); GBRV-006 design-doc §3.3-3.5 (images, loader, storage); GBRV-007 design-doc §3 (hot code, L2 at
  128 KB); GBRV-008 (sound on core 0).
- This ticket: `scripts/01-runtime-size-from-map.py`; diary `log/01-diary-ds-js-os-apps.md`.
