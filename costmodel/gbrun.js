// gbrun.js — run a game's frames in the P4 cycle model as the firmware's `run FRAMES KEYS SEED:START 0` does
// (firmware/main/app_main.c run_script), with the firmware's own code from its ELF: gb_init, the engine chosen as
// apply_mode does, the script of keys, gb_run_frame per frame, and offer_frame's copy of the picture every 32 frames.
//
//   node costmodel/gbrun.js --elf ELF --params P.json --info CAL.jsonl --game sml --engine gcc|book|bookc|ours|oursc|interp
//        [--frames 3000] [--keys 100:start:5] [--monkey 77:500] [--hashes build/games/sml/hashes.txt]
//        [--renderer none] [--lcd 1] [--l2 262144] [--out OUT.json] [--top 25]
//
// CAL.jsonl must hold a #CALINFO record taken on the board with the same game loaded (`game sml`, then `cal info`):
// it gives the heap addresses the firmware got at run time (the ROM copy in PSRAM, the picture buffers), so the model
// touches the same cache sets as the chip. Frame hashes and the guest clock are checked against the host's list after
// every frame; the run stops at the first difference.
"use strict";
const fs = require("fs");
const { loadParams, loadFirmware, Machine } = require("./index");

const hex = s => (typeof s === "number" ? s : parseInt(s, 16)) >>> 0;

// function name -> group, for the breakdown
function groupOf(name) {
    if (!name || name === "?") return "driver"; // stub calls from the driver itself (offer_frame's copy)
    name = name.replace(/\.(part|isra|constprop|cold|lto_priv)\.\d+.*$/, "");
    if (/^gbrv_[a-z0-9]+_r\d+/.test(name)) return "gcc regions";
    // GBRV-004 (model view for Stage 2): our own regions, gbrv_GAME_ours_rN (Stage 1, the book's RV32 backend) and
    // gbrv_GAME_oursc_rN (Stage 0, as C through gcc); same regions as gcc's gbrv_GAME_rN, other code
    const our = /^gbrv_[a-z0-9]+_(ours|oursc)_r\d+/.exec(name);
    if (our) return `${our[1]} regions`;
    // GBRV-004 Stage 2: the chaining helpers and the entry routine of our regions (hir/ours/chain.js)
    if (/^gbrv_[a-z0-9]+_(ours|oursc)_(chain_[a-z]+|enter)$/.test(name)) return "ours chain";
    // engine book: the book's RV32 image (hir/rv32, labels gbx_GAME_rgn_N, its dispatcher gbx_GAME_run);
    // engine bookc: the same module through toC and gcc (static functions rgn_N and run)
    if (/^(gbx_[a-z0-9]+_rgn_\d+|gbx_[a-z0-9]+_run)$/.test(name)) return "book image";
    if (/^(rgn_\d+|run)$/.test(name)) return "bookc regions";
    if (/^(gbx_slice|gbx_dev_rd|gbx_dev_wr|gbx_attach|gbx_use|gbx_run_frame|slice|after)$/.test(name)) return "book glue";
    if (/^(gb_run_frame|find|lookup)$/.test(name)) return "dispatcher";
    if (/^(gb_interp_\w+|interp)$/.test(name)) return "interpreter";
    if (/^(gb_catch_up|gb_map_rom|gb_read_slow|gb_reschedule|gb_service_events|gb_service_interrupt|gb_set_keys|gb_write_slow|io_read|io_write|joypad_read|map_all|map_eram|mbc_write|serial_catch_up|timer_catch_up|timer_next|gb_ppu_\w+|line_start|stat_update)$/.test(name)) return "devices";
    if (/^(span_none|ppu_span\w*)$/.test(name)) return "renderer";
    if (/^(gb_script_\w+|gb_key_bits|on_miss)$/.test(name)) return "driver";
    return "other";
}

function readCStr(m, a) { let s = ""; for (let c; (c = m.mem.r8(a)) !== 0; a++) s += String.fromCharCode(c); return s; }

