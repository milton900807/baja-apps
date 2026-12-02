// sequence IS THE TARGET IN THE REFERENCE GENOME FRAME; synthesisSequence APPLIES THE STRAND.
//
//     node tools/test/compound-frames.js
//
// Two fields, each meaning one thing, and the gene's strand belonging to exactly one of them.
// The tiling designer kept neither convention: it stored c.target_site_input_alphabet as the
// target, which comes back in whatever frame the designer was HANDED -- on a minus-strand
// track that is the mRNA -- and it stored the server's c.antisense_display as the strand to
// order, which is the server's rendering of whatever IT was working in. So the same field
// held the genomic site for some compounds and its reverse complement for others, and the
// ordering strand depended on which sequence the caller happened to send.
//
// The target has to be in the track's frame or it cannot be laid against the track at all,
// which is the only way to read an allele off it: a column that disagrees with the reference
// IS the allele-selective base. And the ordering strand follows from the target and the gene
// strand by one rule, verified against Ensembl in tools/test/antisense-strand-direction.js:
// a gene on the plus strand gives an oligo that is the reverse complement of the genomic
// text, and a gene on the minus strand gives an oligo that IS that text.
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

const C = { A: 'T', T: 'A', C: 'G', G: 'C' };
const rc = (s) => s.split('').reverse().map((b) => C[b]).join('');

(async () => {
    const F = await load('baja/bio/compound-frames.js');

    // The real plus-strand reference under a 20-mer of SPTLC2, which is a minus-strand gene.
    const REF = 'ATGATTCAGTTCATCACTCA';
    const MRNA = rc(REF);

    console.log('the target comes back in the reference frame however it arrived');
    ok(F.toReferenceFrame(REF, REF, true) === REF, 'a site already in the track frame is kept');
    // THE CASE THAT WAS WRONG: a minus-strand design hands back the mRNA.
    ok(F.toReferenceFrame(MRNA, REF, true) === REF,
       'a site handed back as the mRNA is turned round: ' + F.toReferenceFrame(MRNA, REF, true));
    // One base off the reference is still this site: an allele-selective target differs in one
    // or two places where the other reading differs in most of them.
    const MUT = 'ATGATTCAGTTTATCACTCA';
    ok(F.toReferenceFrame(MUT, REF, true) === MUT, 'an allele-selective site keeps its own base');
    ok(F.toReferenceFrame(rc(MUT), REF, true) === MUT, 'and is still turned round when it arrives as the mRNA');

    console.log('and the strand is applied once, to get the strand to order');
    // Verified against Ensembl: SPTLC2 is strand -1, the plus text at the compound is this
    // sequence, and the transcript carries its reverse complement.
    ok(F.synthesisFor(REF, -1) === REF, 'a minus-strand gene orders the genomic text itself');
    ok(F.synthesisFor(REF, 1) === rc(REF), 'a plus-strand gene orders its reverse complement');
    ok(F.synthesisFor(REF, -1) !== rc(REF), 'not the transcript, which is the one molecule it must not be');

    console.log('both fields are written together, and say the same thing about one molecule');
    {
        const o = {};
        const r = F.store(o, { target: MRNA, geneStrand: -1, refAt: REF });
        ok(o.sequence === REF, 'sequence is the target in the reference frame: ' + o.sequence);
        ok(o.targetSequence === REF && o.targetSite === REF, 'and so are the other two target fields');
        ok(o.synthesisSequence === REF, 'the strand to order on this minus-strand gene');
        ok(r.flipped === true, 'and it reports having turned the designed site round');
        ok(o.__targetFrameFlipped === true, 'on the compound too, so it is not a silent change');
    }
    {
        const o = {};
        F.store(o, { target: REF, geneStrand: 1, refAt: REF });
        ok(o.sequence === REF && o.synthesisSequence === rc(REF),
           'a plus-strand gene keeps the target and orders the complement');
    }

    console.log('with no reference to measure against it keeps the caller expectation');
    // A guess that cannot be checked is better left as the one the caller can explain.
    ok(F.toReferenceFrame(MRNA, '', true) === rc(MRNA), 'a minus-strand caller gets the flip');
    ok(F.toReferenceFrame(REF, '', false) === REF, 'and a plus-strand one does not');
    ok(F.toReferenceFrame(REF, 'ACGT', true) === rc(REF), 'a reference of the wrong length is no measurement');
    ok(F.store({}, { target: '', geneStrand: -1, refAt: REF }).wrote === false, 'nothing to store is not an error');
    ok(F.store({}, { target: 'not a sequence', geneStrand: -1 }).wrote === false, 'and neither is a field that is not bases');

    // ---- THE TILING DESIGNER USES IT ----------------------------------------------------
    const td = fs.readFileSync('baja/manchester/menu/track-design-menu.js', 'utf8');
    console.log('the tiling designer writes both fields through it');
    ok((td.match(/__frames\.store\(oligo, \{/g) || []).length === 2,
       'at both of its compound builders: ' + (td.match(/__frames\.store\(oligo, \{/g) || []).length);
    ok(/THE TARGET IN THE REFERENCE GENOME FRAME, AND THE ORDERING/.test(td), 'the reason is written down');
    ok(/geneStrand: __geneStrand\(selectedTrack\)/.test(td), 'with the GENE strand, not the track one');
    ok(/__strandMod\.geneStrand\(t\)/.test(td), 'read off the annotations through track-strand');
    ok(/refAt: __refUnder\(selectedTrack, xi, xf\)/.test(td),
       'and the frame measured against the reference under the candidate');
    // The old behaviour is kept only for the case where the helper cannot be loaded, because a
    // compound with no sequence at all would be worse than one in the old frame.
    ok(/} else \{\n                                    \/\/ The helper could not be loaded/.test(td),
       'with the previous behaviour as the fallback if it cannot be loaded');
    ok((td.match(/await __loadFrames\(\);/g) || []).length === 2,
       'loaded before each builder runs, since those are plain functions');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
