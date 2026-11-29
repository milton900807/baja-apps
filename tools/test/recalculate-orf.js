// THE READING FRAME, WORKED OUT AGAIN FROM WHAT THE TRACK NOW HOLDS.
//
//     node tools/test/recalculate-orf.js
//
// The ORF is derived: the exon annotations and the sequence decide it, and the track
// computes it once. Everything that edits either of those leaves a protein on screen that
// was computed before the edit, and nothing marks it stale because nothing knows it is --
// it looks exactly like a protein that has just been worked out.
//
// Which is why "Recalculated." would be the least useful possible answer. The question
// behind the click is whether the frame moved, by how much, and whether the protein got
// shorter, which is what a premature stop looks like. A run that changes nothing has to
// say so too, since no change is usually the thing being checked for.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
// AN ANNOTATION IS NOT A BAG OF COORDINATES. The renderer calls draw() and
// inAnnotation() on every one, so a plain object pushed onto the list throws on the next
// frame and keeps throwing, once per annotation per repaint, until the page is reloaded.
// The real class is what the editor hands back here, so the test uses it.
let ANNOTATION_AVAILABLE = true;
class RealAnnotation {
    constructor(type, name, xi, xf, strand) {
        this.type = type; this.name = name; this.xi = xi; this.xf = xf; this.strand = strand;
    }
    inAnnotation(x) { return x >= this.xi && x <= this.xf; }
    async draw() { }
}
const load = async (p, ...a) => {
    if (/flexigraph\/annotation\.js$/.test(p)) {
        if (!ANNOTATION_AVAILABLE) throw new Error('not loaded');
        return RealAnnotation;
    }
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const said = [];
const graph = { setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m),
    wake() { }, rescale() { }, pushOntoHistory() { this.history = (this.history || 0) + 1; } };
const last = () => said[said.length - 1] || '';

const stopSeq = (before, stop) => 'A'.repeat(before) + stop + 'C'.repeat(200);
const idx = (from, n) => Array.from({ length: n }, (_, i) => from + i);
const mkTrack = (orf, next) => ({
    name: 'DNM1', sequence: 'A'.repeat(4000), orf: orf,
    generateORF() { this.orf = (typeof next === 'function') ? next() : next; }
});
const run = (t) => load('baja/bio/orfs/recalculate-orf.js', graph, t, {});