function main(argv) {
    const opt = { frames: "3000", monkey: "77:500", renderer: "none", lcd: "1", top: "25" };
    for (let i = 0; i < argv.length; i += 2) opt[argv[i].replace(/^--/, "")] = argv[i + 1];
    const START = { sml: "100:start:5", metroid2: "300:start:5,400:start:5", sml2: "200:start:5,300:a:5,400:start:5" };
    const keys = opt.keys ?? START[opt.game];
    const [seed, mstart] = opt.monkey.split(":").map(Number);
    const frames = +opt.frames;
    const params = loadParams(opt.params);
    const recs = fs.readFileSync(opt.info, "utf8").trim().split("\n").map(l => JSON.parse(l));
    // a #CALINFO line of 02-board-cal.py, or a run record of 05-board-bench.py (its .info was taken with .game loaded)
    const rec = recs.find(r => (r._tag === "#CALINFO" && (!r.game || r.game === opt.game)) || (r.info && r.game === opt.game));
    if (!rec) throw new Error(`no #CALINFO for ${opt.game} in ${opt.info}`);
    const info = rec.info ? { ...rec.info, game: rec.game } : rec;
    const config = { stack: (hex(info.stack) - 512) & ~15 };
    if (opt.l2) config.l2Size = +opt.l2;
    const m = loadFirmware(opt.elf, params, config);
    // --off OFF.json (scripts/10-gb-offsets.sh): gb_t offsets from the ELF itself, for a build not yet run on the board
    const G = m.sym("G"), off = opt.off ? JSON.parse(fs.readFileSync(opt.off, "utf8")) : info.off;

    // the game's entry in gbrv_games (7 words each; 9 since GBRV-004 added ours and oursc: the stride comes from the
    // table's symbol size, n entries and a terminator)
    const tbl = m.sym("gbrv_games"), n = m.mem.r32(m.sym("gbrv_ngames"));
    const tsz = m.symByName.get("gbrv_games").size, stride = tsz && tsz % (n + 1) === 0 ? tsz / (n + 1) : 28;
    let gm = null;
    for (let i = 0; i < n; i++) {
        const e = tbl + stride * i, w = k => m.mem.r32(e + 4 * k) >>> 0;
        if (readCStr(m, w(0)) === opt.game) gm = { name: opt.game, rom: w(2), romEnd: w(3), prog: w(4), hir: w(5), hirc: w(6),
            ours: stride >= 36 ? w(7) : 0, oursc: stride >= 36 ? w(8) : 0 };
    }
    if (!gm) throw new Error(`no game ${opt.game} in the firmware`);
    const romN = gm.romEnd - gm.rom, romCopy = hex(info.rom_copy), missBits = hex(info.miss_bits), tb = hex(info.tb);
    if (info.game && info.game !== opt.game) throw new Error(`CALINFO was taken with ${info.game} loaded`);

    // load_game: the ROM copy in PSRAM, the miss bitmap, gb_init, the renderer, the engine
    m.mem.writeBytes(romCopy, m.mem.readBytes(gm.rom, romN));
    m.mem.w32(m.sym("rom_copy"), romCopy);
    m.mem.w32(m.sym("miss_bits"), missBits);
    try { m.mem.w32(m.sym("miss_bits_n"), (romN >>> 3) + 1); } catch (e) { /* inlined away */ }
    for (let i = 0; i < (romN >>> 3) + 1; i++) m.mem.w8(missBits + i, 0);
    const engine = opt.engine;
    // GBRV-004: engines ours/oursc are other gb_programs for the same dispatcher (apply_mode -> use_program, which sets
    // G.prog and empties G.lcache). gb_init with that program gives the same state: it clears gb_t and stores prog.
    const prog = engine === "ours" ? gm.ours : engine === "oursc" ? gm.oursc : gm.prog;
    if ((engine === "ours" || engine === "oursc") && !prog) throw new Error(`${opt.game} has no ${engine} program`);
    const rc = m.call("gb_init", [G, romCopy, romN, prog]);
    if (rc !== 0) throw new Error(`gb_init returned ${rc}`);
    m.mem.w32(G + off.on_miss, m.sym("on_miss"));
    m.mem.w32(G + off.span, opt.renderer === "none" ? m.sym("span_none") : m.sym(opt.renderer));
    const img = engine === "book" ? gm.hir : engine === "bookc" ? gm.hirc : 0;
    if ((engine === "book" || engine === "bookc") && !img) throw new Error(`${opt.game} has no ${engine} image`);
    if (m.symByName.has("gbx_use")) m.call("gbx_use", [G, img]); // a firmware without book images has no hir/gbx.c
    m.mem.w32(G + off.slice, img ? m.sym("gbx_slice") : 0);
    m.mem.w8(G + off.use_blocks, engine === "gcc" || engine === "ours" || engine === "oursc" ? 1 : 0);

    // gb_script_init(&sc, keys, seed, start), done here: it parses with sscanf, whose newlib locking the model does not
    // run. The struct is filled as runtime/gb_script.c fills it (press[64] of {frame, dur, keys} = 12 bytes each).
    const sc = m.sym("sc.2");
    for (let i = 0; i < 0x31c; i++) m.mem.w8(sc + i, 0);
    const KB = { right: 1, left: 2, up: 4, down: 8, a: 16, b: 32, select: 64, start: 128 };
    let np = 0;
    for (const item of keys.split(",").filter(Boolean)) {
        const mm = /^(\d+):([a-z+]+)(?::(\d+))?/.exec(item);
        if (!mm) continue;
        const bits = mm[2].split("+").reduce((b, k) => b | (KB[k] ?? 0), 0);
        m.mem.w32(sc + 12 * np, +mm[1]); m.mem.w32(sc + 12 * np + 4, mm[3] ? +mm[3] : 1); m.mem.w8(sc + 12 * np + 8, bits);
        np++;
    }
    m.mem.w32(sc + 768, np);
    m.mem.w32(sc + 772, seed || 1); m.mem.w32(sc + 776, mstart); m.mem.w32(sc + 780, seed || 1);

    // the host's hashes
    const want = opt.hashes ? fs.readFileSync(opt.hashes, "utf8").trim().split("\n").map(l => JSON.parse("{" + l + "}")) : null;
    const fbOff = off.fb, cycOff = off.cyc;
    const hash = () => { let h = 2166136261; for (let i = 0; i < 160 * 144; i++) h = Math.imul(h ^ m.mem.r8(G + fbOff + i), 16777619) >>> 0; return h; };

    m.resetProfile();
    const c0 = m.counters();
    let tbBack = 0, tbMid = 1, checked = 0, bad = null;
    const t0 = Date.now();
    const perFrame = [];
    for (let f = 1; f <= frames; f++) {
        const a = m.cycles;
        const k = m.call("gb_script_keys", [sc, f]);
        m.call("gb_set_keys", [G, k & 255]);
        m.call("gb_run_frame", [G]);
        if (want && f <= want.length) {
            const h = hash(), cyc = m.mem.r32(G + cycOff) >>> 0, w = want[f - 1];
            // with renderer none nothing is drawn: only the guest clock can be compared (it follows every guest branch)
            if ((opt.renderer !== "none" && h.toString(16).padStart(8, "0") !== w.hash) || cyc !== w.cyc) { bad = { frame: f, hash: h.toString(16), cyc, want: w }; break; }
            checked++;
        }
        if ((f & 31) === 0 && +opt.lcd) { // offer_frame: copy the picture into the back buffer and swap it with mid
            const dst = tb + 23040 * tbBack;
            if (m.mem.r8(G + off.lcd_on)) m.call(0x4fc0026c, [dst, G + fbOff, 23040]); else m.call(0x4fc00268, [dst, 0, 23040]);
            [tbBack, tbMid] = [tbMid, tbBack];
        }
        perFrame.push(m.cycles - a);
    }
    const d = Machine.diff(m.counters(), c0);
    const done = bad ? bad.frame - 1 : frames;
    const mhz = params.clockMHz ?? 360;
    // breakdown by function and by group (stub cycles go to their caller's group)
    const prof = m.profile();
    const groups = {};
    for (const r of prof) {
        if (/@rom$/.test(r.name)) continue;
        const g = groupOf(r.name);
        (groups[g] ??= { cycles: 0, instret: 0 }).cycles += r.cycles;
        groups[g].instret += r.instret;
    }
    for (const [caller, e] of m.stubBy) {
        const g = groupOf(caller);
        (groups[g] ??= { cycles: 0, instret: 0 }).cycles += e.cycles;
        (groups[g].stubs ??= {})[caller] = e;
    }
    // the runtime's own statistics (gb_stats follows use_blocks, 8-aligned), comparable with the board's #GBRV run line
    const st = (G + off.use_blocks + 8) & ~7, u64 = k => m.mem.r32(st + 8 * k) >>> 0;
    const stats = { blocks_run: u64(0), block_cycles: u64(1), interp_insns: u64(3), irqs: u64(6), lookups: u64(7), lookup_misses: u64(8) };
    if (img) { const gs = m.sym("gbx_stat"); stats.gbx_slices = m.mem.r32(gs) >>> 0; stats.gbx_empty = m.mem.r32(gs + 8) >>> 0; }
    const res = {
        stats,
        game: opt.game, engine, renderer: opt.renderer, frames: done, keys, monkey: opt.monkey, elf: opt.elf, params: opt.params,
        l2: config.l2Size ?? params.geometry.l2.size, hashes: want ? { checked, bad } : null,
        cycles: d.cycles, instret: d.instret, us_per_frame: d.cycles / done / mhz, cpi: d.cycles / d.instret,
        mispredicts: d.mispredicts, condBranches: d.condBranches, stores: d.stores, mem: d.mem,
        ev: d.ev, cyc: d.cyc, groups, top: prof.slice(0, +opt.top), stubBy: Object.fromEntries(m.stubBy),
        frame_us: { max: Math.max(...perFrame) / mhz, min: Math.min(...perFrame) / mhz },
        host_s: (Date.now() - t0) / 1000,
    };
    if (opt.out) fs.writeFileSync(opt.out, JSON.stringify(res, null, 1) + "\n");
    console.log(`${opt.game} ${engine}: ${done} frames, ${(res.us_per_frame).toFixed(1)} us/frame, ${(d.instret / done).toFixed(0)} instr/frame, CPI ${res.cpi.toFixed(3)}, ` +
        `${opt.renderer === "none" ? "guest clocks" : "hashes and clocks"} ${want ? (bad ? `DIFFER at frame ${bad.frame} (${JSON.stringify(bad)})` : `${checked} equal`) : "not checked"}, ${res.host_s.toFixed(0)} s`);
    console.log("  stats " + JSON.stringify(stats));
    for (const [g, v] of Object.entries(groups).sort((a, b) => b[1].cycles - a[1].cycles))
        console.log(`  ${g.padEnd(14)} ${(v.cycles / done / mhz).toFixed(1).padStart(7)} us  ${(100 * v.cycles / d.cycles).toFixed(1).padStart(5)}%  ${(v.instret / done).toFixed(0).padStart(7)} instr`);
    const cls = Object.entries(d.cyc).filter(([, v]) => v).sort((a, b) => b[1] - a[1]);
    console.log("  by class: " + cls.map(([k, v]) => `${k} ${(v / done / mhz).toFixed(1)}`).join(", "));
    if (bad) process.exitCode = 1;
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { groupOf, main }; // main: for wrappers (GBRV-004 scripts/35-model-attrib.js)
