// POLYADENYLATION SIGNALS, FOUND AND MARKED.
//
//     node tools/test/polya-signals.js
//
// Drives the real scan. The point is not that it can find AATAAA in a string -- it is that
// the hits come back as REAL Annotation instances at the right track coordinates on both
// strands, that the downstream U/GU-rich element is read from the right window, and that
// running it twice does not stack two sets of marks on top of each other.
//
// A plain object with xi/xf/type on it would pass a test that only checked coordinates, and
// would then throw once per annotation per frame from the next repaint on. So the shape of
// what is added is asserted too.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

const RC = { A: 'T', T: 'A', G: 'C', C: 'G' };
const rc = (s) => s.split('').reverse().map((b) => RC[b] || 'N').join('');
const put = (s, at, what) => s.slice(0, at) + what + s.slice(at + what.length);

const said = [];
const mkGraph = () => ({
    setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m),
    wake() { }, pushOntoHistory() { }, showSideMenu() { }, openMenuAtPointer() { },
    animateTo() { }
});
const last = () => said[said.length - 1] || '';

// A track that answers the three things the scan asks of it and records what it is given.
const mkTrack = (seq, strand) => ({
    name: 'TEST', xi: 0, xf: seq.length, strand: strand,
    annotations: [], sequence: seq,
    highlight_features: {},
    getSequenceRange(a, b) { return seq.slice(Math.max(0, a), Math.max(0, b)); },
    add(a) { this.annotations.push(a); },
    highlightFeature(ft, f) { this.highlight_features[ft + '.' + f] = () => { }; return true; }
});

const polyAs = (t) => (t.annotations || []).filter((a) => a && a.type === 'polyA');

