// AN ACCEPTOR THE TRANSCRIPT DOES NOT USE, MADE INTO ONE IT DOES.
//
//     node tools/test/acceptor-to-exon.js
//
// A splicing model proposing a 3' site is proposing a change to the transcript, and the
// only thing to do with one was read it. Which edit it implies is not a choice, it is a
// consequence of what is downstream: a donor after it at exon distance means the acceptor
// OPENS a new exon and that donor closes it; no donor means nothing can close one, so the
// acceptor is a new 3' end for the exon that already comes next, which grows back to meet
// it.
//
// Both change the length of the transcript, so both move the frame unless the change is a
// multiple of three, which is why this recomputes the ORF instead of drawing a band.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let SITES = null, EXONS = null;
class Annotation {
    constructor(type, name, xi, xf, strand) {
        this.type = type; this.name = name; this.xi = xi; this.xf = xf; this.strand = strand;
    }
}
const load = async (p, ...a) => {
    if (/annotation\.js$/.test(p)) return Annotation;
    if (/sites-profile\.js$/.test(p)) return SITES;
    if (/track-regions\.js$/.test(p)) return { exons: () => EXONS };
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const said = [];
const graph = { setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m),
    wake() { }, rescale() { }, pushOntoHistory() { this.history = (this.history || 0) + 1; } };
const last = () => said[said.length - 1] || '';

// Four exons at 1000, 2000, 3000, 4000, each 100 nt. The acceptor under test sits at 2500,
// in the intron between exon 2 and exon 3.
const mkExons = () => [
    { xi: 1000, xf: 1099 }, { xi: 2000, xf: 2099 },
    { xi: 3000, xf: 3099 }, { xi: 4000, xf: 4099 }];
const mkTrack = (strand) => {
    const ex = mkExons();
    EXONS = ex;
    return {
        name: 'DNM1', xi: 1000, xf: 5000, strand: strand == null ? 1 : strand,
        sequence: 'A'.repeat(4000), orf: { sequence: 'M'.repeat(133) },
        annotations: ex.slice(), added: [],
        add(an) { this.annotations.push(an); this.added.push(an); },
        generateORF() { this.__orfRuns = (this.__orfRuns || 0) + 1; this.orf = { sequence: 'M'.repeat(150) }; }
    };
};
const run = (t, j, opts) => load('baja/bio/splicing/acceptor-to-exon.js', graph, t, j, null, opts || {});

