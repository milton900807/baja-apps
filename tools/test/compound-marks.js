// AN ARROW IS FOR A COMPOUND YOU CANNOT SEE.
//
//     node tools/test/compound-marks.js
//
// The location arrows exist for a view too wide to show the compounds: at 571 kb a 20-mer
// is a fraction of a pixel and a track with 47 of them looks empty. Once a compound is
// drawn wide enough to see, the arrow points at something already on screen, and a row of
// them over a tiled design stands in front of the very thing it is announcing.
//
// The threshold was 40 px, which is roughly the width at which a compound's SEQUENCE LABEL
// becomes readable -- a different question that had been given the same answer. A ladder of
// 25 px rungs is plainly visible and every rung still carried an arrow.
//
// TWO FILES HAVE TO AGREE. gene-draw.js decides when the arrow stands down and oligo.js
// decides when the label comes back, and they swap at the same width on purpose: if they
// drift apart a zoom band appears with no arrow AND no label, which is the one combination
// nobody asked for. This fails if they ever differ.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const draw = fs.readFileSync('flexigraph/gene-draw.js', 'utf8');
const oligo = fs.readFileSync('flexigraph/oligo.js', 'utf8');

const numIn = (src, where) => {
    const m = /const COMPOUND_VISIBLE_PX = (\d+)/.exec(src);
    ok(!!m, where + ' names the threshold as a constant rather than a bare number');
    return m ? +m[1] : null;
};

const a = numIn(draw, 'gene-draw.js');
const b = numIn(oligo, 'oligo.js');

ok(a != null && b != null && a === b,
    'the arrow and the label swap at the same width: ' + a + ' vs ' + b);

// ---- IT IS A "CAN YOU SEE IT" WIDTH, NOT A "CAN YOU READ IT" WIDTH ----------------------
// A 20-mer drawn 25 px wide is a visible mark; it is not a readable sequence. The whole
// fault was answering the second question with the first one's number.
ok(a != null && a <= 20,
    'the threshold is a width a compound is VISIBLE at, not one a label fits in: ' + a);
ok(a != null && a >= 4,
    'and not so small that a sub-pixel smear counts as visible: ' + a);

// ---- THE ARROW STANDS DOWN BY MEASURING, NOT BY GUESSING A ZOOM LEVEL -------------------
// Measured in screen pixels off the mark's own span, which is the compound's span, so it
// follows the zoom rather than a zoom level guessed at.
ok(/Math\.abs\(__bx - __ax\) >= COMPOUND_VISIBLE_PX\) return;/.test(draw),
    'gene-draw.js returns without drawing once the span is wide enough');
ok(/const __ax = graph\.X\(xs\), __bx = graph\.X\(xf\);/.test(draw),
    'and the span it measures is the compound’s own, in screen pixels');

// ---- AND THE LABEL COMES BACK AT THAT SAME MOMENT ----------------------------------------
ok(/Math\.abs\(bx - ax\) >= COMPOUND_VISIBLE_PX\) return false;/.test(oligo),
    'oligo.js lets the sequence label back the moment the arrows stand down');

// ---- THE ARITHMETIC, ON THE NUMBERS FROM THE SCREENSHOT THAT PROMPTED THIS ---------------
// A tiled design whose compounds draw 25 px wide: visible, so no arrow. The same design at
// 571 kb, where a 20-mer is a fraction of a pixel: not visible, so the arrow is the only
// thing saying the compounds are there at all.
const arrowShows = (spanPx) => !(spanPx >= a);
ok(arrowShows(25) === false, 'a 25 px rung gets no arrow, which is what was being reported');
ok(arrowShows(0.4) === true, 'a sub-pixel compound still gets one');
ok(arrowShows(a) === false, 'and the threshold itself counts as visible');
ok(arrowShows(a - 1) === true, 'one pixel under it does not');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
