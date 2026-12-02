function (graph, rows, options) {

    // SELECT A SET OF COMPOUNDS, SO THAT THEY ARE ACTUALLY SELECTED.
    //
    //   await exec('baja/chem/select-compounds-set.js', graph, [{o, t}, ...], { add: false })
    //
    // graph.setSelectedCompounds DOES NOT SELECT ANYTHING. It is one line -- it assigns
    // this.selectedCompounds and nothing else. What makes a compound selected is its own
    // `selected` flag, which flexigraph/gene.js calls the source of truth: the canvas draws
    // from it, and syncSelectionWindow() reconciles the SELECTION WINDOW from it and must be
    // called after any change to what is selected.
    //
    // So three selectors -- select-compounds-by.js, the select_compounds capability and
    // select-compounds-on-reference.js -- each assigned the array, said how many they had
    // selected, and left the screen and the selection window exactly as they were. One of
    // them even said "see the selection window" while putting nothing in it. Nothing errored,
    // because assigning an array always works; the report was the only thing that was wrong,
    // which is the shape that is hardest to notice.
    //
    // It is also not enough to flag the new ones. Each compound keeps its OWN flag, so a
    // previous selection left flagged stays drawn as selected however the array is replaced:
    // deselecting is not the same as emptying the list. baja/chem/select-one-compound.js
    // documents this for the single-compound case; this is the same procedure for a set.
    //
    // Returns { ok, selected, drawn, why }. drawn is how many compounds actually came out
    // with the flag set, counted from the compounds afterwards rather than from the length of
    // what was passed in -- the point of this file is that those two can differ.

    return (async () => {
        const o = options || {};
        const list = (rows || []).filter((r) => r && r.o);
        if (!graph) return { ok: false, selected: 0, drawn: 0, why: 'no graph' };

        // 1. CLEAR THE PREVIOUS SELECTION, both routes. The editor keeps selectedCompounds
        //    and __lassoSelection, and editor-capabilities.js takes the union of the two when
        //    something acts on "the selected compounds", so clearing one is not clearing.
        if (!o.add) {
            try { if (typeof graph.deselectAllCompounds === 'function') graph.deselectAllCompounds(); }
            catch (e) { }
            try {
                for (const t of (graph.track || [])) {
                    for (const c of (t.oligos || [])) {
                        if (typeof c.setSelected === 'function') c.setSelected(false);
                        else c.selected = false;
                    }
                }
            } catch (e) { }
            try {
                if (Array.isArray(graph.__lassoSelection)) {
                    graph.__lassoSelection = graph.__lassoSelection
                        .filter((s) => !(s && (s.kind === 'oligo' || s.kind === 'amplicon')));
                }
            } catch (e) { }
            try { graph.selectedCompounds = []; } catch (e) { }
        }

        // 2. FLAG EACH ONE, which is what actually selects it.
        for (const r of list) {
            try {
                if (typeof r.o.setSelected === 'function') r.o.setSelected(true);
                else r.o.selected = true;
            } catch (e) { }
        }

        // 3. Hold the array too, since that is what the operations read.
        try {
            const keep = o.add ? (graph.selectedCompounds || []).slice() : [];
            for (const r of list) {
                if (!keep.some((k) => k && k.o === r.o)) keep.push({ o: r.o, t: r.t });
            }
            if (typeof graph.setSelectedCompounds === 'function') graph.setSelectedCompounds(keep);
            else graph.selectedCompounds = keep;
        } catch (e) { }

        // 4. AND RECONCILE THE SELECTION WINDOW, which is the step every one of the three
        //    selectors was missing. It rebuilds its entries from each compound's flag, so
        //    without it a correct selection is invisible in the one panel that lists it.
        try { if (typeof graph.syncSelectionWindow === 'function') graph.syncSelectionWindow(); } catch (e) { }
        try { graph.currentShape = null; } catch (e) { }
        try { if (graph.wake) graph.wake(); } catch (e) { }

        // Counted from the compounds, not from the input: a compound that would not take the
        // flag is the thing this is here to catch, so it must not be reported as selected.
        let drawn = 0;
        for (const r of list) {
            try { if (r.o.selected || (r.o.isSelected && r.o.isSelected())) drawn++; } catch (e) { }
        }
        return {
            ok: true, selected: list.length, drawn: drawn,
            why: (drawn === list.length) ? '' : ((list.length - drawn) + ' did not take the selection')
        };
    })();
}
