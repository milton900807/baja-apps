// THE ORDERING STRAND IS THE ANTISENSE OF WHAT THE COMPOUND BINDS.
//
//     node tools/test/compound-sequences.js
//
// synthesisSequence is written by a dozen paths and they have not agreed: some store the
// antisense, some the target, and select-compounds.js reads o.sequence as the TARGET while
// track-design-menu.js writes the antisense into it. A field meaning two things is a field
// that gets ordered wrongly.
//
// So for a SINGLE-STRANDED compound the ordering strand is derived from the target -- the
// one unambiguous fact, because it is the stretch of transcript the compound sits on -- and
// the stored value is reported beside it rather than used.
//
// AN SI-RNA IS NOT THAT. A duplex has two strands and neither is "the antisense of the
// target" the way a gapmer is: reverse-complementing a stored duplex strand produces the
// OTHER strand and calls it the order. Those are left exactly as given.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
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

const COMP = { A: 'T', T: 'A', C: 'G', G: 'C' };
const rc = (s) => s.split('').reverse().map((c) => COMP[c]).join('');

const TARGET = 'ATGATATCTTCCTTAAGA';        // 18 nt of transcript
const ANTI = rc(TARGET);                     // what you would order against it

(async () => {
    const S = await load('baja/bio/compound-sequences.js');

    // ---- DERIVED, NOT TRUSTED -------------------------------------------------------------
    // The stored field says the TARGET, which is one of the two things the codebase has
    // meant by it. The ordering strand is still the antisense.
    let s = S.of({ type: 'aso', targetSequence: TARGET, synthesisSequence: TARGET });
    ok(s.synthesis === ANTI, 'a stored target does not become the order: ' + s.synthesis);
    ok(s.synthesis_from === 'target', 'and it says where it came from: ' + s.synthesis_from);
    ok(s.synthesis_disagrees === true, 'and that the stored value disagreed');
    ok(s.synthesis_stored === TARGET, 'keeping what was stored, rather than hiding it');

    // Stored correctly: the same answer, and no disagreement reported.
    s = S.of({ type: 'aso', targetSequence: TARGET, synthesisSequence: ANTI });
    ok(s.synthesis === ANTI && s.synthesis_disagrees === false,
        'a correctly stored antisense agrees and is unchanged');

    // ---- READ OFF THE TRACK WHEN NOTHING IS STORED ------------------------------------------
    const track = { sequence: 'GGGGG' + TARGET + 'CCCCC', getSequenceRange: null };
    s = S.of({ type: 'aso', xi: 5, xf: 23 }, track);
    ok(s.target === TARGET, 'the target is read off the track at the compound’s span: ' + s.target);
    ok(s.synthesis === ANTI, 'and the order is its reverse complement: ' + s.synthesis);

    // ---- U AND T ARE THE SAME BASE HERE -------------------------------------------------------
    s = S.of({ type: 'aso', targetSequence: TARGET.replace(/T/g, 'U'), synthesisSequence: ANTI });
    ok(s.synthesis === ANTI, 'an RNA-alphabet target gives the same DNA-alphabet order: ' + s.synthesis);
    ok(s.synthesis_disagrees === false, 'and is not reported as a disagreement');

    // ---- AN SI-RNA IS LEFT ALONE ---------------------------------------------------------------
    // Reverse-complementing a duplex strand produces the other strand and calls it the order.
    const guide = 'UUACGUACGUACGUACGUA';
    const passenger = 'UACGUACGUACGUACGUAA';
    s = S.of({ type: 'sirna', targetSequence: TARGET, antisense: guide, sense: passenger,
        synthesisSequence: guide });
    ok(s.synthesis === guide, 'an siRNA keeps the strand it was given: ' + s.synthesis);
    ok(s.synthesis_from === 'stored', 'and says it was stored, not derived: ' + s.synthesis_from);
    ok(s.synthesis_disagrees === false, 'with no disagreement claimed about it');

    // A duplex detected by its strands rather than its type word.
    s = S.of({ type: 'oligo', targetSequence: TARGET, sense: passenger, synthesisSequence: guide });
    ok(s.synthesis === guide, 'a compound carrying a sense strand is a duplex whatever it is called');

    // And one detected by carrying a duplex.
    s = S.of({ type: 'oligo', targetSequence: TARGET, duplex: guide + '/' + passenger,
        synthesisSequence: guide });
    ok(s.synthesis === guide, 'so is one carrying a duplex');

    // ---- NOTHING TO DERIVE FROM IS NOT A LICENCE TO INVENT ---------------------------------------
    s = S.of({ type: 'aso', synthesisSequence: ANTI });
    ok(s.synthesis === ANTI && s.synthesis_from === 'stored',
        'with no target, the stored value stands and says so: ' + s.synthesis_from);
    s = S.of({ type: 'aso', targetSequence: 'not a sequence at all', synthesisSequence: ANTI });
    ok(s.synthesis === ANTI && s.synthesis_from === 'stored',
        'and a target that is not bases is not reverse-complemented into one');

    // ---- TWO SEQUENCES IN ONE FIELD ARE NOT ONE LONG OLIGO -----------------------------------------
    //
    // A target and its antisense pasted into the one cell, tab between them. Collapsing the
    // whitespace first made that a clean-looking 36-mer that passed every base check and was
    // offered as the strand to order, which is how it reached an order form.
    s = S.of({ type: 'aso', synthesisSequence: TARGET + '\t' + ANTI });
    ok(s.synthesis === '' && s.synthesis_from === 'none',
        'no order is claimed from it: ' + JSON.stringify(s.synthesis));
    ok(/not one sequence of bases/.test(s.synthesis_problem),
        'and the reason says what is wrong with the data: ' + s.synthesis_problem);
    ok(s.synthesis_stored.indexOf(TARGET) === 0,
        'the field itself is still reported, so the compound can be found and fixed');
    // With a target to derive from, the order is worked out regardless. It is not called a
    // DISAGREEMENT, though: that word is for a stored strand that says something different,
    // and this field does not say a strand at all. It is reported as a problem instead, so
    // the two cases stay distinguishable to anything that reads them.
    s = S.of({ type: 'aso', targetSequence: TARGET, synthesisSequence: TARGET + ' ' + ANTI });
    ok(s.synthesis === ANTI, 'a derivable target still gives the order: ' + s.synthesis);
    ok(s.synthesis_disagrees === false, 'not reported as a strand that disagrees');
    ok(/not one sequence of bases/.test(s.synthesis_problem),
        'but the broken field is still reported: ' + s.synthesis_problem);

    // ---- o.sequence IS THE TARGET AND IS NEVER THE ORDER -------------------------------------------
    //
    // Nearly every writer in the editor puts the target in o.sequence. Falling back to it for
    // a single strand handed back the site the compound binds AS THE STRAND TO ORDER: the one
    // molecule that must never be synthesised, and indistinguishable on screen from the right
    // one.
    s = S.of({ type: 'aso', sequence: TARGET });
    ok(s.synthesis === '' && s.synthesis_from === 'none',
        'a compound with only o.sequence has no order: ' + JSON.stringify(s.synthesis));
    ok(s.synthesis !== TARGET, 'and certainly not the target itself');
    ok(/no target/.test(s.synthesis_problem), 'with the reason said plainly: ' + s.synthesis_problem);
    // The target is still reported as the target, which is what that field does hold.
    s = S.of({ type: 'aso', sequence: TARGET, targetSequence: TARGET });
    ok(s.synthesis === ANTI, 'named as the target, it becomes an order: ' + s.synthesis);

    // A FASTA record under the compound's bare name is the order, so there isn't one when
    // there is no order. It used to be filled from o.sequence, which is the target.
    const recs = S.records({ type: 'aso', name: 'x', sequence: TARGET }, null);
    ok(!recs.some((r) => r.name === 'x'),
        'no unsuffixed FASTA record either: ' + JSON.stringify(recs.map((r) => r.name)));

    // ---- AN EMPTY COMPOUND ------------------------------------------------------------------------
    s = S.of(null);
    ok(s.synthesis === '' && s.synthesis_disagrees === false, 'no compound, no claims');

    // ---- THE COLUMNS STILL LINE UP -----------------------------------------------------------------
    // row() writes COLUMNS in order, and a sheet whose header and cells disagree is worse
    // than one with a missing column.
    s = S.of({ type: 'aso', targetSequence: TARGET });
    ok(S.COLUMNS.length === S.row(s).length,
        'the header and the row are the same width: ' + S.COLUMNS.length + ' vs ' + S.row(s).length);
    ok(S.row(s)[S.COLUMNS.indexOf('synthesis_sequence')] === ANTI,
        'and the synthesis column holds the derived order');
    // ---- ONE TARGET SITE, EVEN WHEN THE FIELD HOLDS TWO SEQUENCES ---------------------------
    // targetSequence is written by several paths and some store TWO reads of the one site, tab
    // apart: the two copies of an allele, differing at the single base that discriminates.
    // That is the duplex storage convention reused for a single-stranded oligo. Handed back
    // verbatim, the pair went into Copy target sequences, the XLSX, the CSV and the vendor
    // codes, because every one of them reads s.target from here.
    {
        const PAIR = 'CATGATTCAGTTTATCACTC\tCATGATTCAGTTCATCACTC';
        const q = S.of({ name: 'ASO', xi: 100, xf: 119, targetSequence: PAIR }, null);
        ok(q.target === 'CATGATTCAGTTTATCACTC',
           'the target site is ONE sequence, the first read: ' + q.target);
        ok(q.target.indexOf('\t') < 0 && q.target.length === 20,
           'so Copy target sequences gets one 20-base sequence, not a 41-character pair');
        ok((q.target_reads || []).length === 2,
           'with both reads kept, so a field holding something else stays visible: '
           + JSON.stringify(q.target_reads));

        // A duplex keeps its two strands in their own fields, so splitting the target site
        // takes nothing away from an siRNA.
        const d = S.of({ name: 'siRNA', xi: 100, xf: 119, targetSequence: PAIR,
                         sense: 'ACGUACGUACGUACGUACGU', antisense: 'ACGUACGUACGUACGUACGA' }, null);
        ok(d.sense && d.antisense, 'a duplex still carries both strands');
        ok(d.target.indexOf('\t') < 0, 'and its target site is still one sequence');

        // One sequence stays one sequence.
        const one = S.of({ name: 'plain', xi: 100, xf: 119, targetSequence: 'ACGTACGTACGTACGTACGT' }, null);
        ok(one.target === 'ACGTACGTACGTACGTACGT', 'a single stored sequence is unchanged');
        ok((one.target_reads || []).length === 1, 'and reads as one');

        // AND THE SPLIT IS DEFINED ONCE. compound-target-match.js asks the same question of the
        // same fields; two definitions of where one sequence ends is how this drifts apart.
        ok(typeof S.splitReads === 'function', 'the splitter is exported for the one other caller');
        ok(S.splitReads(PAIR).length === 2 && S.splitReads(PAIR)[0] === 'CATGATTCAGTTTATCACTC',
           'and splits the canvas pair the same way: ' + JSON.stringify(S.splitReads(PAIR)));
    }


    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
