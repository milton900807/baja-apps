function (graph, track, junction, layer, where) {

    // WHAT YOU CAN DO WITH A SPLICING EVENT, FROM THE ARC ITSELF.
    //   await exec('baja/bio/splicing/junction-menu.js', graph, track, j, layer, {x, y});
    //
    // Pressing an arc went straight to its consequence for the protein, which is the first
    // question but not the only one. The others are the ones you have while looking at a
    // plot: take this event off the plot, and get me to either end of it -- a junction can
    // span tens of kilobases, so its two ends are rarely on screen together and never at a
    // zoom where the sequence can be read.
    //
    // THE ENDS ARE NAMED IN TRANSCRIPT ORDER, not in genomic order. On a minus-strand
    // track the donor is the LARGER coordinate, so "the beginning" is the right-hand end
    // on screen. Naming them left and right would be honest about the picture and wrong
    // about the biology; naming them beginning and end is right about the biology, so the
    // coordinate goes in the label and anyone can see which way it went.

    return (async () => {
        const w = where || {};
        const say = (m) => {
            try { graph.setResultMessage(' ' + m + ' '); }
            catch (e) { try { graph.setMessage(' ' + m + ' '); } catch (e2) { } }
        };
        const j = junction || {};
        const d = Math.floor(+j.d), a = Math.floor(+j.a);
        if (!isFinite(d) || !isFinite(a)) {
            say('That arc carries no coordinates, so there is nothing to go to.');
            return false;
        }
        const fmt = (n) => (Math.round(+n) || 0).toLocaleString();
        const plus = +((track && track.strand) != null ? track.strand : 1) >= 0;
        // Transcript order: the donor is where the splice starts, wherever that falls.
        const begin = d, end = a;

        const pct = (v) => (v == null || !isFinite(+v)) ? null : Math.round(+v * 100) + '%';
        const mag = pct(j.mag);
        const title = (j.kind === 'skip' ? 'Skip' : j.kind === 'junction' ? 'Junction' : 'Splice')
            + ' ' + fmt(Math.min(d, a)) + '–' + fmt(Math.max(d, a))
            + (mag ? (' · ' + mag) : '');

        const goTo = async (x, what) => {
            try {
                const CAP = await exec('baja/manchester/menu/editor-capabilities.js',
                    graph, (typeof genegraph_panel_layout !== 'undefined') ? genegraph_panel_layout : null);
                if (CAP && CAP.frameRange) {
                    // A point, framed the way every other "go to" in the editor frames one,
                    // so arriving from an arc looks like arriving from the prompt box.
                    await CAP.frameRange(track, x, x);
                    try { graph.selectedTrack = track; } catch (e) { }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    say((track && track.name ? track.name + ' · ' : '') + what + ' of this '
                        + 'splice · ' + fmt(x) + (plus ? '' : ' (minus strand, so it is the '
                        + 'right-hand end on screen)') + '.');
                    return true;
                }
            } catch (e) { }
            say('Could not move the view to ' + fmt(x) + '.');
            return false;
        };

        const items = [
            {
                label: 'Impact of this event',
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    await exec('baja/bio/splicing/junction-impact.js', graph, track, j);
                }
            },
            {
                // THE FIGURE ON THE ARC IS THE ONE THING NOBODY CAN CHECK. It sets the
                // arc's width and opacity, and "24%" is read as a measurement unless
                // something says which number it is and what went into it.
                label: 'Quantify probabilities',
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    await exec('baja/bio/splicing/junction-numbers.js', graph, track, j, layer, {});
                }
            },
            {
                // Whether anyone has seen this isoform is the literature, not the
                // sequence, so it is asked of a model and comes back marked as recall.
                label: 'Known isoforms with this event\u2026',
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    await exec('baja/bio/splicing/junction-isoforms.js', graph, track, j, {});
                }
            },
            {
                // A 3' SITE IS A PROPOSED CHANGE TO THE TRANSCRIPT, and until now the only
                // thing to do with one was read it. Which edit it implies is not a choice:
                // a donor after it means a new exon, no donor means the next exon grows
                // back to meet it. Either way the frame changes, which is why the module
                // recomputes the ORF rather than drawing a band and stopping.
                label: 'Use this acceptor \u2014 add or extend an exon',
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    await exec('baja/bio/splicing/acceptor-to-exon.js', graph, track, j, layer, {});
                }
            },
            {
                label: 'Remove this splicing event',
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    await remove();
                }
            },
            { type: 'separator' },
            {
                label: 'Go to the beginning · ' + fmt(begin),
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    await goTo(begin, 'the beginning');
                }
            },
            {
                label: 'Go to the end · ' + fmt(end),
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    await goTo(end, 'the end');
                }
            }
        ];

        let opened = false;
        try {
            if (graph.openFloatingMenu) {
                opened = graph.openFloatingMenu(items, w.x, w.y, title);
            }
        } catch (e) { opened = false; }
        if (!opened) { try { graph.showSideMenu(items, w.x, w.y, title); opened = true; } catch (e) { } }
        return opened;

        // ---- TAKING AN EVENT OFF THE PLOT ------------------------------------------------
        async function remove() {
            // The arc belongs to a layer, and the layer is the thing that is saved. Removing
            // the junction from the layer is what makes the change outlast a redraw; the
            // stamps are rebuilt every frame and clearing them would only hide it until the
            // next one.
            const L = layer || null;
            const arr = L && Array.isArray(L.junctions) ? L.junctions : null;
            if (!arr) {
                say('That arc is not held by a layer this can edit, so it cannot be removed.');
                return false;
            }
            const i = arr.indexOf(j);
            if (i < 0) {
                say('That event is no longer on the layer: it may have been removed already, '
                    + 'or the model re-run since this menu opened.');
                return false;
            }
            try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
            arr.splice(i, 1);
            // A stamp pointing at a junction that no longer exists would still answer a
            // press until the next frame, so the hover and the stamps go with it.
            for (const o of [graph, graph && graph.graph]) {
                try {
                    if (!o) continue;
                    if (Array.isArray(o.__arcHits_transient_)) {
                        o.__arcHits_transient_ = o.__arcHits_transient_.filter((e) => e && e.j !== j);
                    }
                    if (o.__arcHover_transient_ === j) o.__arcHover_transient_ = null;
                } catch (e) { }
            }
            try { if (graph.rescale) graph.rescale(); } catch (e) { }
            try { if (graph.wake) graph.wake(); } catch (e) { }
            say('Removed the splice at ' + fmt(Math.min(d, a)) + '–' + fmt(Math.max(d, a))
                + (mag ? (' (' + mag + ')') : '') + ' from ' + (L.name || 'the layer') + '. '
                + arr.length + ' event' + (arr.length === 1 ? '' : 's') + ' left on it. This '
                + 'takes it off the plot, not out of the data the model returned: re-running '
                + 'the model brings it back. Undo puts it back now.');
            return true;
        }
    })();
}
