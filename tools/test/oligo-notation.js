// A SYNTHESIS QUOTE'S OLIGOS, READ MECHANICALLY AND MAPPED THE RIGHT WAY ROUND.
//
//     node tools/test/oligo-notation.js
//
// Two decisions this pins, both of which look like details and are not:
//
//   - NO MODEL TRANSCRIBES A BASE. (moeT)*(5Me-moeC) -> TC is an exact grammar. A model
//     asked to transcribe ninety-six twenty-mers gets some subtly wrong, and an oligo with
//     one wrong base maps to a plausible place and looks like a correct result.
//   - AN ASO IS ANTISENSE. A gapmer binds the reverse complement of its target, so a
//     forward-only search reports "no match" for every correctly designed oligo.
//
// The fixture is taken from a real quote, including the two things its PDF did to the
// notation: an entry wrapped mid-oligo across a line break, and hyphens dropped at the
// wrap so the same chemistry appears as (5Me-moeC) and (5MemoeC).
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

// Entry 1 of the quote, verbatim, ending in the qty and price that follow it.
const ENTRY1 = '(moeT)*(5Me-moeC)(moeT) (moeT)(moeA)A* G*G*A* A*G*A* T*(moeA)(moeT) '
    + '(5MemoeC)*(moeA)*(moeT) 20 nmol $120.00';
// An entry the PDF split mid-oligo: the line ends on a star and the next begins on a unit.
const WRAPPED = '(5Me-moeC)*(5Me-moeC)(moeG) (moeT)(5Me-moeC)A* G*A*A* A*G*(5Me-dC)*\n'
    + 'A*(moeA)(moeT) (moeA)*(moeG)*(moeG) 20 nmol $120.00';
const PAGE = 'Quote Q2611147 v1\nLine Line Name Sequence (5\'->3\')/Description Deliverable\n'
    + '1\nmwk0wjrti4s0hs\nin plate 1 well\nA1\n' + ENTRY1 + '\n2\nsomething\nB1\n' + WRAPPED + '\n';

const parse = (t, o) => load('baja/chem/oligo-notation.js', t, o || {});

