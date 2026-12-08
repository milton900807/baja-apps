// THE EXON FINDER'S CANDIDATES, DRAWN, AND THE LIST SAID TO MEAN WHAT IT MEANS.
//
//     node tools/test/cryptic-exon-layer.js
//
// The finding is bajasplice/exons.py and has the library's own tests. This covers the layer:
// that every row becomes an annotation at the right place, that a region search is not
// reported as a list of novel exons, and that a track with no introns is told so rather than
// handed an empty result.
//
// IT ALSO PINS THE CHOICE OF MODULE. There are two things in baja/bio/splicing that return
// acceptor/donor pairs, and only one of them can find a cryptic exon:
// cryptic-exon-candidates.js filters sites at 0.15 and pairs the survivors, while cryptic
// sites sit near 0.02 at the acceptor. Wiring the menu to that one looks right, passes a
// smoke test on a strong pair, and silently cannot find the thing it is for.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let PY_CALLS = [];
let PY_REPLY = null;
const load = async (p, ...a) => {
    if (/exon-finder\.py$/.test(p)) { PY_CALLS.push(a); return PY_REPLY; }
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f };

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

const mkTrack = (over) => Object.assign({
    name: 'T', chr: 'chr19', xi: 17640000, xf: 17650000, strand: 1,
    added: [],
    annotations: [],
    getExons() { return this.annotations.slice(); },
    add(a) { this.added.push(a); }
}, over || {});
const mkGraph = () => ({
    messages: [], errors: [], drew: 0,
    setMessage(m) { this.messages.push('' + m); },
    setError(m) { this.errors.push('' + m); },
    refresh() { this.drew++; },
    clearMouseListeners() { }, setMouseMode() { }, selectOff() { },
    addMouseMoveListener() { }, addMouseDownListener() { }, showMenu() { },
    getTrack() { return -1; }, deselectAllTracks() { }, track: []
});
// A pending promise is a failure, not a pass: an early version of this layer returned a
// result on the nothing-found path without resolving, and the run simply stopped.
const run = (graph, track, opts) => {
    let timer = null;
    return Promise.race([
        load('baja/bio/splicing/cryptic-exon-layer.js', graph, {}, track, opts || {}),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('the layer never resolved')), 5000); })
    ]).finally(() => { if (timer) clearTimeout(timer); });
};

// The UNC13A cryptic exon, as find_exons reports one: chr19:17,642,414-17,642,541, 128 nt,
// and ends that are individually weak, which is the fact the whole approach turns on.
const UNC13A = {
    rank: 1, chrom: 'chr19', strand: '+', acceptor: 17642413, donor: 17642542,
    exonStart: 17642414, exonEnd: 17642541, length: 128, score: 0.91,
    acceptorProb: 0.02, donorProb: 0.09, siteMin: 0.02, ugDown: 0.44,
    inFrame: false, acceptorAnnotated: false, donorAnnotated: false
};

