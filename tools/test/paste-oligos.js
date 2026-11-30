// A PASTED QUOTE BECOMES ANTISENSE COMPOUNDS ON THE TRACK.
//
//     node tools/test/paste-oligos.js
//
// Three things decide whether this is useful or a mess to clean up afterwards:
//
//   - ANTISENSE ONLY. A sense hit means the oligo matches the transcript AS WRITTEN: a
//     control, a sense strand, or a design error. Placing it as an antisense compound
//     against that track asserts a design nobody made.
//   - IT MUST NOT CREATE THE DUPLICATES IT WOULD THEN BE ASKED TO REMOVE. Pasting the same
//     quote twice is an ordinary thing to do.
//   - THE OLIGO IS THE ANTISENSE STRAND AND THE TRACK HOLDS THE TARGET. Getting those the
//     wrong way round gives every compound a target sequence equal to itself, which looks
//     entirely plausible on screen.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '', db: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
let STUB = {};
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

// A stand-in for flexigraph/oligo.js: the real class reaches for a database on addOligo and
// drags the whole chem stack in. What is being tested is what this file PUTS on a track.
class FakeOligo {
    constructor(type, name, structure, xi, xf, y) {
        this.type = type; this.name = name; this.structure = structure;
        this.xi = xi; this.xf = xf; this.y = y;
    }
    setStrand(s) { this.strand = s; }
}
STUB['flexigraph/oligo.js'] = async () => FakeOligo;
let helped = null;
STUB['baja/bio/decor-help.js'] = async (d) => { helped = d; return {}; };

const COMP = { A: 'T', T: 'A', C: 'G', G: 'C' };
const rc = (s) => s.split('').reverse().map((c) => COMP[c]).join('');

// Entry 1 of the real quote, verbatim.
const ENTRY = '(moeT)*(5Me-moeC)(moeT) (moeT)(moeA)A* G*G*A* A*G*A* T*(moeA)(moeT) '
    + '(5MemoeC)*(moeA)*(moeT) 20 nmol $120.00';
const BASES = 'TCTTAAGGAAGATATCAT';

const mkTrack = (name, seq, xi) => {
    const t = { name: name, xi: xi || 0, sequence: seq, oligos: [] };
    t.addOligo = (o) => { t.oligos.push(o); };
    return t;
};
const mkGraph = (ts) => ({ track: ts, wake() { }, setMessage() { } });

const paste = (g, text) => load('baja/data/paste-oligos.js', g, null, text, {});

(async () => {
    // The track carries the TARGET: the oligo's reverse complement, with filler either side.
    const target = 'GGGGGGGGGG' + rc(BASES) + 'TTTTTTTTTT';
    let t = mkTrack('MAPK8IP3-216', target, 500);
    let g = mkGraph([t]);
    let r = await paste(g, ENTRY);

    ok(r && r.ok, 'it reads the quote');
    ok(t.oligos.length === 1, 'and puts one compound on the track: ' + t.oligos.length);

    const o = t.oligos[0];
    ok(o.type === 'aso', 'typed as an ASO: ' + o.type);
    ok(o.strand === -1, 'and marked antisense: ' + o.strand);

    // ---- THE OLIGO IS THE ANTISENSE STRAND, THE TRACK HOLDS THE TARGET -------------------
    // sequence IS THE TARGET and synthesisSequence is what would be ordered. Writing the
    // oligo into both is what made "copy target sequences" hand back the oligo.
    ok(o.synthesisSequence === BASES,
        'what would be synthesised is the oligo as the quote wrote it: ' + o.synthesisSequence);
    ok(o.sequence === o.targetSequence,
        'and sequence holds the TARGET, as nearly every writer in the application puts there: '
        + o.sequence);
    ok(o.targetSequence === rc(BASES),
        'and the target is the track’s own bases, which are its reverse complement: '
        + o.targetSequence);
    ok(o.targetSequence !== o.synthesisSequence,
        'the two are not the same string, which is what getting them the wrong way round looks like');
    ok(o.xi === 510 && o.xf === 527, 'placed at the track’s coordinates: ' + o.xi + '-' + o.xf);

    // ---- THE CHEMISTRY TRAVELS WITH IT -----------------------------------------------------
    ok(o.gapmer && o.gapmer.pattern === '5-8-5', 'the gapmer shape is kept: '
        + JSON.stringify(o.gapmer));
    ok(/MOE/.test(o.chemistry || ''), 'and the chemistry: ' + o.chemistry);
    // The structure field is left empty on purpose: addOligo posts every compound that has
    // both a sequence and a structure to /verify, so a hundred-oligo paste would be a hundred
    // round trips, and the vendor notation is not HELM.
    ok(!o.structure, 'the structure field is left empty rather than filled with non-HELM');

    // ---- PASTING IT TWICE DOES NOT DOUBLE THE BOARD ----------------------------------------
    r = await paste(g, ENTRY);
    ok(t.oligos.length === 1, 'a second paste adds nothing: ' + t.oligos.length);
    ok(r.skippedExisting === 1, 'and says it skipped one that was already there: '
        + r.skippedExisting);

    // ---- A SENSE MATCH IS NOT AN ANTISENSE COMPOUND ------------------------------------------
    const senseTrack = mkTrack('control', 'AAAA' + BASES + 'AAAA', 0);
    const g2 = mkGraph([senseTrack]);
    r = await paste(g2, ENTRY);
    ok(senseTrack.oligos.length === 0,
        'an oligo matching the transcript as written is not placed: ' + senseTrack.oligos.length);
    ok(r.senseNotPlaced === 1, 'it is counted: ' + r.senseNotPlaced);
    ok(/control, a sense strand or a design error/.test(JSON.stringify(helped)),
        'and the panel says what a sense hit means');

    // ---- NOTHING TO MATCH ---------------------------------------------------------------------
    const far = mkTrack('elsewhere', 'GGGGGGGGGGGGGGGGGGGGGGGGGGGG', 0);
    const g3 = mkGraph([far]);
    r = await paste(g3, ENTRY);
    ok(r.ok && far.oligos.length === 0 && r.unmatched.length === 1,
        'an oligo that matches nothing is reported, not placed');

    // ---- A PAGE WITH NO OLIGOS IS NOT THIS HANDLER'S --------------------------------------------
    // It returns false so the paste carries on to the handlers that read prose and accessions,
    // rather than swallowing every paste on the board.
    const r2 = await paste(g, 'A clinical letter about CFTR and cystic fibrosis, ENST00000003084.');
    ok(r2 === false, 'prose is handed back to the other paste handlers: ' + JSON.stringify(r2));

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
