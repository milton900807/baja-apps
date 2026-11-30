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

        const hits = [], unmatched = [];
        for (const o of list) {
            const probe = dna(o.bases);
            const anti = rc(probe);
            let found = 0;
            for (const t of tracks) {
                const seq = dna(t.sequence);
                const txi = +t.xi || 0;
                // ANTISENSE FIRST, because that is what an ASO is, and a design that matches
                // both ways round is worth seeing as both rather than as whichever was
                // searched first.
                for (const [needle, orientation] of [[anti, 'antisense'], [probe, 'sense']]) {
                    let from = 0;
                    for (;;) {
                        const at = seq.indexOf(needle, from);
                        if (at < 0) break;
                        hits.push({
                            oligo: o, bases: o.bases, length: o.length,
                            track: t, trackName: t.name || '(unnamed)',
                            start: txi + at, end: txi + at + needle.length - 1,
                            orientation: orientation, exact: true
                        });
                        found++;
                        from = at + 1;
                    }
                }
            }
            if (!found) unmatched.push(o);
        }

        const anti = hits.filter((h) => h.orientation === 'antisense').length;
        const sense = hits.length - anti;
        return {
            ok: true, hits: hits, unmatched: unmatched, tracks: tracks.length,
            note: hits.length
                ? (hits.length + ' exact placement' + (hits.length === 1 ? '' : 's') + ' across '
                    + tracks.length + ' track' + (tracks.length === 1 ? '' : 's') + ': '
                    + anti + ' antisense' + (sense ? (' and ' + sense + ' sense') : '')
                    + '. An ASO binds as the reverse complement, so antisense is the expected '
                    + 'orientation; a sense hit is a control, a sense strand or a design error. '
                    + (unmatched.length ? (unmatched.length + ' oligo'
                        + (unmatched.length === 1 ? '' : 's') + ' matched nothing exactly and '
                        + 'are listed with their sequences rather than dropped.') : ''))
                : ('None of the ' + list.length + ' oligos matches any open track exactly, in '
                    + 'either orientation. Only exact matches are reported: a 20-mer allowed a '
                    + 'couple of mismatches lands on a transcript by chance often enough that '
                    + 'the hits stop meaning anything.')
        };
    })();
}
