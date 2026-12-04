#!/usr/bin/env node
'use strict';
// 05-flags-at-interrupts.js ROM PROFILE... — GBRV-004 Track A item 5: are the flags live where an interrupt can be taken?
//
// An interrupt is dispatched only by the dispatcher (runtime/gb_run.c), i.e. at a region's exit. If the handler reads
// a flag before writing it, or pushes AF (which writes F into guest memory), every flag the interrupted code left is
// live at that exit. For each interrupt vector the profiles executed, this walks the handler's straight-line path
// (following JP, JR and CALL to constant bank-0 targets; stopping at a conditional transfer, RET/RETI, JP HL or a
// banked target) and reports which comes first for each flag: a read (or PUSH AF), or a write. Prints instruction
// kinds and offsets from the vector only; no ROM bytes.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '../../../../../..');
const S = require(path.join(ROOT, 'recomp/sm83.js'));
const D = require(path.join(ROOT, 'recomp/discover.js'));

const [romPath, ...profiles] = process.argv.slice(2);
const rom = fs.readFileSync(romPath);
const prof = D.emptyProfile();
for (const p of profiles) D.mergeProfile(prof, D.parseProfile(fs.readFileSync(p, 'utf8')));
const read = (a) => (a < 0x4000 ? rom[a] : 0xff);
const FLAGS = ['FZ', 'FN', 'FH', 'FC'];
const COND = { '!FZ': 'FZ', FZ: 'FZ', '!FC': 'FC', FC: 'FC' };

function readsOf(e) {
  const mn = e.mn;
  if (mn === 'PUSH AF') return FLAGS; // F goes to guest memory: every flag is observed
  if (e.cond) return [COND[e.cond]];
  if (/^(ADC|SBC) /.test(mn) || /^(RLA|RRA|CCF)$/.test(mn) || /^(RL|RR) /.test(mn)) return ['FC'];
  if (mn === 'DAA') return ['FN', 'FH', 'FC'];
  return [];
}

const names = { 0x40: 'VBlank', 0x48: 'STAT', 0x50: 'Timer', 0x58: 'Serial', 0x60: 'Joypad' };
for (const vec of [0x40, 0x48, 0x50, 0x58, 0x60]) {
  if (!prof.executed.has(D.keyOf(0, vec))) continue;
  const first = {}; // flag -> 'read@n (mn)' | 'write@n'
  let pc = vec, n = 0, why = 'limit';
  const seen = new Set();
  const stack = [];
  while (n < 200) {
    if (pc >= 0x4000) { why = `banked target ${pc.toString(16)}`; break; }
    if (seen.has(pc)) { why = 'loop'; break; }
    seen.add(pc);
    const d = S.decode(read, pc);
    for (const f of readsOf(d.e)) if (!first[f]) first[f] = `read at insn ${n} (${d.e.mn})`;
    for (const f of d.e.defs || []) if (FLAGS.includes(f) && !first[f]) first[f] = `written at insn ${n}`;
    n++;
    const k = d.e.kind;
    if (FLAGS.every((f) => first[f])) { why = 'all flags decided'; break; }
    if (k === 'jp' || k === 'jr') { pc = d.target; continue; }
    if (k === 'call' || k === 'rst') { stack.push(d.next); pc = d.target; continue; }
    if (k === 'ret' && stack.length) { pc = stack.pop(); continue; }
    if (['jpcc', 'jrcc', 'callcc', 'retcc', 'ret', 'reti', 'jphl', 'halt', 'stop', 'illegal'].includes(k)) { why = `stopped at ${k}`; break; }
    pc = d.next;
  }
  console.log(`${path.basename(romPath).slice(0, 24)} vector ${vec.toString(16)} (${names[vec]}): ` +
    FLAGS.map((f) => `${f} ${first[f] || 'undecided'}`).join('; ') + ` [${why}]`);
}
