---
Title: 'Diary: ds-js-os apps'
Ticket: GBRV-009
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: log
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ttmp/2026/12/04/GBRV-009--game-boy-games-as-apps-on-ds-js-os-picocalc-os-p4-the-app-model-services-and-our-runtime-and-compiled-games-inside-it/scripts/01-runtime-size-from-map.py
      Note: Measures our runtime's flash from a link map (69,616 bytes)
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T17:11:58.653911203-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: ds-js-os apps

This diary belongs to the subagent that researches GBRV-009: running our Game Boy games on ds-js-os
(`picocalc-os-p4`, the PicoCalc's own operating system) as apps on its main screen. It works in the git worktree
`.claude/worktrees/agent-a48104dbc75e05e34` (branch `worktree-agent-a48104dbc75e05e34`). The ds-js-os repository at
`/home/manuel/code/wesen/2026-10-20--ds-js-os` is read-only for this work: nothing is built, changed or committed
there. No board use at all (no serial port, no flashing). Steps are in chronological order.

## Step 1: Assignment received; worktree fast-forwarded; first survey of ds-js-os

The main agent handed me GBRV-009 as a research and design task. My worktree branch was at `a350de2`, without the
GBRV-009 ticket (created in `307d65a` on `main`), so I fast-forwarded it to `main` (`2ec5a77`) before anything else and
created this diary. I then read ds-js-os's top-level guides (AGENTS.md, `docs/README.md`, `firmware/README.md`,
`firmware/port/esp32p4/README.md`), its manifest, launcher and compositor, and compared its partition table, sdkconfig
and stored playable image with ours.

### Prompt Context
**User prompt (verbatim):** "a third subagent which examines how to run gameboy games on dj-js-os. showing them as
apps on the main screen. I don't even know if you acn stop / start services when they are not open in the UI. Create
a docmgr ticket and design doc and upload to remarkable when done"
**Assistant interpretation:** The main agent delegated the research: how ds-js-os defines, lists, launches and
closes apps; whether services can be stopped and started while not in the UI; the resource budget; the integration
options with numbers; a recommendation and a phased plan; a design doc in GBRV-009 and a reMarkable upload.
**Inferred user intent:** Decide whether and how the three games can become launcher tiles on the operating system
the PicoCalc shipped with, instead of a separate firmware that replaces it.
**Commit (code):** N/A (setup and reading)

### What I did
- Fast-forwarded the worktree branch to `main` (a350de2 -> 2ec5a77) so the GBRV-009 ticket files are present.
- `docmgr doc add --ticket GBRV-009 --doc-type log --title "Diary: ds-js-os apps"` -> `log/01-diary-ds-js-os-apps.md`.
- Read ds-js-os `AGENTS.md`, `docs/README.md`, `firmware/README.md` (the world model, the virtual clock, handles,
  the screen, native worlds, the device notes), `firmware/port/esp32p4/README.md` (ELF natives, Typed apps, the
  compile cache), `apps/js/picocalc/system.json`, `apps/launcher.js`, `system/compositor.js`,
  `nucleus/kernel_supervision.c`, `nucleus/vm_sys.c`, `nucleus/vm_mqjs_gfx.c`, `sdk/nw.h`,
  `port/esp32p4/optional/native_elf/native_elf_p4.c`, the slot `.S` files, `main/candela_gallery_p4.c` (head).
- Compared `firmware/port/esp32p4/partitions.csv` with ours: identical; the table ends at 0x1000000 (16 MiB) of the
  32 MiB flash.
- Compared sdkconfigs: ds-js-os has no `CONFIG_SPIRAM_XIP_FROM_PSRAM` and a 128 KB L2 cache; ours has XIP from PSRAM
  and 256 KB.
- Hashed the first 6,752,320 bytes of `backups/picocalc-os-factory-0x10000.bin` (main tree, ignored): `fb0ba3bd...a429d4`,
  the `firmware/PLAYABLE.json` app digest (commit `3df1fc7`). The board shipped with that image.

### Why
- The ticket had to exist in my worktree before I could add documents to it.
- The partition table, the XIP setting and the image size decide which integration options are possible at all.

### What worked
- The fast-forward; the factory backup matched PLAYABLE.json byte for byte, so its size is a measured number.

### What didn't work
- `cat $T/index.md` with `T=ttmp/2026/12/04/GBRV-009*` failed in zsh (`no such file or directory`): the glob is not
  expanded inside a variable assignment. Used the full directory name.
