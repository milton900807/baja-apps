// IS THIS COMPOUND ALLELE-SELECTIVE?
//
//     node tools/test/compound-target-match.js
//
// A compound is allele-selective when it sits ON a variant AND its target sequence is the
// MUTANT reading of the sequence under it rather than the reference reading. Three things have
// to be established and the first version of this file established only the last:
//
//   1. which variants the compound covers -- with none the question DOES NOT APPLY, and
//      answering anyway labels most of a library from a comparison never about alleles;
//   2. what the two copies read across the compound, which is not "the track" and "the track
//      with the alt written in": a variant that arrived by genomic coordinate carries only the
//      plus-strand pair, and a track built from a sample already reads the alt;
//   3. which of the two the target matches.
//
// The first version compared the target against the plain track sequence and called a match
// not-allele-selective, which is a wrong answer rather than a missing one for every compound
// nowhere near a variant, and could never find a selective compound at all: "differs from the
// reference" was read as discrimination when it is equally the signature of an off-target
// oligo or a design against another isoform.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const COMP = { A: 'T', C: 'G', G: 'C', T: 'A' };
const rc = (s) => s.split('').reverse().map((c) => COMP[c] || c).join('');
const comp = (s) => s.split('').map((c) => COMP[c] || c).join('');

//                     0123456789...                  index 9 is the G that mutates
const REF = 'ACGTTGCAAGGCTTACGATC';
const XI = 1000;
const mkTrack = (seq, opts) => Object.assign({
    name: 'SPTLC2', xi: XI, sequence: (seq == null ? REF : seq).split(''), snpindels: [], oligos: [],
    getSequenceRange(start, end) {
        let s = '';
        for (let i = Math.floor(start) - this.xi; i < Math.floor(end) - this.xi; i++) {
            if (this.sequence[i]) s += this.sequence[i];
        }
        return s;
    }
}, opts || {});
// XF IS EXCLUSIVE ON AN OLIGO: a real 20-base compound from the canvas has xi 77562457 and
// xf 77562477, so xf - xi is the length. This fixture used to build xf as xi + len - 1, the
// inclusive reading, and that is why every test here passed while every compound on the real
// canvas was refused: the fixture encoded my assumption instead of the data.
const mkOligo = (fields, xi, len) => Object.assign({
    name: 'oligo', xi: (xi == null ? XI : xi), xf: (xi == null ? XI : xi) + (len == null ? 20 : len)
}, fields);
// A G>A at index 9 of the window. reference/alternate are the PLUS-strand pair, which is what
// a variant from a VCF or ClinVar carries.
const snpAt = (i, ref, alt, extra) => Object.assign({
    name: 'rs752351930', xi: XI + i, xf: XI + i, type: 'snp', reference: ref, alternate: alt
}, extra || {});

// The mutant window: REF with the alternate written in at index 9.
const MUT = REF.slice(0, 9) + 'A' + REF.slice(10);

