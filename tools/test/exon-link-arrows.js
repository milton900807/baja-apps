// THE ARROWS BETWEEN MATCHED EXONS LAND ON THE BLOCKS THEY POINT AT.
//
//     node tools/test/exon-link-arrows.js
//
// An arrow is drawn from a bar on one track's match layer to its partner on another's. Both
// ends have to be worked out in the SAME coordinate space, and there are two in play:
//
//   a LAYER's grid is fed canvas pixels every frame by its track
//     (track.js: l.setXi(graph.X(...)), l.setYi(graph.Y(...))), so layer.tgraph.X() returns
//     a pixel;
//   a TRACK's grid is world space, and the track's own drawing is graph.X(tgraph.X(v)) --
//     two steps.
//
// The renderer took the partner's TRACK grid and read it like a layer grid, so the far end
// of every arrow was a world coordinate used as a pixel. It was quietly wrong all along and
// became obvious when a track was moved and the two spaces stopped overlapping by accident.
//
// This drives the real renderer against two tracks at different heights and asserts where
// the arrow actually landed -- then MOVES one track and asserts it followed.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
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

// A canvas that records every path point, so where a curve actually went can be read back.
const mkCtx = () => ({
    moves: [], curves: [], tris: [],
    save() { }, restore() { }, beginPath() { }, closePath() { }, stroke() { }, fill() { },
    setLineDash() { }, measureText: () => ({ width: 10 }),
    moveTo(x, y) { this.moves.push({ x, y }); },
    lineTo(x, y) { this.tris.push({ x, y }); },
    bezierCurveTo(a, b, c, d, x, y) { this.curves.push({ x, y }); },
    arc() { }, ellipse() { }, fillRect() { }, strokeRect() { }, fillText() { },
    createLinearGradient: () => ({ addColorStop() { } }),
    canvas: { width: 1600, height: 900 }
});