- A `cd` to the main checkout to run git was refused by the harness ("This agent is isolated in the worktree ...");
  I used `git -C <worktree>` instead. A Python heredoc that wrote this diary was refused too ("names git in a form too
  complex to verify"), because the diary text contains the word; I write the diary with the editor tools instead.

### What I learned
- Every world in the manifest starts at boot and keeps running; the launcher lists the worlds of kind `app`, Enter
  sends `open` to the compositor, F1 brings the launcher back, and the app only gets `blur`/`focus` messages.
- Apps never draw: they publish ui trees; only the compositor writes the framebuffer. The gallery, the ray tracer and
  Chess's painter are special cases where firmware C fills the compositor's framebuffer (`fb.raytrace`,
  `fb.paintView`).
- ds-js-os already runs machine code generated at run time: ELF "slots" (reserved `.text` in an ELF module that
  Espressif's `elf_loader` puts in PSRAM) filled with Typed-compiled RV32, cached as files in `/files/.cache/typed`.
- The playable image is 6,752,320 bytes; the 8 MiB factory partition has 1,636,288 bytes left.

### What was tricky to build
- N/A (reading only).

### What warrants a second pair of eyes
- The free-space figure assumes the playable image; other profiles (bench, agent) are different sizes.

### What should be done in the future
- N/A yet.

### Code review instructions
- N/A (no code).

### Technical details
- Partition table (both repositories): `nvs 0x9000 24K`, `phy_init 0xf000 4K`, `factory 0x10000 8M`,
  `agentstore 0x810000 128K`, `files 0x830000 0x7D0000`; end 0x1000000.

## Step 2: The app model, the lifecycle and the drivers, read in the code of both firmwares

I read the code paths that answer questions 1-3: how a world is booted, stopped, restarted and spawned
(`kernel_supervision.c`), which host operations can stop or start a world and with which claims (`vm_sys.c`,
`vm_mqjs_gfx.c`), the task layout of the P4 port (`main_p4.c`, `bus_p4.c`, `fs_p4.c`, `typed_cache_p4.c`,
`candela_gallery_p4.c`, `agent_p4.c`), the JS display and keyboard drivers, the SPI worker, the Candela gallery (the
one precedent of firmware C drawing full frames into the compositor), and how `elf_loader` makes PSRAM executable.
On our side I read `firmware/main/{app_main.c,lcd.c,kbd.c,sound.c,p4jit.c}`, `runtime/gb.h`, GBRV-006's design and the
size and speed tables in GBRV-002 and GBRV-004. In parallel, one Explore subagent searches ds-js-os's `ttmp/` for
measured numbers (WASM speed, heap use, core load, display rate, SD card, flash above 16 MiB).

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Answer questions 1-3 from the code, with file and line references.
**Inferred user intent:** Know what ds-js-os really supports before choosing an integration.
**Commit (code):** N/A (reading)

### What I did
- Read `nucleus/kernel_supervision.c:1-260` (teardown, crash backoff, `kernel_restart_world`, `spawn_named`,
  `kernel_spawn_loaded`, `kernel_stop_world`, `boot_world`), `nucleus/vm_sys.c:60-200` (`sys.spawn`, `sys.stop`,
  `sys.fault`, `sys.restart` and their claims), `nucleus/vm_mqjs_gfx.c:100-221` (`timer.set`, `sys.front`).
- Read `apps/js/picocalc/drivers/display.js` (40 MHz, flushes rectangles from a read-only framebuffer view),
  `drivers/keyboard.js` (polls every 20 ms, publishes down/hold/up on `keys`), `apps/keys.js` (a world with
  `keys.raw` that hears raw keys and ignores them while not focused), `worlds/candela-gallery/gallery.js`.
- Read `port/esp32p4/main/bus_p4.c` (one worker task per bus on core 0, priority 6; the SPI worker byte-swaps each
  pixel into two 32 KB internal bounce buffers), `main_p4.c:230-304` (kernel task: core 1, priority 5, 80 KB internal
  stack), `fs_p4.c:66` (fs worker core 1 priority 4), `typed_cache_p4.c:189-255` (cache writer core 1 priority 3).
- Read `managed_components/espressif__elf_loader/src/esp_elf_adapter.c:36-140`: with `CONFIG_ELF_LOADER_LOAD_PSRAM`
  an ELF's text is a plain PSRAM heap block, written back with `esp_cache_msync` and executed in place.
- Grepped ds-js-os's port for any audio: none (no I2S, no PDM, no speaker code). Its pins (`main/p4.h:9-15`) do not
  include GPIO22/23, which our sound uses.
- Our side: `firmware/main/app_main.c:1-140,823-834` (tasks: emu core 1 p5; snd core 0 p6; lcd core 0 p4; kbd core 0
  p5; console core 0 p3), `lcd.c` (60 MHz, line diff), `kbd.c`, `sound.c:23-25` (I2S0 PDM, GPIO23/22, 32,768 Hz),
  `p4jit.c:1-90` (the executable alias by `esp_mmu_map`, needed because our PMP makes the PSRAM heap RW only),
  `runtime/gb.h:85-170` (`gb_t`, 107,776 bytes at GBRV-001, kept in internal SRAM).
- Collected the size and speed numbers: GBRV-004 design-doc/02 §9 (region text per game, µs per frame), GBRV-002
  design-doc/01 §8.2-8.3 (flash against PSRAM, 128 against 256 KB L2, whole frames 3.8-5.5% of a core), GBRV-001
  reference/03 (a full 2x picture: 37.3 ms at 40 MHz, 25.1 ms at 60 MHz).

### Why
- The user's question about services is answered by the supervisor and the `sys.*` operations, not by the README.
- Whether a game fits depends on three numbers: the free flash in ds-js-os's image, where code executes from, and how
  much of a core a frame needs.

### What worked
- The code is well commented; every lifecycle rule is stated next to its implementation.

### What didn't work
- `find . -name system.typed.json ...; find / -maxdepth 3 -name picocalc-build.json` ran past the 120 s timeout and
  went to the background; I stopped it. I took the world list from the manifests instead (`apps/js/picocalc/system.json`:
  23 worlds; Chess and the gallery are appended by `typed-apps.cmake:48-55`).

### What I learned
- **Services:** every manifest world (driver, service, app) boots with the system and runs until the board is off.
  There is no "stop this system service" operation: `sys.stop` refuses anything but an app from storage
  (`vm_sys.c:169-175`); `sys.fault` (claim `sys.admin`) kills a world but the supervisor restarts it after 100 ms;
  only five crashes in ten seconds leave it stopped (`kernel_supervision.c:84-92`). Apps from storage (`u-NAME`) are
  started by `sys.spawn` and stopped by `sys.stop` (claim `sys.spawn`, the Loader). A stopped world's VM, heap,
  handles and timers are freed (`teardown`, `kernel_supervision.c:24-50`).
- **Leaving an app** sends it `blur` and the compositor stops drawing it (`compositor.js:527-533`); its heap, state
  and timers stay. Idling is the app's job: `timer.set`/`nw_timer` stop its own timers; the gallery's C worker stops
  rendering when nothing painted it for 2 s (`candela_gallery_p4.c:11`).
- **Owning the hardware:** no app owns hardware. The compositor owns the framebuffer, the display driver owns SPI2,
  the keyboard and power drivers share I2C through one worker that keeps each register read atomic. There is no API
  to suspend other worlds. The GB does not need that: a whole frame is 3.8-5.5% of one core on our firmware.
- **Keys:** the compositor forwards only `down` and `hold` to the focused app (`compositor.js:588-607`) and keeps F1
  (home) and the power key; a game needs key-up, so its world must hear the raw `keys` channel (claim `keys.raw`, as
  `keys.js` does) and ignore it while not focused.
- **Executable memory:** in ds-js-os the PSRAM heap is executable (elf_loader runs modules from it); our firmware needs
  an MMU alias only because XIP-from-PSRAM sets a PMP entry that makes the heap RW.
- **Flash XIP:** ds-js-os runs its image from flash (no `CONFIG_SPIRAM_XIP_FROM_PSRAM`, 128 KB L2). GBRV-002 measured
  compiled regions from flash at 128 KB L2 slower than the interpreter (Metroid II 1,849.5 against 933.1 µs a frame).
  Code linked into ds-js-os's image would run from flash: it must be copied to PSRAM to be fast.

### What was tricky to build
- N/A (reading only).

### What warrants a second pair of eyes
- The claim that turn budgets count preemption by a higher-priority task: the README says budgets are wall-clock
  deadlines checked in the interrupt handler on the device; I did not read the timer code that checks them.

### What should be done in the future
- Count the playable firmware's worlds on the board (`worlds` on the console): `MAX_WORLDS` is 32 (`nucleus.h:68`).

### Code review instructions
- N/A (no code).

### Technical details
- ds-js-os task layout on the P4: core 1: kernel (p5, the JS lane), fs (p4), tcache-w (p3), gallery (p1),
  painter-build, tcache-io; core 0: bus_i2c0 (p6), bus_spi2 (p6), console (p3), agent-net (p3), shot (p2), cgt-load (p1).

## Step 3: Measured numbers from ds-js-os's tickets, checked; the size of our runtime; the limits that decide

The Explore subagent returned measured numbers with paths and lines. I re-read the five that the recommendation
rests on, in their files, before using them. I then measured how much flash our runtime itself takes, from our last
firmware's link map, and read the limits the integration runs into: the world count, the console's upload path, the
hidden-directory rule, and the compiled-module cache's space policy on `/files`.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Quantify the options (question 4) with ds-js-os's own measurements where they exist.
**Inferred user intent:** A recommendation backed by numbers, not by taste.
**Commit (code):** N/A (reading and one map-file measurement)

### What I did
- Checked in place (ds-js-os `ttmp/`):
  - `PICOCALC-NATIVE/design-doc/01-*.md:1088-1096`: the xorshift loop, 16,000 iterations: WAMR fast interpreter
    13,884 µs (868 ns an iteration), machine code (ELF in PSRAM) 535 µs (33 ns): 26 times.
  - `PICOCALC-FS/design-doc/01-*.md:134-138`: the PicoCalc's SD slot is "not usable yet" (its P4 GPIOs unknown); ESP-IDF
    reports "Detected flash size > 16 MB, but access beyond 16 MB is not supported".
  - `PICOCALC-CANDELA-GALLERY/design-doc/01-*.md:244-253`: sharing core 1 with the kernel costs the gallery's renderer
    28-36%; the lane was busy 19.6% (keyboard driver 8.40%, compositor 4.13%); internal heap about 70 KB free while
    the gallery runs.
  - `PICOCALC-P4-PORT/design-doc/01-*.md:828-834`: lane about 8% busy on the home screen; SPI 78% efficient at 40 MHz;
    193 KB internal free after boot (13 worlds, early port).
  - `PICOCALC-NATIVE/log/01-diary.md:724-727`: 30 worlds: internal 88 KB free, PSRAM 26.35 MB free.
- Measured our runtime's flash from `build/fw/gbrv-p4.map` (main tree, our last gcc three-game firmware, 3,913,232
  bytes) with a short Python script over the map's input sections: `gb_interp` 40,126 B, `ppu_span_pie` 9,931,
  `gb_apu` 6,226, `ppu_span` 5,970, `gb_core` 3,912, `gb_ppu` 1,730, `gb_run` 858: about 69 KB with `gb_script`; the
  P4 glue we would reuse (`sound`, `snd0`, parts of `lcd`/`kbd`) under 10 KB. `calibrate_k.S` alone is 535,066 B and
  is not needed in ds-js-os.
- Read `nucleus/kernel_supervision.c:279-281` (`add_world` drops every manifest world past `MAX_WORLDS` = 32 without an
  error), `main_p4.c:236-245` (`system.typed.json`, then `system.elf.json` with five ELF worlds when Typed apps are on),
  `fs_p4.c:70-98` (console `put` refuses hidden paths through `fs_path_ok`), `nucleus/fs.c:22-34` (no segment may
  start with a dot), `typed_cache_p4.c:38` (`budget = 4 MB, reserve = 1 MB`), `typed_cache.c:336-357`.
- Read `nucleus/vm_ops.c:354-361,421` and `prelude.js:72` (how `fb.raytrace` reaches C: a host operation only the
  compositor may call), and `main/CMakeLists.txt:44-47` (the P4 build uses `vm.c`, QuickJS).

### Why
- A subagent's numbers come back in the same confident tone as its correct ones; the recommendation uses only figures
  I have read in their files.
- Option (a)'s and (b)'s flash costs depend on the runtime's size, which no document recorded.

### What worked
- All five spot-checked figures matched their files.
- The map-file script, after one fix (below).

### What didn't work
- The first version of the map script summed nothing (`sum runtime+glue 0`): it expected the section name and the
  address on one line, but this map writes long section names (`.text.gb_interp_run`) on a line of their own and the
  address and size on the next. Matching both layouts fixed it.

### What I learned
- The runtime is small (about 70 KB). The games' compiled code and ROMs are what is big: region text with RVC is
  SML 446,760 / Metroid II 685,426 / SML2 1,114,426 bytes for `ours`, 364,742 / 532,006 / 885,610 for gcc
  (GBRV-004 design-doc/02 §9.3), ROMs 64 / 256 / 512 KB.
- ds-js-os's playable image leaves 1,636,288 bytes in the factory partition: the runtime fits; three games' code does
  not, and linked code would run from flash, where GBRV-002 measured it slower than the interpreter.
- Flash above 16 MiB is out of reach for ESP-IDF 5.4.2 on this board, and the first 16 MiB are fully partitioned, so
  option (c) needs space taken from `files` or `factory`.
- WebAssembly is 26 times slower than machine code on the P4; our interpreted whole frame (1.0-1.6 ms native with
  PIE; 1.6-2.2 ms with the portable `words` renderer that WebAssembly would need) would take 42-58 ms: 0.3-0.4 of real
  time.
- The interpreter alone runs every game at full speed in about 6-10% of a core (GBRV-002 §8.3: 1,034-1,638 µs a whole
  frame with PIE). The first integration step needs no compiled code at all.
- The world table is nearly full: 23 manifest worlds + Chess + the gallery + five ELF worlds = 30 of 32, and a world
  past 32 is dropped without a message.
- `/files` is shared with the compiled-module cache (up to 4 MB, and it keeps 1 MB free); images and ROMs for all three
  games (about 3.3 MB with full `ours` images) would squeeze it. Hot-region images (GBRV-007: 201 / 282 / 362 KB cover
  99% of executions) make it about 2 MB.

### What was tricky to build
- N/A.

### What warrants a second pair of eyes
- The world count (30) is derived from manifests, not read from the board; `worlds` on the console settles it.
- The WebAssembly estimate multiplies a whole-frame time by a loop benchmark's ratio; a real port could do better or
  worse by a factor of about 2. Either way it stays below real time.

### What should be done in the future
- Board questions go into the design doc's open-questions section (world count, free `/files`, internal heap with a
  game running, the cost of `gb_t` in PSRAM).

