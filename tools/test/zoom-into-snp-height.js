// ZOOM INTO SNP MAKES ROOM FOR WHAT IS STACKED ABOVE THE TRACK.
//
//     node tools/test/zoom-into-snp-height.js
//
// The window was framed yi - 5 to yi + 1: five units of empty canvas below the track and one
// above it. Compounds stack ABOVE the baseline, a row every 0.12, so twelve of them reach 1.44
// and the window cut them off at 1 -- every row crushed into the top of the view, overlapping
// each other, while five sixths of the height showed nothing at all.
//
// The height is derived from the highest row actually drawn, because the right height is not a
// constant: three compounds and twenty-four need different windows and either can be on the
// track. These pin that the window covers the rows, that it stops wasting the space below, and
// that a track with no compounds on it is framed exactly as it was.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// frameSnp is a closure inside the menu, so the arithmetic is lifted out by source and run on
// its own. It reads only the track and tgraph.yi, which is what makes that safe, and it means
// these assertions run against the real text rather than a copy that could drift from it.
const src = fs.readFileSync('baja/manchester/menu/snp-menu.js', 'utf8');
const a = src.indexOf('let __lo = track.tgraph.yi - 5');
const b = src.indexOf('return Promise.resolve(graph.animateTo(', a);
ok(a > 0 && b > a, 'the height is worked out before the camera is asked to move');
const body = src.slice(a, b);
const frame = new Function('track', body + '\nreturn { lo: __lo, hi: __hi };');

const mkTrack = (ys) => ({ tgraph: { yi: 0 }, oligos: ys.map((y) => ({ y: y })) });
const ROW = 0.12, FLOOR = 0.2;
const ladder = (n) => { const o = []; for (let i = 0; i < n; i++) o.push(FLOOR + i * ROW); return o; };

console.log('the window covers the rows that are there');
{
    // Twelve rows reach 1.52, which the old +1 ceiling cut off.
    const t = mkTrack(ladder(12));
    const f = frame(t);
    const top = FLOOR + 11 * ROW;
    ok(f.hi > top, 'the top is above the highest row: ' + f.hi + ' > ' + top);
    ok(f.hi > 1, 'which the old fixed ceiling of 1 was not: ' + f.hi);
    ok(f.hi - top >= 0.4, 'with headroom for the labels drawn above it: ' + (f.hi - top).toFixed(2));
}
{
    // And it tracks the number of rows rather than being one number for all of them.
    const few = frame(mkTrack(ladder(3))), many = frame(mkTrack(ladder(24)));
    ok(many.hi > few.hi, 'twenty-four rows get a taller window than three: '
        + many.hi.toFixed(2) + ' vs ' + few.hi.toFixed(2));
    const span = (f) => f.hi - f.lo;
    ok(span(few) < span(many), 'so the rows are not squeezed to fit one fixed height');
    // THE POINT OF THE CHANGE: the rows take up more of the window than they used to.
    const oldSpan = 6;                       // yi - 5 .. yi + 1
    ok(span(few) < oldSpan && span(many) < oldSpan,
       'and either way the window is tighter than the six units it always used: '
       + span(few).toFixed(2) + ', ' + span(many).toFixed(2));
}

console.log('and it stops spending five sixths of the height on nothing');
{
    const f = frame(mkTrack(ladder(12)));
    ok(f.lo > -5, 'the bottom is no longer five units below the track: ' + f.lo);
    ok(f.lo < 0, 'but still below it, for the sequence row and the variant marker: ' + f.lo);
    // The rows should be most of what the window shows, not a sliver at the top.
    const rows = (FLOOR + 11 * ROW) - 0;
    ok(rows / (f.hi - f.lo) > 0.4,
       'the compounds fill most of the view: ' + Math.round(100 * rows / (f.hi - f.lo)) + '%');
}

console.log('a track with nothing stacked on it is framed as it always was');
{
    const f = frame(mkTrack([]));
    ok(f.lo === -5 && f.hi === 1, 'the old window, unchanged: ' + f.lo + '..' + f.hi);
    const z = frame(mkTrack([0, 0, 0]));
    ok(z.lo === -5 && z.hi === 1, 'and compounds all on the baseline change nothing either');
}

console.log('and it cannot be taken down by a track it cannot read');
{
    ok(frame({ tgraph: { yi: 0 } }).hi === 1, 'no oligos array at all');
    const odd = mkTrack([]);
    odd.oligos = [null, { y: 'x' }, { y: NaN }, {}];
    ok(frame(odd).hi === 1, 'and rows with no usable y are ignored rather than thrown on');
    const one = mkTrack([0.2, NaN, 0.44]);
    ok(frame(one).hi > 0.44, 'while the usable ones still count: ' + frame(one).hi);
}

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
process.exit(fails ? 1 : 0);