(async () => {
    // ---- PLUS STRAND -------------------------------------------------------------------
    // AATAAA at 1100, and the U-rich element in the window the scan should look in: the
    // 50 nt starting 10 nt after the hexamer ends, i.e. 1116..1166.
    let seq = 'GCGCTAGCTC'.repeat(200);
    seq = put(seq, 1100, 'AATAAA');
    seq = put(seq, 1116, 'T'.repeat(50));
    const t1 = mkTrack(seq, 1);
    const g1 = mkGraph();
    const n1 = await load('baja/bio/polya/polya-signals.js', g1, t1, { start: 1000, end: 1200 }, {});

    ok(n1 === 1, 'one signal found in the selection');
    const a1 = polyAs(t1)[0];
    ok(!!a1, 'and it was marked on the track');
    ok(a1 && a1.xi === 1100 && a1.xf === 1106, 'at the coordinates the hexamer sits at');
    ok(a1 && a1.name === 'AATAAA', 'named for the hexamer that matched');
    // THE SHAPE, not just the numbers. The renderer calls draw() and the hit test calls
    // inAnnotation(); a bag of coordinates passes every coordinate assertion above and then
    // throws once per frame forever.
    ok(a1 && typeof a1.draw === 'function', 'and it is something the renderer can draw');
    ok(a1 && typeof a1.inAnnotation === 'function', 'and something the hit test can ask');
    ok(/U\/GU|GU repeat|% U/.test(a1.description || ''), 'the downstream element is reported on it');
    ok(!/no U\/GU-rich element/.test(a1.description || ''), 'and it was found, not missed');

    // LEFT HIGHLIGHTED. Finding them and not showing them is half an answer.
    ok(typeof t1.highlight_features['annotations.polyA'] === 'function',
        'the track is left highlighting polyA');

    // WHAT THE REPORT SAYS. The chance rate at this sequence's own composition, and that a
    // hexamer match is not a measured site.
    ok(/by chance/.test(last()), 'the report gives the chance rate');
    ok(/not measured cleavage sites|not a measured cleavage site/.test(last()),
        'and says a hexamer match is not a measured site');

    // ---- RUN IT AGAIN ------------------------------------------------------------------
    const n1b = await load('baja/bio/polya/polya-signals.js', g1, t1, { start: 1000, end: 1200 }, {});
    ok(n1b === 1, 'a second scan finds the same one');
    ok(polyAs(t1).length === 1, 'and does not leave two marks stacked on each other');

    // A mark somebody else put outside the range is not this scan's to remove.
    const Annotation = await load('flexigraph/annotation.js');
    t1.annotations.push(new Annotation('polyA', 'AATAAA', 1800, 1806, 1));
    await load('baja/bio/polya/polya-signals.js', g1, t1, { start: 1000, end: 1200 }, {});
    ok(polyAs(t1).length === 2, 'a mark outside the scanned range survives a rescan');

    // ---- MINUS STRAND ------------------------------------------------------------------
    // The signal is a feature of the MESSAGE. On a minus-strand gene the plus strand carries
    // the reverse complement, and the element that follows the hexamer on the message is
    // upstream of it in track coordinates.
    let m = 'GCGCTAGCTC'.repeat(200);
    m = put(m, 1100, rc('AATAAA'));
    m = put(m, 1040, 'A'.repeat(50));
    const t2 = mkTrack(m, -1);
    const g2 = mkGraph();
    const n2 = await load('baja/bio/polya/polya-signals.js', g2, t2, { start: 1000, end: 1200 }, {});
    ok(n2 === 1, 'a minus-strand signal is found');
    const a2 = polyAs(t2)[0];
    ok(a2 && a2.xi === 1100 && a2.xf === 1106, 'mapped back to the track coordinates it came from');
    ok(a2 && a2.name === 'AATAAA', 'read as the message reads it, not as the stored strand does');
    ok(a2 && !/no U\/GU-rich element/.test(a2.description || ''),
        'and its downstream element was looked for on the message side');
    ok(/minus strand/.test(last()), 'the report says it scanned the message');

    // The same bases read as a plus-strand track find nothing: the hexamer is only there on
    // the message. This is the assertion that would fail if the scan ignored the strand.
    const t2p = mkTrack(m, 1);
    const n2p = await load('baja/bio/polya/polya-signals.js', mkGraph(), t2p, { start: 1000, end: 1200 }, {});
    ok(n2p === 0, 'and reading the same bases as a plus-strand track finds none');

    // ---- NOTHING THERE -----------------------------------------------------------------
    const t3 = mkTrack('GCGCTAGCTC'.repeat(200), 1);
    const g3 = mkGraph();
    const n3 = await load('baja/bio/polya/polya-signals.js', g3, t3, { start: 1000, end: 1200 }, {});
    ok(n3 === 0, 'a stretch with no signal reports none');
    ok(polyAs(t3).length === 0, 'and marks nothing');
    ok(/variant forms were not scanned/.test(last()),
        'and says the scan was the narrow one, so a clean answer is not mistaken for a broad one');

    // ---- VARIANTS ARE A DIFFERENT SCAN -------------------------------------------------
    let v = 'GCGCTAGCTC'.repeat(200);
    v = put(v, 1100, 'TATAAA');
    const t4 = mkTrack(v, 1);
    const canon = await load('baja/bio/polya/polya-signals.js', mkGraph(), t4, { start: 1000, end: 1200 }, {});
    ok(canon === 0, 'a variant hexamer is not found by the canonical scan');
    const t5 = mkTrack(v, 1);
    const withVar = await load('baja/bio/polya/polya-signals.js', mkGraph(), t5,
        { start: 1000, end: 1200 }, { variants: true });
    ok(withVar === 1, 'and is found when the variants are asked for');
    ok(polyAs(t5)[0].name === 'TATAAA', 'as the hexamer it actually is');

    // ---- THE EDGE OF THE SELECTION -----------------------------------------------------
    // A hexamer at the very end of the selection has its supporting element OUTSIDE it. The
    // tail is read for context so the hit is judged the same way as one in the middle, but
    // only hexamers inside the selection are reported.
    let e = 'GCGCTAGCTC'.repeat(200);
    e = put(e, 1194, 'AATAAA');            // ends exactly at the selection's end
    e = put(e, 1210, 'T'.repeat(50));      // its element lies past it
    const t6 = mkTrack(e, 1);
    const g6 = mkGraph();
    const n6 = await load('baja/bio/polya/polya-signals.js', g6, t6, { start: 1000, end: 1200 }, {});
    ok(n6 === 1, 'a hexamer at the very edge of the selection is found');
    ok(!/no U\/GU-rich element/.test(polyAs(t6)[0].description || ''),
        'and judged on sequence that lies beyond the selection');

    // One past the end is somebody else's business.
    let e2 = 'GCGCTAGCTC'.repeat(200);
    e2 = put(e2, 1201, 'AATAAA');
    const t7 = mkTrack(e2, 1);
    const n7 = await load('baja/bio/polya/polya-signals.js', mkGraph(), t7, { start: 1000, end: 1200 }, {});
    ok(n7 === 0, 'a hexamer past the end of the selection is not reported');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
