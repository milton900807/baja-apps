function (track, exon, plan, opts) {

    // APPLY the donor removal: this exon, the intron after it and the next exon become one.
    //
    //   await exec('baja/bio/splicing/apply-donor-merge.js', track, exon, plan,
    //              { mutate: true, graph })
    //
    // `plan` is what baja/bio/splicing/donor-merge.js resolved; it carries the fused span,
    // the next exon and the donor's own GT.
    //
    // WHAT CHANGES. This exon's 3' boundary moves to the next exon's 3' end, and the next
    // exon annotation is removed, because it is now inside this one -- two overlapping exon
    // annotations would be drawn as two exons and translated as a duplicated stretch. CDS
    // annotations inside the span are merged the same way: the one that began with this exon
    // now runs to where the fused exon's coding ends, and any CDS wholly inside the retained
    // intron or inside the swallowed exon is dropped, since the re-translation below rebuilds
    // them from the transcript as it now stands.
    //
    // MUTATING THE GT (opts.mutate) writes the destroyed donor into the SEQUENCE, changing
    // the invariant G of the intron's GT to C. An oligo does not mutate anything -- it
    // occupies the site -- so this is off by default, and is here for when a later BajaSplice
    // run should score the donor as gone rather than keep reporting a site the design has
    // taken out of play.
    //
    // Resolves { ok, reason?, fused, intronLength, removedExon, mutated, message }.

    return (async () => {
        const O = opts || {};
        const graph = O.graph || null;
        try {
            if (!track || !exon || !plan || !plan.ok || !plan.fused) {
                return { ok: false, reason: 'Nothing to apply.' };
            }
            const plus = !!plan.plus;
            const next = plan.next;
            if (!next) return { ok: false, reason: 'There is no next exon to merge with.' };

            const A = track.annotations || [];
            const fLo = Math.min(+plan.fused.xi, +plan.fused.xf);
            const fHi = Math.max(+plan.fused.xi, +plan.fused.xf);

            // The exon grows to cover both exons and the intron between them.
            exon.xi = fLo;
            exon.xf = fHi;

            // The swallowed exon goes, before the re-translation walks the exon list.
            let removedExon = false;
            try { track.removeAnnotation(next); removedExon = true; }
            catch (e) {
                try {
                    track.annotations = (track.annotations || []).filter((a) => a !== next);
                    removedExon = true;
                } catch (e2) { removedExon = false; }
            }

            // CDS annotations inside the fused span. The rebuild below rewrites them from the
            // new transcript, so this only has to leave nothing overlapping behind: a CDS
            // wholly inside the span is dropped and one straddling an edge is clipped to it.
            const dropped = [];
            for (const a of (track.annotations || []).slice()) {
                if (!a || ('' + a.type) !== 'CDS') continue;
                const lo = Math.min(+a.xi, +a.xf), hi = Math.max(+a.xi, +a.xf);
                if (hi < fLo || lo > fHi) continue;
                if (lo >= fLo && hi <= fHi) { dropped.push(a); continue; }
                if (lo < fLo) { a.xi = Math.min(lo, fLo - 1); a.xf = fLo - 1; }
                else { a.xi = fHi + 1; a.xf = Math.max(hi, fHi + 1); }
                if (+a.xi > +a.xf) { const t2 = a.xi; a.xi = a.xf; a.xf = t2; }
            }
            for (const a of dropped) { try { track.removeAnnotation(a); } catch (e) { } }

            // The donor itself, when asked for: the intron's invariant G -> C as the
            // TRANSCRIPT reads it, which is genomic G on the plus strand and C on the minus.
            let mutated = null;
            if (O.mutate && plan.donor && plan.donor.gt && plan.donor.gt.length === 2) {
                try {
                    const seq = '' + (track.sequence || '');
                    const txi = +track.xi || 0;
                    const gpos = plan.donor.gt[0];           // the G of the GT, in transcript order
                    const i = Math.round(gpos) - txi;
                    if (i >= 0 && i < seq.length) {
                        const was = seq[i];
                        const to = plus ? 'C' : 'G';
                        track.sequence = seq.slice(0, i) + to + seq.slice(i + 1);
                        mutated = { at: gpos, from: was, to: to };
                    }
                } catch (e) { mutated = null; }
            }

            // Re-translate from the exons as they now stand and REWRITE the CDS annotations.
            // generateORF() alone would not do: it splices the CDS annotations, so the peptide
            // it draws would be bounded by annotations describing the transcript before this
            // edit. use: 'before' because the exon is still there, in its new fused shape, so
            // the transcript the track HOLDS is the one to translate.
            let summary = '', rebuilt = false;
            try {
                const r = await exec('baja/bio/orfs/retranslate-after-exon-change.js', track, exon,
                    { use: 'before', verb: 'Donor removed' });
                if (r && r.handled && r.impact) {
                    rebuilt = true;
                    const p2 = (r.impact.before && r.impact.before.protein) || '';
                    summary = p2 ? ('protein ' + p2.length + ' aa') : '';
                } else {
                    try { track.generateORF(); } catch (e2) { }
                }
            } catch (e) {
                try { track.generateORF(); } catch (e2) { }
            }
            try { if (graph && graph.wake) graph.wake(); } catch (e) { }

            const fmt = (n) => ('' + n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
            const msg = 'Donor removed: ' + (exon.name || 'exon') + ' now runs through '
                + fmt(plan.intron.length) + ' nt of retained intron into '
                + (plan.nextName || 'the next exon') + ', one exon of '
                + fmt(fHi - fLo + 1) + ' nt'
                + (plan.frame && plan.frame.inFrame ? ', in frame' : ', a frameshift')
                + (mutated ? ', donor GT mutated (' + mutated.from + '→' + mutated.to
                    + ' at ' + fmt(mutated.at) + ')' : '')
                + (summary ? '. ' + summary.charAt(0).toUpperCase() + summary.slice(1) : '') + '.';
            try {
                if (graph) (graph.setResultMessage ? graph.setResultMessage(' ' + msg + ' ')
                    : graph.setMessage(' ' + msg + ' '));
            } catch (e) { }

            return { ok: true, fused: { xi: fLo, xf: fHi }, intronLength: plan.intron.length,
                removedExon: removedExon, droppedCds: dropped.length, mutated: mutated,
                rebuilt: rebuilt, message: msg };
        } catch (e) {
            return { ok: false, reason: 'Could not remove the donor: '
                + (e && e.message ? e.message : e) };
        }
    })();
}
