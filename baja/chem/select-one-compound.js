function (graph, track, match) {

    // SELECT THIS COMPOUND AND NOTHING ELSE.
    //   await exec('baja/chem/select-one-compound.js', graph, track,
    //              { lo, hi, bases })            // or { oligo }
    //
    // Going to a compound and leaving forty others highlighted is going to a crowd. The
    // point of being sent somewhere is that the thing you were sent to is the thing lit up.
    //
    // THERE ARE TWO SELECTIONS AND CLEARING ONE IS NOT CLEARING. The editor keeps
    // graph.selectedCompounds, which setSelectedCompounds holds, and graph.__lassoSelection,
    // which a lasso writes; editor-capabilities.js takes the UNION of the two when something
    // acts on "the selected compounds". Clear only the first and a lassoed compound is still
    // selected as far as the next operation is concerned, while nothing on screen says so.
    //
    // AND DESELECTING IS NOT THE SAME AS EMPTYING THE LIST. Each compound carries its own
    // selected flag, which is what it draws from, so a list emptied without
    // deselectAllCompounds leaves every one of them still drawn as selected.
    //
    // Resolves { ok, found, compound } -- found false when the span holds no compound, which
    // is a real answer: a sense hit or an unmatched oligo has nowhere to be selected.

    return (async () => {
        const M = match || {};
        if (!graph) return { ok: false, found: false, compound: null };

        // Clear BOTH routes first, whether or not a compound is found: arriving somewhere
        // with the previous selection still lit is the thing this exists to stop.
        try { if (typeof graph.deselectAllCompounds === 'function') graph.deselectAllCompounds(); }
        catch (e) { }
        try { graph.selectedCompounds = []; } catch (e) { }
        try {
            if (Array.isArray(graph.__lassoSelection)) {
                graph.__lassoSelection = graph.__lassoSelection.filter((s) => !(s && s.kind === 'oligo'));
            }
        } catch (e) { }

        let o = M.oligo || null;
        if (!o && track) {
            const lo = Math.min(+M.lo, +M.hi), hi = Math.max(+M.lo, +M.hi);
            const want = ('' + (M.bases || '')).toUpperCase();
            try {
                o = (track.oligos || []).find((x) => {
                    if (!x) return false;
                    const xlo = Math.min(+x.xi, +(x.xf != null ? x.xf : x.xi));
                    const xhi = Math.max(+x.xi, +(x.xf != null ? x.xf : x.xi));
                    if (xlo !== lo || xhi !== hi) return false;
                    if (!want) return true;
                    const xs = ('' + (x.synthesisSequence || x.sequence || '')).toUpperCase();
                    return xs === want;
                }) || null;
            } catch (e) { o = null; }
        }

        if (!o) {
            try { if (graph.wake) graph.wake(); } catch (e) { }
            return { ok: true, found: false, compound: null };
        }

        try { if (typeof o.setSelected === 'function') o.setSelected(true); } catch (e) { }
        try {
            if (typeof graph.setSelectedCompounds === 'function') {
                graph.setSelectedCompounds([{ o: o, t: track }]);
            } else {
                graph.selectedCompounds = [{ o: o, t: track }];
            }
        } catch (e) { }
        try { if (graph.wake) graph.wake(); } catch (e) { }
        return { ok: true, found: true, compound: o };
    })();
}
