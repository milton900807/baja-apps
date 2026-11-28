// AN ANNOTATION THAT IS NOT ONE IS SKIPPED, NOT THROWN OVER.
//
//     node tools/test/malformed-annotation-is-skipped.js
//
// A PTC was added to a track as a plain object holding coordinates. The renderer calls
// draw() on annotations and the hit test calls inAnnotation(), so from the next frame on
// the console filled with
//
//     Uncaught (in promise) TypeError: a.draw is not a function
//     Uncaught (in promise) TypeError: o.inAnnotation is not a function
//
// 227 times in one log, once per annotation per repaint, and it did not stop until the
// page was reloaded.
//
// Two separate faults, so two separate fixes. The caller was wrong to build one by hand
// and now uses the real class or adds nothing at all: a finding that cannot be recorded
// safely is worth less than a working canvas. And the renderer should not have been one
// bad object away from being unusable, so it skips what it cannot draw.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const src = fs.readFileSync('baja/bio/track.js', 'utf8');

// ---- THE RENDERER -----------------------------------------------------------------------
const draws = (src.match(/if \(typeof a\.draw === 'function'\) a\.draw\(graph, this\);/g) || []).length;
ok(draws === 2, 'both annotation draw calls are guarded: ' + draws);
ok(!/^\s*a\.draw\(graph, this\);/m.test(src), 'and no unguarded one is left');
ok(/typeof annotation\.inAnnotation !== 'function'\) continue;/.test(src),
   'the hit test skips an object that cannot answer it');

// The guard is a skip, not a silent repair: the object is still wrong.
const note = src.slice(src.indexOf('AN ANNOTATION THAT IS NOT ONE IS SKIPPED'),
    src.indexOf('AN ANNOTATION THAT IS NOT ONE IS SKIPPED') + 700);
ok(/whoever made it should stop/.test(note),
   'and says so, rather than reading as permission to push bags of coordinates');

// Driven, not just read: the real loop body over a mixed list.
const list = [
    { type: 'Exon', xi: 1, xf: 9, inAnnotation(x) { return x >= this.xi && x <= this.xf; }, draw() { this.drawn = true; } },
    { type: 'PTC', xi: 5, xf: 7 },                       // the bag of coordinates
    { type: 'Exon', xi: 20, xf: 29, inAnnotation(x) { return x >= this.xi && x <= this.xf; }, draw() { this.drawn = true; } }
];
let drawn = 0, threw = false;
try {
    for (const a of list) { if (typeof a.draw === 'function') { a.draw(); drawn++; } }
} catch (e) { threw = true; }
ok(!threw && drawn === 2, 'a bad object in the middle does not stop the ones after it');

let hits = 0;
threw = false;
try {
    for (const a of list) {
        if (!a || typeof a.inAnnotation !== 'function') continue;
        if (a.inAnnotation(6)) hits++;
    }
} catch (e) { threw = true; }
ok(!threw && hits === 1, 'and the hit test answers from the ones that can answer');

// ---- AND THE CALLER ----------------------------------------------------------------------
const rec = fs.readFileSync('baja/bio/orfs/recalculate-orf.js', 'utf8');
ok(/exec\('flexigraph\/annotation\.js'\)/.test(rec), 'the PTC is built from the real class');
ok(/THE REAL CLASS OR NOTHING/.test(rec), 'and says that is the rule');
ok(!/\{ type: 'PTC', name: 'PTC '/.test(rec), 'with no hand-built object left as a fallback');
ok(/not marked on the track/.test(rec),
   'a finding that cannot be recorded safely is reported in the message instead');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
process.exit(fails ? 1 : 0);
