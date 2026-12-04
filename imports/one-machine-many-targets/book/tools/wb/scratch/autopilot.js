// Breakout on autopilot: each frame, read the ball's x from work RAM and move the paddle under it.
// Watch it on the Screen: this playground drives the same machine.
lab.gb.play('breakout');
lab.open('screen');
lab.gb.frames(10);
await lab.gb.tap('start');
await lab.gb.tap('a');
const m = lab.gb.machine();
for (let f = 0; f < 600; f++) {
  const ball = m.wram[0x700], paddle = m.wram[0x704];       // BX at $C700, PX at $C704
  lab.gb.press('left', paddle > ball - 9);
  lab.gb.press('right', paddle < ball - 11);
  if (m.wram[0x705]) lab.gb.press('a', f % 20 < 2);          // relaunch while the ball rides the paddle
  lab.gb.frames(1);
  if (f % 6 === 0) await sleep(16);                         // let the Screen draw
}
lab.gb.press('left', false); lab.gb.press('right', false);
const bcd = (lo, hi) => (hi >> 4) * 1000 + (hi & 15) * 100 + (lo >> 4) * 10 + (lo & 15);
return { score: bcd(m.wram[0x709], m.wram[0x70a]), bricksLeft: m.wram[0x707], balls: m.wram[0x706] };
