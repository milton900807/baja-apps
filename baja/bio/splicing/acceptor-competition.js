function (track, exon, opts) {

    // WHAT ELSE COULD BE THE ACCEPTOR, WITHIN A WINDOW OF THE ONE THAT IS.
    //   const r = await exec('baja/bio/splicing/acceptor-competition.js', track, exon,
    //                        { window: 300 });
    //
    // An exon's 3' splice site is not chosen in isolation. The spliceosome commits to a
    // branch point and a polypyrimidine tract and then takes an acceptor, and every other
    // acceptor-strength position in the neighbourhood is a candidate for that choice. What
    // decides whether a site is safe is therefore not its own score but its score AGAINST
    // ITS NEIGHBOURS: a 0.4 acceptor with nothing above 0.1 near it is used every time, and
    // a 0.8 acceptor sitting 30 bases from a 0.9 is a site that shifts.
    //
    // THE AUTHENTIC ACCEPTOR IS IN THE LIST. baja/bio/splicing/acceptor-candidates.js
    // deliberately excludes annotated acceptors, because they score near 1.0 and would fill
    // every top ten with sites the transcript already uses. That is right for finding
    // cryptic sites and wrong here: competition is measured against the incumbent, so the
    // incumbent has to be ranked alongside the rest or there is no margin to report.
    //
    // UP AND DOWNSTREAM, AND THEY MEAN DIFFERENT THINGS. An acceptor upstream of this one,
    // further into the intron, would EXTEND the exon at its 5' end. One downstream, inside
    // the exon, would TRUNCATE it -- which is AG scanning's outcome, and
    // baja/bio/splicing/ag-scan.js is the file that works out the protein consequence of
    // that. Both are reported with the direction named, because "a competing acceptor" with
    // no direction is half an answer.
    //
    // IT IS SITE STRENGTH, NOT PSI, and this module says so wherever it reports a number.
    // The site model scores how much a position looks like a 3' splice site. PSI is the
    // fraction of transcripts that actually used it, which is a different quantity measured
    // a different way: a strong competitor is a reason to expect competition, not a
    // statement about how much of the mRNA takes it. Calling a site score a PSI would make
    // every number here sound like a measurement of an outcome.
    //
    // TWO DENOMINATORS, BOTH STATED. A rank inside the window answers "what competes with
    // this exon's acceptor"; a rank across the whole track answers "is this a strong site at
    // all". The first can make an unremarkable site look dominant and the second can bury a
    // close local rival, so neither is reported alone.
    //
    // Resolves:
    //   { ok, reason?, plus, window, anchor, exon: {lo, hi, no},
    //     authentic: { x, score, rank, percentile_window, percentile_track, reads, intact },
    //     rows: [{ x, score, rank, percentile_window, percentile_track, side, where,
    //              distance, shift, inFrame, isAuthentic }],
    //     rival, margin, verdict, headline, lines[], scale, note }

    return (async () => {
        const O = opts || {};
        const W = Math.max(10, Math.round(+O.window || 300));
        const TOP = (O.top != null) ? Math.round(+O.top) : 12;
        const EDGE = (O.edge != null) ? Math.round(+O.edge) : 2;
        const no = (why) => ({ ok: false, reason: why, rows: [] });

        if (!track) return no('There is no track to measure on.');
        if (!exon) return no('There is no exon to measure from.');

        // ---- WHERE THE ACCEPTOR IS: asked of the file that already decides -----------------
        // ag-scan.js works out the strand from the annotations, the exon's 5' end in
        // transcript order, and the AG two bases before it. Computing that again here is how
        // two features come to disagree about which base is the acceptor, and the one that
        // is wrong is found by a number rather than by a failure. Its refusals are the right
        // refusals for this too: the first exon has no acceptor to compete for.
        let scan = null;
        try { scan = await exec('baja/bio/splicing/ag-scan.js', track, exon, { window: 1, max: 1 }); }
        catch (e) { return no('The acceptor of this exon could not be located: '
            + (e && e.message ? e.message : e)); }
        if (!scan || !scan.ok) {
            return no((scan && scan.reason) || 'The acceptor of this exon could not be located.');
        }
        const plus = !!scan.plus;
        const auth = scan.authentic || {};
        const ag = auth.ag || [];
        const anchor = +ag[0];
        if (!isFinite(anchor)) return no('This exon’s acceptor has no position on the track.');

        const eLo = Math.min(+exon.xi, +exon.xf), eHi = Math.max(+exon.xi, +exon.xf);
        const exonStart = plus ? eLo : eHi;

        // ---- THE SCORES: from the one file that calls the site model ----------------------
        // sites-profile.js exists because three callers wrote this call out themselves and
        // one of them shifted every argument by one, which the backend reported as "no
        // sequence provided" about a track whose sequence was plainly loaded.
        const P = await exec('baja/bio/splicing/sites-profile.js', track,
            O.profile ? { profile: O.profile } : {});
        if (!P || !P.ok) {
            return no((P && P.reason) || 'The splice site model returned nothing for this track.');
        }
        const all = (P.acceptor || []).filter((p) => p && p[0] != null && p[1] != null
            && isFinite(+p[0]) && isFinite(+p[1]));
        if (!all.length) {
            return no('The site model scored no acceptor positions on '
                + (track.name || 'this track') + ', so there is nothing to compare.');
        }

        // Transcript-order distance from the acceptor: negative upstream (further into the
        // intron), positive downstream (into the exon). Sign is the whole point, so it is
        // taken off the strand rather than from the raw coordinate.
        const dist = (x) => plus ? (x - anchor) : (anchor - x);

        const rows = [];
        for (const p of all) {
            const x = +p[0], s = +p[1];
            const d = dist(x);
            if (Math.abs(d) > W) continue;
            // NEAR THE ANCHOR IS THE SAME SITE, NOT A RIVAL. The model scores positions,
            // and both bases of one AG can be scored, so a window around the acceptor can
            // hold two or three positions that are all the acceptor. Counting the second
            // one as a competitor makes a site a rival to itself and reports a margin of
            // nearly nothing as competition. Which of them IS the site is settled after
            // the sort, below: the best-scoring of them.
            const near = Math.abs(d) <= EDGE;
            // How far the exon's 5' end would move if this site were used instead. Downstream
            // of the acceptor the exon loses bases; upstream it gains them.
            //
            // TWO BASES ON IN TRANSCRIPT ORDER, which is x + 2 on a plus-strand gene and
            // x - 2 on a minus-strand one: the AG is read 5' to 3' along the transcript and
            // the exon begins immediately after the G. Writing x + 2 for both put every
            // minus-strand shift out by four bases -- a number that still looked like a
            // number, and in frame exactly when the truth was not.
            const newStart = plus ? (x + 2) : (x - 2);
            const shift = plus ? (newStart - exonStart) : (exonStart - newStart);
            rows.push({
                x: x, score: +s.toFixed(4), distance: d, near: near, isAuthentic: false,
                side: near ? 'the annotated acceptor'
                    : (d < 0 ? 'upstream, in the intron' : 'downstream'),
                where: (x >= eLo && x <= eHi) ? 'inside the exon' : 'in the intron',
                shift: shift,
                // Three bases are a codon, so whether a shifted 5' end keeps the frame
                // follows from the distance. It says nothing about whether the shift happens.
                inFrame: (Math.abs(shift) % 3 === 0)
            });
        }
        if (!rows.length) {
            return no('No scored acceptor position falls within ' + W.toLocaleString()
                + ' bases of this exon’s acceptor, in either direction. '
                + 'A wider window would look further out.');
        }

        // ---- rank inside the window, and across the whole track --------------------------
        const sortedTrack = all.map((p) => +p[1]).sort((a, b) => b - a);
        const trackPct = (s) => {
            // How many of the track's own scored positions this one beats. The score's
            // absolute value means little; its place among the gene's own positions is the
            // comparison the site model's report supports.
            let lo = 0, hi = sortedTrack.length;
            while (lo < hi) { const mid = (lo + hi) >> 1; if (sortedTrack[mid] > s) lo = mid + 1; else hi = mid; }
            return +(100 * (1 - lo / sortedTrack.length)).toFixed(2);
        };

        rows.sort((a, b) => (b.score - a.score) || (Math.abs(a.distance) - Math.abs(b.distance)));
        // THE SITE IS THE BEST-SCORING POSITION WITHIN EDGE OF THE ANCHOR, and the others
        // that near are the same site read at another base: named as such, and kept out of
        // the rivals so the margin is against something else.
        let claimed = false;
        for (const row of rows) {
            if (!row.near) continue;
            if (!claimed) { row.isAuthentic = true; row.shift = 0; row.inFrame = true; claimed = true; }
            else { row.side = 'the same AG, at the other base'; }
        }
        const n = rows.length;
        for (let i = 0; i < n; i++) {
            rows[i].rank = i + 1;
            rows[i].percentile_window = +(100 * (1 - i / n)).toFixed(2);
            rows[i].outOf = n;
            rows[i].percentile_track = trackPct(rows[i].score);
        }

        const mine = rows.find((r2) => r2.isAuthentic) || null;
        const rivals = rows.filter((r2) => !r2.near);
        const rival = rivals.length ? rivals[0] : null;
        const authentic = mine ? {
            x: mine.x, score: mine.score, rank: mine.rank,
            percentile_window: mine.percentile_window, percentile_track: mine.percentile_track,
            reads: auth.reads, intact: !!auth.intact
        } : {
            // THE INCUMBENT CAN BE MISSING FROM THE MODEL'S OWN LIST, and that is a finding
            // rather than a gap to paper over: a site the model did not score cannot be
            // ranked against the ones it did, and a comparison that quietly left it out
            // would report the top rival as the winner of a contest with one entrant.
            x: anchor, score: null, rank: null, percentile_window: null,
            percentile_track: null, reads: auth.reads, intact: !!auth.intact
        };

        const margin = (mine && rival) ? +(mine.score - rival.score).toFixed(4) : null;

        // THE VERDICT HAS TO SAY WHICH SITE AND HOW FAR, or it is not readable. "Level with
        // a competing site" on a row that also says "rank 1 of 4" looked like a
        // contradiction: rank 1 says it wins and level says it does not, and neither named
        // the site being talked about.
        //
        // AND A MARGIN BETWEEN TWO SATURATED SCORES IS NOT A RANKING. The model crowds its
        // strong sites against 1.0, so a real acceptor at 0.9998 and another at 0.9993 are
        // 0.0005 apart -- a gap the model cannot be read as resolving, on which this used to
        // award a rank and call the matter settled. Two sites up there are two sites up
        // there, and that is the finding: the exon's 5' end is the kind that can move.
        const where = rival ? (Math.abs(rival.distance).toLocaleString() + ' nt '
            + (rival.distance < 0 ? 'upstream' : 'downstream')) : '';
        const bothTop = !!(mine && rival && mine.score >= 0.9 && rival.score >= 0.9);
        const tied = !!(mine && rival && Math.abs(margin) < 0.01);
        const verdict = !mine ? 'the annotated acceptor was not scored'
            : (!rival ? 'nothing else scored nearby'
                : ((bothTop && tied)
                    ? ('two sites at the top of the model\u2019s range, ' + where + ' apart')
                    : (tied ? ('too close to separate from a site ' + where)
                        : (margin > 0.2 ? 'clearly the strongest site in the window'
                            : (margin > 0.05 ? ('ahead of a site ' + where + ', but not by much')
                                : (margin > 0 ? ('barely ahead of a site ' + where)
                                    : ('OUTSCORED by a site ' + where)))))));

        const sgn = (v) => (v > 0 ? '+' : '') + v.toLocaleString();
        const lines = [];
        lines.push('Window: ' + W.toLocaleString() + ' bases either side of the acceptor, '
            + n.toLocaleString() + ' scored position' + (n === 1 ? '' : 's') + ' in it.');
        if (mine) {
            lines.push('The annotated acceptor scores ' + mine.score + ', rank ' + mine.rank
                + ' of ' + n + ' in the window and above ' + mine.percentile_track
                + '% of every acceptor position on this track.');
        } else {
            lines.push('The annotated acceptor is not among the positions the model scored, so '
                + 'it has no score to compare: the ranking below is of the other sites only.');
        }
        if (bothTop && tied) {
            lines.push('Both this acceptor and the site ' + where + ' sit at the top of the '
                + 'model\u2019s range and are ' + Math.abs(margin) + ' apart. That is not a gap '
                + 'the model can be read as resolving, so the ranking between them means '
                + 'nothing: what it says is that there are TWO strong acceptors here, which '
                + 'is the condition for the 5\u2032 end to move.');
        }
        if (rival) {
            lines.push('The strongest other site is ' + rival.score + ', '
                + Math.abs(rival.distance).toLocaleString() + ' bases '
                + (rival.distance < 0 ? 'upstream in the intron' : 'downstream')
                + ' (' + rival.where + ')' + (mine ? (', a margin of ' + sgn(margin)) : '') + '.');
            lines.push('Using it instead would move the exon’s 5′ end by '
                + sgn(rival.shift) + ' bases, '
                + (rival.inFrame ? 'which keeps the reading frame'
                    : 'which shifts the reading frame') + '. '
                + 'baja/bio/splicing/ag-scan.js works out the protein from a downstream shift.');
        }
        if (!auth.intact) {
            lines.push('The two bases before the exon read ' + (auth.reads || '??')
                + ' rather than AG, so this exon’s annotated acceptor is not an intact AG '
                + 'on the sequence loaded.');
        }

        const headline = mine
            ? ('Acceptor ' + mine.score + ', rank ' + mine.rank + ' of ' + n + ' within '
                + W.toLocaleString() + ' bases: ' + verdict + '.')
            : ('The annotated acceptor was not scored; ' + n + ' other site'
                + (n === 1 ? '' : 's') + ' scored within ' + W.toLocaleString() + ' bases.');

        return {
            ok: true, plus: plus, window: W, anchor: anchor,
            exon: { lo: eLo, hi: eHi, no: scan.exonNo || null, name: exon.name || null },
            authentic: authentic, rival: rival, margin: margin, verdict: verdict,
            outOf: n, scored_on_track: all.length,
            rows: (TOP > 0) ? rows.slice(0, TOP) : rows,
            headline: headline, lines: lines,
            scale: '3′ splice-site strength from the site model, not PSI',
            note: 'These are SITE STRENGTHS, not PSI: the model scores how much a position '
                + 'looks like a 3′ splice site, and not what fraction of transcripts used '
                + 'it. A close rival is a reason to expect the site to shift, not a '
                + 'measurement that it does. Ranks are given twice on purpose -- within the '
                + 'window, which is what competes with this exon, and across every acceptor '
                + 'position on this track, which is whether it is a strong site at all.'
        };
    })();
}
