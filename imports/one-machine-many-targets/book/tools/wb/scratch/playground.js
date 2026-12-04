// A first playground. Run it (⌘↵): it plays a few seconds of Snake without the screen, and reads the machine.
lab.gb.play('snake');
lab.gb.frames(30);                 // the title screen
await lab.gb.tap('start');         // start a game
lab.gb.frames(60);                 // one second: the snake moves right
const m = lab.gb.machine();
log(lab.gb.ascii().split('\n').slice(0, 20).join('\n'));
// the snake's ring buffer: head and tail indices at $C700 and $C701, cells at $C100 (x) and $C200 (y)
const head = m.wram[0x700], tail = m.wram[0x701];
return {
  length: ((head - tail) & 0xff) + 1,
  head: { x: m.wram[0x100 + head], y: m.wram[0x200 + head] },
  mcycles: m.stats.mcycles,
  blocksSpecialized: m.stats.specialized,
};
