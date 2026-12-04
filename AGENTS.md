# AGENTS.md — gb-riscv32

This repository compiles Game Boy (SM83) games — Metroid II, Super Mario Land, Super Mario Land 2 — to
RV32 machine code and runs them on an ESP32-P4 (a PicoCalc handheld) that is connected to the host over USB
serial. Ticket: `GBRV-001` in `ttmp/2026/12/04/GBRV-001--*/`. Start there: `index.md`, the design guide in
`design/`, the task list `tasks.md`, and the diaries in `log/`.

## The diary is mandatory

Every agent that works in this repository keeps a diary while it works — the main agent and every subagent.
No exceptions: a change without a diary entry is not finished.

- **Main agent:** `ttmp/2026/12/04/GBRV-001--*/log/01-diary.md`.
- **Each subagent:** its own separate file, `ttmp/2026/12/04/GBRV-001--*/log/NN-diary-<role>.md` (next free
  number, a short role slug such as `book-survey` or `p4-firmware`). Create it with
  `docmgr doc add --ticket GBRV-001 --doc-type log --title "Diary: <role>"` and never write into another
  agent's diary.
- Write entries as you go, not at the end. Record failures promptly with the exact command and the exact
  relevant error text. Never invent output.
- Quote the user's request verbatim the first time it appears; later steps link to that step.
- Keep historical entries intact; correct them only with an attributed note.

Each numbered step uses this format (start with one or two prose paragraphs; write "N/A" for a section that
does not apply):

```markdown
## Step N: Descriptive title

One or two short paragraphs explaining intent, change and outcome.

### Prompt Context
**User prompt (verbatim):** "..." (or: see Step N)
**Assistant interpretation:** What is being requested.
**Inferred user intent:** Intended outcome and reason.
**Commit (code):** hash — "message" (when available)

### What I did
### Why
### What worked
### What didn't work
### What I learned
### What was tricky to build
### What warrants a second pair of eyes
### What should be done in the future
### Code review instructions
### Technical details
```

Routine, successful checkpoints (a publish, a validation with no surprises) may use the short form:
`## Step N: title`, a prose paragraph, then `### Evidence and commits`, `### Noteworthy decisions or failures`,
`### Remaining requirements and next action`.

## Repository rules

- **ROMs never enter git.** `*.gb`, `*.gbc`, `*.sav`, `roms/` and the imported zips under `ttmp/**/sources/`
  are ignored. The ROMs live in `roms/` (extracted from the ticket's `sources/local/*.zip`). Do not paste ROM
  bytes, large disassembly listings of commercial code or game graphics into docs or commits.
- ROM files and other downloaded archives are untrusted input: parse them, never execute host tools from inside
  their directories.
- `imports/one-machine-many-targets/book/` is the imported book workspace ("One Machine, Many Targets"). Treat it
  as upstream reference code: read and reuse it; change it only in a commit that says why.
- Commit at coherent, validated boundaries with a message that says what and why. Do not commit build outputs
  (`build/`, `out/`, generated per-game C under `build/`).

## Hardware and toolchain

- Board: PicoCalc with an ESP32-P4 (Waveshare ESP32-P4-WIFI6 core, chip revision v1.3, 32 MB flash, 32 MB PSRAM),
  console on UART0 through a CH343 bridge: `/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00`
  (usually `/dev/ttyACM0`; the device re-enumerates after a power cycle — use the by-id path).
  `/dev/ttyUSB0` (CH340) is a different, unrelated adapter.
- ESP-IDF v5.4.2: `source ~/esp/esp-idf-5.4.2/export.sh`. Compiler `riscv32-esp-elf-gcc` 14.2; PIE (Espressif's
  SIMD extension) assembles with `-march=rv32imafc_zicsr_zifencei_xesppie`.
- The board shipped running `picocalc-os-p4` (ds-js-os). Before the first flash, back up the factory app partition
  (0x10000, 8 MB) to `backups/` (ignored). Keep the partition table identical (`nvs`, `phy_init`, `factory` 8 MB,
  `agentstore`, `files` FAT) so the user's `/files` data survives; flash only the app when possible
  (`idf.py app-flash`). Never pass `--force` to override a chip-revision mismatch.
- Only one process may open the serial port at a time. Close monitors before flashing.

## Sharing the board between agents

Several agents may work at once (each in its own git worktree), but there is one PicoCalc. Before any use of the
serial port or flashing, take the lease: `tools/board-lock.sh acquire <your-role>`; when the session is over (at most
about 30 minutes), `tools/board-lock.sh release <your-role>`. Flash your own firmware at the start of each session;
never assume the board still runs what you left on it. Do not hold the lease while doing host-only work. If the
keyboard wedges (I2C NACKs) the PicoCalc needs a power cycle by the user: release the lease and report it.
