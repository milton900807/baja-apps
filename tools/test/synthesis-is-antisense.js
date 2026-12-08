// THE STRAND THAT GETS MADE MUST BIND THE TRANSCRIPT.
//
//     node tools/test/synthesis-is-antisense.js
//
// synthesisSequence is written by a dozen paths and they disagree: some store the strand to
// order, some store the site it binds. track.js settles it on every oligo paint by measuring
// the stored strand against the sequence under the compound, and respells the HELM so the
// chemistry cannot describe a different molecule from the sequence.
//
// WHAT THAT MEASUREMENT IS TAKEN AGAINST IS THE WHOLE PROBLEM, and it was taken against the
// wrong thing. __genomicSite is the raw slice of track.sequence, and the loader stores the
// PLUS-STRAND GENOMIC SLICE -- on a minus-strand gene too. Over such a span the track text is
// the COMPLEMENT of what the compound hybridises to, so the verdict inverted: a correct
// antisense reads as the site, gets flipped, and the HELM is respelled to agree with the
// sense strand. Right to wrong, by the step that exists to catch wrong ones.
//
// The real compound below is on SPTLC2, and three facts outside this codebase settle it:
//
//   Ensembl ENSG00000100596 is strand -1, canonical transcript ENST00000216484
//   the plus strand at chr14:77,562,457 reads ATGATTCAGTTCATCACTCAGA, which is what the
//     editor shows as the target sequence, verbatim
//   that text does not appear in the ENST00000216484 cDNA; its reverse complement does,
//     TCTGAGTGATGAACTGAATCAT, at position 825
//
// So the mRNA there is TCTGAGTGATGAACTGAATCAT and the oligo that binds it carries the plus
// text. The compound's stored strand was already that oligo. These tests pin the direction on
// both strands, and that a duplex, an unmeasurable compound and the chemistry geometry are
// left alone.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const src = fs.readFileSync(p, 'utf8');
    const f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

// track.js is a statement body that needs most of the editor to load, so the method under test
// is lifted out by source and compiled on its own. It reads only its argument, the track it is
// called on and the strand module, which is what makes that safe -- and it means these run
// against the REAL text in track.js rather than a copy that could drift from it.
const trackSrc = fs.readFileSync('baja/bio/track.js', 'utf8');
const lift = (name, StrandOf) => {
    const at = trackSrc.indexOf('\n    ' + name + '(o) {');
    if (at < 0) return null;
    // Matched to the method's own closing indent rather than by counting braces: the body
    // contains braces inside string literals and regexes, and a counter walks past the end.
    const i = trackSrc.indexOf('{', at);
    const close = trackSrc.indexOf('\n    }\n', i);
    if (i < 0 || close < 0) return null;
    return new Function('StrandOf', 'return function (o) {' + trackSrc.slice(i + 1, close) + '};')(StrandOf);
};

const C = { A: 'T', C: 'G', G: 'C', T: 'A' };
const rc = (s) => s.split('').reverse().map((c) => C[c] || c).join('');

// The real compound, field for field, and the real plus-strand sequence around it.
const XI = 77562457, XF = 77562477;
const PLUS_AT = 77562400;
const PLUS = 'GTGTTTGAAGATTCTAATGGTTGCTCCTGACAGTCTGGCTCCCAGAACCAGTGATGCATGATTCAGTTCATCACTCAGAAT'
    + 'CAGGCAACCCTGCAACATCACAGGAACAGAAAGGTAAGAAGCTGGAGGGGAAAGGGTTAG';
const BINDER = 'ATGATTCAGTTTATCACTCA';          // the mutant-matching oligo it carries
const SITE20 = 'ATGATTCAGTTCATCACTCA';          // the reference reading of the same span
const HELM = 'RNA1{[moe](A)[sp].[moe](T)p.[moe](G)p.[moe](A)p.[moe](T)p.d(T)[sp].d(C)[sp]'
    + '.d(A)[sp].d(G)[sp].d(T)[sp].d(T)[sp].d(T)[sp].d(A)[sp].d(T)[sp].d(C)[sp].[moe](A)p'
    + '.[moe](C)p.[moe](T)[sp].[moe](C)[sp].[moe](A)}$$$$';

// A track the way the loader builds one: the plus-strand slice, with the gene's real strand
// on the annotations. track.strand is the SLICE strand on these, which is why nothing may
// read the strand off it.
const mkTrack = (geneStrand) => ({
    name: 'SPTLC2', xi: PLUS_AT, xf: PLUS_AT + PLUS.length, sequence: PLUS, strand: 1,
    annotations: [{ type: 'Exon', name: 'e1', xi: PLUS_AT, xf: PLUS_AT + PLUS.length, strand: geneStrand }],
    getSequenceRange(a, b) { return PLUS.slice(Math.floor(a) - PLUS_AT, Math.floor(b) - PLUS_AT); }
});

