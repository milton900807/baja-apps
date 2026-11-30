// REMOVING A DONOR MERGES THE EXON WITH THE NEXT ONE, INTRON AND ALL.
//
//     node tools/test/donor-merge.js
//
// The arithmetic that has to be right, and is quiet when it is not:
//
//   - THE INTRON COMES WITH IT. The fused exon is not the two exons joined; it is both
//     exons AND the intron between them. Leave the intron out and the length is wrong and
//     the frame call flips, because an intron is rarely a multiple of three and two exons
//     spliced together usually are.
//   - THE MINUS STRAND. "The next exon downstream" is the one at LOWER genomic coordinates
//     there, and the donor is at the exon's low end. Taking the genomic neighbour instead
//     merges the wrong pair, which draws a perfectly plausible fused exon.
//   - THE LAST EXON HAS NO DONOR. Its 3' end is the end of the transcript.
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

// A three-exon gene on a 1,200 nt track. Exons at 100-159, 300-359 and 600-659; the introns
// between them are 140 nt each. 60 + 140 + 60 = 260 for a fused exon, and 140 % 3 = 2, so
// retention frameshifts -- while the two exons spliced together (120 nt) would not, which is
// the distinction this test exists for.
const E = [
    { name: 'exon 1', type: 'Exon', xi: 100, xf: 159 },
    { name: 'exon 2', type: 'Exon', xi: 300, xf: 359 },
    { name: 'exon 3', type: 'Exon', xi: 600, xf: 659 }
];

// ATG at the start of exon 1, no in-frame stop until well along: built so translation runs
// through all three exons.
const mkSeq = () => {
    let s = new Array(1200).fill('A');
    const put = (at, str) => { for (let i = 0; i < str.length; i++) s[at + i] = str[i]; };
    // Exon 1 opens with ATG then codons that are not stops.
    put(100, 'ATG');
    for (let i = 103; i < 160; i += 3) put(i, 'GCT');
    for (let i = 300; i < 360; i += 3) put(i, 'GCT');
    for (let i = 600; i < 660; i += 3) put(i, 'GCT');
    // The donor of exon 1 and of exon 2: the two intronic bases after each.
    put(160, 'GT'); put(360, 'GT');
    // A stop inside the first intron, a few codons in, so the retention case has somewhere
    // real to end rather than running off the transcript.
    put(190, 'TAA');
    return s.join('');
};

// THE TRANSLATOR NEEDS A START CODON ANNOTATION. exon-removal-impact.js takes the ORF's 5'
// base from a Translation, a CDS or a start-site annotation, and refuses without one -- so a
// fixture of bare exons gets a refusal about the reading frame rather than anything about
// donors, which is how this test first "failed".
const mkTrack = (strand) => {
    const plus = strand !== -1;
    const ann = E.map((e) => Object.assign({ strand: plus ? '+' : '-' }, e));
    // Coding runs from the first base of the first exon in transcript order.
    ann.push(plus
        ? { name: 'CDS 1', type: 'CDS', xi: 100, xf: 159, strand: '+' }
        : { name: 'CDS 1', type: 'CDS', xi: 600, xf: 659, strand: '-' });
    const t = {
        name: 'TESTG', strand: plus ? 1 : -1, xi: 0, xf: 1199,
        sequence: mkSeq(), annotations: ann, track_layers: [],
        getExons() { return this.annotations.filter((a) => a.type === 'Exon'); },
        removeAnnotation(a) { this.annotations = this.annotations.filter((x) => x !== a); },
        generateORF() { this.__orfRebuilt = (this.__orfRebuilt || 0) + 1; }
    };
    return t;
};
const exonNamed = (t, n) => t.annotations.find((a) => a.name === n);

const plan = (t, ex) => load('baja/bio/splicing/donor-merge.js', t, ex, {});

