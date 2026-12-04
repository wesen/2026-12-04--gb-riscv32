'use strict';
// An SM83 interpreter written the way emulators usually are: imperative JavaScript, one function per step, no
// specification language. It shares no code with spec.js and is kept independent of it on purpose: the
// acceptance check runs both on the same inputs and requires the same final state, the same bus accesses in
// the same M-cycles, and the same cycle count. A misreading of the hardware that both share is not caught here;
// conformance vectors from real hardware are the check for that.
//
// step(s, bus): s holds A B C D E H L SP PC, the flags FZ FN FH FC (0 or 1), IME EIP MODE HBUG IE IF.
// bus.read(addr, cycle, kind) returns a byte; bus.write(addr, value, cycle). Returns the M-cycles taken.

function step(s, bus) {
  let cyc = 0, pc = s.PC;
  const rd = (a) => bus.read(a & 0xffff, cyc++, 'load');
  const wr = (a, v) => bus.write(a & 0xffff, v & 0xff, cyc++);
  const idle = (n = 1) => { cyc += n; };
  const fetch = () => { const v = bus.read(pc, cyc++, 'fetch'); pc = (pc + 1) & 0xffff; return v; };
  const fetch16 = () => { const lo = fetch(); return lo | (fetch() << 8); };
  const signed = (v) => (v & 0x80 ? v - 256 : v);
  const bit = (b) => (b ? 1 : 0);

  const hl = () => (s.H << 8) | s.L;
  const setHL = (v) => { s.H = (v >> 8) & 0xff; s.L = v & 0xff; };
  const get16 = (p) => [(s.B << 8) | s.C, (s.D << 8) | s.E, hl(), s.SP][p];
  const set16 = (p, v) => {
    v &= 0xffff;
    if (p === 0) { s.B = v >> 8; s.C = v & 0xff; } else if (p === 1) { s.D = v >> 8; s.E = v & 0xff; }
    else if (p === 2) setHL(v); else s.SP = v;
  };
  const getR = (r) => (r === 6 ? rd(hl()) : s['BCDEHL_A'[r]]);
  const setR = (r, v) => { if (r === 6) wr(hl(), v); else s['BCDEHL_A'[r]] = v & 0xff; };
  const f = () => (s.FZ << 7) | (s.FN << 6) | (s.FH << 5) | (s.FC << 4);
  const setF = (v) => { s.FZ = (v >> 7) & 1; s.FN = (v >> 6) & 1; s.FH = (v >> 5) & 1; s.FC = (v >> 4) & 1; };
  const cond = (cc) => [!s.FZ, !!s.FZ, !s.FC, !!s.FC][cc];
  const push = (v) => { wr(s.SP - 1, v >> 8); wr(s.SP - 2, v); s.SP = (s.SP - 2) & 0xffff; };
  const pop = () => { const lo = rd(s.SP), hi = rd(s.SP + 1); s.SP = (s.SP + 2) & 0xffff; return (hi << 8) | lo; };

  function alu(k, v) {
    const a = s.A, c = s.FC;
    let r;
    switch (k) {
      case 0: r = a + v; s.FH = bit((a & 15) + (v & 15) > 15); s.FC = bit(r > 255); s.FN = 0; break;
      case 1: r = a + v + c; s.FH = bit((a & 15) + (v & 15) + c > 15); s.FC = bit(r > 255); s.FN = 0; break;
      case 2: case 7: r = a - v; s.FH = bit((a & 15) < (v & 15)); s.FC = bit(a < v); s.FN = 1; break;
      case 3: r = a - v - c; s.FH = bit((a & 15) < (v & 15) + c); s.FC = bit(a < v + c); s.FN = 1; break;
      case 4: r = a & v; s.FN = 0; s.FH = 1; s.FC = 0; break;
      case 5: r = a ^ v; s.FN = 0; s.FH = 0; s.FC = 0; break;
      case 6: r = a | v; s.FN = 0; s.FH = 0; s.FC = 0; break;
    }
    r &= 0xff;
    s.FZ = bit(r === 0);
    if (k !== 7) s.A = r;
  }

  // the eight CB rotates and shifts; returns [result, bit shifted out]
  function shift(k, v) {
    const c = s.FC;
    switch (k) {
      case 0: return [((v << 1) | (v >> 7)) & 0xff, v >> 7];
      case 1: return [((v >> 1) | (v << 7)) & 0xff, v & 1];
      case 2: return [((v << 1) | c) & 0xff, v >> 7];
      case 3: return [(v >> 1) | (c << 7), v & 1];
      case 4: return [(v << 1) & 0xff, v >> 7];
      case 5: return [(v >> 1) | (v & 0x80), v & 1];
      case 6: return [((v << 4) | (v >> 4)) & 0xff, 0];
      case 7: return [v >> 1, v & 1];
    }
  }

  // ADD SP,e8 and LD HL,SP+e8: flags from the unsigned add of the low byte
  function spAdd(e) {
    const r = (s.SP + signed(e)) & 0xffff;
    s.FZ = 0; s.FN = 0;
    s.FH = bit((s.SP & 0xf) + (e & 0xf) > 0xf);
    s.FC = bit((s.SP & 0xff) + e > 0xff);
    return r;
  }

  const op = fetch();
  const x = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1, q = y & 1;

  if (op === 0xcb) {
    const cb = fetch();
    const cx = cb >> 6, cy = (cb >> 3) & 7, cz = cb & 7;
    const v = getR(cz);
    if (cx === 0) { const [r, out] = shift(cy, v); setR(cz, r); s.FZ = bit(r === 0); s.FN = 0; s.FH = 0; s.FC = out; }
    else if (cx === 1) { s.FZ = bit(!(v & (1 << cy))); s.FN = 0; s.FH = 1; }
    else if (cx === 2) setR(cz, v & ~(1 << cy));
    else setR(cz, v | (1 << cy));
  } else if ([0xd3, 0xdb, 0xdd, 0xe3, 0xe4, 0xeb, 0xec, 0xed, 0xf4, 0xfc, 0xfd].includes(op)) {
    s.MODE = 3;
  } else if (op === 0x76) {
    if (!s.IME && (s.IE & s.IF & 0x1f)) s.HBUG = 1; else s.MODE = 1;
  } else if (x === 1) {
    setR(y, getR(z));
  } else if (x === 2) {
    alu(y, getR(z));
  } else if (x === 0) {
    switch (z) {
      case 0:
        if (y === 0) { /* NOP */ }
        else if (y === 1) { const a = fetch16(); wr(a, s.SP); wr(a + 1, s.SP >> 8); }
        else if (y === 2) { pc = (pc + 1) & 0xffff; s.MODE = 2; } // STOP: the second byte is skipped, not read
        else { const e = fetch(); if (y === 3 || cond(y - 4)) { idle(); pc = (pc + signed(e)) & 0xffff; } }
        break;
      case 1:
        if (q === 0) set16(p, fetch16());
        else {
          idle();
          const a = hl(), v = get16(p);
          s.FN = 0; s.FH = bit((a & 0xfff) + (v & 0xfff) > 0xfff); s.FC = bit(a + v > 0xffff);
          setHL(a + v);
        }
        break;
      case 2: {
        const addr = p === 0 ? get16(0) : p === 1 ? get16(1) : hl();
        if (q === 0) wr(addr, s.A); else s.A = rd(addr);
        if (p === 2) setHL(hl() + 1); else if (p === 3) setHL(hl() - 1);
        break;
      }
      case 3: idle(); set16(p, get16(p) + (q ? -1 : 1)); break;
      case 4: { const v = getR(y), r = (v + 1) & 0xff; setR(y, r); s.FZ = bit(r === 0); s.FN = 0; s.FH = bit((v & 15) === 15); break; }
      case 5: { const v = getR(y), r = (v - 1) & 0xff; setR(y, r); s.FZ = bit(r === 0); s.FN = 1; s.FH = bit((v & 15) === 0); break; }
      case 6: setR(y, fetch()); break;
      case 7:
        if (y < 4) { const [r, out] = shift(y, s.A); s.A = r; s.FZ = 0; s.FN = 0; s.FH = 0; s.FC = out; }
        else if (y === 4) { // DAA
          let a = s.A;
          if (!s.FN) {
            if (s.FC || a > 0x99) { a = (a + 0x60) & 0xff; s.FC = 1; }
            if (s.FH || (a & 0x0f) > 0x09) a = (a + 0x06) & 0xff;
          } else {
            if (s.FC) a = (a - 0x60) & 0xff;
            if (s.FH) a = (a - 0x06) & 0xff;
          }
          s.A = a; s.FZ = bit(a === 0); s.FH = 0;
        } else if (y === 5) { s.A = ~s.A & 0xff; s.FN = 1; s.FH = 1; }
        else if (y === 6) { s.FN = 0; s.FH = 0; s.FC = 1; }
        else { s.FN = 0; s.FH = 0; s.FC = s.FC ^ 1; }
        break;
    }
  } else {
    switch (z) {
      case 0:
        if (y < 4) { idle(); if (cond(y)) { const v = pop(); idle(); pc = v; } }
        else if (y === 4) wr(0xff00 + fetch(), s.A);
        else if (y === 6) s.A = rd(0xff00 + fetch());
        else if (y === 5) { const e = fetch(); idle(2); s.SP = spAdd(e); }
        else { const e = fetch(); idle(); setHL(spAdd(e)); }
        break;
      case 1:
        if (q === 0) { const v = pop(); if (p === 3) { s.A = v >> 8; setF(v & 0xf0); } else set16(p, v); }
        else if (p === 0) { const v = pop(); idle(); pc = v; }
        else if (p === 1) { const v = pop(); idle(); pc = v; s.IME = 1; }
        else if (p === 2) pc = hl();
        else { idle(); s.SP = hl(); }
        break;
      case 2:
        if (y < 4) { const a = fetch16(); if (cond(y)) { idle(); pc = a; } }
        else if (y === 4) wr(0xff00 + s.C, s.A);
        else if (y === 6) s.A = rd(0xff00 + s.C);
        else if (y === 5) wr(fetch16(), s.A);
        else s.A = rd(fetch16());
        break;
      case 3:
        if (y === 0) { const a = fetch16(); idle(); pc = a; }
        else if (y === 6) { s.IME = 0; s.EIP = 0; }
        else if (y === 7) s.EIP = 1;
        break;
      case 4: { const a = fetch16(); if (cond(y)) { idle(); push(pc); pc = a; } break; }
      case 5:
        if (q === 0) { idle(); push(p === 3 ? (s.A << 8) | f() : get16(p)); }
        else { const a = fetch16(); idle(); push(pc); pc = a; }
        break;
      case 6: alu(y, fetch()); break;
      case 7: idle(); push(pc); pc = y * 8; break;
    }
  }
  s.PC = pc;
  return cyc;
}

module.exports = { step };