(async () => {
    const StrandOf = await load('baja/bio/track-strand.js');
    const run = lift('__ensureAntisense', StrandOf);
    ok(typeof run === 'function', 'track.js carries the check and it lifts out cleanly');

    const minus = mkTrack('-'), plus = mkTrack('+');
    ok(StrandOf.transcriptRange(minus, XI, XI + 20) === rc(SITE20),
       'the transcript under the compound is the reverse complement of the track text: '
       + StrandOf.transcriptRange(minus, XI, XI + 20));

    // ---- THE REAL COMPOUND, ON ITS REAL STRAND --------------------------------------------
    // It already carries the oligo that binds the transcript. The one thing that must not
    // happen is this being "corrected".
    const o = {
        name: BINDER, id: 'mwk3zjere85aq8', xi: XI, xf: XF, strand: -1, type: 'gapmer',
        sequence: BINDER, synthesisSequence: BINDER, structure: HELM
    };
    run.call(minus, o);
    ok(o.synthesisSequence === BINDER,
       'a strand that binds the transcript is left exactly as it is: ' + o.synthesisSequence);
    ok(!o.__synthesisFlipped, 'and not flagged as corrected');
    ok(o.structure === HELM, 'the HELM is not respelled either');
    ok(!o.__synthesisStructureStale, 'and nothing is flagged as out of step');
    run.call(minus, o); run.call(minus, o);
    ok(o.synthesisSequence === BINDER, 'and running again leaves it alone: ' + o.synthesisSequence);

    // ---- THE SENSE STRAND, WHICH IS THE ONE TO CORRECT ------------------------------------
    {
        const wrong = {
            type: 'gapmer', xi: XI, xf: XF, synthesisSequence: rc(BINDER), structure: HELM
        };
        run.call(minus, wrong);
        ok(wrong.synthesisSequence === BINDER,
           'a strand holding the transcript is replaced by its binder: ' + wrong.synthesisSequence);
        ok(wrong.__synthesisAsWritten === rc(BINDER),
           'and what was written is kept, so nothing changes silently');
        ok(wrong.__synthesisFlipped === true, 'with the correction flagged');
        const basesOf = (h) => [...('' + h).matchAll(/\(([ACGTU])\)/g)].map((m) => m[1]).join('');
        ok(basesOf(wrong.structure) === BINDER,
           'the HELM now spells the corrected strand: ' + basesOf(wrong.structure));
        ok(wrong.__synthesisStructureRespelled === true, 'and says it was respelled');
        // ONLY the bases change. The gapmer geometry is positional -- five MOE wings, a
        // ten-base DNA gap, five more -- and belongs to the molecule's positions, not its
        // bases. Rewriting the sugars and linkages would be inventing chemistry.
        const sugarsOf = (h) => [...('' + h).matchAll(/(\[moe\]|d)\(/g)].map((m) => m[1]).join(',');
        const linksOf = (h) => [...('' + h).matchAll(/\)(\[sp\]|p)/g)].map((m) => m[1]).join(',');
        ok(sugarsOf(wrong.structure) === sugarsOf(HELM), 'every sugar is left where the designer put it');
        ok(linksOf(wrong.structure) === linksOf(HELM), 'and every linkage too');
        ok(/^RNA1\{/.test(wrong.structure) && /\}\$\$\$\$$/.test(wrong.structure),
           'and the chain is still a well-formed HELM');
    }

    // ---- THE SAME COMPOUND ON A PLUS-STRAND GENE ------------------------------------------
    // There the track text IS the transcript, so the binder is its reverse complement and the
    // readings swap over. Both directions come from one rule rather than two code paths.
    {
        const onPlus = { type: 'gapmer', xi: XI, xf: XF, synthesisSequence: BINDER, structure: HELM };
        run.call(plus, onPlus);
        ok(onPlus.synthesisSequence === rc(BINDER),
           'a plus-strand gene flips the same strand the other way: ' + onPlus.synthesisSequence);
        const good = { type: 'gapmer', xi: XI, xf: XF, synthesisSequence: rc(BINDER) };
        run.call(plus, good);
        ok(good.synthesisSequence === rc(BINDER) && !good.__synthesisFlipped,
           'and leaves one that already binds there alone');
    }

    // ---- A CHAIN OF ANOTHER LENGTH IS NOT REWRITTEN ----------------------------------------
    // It describes a different molecule and this cannot tell which, so the disagreement is
    // flagged rather than papered over.
    {
        const shortChain = {
            type: 'gapmer', xi: XI, xf: XF, synthesisSequence: rc(BINDER),
            structure: 'RNA1{d(A)p.d(C)p.d(G)}$$$$'
        };
        run.call(minus, shortChain);
        ok(shortChain.synthesisSequence === BINDER, 'the strand is still corrected');
        ok(shortChain.structure === 'RNA1{d(A)p.d(C)p.d(G)}$$$$',
           'but a 3-base chain against a 20-base strand is left alone');
        ok(shortChain.__synthesisStructureStale === true, 'and flagged as out of step instead');
        ok(!shortChain.__synthesisStructureRespelled, 'and not claimed as respelled');
    }

    // ---- A DUPLEX IS NOT TOUCHED ------------------------------------------------------------
    for (const d of [{ type: 'sirna' }, { type: 'gapmer', sense: 'ACGUACGUACGUACGUACGU' },
                     { type: 'gapmer', duplex: 'x' }]) {
        const dup = Object.assign({ xi: XI, xf: XF, synthesisSequence: rc(BINDER) }, d);
        run.call(minus, dup);
        ok(dup.synthesisSequence === rc(BINDER),
           'a double-stranded compound keeps its strands and is left alone: ' + JSON.stringify(d));
    }

    // ---- NOTHING TO MEASURE AGAINST IS NOTHING TO CHANGE -------------------------------------
    const noSeq = { type: 'gapmer', xi: XI, xf: XF, synthesisSequence: rc(BINDER) };
    run.call({ name: 'bare', xi: XI, sequence: '', annotations: [] }, noSeq);
    ok(noSeq.synthesisSequence === rc(BINDER) && !noSeq.__synthesisFlipped,
       'with no track sequence to read, the strand is left alone rather than guessed at');
    const empty = { type: 'gapmer', xi: XI, xf: XF };
    run.call(minus, empty);
    ok(!empty.synthesisSequence, 'and a compound with no synthesis sequence is not given one');
    // NEITHER READING IS NOT A READING. Comparing the two only asks which is closer, so for a
    // compound dragged somewhere it was not designed against, one wins by a coin toss and the
    // strand would be flipped on no evidence.
    for (const junk of ['ACACACACACACACACACAC', 'GTGTGTGTGTGTGTGTGTGT', 'AAAAAAAAAAAAAAAAAAAA']) {
        const foreign = { type: 'gapmer', xi: XI, xf: XF, synthesisSequence: junk, structure: HELM };
        run.call(minus, foreign);
        ok(!foreign.__synthesisFlipped && foreign.synthesisSequence === junk,
           'a strand that is neither reading of the site is left as it is: ' + junk);
        ok(foreign.structure === HELM, 'and its chemistry is not respelled either: ' + junk);
    }
    // One base off the reference still reads as this site, which is the case that matters.
    const oneOff = { type: 'gapmer', xi: XI, xf: XF, synthesisSequence: rc(BINDER) };
    run.call(minus, oneOff);
    ok(oneOff.synthesisSequence === BINDER, 'while one base off the transcript is still corrected');

    // ---- AND THE ORDER THAT GOES TO THE VENDOR ------------------------------------------------
    // The whole point. export-idt.js respells the chain from the ordering strand that
    // compound-sequences.js works out, so the direction has to hold all the way through.
    {
        const mk = (synth) => ({
            name: BINDER, id: 'mwk3zjere85aq8', xi: XI, xf: XF, strand: -1, type: 'gapmer',
            sequence: BINDER, synthesisSequence: synth, structure: HELM
        });
        const out = await load('baja/chem/export-idt.js', [{ oligo: mk(BINDER), track: minus }], {});
        ok(out.rows.length === 1, 'the compound exports');
        ok(out.rows[0].sequence === BINDER,
           'and the ORDER binds the transcript: ' + out.rows[0].sequence);
        ok(out.rows[0].sequence !== rc(BINDER),
           'not the transcript itself, which is what it used to order on this strand');
        // The discriminating base is the mutant one, through the DNA gap.
        ok(/T\*C\*A\*G\*T\*T\*T\*A\*T\*C/.test(out.rows[0].idt),
           'the IDT code spells the mutant base through the gap: ' + out.rows[0].idt.slice(30, 70));
        ok(!/T\*C\*A\*G\*T\*T\*C\*A\*T\*C/.test(out.rows[0].idt),
           'and not the reference base there');

        // A compound with no stored strand at all derives one, and it is the binder.
        const bare = await load('baja/chem/export-idt.js',
            [{ oligo: { xi: XI, xf: XF, type: 'gapmer', structure: HELM }, track: minus }], {});
        ok(bare.rows[0].sequence === SITE20,
           'a compound with nothing stored derives the reference binder: ' + bare.rows[0].sequence);
    }

    // ---- AND IT RUNS ON EVERY PAINT -------------------------------------------------------------
    ok((trackSrc.match(/__ensureAntisense\(o\)/g) || []).length >= 2,
       'called from both paint paths, since compounds go through draw at one zoom and '
       + 'drawDetail at another: ' + (trackSrc.match(/__ensureAntisense\(o\)/g) || []).length);
    ok(/__antisenseKey/.test(trackSrc),
       'and cached on what was measured, so a paint path does not redo it every frame');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
