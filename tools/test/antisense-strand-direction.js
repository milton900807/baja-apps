// THE ORDERING STRAND TAKES THE GENE STRAND INTO ACCOUNT.
//
//     node tools/test/antisense-strand-direction.js
//
// The ordering strand was derived as the reverse complement of the track text under the
// compound. That is right only where the track string holds the transcript. The loader
// stores the PLUS-STRAND GENOMIC SLICE, for a minus-strand gene too, and over such a span
// the track text already IS the oligo that binds there. Reverse-complementing it returned
// the mRNA: the sense strand, the one molecule a knockdown oligo must not be.
//
// Two paths did it. compound-sequences.js derived it for every export, and track.js flipped
// a stored strand on paint after measuring it against the same text -- so a CORRECT oligo
// written by the designer was turned into the sense strand, with the HELM respelled to
// agree with it. Nothing about either result looks wrong on screen, and every base differs
// from the right answer rather than one, so there is no reading it off the sequence.
//
// These pin the direction in all four combinations of gene strand and storage orientation.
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
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

const C = { A: 'T', T: 'A', C: 'G', G: 'C' };
const comp = (s) => s.split('').map((b) => C[b]).join('');
const rc = (s) => comp(s).split('').reverse().join('');

(async () => {
    const Strand = await load('baja/bio/track-strand.js');
    const S = await load('baja/bio/compound-sequences.js');

    // A plus-strand genomic slice. Exon edges are not needed for the 'plus' reading, which
    // is what the loader produces and what orientation() falls back to.
    const plus = 'ACGTTGCAGGATTCAGTTCATCACTCAGAATGGCCTTAG';
    const xi = 10, xf = 30;
    const win = plus.slice(xi, xf);

    const mk = (strand, text) => ({
        name: 'T', xi: 0, xf: text.length, sequence: text, strand: (strand === '-' ? -1 : 1),
        annotations: [{ type: 'Exon', name: 'e1', xi: 0, xf: text.length, strand: strand }],
        getSequenceRange(a, b) { return text.slice(Math.floor(a), Math.floor(b)); }
    });

    console.log('the transcript over a span, 5\' to 3\'');
    ok(Strand.transcriptRange(mk('+', plus), xi, xf) === win,
       'a plus-strand gene reads the track text straight');
    ok(Strand.transcriptRange(mk('-', plus), xi, xf) === rc(win),
       'a minus-strand gene held as the plus slice reads its reverse complement');

    console.log('and the oligo that binds it');
    ok(Strand.antisenseFor(mk('+', plus), xi, xf) === rc(win),
       'plus-strand gene: the reverse complement of the track text');
    // THE CASE THAT WAS WRONG. The text itself, not its reverse complement.
    ok(Strand.antisenseFor(mk('-', plus), xi, xf) === win,
       'minus-strand gene: the track text itself, which is already the binder');
    ok(Strand.antisenseFor(mk('-', plus), xi, xf) !== rc(win),
       'and NOT the mRNA, which is what rc of the text gives on this strand');

    // ---- THE EXPORTS, WHICH IS WHERE AN ORDER COMES FROM --------------------------------
    for (const strand of ['+', '-']) {
        const track = mk(strand, plus);
        const want = (strand === '-') ? win : rc(win);
        console.log('a compound on a ' + strand + ' strand gene');

        const bare = S.of({ xi: xi, xf: xf, type: 'aso' }, track);
        ok(bare.synthesis === want, 'a hand-placed compound derives the binder: ' + bare.synthesis);
        ok(bare.synthesis_from === 'track', 'and says it came from the track span');

        // The designer stored the right thing: it must come back unchanged.
        const good = S.of({ xi: xi, xf: xf, type: 'aso', synthesisSequence: want }, track);
        ok(good.synthesis === want, 'a correct stored oligo is kept');
        ok(good.synthesis_disagrees === false, 'and is not reported as disagreeing with the track');

        // The designer stored the transcript by mistake: that is the one to correct.
        const wrong = S.of({ xi: xi, xf: xf, type: 'aso', synthesisSequence: rc(want) }, track);
        ok(wrong.synthesis === want, 'a stored strand that reads as the transcript is corrected');
    }

    console.log('an allele-selective stored strand still wins over the reference read');
    // The track carries the REFERENCE allele, so a design against the mutant differs from
    // the derived strand at exactly the discriminating base. That stored strand is the
    // molecule the design exists to make, and it is kept -- on either gene strand.
    for (const strand of ['+', '-']) {
        const track = mk(strand, plus);
        const base = (strand === '-') ? win : rc(win);
        const mutant = base.slice(0, 9) + (base[9] === 'A' ? 'G' : 'A') + base.slice(10);
        const r = S.of({ xi: xi, xf: xf, type: 'aso', synthesisSequence: mutant }, track);
        ok(r.synthesis === mutant, strand + ' strand: the allele-selective strand is kept, not reverted');
        ok(r.synthesis_disagrees === true, 'and the one-base disagreement with the track is reported');
    }

    console.log('an siRNA is still left alone');
    const si = S.of({ xi: xi, xf: xf, type: 'siRNA', sense: 'AAAA', antisense: 'TTTT' }, mk('-', plus));
    ok(si.synthesis === 'TTTT', 'a duplex keeps what it was given on either strand');

    console.log('with no span to ask about, it falls back to the stored target');
    const noSpan = S.of({ type: 'aso', targetSequence: win }, null);
    ok(noSpan.synthesis === rc(win) && noSpan.synthesis_from === 'target',
       'rc of the stored target, which is all that string can support: ' + noSpan.synthesis_from);

    // ---- THE PAINT-TIME CHECK -----------------------------------------------------------
    // track.js flips a stored strand on paint and respells the HELM to match, so it has to
    // measure against the same thing. It used to compare with __genomicSite, the raw slice,
    // which inverts the verdict on every minus-strand gene.
    const tj = fs.readFileSync('baja/bio/track.js', 'utf8');
    ok(/StrandOf\.transcriptRange\(this, \+o\.xi, \+o\.xi \+ seq\.length\)/.test(tj),
       'the paint-time check measures against the transcript over the compound span');
    ok(!/const site = \(.. \+ \(o\.__genomicSite/.test(tj.replace(/'/g, '.')),
       'and no longer against the raw genomic slice');
    ok(/await exec\("baja\/bio\/track-strand\.js"\)/.test(tj),
       'with the strand module loaded once, not per frame');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
