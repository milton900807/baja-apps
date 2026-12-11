// MAPPING WHAT HOLDS AN EXON IN AND WHAT KEEPS IT OUT.
//
//     node tools/test/exon-inclusion-layer.js
//
// The measurement is tested in py/bajasplice-lib/tests/test_exon_cis.py, with the scorer
// injected so the arithmetic is exercised rather than a network's output. This covers the
// layer, where the thing that can be silently wrong is the COORDINATES.
//
// A minus-strand exon is handed to the model as the reverse complement, because that is the
// strand the spliceosome reads and the only one on which "upstream" means anything. The
// indices flip with it: the acceptor of a minus-strand exon is its HIGHER genomic
// coordinate. Getting that backwards still draws two tidy polygons, in the wrong places and
// with the enhancer and silencer swapped end for end, and nothing on screen would say so.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let PY = [];
let REPLY = null;
let STRAND = 1;
const load = async (p, ...a) => {
    if (/exon-inclusion-map\.py$/.test(p)) { PY.push(a); return REPLY; }
    if (/track-strand\.js$/.test(p)) return { geneStrand: () => STRAND };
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

const SEQ_LEN = 600;
const mkTrack = (over) => Object.assign({
    name: 'MAPK8IP3', xi: 1000, xf: 1000 + SEQ_LEN - 1, strand: 1,
    // NOT SELF-COMPLEMENTARY. 'ACGT' repeated is its own reverse complement, so a fixture
    // built from it passes whether the sequence is flipped or not. 'AAGCT' is not.
    sequence: 'AAGCT'.repeat(SEQ_LEN / 5),
    added: [], annotations: [],
    getExons() { return []; },
    getSelectedAnnotations() { return []; },
    addLayer(l) { this.added.push(l); }
}, over || {});
const mkGraph = () => ({
    messages: [], errors: [],
    setMessage(m) { this.messages.push('' + m); },
    setError(m) { this.errors.push('' + m); },
    refresh() { }, draw() { }
});
const run = (g, t, o) => Promise.race([
    load('baja/bio/splicing/exon-inclusion-layer.js', g, {}, t, o || {}),
    new Promise((_, rej) => setTimeout(() => rej(new Error('never resolved')), 5000))
]);

// One enhancer window and one silencer window, as the bridge returns them.
const RECORDS = [
    { start: 100, end: 149, center: 124, delta: 0.20, sem: 0.01, separable: true, direction: 'inclusion', where: 'upstream' },
    { start: 400, end: 449, center: 424, delta: -0.15, sem: 0.01, separable: true, direction: 'exclusion', where: 'downstream' },
    { start: 300, end: 349, center: 324, delta: 0.004, sem: 0.02, separable: false, direction: 'inclusion', where: 'body' }
];
const reply = (over) => Object.assign({
    records: JSON.stringify(RECORDS), referenceScore: 0.61, scoredWith: 'ExonNet',
    exon: JSON.stringify({ acceptor: 250, donor: 349, length: 100, frame: 1 }),
    windowsSearched: 3, inclusionWindows: 2, exclusionWindows: 1, separableWindows: 2,
    reach: 1000, receptiveField: 1000, reachClipped: false, error: null
}, over || {});

(async () => {
    // ---- a plus-strand exon ------------------------------------------------------------
    {
        STRAND = 1; PY = []; REPLY = reply();
        const t = mkTrack(), g = mkGraph();
        const r = await run(g, t, { acceptor: 1250, donor: 1349 });
        ok(PY.length === 1, 'the map is asked for once');
        ok(PY[0][1] === t.sequence, 'the track sequence goes as it is on a plus-strand gene');
        ok(PY[0][2] === 250 && PY[0][3] === 349,
           'and the exon as indices into it, measured from the track start');
        ok(r && r.inclusion === 1 && r.exclusion === 1,
           'one window holds it in and one keeps it out');
        ok(t.added.length === 3, 'three layers: in, out, and below its own noise');
        const names = t.added.map((l) => l.name).join(' ');
        ok(/holds_it_in/.test(names) && /keeps_it_out/.test(names),
           'named for what they say: ' + names);
        ok(/below_its_own_noise/.test(names),
           'and the ones inside their error bar are kept, because absent is a different claim from weak');
    }

    // ---- TWO LAYERS, NOT ONE SIGNED ONE ------------------------------------------------
    {
        const t = mkTrack(), g = mkGraph();
        STRAND = 1; REPLY = reply();
        await run(g, t, { acceptor: 1250, donor: 1349 });
        const inL = t.added.find((l) => /holds_it_in/.test(l.name));
        const outL = t.added.find((l) => /keeps_it_out/.test(l.name));
        ok(inL !== outL && inL && outL, 'they are separate layers, deletable and filterable apart');
        ok(inL.color !== outL.color, 'and drawn in different colors');
    }

    // ---- A WINDOW IS A BLOCK, NOT A POINT ----------------------------------------------
    //
    // The measurement applies to the whole window. A single point at its centre draws a peak
    // the data does not support and invites reading an exact position off it.
    {
        const t = mkTrack(), g = mkGraph();
        STRAND = 1; REPLY = reply({ records: JSON.stringify([RECORDS[0]]) });
        await run(g, t, { acceptor: 1250, donor: 1349 });
        const inL = t.added.find((l) => /holds_it_in/.test(l.name));
        const xs = (inL.polygonpts || inL.pts || []).map((p) => p.x != null ? p.x : p[0]);
        ok(xs.length >= 4, 'the window is drawn with its two edges, not one centre point');
        ok(Math.min(...xs) <= 1100 && Math.max(...xs) >= 1149,
           'spanning the window it was measured over (' + Math.min(...xs) + '..' + Math.max(...xs) + ')');
    }

    // ---- A MINUS-STRAND EXON IS READ ON ITS OWN STRAND ----------------------------------
    {
        STRAND = -1; PY = []; REPLY = reply();
        const t = mkTrack(), g = mkGraph();
        await run(g, t, { acceptor: 1250, donor: 1349 });
        const sent = PY[0][1];
        ok(sent !== t.sequence, 'the sequence is reverse complemented for a minus-strand gene');
        const comp = { A: 'T', C: 'G', G: 'C', T: 'A' };
        const rc = t.sequence.split('').reverse().map((c) => comp[c]).join('');
        ok(sent === rc, 'and it is the reverse complement, not merely reversed');
        // 1250..1349 on a 600 nt track starting at 1000 is indices 250..349; flipped that is
        // (599-349)..(599-250) = 250..349 here by symmetry, so use an off-centre exon too.
        ok(PY[0][2] < PY[0][3], 'the acceptor still comes before the donor in transcript order');
    }
    {
        // An exon NOT symmetric about the middle, so a flip that did nothing would show.
        STRAND = -1; PY = []; REPLY = reply();
        const t = mkTrack(), g = mkGraph();
        await run(g, t, { acceptor: 1100, donor: 1199 });   // indices 100..199
        ok(PY[0][2] === 400 && PY[0][3] === 499,
           'the exon indices are flipped with the sequence (got ' + PY[0][2] + '..' + PY[0][3] + ')');
    }

    // ---- and the drawn positions come back to track coordinates -------------------------
    {
        STRAND = -1; REPLY = reply({ records: JSON.stringify([RECORDS[0]]) });
        const t = mkTrack(), g = mkGraph();
        await run(g, t, { acceptor: 1100, donor: 1199 });
        const inL = t.added.find((l) => /holds_it_in/.test(l.name));
        const xs = (inL.polygonpts || inL.pts || []).map((p) => p.x != null ? p.x : p[0]);
        // window 100..149 in transcript space is 599-149 .. 599-100 = 450..499 on the track
        ok(Math.min(...xs) >= 1440 && Math.max(...xs) <= 1510,
           'a minus-strand window is drawn where it belongs (' + Math.min(...xs) + '..' + Math.max(...xs) + ')');
    }

    // ---- what it refuses ------------------------------------------------------------------
    {
        STRAND = 1; const g = mkGraph();
        const t = mkTrack({ sequence: '' });
        ok(await run(g, t, { acceptor: 1250, donor: 1349 }) === null, 'no sequence, no map');
        ok(/no sequence/.test(g.errors.join(' ')), 'and says so');
    }
    {
        STRAND = 1; const g = mkGraph(), t = mkTrack();
        const r = await run(g, t, {});
        ok(r === null && /Select the exon/.test(g.messages.join(' ')),
           'no exon named and none selected: it asks rather than guessing which exon was meant');
    }
    {
        STRAND = 1; const g = mkGraph();
        const t = mkTrack({ getSelectedAnnotations: () => [{ xi: 1250, xf: 1349 }] });
        REPLY = reply();
        const r = await run(g, t, {});
        ok(r && r.inclusion === 1, 'a single selected annotation is the exon');
    }
    {
        STRAND = 1; const g = mkGraph();
        const t = mkTrack({ getSelectedAnnotations: () => [{ xi: 1, xf: 2 }, { xi: 3, xf: 4 }] });
        const r = await run(g, t, {});
        ok(r === null && /More than one annotation/.test(g.messages.join(' ')),
           'and two selected annotations are a question, not a coin toss');
    }

    // ---- the message reports the run, not the request --------------------------------------
    {
        STRAND = 1; const g = mkGraph(), t = mkTrack();
        REPLY = reply({ reachClipped: true, receptiveField: 1000 });
        await run(g, t, { acceptor: 1250, donor: 1349 });
        const said = g.messages.join(' ');
        ok(/stopped at the receptive field/.test(said),
           'a walk cut short at the receptive field says so, since it otherwise reads as empty sequence');
        ok(/not that a protein binds there|is not a protein bound there/.test(said),
           'and the result is not dressed up as measured binding');
        ok(/ExonNet/.test(said), 'and names which model answered');
    }
    {
        STRAND = 1; const g = mkGraph(), t = mkTrack();
        REPLY = reply({ scoredWith: 'weaker site probability' });
        await run(g, t, { acceptor: 1250, donor: 1349 });
        ok(/weaker site probability/.test(g.messages.join(' ')),
           'and when no exon checkpoint answered, it says that instead of implying ExonNet did');
    }

    console.log('');
    if (fails) console.log(fails + ' FAILED');
    else console.log('all passed');
    process.exit(fails ? 1 : 0);
})();