(async () => {
    // ---- a row becomes an annotation where the finder put it --------------------------
    {
        PY_CALLS = []; PY_REPLY = { exons: JSON.stringify([UNC13A]), model: 'exon_cryptic',
            annotationMasked: true, pairsConsidered: 48213, span: null, error: null };
        const g = mkGraph(), t = mkTrack({ gene: 'UNC13A' });
        const r = await run(g, t);
        ok(r && r.drawn === 1, 'the candidate is drawn');
        ok(t.added[0].xi === 17642414 && t.added[0].xf === 17642541,
           'at the exon span the finder gave, not at its splice sites');
        ok(/128 nt/.test(t.added[0].name), 'labelled with its length');
        ok(/frame-shifting/.test(t.added[0].name), 'and with its frame, from the finder');
        ok(t.added[0].exonScore === 0.91, 'carrying the PAIR score, not a site score');
        ok(/acceptor 0\.020/.test(t.added[0].name) && /donor 0\.090/.test(t.added[0].name),
           'and both end probabilities, which are weak and are meant to be');
    }

    // ---- A WEAK PAIR IS THE POINT -----------------------------------------------------
    //
    // 0.02 and 0.09 is what a real cryptic exon looks like at its ends. Nothing in this
    // layer may filter on them: the pair score is what ranks, and the finder already applied
    // its own floor of 0.001.
    {
        PY_REPLY = { exons: JSON.stringify([UNC13A]), model: 'exon_cryptic',
            annotationMasked: true, pairsConsidered: 1, error: null };
        const g = mkGraph(), t = mkTrack({ gene: 'UNC13A' });
        const r = await run(g, t);
        ok(r.drawn === 1 && r.strong === 1,
           'a pair scoring 0.91 with 0.02/0.09 ends is kept and counted as strong');
    }

    // ---- what the list MEANS is reported, not inferred ---------------------------------
    {
        PY_REPLY = { exons: JSON.stringify([UNC13A]), model: 'exon_cryptic',
            annotationMasked: true, pairsConsidered: 10, error: null };
        const g = mkGraph(), t = mkTrack({ gene: 'UNC13A' });
        await run(g, t);
        ok(/these are novel/.test(g.messages.join(' ')),
           'a gene search says the annotation was masked, so the list is novel exons');

        const row2 = Object.assign({}, UNC13A, { acceptorAnnotated: true });
        PY_REPLY = { exons: JSON.stringify([row2]), model: 'exon', annotationMasked: false,
            pairsConsidered: 10, error: null };
        const g2 = mkGraph(), t2 = mkTrack();
        const r2 = await run(g2, t2);
        const said = g2.messages.join(' ');
        ok(/annotated exons are in this list/.test(said),
           'and a region search says nothing was masked, rather than letting it read as novel');
        ok(r2.annotated === 1 && /1 with an annotated end/.test(said),
           'with the annotated-end rows counted');
        ok(/Model: exon\./.test(said), 'and which checkpoint answered, since the two differ');
    }

    // ---- gene mode is preferred, because it is the one that masks -----------------------
    {
        PY_CALLS = [];
        PY_REPLY = { exons: JSON.stringify([UNC13A]), model: 'exon_cryptic',
            annotationMasked: true, pairsConsidered: 1, error: null };
        await run(mkGraph(), mkTrack({ gene: 'UNC13A' }));
        ok(PY_CALLS[0][1] === 'UNC13A', 'a track that knows its gene is searched by gene');
        PY_CALLS = [];
        await run(mkGraph(), mkTrack());
        ok(PY_CALLS[0][1] === '' && PY_CALLS[0][2] === 'chr19',
           'and one that does not falls back to its chromosome and range');
    }

    // ---- nothing found, and why ---------------------------------------------------------
    {
        PY_REPLY = { exons: '[]', model: 'exon_cryptic', annotationMasked: true,
            pairsConsidered: 48213, error: null };
        const g = mkGraph(), t = mkTrack({ gene: 'UNC13A' });
        const r = await run(g, t);
        ok(r && r.drawn === 0, 'an empty list is a result');
        ok(/48213 acceptor and donor pair\(s\) were scored/.test(g.messages.join(' ')),
           'and says how many pairs were scored, so it is not read as having searched nothing');
    }

    // ---- a spliced transcript track has no introns to search ----------------------------
    {
        PY_CALLS = [];
        const g = mkGraph(), t = mkTrack({ parent: {}, chr: '' });
        const r = await run(g, t);
        ok(r === null, 'a spliced transcript track is refused');
        ok(/no introns to search/.test(g.messages.join(' ')), 'and told why');
        ok(PY_CALLS.length === 0, 'without running the model on the wrong sequence');
    }

    // ---- a backend error is an error, not an empty search --------------------------------
    {
        PY_REPLY = { exons: '[]', error: 'no checkpoint named exon_cryptic' };
        const g = mkGraph(), t = mkTrack({ gene: 'UNC13A' });
        const r = await run(g, t);
        ok(r === null && /no checkpoint/.test(g.errors.join(' ')),
           'a backend error is reported as one, not as no candidates found');
    }

    // ---- THE MODULE THIS IS WIRED TO -----------------------------------------------------
    //
    // The menu entry and this layer must point at the pair-scoring finder. The site-pairing
    // module next to it cannot find a cryptic exon, and the only visible difference is that
    // the thing you are looking for is absent.
    {
        const layer = fs.readFileSync('baja/bio/splicing/cryptic-exon-layer.js', 'utf8');
        ok(/exon-finder\.py/.test(layer), 'the layer runs the pair-scoring exon finder');
        ok(!/cryptic-exon-candidates\.js'\s*,/.test(layer),
           'and does not call the site-pairing module');
        const menu = fs.readFileSync('baja/manchester/menu/trackdb.js', 'utf8');
        ok(/BajaSplice exon finder/.test(menu), 'the ML menu offers it by name');
        ok(/cryptic-exon-layer\.js/.test(menu), 'and runs this layer');
        const py = fs.readFileSync('py/bio/splice/exon-finder.py', 'utf8');
        ok(/from bajasplice\.exons import find_exons/.test(py),
           'and the bridge calls find_exons rather than reimplementing the pairing');
        // The measurement that decides all of the above, kept next to the code that relies on it.
        const lib = fs.readFileSync('py/bajasplice-lib/bajasplice/exons.py', 'utf8');
        ok(/0\.02 at the acceptor/.test(lib) || /cryptic sites sit near 0\.02/.test(lib),
           'and the library still records why a strong-site filter cannot be used');
    }

    console.log('');
    if (fails) console.log(fails + ' FAILED');
    else console.log('all passed');
    // JSDOM keeps the event loop alive, so the suite's runner would wait for this file until
    // its timeout and report a pass as a hang. Exiting is the end of the test, not a shortcut.
    process.exit(fails ? 1 : 0);
})();
