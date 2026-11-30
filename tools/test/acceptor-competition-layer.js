// THE COMPETING ACCEPTORS ON THE TRACK, AT THE RIGHT COORDINATES.
//
//     node tools/test/acceptor-competition-layer.js
//
// Two coordinate traps live here and both draw something plausible when wrong:
//
//   - THE BAR IS THE CONSEQUENCE, NOT THE SITE. An acceptor is two bases, which is less
//     than a pixel at gene zoom. Widening a site marker so it can be seen draws a 2 nt
//     feature as a 200 nt one. What has real width is the stretch between the site and the
//     exon's 5' end: the bases the exon would gain or lose.
//   - THE MINUS STRAND. The gained stretch runs the other way in genomic coordinates, and
//     an interval built as if it were plus-strand lands on the far side of the exon --
//     a bar in the wrong intron, which looks like a finding.
//
// It also pins the band: a layer's y runs 0..1 and a ladder that steps past 1 puts its top
// lanes off the track, which is what the BLAST layer did.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
let STUB = {};
// TWO MODULE SHAPES, AND THIS HARNESS HAS TO KNOW THEM APART -- the same loader
// tools/test/blast-layer.js uses, for the same reason. An EXPRESSION body is a function the
// engine calls with the args. A STATEMENT body (track-layer.js, track.js and a few others)
// has already run by the time it returns, and what track-layer.js returns is a CLASS.
// Calling it the way an expression module is called throws, the layer module catches that
// and reports "the layer class could not be loaded", and the test then sees a plausible
// refusal instead of its own harness bug. Which is exactly what happened here first.
const load = async (p, ...a) => {
    if (Object.prototype.hasOwnProperty.call(STUB, p)) return STUB[p](...a);
    const src = fs.readFileSync(p, 'utf8');
    try {
        const f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {});
        return (typeof f === 'function') ? f(...a) : f;
    } catch (e) {
        if (!/Unexpected token/.test('' + (e && e.message))) throw e;
        return await new AF('exec', 'args', core + '\n' + src)(load, {});
    }
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

// A track 64 kb wide, which is the case that broke it: the window is a few hundred bases
// inside it, and a layer built over the window's own span gets stretched across the whole
// track by the per-frame setWidth in track.js.
const T_XI = 0, T_XF = 64000;
const mkTrack = () => {
    const t = { name: 'STMN2', xi: T_XI, xf: T_XF, track_layers: [] };
    t.addLayer = (l) => { t.track_layers.push(l); };
    return t;
};
const mkGraph = () => ({ setMessage() { }, wake() { } });

const row = (x, score, distance, shift, inFrame, self) => ({
    x: x, score: score, distance: distance, shift: shift, inFrame: inFrame,
    near: !!self, isAuthentic: !!self, rank: 1, outOf: 4, percentile_track: 84.21,
    side: self ? 'the annotated acceptor' : (distance < 0 ? 'upstream, in the intron' : 'downstream'),
    where: 'in the intron'
});

// Plus strand: exon 1000..1200, acceptor AG at 998/999, a 0.9993 rival 160 nt upstream at
// 838, a 0.0872 well under the floor, and a 0.84 downstream inside the exon.
const PLUS = {
    ok: true, plus: true, window: 300, anchor: 998,
    exon: { lo: 1000, hi: 1200, name: 'exon 16' },
    authentic: { x: 998, score: 0.9998, rank: 1, percentile_track: 84.21 },
    rival: { x: 838, score: 0.9993, distance: -160, shift: -160, inFrame: false },
    outOf: 4, headline: 'h',
    rows: [
        row(998, 0.9998, 0, 0, true, true),
        row(838, 0.9993, -160, -160, false, false),
        row(746, 0.0872, -252, -252, true, false),
        row(1058, 0.84, 60, 60, true, false)
    ]
};

const draw = (t, g, res) => load('baja/bio/splicing/acceptor-competition-layer.js',
    g, t, { name: res.exon.name }, res);