(async () => {
    let r = await parse(PAGE);
    ok(r.ok && r.oligos.length === 2, 'both entries are read: ' + (r.oligos || []).length);

    // ---- THE BASES, UNIT BY UNIT ----------------------------------------------------------
    // Counted off the notation by hand: T C T T A A G G A A G A T A T C A T.
    const o1 = r.oligos[0];
    ok(o1.bases === 'TCTTAAGGAAGATATCAT',
        'the first oligo reads TCTTAAGGAAGATATCAT: ' + o1.bases);
    ok(o1.length === 18, 'eighteen units: ' + o1.length);

    // ---- A WRAP MID-OLIGO IS ONE OLIGO ----------------------------------------------------
    // The PDF split this one after "(5Me-dC)*" and resumed with "A*(moeA)". Read by lines it
    // is two short fragments; read by units it is one 18-mer.
    const o2 = r.oligos[1];
    ok(o2.length === 18 && o2.bases === 'CCGTCAGAAAGCAATAGG',
        'the wrapped entry comes out whole: ' + o2.bases + ' (' + o2.length + ')');

    // ---- A DROPPED HYPHEN IS THE SAME CHEMISTRY -------------------------------------------
    // (5MemoeC) is (5Me-moeC) with the hyphen lost at the wrap. Treating it as unknown would
    // end the run there and silently truncate the oligo.
    ok(o1.units[15].sugar_name === "2'-O-MOE" && o1.units[15].five_methyl === true,
        'the hyphen-less 5MemoeC is read as 5-methyl MOE C: '
        + JSON.stringify({ s: o1.units[15].sugar_name, m: o1.units[15].five_methyl }));

    // ---- THE GAPMER SHAPE -----------------------------------------------------------------
    // Wings of MOE round a DNA core is what lets RNase H cut, so the pattern is the design.
    ok(o1.gapmer && o1.gapmer.pattern === '5-8-5',
        'a 5-8-5 gapmer: ' + JSON.stringify(o1.gapmer));
    ok(o1.gapmer.gap === 'DNA' && /MOE/.test(o1.gapmer.wing5),
        'MOE wings, DNA gap: ' + o1.gapmer.wing5 + ' / ' + o1.gapmer.gap);

    // ---- MARKED, NOT ASSERTED --------------------------------------------------------------
    // The DNA gap carries a star on every linkage and the wings mostly do not. For a 5-8-5
    // that is far more likely to be the PDF losing marks than a mixed backbone, and the text
    // cannot tell them apart, so unmarked must not be reported as phosphodiester.
    ok(o1.ps_marked > 0 && o1.ps_marked < o1.linkages,
        'some linkages are marked and some are not: ' + o1.ps_marked + ' of ' + o1.linkages);
    ok(/not the same as their being phosphodiester/.test(o1.backbone),
        'and the unmarked ones are not called phosphodiester: ' + o1.backbone);

    // ---- PROSE IS NOT A SEQUENCE ------------------------------------------------------------
    r = await parse('A CAT GAG AT A GATTACA TAG, and a CAGGACCA too.');
    ok(r.ok && r.oligos.length === 0,
        'a sentence full of ACGT letters is not read as an oligo: ' + r.oligos.length);

    // ---- A NOTATION IT DOES NOT KNOW IS SAID OUT LOUD ---------------------------------------
    r = await parse(ENTRY1.replace('(moeA)*(moeT)', '(LNA-N)*(moeT)'));
    ok((r.unknown || []).length > 0, 'an unrecognised token is reported: '
        + JSON.stringify(r.unknown));

    // ---- MAPPING: ANTISENSE IS THE EXPECTED ORIENTATION --------------------------------------
    const oligo = (await parse(ENTRY1)).oligos[0];
    const COMP = { A: 'T', T: 'A', C: 'G', G: 'C' };
    const rcOf = (s) => s.split('').reverse().map((c) => COMP[c]).join('');
    // A transcript carrying this oligo's TARGET: the oligo's reverse complement, with filler
    // either side so the hit has a real coordinate rather than landing at zero.
    const target = 'GGGGGGGGGG' + rcOf(oligo.bases) + 'TTTTTTTTTT';
    const graph = { track: [{ name: 'MAPK8IP3-216', xi: 500, sequence: target }] };
    let m = await load('baja/chem/map-oligos-to-tracks.js', graph, [oligo], {});
    ok(m.ok && m.hits.length === 1, 'the oligo maps to the track: ' + (m.hits || []).length);
    ok(m.hits[0].orientation === 'antisense',
        'as ANTISENSE, which is what an ASO is: ' + m.hits[0].orientation);
    ok(m.hits[0].start === 510 && m.hits[0].end === 527,
        'at the track’s own coordinates: ' + m.hits[0].start + '-' + m.hits[0].end);
    ok(/reverse complement/.test(m.note), 'and the note says why antisense is expected');

    // A track carrying the oligo as WRITTEN is a sense hit, which is a different finding and
    // is labelled as one rather than reported like the other kind.
    const sense = { track: [{ name: 'control', xi: 0, sequence: 'AAAA' + oligo.bases + 'AAAA' }] };
    m = await load('baja/chem/map-oligos-to-tracks.js', sense, [oligo], {});
    ok(m.hits.length === 1 && m.hits[0].orientation === 'sense',
        'a track holding it as written is a sense hit: ' + (m.hits[0] || {}).orientation);
    ok(/control, a sense strand or a design error/.test(m.note),
        'and the note says what a sense hit means');

    // ---- ONE MISMATCH IS NOT A HIT ----------------------------------------------------------
    // A 20-mer allowed mismatches lands on a transcript by chance often enough that the list
    // stops meaning anything, and a chance placement looks exactly like a real one.
    const off = rcOf(oligo.bases).split('');
    off[9] = (off[9] === 'A') ? 'C' : 'A';
    const near = { track: [{ name: 'nearly', xi: 0, sequence: 'GGGG' + off.join('') + 'GGGG' }] };
    m = await load('baja/chem/map-oligos-to-tracks.js', near, [oligo], {});
    ok(m.hits.length === 0 && m.unmatched.length === 1,
        'one mismatch is not a hit, and the oligo is listed as unmatched rather than dropped');
    ok(/Only exact matches/.test(m.note), 'with the reason said: ' + m.note.slice(0, 80));

    // ---- RETRYING WITH MISMATCHES ---------------------------------------------------------
    // Exact is the default, and a caller that asks for mismatches is answering a different
    // question: "is this oligo anywhere NEAR this transcript" rather than "where does it
    // bind". The one-mismatch target from above is found only when asked for.
    m = await load('baja/chem/map-oligos-to-tracks.js', near, [oligo], { mismatches: 1 });
    ok(m.ok && m.hits.length === 1, 'one mismatch is found when it is asked for: ' + m.hits.length);
    ok(m.hits[0].mismatches === 1 && m.hits[0].exact === false,
        'and the hit says it is not exact: ' + JSON.stringify(
            { mm: m.hits[0].mismatches, exact: m.hits[0].exact }));
    ok(m.hits[0].orientation === 'antisense', 'still antisense: ' + m.hits[0].orientation);
    ok(m.unmatched.length === 0, 'so the oligo is no longer unmatched');

    // SUBSTITUTIONS, NOT EDIT DISTANCE, and it says so: an insertion or a deletion would
    // shift the whole alignment and is a different claim about an oligo made to a length.
    ok(/not edit distance/.test(m.note), 'the note says substitutions, not edit distance');

    // WHAT THE LOOSER MATCH COSTS, AS A NUMBER. "Be careful" is not a number, and the
    // chance rate is the thing that decides whether a hit means anything.
    ok(/expected by chance alone/.test(m.note), 'and gives the chance rate: '
        + (/roughly [^,]+/.exec(m.note) || [])[0]);
    ok(typeof m.expected_by_chance === 'number', 'which is on the result as a number too: '
        + m.expected_by_chance);
    ok(/order of magnitude/.test(m.note),
        'said to be an estimate on a composition a transcript does not have');

    // The exact search still refuses it, so the default has not quietly loosened.
    m = await load('baja/chem/map-oligos-to-tracks.js', near, [oligo], {});
    ok(m.hits.length === 0 && m.mismatches === 0,
        'and the default is still exact: ' + m.hits.length + ' hits at ' + m.mismatches);

    // TWO MISMATCHES IS A WIDER NET AND SAYS SO.
    const off2 = rcOf(oligo.bases).split('');
    off2[4] = (off2[4] === 'A') ? 'C' : 'A';
    off2[12] = (off2[12] === 'G') ? 'T' : 'G';
    const near2 = { track: [{ name: 'nearly2', xi: 0, sequence: 'GGGG' + off2.join('') + 'GGGG' }] };
    m = await load('baja/chem/map-oligos-to-tracks.js', near2, [oligo], { mismatches: 1 });
    ok(m.hits.length === 0, 'two mismatches are not found at a tolerance of one');
    m = await load('baja/chem/map-oligos-to-tracks.js', near2, [oligo], { mismatches: 2 });
    ok(m.hits.length === 1 && m.hits[0].mismatches === 2,
        'and are at a tolerance of two: ' + JSON.stringify(m.hits.map((h) => h.mismatches)));

    // ---- THREE IS THE CEILING, AND IT IS IN THE SEARCHER ----------------------------------
    // The tolerance is clamped where the search happens, not where a button is drawn, so a
    // caller asking for five gets three rather than a scan that returns most of the track.
    const off3 = rcOf(oligo.bases).split('');
    off3[2] = (off3[2] === 'A') ? 'C' : 'A';
    off3[8] = (off3[8] === 'G') ? 'T' : 'G';
    off3[15] = (off3[15] === 'C') ? 'A' : 'C';
    const near3 = { track: [{ name: 'nearly3', xi: 0, sequence: 'GGGG' + off3.join('') + 'GGGG' }] };
    m = await load('baja/chem/map-oligos-to-tracks.js', near3, [oligo], { mismatches: 3 });
    ok(m.hits.length === 1 && m.hits[0].mismatches === 3,
        'three substitutions are found at a tolerance of three: '
        + JSON.stringify(m.hits.map((h) => h.mismatches)));
    m = await load('baja/chem/map-oligos-to-tracks.js', near3, [oligo], { mismatches: 9 });
    ok(m.mismatches === 3, 'and a caller asking for more is clamped to three: ' + m.mismatches);

    // THE CHANCE RATE CLIMBS STEEPLY WITH THE TOLERANCE, which is the whole reason it is
    // reported: the number is what decides whether a three-mismatch hit means anything.
    // Measured on a track the size of a real one -- on a 26-base fixture every rate rounds
    // to zero and the assertion passes whatever the code does.
    let big = '';
    for (let i = 0; i < 50000; i++) big += 'ACGT'[(i * 7919) % 4];
    const bigTrack = { track: [{ name: 'big', xi: 0, sequence: big }] };
    const rateAt = async (k) => (await load('baja/chem/map-oligos-to-tracks.js',
        bigTrack, [oligo], { mismatches: k })).expected_by_chance;
    const r0 = await rateAt(0), r1 = await rateAt(1), r3 = await rateAt(3);
    ok(r3 > r1 && r1 > r0,
        'each extra substitution expects more chance hits: ' + r0 + ' -> ' + r1 + ' -> ' + r3);
    ok(r3 > 10 * r1,
        'and three is far worse than one, not a little worse: ' + r1 + ' vs ' + r3);

    // ---- NO SEQUENCE ON THE BOARD ------------------------------------------------------------
    m = await load('baja/chem/map-oligos-to-tracks.js', { track: [{ name: 'empty' }] }, [oligo], {});
    ok(!m.ok && /no track on the canvas carries a sequence/i.test(m.reason),
        'a board with no sequence says so and says what to do: ' + m.reason);

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
