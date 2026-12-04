'use strict';
// Generates every figure (figs/NN-*.js -> figs/out/NN-*.svg) and renders each to a PNG in the light theme, with
// the class vocabulary mapped to Kiln's colours, so a writer can look at it: node harness/figpng.js [prefix]
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const root = path.join(__dirname, '..'), figs = path.join(root, 'figs'), out = path.join(figs, 'out');
fs.mkdirSync(out, { recursive: true });
const LIGHT = `text{fill:#1a1a1a;font-family:Arial,Helvetica,sans-serif} .ink{stroke:#1a1a1a}.mut{stroke:#737373}.acc{stroke:#e2001a}.hair{stroke:#d6d6d6}
.f-ink{fill:#1a1a1a}.f-mut{fill:#737373}.f-acc{fill:#e2001a}.f-fill{fill:#f6f6f6}.f-fill2{fill:#e6e6e6}.f-paper{fill:#ffffff}
text.acc,text.f-acc{fill:#e2001a;stroke:none}text.f-paper{fill:#fff}text.mut{fill:#737373;stroke:none}.dash{stroke-dasharray:4 3}.dot{stroke-dasharray:1 3}
.lbl{font-size:10px;letter-spacing:.06em;text-transform:uppercase}.it{font-style:italic}.b{font-weight:700} rect,line,path{fill:none}
rect.f-paper,rect.f-fill,rect.f-fill2,rect.f-acc,rect.f-ink,path.f-ink,path.f-acc{}`;
const only = process.argv[2] || '';
for (const f of fs.readdirSync(figs).filter((n) => /^\d\d-.*\.js$/.test(n) && n.startsWith(only)).sort()) {
  const name = f.replace(/\.js$/, '');
  const svg = execFileSync('node', [path.join(figs, f)], { encoding: 'utf8' });
  fs.writeFileSync(path.join(out, `${name}.svg`), svg);
  // put the style first so the class fills win over the default fill:none for shapes
  const styled = svg.replace(/^<svg([^>]*)>/, `<svg xmlns="http://www.w3.org/2000/svg"$1><style>${LIGHT.replace(/rect,line,path\{fill:none\}/, '')}</style><rect width="100%" height="100%" fill="#fff"/>`);
  const tmp = path.join(out, `${name}.styled.svg`);
  fs.writeFileSync(tmp, styled);
  execFileSync('rsvg-convert', ['-z', '1.6', '-o', path.join(out, `${name}.png`), tmp]);
  fs.unlinkSync(tmp);
  console.log(`${name}: ${svg.length} bytes`);
}
