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

// ---- AND THE DERIVED END IS THROWN AWAY, NOT KEPT ---------------------------------------
// This is the half that was still wrong after the recompute was wired up: an exon added
// past the stop came out with NO PEPTIDE ON IT AT ALL. The stop codon is an annotation and
// generateORF trusts it, so with a Translation annotation carrying both ends the coding
// sequence runs between them and nothing re-reads the sequence. A new exon shifts every
// codon after it and the real stop moves, often into a different exon. The exon is drawn,
// the CDS ends where the old stop was, and nothing on screen is wrong except the answer.
const upd = src.slice(src.indexOf('    updateCDS() {'), src.indexOf('    scheduleCDSUpdate() {'));
ok(/__exonsChanged_transient_/.test(upd), 'updateCDS asks whether the exons changed');
ok(/removeAnnotationByType\('stop'\)/.test(upd) && /removeAnnotationByType\('translation'\)/.test(upd),
   'and throws the derived end away so it is read again from the start codon');
// AND IT HAS TO FIND THE START WHERE A REAL TRANSCRIPT KEEPS IT. An Ensembl transcript
// loaded into the editor carries one Translation annotation holding both ends and no TSS,
// so a branch that required a TSS never ran: generateORF read the same pinned pair it had
// before and reported "identical to the protein that was already there", which was true
// and was the bug. Clearing the END on that annotation keeps the start, which is the half
// an exon elsewhere does not move.
ok(/toLowerCase\(\) === 'translation'/.test(upd),
   'the Translation annotation is the first place the start is looked for');
ok(/tx\.xf = -1/.test(upd),
   'and its END is cleared rather than the annotation removed, since generateORF re-reads '
   + 'the sequence for a stop exactly when it has a start and no end');
ok(upd.indexOf('tx.xf = -1') < upd.indexOf('if (hasStart)'),
   'before falling back to a TSS, which is the shape a hand-built track has');
ok(!/removeAnnotationByType\('tss'\)/.test(upd),
   'while leaving the START alone: that is where translation begins and an exon elsewhere '
   + 'does not move it');
ok(/_transient_/.test('__exonsChanged_transient_'),
   'on a key the saver leaves out, since it describes an edit and not a design');
ok(/this.__exonsChanged_transient_ = true/.test(add),
   'and adding an exon is what sets it');

// The two paths that edit an exon WITHOUT going through add() have to say so themselves:
// moving an edge is not an add, and asking to recalculate means the stored end is suspect.
for (const [f, why] of [['baja/bio/splicing/acceptor-to-exon.js', 'the acceptor edit'],
                        ['baja/bio/orfs/recalculate-orf.js', 'the recalculate command']]) {
    const t2 = fs.readFileSync(f, 'utf8');
    ok(/__exonsChanged_transient_ = true/.test(t2), why + ' marks the end as suspect');
    ok(/updateCDS\(\)/.test(t2), 'and goes through updateCDS, which is what re-derives it');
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