(async () => {
    let t = mkTrack(1);
    let r = await plan(t, exonNamed(t, 'exon 1'));
    ok(r.ok, 'it plans the merge: ' + (r.reason || ''));

    // ---- THE INTRON IS IN THE FUSED EXON --------------------------------------------------
    ok(r.intron.length === 140, 'the retained intron is 140 nt: ' + r.intron.length);
    ok(r.fused.length === 260, 'the fused exon is 60 + 140 + 60 = 260 nt: ' + r.fused.length);
    ok(r.fused.xi === 100 && r.fused.xf === 359,
        'spanning from this exon’s 5′ end to the next exon’s 3′ end: '
        + r.fused.xi + '-' + r.fused.xf);
    // 140 % 3 = 2. The two exons spliced (120 nt) WOULD be in frame, so a module that forgot
    // the intron would call this in frame and be wrong in the direction that matters.
    ok(r.frame.inFrame === false && r.frame.shift === 2,
        'the frame call is the intron’s, not the two exons’: shift ' + r.frame.shift);
    ok(r.nextName === 'exon 2', 'it merges with the next exon in transcript order: ' + r.nextName);

    // ---- THE DONOR ITSELF -----------------------------------------------------------------
    ok(r.donor.reads === 'GT' && r.donor.intact === true,
        'the two bases after the exon read GT: ' + r.donor.reads);
    ok(r.donor.gt[0] === 160 && r.donor.gt[1] === 161,
        'at the first two intronic positions: ' + r.donor.gt.join(','));

    // ---- IT SAYS WHAT IT IS MODELLING ------------------------------------------------------
    // A destroyed donor can skip the exon or take a cryptic donor instead. Presenting
    // retention as the outcome would be a claim the sequence does not support.
    ok(/cryptic donor/.test(r.note) && /skip the exon/.test(r.note),
        'the note names the other two outcomes');
    ok(/prediction, not a measurement/i.test(r.note), 'and says it is a prediction');

    // ---- THE LAST EXON HAS NO DONOR --------------------------------------------------------
    r = await plan(t, exonNamed(t, 'exon 3'));
    ok(!r.ok && /last exon/.test(r.reason), 'the last exon is refused by name: ' + r.reason);

    // ---- THE MINUS STRAND ------------------------------------------------------------------
    // Transcript order runs from high coordinates down, so the exon after exon 3 (600-659) is
    // exon 2 (300-359), and the donor is at the LOW end. A genomic-neighbour assumption would
    // merge 600 with the exon above it, which does not exist, or refuse the wrong exon.
    const m = mkTrack(-1);
    r = await plan(m, exonNamed(m, 'exon 3'));
    ok(r.ok, 'on the minus strand the 600-659 exon has a donor: ' + (r.reason || ''));
    ok(r.nextName === 'exon 2', 'and its next exon is the one BELOW it: ' + r.nextName);
    ok(r.fused.xi === 300 && r.fused.xf === 659,
        'the fused span runs down from it: ' + r.fused.xi + '-' + r.fused.xf);
    ok(r.intron.length === 240, 'over the 240 nt intron between them: ' + r.intron.length);
    const mLast = await plan(m, exonNamed(m, 'exon 1'));
    ok(!mLast.ok && /last exon/.test(mLast.reason),
        'and the LAST exon on a minus-strand gene is the lowest one: ' + mLast.reason);

    // ---- APPLYING IT ------------------------------------------------------------------------
    t = mkTrack(1);
    const ex1 = exonNamed(t, 'exon 1');
    const p = await plan(t, ex1);
    const out = await load('baja/bio/splicing/apply-donor-merge.js', t, ex1, p, { mutate: false });
    ok(out.ok, 'it applies: ' + (out.reason || ''));
    ok(+ex1.xi === 100 && +ex1.xf === 359, 'the exon now spans the fused range: '
        + ex1.xi + '-' + ex1.xf);
    ok(!exonNamed(t, 'exon 2'), 'and the swallowed exon is gone, not left overlapping');
    ok(t.getExons().length === 2, 'two exons remain: ' + t.getExons().length);
    ok(/retained intron/.test(out.message) && /frameshift/.test(out.message),
        'the message says what happened: ' + out.message);

    // ---- MUTATING THE DONOR ------------------------------------------------------------------
    // An oligo occupies the site and changes no sequence, so this is the explicit choice.
    t = mkTrack(1);
    const ex1b = exonNamed(t, 'exon 1');
    const p2 = await plan(t, ex1b);
    const before = t.sequence[160];
    const out2 = await load('baja/bio/splicing/apply-donor-merge.js', t, ex1b, p2, { mutate: true });
    ok(out2.ok && out2.mutated && out2.mutated.at === 160,
        'the invariant G of the GT is rewritten: ' + JSON.stringify(out2.mutated));
    ok(before === 'G' && t.sequence[160] === 'C',
        'G to C on a plus-strand gene: ' + before + ' -> ' + t.sequence[160]);
    ok(t.sequence.length === 1200, 'and the sequence keeps its length');

    // Without mutate the sequence is untouched, which is the oligo case.
    t = mkTrack(1);
    const ex1c = exonNamed(t, 'exon 1');
    const p3 = await plan(t, ex1c);
    const seqBefore = t.sequence;
    const out3 = await load('baja/bio/splicing/apply-donor-merge.js', t, ex1c, p3, { mutate: false });
    ok(out3.ok && t.sequence === seqBefore && !out3.mutated,
        'a plain merge changes no sequence at all');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