let ML = null;
(async () => {
    const TrackLayer = await load('baja/bio/track-layer.js');
    ok(typeof TrackLayer === 'function', 'the layer class loads');

    // TWO TRACKS AT DIFFERENT HEIGHTS, each with its own world grid, exactly as the editor
    // has them: the track's grid is world space and the graph converts to pixels.
    const mkTrackGrid = (yTop) => ({
        xi: 0, yi: yTop, width: 2000, height: 1,
        X: (v) => v,                         // world x == genomic here, for a readable test
        Y: (v) => yTop + (1 - v) * 1         // world y: v=1 at the top of the band
    });
    // The graph: world -> pixels. y is scaled hard so a mistake of a whole band is obvious.
    const graph = {
        X: (w) => w * 0.5,
        Y: (w) => w * 100,
        screenHeight: (h) => Math.abs(h) * 100,
        screenWidth: (w) => w * 0.5,
        grid: { width: 1600, height: 900, xmin: 0, xmax: 4000, X: (w) => w * 0.5, Y: (w) => w * 100 },
        inFrame: () => true,
        wake() { }, rescale() { },
        drawLine() { }, drawVerticalLine() { }, drawString() { }, drawScreenText() { },
        screenY: (y) => y, screenX: (x) => x
    };

    // What track.js does to a layer every frame before drawing it.
    const syncLayer = (layer, tgrid) => {
        layer.setXi(graph.X(tgrid.xi));
        layer.setYi(graph.Y(tgrid.yi));
        layer.setHeight(graph.screenHeight(tgrid.height));
        layer.setWidth(graph.screenWidth(tgrid.width));
        layer.tgraph.rescale && layer.tgraph.rescale();
    };

    const build = (yTopA, yTopB) => {
        const gA = mkTrackGrid(yTopA), gB = mkTrackGrid(yTopB);
        const layA = new TrackLayer('A_matches', 0, 0, 2000, 1);
        const layB = new TrackLayer('B_matches', 0, 0, 2000, 1);
        layA.allowStackedIntervals = true; layB.allowStackedIntervals = true;
        layA.addInterval(100, 200, 0.5, 'e1');
        layB.addInterval(900, 1000, 0.5, 'e1');
        const trackB = { name: 'B', tgraph: gB };
        syncLayer(layA, gA); syncLayer(layB, gB);
        return { layA, layB, gA, gB, trackB };
    };

    // Drive the real link pass. It is its own method precisely so this is possible:
    // inside draw() it needs most of the renderer stubbed before it runs a single line,
    // which is why the thing that was wrong here had no test that could reach it.
    const arrowEnd = async (layA, links) => {
        layA.links = links;
        const ctx = mkCtx();
        layA.__drawLinks(ctx, graph);
        return ctx;
    };

    // ---- WITH THE PARTNER LAYER -----------------------------------------------------------
    let B = build(2, 6);
    let ctx = await arrowEnd(B.layA, [{
        x1: 100, x2: 200, y: 0.5, track: B.trackB, toLayer: B.layB,
        ox1: 900, ox2: 1000, oy: 0.5, color: 'red', width: 2, head: 6
    }]);
    ok(ctx.curves.length === 1, 'one arrow is drawn');
    const end = ctx.curves[0];
    const wantX = B.layB.tgraph.X(950);
    const wantY = B.layB.tgraph.Y(0.5);
    ok(Math.abs(end.x - wantX) < 0.01,
        'its far end is on the partner bar in x: ' + end.x + ' vs ' + wantX);
    ok(Math.abs(end.y - wantY) < 0.01,
        'and in y: ' + end.y + ' vs ' + wantY);

    // THE BUG, STATED AS AN ASSERTION. Reading the partner's TRACK grid like a layer grid
    // gives a world coordinate used as a pixel -- which is nowhere near the bar.
    const wrongY = B.gB.Y(0.5);
    ok(Math.abs(wantY - wrongY) > 50,
        'and that is nowhere near what the track grid alone would have given ('
        + wantY + ' vs ' + wrongY + ')');

    // ---- AND IT FOLLOWS WHEN A TRACK MOVES --------------------------------------------------
    // The reported symptom: move a track and the arrows cannot find their destination.
    const moved = build(2, 14);
    const ctx2 = await arrowEnd(moved.layA, [{
        x1: 100, x2: 200, y: 0.5, track: moved.trackB, toLayer: moved.layB,
        ox1: 900, ox2: 1000, oy: 0.5, color: 'red', width: 2, head: 6
    }]);
    ok(ctx2.curves.length === 1, 'the arrow is still drawn after the track moves');
    const end2 = ctx2.curves[0];
    ok(Math.abs(end2.y - moved.layB.tgraph.Y(0.5)) < 0.01,
        'and still lands on the partner bar: ' + end2.y);
    ok(Math.abs(end2.y - end.y) > 100,
        'having actually moved with it, rather than staying where it was');
    ok(Math.abs(end2.x - end.x) < 0.01, 'while x is unchanged, because only y moved');

    // ---- NO PARTNER LAYER: CONVERTED, NOT MIXED ---------------------------------------------
    // Older links carry only the track. The far end must still be converted through the
    // graph rather than read as though it were already pixels.
    const C = build(2, 6);
    const ctx3 = await arrowEnd(C.layA, [{
        x1: 100, x2: 200, y: 0.5, track: C.trackB,
        ox1: 900, ox2: 1000, oy: 0.5, color: 'red', width: 2, head: 6
    }]);
    ok(ctx3.curves.length === 1, 'a link with only a track still draws');
    const end3 = ctx3.curves[0];
    ok(Math.abs(end3.x - graph.X(C.gB.X(950))) < 0.01,
        'with x converted through the graph, not used raw: ' + end3.x);
    ok(Math.abs(end3.x - C.gB.X(950)) > 1,
        'which is a different number from the raw world coordinate');

    // ---- THE LINK CARRIES THE PARTNER LAYER -------------------------------------------------
    ML = await load('baja/bio/match-layer.js');
    const tA = { name: 'A', tgraph: mkTrackGrid(2), track_layers: [], addLayer(l) { this.track_layers.push(l); } };
    const tB = { name: 'B', tgraph: mkTrackGrid(6), track_layers: [], addLayer(l) { this.track_layers.push(l); } };
    const opt = { suffix: '_exons_matches', dataType: 'SEQSIM' };
    const lA = ML.draw(tA, [{ n: 1, x1: 100, x2: 200, identity: 0.9 }], opt);
    const lB = ML.draw(tB, [{ n: 1, x1: 900, x2: 1000, identity: 0.9 }], opt);
    const n = ML.link(lA, tA, tB, [{ n: 1, x1: 100, x2: 200, ox1: 900, ox2: 1000 }], { toLayer: lB });
    ok(n === 1, 'a link is made');
    ok(lA.links[0].toLayer === lB, 'and it carries the layer at the far end, not just the track');
    ok(lA.links[0].track === tB, 'alongside the track, which is still what says it has gone');

    // ---- A LINK OUT OF A SAVED FILE POINTS AT THE LIVE TRACK, NOT A HUSK -----------------
    //
    // `links` is an ordinary field on a layer and a layer is saved, so a live Track stored
    // on a link went INTO the document and came back carrying whatever coordinates it had
    // when it was saved. The arrows then pointed at where that track used to be. This is
    // that round trip: serialise the links, bring them back, and check the arrow lands on
    // the track that is on the canvas now.
    // Built by the real ML.link, because what keeps the live objects out of the file is how
    // that function defines them -- a hand-written literal here would test the literal.
    const S = build(2, 6);
    S.layB.data_type = 'SEQSIM';
    S.trackB.track_layers = [S.layB];
    ML.link(S.layA, { name: 'A' }, S.trackB,
        [{ n: 1, x1: 100, x2: 200, ox1: 900, ox2: 1000 }], { toLayer: S.layB });
    const revived = JSON.parse(JSON.stringify(S.layA.links));
    ok(revived[0].track === undefined,
        'a round trip through the file leaves no live track on the link');
    ok(revived[0].toTrackName === 'B', 'but the name of it survives');

    // The canvas as it is NOW: the partner track has moved since the file was written.
    const now = build(2, 14);
    now.trackB.name = 'B';
    now.layB.name = S.layB.name;
    now.layB.data_type = 'SEQSIM';
    const gene = { track: [{ name: 'A', track_layers: [now.layA] }, now.trackB] };
    now.trackB.track_layers = [now.layB];
    const ctxS = mkCtx();
    now.layA.links = revived;
    now.layA.__drawLinks(ctxS, Object.assign({}, graph, { __gene: gene, track: gene.track }));
    ok(ctxS.curves.length === 1, 'the revived link still draws an arrow');
    const faceOf = (grid, toward) => {
        const lo = grid.Y(0), hi = grid.Y(1);
        return (Math.abs(lo - toward) <= Math.abs(hi - toward)) ? lo : hi;
    };
    ok(Math.abs(ctxS.curves[0].y - faceOf(now.layB.tgraph, now.layA.tgraph.Y(0.5))) < 0.01,
        'landing on the track as it is now, not where the file said it was: ' + ctxS.curves[0].y);

    // A partner that is no longer on the canvas is dropped, not drawn at a guess.
    const ctxGone = mkCtx();
    now.layA.__drawLinks(ctxGone, Object.assign({}, graph,
        { __gene: { track: [{ name: 'A', track_layers: [now.layA] }] } }));
    ok(ctxGone.curves.length === 0,
        'and a partner that has left the canvas is dropped rather than drawn somewhere wrong');

    // ---- THE ROOT LEAVES BY THE EDGE FACING THE PARTNER, NOT ACROSS THE EXON --------------
    //
    // Both ends used to sit at the MIDDLE of their band, so the curve set off through the
    // middle of the track it was leaving and crossed the bars, the labels and the exons on
    // its way out: the arrow drawn over the very thing it was about.
    //
    // Driven both ways round, because the fix is not "use the bottom": it is "use the edge
    // nearer the other track", and a rule that only works when the partner is below is a
    // rule that is upside down half the time.
    const edges = (lay) => [lay.tgraph.Y(0), lay.tgraph.Y(1)];
    const run = async (yA, yB) => {
        const E = build(yA, yB);
        const c = mkCtx();
        E.layA.links = [{
            x1: 100, x2: 200, track: E.trackB, toLayer: E.layB,
            ox1: 900, ox2: 1000, color: 'red', width: 2, head: 6
        }];
        E.layA.__drawLinks(c, graph);
        return { E: E, start: c.moves[c.moves.length - 1], end: c.curves[0] };
    };

    // Partner BELOW on screen.
    let R = await run(6, 2);
    let [a0, a1] = edges(R.E.layA);
    let far = R.E.layB.tgraph.Y(0.5);
    ok(R.start && Math.abs(R.start.y - (Math.abs(a0 - far) <= Math.abs(a1 - far) ? a0 : a1)) < 0.01,
        'with the partner below, the root is on the edge nearer it');
    ok(Math.abs(R.start.y - R.E.layA.tgraph.Y(0.5)) > 0.01,
        'and not in the middle of the band, which is what crossed the exon');

    // Partner ABOVE on screen: the root has to move to the other edge.
    const below = R.start.y;
    R = await run(6, 14);
    [a0, a1] = edges(R.E.layA);
    far = R.E.layB.tgraph.Y(0.5);
    ok(R.start && Math.abs(R.start.y - (Math.abs(a0 - far) <= Math.abs(a1 - far) ? a0 : a1)) < 0.01,
        'with the partner above, it is on the other edge');
    ok(Math.abs(R.start.y - below) > 0.01,
        'so the root really does swap ends rather than always using one of them');

    // The far end does the same, facing back.
    ok(R.end && Math.abs(R.end.y - R.E.layB.tgraph.Y(0.5)) > 0.01,
        'and the far end lands on an edge too, not in the middle of the partner');

    // AN EXPLICIT HEIGHT IS STILL HONOURED. This only decides what "no preference" means.
    const P = build(2, 6);
    const cp = mkCtx();
    P.layA.links = [{
        x1: 100, x2: 200, y: 0.5, oy: 0.5, track: P.trackB, toLayer: P.layB,
        ox1: 900, ox2: 1000, color: 'red', width: 2, head: 6
    }];
    P.layA.__drawLinks(cp, graph);
    ok(Math.abs(cp.moves[cp.moves.length - 1].y - P.layA.tgraph.Y(0.5)) < 0.01,
        'a caller that asks for a height still gets exactly that height');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