### Code review instructions
- N/A (no code).

### Technical details
- Map-file measurement: input sections `.text*`, `.rodata*`, `.srodata*`, `.sdata*`, `.data*` per object, from
  `build/fw/gbrv-p4.map`. I first ran it as an inline heredoc; then, following the rule that every script goes into
  the ticket's `scripts/` folder, saved it as `scripts/01-runtime-size-from-map.py` and ran it again from there:
  `python3 -I ttmp/2026/12/04/GBRV-009--*/scripts/01-runtime-size-from-map.py <main tree>/build/fw/gbrv-p4.map` ->
  "69616 total runtime" (the same per-object figures as above).

## Step 4: The design doc: answers, options with numbers, recommendation (b), phases, open questions

I wrote the design doc (`design-doc/01-game-boy-games-as-apps-on-ds-js-os-...md`). It is built around the five
questions of the brief:
- §3 the app model;
- §4 services and lifecycle, the user's own question;
- §5 resources;
- §6 the five options with a comparison table;
- §7-8 the recommendation and the phases;
- §9 twelve questions only the board can answer;
- §10 six decisions for the user.

I then checked every number and line reference the recommendation rests on against its source, fixed the two that
were wrong, related the key files, and filled in the ticket's index, tasks and changelog.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** An intern-level design doc with file and line references into both repositories.
**Inferred user intent:** A decision document: what is possible, what it costs, what to do first.
**Commit (code):** see Step 5.

