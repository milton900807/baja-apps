// ROOM FOR THE OFF-TARGET LABELS BEFORE THEY ARRIVE.
//
//     node tools/test/spread-compound-rows.js
//
// The off-target gene symbols are drawn 30 px above each compound in 10 px type, so a row
// needs about 44 px of headroom. The designer packs compounds 0.12 world units apart, which
// is 44 px at one particular zoom and less at the zoom somebody runs off-targets from: twenty
// compounds stack into a diagonal where every name is written across the compound above it,
// and the labels arrive unreadable, which is the thing the run is for watching.
//
// The step is MEASURED rather than picked, because a constant is what put them this close: a
// bigger constant would be too far apart at one zoom and still too close at another. These
// pin that it widens from the pixels the label needs, that it only ever widens, and that it
// moves rows and nothing else.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

// A graph and a track whose scales say how many world units a pixel is. pxPerWorld is the
// only thing that decides the answer, so it is the thing the fixture varies.
const mkGraph = (pxPerWorld, woke) => ({
    worldHeight: (px) => px,                  // screen px -> graph units, 1:1 in this fixture
    wake: () => { woke.n++; }
});
const mkTrack = (pxPerWorld, ys) => {
    const t = {
        name: 'T',
        tgraph: { worldHeight: (gu) => gu / pxPerWorld },   // graph units -> track world units
        oligos: ys.map((y, i) => ({ id: 'o' + i, xi: i * 25, xf: i * 25 + 20, y: y }))
    };
    for (const o of t.oligos) o.track = t;
    return t;
};

(async () => {
    const spread = 'baja/manchester/menu/spread-compound-rows.js';

    console.log('rows too close for the label are widened to fit it');
    {
        // 300 px per world unit: the designer's 0.12 step is 36 px, and the label needs 44.
        const woke = { n: 0 };
        const t = mkTrack(300, [0.2, 0.32, 0.44, 0.56]);
        const r = await load(spread, mkGraph(300, woke), [t], { needPx: 44 });
        const want = 44 / 300;
        ok(Math.abs(r.step - want) < 1e-9, 'the step comes from the pixels, not a constant: ' + r.step);
        ok(r.moved === 3, 'every compound above the floor moves: ' + r.moved);
        ok(t.oligos[0].y === 0.2, 'the bottom row stays where it is');
        const gaps = t.oligos.map((o) => o.y).slice(1).map((y, i) => y - t.oligos[i].y);
        ok(gaps.every((g) => Math.abs(g - want) < 1e-9), 'and the rows are evenly that far apart');
        ok(woke.n > 0, 'the canvas is woken, so the move is drawn');
    }

    console.log('rows already far enough apart are left alone');
    {
        // ONLY WIDENS. Closing them up to a computed ideal would move compounds for no reason
        // the person asked for, at a zoom where they were fine.
        const woke = { n: 0 };
        const t = mkTrack(100, [0.2, 0.8, 1.4]);
        const before = t.oligos.map((o) => o.y);
        const r = await load(spread, mkGraph(100, woke), [t], { needPx: 44 });
        ok(r.moved === 0, 'nothing moves: ' + r.moved);
        ok(t.oligos.every((o, i) => o.y === before[i]), 'and every compound is where it was');
        ok(woke.n === 0, 'with no redraw asked for');
    }

    console.log('which row a compound is on is kept, and so is its position along the track');
    {
        // Two distant compounds share the bottom row: that packing is the designer's and
        // moving one of them sideways, or up off its row, would be a different compound as
        // far as the person watching is concerned.
        const t = mkTrack(300, [0.2, 0.2, 0.32, 0.32, 0.44]);
        const xi = t.oligos.map((o) => o.xi), xf = t.oligos.map((o) => o.xf);
        await load(spread, mkGraph(300, { n: 0 }), [t], { needPx: 44 });
        const ys = t.oligos.map((o) => o.y);
        ok(ys[0] === ys[1] && ys[2] === ys[3], 'compounds that shared a row still share one');
        ok(ys[0] < ys[2] && ys[2] < ys[4], 'and the order of the rows is unchanged');
        ok(t.oligos.every((o, i) => o.xi === xi[i] && o.xf === xf[i]),
           'nothing moved along the track');
    }

    console.log('and it refuses rather than guessing');
    {
        // A bad conversion would move every compound somewhere arbitrary, which is worse than
        // leaving them cramped.
        const t = mkTrack(300, [0.2, 0.32]);
        t.tgraph.worldHeight = () => 0;
        const r0 = await load(spread, mkGraph(300, { n: 0 }), [t], { needPx: 44 });
        ok(r0.moved === 0, 'a scale of zero moves nothing: ' + r0.moved);
        const t2 = mkTrack(300, [0.2, 0.32]);
        t2.tgraph.worldHeight = () => { throw new Error('no canvas yet'); };
        const r1 = await load(spread, mkGraph(300, { n: 0 }), [t2], { needPx: 44 });
        ok(r1.moved === 0, 'and a graph that cannot answer moves nothing');
        const one = mkTrack(300, [0.2]);
        const r2 = await load(spread, mkGraph(300, { n: 0 }), [one], { needPx: 44 });
        ok(r2.moved === 0, 'a single compound has no rows to spread');
        const none = await load(spread, mkGraph(300, { n: 0 }), [{ name: 'empty', oligos: [] }], {});
        ok(none.moved === 0, 'and an empty track is not an error');
    }

    console.log('the run asks for it once, before the first results land');
    const ro = fs.readFileSync('baja/manchester/menu/run-off-targets.js', 'utf8');
    ok(/ROOM FOR THE LABELS BEFORE THEY START ARRIVING/.test(ro), 'the reason is written down');
    ok((ro.match(/spread-compound-rows\.js/g) || []).length === 1,
       'called once rather than per chunk, so compounds do not move while they are being read');
    const at = ro.indexOf('spread-compound-rows.js');
    ok(at > 0 && at < ro.indexOf('let sp = splitArray(seqList);'),
       'and before the search starts, so the room is there when the first name appears');
    ok(/needPx: 44/.test(ro), 'asking for the headroom the label actually needs');
    ok(/o\.track \|\| o\.__track/.test(ro.slice(at - 600, at + 200)),
       'resolving the track the same way the rest of the file does');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
