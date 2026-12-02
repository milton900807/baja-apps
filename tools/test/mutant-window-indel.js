// AN ALLELE-SELECTIVE OLIGO HAS TO CARRY THE MUTANT ALLELE, WHATEVER LENGTH IT IS.
//
//     node tools/test/mutant-window-indel.js
//
// The allele-selective designer refused anything but a substitution: "an indel shifts the
// frame of everything downstream". That was true of the arithmetic, which walked one base of
// the mutant for every base of the reference, and not true of the chemistry. A deletion is
// the EASIER target -- an oligo spanning the junction has no perfect match anywhere on the
// reference copy, where a substitution gives it a single mismatch -- so the refusal turned
// away the designs most likely to work, and a tiling walk off the reference was what got
// drawn instead: 215 oligos across a GT>C, not one of them discriminating.
//
// Walked rather than spliced, GT>C wrote the C over the G and left the T standing: a window
// that is neither copy, and an oligo built on it matches nothing in the patient. These pin
// the splice, and the two maps that let an oligo spanning a junction be put back on the track
// -- after a deletion it covers more track bases than it has, and after an insertion some of
// its bases sit at no track position at all.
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
    const MW = await load('baja/bio/mutant-window.js');

    // A real stretch of SPTLC2 plus strand, with a GT at a known offset to delete into a C.
    const PLUS = 'CTACTTGGGAGGCTGAGGGAGGAGAGTTGCTTGAATCTGGGAAGTGGAGGCTGCAGTAAGCC';
    const LO = 1000;
    const baseAt = (x) => PLUS[x - LO] || 'N';

    console.log('a substitution behaves exactly as it did');
    {
        const vX = LO + 20;                       // a G
        ok(baseAt(vX) === 'G', 'the fixture reads what the test thinks it does');
        const w = MW.build({ lo: LO, hi: LO + PLUS.length - 1, vX: vX, ref: 'G', alt: 'A',
                             minus: false, orient: 'plus', baseAt: baseAt });
        ok(w.kind === 'snp', 'it is called a substitution');
        ok(w.mutTrack.length === PLUS.length, 'the window keeps its length');
        ok(w.mutTrack[vX - LO] === 'A', 'with the alternate written in');
        ok(w.mutTrack.slice(0, vX - LO) === PLUS.slice(0, vX - LO), 'and nothing before it moved');
        ok(w.mutTrack.slice(vX - LO + 1) === PLUS.slice(vX - LO + 1), 'and nothing after it moved');
        ok(w.mutXs[vX - LO] === vX, 'the map is the identity on a substitution');
        ok(w.viStart === w.wviStart && w.viEnd === w.wviEnd, 'and both spans agree');
    }

    console.log('the case that was refused: GT>C');
    {
        // THE BUG, SPELLED OUT. Two reference bases become one, so every base after the
        // variant moves up by one and the window is a base shorter.
        const vX = LO + 16;
        ok(PLUS.slice(vX - LO, vX - LO + 2) === 'GG', 'the fixture reads GG where the test deletes');
        const w = MW.build({ lo: LO, hi: LO + PLUS.length - 1, vX: vX, ref: 'GG', alt: 'C',
                             minus: false, orient: 'plus', baseAt: baseAt });
        ok(w.kind === 'del', 'it is called a deletion');
        ok(w.mutTrack.length === PLUS.length - 1, 'the window is one base shorter: ' + w.mutTrack.length);
        const want = PLUS.slice(0, vX - LO) + 'C' + PLUS.slice(vX - LO + 2);
        ok(w.mutTrack === want, 'and reads as the spliced mutant');
        // What the old walk produced, which is the thing to never produce again: the C over
        // the first base and the second one left standing.
        const walked = PLUS.slice(0, vX - LO) + 'C' + PLUS.slice(vX - LO + 1);
        ok(w.mutTrack !== walked, 'not the C written over the G with the second base left standing');
        ok(w.refLen === 2 && w.altLen === 1, 'the two allele lengths are carried');
    }

    console.log('and the maps put an oligo spanning that junction back on the track');
    {
        const vX = LO + 16;
        const w = MW.build({ lo: LO, hi: LO + PLUS.length - 1, vX: vX, ref: 'GG', alt: 'C',
                             minus: false, orient: 'plus', baseAt: baseAt });
        // A 20-mer whose window starts 8 bases before the junction.
        const off = (vX - LO) - 8, len = 20;
        const spanX = w.mutXs.slice(off, off + len).filter((x) => x != null);
        const xi = Math.min.apply(null, spanX), xf = Math.max.apply(null, spanX);
        ok(xf - xi + 1 === len + 1,
           'a 20-mer across a one-base deletion covers 21 bases of reference: ' + (xf - xi + 1));
        ok(w.mutXs[w.viStart] === vX, 'the changed base maps to the variant position');
        // Every base of the oligo before the junction still maps to its own position, so the
        // oligo is not slid along the track by the splice.
        ok(w.mutXs[off] === xi, 'the first base of the oligo is where the span starts');
        // Monotonic: a map that went backwards would place the oligo across itself.
        let mono = true;
        for (let i = 1; i < w.mutXs.length; i++) if (w.mutXs[i] < w.mutXs[i - 1]) mono = false;
        ok(mono, 'and the map never goes backwards');
    }

    console.log('an insertion is the other way round');
    {
        const vX = LO + 16;
        const w = MW.build({ lo: LO, hi: LO + PLUS.length - 1, vX: vX, ref: 'G', alt: 'GTTT',
                             minus: false, orient: 'plus', baseAt: baseAt });
        ok(w.kind === 'ins', 'it is called an insertion');
        ok(w.mutTrack.length === PLUS.length + 3, 'the window is three bases longer');
        ok(w.mutTrack.slice(vX - LO, vX - LO + 4) === 'GTTT', 'with the allele spliced in whole');
        // The inserted bases came from no track position, so they take the position of the
        // last reference base the allele covers. A null there would shorten the span of every
        // oligo that contains them.
        ok(w.mutXs.slice(vX - LO, vX - LO + 4).every((x) => x === vX),
           'the inserted bases pin to the variant position');
        const off = (vX - LO) - 8, len = 20;
        const spanX = w.mutXs.slice(off, off + len).filter((x) => x != null);
        ok(Math.max.apply(null, spanX) - Math.min.apply(null, spanX) + 1 === len - 3,
           'so a 20-mer across it covers 17 bases of reference');
    }

    console.log('on a minus-strand gene the windows come back in transcript order');
    {
        // SPTLC2 is strand -1 and the loader stores the plus slice, which is the case the rest
        // of today went into. The transcript is the reverse complement of the track text, and
        // the spans flip with it.
        const vX = LO + 16;
        const w = MW.build({ lo: LO, hi: LO + PLUS.length - 1, vX: vX, ref: 'GG', alt: 'C',
                             minus: true, orient: 'plus', baseAt: baseAt });
        ok(w.mut === rc(w.mutTrack), 'the transcript reading is the reverse complement of the track one');
        ok(w.mutXs[0] === w.mutTrackX[w.mutTrackX.length - 1], 'and the map is reversed with it');
        ok(w.mut[w.viStart] === C['C'], 'the change sits where the flipped span says it does');
        // The reference span is two bases wide and the mutant span one, at different offsets.
        ok((w.wviEnd - w.wviStart + 1) === 2 && (w.viEnd - w.viStart + 1) === 1,
           'the two spans are the two allele lengths: '
           + (w.wviEnd - w.wviStart + 1) + ' and ' + (w.viEnd - w.viStart + 1));
    }
    {
        // A coding-orientation track stores the coding bases by ascending x, so the transcript
        // is the reverse WITHOUT complementing.
        const w = MW.build({ lo: LO, hi: LO + PLUS.length - 1, vX: LO + 16, ref: 'GG', alt: 'C',
                             minus: true, orient: 'coding', baseAt: baseAt });
        ok(w.mut === w.mutTrack.split('').reverse().join(''),
           'a coding-orientation track reverses without complementing');
    }

    console.log('and it refuses rather than building a window that is not the sequence');
    ok(MW.build({ lo: LO, hi: LO + 10, vX: LO + 9, ref: 'GGGG', alt: 'C', baseAt: baseAt }) === null,
       'an allele running off the end of the window');
    ok(MW.build({ lo: LO, hi: LO + 10, vX: LO + 2, ref: 'G', alt: '', baseAt: baseAt }) === null,
       'an empty alternate allele');
    ok(MW.build({ lo: LO, hi: LO + 10, vX: LO + 2, ref: 'G', alt: 'N', baseAt: baseAt }) === null,
       'an allele that is not bases');
    ok(MW.build({ lo: LO, hi: LO - 5, vX: LO, ref: 'G', alt: 'A', baseAt: baseAt }) === null,
       'and a window with no width');

    // ---- THE DESIGNER USES IT, AND NO LONGER TURNS THESE AWAY --------------------------
    const d = fs.readFileSync('baja/manchester/menu/allele-selective-design.js', 'utf8');
    console.log('the designer accepts them now');
    ok(/const isDesignable = /.test(d), 'it has a test that does not require equal lengths');
    ok(!/is an insertion\/deletion\. Allele-selective design here covers substitutions/.test(d),
       'and the old refusal is gone');
    ok(/isDesignable\(s\)\) out\.push/.test(d), 'the pool of designable variants includes them');
    ok(/if \(!isDesignable\(hit\)\)/.test(d), 'and so does the click path');
    // A NEIGHBOURING variant is still substitutions only, for a different reason: it is written
    // in by position, and a second length change would move the bases of the first.
    ok(/x >= lo && x <= hi && isSub\(v\)/.test(d), 'while neighbouring variants stay substitutions');

    ok(/exec\('baja\/bio\/mutant-window\.js'\)/.test(d), 'it builds the window through the module');
    ok(/const vEnd = vX \+ storedRef\.length - 1;/.test(d),
       'and the span the variant covers on the track is the REFERENCE length, not the alternate');
    ok(/wt_start: wviStart, wt_end: wviEnd \+ 1/.test(d), 'both spans go to the designer');
    ok(/type: __win\.kind/.test(d), 'with the kind of change named');
    ok(/mutXs\.slice\(c\.offset, c\.offset \+ c\.length\)/.test(d),
       'the candidate span is read through the map');
    ok(!/mutTrack\.slice\(xi - lo, xf - lo \+ 1\)/.test(d),
       'and the target is no longer re-sliced out of the window by coordinate');
    ok(/__spansJunction/.test(d), 'a compound whose length is not its footprint says so');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