(async () => {
    // ---- NOTHING CHANGED IS AN ANSWER -----------------------------------------------------------
    const same = { sequence: 'M'.repeat(100), cdsi: idx(1000, 300) };
    let t = mkTrack({ sequence: 'M'.repeat(100), cdsi: idx(1000, 300) }, same);
    said.length = 0;
    let r = await run(t);
    ok(r.ok && r.changed === false, 'an unchanged frame reports no change');
    ok(/100 aa from 300 nt/.test(last()), 'with the shape of it: ' + last().slice(0, 50));
    ok(/1,000–1,299/.test(last()),
       'and where the coding sequence runs, read out of the codon records rather than '
       + 'printed as 0–0: ' + (/of coding sequence[^.]*/.exec(last()) || [''])[0]);
    ok(/Identical to the protein that was already there/.test(last()),
       'said as a finding, which is usually the thing being checked for');
    ok(graph.history === 1, 'history is taken first, so undo puts the previous frame back');

    // ---- A FRAMESHIFT IS THE THING WORTH PRINTING -------------------------------------------------
    t = mkTrack({ sequence: 'M'.repeat(100), cdsi: idx(1000, 300) },
        { sequence: 'M'.repeat(40), cdsi: idx(1000, 121) });
    said.length = 0;
    r = await run(t);
    ok(r.changed === true && r.frameShift === true, 'a frame shift is reported as one');
    ok(/100 aa → 40 aa \(-60\)/.test(last()), 'with the protein change: ' + last().slice(-220, -120));
    ok(/not a multiple of three/.test(last()), 'and why everything downstream moves');
    ok(/ends at a stop codon|not a stop codon/.test(last()),
       'plus what the protein ended ON, which is the question a shorter one raises');

    // A change that keeps the frame is a different statement and gets a different sentence.
    t = mkTrack({ sequence: 'M'.repeat(100), cdsi: idx(1000, 300) },
        { sequence: 'M'.repeat(110), cdsi: idx(1000, 330) });
    said.length = 0;
    r = await run(t);
    ok(r.frameShift === false && /a multiple of three, so the frame downstream is unchanged/.test(last()),
       'a multiple of three is said to keep the frame: ' + last().slice(-130, -40));
    ok(!/premature stop/.test(last()), 'and a longer protein is not called a premature stop');

    // ---- NO FRAME AT ALL IS NOT A FAILURE -----------------------------------------------------------
    t = mkTrack({ sequence: 'M'.repeat(100), cdsi: idx(1000, 300) }, null);
    said.length = 0;
    r = await run(t);
    ok(r.ok === true, 'a track that yields no frame is still a successful run');
    ok(/not a failure of the calculation/.test(last()),
       'said as a property of the track: ' + last().slice(-120, -40));
    ok(/Translation annotation/.test(last()), 'naming what it reads, so there is something to fix');

    // ---- DID IT END AT A STOP, OR JUST RUN OUT? ------------------------------------------------
    // The peptide row simply stops, and the two reasons look identical on screen:
    // translation reached an in-frame stop, or the coding sequence ran out from under it.
    // One is a protein ending where the transcript says it ends; the other is a CDS that
    // never reaches a terminator, which is an annotation to fix rather than a result.
    const mkStop = (stop, beforeAa, afterAa) => ({
        name: 'DNM1', xi: 1000, strand: 1, annotations: [],
        sequence: stopSeq(300, stop),
        orf: { sequence: 'M'.repeat(beforeAa), cdsi: idx(1000, beforeAa * 3) },
        add(a) { this.annotations.push(a); },
        generateORF() { this.orf = { sequence: 'M'.repeat(afterAa), cdsi: idx(1000, afterAa * 3) }; }
    });
    for (const [codon, named] of [['TGA', 'opal'], ['TAA', 'ochre'], ['TAG', 'amber']]) {
        t = mkStop(codon, 200, 100);
        said.length = 0;
        r = await run(t);
        ok(r.stopCodon === codon && /ends at a stop codon/.test(last()),
           'a ' + codon + ' after the last codon is read as one, and named (' + named + ')');
    }
    t = mkStop('CCC', 200, 100);
    said.length = 0;
    r = await run(t);
    ok(r.stopCodon === 'CCC' && /not a stop codon/.test(last()),
       'and three bases that are not a stop say the CDS ran out instead');
    ok(/annotation to fix rather than a result/.test(last()),
       'which is a different kind of answer: ' + last().slice(-90, -40));

    // Transcript order comes from the CDS, not from the track's strand field: a pre-mRNA
    // track carries the strand of the genome SLICE, not of the gene.
    t = {
        name: 'DNM3', xi: 1000, strand: 1, annotations: [],
        // TCA on the plus strand reads as TGA going the other way.
        // Offsets 98,99,100 are T,C,A, so positions 1098,1099,1100 complemented and read
        // from 1100 downwards spell TGA.
        sequence: 'A'.repeat(98) + 'TCA' + 'G'.repeat(400),
        orf: { sequence: 'M'.repeat(200), cdsi: idx(1100, 1).concat([]) },
        add(a) { this.annotations.push(a); },
        generateORF() {
            // Descending indices: the CDS runs right to left.
            this.orf = { sequence: 'M'.repeat(100),
                cdsi: Array.from({ length: 300 }, (_, i) => ({ index: 1400 - i })) };
        }
    };
    said.length = 0;
    r = await run(t);
    ok(r.stopCodon === 'TGA',
       'a minus-strand CDS reads its terminator complemented and backwards: ' + r.stopCodon);

    // ---- AND A PREMATURE ONE GOES ON THE TRACK ---------------------------------------------------
    // The message scrolls away; the annotation does not, and everything else that reads
    // annotations can then see it.
    t = mkStop('TGA', 200, 100);
    said.length = 0;
    r = await run(t);
    ok(r.ptc === true && t.annotations.length === 1, 'a premature stop is added to the track');
    const an = t.annotations[0];
    ok(an.type === 'PTC' && an.name === 'PTC TGA', 'as a PTC object: ' + JSON.stringify(an.name));
    ok(typeof an.draw === 'function' && typeof an.inAnnotation === 'function',
       'built from the real Annotation class, so the next repaint can draw it: a plain '
       + 'object here throws once per annotation per frame until the page is reloaded');

    // ---- AND AT THE RIGHT THREE BASES, FACING THE RIGHT WAY ----------------------------
    // The question this answers: a stop codon read backwards is a different codon. TGA
    // reversed is AGT, which is Ser, so a frame read the wrong way round does not fail
    // loudly -- it calls no stop where there is one and calls one where there is not. The
    // only proof is the COORDINATES: on a plus-strand CDS the terminator is the three bases
    // immediately after the last coding base, and on a minus-strand one it is the three
    // immediately before.
    // cdsi entries are a bare position in some of these fixtures and a codon record in
    // others, which is exactly what the code under test has to cope with too.
    const lastIdx = (tr) => {
        const c = tr.orf.cdsi, e = c[c.length - 1];
        return (e && typeof e === 'object') ? e.index : e;
    };
    t = mkStop('TGA', 200, 100);
    said.length = 0;
    r = await run(t);
    let p0 = t.annotations.find((a) => a.type === 'PTC');
    ok(p0.xi === lastIdx(t) + 1,
       'on a plus-strand CDS the PTC starts at the base after the last coding base');
    ok(p0.xf === p0.xi + 2, 'and spans exactly three bases');

    t = {
        name: 'DNM3', xi: 1000, strand: 1, annotations: [],
        sequence: 'A'.repeat(98) + 'TCA' + 'G'.repeat(400),
        orf: { sequence: 'M'.repeat(200), cdsi: idx(1100, 1) },
        add(a) { this.annotations.push(a); },
        generateORF() {
            this.orf = { sequence: 'M'.repeat(100),
                cdsi: Array.from({ length: 300 }, (_, i) => ({ index: 1400 - i })) };
        }
    };
    said.length = 0;
    r = await run(t);
    p0 = t.annotations.find((a) => a.type === 'PTC');
    ok(!!p0 && p0.xi === lastIdx(t) - 3,
       'on a minus-strand CDS it starts three bases BEFORE the last coding base');
    ok(p0 && p0.xf === p0.xi + 2, 'and still spans three, written low to high for drawing');

    // ---- THE FRAME THE EDITOR IS SHOWING -----------------------------------------------
    // The case on screen: a CDS whose last codons are CTT CAC ACC -- Leu, His, Thr -- with
    // TGA next. If the reading were off by a base or running the other way, these three
    // residues and this terminator could not both be true, so asserting them together is
    // what makes the call checkable rather than plausible.
    const tail = 'CCTCTTCACACC';                       // Pro Leu His Thr
    const frame = 'ATG' + 'GCC'.repeat(40) + tail + 'TGA' + 'CCTCGCTTTT';
    t = {
        name: 'DNM1', xi: 1000, strand: 1, annotations: [],
        sequence: frame,
        orf: { sequence: 'M'.repeat(200), cdsi: idx(1000, 600) },
        add(a) { this.annotations.push(a); },
        generateORF() {
            const n = 3 + 40 * 3 + tail.length;        // every coding base, stop excluded
            this.orf = { sequence: 'M'.repeat(n / 3), cdsi: idx(1000, n) };
        }
    };
    said.length = 0;
    r = await run(t);
    ok(r.stopCodon === 'TGA', 'the terminator after CTT CAC ACC reads as TGA, forwards');
    p0 = t.annotations.find((a) => a.type === 'PTC');
    ok(p0 && p0.xi === 1000 + 3 + 120 + tail.length,
       'placed on the three bases that follow the last residue, not before them');
    ok(/TGA \(opal\)/.test(said.join(' ')), 'and named as the opal terminator');
    ok(an.xi === 1300 && an.xf === 1302, 'at the stop codon itself: ' + an.xi + '-' + an.xf);
    ok(/100 residues short/.test(an.note), 'carrying why it is called premature');
    ok(/Marked on the track as a PTC/.test(last()), 'and the message says it was marked');

    // AND WITHOUT THAT CLASS, NOTHING IS ADDED. A finding that cannot be recorded safely
    // is worth less than a working canvas.
    ANNOTATION_AVAILABLE = false;
    t = mkStop('TGA', 200, 100);
    said.length = 0;
    r = await run(t);
    ok(r.ptc === false && t.annotations.length === 0,
       'with no annotation class, no object is pushed onto the track');
    ok(/could not be loaded, so it was not marked/.test(last()),
       'and the message says the finding stands but was not marked: ' + last().slice(-90, -40));
    ANNOTATION_AVAILABLE = true;

    // PREMATURE AGAINST SOMETHING REAL. A stop is not called early just for being short of
    // the last base: it is early relative to the protein this track had.
    t = mkStop('TGA', 100, 100);
    r = await run(t);
    ok(r.ptc === false && t.annotations.length === 0,
       'a stop that loses no residues is not marked as premature');
    t = mkStop('TGA', 100, 120);
    r = await run(t);
    ok(r.ptc === false, 'nor is one on a protein that got longer');

    // Pressing it twice does not leave two.
    t = mkStop('TGA', 200, 100);
    await run(t);
    // Put the longer protein back so the second run has the same finding to report,
    // rather than nothing to add.
    t.orf = { sequence: 'M'.repeat(200), cdsi: idx(1000, 600) };
    said.length = 0;
    await run(t);
    ok(t.annotations.length === 1, 'running it again leaves one PTC, not two');
    ok(/already marked/.test(last()), 'and says so: ' + last().slice(-60));

    // ---- AND WHAT IS REFUSED --------------------------------------------------------------------------
    said.length = 0;
    r = await run({ name: 'empty', sequence: '', generateORF() { } });
    ok(!r.ok && /no sequence/.test(r.why), 'no sequence, no frame: ' + r.why.slice(0, 40));
    said.length = 0;
    r = await run({ name: 'plate', sequence: 'ACGT' });
    ok(!r.ok && /does not compute a reading frame/.test(r.why),
       'a track class that has no ORF at all says so rather than throwing');

    // A THROW LEAVES A STALE PROTEIN ON SCREEN, and saying "recalculated" over it would be
    // the one outcome that misleads.
    said.length = 0;
    r = await run({ name: 'DNM1', sequence: 'ACGT', orf: { sequence: 'MMM' },
        generateORF() { throw new Error('no start codon'); } });
    ok(!r.ok && /no start codon/.test(r.why), 'the reason comes through');
    ok(/out of date rather than current/.test(last()),
       'and the protein on screen is declared stale: ' + last().slice(-70));

    // ---- AND ASKED FOR IN WORDS, WITHOUT A ROUND TRIP ---------------------------------------
    // "update ORF peptide sequence on DNM1" came back as "the model declined this request",
    // which is a sentence about a safety classifier and not about the editor: the operation
    // is local, reads two annotations and changes nothing. A request this unambiguous
    // should not be making a round trip at all.
    const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    const i0 = cap.indexOf('if (/\\b(recalculat');
    const i1 = cap.indexOf('const spec = (LIST.find', i0);
    const planner = new Function('raw', 'tracks', cap.slice(i0, i1) + '\nreturn null;');
    const TRACKS = () => [{ name: 'DNM1' }, { name: 'DNM3' }];

    let plan = planner('update orf peptide sequence on dnm1', TRACKS);
    ok(plan && plan.capability === 'recalculate_orf',
       'the words that were declined now plan locally: ' + JSON.stringify(plan));
    ok(plan.args.track === 'DNM1', 'with the track taken from the sentence');
    for (const q of ['recalculate the orf', 'recompute the reading frame',
                     'refresh the peptide sequence', 'redo the translation',
                     're-calculate the cds']) {
        ok(!!planner(q, TRACKS), 'and so does "' + q + '"');
    }
    // NARROW ON PURPOSE. A verb of recalculation AND a noun for the frame, both required,
    // so a sentence merely mentioning a protein still goes to the planner that can read it.
    for (const q of ['show me the protein domains', 'update the variants',
                     'what is the peptide at this snp', 'recalculate the gc content']) {
        ok(planner(q, TRACKS) === null, '"' + q + '" is left to the planner');
    }
    ok(/name: 'recalculate_orf'/.test(cap), 'and the operation exists to be planned');
    ok(/update ORF peptide sequence/.test(cap), 'under the words it was asked for in');

    // ---- AND IT IS ON THE MENU -------------------------------------------------------------------------
    const mo = fs.readFileSync('baja/manchester/menu/mouse-over-highlight.js', 'utf8');
    ok(/Recalculate ORF \/ peptide/.test(mo), 'the Sequence menu offers it');
    ok(mo.indexOf("go('Translate / ORF...'") < mo.indexOf("go('Recalculate ORF / peptide'"),
       'next to Translate / ORF, which is what it is the other half of');

    // AND ON THE EXON MENU, which is the menu open at the moment the question arises:
    // adding an exon, extending one to a new acceptor and deleting one all move the stop,
    // and the protein on screen was worked out before that.
    const mf = fs.readFileSync('baja/manchester/menu/menu-factory.js', 'utf8');
    ok(/label: 'Recalculate ORF \/ peptide'/.test(mf), 'the exon menu offers it too');
    ok(/recalculate-orf\.js/.test(mf), 'through the same module, so both say the same thing');
    ok(mf.indexOf("label: 'Exon details'") < mf.indexOf("label: 'Recalculate ORF / peptide'"),
       'under Exon details, where what the exon IS is answered before what it did');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