(async () => {
    // ---- A DONOR AFTER IT: A NEW EXON --------------------------------------------------------
    SITES = { ok: true, acceptor: [], donor: [[2700, 0.82]] };
    let t = mkTrack(1);
    said.length = 0;
    let r = await run(t, { d: 2099, a: 2500 });
    ok(r.ok && r.how === 'add', 'a donor at exon distance means a new exon: ' + r.how);
    ok(r.lo === 2501 && r.hi === 2699, 'running from the acceptor to that donor: '
       + r.lo + '-' + r.hi);
    ok(t.added.length === 1 && t.added[0].type === 'Exon',
       'written to the track as an exon annotation');
    ok(t.__orfRuns === 1, 'and the reading frame is recomputed, which is the point of it');
    ok(graph.history === 1, 'with history taken first, so undo puts the annotation back');
    ok(/Added an exon at 2,501/.test(last()), 'said plainly: ' + last().slice(0, 55));
    ok(/scoring 0\.82/.test(last()), 'naming the donor that closes it');
    ok(/199 nt is not a multiple of three \(frame 1\)/.test(last()),
       'and what that does to the frame: ' + last().slice(-150, -60));
    ok(/133 aa → 150 aa/.test(last()), 'with the protein before and after');

    // A donor too close, too far, or too weak closes nothing.
    for (const [donor, why] of [[[2510, 0.9], 'too close'], [[4500, 0.9], 'too far'],
                                [[2700, 0.05], 'too weak']]) {
        SITES = { ok: true, acceptor: [], donor: [donor] };
        t = mkTrack(1);
        r = await run(t, { d: 2099, a: 2500 });
        ok(r.ok && r.how === 'extend', 'a donor ' + why + ' does not close a new exon: ' + r.how);
    }

    // A donor INSIDE an existing exon is not available either: an exon cannot end in the
    // middle of another one.
    SITES = { ok: true, acceptor: [], donor: [[3050, 0.95]] };
    t = mkTrack(1);
    r = await run(t, { d: 2099, a: 2500 });
    ok(r.how === 'extend', 'nor one inside the next exon');

    // ---- NO DONOR: THE NEXT EXON GROWS BACK --------------------------------------------------
    SITES = { ok: true, acceptor: [], donor: [] };
    t = mkTrack(1);
    said.length = 0;
    r = await run(t, { d: 2099, a: 2500 });
    ok(r.ok && r.how === 'extend', 'with no donor at all, the next exon is extended');
    ok(r.lo === 2501 && r.hi === 3099, 'back to the acceptor: ' + r.lo + '-' + r.hi);
    ok(r.added === 499, 'by the distance between them: ' + r.added);
    ok(t.added.length === 0, 'without adding a second annotation over the first');
    ok(EXONS[2].xi === 2501, 'the exon annotation itself moved: ' + EXONS[2].xi);
    ok(t.__orfRuns === 1, 'and the frame is recomputed here too');
    ok(/Extended exon 3 back to this acceptor/.test(last()), last().slice(0, 50));
    ok(/nothing could have closed a new exon/.test(last()),
       'saying why it was an extension and not an addition');

    // AN EXON WHOSE LENGTH IS A MULTIPLE OF THREE keeps the frame, and saying so matters as
    // much as saying the opposite.
    SITES = { ok: true, acceptor: [], donor: [[2700, 0.82]] };
    t = mkTrack(1);
    said.length = 0;
    r = await run(t, { d: 2099, a: 2499 });
    ok(r.added === 200 && r.frame === 2, 'frame 2 for a 200 nt exon');
    SITES = { ok: true, acceptor: [], donor: [[2701, 0.82]] };
    t = mkTrack(1);
    said.length = 0;
    r = await run(t, { d: 2099, a: 2499 });
    ok(r.frame === 0 && /keeps its frame/.test(last()),
       'and a multiple of three is said to keep it: ' + last().slice(-90, -40));

    // ---- TRANSCRIPT ORDER ON A MINUS-STRAND TRACK ----------------------------------------------
    // Downstream of an acceptor is the direction of DECREASING coordinates there, and an
    // exon opens at its larger end. Written once for both strands, this is the step that
    // goes wrong while still producing a plausible-looking exon.
    SITES = { ok: true, acceptor: [], donor: [[2300, 0.82]] };
    t = mkTrack(-1);
    r = await run(t, { d: 3000, a: 2500 });
    ok(r.ok && r.how === 'add' && r.lo === 2301 && r.hi === 2499,
       'minus strand: the exon runs from the donor up to the acceptor: ' + r.lo + '-' + r.hi);
    SITES = { ok: true, acceptor: [], donor: [] };
    t = mkTrack(-1);
    r = await run(t, { d: 3000, a: 2500 });
    ok(r.how === 'extend' && r.hi === 2499 && EXONS[1].xf === 2499,
       'and with no donor, the exon BELOW it grows up to meet it: ' + r.lo + '-' + r.hi);

    // ---- WHAT IS REFUSED -------------------------------------------------------------------------
    SITES = { ok: true, acceptor: [], donor: [] };
    t = mkTrack(1);
    said.length = 0;
    r = await run(t, { d: 1099, a: 2000 });
    ok(!r.ok && /start of exon 2 already/.test(r.why),
       'an acceptor the transcript already uses: ' + r.why);
    t = mkTrack(1);
    said.length = 0;
    r = await run(t, { d: 1099, a: 2050 });
    ok(!r.ok && /inside exon 2/.test(r.why) && /split an exon/.test(r.why),
       'an acceptor inside an exon, with what that edit would really be: ' + r.why.slice(0, 70));
    t = mkTrack(1);
    said.length = 0;
    r = await run(t, { d: 4099, a: 4500 });
    ok(!r.ok && /downstream of everything/.test(r.why),
       'an acceptor past the last exon with no donor after it: ' + r.why.slice(-60));
    t = mkTrack(1); t.sequence = '';
    said.length = 0;
    r = await run(t, { d: 2099, a: 2500 });
    ok(!r.ok && /no sequence loaded/.test(r.why), 'a track with no sequence');
    EXONS = [];
    t = mkTrack(1); EXONS = [];
    said.length = 0;
    r = await run(t, { d: 2099, a: 2500 });
    ok(!r.ok && /no annotated exons/.test(r.why), 'a track with no exons: ' + r.why.slice(0, 50));
    EXONS = mkExons();
    SITES = { ok: false, reason: 'DNM1 holds a spliced sequence in a genomic frame.' };
    t = mkTrack(1);
    said.length = 0;
    r = await run(t, { d: 2099, a: 2500 });
    ok(!r.ok && /spliced sequence/.test(last()),
       'and the site model’s own refusal is repeated rather than swallowed');

    // ---- A TRACK THAT CANNOT RECOMPUTE SAYS SO ---------------------------------------------------
    // Editing the annotation and leaving a stale protein on screen is worse than not
    // editing: the picture and the frame would disagree and nothing would say which is which.
    SITES = { ok: true, acceptor: [], donor: [[2700, 0.82]] };
    t = mkTrack(1); t.generateORF = () => { throw new Error('no frame here'); };
    said.length = 0;
    r = await run(t, { d: 2099, a: 2500 });
    ok(r.ok && r.orf === false, 'the edit still happens');
    ok(/could not recompute its reading frame/.test(last()),
       'and the protein on screen is declared stale: ' + last().slice(-120, -40));

    // ---- AND IT IS ON THE MENU ----------------------------------------------------------------------
    const menu = fs.readFileSync('baja/bio/splicing/junction-menu.js', 'utf8');
    ok(/Use this acceptor/.test(menu), 'the arc menu offers it');
    ok(/acceptor-to-exon\.js/.test(menu), 'through this module');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