(async () => {
    STUB['baja/bio/decor-help.js'] = async () => ({});

    let t = mkTrack(), g = mkGraph();
    let made = await draw(t, g, PLUS);
    ok(made && made.layer, 'it draws: ' + JSON.stringify(made));
    ok(t.track_layers.length === 1, 'and attaches exactly one layer');
    const L = t.track_layers[0];
    const iv = L.intervals || [];
    ok(iv.length === 3, 'three bars: the acceptor and the two sites above the floor, not the '
        + '0.0872: ' + iv.length);
    ok(made.below_floor === 1, 'and the one below the floor is counted, not dropped quietly: '
        + made.below_floor);

    const at = (x1, x2) => iv.find((i) => Math.min(i.x1, i.x2) === x1 && Math.max(i.x1, i.x2) === x2);

    // ---- THE LAYER'S FRAME IS THE TRACK'S, NOT THE DATA'S ---------------------------------
    // Every frame the track sets its layers' screen width to the TRACK's width, while the
    // layer's x range stays whatever the constructor got. A layer built over its own data
    // span is therefore stretched from that span across the whole track: a 221-base window
    // on a 64 kb gene drew its first bar as a line across the entire screen. The intervals
    // are in track coordinates either way; only the frame they are read against changes.
    ok(L.tgraph && +L.tgraph.xmin === T_XI && +L.tgraph.xmax === T_XF,
        'the layer spans the track, not the window: '
        + (L.tgraph ? (L.tgraph.xmin + '..' + L.tgraph.xmax) : 'no tgraph')
        + ' against ' + T_XI + '..' + T_XF);
    ok(L.minIntervalPx > 0,
        'and a two-base acceptor bar has a painted-width floor so it is not sub-pixel: '
        + L.minIntervalPx);

    // ---- THE ACCEPTOR IS ITS OWN TWO BASES ------------------------------------------------
    ok(!!at(998, 999), 'the acceptor is drawn as the two bases of its own AG: '
        + JSON.stringify(iv.map((i) => [i.x1, i.x2])));

    // ---- A RIVAL'S BAR IS THE STRETCH IT WOULD ADD OR REMOVE ------------------------------
    // 838 is 160 nt upstream of the exon's first base at 1000, so the bar runs 838..1000 and
    // is the 160-odd bases the exon would GAIN. Not a 2 nt tick at 838.
    const up = at(838, 1000);
    ok(!!up, 'the upstream rival spans from its own AG to the exon 5′ end: '
        + JSON.stringify(iv.map((i) => [i.x1, i.x2])));
    // addInterval stores the label as `t`, which is also what the renderer draws.
    ok(up && /would add 160 nt/.test('' + (up.t || '')),
        'and its label says what it would do, not just its score: ' + (up && up.t));

    // The downstream one ends at the exon start too, from inside the exon.
    ok(!!at(1000, 1059) || !!at(1000, 1058),
        'the downstream rival spans from the exon 5′ end to its own AG: '
        + JSON.stringify(iv.map((i) => [i.x1, i.x2])));
    ok(iv.some((i) => /would remove 60 nt/.test('' + (i.t || ''))),
        'labelled as a removal, since a site inside the exon shortens it: '
        + iv.map((i) => i.t).join(' | '));

    // ---- NOTHING LEAVES THE 0..1 BAND -----------------------------------------------------
    ok(iv.every((i) => i.y >= 0 && i.y <= 1),
        'every bar is inside the layer’s own y band: '
        + iv.map((i) => i.y.toFixed(2)).join(', '));
    ok(L.allowStackedIntervals === true,
        'stacked intervals are allowed, since two rivals both end at the exon 5′ end');

    // ---- COLOUR MEANS WHAT IT MEANS EVERYWHERE ELSE ---------------------------------------
    const cols = (L.intervalColors || L.interval_colors || {});
    const allCols = JSON.stringify(cols) + JSON.stringify(iv);
    ok(/54,209,196/.test(allCols), 'the acceptor is teal');
    ok(/232,116,59/.test(allCols), 'the rival that reaches it is orange');
    ok(/111,148,168/.test(allCols), 'and the one that does not is grey-blue');

    // ---- A RERUN REPLACES ITS OWN LAYER, A DIFFERENT EXON ADDS ONE ------------------------
    await draw(t, g, PLUS);
    ok(t.track_layers.length === 1, 'running it again for the same exon replaces that layer: '
        + t.track_layers.length);
    const other = JSON.parse(JSON.stringify(PLUS));
    other.exon.name = 'exon 17';
    await draw(t, g, other);
    ok(t.track_layers.length === 2, 'a different exon gets its own layer: ' + t.track_layers.length);

    // ---- THE MINUS STRAND -----------------------------------------------------------------
    // Mirrored: the exon runs 1200 down to 1000, its 5' end is 1200, the acceptor AG is at
    // 1202/1201 and a rival 160 nt upstream is at 1362. The gained stretch is 1200..1362,
    // on the other side of the exon from the plus-strand case.
    const MINUS = {
        ok: true, plus: false, window: 300, anchor: 1202,
        exon: { lo: 1000, hi: 1200, name: 'exon 16' },
        authentic: { x: 1202, score: 0.9998, rank: 1, percentile_track: 84.21 },
        rival: { x: 1362, score: 0.9993, distance: -160, shift: -160, inFrame: false },
        outOf: 3, headline: 'h',
        rows: [
            row(1202, 0.9998, 0, 0, true, true),
            row(1362, 0.9993, -160, -160, false, false)
        ]
    };
    t = mkTrack(); g = mkGraph();
    await draw(t, g, MINUS);
    const miv = t.track_layers[0].intervals || [];
    const spans = miv.map((i) => [Math.min(i.x1, i.x2), Math.max(i.x1, i.x2)]);
    ok(spans.some((s) => s[0] === 1201 && s[1] === 1202),
        'the minus-strand acceptor is its own AG at 1201-1202: ' + JSON.stringify(spans));
    // 1361 and 1362 are the two bases of that AG, so the span reaches 1362, not 1361.
    ok(spans.some((s) => s[0] === 1200 && s[1] === 1362),
        'and the gained stretch runs from the exon 5′ end OUTWARD, not across the exon: '
        + JSON.stringify(spans));
    ok(!spans.some((s) => s[0] < 1000 && s[1] > 1000),
        'nothing is drawn across the far end of the exon, which is what a plus-strand '
        + 'assumption would produce');

    // ---- A TRACK WITH NO RANGE ------------------------------------------------------------
    // Without xi/xf there is no frame to draw against, and guessing one is how the stretch
    // got in. This fixture is also what the test itself used to pass, which is why it missed
    // the bug entirely.
    const noRange = mkTrack(); delete noRange.xi; delete noRange.xf;
    made = await draw(noRange, mkGraph(), PLUS);
    ok(made === null && noRange.track_layers.length === 0,
        'a track with no coordinate range draws nothing rather than a stretched layer');

    // ---- NOTHING WORTH DRAWING ------------------------------------------------------------
    const weak = JSON.parse(JSON.stringify(PLUS));
    weak.rows = [row(746, 0.08, -252, -252, true, false)];
    weak.authentic = { x: 998, score: null, rank: null };
    t = mkTrack();
    made = await draw(t, mkGraph(), weak);
    ok(made === null && t.track_layers.length === 0,
        'a window with nothing above the floor draws no layer at all rather than an empty one');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
