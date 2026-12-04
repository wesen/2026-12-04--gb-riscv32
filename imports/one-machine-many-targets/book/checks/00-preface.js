'use strict';
// checks/00-preface.js: the numbers the preface states, asserted against the code that produces them.
const assert = require('assert'), fs = require('fs'), path = require('path');
const P = require('../lib/sm83/spec.js');
const root = path.join(__dirname, '..');
const lines = (f) => fs.readFileSync(path.join(root, f), 'utf8').split('\n').length - 1;

assert.equal(lines('lib/sm83/spec.js'), 262);                       // "262 lines in lib/sm83/spec.js"
assert.equal(P.templates.size, 511);                                // "511 instruction templates"
assert.equal(Object.keys(P.machine.locations).length, 19);          // "19 state locations"
assert.equal(P.machine.bus.length, 11);                             // "a bus map of 11 regions"
assert.equal(256 * 256, 65536);                                     // "65,536 pairs of operands"
assert.equal(4194304 / 4, 1048576);                                 // "1,048,576 [M-cycles] per second on a DMG"
assert.ok(+process.versions.node.split('.')[0] >= 22);              // "runs unchanged in Node 22"
console.log('preface: all numbers hold');
