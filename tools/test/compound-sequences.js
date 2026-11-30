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

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
