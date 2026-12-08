// WHERE THE SELECTION IS, WHEN YOU CANNOT SEE THE COMPOUNDS.
//
//     node tools/test/selection-markers-zoomed-out.js
//
// Zoomed out to a whole 110 KB design a compound is a pixel or two wide. A selection of 43 out
// of 210 was therefore invisible: the panel said there was one and the canvas did not say
// where, so the only way to find them was to zoom in somewhere and hope.
//
// track-flexi.js now draws a marker above each selected compound -- a stem and a caret pointing
// down at it -- at a FIXED size, so it survives a compound that is one pixel wide. What this
// pins down is that it keys on o.selected rather than on highlight__, that it is fixed-size
// rather than scaled, and that it draws nothing for an unselected compound.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// track-flexi.js is a statement body that needs most of the editor to load, so the drawing
// block is lifted out by source and run against a recording context. That means these
// assertions run against the real text rather than a copy of it that could drift.
const src = fs.readFileSync('baja/bio/track-flexi.js', 'utf8');
const at = src.indexOf('if (o.selected) {');
ok(at > 0, 'the selection marker block is in the zoomed-out draw');
const endMark = src.indexOf('if (o.flagReason) __flagged.push', at);
ok(endMark > at, 'and sits in the loop that draws each compound as a line');
const block = src.slice(at, endMark);
const draw = new Function('o', 'ctx', 'xa', 'xb', 'yy', block);

const recorder = () => {
    const calls = [];
    const pts = [];
    return {
        calls: calls, pts: pts,
        save() { calls.push('save'); }, restore() { calls.push('restore'); },
        beginPath() { calls.push('beginPath'); }, stroke() { calls.push('stroke'); },
        moveTo(x, y) { calls.push('moveTo'); pts.push([x, y]); },
        lineTo(x, y) { calls.push('lineTo'); pts.push([x, y]); },
        set strokeStyle(v) { this.__stroke = v; }, get strokeStyle() { return this.__stroke; },
        set lineWidth(v) { this.__lw = v; }, get lineWidth() { return this.__lw; },
        set shadowBlur(v) { }, get shadowBlur() { return 0; }
    };
};

// ---- A SELECTED COMPOUND IS MARKED ---------------------------------------------------------
let ctx = recorder();
draw({ selected: true }, ctx, 500, 502, 300);
ok(ctx.pts.length >= 2, 'it draws: ' + ctx.pts.length + ' points');
ok(ctx.calls.indexOf('stroke') >= 0, 'and strokes them');
ok(ctx.__stroke === '#ff8c42', 'in the selection orange: ' + ctx.__stroke);
// The stem sits ABOVE the compound row, so it is not lost among the compounds themselves.
const ys = ctx.pts.map((p) => p[1]);
ok(Math.max.apply(null, ys) < 300, 'entirely above the row it points at: max y ' + Math.max.apply(null, ys));
// And it points DOWN at the compound: the caret's tip is its lowest point.
const tip = Math.max.apply(null, ys);
ok(tip === 300 - 4, 'with the tip just above the compound: ' + tip);
ok(ctx.calls[0] === 'save' && ctx.calls[ctx.calls.length - 1] === 'restore',
   'and it restores the context, so nothing after it inherits the stroke');

// ---- AN UNSELECTED COMPOUND IS NOT -----------------------------------------------------------
ctx = recorder();
draw({ selected: false }, ctx, 500, 502, 300);
ok(ctx.pts.length === 0, 'an unselected compound draws no marker: ' + ctx.pts.length);
ctx = recorder();
draw({}, ctx, 500, 502, 300);
ok(ctx.pts.length === 0, 'and neither does one with no flag at all');
// highlight__ is the lasso's own mechanism and is NOT what this reads: its __lassoSelection
// bookkeeping restores it, and setting it from elsewhere leaves compounds stuck highlighted.
ctx = recorder();
draw({ highlight__: '#ff8c42' }, ctx, 500, 502, 300);
ok(ctx.pts.length === 0, 'a lasso highlight alone does not draw the selection marker');

// ---- FIXED SIZE, SO A ONE-PIXEL COMPOUND STILL GETS A VISIBLE MARKER ---------------------------
const widthOf = (xa, xb) => {
    const c = recorder();
    draw({ selected: true }, c, xa, xb, 300);
    const xs = c.pts.map((p) => p[0]);
    return Math.max.apply(null, xs) - Math.min.apply(null, xs);
};
const heightOf = (xa, xb) => {
    const c = recorder();
    draw({ selected: true }, c, xa, xb, 300);
    const y = c.pts.map((p) => p[1]);
    return Math.max.apply(null, y) - Math.min.apply(null, y);
};
ok(widthOf(500, 501) === widthOf(500, 900),
   'the marker is the same width for a 1px compound and a 400px one: '
   + widthOf(500, 501) + ' vs ' + widthOf(500, 900));
ok(heightOf(500, 501) === heightOf(500, 900), 'and the same height');
ok(widthOf(500, 501) >= 6, 'and wide enough to see: ' + widthOf(500, 501) + 'px');

// Centred on the compound, so a cluster of them reads as a row of carets over the cluster.
{
    const c = recorder();
    draw({ selected: true }, c, 100, 140, 300);
    const xs = c.pts.map((p) => p[0]);
    const mid = (Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2;
    ok(Math.abs(mid - 120) <= 0.5, 'centred on the compound: ' + mid + ' for a span of 100..140');
}

// ---- AND IT IS IN THE ZOOMED-OUT PATH, WHICH IS THE WHOLE POINT ---------------------------------
ok(/__drawFlagLabels\(graph, ctx, __flagged\)/.test(src.slice(at, at + 4000)),
   'the block is in the same loop as the flag labels, which is the far-zoom draw');
// The reasoning sits in the comment ABOVE the block, so it is looked for there rather than in
// the extracted body.
// Matched on a phrase that sits on ONE line: the comment wraps, and every continuation
// carries a // prefix, so a phrase spanning the break never matches.
ok(/belongs to the lasso, whose __lassoSelection bookkeeping restores it/
    .test(src.slice(Math.max(0, at - 1600), at)),
   'and says why it reads o.selected rather than the lasso flag');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
process.exit(fails ? 1 : 0);
