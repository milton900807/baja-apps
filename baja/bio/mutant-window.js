function () {

    // THE MUTANT COPY OF A WINDOW, AND WHERE EVERY BASE OF IT CAME FROM.
    //
    //   const MW = await exec('baja/bio/mutant-window.js');
    //   const w = MW.build({ lo, hi, vX, ref, alt, minus, orient, baseAt, neighbourAt });
    //   w.mutTrack   the mutant window in the TRACK frame, ascending x
    //   w.mutTrackX  the track x each of those bases came from
    //   w.mut        the same window in TRANSCRIPT order, 5' to 3'
    //   w.mutXs      the track x each of THOSE bases came from
    //   w.viStart/viEnd    where the change sits in mut
    //   w.wviStart/wviEnd  where it sits in the reference window, which is not the same span
    //   w.kind       snp | del | ins
    //
    // SPLICED, NOT WALKED. Built position by position -- one base of the mutant for every
    // base of the reference -- this is only the same thing when the two alleles are the same
    // length. For GT>C it wrote the C over the G and left the T standing, giving a window
    // that is neither copy, and an oligo designed on it matches nothing in the patient. So
    // the reference bases the allele covers are replaced by the alternate, however many of
    // each there are, and everything after the variant moves.
    //
    // WHICH MEANS THE INDEX IS NO LONGER THE POSITION, and that is why the maps exist. After
    // a deletion an oligo covers more track bases than it has; after an insertion some of its
    // bases sit at no track position at all. Anything that has to put the oligo back on the
    // track reads the map rather than counting from the start of the window, which is the
    // assumption that made length-changing variants undesignable in the first place.
    return {

        kindOf(ref, alt) {
            const r = ('' + (ref || '')), a = ('' + (alt || ''));
            if (r.length === a.length) return 'snp';
            return (a.length < r.length) ? 'del' : 'ins';
        },

        build(o) {
            const opt = o || {};
            const lo = Math.round(+opt.lo), hi = Math.round(+opt.hi), vX = Math.round(+opt.vX);
            const ref = ('' + (opt.ref || '')).toUpperCase();
            const alt = ('' + (opt.alt || '')).toUpperCase();
            const minus = !!opt.minus;
            const orient = opt.orient || 'plus';
            const baseAt = (typeof opt.baseAt === 'function') ? opt.baseAt : (() => 'N');
            // A neighbouring phased substitution, if the caller tracks any. Same-length only,
            // which is the caller's business: a second length-changing variant in one window
            // would move the bases of the first and there would be two shifts to reconcile.
            const neighbourAt = (typeof opt.neighbourAt === 'function') ? opt.neighbourAt : (() => null);

            if (!isFinite(lo) || !isFinite(hi) || !isFinite(vX) || hi < lo) return null;
            if (!/^[ACGT]+$/.test(ref) || !/^[ACGT]+$/.test(alt)) return null;
            if (vX < lo || (vX + ref.length - 1) > hi) return null;   // the allele must fit the window

            const COMPL = { A: 'T', C: 'G', G: 'C', T: 'A', N: 'N' };
            const refLen = ref.length, altLen = alt.length;

            let mutTrack = '';
            const mutTrackX = [];
            for (let x = lo; x <= hi; x++) {
                if (x === vX) {
                    for (let k = 0; k < altLen; k++) {
                        mutTrack += alt[k];
                        // A base the variant INSERTED came from no track x of its own, so it
                        // takes the position of the last reference base the allele covers.
                        // That is what lets an oligo spanning the junction be given a span on
                        // the track at all, and it is why these are pinned rather than left
                        // null: a null here would shorten the span of every such oligo.
                        mutTrackX.push(vX + Math.min(k, refLen - 1));
                    }
                    x += refLen - 1;            // the reference bases it replaced are consumed
                    continue;
                }
                mutTrack += (neighbourAt(x) || baseAt(x));
                mutTrackX.push(x);
            }

            // TRANSCRIPT ORDER, walked over the mutant itself rather than over the track
            // positions, because after a length change there is no longer one mutant base per
            // position to walk.
            const idx = [];
            for (let i = 0; i < mutTrack.length; i++) idx.push(i);
            if (minus) idx.reverse();
            const mut = idx.map((i) => {
                const b = mutTrack[i] || 'N';
                return (minus && orient === 'plus') ? (COMPL[b] || 'N') : b;
            }).join('');
            const mutXs = idx.map((i) => mutTrackX[i]);

            // TWO SPANS, NOT ONE. The change covers altLen bases of the mutant and refLen of
            // the reference, and they are at different offsets once the lengths differ. One
            // span used for both is what made a delins look like a substitution of its first
            // base.
            const wtLen = hi - lo + 1;
            const tx = (i, len) => (minus ? (len - 1 - i) : i);
            const span = (a, b) => [Math.min(a, b), Math.max(a, b)];
            const mStart = mutTrackX.indexOf(vX);
            const [viStart, viEnd] = span(tx(mStart, mutTrack.length), tx(mStart + altLen - 1, mutTrack.length));
            const [wviStart, wviEnd] = span(tx(vX - lo, wtLen), tx(vX - lo + refLen - 1, wtLen));

            return {
                mutTrack: mutTrack, mutTrackX: mutTrackX, mut: mut, mutXs: mutXs,
                viStart: viStart, viEnd: viEnd, wviStart: wviStart, wviEnd: wviEnd,
                kind: this.kindOf(ref, alt), refLen: refLen, altLen: altLen
            };
        }
    };
}
