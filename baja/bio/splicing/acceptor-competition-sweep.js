function (track, exons, opts) {

    // THE SAME QUESTION ASKED OF MANY EXONS AT ONCE.
    //   exec('baja/bio/splicing/acceptor-competition-sweep.js', track, exons, { window: 300 })
    //
    // One exon at a time answers "is THIS acceptor contested". Across a transcript the
    // question changes into the one worth asking first: WHICH of these exons is the
    // contested one. That is a ranking, and a ranking needs every exon measured the same
    // way, which is what this is for.
    //
    // ONE MODEL CALL FOR THE WHOLE TRACK. sites-profile.js scores a track's positions and
    // takes real time to do it; running acceptor-competition.js twenty times would ask for
    // the same scores twenty times. The profile is fetched once here and handed down, so a
    // sweep of twenty exons costs one model call and twenty cheap window reads -- and,
    // more importantly, every exon is ranked against the same numbers. Two exons scored in
    // separate calls could in principle be compared against different answers.
    //
    // EVERY EXON THAT CANNOT BE MEASURED SAYS WHY, and stays in the result. A sweep that
    // silently returned fifteen rows for an eighteen-exon transcript would read as a
    // complete answer; the first exon has no acceptor at all, and that is a fact about it
    // rather than a gap.
    //
    // SITE STRENGTH, NOT PSI, as everywhere else this model is read.

    return (async () => {
        const O = opts || {};
        const W = Math.max(10, Math.round(+O.window || 300));
        const list = (exons || []).filter(Boolean);
        if (!track) return { ok: false, reason: 'There is no track to sweep.', rows: [] };
        if (!list.length) {
            return { ok: false, reason: 'No exon was given to sweep over.', rows: [] };
        }

        // Fetched once, then handed to every exon. A failure here is a failure of the whole
        // sweep and is reported as the model's own refusal rather than as twenty identical
        // per-exon errors.
        let profile = O.profile || null;
        if (!profile) {
            const P = await exec('baja/bio/splicing/sites-profile.js', track, {});
            if (!P || !P.ok) {
                return { ok: false, rows: [],
                    reason: (P && P.reason) || 'The splice site model returned nothing for '
                        + (track.name || 'this track') + '.' };
            }
            profile = { acceptor: P.acceptor, donor: P.donor };
        }

        const rows = [], skipped = [];
        for (const ex of list) {
            let r = null;
            try {
                r = await exec('baja/bio/splicing/acceptor-competition.js', track, ex,
                    { window: W, top: 8, profile: profile });
            } catch (e) { r = { ok: false, reason: ('' + (e && e.message ? e.message : e)) }; }
            const name = (ex && ex.name) || ('exon at ' + Math.min(+ex.xi, +ex.xf));
            if (!r || !r.ok) { skipped.push({ exon: name, reason: (r && r.reason) || 'could not be measured' }); continue; }
            const mine = r.authentic || {};
            const rv = r.rival || null;
            rows.push({
                exon: name, annotation: ex, result: r,
                acceptor: (mine.score == null ? null : mine.score),
                rank: mine.rank || null, outOf: r.outOf,
                rival: rv ? rv.score : null,
                rival_distance: rv ? rv.distance : null,
                rival_shift: rv ? rv.shift : null,
                rival_in_frame: rv ? !!rv.inFrame : null,
                margin: r.margin, verdict: r.verdict,
                // CONTESTED IS A DEFINITION AND IT IS WRITTEN DOWN. A rival that reaches
                // within 0.05 of the acceptor, or beats it. Sorting on margin alone would
                // put a 0.08-against-0.02 exon -- two weak sites, neither of them a splice
                // site -- above a 0.99-against-0.96, which is the one that moves.
                contested: !!(rv && mine.score != null && rv.score >= 0.5
                    && rv.score >= mine.score - 0.05)
            });
        }

        if (!rows.length) {
            return { ok: false, rows: [], skipped: skipped,
                reason: 'None of the ' + list.length + ' exon' + (list.length === 1 ? '' : 's')
                    + ' could be measured' + (skipped.length ? (': ' + skipped[0].reason) : '.') };
        }

        // Contested first, then by how little separates the acceptor from its rival. An
        // exon with no rival at all sorts last, which is where it belongs on this question.
        rows.sort((a, b) => {
            if (a.contested !== b.contested) return a.contested ? -1 : 1;
            const am = (a.margin == null) ? Infinity : a.margin;
            const bm = (b.margin == null) ? Infinity : b.margin;
            return am - bm;
        });

        const nC = rows.filter((x) => x.contested).length;
        const headline = nC
            ? (nC + ' of ' + rows.length + ' exon' + (rows.length === 1 ? '' : 's')
                + ' have a competing acceptor within ' + W.toLocaleString()
                + ' bases that is as strong as their own, or stronger.')
            : ('None of the ' + rows.length + ' exon' + (rows.length === 1 ? '' : 's')
                + ' measured has a competing acceptor within ' + W.toLocaleString()
                + ' bases that reaches its own.');

        return {
            ok: true, track: (track.name || ''), window: W,
            rows: rows, skipped: skipped, contested: nC, measured: rows.length, asked: list.length,
            headline: headline,
            scale: '3′ splice-site strength from the site model, not PSI',
            note: 'Contested means a site within the window scoring at least 0.5 and within '
                + '0.05 of the exon’s own acceptor, or above it. These are SITE STRENGTHS '
                + 'and not PSI: the model scores how much a position looks like a 3′ '
                + 'splice site, not what fraction of transcripts used it. Every exon here was '
                + 'scored against the same profile, fetched once for the whole track.'
        };
    })();
}
