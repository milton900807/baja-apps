// WHICH ALLELE READS IN THE TRACK'S FRAME, WHEN THE TWO ALLELES ARE DIFFERENT LENGTHS.
//
//     node tools/test/allele-frame-indel.js
//
// allelesInFrame settles which reading of a variant belongs to a track by comparing both
// readings of the REFERENCE allele against what the track actually reads there. It read as
// many bases as the ALTERNATE is long, which is the same number only for a substitution.
//
// For CT>C it read one base, C, and asked whether that equalled CT. Nothing can, so the
// reference test could never pass -- and the next test, the one for a track that already
// carries the variant, compared that same single C against the alternate C and said yes. So
// every deletion whose first base agrees was reported as ALREADY APPLIED to a track that
// plainly reads the reference.
//
// What that cost: "fix all compounds" skipped every deletion, because a variant already in
// the sequence has nothing to write. And the allele-selective designer was told the track was
// the mutant copy, so it built the wild type as the thing to discriminate -- the design
// inverted, for every deletion, with a sentence on screen saying so in a way that reads like
// information rather than a fault.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// The real plus strand either side of the CT>C in the SPTLC2 design.
const PLUS = 'CTACTTGGGAGGCTGAGGGAGGAGAGTTGCTTGAATCTGGG';
const LO = 1000;
const mk = (geneStrand) => ({
    name: 'SPTLC2_mRNA', xi: LO, xf: LO + PLUS.length, sequence: PLUS, strand: 1,
    annotations: [{ type: 'Exon', name: 'e1', xi: LO, xf: LO + PLUS.length, strand: geneStrand }]
});
const readFrom = (at) => (k) => PLUS[at + k] || '';

(async () => {
    const S = await load('baja/bio/track-strand.js');

    console.log('a deletion is settled against the reference allele span');
    {
        const at = PLUS.indexOf('CT', 10);
        ok(PLUS.slice(at, at + 2) === 'CT', 'the fixture reads CT where the variant sits');
        const v = { name: 'rsDEL', xi: LO + at, reference: 'CT', alternate: 'C' };
        const r = S.allelesInFrame(v, mk('-'), 'plus', readFrom(at));
        ok(r.checked === true, 'the record is confirmed against the track');
        ok(r.ref === 'CT' && r.alt === 'C', 'with both alleles as written: ' + r.ref + '>' + r.alt);
        // THE WRONG ANSWER IT USED TO GIVE. One base read, matched against the alternate, and
        // a track reading the reference reported as already carrying the mutant.
        ok(r.carries !== 'alt', 'and NOT reported as a track that already carries it');
    }

    console.log('an insertion too');
    {
        const at = PLUS.indexOf('GGG');
        const v = { name: 'rsINS', xi: LO + at, reference: 'G', alternate: 'GTTT' };
        const r = S.allelesInFrame(v, mk('-'), 'plus', readFrom(at));
        ok(r.checked === true && r.ref === 'G' && r.alt === 'GTTT',
           'confirmed from the one reference base: ' + r.ref + '>' + r.alt);
        ok(r.carries !== 'alt', 'and not claimed as applied');
    }

    console.log('a track that really does carry a deletion still says so');
    {
        // The genuine case the carries test is for: the sequence reads the ALTERNATE across
        // its own span and the reference does not fit.
        const alt = 'GAGGGAGG';
        const seq = 'CTACTTGGGAGGCTGAG' + alt + 'AGAGTTGCTTGAATCTGGG';
        const t = { name: 'sample', xi: LO, xf: LO + seq.length, sequence: seq, strand: 1,
            annotations: [{ type: 'Exon', xi: LO, xf: LO + seq.length, strand: '-' }] };
        const at = seq.indexOf(alt);
        const v = { name: 'rsCARRIED', xi: LO + at, reference: 'GAGGGAGGTTT', alternate: alt };
        const r = S.allelesInFrame(v, t, 'plus', (k) => seq[at + k] || '');
        ok(r.carries === 'alt', 'a sample track reading the alternate is reported as carrying it');
        ok(r.track_reads === alt, 'with what it reads across the ALTERNATE span: ' + r.track_reads);
    }

    console.log('and a record that belongs to neither copy is still refused');
    {
        const at = PLUS.indexOf('CT', 10);
        const v = { name: 'rsWRONG', xi: LO + at, reference: 'AA', alternate: 'A' };
        const r = S.allelesInFrame(v, mk('-'), 'plus', readFrom(at));
        ok(r.checked === false, 'neither reading agrees, so it is not confirmed');
        ok(r.track_reads === 'CT', 'and what the track reads is reported, over the reference span: ' + r.track_reads);
    }

    console.log('substitutions are unchanged, on either strand and either storage');
    {
        const at = PLUS.indexOf('CT', 10);
        const sub = { name: 'rsSUB', xi: LO + at, reference: 'C', alternate: 'T' };
        const r = S.allelesInFrame(sub, mk('+'), 'plus', readFrom(at));
        ok(r.checked === true && r.ref === 'C' && r.alt === 'T', 'a plus-strand gene reads them straight');
        // A minus-strand gene whose record carries only the coding pair takes it complemented.
        const cod = { name: 'rsCOD', xi: LO + at, reference0: 'G', alternate0: 'A' };
        const r2 = S.allelesInFrame(cod, mk('-'), 'plus', readFrom(at));
        ok(r2.checked === true && r2.ref === 'C' && r2.alt === 'T',
           'and a coding-only record is complemented to match: ' + r2.ref + '>' + r2.alt);
        ok(/complemented/.test(r2.source), 'with that said in the source: ' + r2.source);
    }

    // ---- WHAT THE MISREADING REACHED -------------------------------------------------
    const src = fs.readFileSync('baja/bio/track-strand.js', 'utf8');
    ok(/AS MANY BASES AS THE REFERENCE IS LONG, NOT AS MANY AS THE ALTERNATE/.test(src),
       'the reason is written down');
    ok(!/for \(let k = 0; k < tries\[0\]\.alt\.length; k\+\+\) have \+= up\(readAt\(k\)\);/.test(src),
       'and the alternate no longer decides how much of the track to read');
    ok(/const span = read\.slice\(0, \(.. \+ c\.ref\)\.length\);/.test(src.replace(/'/g, '.')),
       'each reading is compared over its own reference length');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