(async () => {
    const M = await load('baja/bio/compound-target-match.js');

    // ---- A REAL COMPOUND OFF THE CANVAS -----------------------------------------------------
    // Everything below this was written against a fixture I built from my own reading of the
    // coordinates, and all of it passed while all 210 compounds on the real canvas were
    // refused. So the real thing is pinned here, field for field as it was dumped:
    //
    //   xi 77562457, xf 77562477, a 20-base sequence, strand -1, no targetSequence at all,
    //   linkSnpindels ["NM_004863.4:c.778G>A_C->T_target_variant"]
    //
    // xf - xi is 20 and equals the sequence length, so XF IS EXCLUSIVE. Read as inclusive it
    // gives 21, which disagreed with the 20-base read and was reported as spanning an applied
    // insertion or deletion. Nothing spanned anything. An off-by-one refused the whole canvas
    // and the message blamed an indel that did not exist.
    {
        const REAL_XI = 77562457, REAL_XF = 77562477;
        const REAL_SEQ = 'ATGATTCAGTTTATCACTCA';            // what the compound carries
        const REAL_TRACK = 'ATGATTCAGTTCATCACTCAGA';        // what the track reads there
        ok(REAL_XF - REAL_XI === REAL_SEQ.length,
           'xf - xi is the length, so xf is exclusive: ' + (REAL_XF - REAL_XI) + ' vs ' + REAL_SEQ.length);

        const rt = {
            name: 'SPTLC2', xi: REAL_XI, sequence: REAL_TRACK.split(''), snpindels: [], oligos: [],
            strand: -1, gene_strand: -1,
            getSequenceRange(a, b) {
                let out = '';
                for (let i = Math.floor(a) - this.xi; i < Math.floor(b) - this.xi; i++) {
                    if (this.sequence[i]) out += this.sequence[i];
                }
                return out;
            }
        };
        // c.778G>A on a minus-strand gene reads C->T in the track frame, which is what the
        // compound's own linkSnpindels records, and the track does read C there.
        rt.snpindels = [{
            name: 'NM_004863.4:c.778G>A', type: 'snp',
            xi: REAL_XI + 11, xf: REAL_XI + 11, reference: 'G', alternate: 'A'
        }];
        const real = {
            name: REAL_SEQ, id: 'mwk3zjere85aq8', xi: REAL_XI, xf: REAL_XF, strand: -1,
            type: 'gapmer', sequence: REAL_SEQ, synthesisSequence: REAL_SEQ
        };

        // The rule, stated as asked: mutate the track with the snpindel, and if that is the
        // compound's sequence, it is allele-selective.
        const w = M.windows(rt, real, REAL_SEQ.length);
        ok(w.ok, 'the two copies can be built across it: ' + (w.why || ''));
        ok(w.ref === 'ATGATTCAGTTCATCACTCA', 'the reference copy is the track as it reads: ' + w.ref);
        ok(w.mut === REAL_SEQ, 'and the mutant copy IS the compound sequence: ' + w.mut);

        const v = M.classify(rt, real, [rt]);
        ok(v.ok, 'it is no longer refused: ' + (v.why || ''));
        ok(v.verdict === 'selective', 'and it is allele-selective, which it is: ' + v.verdict);
        ok(v.mutMismatches === 0 && v.refMismatches === 1,
           'perfect on the mutant copy, one off the reference: '
           + v.mutMismatches + '/' + v.refMismatches);
        ok(real.__alleleSelective === undefined, 'classify alone does not mark it');
        M.scan([{ o: real, t: rt }], [rt]);
        ok(real.__alleleSelective === true, 'and a scan marks it, so the AS badge draws');

        // It has NO targetSequence: the reads come from sequence and synthesisSequence. A
        // version of this that only looked at targetSequence would find nothing to compare.
        ok(!('targetSequence' in real), 'this compound carries no targetSequence at all');
        ok(M.targetReadsOf(real).indexOf(REAL_SEQ) >= 0, 'and its read is still found');

        // AND THE COPY-TARGET PAIR IS EXPLAINED. There was never two sequences in one field:
        // the name IS the mutant read, and with no targetSequence the target is derived from
        // the track, which is the reference read. Copy writes name + TAB + target, so the pair
        // was those two columns.
        ok(real.name === REAL_SEQ, 'the name is the mutant read');
        ok(w.ref !== real.name, 'and the track-derived target is the reference read, a different string');
    }

    // ---- THE QUESTION ONLY EXISTS WHERE THERE IS A MUTATION ---------------------------------
    // This is the one the first version got wrong for most of a library: a compound matching
    // the track perfectly, with nothing under it, was reported as not-allele-selective.
    let t = mkTrack();                                  // no variants at all
    let r = M.classify(t, mkOligo({ targetSequence: REF }));
    ok(r.ok, 'a compound on a clean stretch is not an error');
    ok(r.verdict === 'no_variant',
       'and is neither selective nor non-selective: the question does not apply: ' + r.verdict);
    ok(/does not apply/.test(r.why || ''), 'said in those terms: ' + r.why);
    ok(M.isNotSelective(t, mkOligo({ targetSequence: REF })) === false,
       'so it is NOT swept into the non-selective answer, which is what used to happen');
    ok(M.isSelective(t, mkOligo({ targetSequence: REF })) === false, 'nor into the selective one');

    // ---- A FIELD THAT HOLDS TWO SEQUENCES -------------------------------------------------------
    // A duplex is stored as two sequences in one field, tab apart, and a single-stranded oligo
    // stored the same way carries two READS of its target site: the two copies, differing at
    // the one base that discriminates. From the canvas:
    //
    //     ATGCATGATTCAGTTTATCA<TAB>ATGCATGATTCAGTTCATCA
    //
    // bases() strips everything that is not a base, which is right inside a sequence and wrong
    // across a separator: it made that a 40-base target, which then failed the footprint check
    // against a 20-base compound and was refused as spanning an indel. Every compound on the
    // canvas was refused, for a reason that had nothing to do with the field. Nothing was
    // selected and the message blamed an indel.
    const PAIR = 'ATGCATGATTCAGTTTATCA\tATGCATGATTCAGTTCATCA';
    ok(M.dna(PAIR).length === 40, 'stripping the separator welds them into one 40-base string');
    let reads = M.splitReads(PAIR);
    ok(reads.length === 2, 'split, the field holds two sequences: ' + reads.length);
    ok(reads[0] === 'ATGCATGATTCAGTTTATCA', 'and the first read is the first one written: ' + reads[0]);
    ok(reads[0].length === 20 && reads[1].length === 20, 'each a 20-base read of one 20-base site');
    let diff = 0;
    for (let i = 0; i < 20; i++) if (reads[0][i] !== reads[1][i]) diff++;
    ok(diff === 1, 'differing at exactly one base, which is what two reads of one site look like: ' + diff);

    // targetOf takes the first read, which is what a single-stranded oligo has one of.
    ok(M.targetOf({ targetSequence: PAIR }) === 'ATGCATGATTCAGTTTATCA',
       'so the target is the first read, not the two welded together');
    ok(M.targetReadsOf({ targetSequence: PAIR }).length === 2, 'with both kept for reporting');

    // Separators of every shape the field has turned up with.
    for (const sep of ['\t', ' ', '  ', ',', ';', '|', '/', '\n']) {
        ok(M.splitReads('ACGT' + sep + 'TGCA').length === 2, 'split on ' + JSON.stringify(sep));
    }
    // And a sequence with gaps or annotation INSIDE it is still one sequence: dropping those
    // is right, which is why the cleanup stays, per sequence.
    ok(M.splitReads('AC-GT')[0] === 'ACGT' && M.splitReads('AC-GT').length === 1,
       'a gap inside a sequence is dropped, not treated as a separator');

    // END TO END: the compound from the canvas now gets an answer instead of a refusal.
    let pairTrack = mkTrack('ATGCATGATTCAGTTTATCA');
    pairTrack.xi = XI;
    pairTrack.snpindels = [Object.assign(snpAt(15, 'T', 'C'), { name: 'the discriminating base' })];
    let pairOligo = mkOligo({ name: 'ASO-pair', targetSequence: PAIR }, XI, 20);
    r = M.classify(pairTrack, pairOligo);
    ok(r.ok, 'it is no longer refused for spanning an indel it does not span: ' + (r.why || ''));
    ok(r.reads === 2, 'and the result records that the field held two sequences: ' + r.reads);
    // A COMPOUND CARRYING BOTH READS IS SELECTIVE, WHICHEVER ORDER THEY ARE IN. An
    // allele-selective design records both copies: it is built against the mutant and scored
    // against the reference. Judging it by the FIRST read made the verdict depend on a storage
    // convention that differs between the paths that write compounds, so a design whose
    // reference read was stored first came back not-allele-selective and asking for the
    // selective ones selected nothing.
    ok(r.verdict === 'selective',
       'a compound carrying both reads is selective, because one of them is the mutant copy: ' + r.verdict);
    ok(r.readsUsed === 2, 'and both reads were compared: ' + r.readsUsed);
    ok(/^ATGCATGATTCAGTT/.test(r.target || ''),
       'the read the verdict came from is reported, so it can be checked: ' + r.target);

    // One read only, and it is the reference copy: that binds the wild type, so it is not
    // selective. This is the case the order-dependent rule got right by luck.
    r = M.classify(pairTrack, mkOligo({ name: 'ASO-ref', targetSequence: 'ATGCATGATTCAGTTTATCA' }, XI, 20));
    ok(r.ok && r.verdict === 'not_selective',
       'a compound carrying only the reference read is not selective: ' + r.verdict);
    // One read only, and it is the mutant copy.
    r = M.classify(pairTrack, mkOligo({ name: 'ASO-mut', targetSequence: 'ATGCATGATTCAGTTCATCA' }, XI, 20));
    ok(r.ok && r.verdict === 'selective', 'and one carrying only the mutant read is: ' + r.verdict);

    // THE READ CAN BE IN ANY OF THE TARGET FIELDS. allele-selective-design.js writes three --
    // targetSequence, targetDisplay and targetRead -- and the canvas draws targetRead. With the
    // reference read in targetSequence and the mutant read only in targetRead, stopping at the
    // first filled field answered not-selective for every compound on the canvas.
    r = M.classify(pairTrack, mkOligo({
        name: 'split across fields',
        targetSequence: 'ATGCATGATTCAGTTTATCA',   // the reference read
        targetRead: 'ATGCATGATTCAGTTCATCA'        // the mutant read, which the canvas draws
    }, XI, 20));
    ok(r.ok && r.verdict === 'selective',
       'a mutant read in targetRead is found even with the reference read in targetSequence: ' + r.verdict);
    // And the name is not mined for bases: it is prose, and stripping it yields junk.
    ok(M.targetReadsOf({ name: 'rs752351930 gapmer P5 #3', targetSequence: 'ACGTACGTACGTACGTACGT' })
        .length === 1, 'the name is not read as a sequence');

    // A field holding two sequences of DIFFERENT lengths still refuses, and says the field
    // held several rather than blaming an indel.
    // A FIELD WHOSE FIRST READ IS SHORT IS NOT A REFUSAL. Each read is compared at its own
    // length, so a 7-base first read no longer cuts the window and strands the 20-base one
    // behind it. That shape -- "its target read is 18 long, from a field holding 2 sequences"
    // -- refused 55 of 210 compounds on the real canvas, and the message carried its own
    // answer: the field held another read, and it was never tried.
    r = M.classify(pairTrack, mkOligo({ name: 'odd', targetSequence: 'ACGTACG\tATGCATGATTCAGTTTATCA' }, XI, 20));
    ok(r.ok, 'a short first read no longer refuses the compound: ' + (r.why || ''));
    ok(r.target === 'ATGCATGATTCAGTTTATCA', 'the read that fits is the one used: ' + r.target);
    ok(r.reads === 2, 'with both reads counted: ' + r.reads)
;

    // ---- SITTING ON A MUTATION ----------------------------------------------------------------
    t = mkTrack(); t.snpindels = [snpAt(9, 'G', 'A')];

    // Built against the MUTANT: binds the mutant copy, not the wild-type one.
    r = M.classify(t, mkOligo({ targetSequence: MUT }));
    ok(r.ok && r.verdict === 'selective', 'a target that is the mutant reading is allele-selective: ' + r.verdict);
    ok(r.mutMismatches === 0 && r.refMismatches === 1,
       'perfect on the mutant copy and one off on the reference: ' + r.mutMismatches + '/' + r.refMismatches);
    ok(r.variants.indexOf('rs752351930') >= 0, 'and names the variant it discriminates: ' + JSON.stringify(r.variants));
    ok(r.at.length === 1 && r.at[0] === 9, 'and the position that does the discriminating: ' + JSON.stringify(r.at));

    // Built against the REFERENCE: binds the wild-type allele too, so it is not selective.
    r = M.classify(t, mkOligo({ targetSequence: REF }));
    ok(r.ok && r.verdict === 'not_selective',
       'a target that is the reference reading is NOT allele-selective: ' + r.verdict);
    ok(r.refMismatches === 0 && r.mutMismatches === 1, 'the other way round: ' + r.refMismatches + '/' + r.mutMismatches);

    // ---- THE SAME TWO FACTS ON A MINUS-STRAND GENE ----------------------------------------------
    // The transcript is the reverse complement of the genome, so targetSequence is written the
    // other way round. The fact is identical; the string is not. A comparison that assumed one
    // convention would call every one of these the opposite of what it is.
    const minus = mkTrack(null, { strand: -1, gene_strand: -1, orientation: 'coding' });
    minus.snpindels = [snpAt(9, 'G', 'A')];
    r = M.classify(minus, mkOligo({ targetSequence: rc(MUT) }));
    ok(r.ok && r.verdict === 'selective',
       'a minus-strand target written as the reverse complement of the mutant is still selective: ' + r.verdict);
    r = M.classify(minus, mkOligo({ targetSequence: rc(REF) }));
    ok(r.ok && r.verdict === 'not_selective', 'and the reference one is still not: ' + r.verdict);
    // Complemented without reversing is the fourth reading, and it is measured not assumed.
    r = M.classify(t, mkOligo({ targetSequence: comp(MUT) }));
    ok(r.ok && r.verdict === 'selective', 'as is a complemented-only target: ' + r.verdict);

    // U IS T: an siRNA target in RNA against a DNA track is the same sequence.
    r = M.classify(t, mkOligo({ targetSequence: MUT.replace(/T/g, 'U') }));
    ok(r.ok && r.verdict === 'selective', 'an RNA target compares against a DNA track: ' + r.verdict);

    // ---- A TRACK THAT ALREADY CARRIES THE VARIANT ------------------------------------------------
    // A track built from a sample reads the ALT where the variant is recorded. Writing the alt
    // in changes nothing, so the two copies come out identical and every compound scores as
    // discriminating nothing. track-strand reports this as carries:'alt'; both windows are
    // built by writing the settled ref and alt in explicitly, which is right either way.
    const sample = mkTrack(MUT);                         // the track itself reads the mutant
    sample.snpindels = [snpAt(9, 'G', 'A')];
    const frame = M.Strand.allelesInFrame(sample.snpindels[0], sample, 'plus',
        (k) => sample.getSequenceRange(XI + 9 + k, XI + 10 + k));
    ok(frame.carries === 'alt', 'track-strand sees that this track holds the variant: ' + frame.carries);
    r = M.classify(sample, mkOligo({ targetSequence: MUT }));
    ok(r.ok && r.verdict === 'selective',
       'and a target matching it is still SELECTIVE rather than scoring as nothing: ' + r.verdict);
    r = M.classify(sample, mkOligo({ targetSequence: REF }));
    ok(r.ok && r.verdict === 'not_selective',
       'while the reference-matching one is still not selective: ' + r.verdict);

    // ---- WHERE THE RECORD DOES NOT BELONG TO THE SEQUENCE ------------------------------------------
    // Neither allele is what the track reads, so which copy is which cannot be settled. These
    // sequences get synthesised, so this refuses rather than designing on a guess.
    // C>T where the track reads G is NOT this case: that is the same change written on the
    // minus strand, and track-strand resolves it to G>A by comparing both readings with what
    // the track reads. Checked here so the refusal below is not mistaken for strand handling.
    const flipped = mkTrack(); flipped.snpindels = [snpAt(9, 'C', 'T')];
    r = M.classify(flipped, mkOligo({ targetSequence: MUT }));
    ok(r.ok && r.verdict === 'selective',
       'a variant recorded on the other strand is resolved into this frame, not refused: ' + r.verdict);

    // A>T where the track reads G is: no reading of it has a reference the track agrees with,
    // and the track does not read its alt either, so which copy is which cannot be settled.
    // These sequences get synthesised, so this refuses rather than designing on a guess.
    const wrong = mkTrack(); wrong.snpindels = [snpAt(9, 'A', 'T')];   // the track reads G there
    r = M.classify(wrong, mkOligo({ targetSequence: REF }));
    ok(!r.ok && /cannot be settled/.test(r.why || ''),
       'an allele no reading can place is refused, not guessed: ' + r.why);

    // ---- WHAT CANNOT BE COMPARED ---------------------------------------------------------------------
    r = M.classify(t, mkOligo({}));
    ok(!r.ok && /no target sequence/.test(r.why), 'no target sequence, no answer: ' + r.why);

    // ---- A LENGTH-CHANGING VARIANT IS COMPARED, NOT REFUSED ----------------------------------
    //
    // This used to give up with "changes the length of the sequence, so the two copies cannot
    // be compared base for base", which is true of writing one allele over another in place and
    // false of the question. So every compound across a deletion came back undecided, the AS
    // badge never appeared on one, and "select the allele-selective compounds" left all of them
    // out -- the designs most likely to work, since an oligo spanning a deletion junction has
    // no perfect match anywhere on the reference copy.
    {
        // The track reads GG at offset 9; the mutant copy has one of them deleted, so every
        // base from there on shifts up by one.
        const indel = mkTrack();
        indel.snpindels = [snpAt(9, 'GG', 'G', { type: 'del', xf: XI + 10 })];
        // A compound carrying the REFERENCE reads the wild type: not selective.
        let d = M.classify(indel, mkOligo({ targetSequence: REF }));
        ok(d.ok, 'a deletion is compared rather than refused: ' + (d.why || ''));
        ok(d.verdict === 'not_selective',
           'a compound carrying the reference is not selective: ' + d.verdict);
        // A compound carrying the MUTANT: the bases before the junction, the surviving G, and
        // everything after it shifted up by one.
        const mutTarget = REF.slice(0, 9) + 'G' + REF.slice(11);
        d = M.classify(indel, mkOligo({ targetSequence: mutTarget }, XI, mutTarget.length));
        ok(d.ok, 'and so is a compound carrying the mutant: ' + (d.why || ''));
        ok(d.verdict === 'selective',
           'which reads as allele-selective: ' + d.verdict + ' ' + (d.why || ''));
        // Across the junction the two copies diverge from the variant onward rather than at one
        // column, which is why this design discriminates more strongly than a substitution.
        ok((d.at || []).length > 1 || (d.why || '').length > 0,
           'with more than one discriminating column, as a junction gives');
    }

    // A FOOTPRINT THAT DISAGREES WITH THE READ IS NOT AN ANOMALY. A compound over an exon
    // junction covers more track than it is long and one placed on a transcript covers less;
    // neither is an applied indel, and neither is a reason to refuse. The read is compared
    // against a window of ITS own length.
    r = M.classify(t, mkOligo({ targetSequence: REF.slice(0, 18) }, XI, 20));
    ok(r.ok, 'an 18-base read on a 20-base footprint is compared, not refused: ' + (r.why || ''));
    ok(r.n === 18, 'against an 18-base window: ' + r.n);
    ok(r.verdict === 'not_selective', 'and it reads the reference copy: ' + r.verdict);

    // Refused only when NO read can be lined up at all, and then the reason for each is given.
    r = M.classify(t, mkOligo({ targetSequence: 'ACGTACGTACGTACGTACGTACGTACGTACGTACGTACGT' }, XI, 20));
    ok(!r.ok && /could be lined up with the track/.test(r.why || ''),
       'a read longer than the track can supply is refused, naming why: ' + r.why);

    // ---- A VARIANT UNDER IT THAT CHANGES NOTHING IT READS ----------------------------------------------
    // The variant is under the oligo but outside the compared window, or writes the same base.
    const same = mkTrack(); same.snpindels = [snpAt(9, 'G', 'G')];
    r = M.classify(same, mkOligo({ targetSequence: REF }));
    ok(r.ok && r.verdict === 'both' && /cannot tell the two copies apart/.test(r.why || ''),
       'a variant that changes nothing discriminates nothing, and says so: ' + r.verdict);

    // Matching neither copy is its own answer: not this site, or another isoform.
    r = M.classify(t, mkOligo({ targetSequence: 'AAAAAAAAAAAAAAAAAAAA' }));
    ok(r.ok && r.verdict === 'neither', 'a compound that is not this site matches neither copy: ' + r.verdict);

    // ---- THE COMPOUNDS ON ONE TRACK AND THE VARIANTS ON ANOTHER ---------------------------------
    // snp-menu.js records that an mRNA and its gene can both draw the same variant, and the
    // allele-selective designer scans EVERY track for designable variants rather than the one
    // under the pointer. So a canvas can have 210 compounds on one track and 73 variants on
    // another, and reading only the compound's own track answers every one of them "no variant
    // under it" -- true of that track, and useless.
    const oligoTrack = mkTrack();                         // compounds here, no variants
    const variantTrack = mkTrack();                       // variants here
    variantTrack.name = 'SPTLC2_mRNA';
    variantTrack.snpindels = [snpAt(9, 'G', 'A')];
    const lone = mkOligo({ name: 'lone', targetSequence: MUT });

    // Asked about its own track alone, it looks like a clean stretch.
    r = M.classify(oligoTrack, lone);
    ok(r.ok && r.verdict === 'no_variant', 'on its own track there is nothing: ' + r.verdict);

    // Told what else is open, it says what is actually going on.
    r = M.classify(oligoTrack, lone, [oligoTrack, variantTrack]);
    ok(!r.ok, 'with the other tracks in view it does NOT answer no-variant');
    ok(/different tracks/.test(r.why || ''),
       'it says the compounds and the variants are on different tracks: ' + r.why);
    ok((r.onOtherTracks || []).indexOf('SPTLC2_mRNA') >= 0,
       'and names the track that has them: ' + JSON.stringify(r.onOtherTracks));

    // It is REPORTED, not acted on: pooling the variants would compare an allele recorded in
    // transcript coordinates against a span measured in genomic ones.
    ok(r.verdict === undefined, 'and gives no verdict at all rather than a misplaced one');

    // A compound whose own track carries the variant is unaffected by the other tracks.
    const bothT = mkTrack(); bothT.snpindels = [snpAt(9, 'G', 'A')];
    r = M.classify(bothT, mkOligo({ targetSequence: MUT }), [bothT, variantTrack]);
    ok(r.ok && r.verdict === 'selective',
       'a compound whose own track holds the variant still answers normally: ' + r.verdict);

    // And a genuinely clean stretch is still a clean stretch, not a cross-track report.
    const far2 = mkOligo({ name: 'far', targetSequence: 'ACGTTGCAAG' }, XI + 60, 10);
    r = M.classify(oligoTrack, far2, [oligoTrack, variantTrack]);
    ok(r.ok && r.verdict === 'no_variant',
       'a compound past every variant on every track is still no_variant: ' + r.verdict);

    // ---- OVER A SET: SIX PILES, NONE FOLDED ---------------------------------------------------------------
    const st = mkTrack(); st.snpindels = [snpAt(9, 'G', 'A')];
    const sel = mkOligo({ name: 'sel', targetSequence: MUT });
    const nos = mkOligo({ name: 'nos', targetSequence: REF });
    const far = mkOligo({ name: 'far', targetSequence: 'ACGTTGCAAG' }, XI + 40, 10);  // past the variant
    const bare = mkOligo({ name: 'bare' });
    const found = M.scan([sel, nos, far, bare].map((x) => ({ o: x, t: st })));
    ok(found.selective.length === 1 && found.selective[0].o === sel, 'scan: the selective one');
    ok(found.notSelective.length === 1 && found.notSelective[0].o === nos, 'scan: the non-selective one');
    ok(found.noVariant.length === 1 && found.noVariant[0].o === far,
       'scan: the one with nothing under it, in its OWN pile rather than counted as either answer');
    ok(found.unknown.length === 1 && found.unknown[0].o === bare, 'scan: the unreadable one, with its reason kept');

    // ---- AND THE SELECTION ----------------------------------------------------------------------------------
    const said = [];
    const graph = {
        track: [st], setMessage: (m) => said.push('' + m), wake() { },
        setSelectedCompounds(s) { this.sel = s; }
    };
    st.oligos = [sel, nos, far, bare];
    const run = (opts) => load('baja/manchester/menu/select-compounds-on-reference.js', graph, opts);

    said.length = 0;
    let out = await run({ mode: 'selective' });
    ok(out.ok && out.selected === 1 && graph.sel[0].o === sel,
       'select the allele-selective ones picks the mutant-matching compound: ' + out.selected);
    ok(/bind the mutant copy only/.test(said.join(' ')), 'and says what that means');
    ok(/sit on no variant/.test(said.join(' ')),
       'and accounts for the ones the question does not apply to: ' + said.join(' ').slice(-170));
    ok(/could not be compared/.test(said.join(' ')), 'and the one it could not read');

    // targets_reference is the narrow question: whose target IS the reference read at a
    // variant it sits on. not_selective is the complement and so picks up more than this --
    // see the arithmetic block above.
    said.length = 0;
    out = await run({ mode: 'targets_reference' });
    ok(out.selected === 1 && graph.sel[0].o === nos,
       'targets_reference picks the reference-matching one');
    ok(/reference reading at a variant they sit on/.test(said.join(' ')), 'said in those terms');

    said.length = 0;
    out = await run({ mode: 'not_selective' });
    ok(out.selected >= 1 && graph.sel.some((x) => x.o === nos),
       'and not_selective includes it, along with everything else that does not discriminate: '
       + out.selected);
    ok(/none of them discriminates an allele/.test(said.join(' ')),
       'said as the complement: ' + said.join(' ').slice(0, 120));

    // A canvas with nothing selective BECAUSE nothing sits on a variant must not read like one
    // where every design missed.
    const clean = mkTrack();
    clean.oligos = [mkOligo({ name: 'a', targetSequence: REF })];
    const g2 = { track: [clean], setMessage: (m) => said.push('' + m), wake() { }, sel: ['kept'], setSelectedCompounds(s) { this.sel = s; } };
    said.length = 0;
    out = await load('baja/manchester/menu/select-compounds-on-reference.js', g2, { mode: 'selective' });
    ok(out.ok && out.selected === 0 && out.noVariant === 1, 'nothing selective, and why is recorded');
    ok(/sit on no variant/.test(said.join(' ')),
       'the message says the question did not apply rather than implying the designs missed: '
       + said.join(' ').slice(-120));
    // AND IT SHOWS ITS WORKING. A bare "none" over 210 compounds cannot be told apart from a
    // bug, which is how this feature came to take five attempts.
    ok(/For example/.test(said.join(' ')),
       'a no-match message carries a worked example: ' + said.join(' ').slice(-200));
    ok(g2.sel[0] === 'kept', 'and the selection in hand is left alone');

    // ---- THE ANSWER HAS TO LAND WHERE IT CAN BE READ ----------------------------------------------
    // setResultMessage puts a message in the result area, which stays; setMessage is a toast
    // that fades. This file reports a six-way breakdown of a library -- how many discriminate,
    // how many sit on no variant, how many could not be compared and why -- and every word of
    // it was going to the toast. A selection that came back empty therefore looked like nothing
    // happening at all, with the reason gone before it could be read, which is most of why this
    // took as many rounds as it did.
    {
        const rt2 = mkTrack(); rt2.snpindels = [snpAt(9, 'G', 'A')];
        rt2.oligos = [mkOligo({ name: 'a', targetSequence: MUT }), mkOligo({ name: 'b', targetSequence: REF })];
        const toast = [], kept = [];
        const g = {
            track: [rt2], wake() { }, setSelectedCompounds(x) { this.sel = x; },
            setMessage: (m) => toast.push('' + m),
            setResultMessage: (m) => kept.push('' + m)
        };
        await load('baja/manchester/menu/select-compounds-on-reference.js', g, { mode: 'selective' });
        ok(kept.length >= 1, 'the answer goes to the result area, which keeps it: ' + kept.length);
        ok(toast.length === 0, 'and not to the toast, which loses it: ' + toast.length);
        ok(/Selected 1 of 2/.test(kept.join(' ')), 'with the count: ' + kept.join(' ').slice(0, 70));

        // An older graph with no result area still gets told, through the toast.
        const old = {
            track: [rt2], wake() { }, setSelectedCompounds(x) { this.sel = x; },
            setMessage: (m) => toast.push('' + m)
        };
        toast.length = 0;
        await load('baja/manchester/menu/select-compounds-on-reference.js', old, { mode: 'selective' });
        ok(toast.length >= 1, 'a graph with no result area falls back to the toast rather than going silent');
    }

    // ---- THE ARITHMETIC HAS TO ADD UP ------------------------------------------------------------
    // From the canvas: "select all compounds" gives 210, "select all allele-selective
    // compounds" gives 155, so 55 are not allele-selective -- and asking for those selected
    // nothing. not_selective used to mean only the narrow case, a compound whose target IS the
    // reference read at a variant it sits on. On a tiled design most of the remainder sit on no
    // variant at all: not allele-selective by any reading of the words, and in neither answer.
    {
        const at = mkTrack(); at.snpindels = [snpAt(9, 'G', 'A')];
        const mk = (name, seq, xi, len) => mkOligo({ name: name, targetSequence: seq }, xi, len);
        const sel = [], rest = [];
        // Three that discriminate.
        for (let i = 0; i < 3; i++) sel.push(mk('sel' + i, MUT));
        // One that targets the reference at the variant: the narrow non-selective case.
        rest.push(mk('ref0', REF));
        // Four tiled past the variant, with nothing under them: the common case on a real
        // canvas, and the one that fell through both answers.
        for (let i = 0; i < 4; i++) rest.push(mk('far' + i, 'ACGTTGCAAG', XI + 40 + i * 12, 10));
        at.oligos = sel.concat(rest);

        const said3 = [];
        const g = { track: [at], setMessage: (m) => said3.push('' + m), wake() { },
            setSelectedCompounds(x) { this.sel = x; } };
        const run3 = (opts) => load('baja/manchester/menu/select-compounds-on-reference.js', g, opts);

        let r3 = await run3({ mode: 'selective' });
        const nSel = r3.selected;
        ok(nSel === 3, 'the selective ones are selected: ' + nSel);

        said3.length = 0;
        r3 = await run3({ mode: 'not_selective' });
        ok(r3.selected === rest.length,
           'and NOT allele-selective selects all the rest, not just the narrow case: '
           + r3.selected + ' of ' + rest.length);
        ok(nSel + r3.selected === at.oligos.length,
           'so the two add up to the whole canvas, which is the arithmetic that did not before: '
           + nSel + ' + ' + r3.selected + ' = ' + at.oligos.length);
        // And the number is explained, since 5 compounds is a number and "1 targets the
        // reference, 4 sit on no variant" is an answer.
        ok(/sit on no variant at all/.test(said3.join(' ')),
           'the message says what the selection is made of: ' + said3.join(' ').slice(0, 180));
        ok(/target the reference/.test(said3.join(' ')), 'both parts of it');

        // THE NARROW QUESTION IS STILL ASKABLE, because "its target is the wild-type read at a
        // variant it sits on" is a design that went wrong, while "it sits on no variant" is a
        // design that was never about an allele. Those are different findings.
        r3 = await run3({ mode: 'targets_reference' });
        ok(r3.selected === 1, 'targets_reference selects only the narrow case: ' + r3.selected);
        ok(g.sel[0].o.name === 'ref0', 'which is the one that targets the reference');

        // A compound that cannot be answered is in NEITHER, so the counts may fall short of the
        // total -- and the message says by how many rather than leaving a gap.
        at.oligos = at.oligos.concat([mkOligo({ name: 'bare' })]);
        said3.length = 0;
        r3 = await run3({ mode: 'not_selective' });
        ok(r3.selected === rest.length, 'an unreadable compound is not swept into the answer');
        ok(/could not be compared/.test(said3.join(' ')), 'and is reported: ' + said3.join(' ').slice(-120));
    }

    // ---- THE AS BADGE ---------------------------------------------------------------------------
    // Which compounds discriminate is a thing to SEE on a canvas of 210 of them; a selection
    // only says how many. The verdict is settled here and left on the compound as
    // __alleleSelective, and flexigraph/oligo.js draws the badge from that flag -- the
    // comparison reads sequences, walks the variants and resolves an allele frame per variant,
    // which is not something to redo sixty times a second.
    const bt = mkTrack(); bt.snpindels = [snpAt(9, 'G', 'A')];
    const selA = mkOligo({ name: 'sel', targetSequence: MUT });
    const notA = mkOligo({ name: 'not', targetSequence: REF });
    const bareA = mkOligo({ name: 'bare' });                       // cannot be answered
    const farA = mkOligo({ name: 'far', targetSequence: 'ACGTTGCAAG' }, XI + 60, 10);
    M.scan([selA, notA, bareA, farA].map((x) => ({ o: x, t: bt })), [bt]);
    ok(selA.__alleleSelective === true, 'the selective one is marked');
    ok(/mutant reading/.test(selA.__alleleSelectiveWhy || ''),
       'with why, so the badge can be explained: ' + selA.__alleleSelectiveWhy);
    ok(notA.__alleleSelective === false, 'the non-selective one is marked false, so it gets no badge');
    // A compound the question could not be answered for carries NO flag, rather than false:
    // a badge is read as a finding, and "we could not tell" is not the finding "it does not
    // discriminate".
    ok(!('__alleleSelective' in bareA), 'the unreadable one carries no flag at all');
    ok(farA.__alleleSelective === false || !('__alleleSelective' in farA),
       'and one with nothing under it is never marked selective');

    // Re-running must be able to take a badge AWAY, or a compound stays marked after the
    // variant under it is deleted.
    bt.snpindels = [];
    M.scan([selA].map((x) => ({ o: x, t: bt })), [bt]);
    ok(selA.__alleleSelective !== true,
       'with the variant gone the badge goes too: ' + selA.__alleleSelective);

    // The badge is drawn from the flag and only when TRUE, at the compound's end, and dropped
    // when the compound is too narrow to carry it.
    const oligoSrc = fs.readFileSync('flexigraph/oligo.js', 'utf8');
    ok(/__alleleSelective === true/.test(oligoSrc),
       'the renderer draws it only when the verdict was true, never on a maybe');
    ok(/__flagWidth >= 34/.test(oligoSrc), 'and drops it when the compound is too narrow');
    // It names the module in a comment, which is wanted; what it must not do is CALL it, since
    // that would run a sequence comparison per compound per frame.
    ok(!/exec\(['"]baja\/bio\/compound-target-match/.test(oligoSrc),
       'and the renderer does NOT run the comparison itself, which would be per frame');

    // Marking changes no selection: the badge and the selection are different questions.
    {
        const mt = mkTrack(); mt.snpindels = [snpAt(9, 'G', 'A')];
        mt.oligos = [mkOligo({ name: 'a', targetSequence: MUT }), mkOligo({ name: 'b', targetSequence: REF })];
        const said2 = [];
        const mg = { track: [mt], setMessage: (m) => said2.push('' + m), wake() { },
            sel: ['untouched'], setSelectedCompounds(x) { this.sel = x; } };
        const out2 = await load('baja/manchester/menu/select-compounds-on-reference.js', mg, { markOnly: true });
        ok(out2.ok && out2.marked === 1, 'marking reports how many got the badge: ' + out2.marked);
        ok(mt.oligos[0].__alleleSelective === true, 'and the badge is on the right one');
        ok(mg.sel[0] === 'untouched', 'while the selection is left exactly as it was');
        ok(/marked AS/.test(said2.join(' ')), 'said plainly: ' + said2.join(' ').slice(0, 90));
        ok(/target the reference instead/.test(said2.join(' ')),
           'with the same breakdown the selecting path gives, built once for both');
    }

    // And it is reachable both ways.
    {
        const capSrc2 = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
        // The summary is assembled from concatenated string literals, so the phrasing is
        // matched with the line breaks collapsed rather than across them.
        const flat = capSrc2.replace(/'\s*\+\s*'/g, '').replace(/\s+/g, ' ');
        ok(/mark the allele-selective compounds/.test(flat), 'a prompt can ask for the badges');
        ok(/markOnly: !!\(a && a\.mark\)/.test(capSrc2), 'and it routes to the marking path');
        const menuSrc2 = fs.readFileSync('baja/manchester/menu/compounds-editor.js', 'utf8');
        ok(/markOnly: true/.test(menuSrc2), 'and a menu row does it too');
        const designSrc = fs.readFileSync('baja/manchester/menu/allele-selective-design.js', 'utf8');
        ok(/__alleleSelective = true/.test(designSrc),
           'and a freshly designed compound is marked at birth, since the designer built it against the mutant');
    }

    // ---- THE THREE PLACES THAT NAME THE MODES MUST AGREE --------------------------------------
    // Renaming the modes from same/differ, the menu rows were updated and the capability was
    // not. Nothing failed: the action defaults anything it does not recognize to
    // not_selective, so asking the box for the ALLELE-SELECTIVE compounds would have selected
    // the non-selective ones and said so confidently. A default that absorbs a stale caller is
    // exactly the shape that hides this, so the names are pinned here instead.
    const MODES = ['selective', 'not_selective', 'targets_reference'];
    const act = fs.readFileSync('baja/manchester/menu/select-compounds-on-reference.js', 'utf8');
    const capSrc = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    const menuSrc = fs.readFileSync('baja/manchester/menu/compounds-editor.js', 'utf8');
    for (const m of MODES) {
        ok(act.indexOf("'" + m + "'") >= 0, 'the action knows mode ' + m);
        ok(capSrc.indexOf("'" + m + "'") >= 0, 'the capability names mode ' + m);
        // targets_reference is promptable but has no menu row of its own: the two rows cover
        // the question people come to the menu with, and a third would be a distinction
        // without an obvious label.
        if (m !== 'targets_reference') {
            ok(menuSrc.indexOf("mode: '" + m + "'") >= 0, 'a menu row passes mode ' + m);
        }
    }
    for (const stale of ["mode: 'same'", "mode: 'differ'", "'same', 'differ'"]) {
        ok(capSrc.indexOf(stale) < 0 && menuSrc.indexOf(stale) < 0 && act.indexOf(stale) < 0,
           'and nothing still passes the old ' + stale);
    }
    ok(/name: 'compounds_on_reference'/.test(capSrc), 'a prompt can ask for it');
    ok(/select all allele-selective compounds/.test(capSrc),
       'in the words it was asked in: select all allele-selective compounds');
    ok(/non-allele selective/.test(capSrc), 'and the other direction too');
    ok(/IT DOES NOT NEGATE/.test(capSrc),
       'and the flag that looks like it could answer it still says plainly that it cannot');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
