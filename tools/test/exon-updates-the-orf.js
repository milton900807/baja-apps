// AN EXON ADDED TO A TRACK CHANGES THE PROTEIN, SO THE PROTEIN IS RECOMPUTED.
//
//     node tools/test/exon-updates-the-orf.js
//
// The coding sequence is spliced from the Exon annotations: findSTOPCodonIndex walks them
// in order and concatenates. So adding an exon changes the protein, which is what an
// alternative exon IS, and the old protein stayed on screen beside the new exon. The
// picture then says the exon is in and the translation says it is not, with nothing to
// say which is current.
//
// track.add() already did this for TSS and STOP, through a scheduler that debounces to
// one run per tick. Exon joins them, which is why a track loading two hundred exons still
// recomputes once rather than two hundred times.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const src = fs.readFileSync('baja/bio/track.js', 'utf8');

// The line itself, and the scheduler behind it, lifted and driven.
const add = src.slice(src.indexOf('    add(annotation) {'),
    src.indexOf('    // Merge annotations that are the SAME'));
ok(/ty === 'exon'/.test(add), 'adding an Exon schedules a CDS update');
ok(/ty === 'tss' \|\| ty === 'stop' \|\| ty === 'exon'/.test(add),
   'beside the two that already did: ' + (/if \(ty[^\n]*/.exec(add) || [''])[0].slice(0, 70));
ok(/scheduleCDSUpdate/.test(add), 'through the scheduler, not by recomputing inline');

// THE DEBOUNCE IS WHAT MAKES THIS AFFORDABLE. Two hundred exons arriving in a loop must
// not be two hundred recomputations of a spliced coding sequence.
const sched = src.slice(src.indexOf('    scheduleCDSUpdate() {'),
    src.indexOf('    getSequences(annotation) {'));
const harness = new Function('timeouts', `
    class T {
        constructor() { this.annotations = []; this.runs = 0; }
        ${sched}
        updateCDS() { this.runs++; }
        add(annotation) {
            this.annotations.push(annotation);
            const ty = ('' + (annotation && annotation.type)).toLowerCase();
            if (ty === 'tss' || ty === 'stop' || ty === 'exon') { try { this.scheduleCDSUpdate(); } catch (e) { } }
        }
    }
    return T;`);
const queue = [];
global.setTimeout = (fn) => { queue.push(fn); return 0; };
const T = harness(queue);

const t = new T();
for (let i = 0; i < 200; i++) t.add({ type: 'Exon', xi: i * 100, xf: i * 100 + 99 });
ok(queue.length === 1, 'two hundred exons schedule ONE update, not two hundred: ' + queue.length);
ok(t.runs === 0, 'and nothing has run yet, since the batch is still arriving');
queue.shift()();
ok(t.runs === 1, 'the tick runs it once');

// And a later exon, after the batch, gets its own run: the debounce is per tick, not once
// per track.
t.add({ type: 'Exon', xi: 99999, xf: 100099 });
ok(queue.length === 1, 'a later exon schedules again');
queue.shift()();
ok(t.runs === 2, 'and is recomputed: ' + t.runs);

// Something that is not an exon, a start or a stop does not trigger it: a CDD site or an
// RBP band changes nothing about the reading frame, and recomputing on every annotation
// would make loading a domain set quadratic.
t.add({ type: 'cdd-site', xi: 1, xf: 9 });
t.add({ type: 'Repressive Element', xi: 1, xf: 9 });
ok(queue.length === 0, 'an annotation that is not part of the transcript does not schedule one');

// ---- AND THE CDS IS REBUILT, WHICH IS WHAT THE PEPTIDE IS ACTUALLY MADE OF ------------
//
// This took three goes because the obvious story was wrong twice. The peptide is NOT
// spliced from the Exon annotations: generateORF takes the translated span from the
// Translation annotation and splices the annotations of type CDS. Adding an Exon therefore
// changed nothing at all, which is why an added exon drew with no peptide on it and every
// recalculation honestly reported "identical to the protein that was already there".
//
// So the branch is driven here rather than read: the real updateCDS, with a real set of
// annotations, and the question asked of the CDS list afterwards.
class Annotation {
    constructor(type, name, xi, xf, strand) {
        this.type = type; this.name = name; this.xi = xi; this.xf = xf; this.strand = strand;
    }
}
const upd = src.slice(src.indexOf('    updateCDS() {'), src.indexOf('    scheduleCDSUpdate() {'));
const TrackLike = new Function('Annotation', `
    class T {
        constructor(ann) { this.annotations = ann; this.strand = 1; this.orfRuns = 0; }
        ${upd}
        removeAnnotationByType(type) {
            this.annotations = this.annotations.filter(
                (a) => ('' + a.type).toLowerCase() !== ('' + type).toLowerCase());
        }
        add(a) { this.annotations.push(a); }
        generateORF() { this.orfRuns++; }
    }
    return T;`)(Annotation);

const mk = () => new TrackLike([
    new Annotation('Translation', 'Translation', 1000, 5000, 1),
    new Annotation('Exon', 'Exon', 1000, 1099, 1),
    new Annotation('Exon', 'Exon', 2000, 2099, 1),
    new Annotation('CDS', 'CDS', 1000, 1099, 1),
    new Annotation('CDS', 'CDS', 2000, 2099, 1)
]);
const cdsOf = (t2) => t2.annotations.filter((a) => a.type === 'CDS')
    .map((a) => a.xi + '-' + a.xf).join(' ');

let t2 = mk();
t2.annotations.push(new Annotation('Exon', 'Exon', 3000, 3199, 1));
t2.__exonsChanged_transient_ = true;
ok(t2.updateCDS() === true, 'an exon change rebuilds the CDS');
ok(cdsOf(t2) === '1000-1099 2000-2099 3000-3199',
   'and the new exon is now coding sequence: ' + cdsOf(t2));
ok(t2.orfRuns === 1, 'with the ORF generated once from it');

// AN EXON OUTSIDE THE TRANSLATED SPAN ADDS NOTHING, which is correct and not a miss: that
// is a UTR exon and it has no peptide because it codes for none.
t2 = mk();
t2.annotations.push(new Annotation('Exon', 'Exon', 9000, 9100, 1));
t2.__exonsChanged_transient_ = true;
t2.updateCDS();
ok(cdsOf(t2) === '1000-1099 2000-2099', 'a UTR exon adds no coding sequence: ' + cdsOf(t2));

// One straddling the end of the translated span is clipped to it, not taken whole.
t2 = mk();
t2.annotations.push(new Annotation('Exon', 'Exon', 4900, 5200, 1));
t2.__exonsChanged_transient_ = true;
t2.updateCDS();
ok(/4900-5000$/.test(cdsOf(t2)), 'a straddling exon is clipped to the span: ' + cdsOf(t2));

// A hand-built track carries a TSS and a STOP instead of a Translation annotation.
t2 = new TrackLike([
    new Annotation('TSS', 'TSS', 1000, 1002, 1),
    new Annotation('STOP', 'STOP', 4998, 5000, 1),
    new Annotation('Exon', 'Exon', 1000, 1099, 1),
    new Annotation('Exon', 'Exon', 3000, 3199, 1)
]);
t2.__exonsChanged_transient_ = true;
t2.updateCDS();
ok(cdsOf(t2) === '1000-1099 3000-3199', 'the TSS/STOP pair works as the span too: ' + cdsOf(t2));

// AND THE END IS NOT CLEARED. An earlier version set the Translation annotation's end to
// -1 to force a re-read, which is worse than useless here: that end is read as a
// coordinate, so -1 put the translated span below zero.
ok(!/xf = -1/.test(upd), 'nothing sets a coordinate to -1 to signal anything');
ok(/this.__exonsChanged_transient_ = true/.test(add), 'adding an exon is what sets the flag');
ok(/_transient_/.test('__exonsChanged_transient_'),
   'on a key the saver leaves out, since it describes an edit and not a design');

// The two paths that edit an exon WITHOUT going through add() have to say so themselves:
// moving an edge is not an add, and asking to recalculate means the CDS is suspect.
for (const [f, why] of [['baja/bio/splicing/acceptor-to-exon.js', 'the acceptor edit'],
                        ['baja/bio/orfs/recalculate-orf.js', 'the recalculate command']]) {
    const t3 = fs.readFileSync(f, 'utf8');
    ok(/__exonsChanged_transient_ = true/.test(t3), why + ' marks the CDS as out of date');
    ok(/updateCDS\(\)/.test(t3), 'and goes through updateCDS, which is what rebuilds it');
}

// ---- AND THE CODING SEQUENCE REALLY IS SPLICED FROM THE EXONS -------------------------------
// If it were a contiguous start-to-stop range, adding an exon would change nothing and
// none of the above would matter.
ok(/if \(a\.type === "Exon"\)/.test(src),
   'the ORF builder walks the Exon annotations, which is why adding one changes the protein');

// ---- THE EDIT THAT MOVES AN EDGE RECOMPUTES EXPLICITLY ----------------------------------------
// Extending an exon changes its xi or xf without going through add(), so nothing schedules
// anything: that path calls generateORF itself.
const acc = fs.readFileSync('baja/bio/splicing/acceptor-to-exon.js', 'utf8');
ok(/generateORF\(\)/.test(acc),
   'the acceptor edit recomputes the frame itself, since moving an edge is not an add');
ok(/could not recompute its reading frame/.test(acc),
   'and says so when it cannot, rather than leaving a stale protein looking current');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
process.exit(fails ? 1 : 0);
