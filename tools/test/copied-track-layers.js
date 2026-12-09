// A COPIED TRACK'S LAYERS ARE ITS OWN, AND DRAW ON IT.
//
//     node tools/test/copied-track-layers.js
//
// Reported as "layers are not showing up in the copied track": the copy listed its layers by
// name in the track chip and drew none of them, while the original drew all of them.
//
// A layer positions itself through its OWN grid, its tgraph, and copyLayers built each copy
// with Object.assign, which copies the fields and therefore the grid BY REFERENCE. Both
// layers then shared one MGrid, and that grid is positioned over the ORIGINAL track, so the
// copy's layers painted onto the track they had been copied from. Nothing was missing and
// nothing threw; the drawing was simply happening somewhere else.
//
// The same assign shared every collection on the layer, which is the same fault one level
// down: deleting an interval from the copy's layer deleted it from the original's.
const fs = require('fs');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const core = fs.readFileSync('lib/core.js', 'utf8');
global.window = { env: { apiUrl: '' }, location: { origin: '' } };
const load = async (p, ...a) => {
    const src = fs.readFileSync(p, 'utf8');
    let f;
    try { f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {}); }
    catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        f = await new AF('exec', 'args', core + '\n' + src)(load, {});
    }
    if (typeof f !== 'function') return f;
    try { return await f(...a); } catch (e) {
        if (/cannot be invoked without 'new'/.test('' + (e && e.message))) return f;
        throw e;
    }
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f,
    getIonFunction: (r) => r };

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

(async () => {
    const { Track } = await load('baja/bio/track.js');
    const TrackLayer = await load('baja/bio/track-layer.js');

    const t = new Track('MAPK8IP3', 0, 4000, 0, 1);
    t.sequence = 'A'.repeat(4000);

    // A SUBCLASS, because flattening is invisible on a plain layer. A custom layer carries
    // its own painter, and copying it into a base TrackLayer drops that painter: the layer
    // then draws with the generic interval renderer or not at all, which is a second way for
    // a copied track to show nothing. With a plain TrackLayer in the fixture, that fault
    // passes every check.
    class MotifLayer extends TrackLayer {
        drawMe() { return 'the painter only this class has'; }
    }
    const layer = new MotifLayer('motifs_lost', 0, -1, 4000, 1);
    layer.intervals = [{ x1: 10, x2: 90, y: 0 }, { x1: 200, x2: 280, y: 0 }];
    layer.pts = [{ x: 15, y: 0.5 }];
    layer.annotations = [{ type: 'Exon', xi: 10, xf: 90 }];
    try {
        Object.defineProperty(layer, 'track', { value: t, enumerable: false, writable: true });
    } catch (e) { }
    t.track_layers = [layer];

    const copies = t.copyLayers();
    ok(Array.isArray(copies) && copies.length === 1, 'the layer is copied');
    const c = copies[0];

    // ---- THE GRID, WHICH IS WHY NOTHING DREW ------------------------------------------
    ok(c.tgraph && c.tgraph !== layer.tgraph,
       'the copy has a grid of its own, not the original layer grid');
    ok(c.tgraph.xmin === layer.tgraph.xmin && c.tgraph.xmax === layer.tgraph.xmax,
       'with the same extent, so it covers the same bases');

    // And moving the copy's grid does not move the original's, which is what sharing meant.
    const wasYi = layer.tgraph.yi;
    c.tgraph.yi = wasYi + 250;
    ok(layer.tgraph.yi === wasYi,
       'moving the copy does not move the layer it was copied from');

    // ---- the collections ----------------------------------------------------------------
    for (const k of ['intervals', 'pts', 'annotations']) {
        ok(Array.isArray(c[k]) && c[k] !== layer[k], k + ' is a list of its own');
        ok(c[k].length === layer[k].length, 'and holds the same ' + k);
    }
    c.intervals.splice(0, 1);
    ok(layer.intervals.length === 2,
       'cutting the copy down does not cut the original down, which is what copying is for');

    // ---- and it is still the same KIND of layer -------------------------------------------
    //
    // Flattening a custom layer into a base TrackLayer drops its painter, which is a
    // different way for a layer to stop drawing.
    // instanceof would compare against a SECOND class object, because this harness loads
    // track-layer.js again rather than reusing the one track.js loaded. The name is what
    // says the class was kept, which is the thing that matters: flattening a custom layer
    // into a base TrackLayer drops its painter.
    ok(c.constructor && c.constructor.name === 'MotifLayer',
       'the copy is still a MotifLayer, not flattened to a base layer');
    ok(typeof c.drawMe === 'function' && c.drawMe() === layer.drawMe(),
       'and still has the painter that only its own class provides');
    ok(c.name === layer.name + '*', 'and is marked as a copy: ' + c.name);

    // ---- the whole track, the way Duplicate makes one --------------------------------------
    {
        const whole = t.copyTrack('MAPK8IP3_copy');
        ok(whole && Array.isArray(whole.track_layers) && whole.track_layers.length === 1,
           'a duplicated track carries its layers');
        const wl = whole.track_layers[0];
        ok(wl.tgraph !== layer.tgraph, 'each with a grid of its own');
        ok(wl.intervals !== layer.intervals, 'and collections of its own');
        ok(wl.track === whole,
           'and pointing at the track it is on, not the one it came from');
    }

    // ---- AND THE OTHER Track, BECAUSE THERE ARE TWO ------------------------------------
    //
    // baja/bio/track.js is what the editor loads and is where this was fixed. cpd/apps.js,
    // view-news.js, baja-project.js, demo.js and demo-mobile.js load baja/bio/track-flexi.js
    // instead, which carries its own copy of copyLayers and had the same shared grid. Fixing
    // only the one the report came from leaves the same bug in the other.
    {
        // Standing track-flexi.js up in this harness throws from its own module body, so
        // it is checked as source. That is weaker than running it and is said so rather than
        // dressed up: what it pins is that the same two repairs are present in both files.
        const src = fs.readFileSync('baja/bio/track-flexi.js', 'utf8');
        ok(/const ownGrid = \(l, from\)/.test(src),
           'track-flexi.js gives each copied layer its own grid');
        ok(/const ownLists = \(l, from\)/.test(src),
           'and its own collections');
        ok(/Object\.create\(Klass\.prototype\)/.test(src),
           'and keeps the layer class rather than flattening it');
    }

    console.log('');
    if (fails) console.log(fails + ' FAILED');
    else console.log('all passed');
    process.exit(fails ? 1 : 0);
})();
