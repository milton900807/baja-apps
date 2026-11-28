function (graph, track, junction, layer, options) {

    // THE NUMBERS BEHIND ONE ARC, AND WHAT EACH OF THEM IS A NUMBER OF.
    //   await exec('baja/bio/splicing/junction-numbers.js', graph, track, j, layer, {});
    //
    // An arc carries a figure and draws itself at a width and an opacity that follow it,
    // and that figure is the one thing about the arc nobody can check. "24%" is a model
    // output, and the honest reading of it depends entirely on which number it is: an
    // inclusion level the model predicts for a junction, a donor site score, and a share
    // of the local traffic are three different claims and the plot shows them identically.
    //
    // So this says what each number IS, and names the ones that are missing instead of
    // leaving a blank that reads as zero.
    //
    // NONE OF IT IS A MEASUREMENT. No reads went into any of these. A PSI from a splicing
    // model is what the model predicts for this sequence, not what a sample did, and the
    // only honest comparison for it is the OTHER junctions on the same track, which is why
    // the rank is here and why the annotated junctions are called out: they are the ones
    // with outside evidence behind them.

    return (async () => {
        const o = options || {};
        const say = (m) => {
            try { graph.setResultMessage(' ' + m + ' '); }
            catch (e) { try { graph.setMessage(' ' + m + ' '); } catch (e2) { } }
        };
        const j = junction || {};
        const d = Math.floor(+j.d), a = Math.floor(+j.a);
        const fmt = (n) => (Math.round(+n) || 0).toLocaleString();
        if (!isFinite(d) || !isFinite(a)) {
            say('That arc carries no coordinates, so there are no numbers behind it.');
            return { ok: false, why: 'no coordinates' };
        }
        const t = track || {};
        const plus = +(t.strand != null ? t.strand : 1) >= 0;
        const lo = Math.min(d, a), hi = Math.max(d, a);

        // ---- WHAT THE ARC ITSELF CARRIES ----------------------------------------------
        // Every field the junction was built with, named. A missing one is said to be
        // missing: a blank in a table of numbers is read as a zero.
        const num = (v) => (v == null || !isFinite(+v)) ? null : +v;
        const rows = [];
        const add = (label, value, what) => rows.push({ label: label, value: value, what: what });

        const mag = num(j.mag != null ? j.mag : j.s);
        add('Magnitude', mag == null ? null : (mag * 100).toFixed(1) + '%',
            'what the splicing model emitted for this junction. It is what sets the arc’s '
            + 'width and opacity, so it is the number the plot is already showing you.');
        add('Share of this donor', num(j.share) == null ? null : (num(j.share) * 100).toFixed(1) + '%',
            'of the traffic leaving this donor site, how much goes to this acceptor. A '
            + 'junction can be a small fraction of the transcript and still be most of what '
            + 'one site does.');
        add('Shift', num(j.shift) == null ? null : fmt(num(j.shift)) + ' nt',
            'how far this site sits from the annotated one it is nearest to. Zero is the '
            + 'annotated site itself.');
        add('Span', fmt(hi - lo + 1) + ' nt', 'what the arc covers, end to end.');
        add('Kind', j.kind || null,
            'how the model classified it: a junction already in the annotation, a skip, or '
            + 'a new site.');
        add('In the annotation', (j.annotated ? 'yes' : 'no'),
            'whether this transcript already carries this junction. The annotated ones are '
            + 'the only junctions here with outside evidence behind them.');

        // ---- THE SITE SCORES AT ITS TWO ENDS -------------------------------------------
        // A different model and a different claim: how good each END looks as a splice
        // site, which is about sequence and says nothing about how much is spliced.
        let sites = null;
        if (!o.noSites) {
            try {
                const seq = '' + (t.sequence || '');
                const key = seq.length + ':' + (t.xi || 0) + ':' + (plus ? '+' : '-');
                let prof = null;
                try {
                    const c = t.__sitesProfile_transient_;
                    if (c && c.key === key) prof = c.profile;
                } catch (e) { prof = null; }
                if (!prof && seq) {
                    say('Scoring the splice sites of ' + (t.name || 'this track') + '…');
                    const P = await exec('baja/bio/splicing/sites-profile.js', t, {});
                    if (P && P.ok) {
                        prof = { acceptor: P.acceptor || [], donor: P.donor || [] };
                        try {
                            Object.defineProperty(t, '__sitesProfile_transient_',
                                { value: { key: key, profile: prof }, writable: true, configurable: true });
                        } catch (e) { try { t.__sitesProfile_transient_ = { key: key, profile: prof }; } catch (e2) { } }
                    }
                }
                if (prof) {
                    const near = (list, x) => {
                        let best = null;
                        for (const p of (list || [])) {
                            if (!p || !isFinite(+p[0])) continue;
                            const dd = Math.abs(Math.floor(+p[0]) - x);
                            if (best === null || dd < best.d) best = { d: dd, score: +p[1], x: Math.floor(+p[0]) };
                        }
                        return best;
                    };
                    sites = { donor: near(prof.donor, d), acceptor: near(prof.acceptor, a) };
                }
            } catch (e) { sites = null; }
        }
        if (sites) {
            const fmtSite = (s) => (!s || s.d > 2) ? null
                : s.score.toFixed(3) + (s.d ? (' (' + s.d + ' nt away)') : '');
            add('Donor site score', fmtSite(sites.donor),
                'how strongly the SEQUENCE at this donor reads as a 5′ splice site, 0 to 1. '
                + 'A different model and a different question from the magnitude: a perfect '
                + 'site that nothing splices still scores high.');
            add('Acceptor site score', fmtSite(sites.acceptor),
                'the same for the 3′ end.');
        }

        // ---- AND WHERE IT STANDS AMONG THE REST ---------------------------------------
        // The only honest comparison for a model number is the other model numbers from
        // the same run on the same track.
        const all = (layer && Array.isArray(layer.junctions)) ? layer.junctions : [];
        const scored = all.map((x) => num(x && (x.mag != null ? x.mag : x.s)))
            .filter((v) => v != null).sort((p, q) => q - p);
        let rank = null;
        if (mag != null && scored.length > 1) {
            rank = scored.findIndex((v) => v <= mag) + 1;
            add('Rank on this layer', rank + ' of ' + scored.length,
                'where this junction’s magnitude falls among the others from the same run. '
                + 'This is the comparison that means something: the absolute number is a '
                + 'model output, the ordering is what the model actually asserts.');
        }
        const annotatedN = all.filter((x) => x && x.annotated).length;

        const out = { ok: true, rows: rows, mag: mag, rank: rank, of: scored.length,
            sites: sites, annotatedOnLayer: annotatedN };
        if (o.quiet) return out;

        const OV = await exec('baja/lib/canvas-overlay-panel.js');
        const K = OV.colors;
        const esc = (x) => ('' + (x == null ? '' : x)).replace(/&/g, '&amp;')
            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const body = '<div style="color:' + K.dim + ';font:12.5px/1.6 ' + K.font + ';margin-bottom:14px;">'
            + esc(t.name || 'This track') + ' · ' + fmt(lo) + '–' + fmt(hi)
            + ' · ' + (plus ? 'plus' : 'minus') + ' strand</div>'
            + rows.map((r) => '<div style="margin:0 0 13px;">'
                + '<div style="font:600 13px ' + K.font + ';color:' + K.text + ';">'
                + esc(r.label) + ': '
                + (r.value == null
                    ? ('<span style="color:' + K.warm + ';font-weight:600;">not given</span>')
                    : esc(r.value))
                + '</div>'
                + '<div style="color:' + K.dim + ';font:12px/1.55 ' + K.font + ';max-width:620px;">'
                + esc(r.what) + '</div></div>').join('')
            + '<div style="margin-top:16px;color:' + K.dim + ';font:12px/1.65 ' + K.font
            + ';max-width:620px;">No reads went into any of this. A magnitude from a '
            + 'splicing model is what the model predicts for this sequence, not what a '
            + 'sample did, so the only honest comparison is the other junctions from the '
            + 'same run — of which ' + annotatedN + ' '
            + (annotatedN === 1 ? 'is' : 'are') + ' already in the annotation and so '
            + (annotatedN === 1 ? 'has' : 'have') + ' evidence behind '
            + (annotatedN === 1 ? 'it' : 'them') + ' that none of the rest do.</div>';

        OV.open({ id: 'baja-junction-numbers',
            title: 'The numbers behind this junction', body: body });
        return out;
    })();
}
