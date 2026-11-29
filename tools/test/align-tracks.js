// "LEFT JUSTIFY ALL" DOES SOMETHING.
//
//     node tools/test/align-tracks.js
//
// It was turned down with "the editor does not have an operation to align track left edges",
// which was true, and the whole of the problem.
//
// Three things are easy to get wrong here and all of them are quiet:
//
//   - MOVING SOMETHING VERTICALLY. put_tracks_together lines tracks up AND stacks them. For
//     "left justify" the vertical order is something the user arranged and is not ours.
//   - CHANGING THE SCALE BY ACCIDENT. A grid draws base b at
//     xi + (b - xmin) * width / (xmax - xmin), so handing a track another's xmin/xmax
//     rescales it. put-tracks-together.js learned that on a track cut out of a gene.
//   - CLAIMING MORE THAN WAS DONE. Lining up the left edges of tracks drawn at different
//     bases per pixel makes them agree at ONE point and drift apart to the right, which
//     reads as a difference between the genes rather than the drawing.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

const mkTrack = (name, xi, yi, width, from, to) => ({
    name: name, xi: from, xf: to,
    tgraph: {
        xi: xi, yi: yi, width: width, xmin: from, xmax: to,
        setxmin(v) { this.xmin = v; }, setxmax(v) { this.xmax = v; }, rescale() { this.rescaled = true; }
    }
});
const mkGraph = (ts) => ({ track: ts, wake() { }, rescale() { } });

(async () => {
    // ---- EVERY TRACK GETS THE SAME LEFT EDGE ---------------------------------------------
    // A is 0.1 px per base, C is 0.1, B is 0.05 -- deliberately the odd one out, so the
    // report about drift below has something true to report. Three tracks that happen to
    // share a scale would make that assertion pass for the wrong reason.
    let a = mkTrack('A', 40, 10, 800, 0, 8000);
    let b = mkTrack('B', 220, 6, 200, 0, 4000);
    let c = mkTrack('C', 95, 2, 600, 1000, 7000);
    let g = mkGraph([a, b, c]);
    let r = await load('baja/bio/align-tracks.js', g, null, {});

    ok(!r.error, 'it runs on all the tracks with none named');
    ok(a.tgraph.xi === 40 && b.tgraph.xi === 40 && c.tgraph.xi === 40,
        'all three left edges are the same: ' + [a, b, c].map((t) => t.tgraph.xi).join(','));
    // THE LEFTMOST, so nothing moves right and the board does not appear to slide away.
    ok(r.x === 40, 'and it is the leftmost edge that was already there, not an invented one');
    ok(r.moved === 2 && r.names.indexOf('A') < 0, 'the track already there did not move');

    // ---- AND NOTHING MOVED VERTICALLY -----------------------------------------------------
    ok(a.tgraph.yi === 10 && b.tgraph.yi === 6 && c.tgraph.yi === 2,
        'no track moved up or down: that order is the user\'s');

    // ---- EACH KEEPS ITS OWN COORDINATE WINDOW ---------------------------------------------
    // Handing a track another's xmin/xmax rescales it by the ratio of the two spans.
    ok(c.tgraph.xmin === 1000 && c.tgraph.xmax === 7000,
        'a track numbered in genomic coordinates keeps its own window: '
        + c.tgraph.xmin + '-' + c.tgraph.xmax);
    ok(b.tgraph.width === 200, 'and its own width, since the scale was not asked about');

    // ---- IT SAYS THE SCALES STILL DISAGREE ------------------------------------------------
    ok(/drift apart to the right/.test(r.text),
        'the report says they agree at the left edge and nowhere else');
    ok(r.drift === true, 'and that is a measured fact, not a disclaimer');
    ok(/same scale/.test(r.text), 'with the way to fix it named');

    // ---- SAME SCALE WHEN ASKED ------------------------------------------------------------
    a = mkTrack('A', 40, 10, 800, 0, 8000);      // 0.1 px per base
    b = mkTrack('B', 220, 6, 400, 0, 4000);      // 0.1 px per base
    c = mkTrack('C', 95, 2, 600, 1000, 7000);    // 0.1 px per base
    b.tgraph.width = 200;                        // 0.05: the odd one out
    g = mkGraph([a, b, c]);
    r = await load('baja/bio/align-tracks.js', g, null, { sameScale: true });
    ok(r.sameScale === true, 'it can match the scales too');
    ok(Math.abs(b.tgraph.width - 400) < 1e-6,
        'the odd one is redrawn at the shared scale: ' + b.tgraph.width);
    ok(Math.abs(a.tgraph.width - 800) < 1e-6,
        'and a longer track reaches further right rather than being squeezed to one width');
    ok(r.drift === false && !/drift apart/.test(r.text), 'and nothing is said about drift');
    ok(/one scale/.test(r.text), 'it says what it did instead');

    // ---- NAMED TRACKS ONLY ------------------------------------------------------------------
    a = mkTrack('A', 40, 10, 800, 0, 8000);
    b = mkTrack('B', 220, 6, 400, 0, 4000);
    c = mkTrack('C', 95, 2, 600, 1000, 7000);
    g = mkGraph([a, b, c]);
    r = await load('baja/bio/align-tracks.js', g, [b, c], {});
    ok(b.tgraph.xi === 95 && c.tgraph.xi === 95, 'two named tracks line up with each other');
    ok(a.tgraph.xi === 40, 'and a track that was not named is left where it was');

    // ---- REFUSALS BY NAME --------------------------------------------------------------------
    r = await load('baja/bio/align-tracks.js', mkGraph([mkTrack('A', 40, 10, 800, 0, 8000)]), null, {});
    ok(r.error && /only one track/.test(r.error),
        'one track alone is a refusal with a reason, not a no-op that looks like success');
    r = await load('baja/bio/align-tracks.js', mkGraph([]), null, {});
    ok(r.error && /no tracks/.test(r.error), 'and an empty canvas says so');
    r = await load('baja/bio/align-tracks.js', null, null, {});
    ok(r.error, 'and no canvas at all is an error rather than a throw');

    // A track with no layout is counted and said, not silently skipped.
    a = mkTrack('A', 40, 10, 800, 0, 8000);
    b = mkTrack('B', 220, 6, 400, 0, 4000);
    const odd = { name: 'odd', xi: 0, xf: 10 };
    r = await load('baja/bio/align-tracks.js', mkGraph([a, b, odd]), null, {});
    ok(r.aligned === 2, 'a track with no layout is not counted as aligned');
    ok(/no layout to move/.test(r.text), 'and is reported rather than quietly dropped');

    // ---- IT IS REACHABLE FROM A PROMPT ----------------------------------------------------
    const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    ok(/name: 'align_tracks'/.test(cap), 'the editor has an operation for it');
    ok(/left justify all/.test(cap), 'under the words it was asked for in');
    ok(/align the tracks|line up the left edges/.test(cap), 'and the other ways of asking');
    ok(/put_tracks_together instead/.test(cap),
        'and says which operation to use when the request also means stacking them');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