### What I did
- Wrote the design doc. Derived numbers, with their arithmetic:
  - **Option (a) flash:** 1,782,358 B of gcc region text + 851,968 B of ROMs + 69,616 B of runtime = 2.70 MB;
    `ours` 3.17 MB; both against 1,636,288 B free.
  - **Frames in ds-js-os conditions:**
    - interpreted = the flash/128 KB CPU time (933.0 / 694.8 / 1,322.0 µs) + the PIE drawing share (449 / 360 /
      360 µs, whole frame minus CPU-only on our firmware) = 1.05-1.7 ms;
    - with images = 501.9 / 310.8 / 787.7 + the same = 0.67-1.15 ms.
  - **WebAssembly:** the `words` whole frame 1,630-2,235 µs x 26 = 42-58 ms, 0.29-0.40 of real time.
  - **`/files`:** ROM + `ours` image per game 0.51 / 0.95 / 1.64 MB (3.3 MB with tables); with hot-only images
    1,677 KB.
- Checked against sources:
  - the Game Boy button bits in the tile sketch against `runtime/gb.h:33-34` (they match);
  - the compositor dropping `up` (`compositor.js:589`);
  - WAMR 2.4.5 without AOT (`PICOCALC-NATIVE` design-doc:773);
  - Dial's 1.3 against 20 ms (`PICOCALC-APPUI` diary:510);
  - Typed at 1.42x C (`docs/typed-compiler-and-the-ray-tracer.md:304`);
  - the 3.6-6.4 s warm boot (`PICOCALC-TYPED-NEXT` program diary:467).
