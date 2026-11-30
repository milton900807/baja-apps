function (graph, oligos, opts) {

    // WHERE DO THESE OLIGOS SIT ON THE TRACKS ALREADY OPEN.
    //   const r = await exec('baja/chem/map-oligos-to-tracks.js', graph, parsed.oligos, {});
    //
    // AN ASO IS ANTISENSE, which is the whole of the geometry. A gapmer designed against a
    // transcript is the REVERSE COMPLEMENT of the stretch it binds, so searching a track's
    // sequence for the oligo as written finds nothing for a correctly designed oligo, and
    // reporting "no match" for ninety-six good oligos would look like a result. Both
    // orientations are searched, every hit says which one it was, and a SENSE hit is
    // flagged rather than quietly reported like the other kind: an oligo matching the
    // transcript as written is either a control, a sense strand, or a design error, and
    // which of those is worth knowing.
    //
    // EXACT MATCHES ONLY, and that is a decision rather than a shortcut. A 20-mer allowed
    // two mismatches hits a 2 kb transcript by chance often enough that a list of hits
    // stops meaning anything, and an oligo placed at a chance site looks exactly like one
    // placed at its target. An oligo that does not match exactly is reported as unmatched
    // WITH its sequence, so it can be looked at rather than disappearing.
    //
    // EVERY TRACK IS SEARCHED, not just the selected one. The point of pasting a synthesis
    // quote over a board is to find out which of the open transcripts each oligo was
    // designed against, and that question has no answer if only one track is read.
    //
    // Resolves { ok, hits: [{ oligo, track, trackName, start, end, orientation, exact }],
    //            unmatched: [oligo], tracks: n, note }

    return (async () => {
        const O = opts || {};
        const list = (oligos || []).filter((o) => o && o.bases && o.bases.length >= 6);
        if (!list.length) return { ok: false, reason: 'There are no oligo sequences to map.', hits: [] };

        const tracks = ((graph && graph.track) || []).filter((t) => t && t.sequence);
        if (!tracks.length) {
            return { ok: false, hits: [], unmatched: list,
                reason: 'No track on the canvas carries a sequence, so there is nothing to '
                    + 'map these ' + list.length + ' oligo'
                    + (list.length === 1 ? '' : 's') + ' against. Load the transcript first '
                    + 'and paste again.' };
        }

        const COMP = { A: 'T', T: 'A', C: 'G', G: 'C', U: 'A', N: 'N' };
        const rc = (s) => {
            let out = '';
            for (let i = s.length - 1; i >= 0; i--) out += (COMP[s[i]] || 'N');
            return out;
        };
        // U and T are the same base to a search over a DNA track: an oligo written with U
        // would otherwise miss every time.
        const dna = (s) => ('' + s).toUpperCase().replace(/U/g, 'T');

        // ---- MISMATCHES, WHEN ASKED FOR AND NOT BEFORE ---------------------------------
        //
        // Exact is the default and the reason is in the header above. A caller that asks
        // for mismatches is answering the question "is this oligo anywhere NEAR this
        // transcript", which is a different question from "where does it bind", and the
        // result says which was asked.
        //
        // SEED AND EXTEND, because the obvious scan is not affordable. Sliding a 20-mer
        // along a 64 kb track is a million comparisons per oligo per orientation, and a
        // quote holds a hundred and sixty-nine of them. By the pigeonhole principle an
        // alignment with at most k mismatches must contain one of k+1 equal pieces of the
        // probe matched EXACTLY, so the track is indexed once by piece-length substrings
        // and only the positions a piece lands at are ever verified.
        //
        // MISMATCHES, NOT EDIT DISTANCE. An insertion or a deletion would shift the whole
        // alignment and is a different kind of claim about a synthetic oligo, which is made
        // to a length. Substitutions are what "one off" means here, and saying so is better
        // than implying indels were searched for.
        const MM = Math.max(0, Math.min(3, Math.round(+O.mismatches || 0)));
        const indexOfSeq = (seq, k) => {
            const ix = new Map();
            for (let i = 0; i + k <= seq.length; i++) {
                const key = seq.substr(i, k);
                let a = ix.get(key);
                if (!a) { a = []; ix.set(key, a); }
                a.push(i);
            }
            return ix;
        };
        const mismatchesAt = (seq, at, needle, cap) => {
            let n = 0;
            for (let i = 0; i < needle.length; i++) {
                if (seq.charCodeAt(at + i) !== needle.charCodeAt(i)) { n++; if (n > cap) return -1; }
            }
            return n;
        };
        // ONE IMPLEMENTATION OF THE SEARCH, with the index handed in. The first version of
        // this had the seed-and-extend written twice -- once here and once inlined in the
        // loop below -- which is two answers to where an oligo sits, and the one that drifts
        // is found by a compound placed somewhere plausible.
        const findWithin = (seq, needle, cap, ix, k) => {
            const out = [];
            if (cap <= 0) {
                let from = 0;
                for (;;) {
                    const at = seq.indexOf(needle, from);
                    if (at < 0) break;
                    out.push({ at: at, mm: 0 });
                    from = at + 1;
                }
                return out;
            }
            if (!ix) {
                // Too short to seed usefully: a piece of three bases lands everywhere, and
                // the plain scan is cheap at this length anyway.
                for (let at = 0; at + needle.length <= seq.length; at++) {
                    const mm = mismatchesAt(seq, at, needle, cap);
                    if (mm >= 0) out.push({ at: at, mm: mm });
                }
                return out;
            }
            const seen = new Set();
            for (let p = 0; p <= cap; p++) {
                const off = p * k;
                const starts = ix.get(needle.substr(off, k));
                if (!starts) continue;
                for (const sAt of starts) {
                    const at = sAt - off;
                    if (at < 0 || at + needle.length > seq.length) continue;
                    if (seen.has(at)) continue;
                    seen.add(at);
                    const mm = mismatchesAt(seq, at, needle, cap);
                    if (mm >= 0) out.push({ at: at, mm: mm });
                }
            }
            out.sort((a, b) => (a.mm - b.mm) || (a.at - b.at));
            return out;
        };

        const hits = [], unmatched = [];
        // The index is built once per track per piece length, not once per oligo: a hundred
        // and sixty-nine probes against one transcript would otherwise rebuild it that many
        // times.
        const ixCache = new Map();
        for (const o of list) {
            const probe = dna(o.bases);
            const anti = rc(probe);
            let found = 0;
            for (const t of tracks) {
                const seq = dna(t.sequence);
                const txi = +t.xi || 0;
                // The piece length follows from the probe and the tolerance; built once per
                // track per length, not once per oligo, or a hundred and sixty-nine probes
                // against one transcript would rebuild it that many times.
                const k = (MM > 0) ? Math.floor(probe.length / (MM + 1)) : 0;
                let ix = null;
                if (k >= 4) {
                    const ck = (t.name || '') + '|' + k;
                    if (!ixCache.has(ck)) ixCache.set(ck, indexOfSeq(seq, k));
                    ix = ixCache.get(ck);
                }
                // ANTISENSE FIRST, because that is what an ASO is, and a design that matches
                // both ways round is worth seeing as both rather than as whichever was
                // searched first.
                for (const [needle, orientation] of [[anti, 'antisense'], [probe, 'sense']]) {
                    for (const f of findWithin(seq, needle, MM, ix, k)) {
                        hits.push({
                            oligo: o, bases: o.bases, length: o.length,
                            track: t, trackName: t.name || '(unnamed)',
                            start: txi + f.at, end: txi + f.at + needle.length - 1,
                            orientation: orientation, exact: f.mm === 0, mismatches: f.mm
                        });
                        found++;
                    }
                }
            }
            if (!found) unmatched.push(o);
        }

        const anti = hits.filter((h) => h.orientation === 'antisense').length;
        const sense = hits.length - anti;

        // WHAT A LOOSER MATCH COSTS, COUNTED RATHER THAN WARNED ABOUT. Allowing mismatches
        // is where chance hits come from, and "be careful" is not a number. For a probe of
        // length L against n bases, the chance of a given position matching within k
        // substitutions is sum over j<=k of C(L,j) * 3^j / 4^L, and there are about 2n
        // positions once both orientations are searched. That is an estimate on a uniform
        // base composition, which a transcript is not, so it is given as an order of
        // magnitude and said to be one.
        const chanceFor = (L, n, k) => {
            if (!(L > 0) || !(n > 0)) return 0;
            let p = 0, c = 1;
            for (let j = 0; j <= k; j++) {
                if (j > 0) c = c * (L - j + 1) / j;
                p += c * Math.pow(3, j) / Math.pow(4, L);
            }
            return p * 2 * n;
        };
        let bases = 0;
        for (const t of tracks) bases += ('' + (t.sequence || '')).length;
        const meanLen = list.reduce((a, o) => a + o.bases.length, 0) / list.length;
        const expected = chanceFor(Math.round(meanLen), bases, MM) * list.length;
        const chanceNote = (MM > 0)
            ? (' Searched within ' + MM + ' substitution' + (MM === 1 ? '' : 's') + ', not edit '
                + 'distance: an insertion or a deletion would shift the whole alignment and is '
                + 'a different claim about an oligo made to a length. Across '
                + list.length + ' probes and ' + bases.toLocaleString() + ' bases, roughly '
                + (expected < 0.05 ? 'under 0.1' : expected.toFixed(expected < 1 ? 2 : 1))
                + ' hit' + (expected >= 1.95 ? 's are' : ' is') + ' expected by chance alone, '
                + 'on a uniform base composition a transcript does not have, so treat it as an '
                + 'order of magnitude rather than a count.')
            : '';
        return {
            ok: true, hits: hits, unmatched: unmatched, tracks: tracks.length,
            mismatches: MM,
            // SIGNIFICANT FIGURES, NOT DECIMAL PLACES. An exact 18-mer on a 50 kb track
            // expects about 1.4e-6 chance hits, and three decimals reports that as 0 --
            // which reads as "none, ever" rather than "vanishingly few", and makes the
            // climb from exact to three substitutions invisible at the bottom end.
            expected_by_chance: +expected.toPrecision(3),
            note: hits.length
                ? (hits.length + ' exact placement' + (hits.length === 1 ? '' : 's') + ' across '
                    + tracks.length + ' track' + (tracks.length === 1 ? '' : 's') + ': '
                    + anti + ' antisense' + (sense ? (' and ' + sense + ' sense') : '')
                    + '. An ASO binds as the reverse complement, so antisense is the expected '
                    + 'orientation; a sense hit is a control, a sense strand or a design error. '
                    + (unmatched.length ? (unmatched.length + ' oligo'
                        + (unmatched.length === 1 ? '' : 's') + ' matched nothing'
                        + (MM ? '' : ' exactly') + ' and '
                        + 'are listed with their sequences rather than dropped.') : '')
                    + chanceNote)
                : ('None of the ' + list.length + ' oligos matches any open track'
                    + (MM ? (' within ' + MM + ' substitution' + (MM === 1 ? '' : 's')) : ' exactly')
                    + ', in either orientation.'
                    + (MM ? '' : ' Only exact matches are reported: a 20-mer allowed a couple of '
                        + 'mismatches lands on a transcript by chance often enough that the hits '
                        + 'stop meaning anything.')
                    + chanceNote)
        };
    })();
}
