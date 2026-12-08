// THE CANDIDATES, DRAWN ON THE TRACK, AND THE COUNTS TAKEN FROM WHAT WAS DRAWN.
//
//     node tools/test/cryptic-exon-layer.js
//
// The finding is cryptic-exon-candidates.js and has its own test. This covers the layer:
// that every candidate becomes an annotation, that the message counts what was drawn rather
// than what was asked for, and above all that a track with no intron is told WHY nothing was
// found instead of being told the model found nothing. Those are different answers and only
// one of them sends somebody to look at the right thing.
//
// The real finder is run, with a profile handed to it, so this cannot pass while the module
// it calls is broken.
const fs = require('fs');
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
// createIonFunction as well as exec: trackdb.js and the capability list are loaded through
// the same core, and core calls it while the module body runs, not when the item is clicked.
global.lion_engine = {
    exec: (p, ...a) => load(p, ...a),
    createIonFunction: (f) => f
};

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

const mkTrack = (exons, strand) => {
    const t = {
        name: 'T', xi: 0, xf: 6000, strand: (strand == null ? 1 : strand),
        sequence: 'A'.repeat(6001),
        added: [],
        annotations: exons.map((e, i) => ({ type: 'Exon', index: i + 1, xi: e[0], xf: e[1] })),
        getExons() { return this.annotations.slice(); },
        add(a) { this.added.push(a); }
    };
    return t;
};
const mkGraph = () => ({
    messages: [], errors: [], drew: 0,
    setMessage(m) { this.messages.push('' + m); },
    setError(m) { this.errors.push('' + m); },
    refresh() { this.drew++; },
    clearMouseListeners() { }, setMouseMode() { }, selectOff() { },
    addMouseMoveListener() { }, addMouseDownListener() { }, showMenu() { },
    getTrack() { return -1; }, deselectAllTracks() { }, track: []
});
// A PENDING PROMISE IS A FAILURE, NOT A PASS. The layer returns a result object on the
// no-candidates path, and an early version returned it WITHOUT resolving: the run simply
// stopped, and without this the suite printed its passes and exited quietly as though the
// rest of the file had run.
const run = (graph, track, opts) => Promise.race([
    load('baja/bio/splicing/cryptic-exon-layer.js', graph, {}, track, opts || {}),
    new Promise((_, rej) => setTimeout(() => rej(new Error('the layer never resolved')), 5000))
]);

// One good pair in intron 1: acceptor 1000, donor 1121, so the exon is 1001..1120 (120 nt).
const PROFILE = {
    acceptor: [[1000, 0.8], [1500, 0.05], [3000, 0.4]],
    donor: [[1121, 0.7], [3200, 0.35]]
};
const THREE_EXONS = [[100, 300], [2300, 2500], [4500, 4700]];

(async () => {
    // ---- the candidates become annotations ------------------------------------------
    {
        const g = mkGraph(), t = mkTrack(THREE_EXONS);
        const r = await run(g, t, { profile: PROFILE });
        ok(r && r.drawn > 0, 'candidates are drawn');
        ok(t.added.length === r.drawn, 'every candidate drawn is an annotation on the track');
        const a = t.added[0];
        ok(a && a.type === 'cryptic-exon', 'the annotation is typed as a cryptic exon');
        ok(a && a.xi === 1001 && a.xf === 1120,
           'at the span the finder gave, one past the acceptor to one before the donor');
        // Annotation keeps the label on .name (flexigraph/annotation.js), and a check that
    // accepted either hid which one it was.
    ok(a && /120 nt/.test(a.name || ''), 'labelled with its length');
        ok(a && a.crypticScore === 0.7, 'carrying the weaker end as its score');
        ok(g.drew > 0, 'and the track is redrawn');
    }

    // ---- frame is on the label, because it is the NMD-relevant fact -------------------
    {
        const g = mkGraph(), t = mkTrack(THREE_EXONS);
        // 1001..1120 is 120 nt, a multiple of three.
        await run(g, t, { profile: PROFILE });
        ok(/in frame/.test(t.added[0].name), '120 nt reads as in frame');

        const g2 = mkGraph(), t2 = mkTrack(THREE_EXONS);
        await run(g2, t2, { profile: { acceptor: [[1000, 0.8]], donor: [[1122, 0.7]] } });
        ok(/frame-shifting/.test(t2.added[0].name), 'and 121 nt reads as frame-shifting');
    }

    // ---- the counts come from what was drawn ------------------------------------------
    {
        const g = mkGraph(), t = mkTrack(THREE_EXONS);
        const r = await run(g, t, {
            profile: { acceptor: [[1000, 0.8], [3000, 0.30]], donor: [[1121, 0.7], [3121, 0.31]] }
        });
        const said = g.messages.join(' ');
        ok(r.drawn === 2, 'two candidates');
        ok(r.strong === 1, 'one of them scoring 0.5 or better on the weaker end');
        ok(said.indexOf('2 candidate') >= 0 && said.indexOf('1 scoring') >= 0,
           'and the message states both numbers, from the return rather than the request');
        ok(/does not say the exon is spliced/.test(said),
           'and does not let the count read as a claim that these are used');
    }

    // ---- NOTHING FOUND HAS MORE THAN ONE CAUSE ----------------------------------------
    //
    // This is the point of the module. A track with one exon has no intron, so the finder
    // returns nothing for a reason that has nothing to do with the model, and saying "no
    // candidates" sends somebody to the model.
    {
        const g = mkGraph(), t = mkTrack([[100, 300]]);
        const r = await run(g, t, { profile: PROFILE });
        ok(r && r.drawn === 0, 'one exon yields nothing');
        const said = g.messages.join(' ');
        ok(/no intron to look in/.test(said), 'and is told it has no intron to look in');
        ok(!/scores high enough/.test(said), 'rather than being told the model found nothing');
    }
    {
        const g = mkGraph(), t = mkTrack([]);
        await run(g, t, { profile: PROFILE });
        ok(/no annotated exons/.test(g.messages.join(' ')),
           'and a track with no exons at all says that, not "one exon"');
    }
    {
        // Two exons, so there IS an intron, and the sites are too weak to pair in it.
        const g = mkGraph(), t = mkTrack(THREE_EXONS);
        const r = await run(g, t, { profile: { acceptor: [[1000, 0.02]], donor: [[1121, 0.02]] } });
        ok(r.drawn === 0, 'weak sites yield nothing');
        const said = g.messages.join(' ');
        ok(/intron\(s\) hold no acceptor and donor pair/.test(said),
           'and THAT is reported as the model finding nothing, naming how many introns were searched');
    }

    // ---- a track with no sequence is a different answer again -------------------------
    {
        const g = mkGraph(), t = mkTrack(THREE_EXONS);
        t.sequence = '';
        const r = await run(g, t, { profile: PROFILE });
        ok(r === null, 'a track with no sequence does not pretend to have searched');
        ok(/no sequence/.test(g.errors.join(' ')), 'and says so as an error');
    }

    // ---- both strands ------------------------------------------------------------------
    {
        const g = mkGraph(), t = mkTrack(THREE_EXONS, -1);
        // On a minus-strand track the acceptor is the HIGHER coordinate.
        const r = await run(g, t, { profile: { acceptor: [[1121, 0.8]], donor: [[1000, 0.7]] } });
        ok(r.drawn === 1, 'a minus-strand track finds the pair the right way round');
        ok(t.added[0].xi === 1001 && t.added[0].xf === 1120, 'and spans the same bases');
    }

    console.log('');
    if (fails) { console.log(fails + ' FAILED'); process.exit(1); }
    console.log('all passed');
})();
