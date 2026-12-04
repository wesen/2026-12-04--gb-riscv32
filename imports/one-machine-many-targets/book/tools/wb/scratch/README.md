# Playgrounds

A file in scratch/ is a playground: Run (⌘↵) runs it here in the page, as the body of an async function, with the
lab API in scope. What it returns is shown below the editor, as YAML; log(...) prints as it goes. + New playground
makes another. Your playgrounds, like every edit, are kept in this browser.

The agent uses the same API through its one tool, eval.

## The lab API

files   lab.files.list(prefix) -> paths · read(path) -> text · write(path, text) · edit(path, oldText, newText)
        grep(pattern, prefix) -> [{path, line, text}] · revert(path) · edited() -> paths changed in this browser
modules lab.require(path) -> a project module as the files now stand ('book:gb/machine' aliases work) · lab.reload()
screen  lab.gb.programs() · play(name) · load(rom, name) · assemble(source, banks) -> {rom, labels, listing}
        run() · pause() · reset() · frames(n) · press(key, down) · tap(key, frames)
        keys: right left up down a b select start · frame() -> 160 x 144 shades · ascii() -> the screen as text
        machine() -> the running machine (st: CPU registers, wram, vram, oam, stats, ppu) · status()
        set({ engine: 'blocks' | 'step', level: 'cycle-exact' | 'instruction-exact' | 'frame-exact' })
rv32    await lab.rv32.engines() · await run(engine, program) -> {steps, mcycles, perMcycle, book, result, agrees, ms}
        eval templates predecoded jit run any program; blocks ir-opt ir-sel were built for sieve, crc, banks;
        static for the book's six programs · await load(engine, program) · step(n) · vm()
        await source(engine, program, fn?) -> the C it was compiled from, or one function of it; after a
        run, its busiest C lines · await line() -> the C line the stepper is at
engines await lab.engines.compare(program)
traces  lab.trace.record(true) · events(n, filter) · clear()
views   lab.open(view, arg): book, code, screen, rv32, engines, traces, agent · lab.code.open(path, line)
other   log(...) · sleep(ms) · yaml(value) · hex(value, digits)

## Running other files

A script elsewhere (checks/, tools/, figs/, lib/) runs in a worker, as under node, with the project's files as its
file system. What needs a program that is not in the page, such as clang, stops there and says so: checks/02-time.js,
checks/03-binding.js and checks/12-appendix.js run to the end; the others stop where they build RV32 code, which the
RV32 view runs from images built in advance (tools/wb/images.js).