- `docmgr doc relate` (seven files to the design doc, the script to this diary); `docmgr task add` (eight tasks);
  `docmgr changelog update`; the index's overview; `docmgr doctor --ticket GBRV-009`: "All checks passed".

### Why
- The user asked a yes/no question about services, so the doc answers it first, before the details.
- The brief asked for numbers where possible. Every row of the comparison table has one, or says why it cannot.

### What worked
- The measured configurations in GBRV-002 §8.2 map one-to-one onto the ds-js-os cases. "Flash, 128 KB L2" is the
  linked case; "PSRAM, 128 KB L2" is the image case. So the options are compared with board numbers, not models.

### What didn't work
- Two references were wrong in my first draft, and I corrected them:
  - `kbd_hold` is at `firmware/main/kbd.h:8`, not 9.
  - I had written that our firmware "boots in well under a second". No document measures that, so the sentence now
    says it was not measured.

### What I learned
- The interpreter alone is enough for full speed inside ds-js-os. Phase 1 can therefore skip the hardest part (code
  images, loader, upload) and still deliver playable tiles.
- GBRV-006's image format assumes a fixed `link_base` in our MMU alias. Inside ds-js-os code goes into a heap block,
  so the format needs base relocations. That is a requirement to feed back to GBRV-006.

### What was tricky to build
- Separating what ds-js-os supports today from what our design would add. For example, "apps keep running in the
  background" is today's behaviour; "the emulator pauses on blur" is ours to build. The doc marks each claim with the
  file that shows it.

