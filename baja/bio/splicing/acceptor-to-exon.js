function (graph, track, junction, layer, options) {

    // AN ACCEPTOR THE TRANSCRIPT DOES NOT USE, MADE INTO ONE IT DOES.
    //   await exec('baja/bio/splicing/acceptor-to-exon.js', graph, track, j, layer, {});
    //
    // A splicing model proposing a 3' site is proposing a change to the transcript, and
    // until now the only thing to do with it was read it. Taking it seriously means one of
    // two edits, and WHICH ONE IS NOT A CHOICE, it is a consequence of what is downstream:
    //
    //   ADD      there is a donor after it, in transcript order, at a distance that makes
    //            an exon. The acceptor opens a new exon and that donor closes it: a
    //            cassette exon, which is what a skipped-exon arc is proposing.
    //
    //   EXTEND   there is no usable donor. Nothing can close a new exon, so the acceptor
    //            is not starting one -- it is a new 3' end for the exon that already comes
    //            next, which grows upstream to meet it. This is the common case for an
    //            acceptor a little ahead of an annotated one, and the edit nobody makes by
    //            hand because it means recomputing the frame.
    //
    // THE FRAME IS THE POINT. Either edit changes the length of the transcript, and a
    // length that is not a multiple of three moves every downstream codon. So the ORF is
    // recomputed from the track itself after the edit and the protein before and after are
    // compared: a prediction that does not say what it does to the protein is a line drawn
    // on a picture.
    //
    // Nothing here is a measurement. The site scores are a model reading sequence; what
    // this does is apply one of them to the annotation so the rest of the editor can
    // answer questions about the result.

    return (async () => {
        const o = options || {};
        const say = (m) => {
            try { graph.setResultMessage(' ' + m + ' '); }
            catch (e) { try { graph.setMessage(' ' + m + ' '); } catch (e2) { } }
        };
        const fmt = (n) => (Math.round(+n) || 0).toLocaleString();
        const refuse = (why) => { say(why); return { ok: false, why: why }; };

        const t = track || {};
        const j = junction || {};
        const a = Math.floor(+j.a);
        if (!isFinite(a)) return refuse('That arc carries no acceptor coordinate.');
        const plus = +(t.strand != null ? t.strand : 1) >= 0;
        const seq = '' + (t.sequence || '');
        if (!seq) {
            return refuse((t.name || 'This track') + ' has no sequence loaded, so an exon '
                + 'added to it could not be translated.');
        }

        const MIN_LEN = (o.min_len != null) ? +o.min_len : 25;
        const MAX_LEN = (o.max_len != null) ? +o.max_len : 1000;
        const GOOD = (o.good_donor != null) ? +o.good_donor : 0.30;

        // ---- WHAT THE TRANSCRIPT ALREADY HAS ---------------------------------------------
        let exons = [];
        try {
            const R = await exec('baja/bio/track-regions.js', t);
            exons = ((R && R.exons && R.exons()) || []).map((e, i) => ({
                i: i + 1, lo: Math.min(+e.xi, +e.xf), hi: Math.max(+e.xi, +e.xf), ann: e
            })).filter((e) => isFinite(e.lo) && isFinite(e.hi));
        } catch (e) { exons = []; }
        if (!exons.length) {
            return refuse((t.name || 'This track') + ' has no annotated exons, so there is '
                + 'nothing to add one to or extend.');
        }
        exons.sort((p, q) => p.lo - q.lo);
        // The exon a 3' site opens is the one on the DOWNSTREAM side of it in transcript
        // order, which on a minus-strand track is the one with smaller coordinates.
        const startEdge = (e) => plus ? e.lo : e.hi;
        const already = exons.find((e) => Math.abs(startEdge(e) - a) <= 2);
        if (already) {
            return refuse('That acceptor is the start of exon ' + already.i + ' already, so '
                + 'the transcript is using it. Nothing to add.');
        }
        const inside = exons.find((e) => a > e.lo && a < e.hi);
        if (inside) {
            return refuse('That acceptor is inside exon ' + inside.i + ' ('
                + fmt(inside.lo) + '–' + fmt(inside.hi) + '), not in an intron. Using it '
                + 'would split an exon rather than add one, which is a different edit from '
                + 'this and not one a 3′ site on its own supports.');
        }

        // ---- IS THERE A DONOR TO CLOSE A NEW EXON ----------------------------------------
        let prof = o.profile || null;
        if (!prof) {
            try {
                const c = t.__sitesProfile_transient_;
                const key = seq.length + ':' + (t.xi || 0) + ':' + (plus ? '+' : '-');
                if (c && c.key === key) prof = c.profile;
            } catch (e) { prof = null; }
        }
        if (!prof) {
            say('Scoring the splice sites of ' + (t.name || 'this track') + '…');
            const P = await exec('baja/bio/splicing/sites-profile.js', t, {});
            if (!P || !P.ok) {
                return refuse(((P && P.reason) || 'The site model returned nothing, so there '
                    + 'is no way to tell whether a donor follows this acceptor.'));
            }
            prof = { acceptor: P.acceptor || [], donor: P.donor || [] };
            try {
                const key = seq.length + ':' + (t.xi || 0) + ':' + (plus ? '+' : '-');
                Object.defineProperty(t, '__sitesProfile_transient_',
                    { value: { key: key, profile: prof }, writable: true, configurable: true });
            } catch (e) { }
        }

        // Downstream IN TRANSCRIPT ORDER, and far enough away to make an exon. On a minus
        // strand that is the direction of decreasing coordinates, which is the step this
        // gets wrong silently if it is written once for both.
        let donor = null;
        for (const p of (prof.donor || [])) {
            if (!p || !isFinite(+p[0])) continue;
            const x = Math.floor(+p[0]);
            const len = plus ? (x - a - 1) : (a - x - 1);
            if (len < MIN_LEN || len > MAX_LEN) continue;
            if (exons.some((e) => x >= e.lo && x <= e.hi)) continue;   // inside an exon
            if (+p[1] < GOOD) continue;
            if (!donor || +p[1] > donor.score) donor = { x: x, score: +p[1], len: len };
        }

        // ---- THE TWO EDITS ----------------------------------------------------------------
        const before = proteinOf(t);
        let plan = null;
        if (donor) {
            const exLo = plus ? (a + 1) : (donor.x + 1);
            const exHi = plus ? (donor.x - 1) : (a - 1);
            plan = { how: 'add', lo: exLo, hi: exHi, len: exHi - exLo + 1, donor: donor };
        } else {
            // No donor, so nothing can close a new exon. The acceptor is a new 3' end for
            // the exon that already comes next, which grows upstream to meet it.
            const next = plus
                ? exons.filter((e) => e.lo > a).sort((p, q) => p.lo - q.lo)[0]
                : exons.filter((e) => e.hi < a).sort((p, q) => q.hi - p.hi)[0];
            if (!next) {
                return refuse('No donor scores above ' + GOOD.toFixed(2) + ' within '
                    + MIN_LEN + '–' + MAX_LEN + ' nt after this acceptor, so no new exon '
                    + 'can be closed, and there is no annotated exon after it to extend back '
                    + 'to it either. This acceptor is downstream of everything the transcript '
                    + 'has.');
            }
            const grew = plus ? (startEdge(next) - a - 1) : (a - startEdge(next) - 1);
            if (grew <= 0) {
                return refuse('Exon ' + next.i + ' already starts at or before that acceptor, '
                    + 'so extending it to there would make it shorter, not longer.');
            }
            plan = { how: 'extend', exon: next, grew: grew,
                lo: plus ? (a + 1) : next.lo, hi: plus ? next.hi : (a - 1) };
        }

        if (o.quiet) return { ok: true, plan: plan, before: before };

        // ---- DOING IT ----------------------------------------------------------------------
        try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
        let applied = false;
        try {
            if (plan.how === 'add') {
                const Annotation = await exec('flexigraph/annotation.js');
                const an = new Annotation('Exon', 'Exon', plan.lo, plan.hi, t.strand);
                t.add(an);
                plan.ann = an;
            } else {
                // Moving the edge of the annotation the track already holds, rather than
                // adding a second one over it: two exon annotations on the same stretch is
                // a transcript nobody can read and an ORF nobody can recompute.
                const e = plan.exon.ann;
                if (plus) { e.xi = plan.lo; } else { e.xf = plan.hi; }
                plan.ann = e;
            }
            applied = true;
        } catch (e) {
            return refuse('That exon could not be written to the track: ' + ((e && e.message) || e));
        }

        // ---- AND RECOMPUTING THE FRAME ------------------------------------------------------
        // THE STORED STOP IS NOW WRONG. generateORF trusts the Translation annotation
        // when it carries both ends, so the coding sequence would run to the coordinate
        // the old stop had -- which is why an exon added past it came out with no peptide
        // on it at all. Marking the exons as changed makes updateCDS throw the derived end
        // away and read it again from the start codon.
        let orfOk = false;
        try { t.__exonsChanged_transient_ = true; } catch (e) { }
        try {
            if (typeof t.updateCDS === 'function' && t.updateCDS()) { orfOk = true; }
            else if (typeof t.generateORF === 'function') { t.generateORF(); orfOk = true; }
        } catch (e) { orfOk = false; }
        try { if (graph.rescale) graph.rescale(); } catch (e) { }
        try { if (graph.wake) graph.wake(); } catch (e) { }

        const after = proteinOf(t);
        const addedLen = (plan.how === 'add') ? plan.len : plan.grew;
        const frame = addedLen % 3;
        const lines = [];
        lines.push(plan.how === 'add'
            ? ('Added an exon at ' + fmt(plan.lo) + '–' + fmt(plan.hi) + ', '
                + fmt(plan.len) + ' nt, closed by a donor scoring '
                + plan.donor.score.toFixed(2) + ' at ' + fmt(plan.donor.x) + '.')
            : ('Extended exon ' + plan.exon.i + ' back to this acceptor: '
                + fmt(plan.grew) + ' nt longer, now ' + fmt(plan.lo) + '–' + fmt(plan.hi)
                + '. No donor scored above ' + GOOD.toFixed(2) + ' within ' + MAX_LEN
                + ' nt, so nothing could have closed a new exon.'));
        lines.push(frame === 0
            ? (fmt(addedLen) + ' nt is a multiple of three, so everything downstream keeps its frame.')
            : (fmt(addedLen) + ' nt is not a multiple of three (frame ' + frame + '), so every '
                + 'codon after it moves.'));
        if (!orfOk) {
            lines.push('The track could not recompute its reading frame, so the protein shown '
                + 'is the one from before this edit.');
        } else if (before.len && after.len) {
            lines.push('Protein: ' + fmt(before.len) + ' aa → ' + fmt(after.len) + ' aa'
                + (after.len < before.len
                    ? ('. Shorter, which is what a premature stop looks like; the exon menu '
                        + 'will say whether it is far enough upstream to trigger NMD.')
                    : (after.len > before.len ? '. Longer.' : '. The same length.')));
        } else {
            lines.push('This track has no reading frame to recompute, so the edit is to the '
                + 'exon structure only.');
        }
        lines.push('Undo puts the annotation back as it was.');

        say(lines.join(' '));
        return { ok: true, how: plan.how, lo: plan.lo, hi: plan.hi, added: addedLen,
            frame: frame, before: before.len, after: after.len, orf: orfOk, plan: plan };

        function proteinOf(tr) {
            try {
                const p = '' + ((tr.orf && tr.orf.sequence) || '');
                return { seq: p, len: p.length };
            } catch (e) { return { seq: '', len: 0 }; }
        }
    })();
}