### What warrants a second pair of eyes
- §5.3's "even doubled, under 21% of a core" bound rests on the gallery's 28-36% sharing penalty. A game's working set
  differs from a path tracer's.
- §6.3's statement that ds-js-os's install flow would refuse a new partition table: I read the partition-table digest
  in `PLAYABLE.json` and the README's "verify the published partition-table digest", not the install script itself.

### What should be done in the future
- The user's decisions (§10); phase 0 on our firmware; the board questions (§9).

### Code review instructions
- Read the design doc §1 first, then §4 and §6.6. Check any number against the source named next to it.

### Technical details
- Design doc path: `ttmp/2026/12/04/GBRV-009--.../design-doc/01-game-boy-games-as-apps-on-ds-js-os-app-model-lifecycle-resources-options-and-a-phased-plan.md`.

## Step 5: Uploaded to reMarkable; ticket files committed on the worktree branch

The design doc went to the reMarkable in one upload and the ticket's files were committed on my worktree branch,
not merged into `main`. I checked off the research task (`pirc`).

### Evidence and commits
- `remarquee upload bundle <design doc> --name "GBRV-009 Game Boy games as apps on ds-js-os" --remote-dir
  "/ai/2026/12/04/GBRV-009" --toc-depth 2 --non-interactive` -> "OK: uploaded GBRV-009 Game Boy games as apps on
  ds-js-os.pdf -> /ai/2026/12/04/GBRV-009". No `--force`. This is cloud delivery, not proof that the device synced.
- Commit on branch `worktree-agent-a48104dbc75e05e34`: "GBRV-009: research and design doc for Game Boy games as apps
  on ds-js-os". It holds only GBRV-009's ticket files: design doc, diary, `scripts/01`, index, tasks, changelog.

### Noteworthy decisions or failures
- I uploaded the design doc alone, not bundled with this diary: the diary is the work log, and the doc is what the
  user reads.
- Nothing was built, changed or committed in ds-js-os, and the board was not used.

### Remaining requirements and next action
- The user's decisions (design doc §10), then phase 0 on our firmware (task `6b1x`) and the board questions (task
  `3jne`).
