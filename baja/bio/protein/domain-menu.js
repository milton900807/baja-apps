function (graph, track, entry, where) {

    // WHAT YOU CAN DO WITH A DOMAIN OR A SITE, FROM THE BAR ITSELF.
    //   await exec('baja/bio/protein/domain-menu.js', graph, track, cddEntry, {x, y});
    //
    // The same four questions an arc gets, because they are the same four questions: what
    // is this, take it off the plot, and get me to either end of it. A GTPase domain runs
    // for hundreds of residues, so its two ends are rarely on screen together.
    //
    // ENDS IN TRANSCRIPT ORDER, as everywhere else here: on a minus-strand track the
    // beginning of a domain is the larger genomic coordinate, so the label carries the
    // coordinate and the message says which end of the screen it went to.

    return (async () => {
        const w = where || {};
        const say = (m) => {
            try { graph.setResultMessage(' ' + m + ' '); }
            catch (e) { try { graph.setMessage(' ' + m + ' '); } catch (e2) { } }
        };
        const e = entry || {};
        const rec = e.rec || {};
        const iv = e.iv || null;
        const fmt = (n) => (Math.round(+n) || 0).toLocaleString();
        const lo = Math.min(+e.x1, +e.x2), hi = Math.max(+e.x1, +e.x2);
        if (!isFinite(lo) || !isFinite(hi)) {
            say('That bar carries no coordinates, so there is nothing to go to.');
            return false;
        }
        const plus = +((track && track.strand) != null ? track.strand : 1) >= 0;
        const begin = plus ? lo : hi, end = plus ? hi : lo;
        const what = (e.kind === 'site') ? 'site' : 'domain';
        const label = rec.name || rec.title || rec.shortname || rec.accession
            || (what === 'site' ? 'This site' : 'This domain');
        const title = label + ' · ' + fmt(hi - lo + 1) + ' nt';

        const goTo = async (x, which) => {
            try {
                const CAP = await exec('baja/manchester/menu/editor-capabilities.js',
                    graph, (typeof genegraph_panel_layout !== 'undefined') ? genegraph_panel_layout : null);
                if (CAP && CAP.frameRange) {
                    await CAP.frameRange(track, x, x);
                    try { graph.selectedTrack = track; } catch (e2) { }
                    try { if (graph.wake) graph.wake(); } catch (e2) { }
                    say(label + ' · ' + which + ' · ' + fmt(x)
                        + (plus ? '' : ' (minus strand, so it is the right-hand end on screen)') + '.');
                    return true;
                }
            } catch (e2) { }
            say('Could not move the view to ' + fmt(x) + '.');
            return false;
        };

        const items = [
            {
                label: (what === 'site') ? 'What this site is' : 'What this domain is',
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e2) { }
                    try { await exec('baja/bio/protein/cdd-domain-panel.js', rec); }
                    catch (e2) { say('That panel could not be opened: ' + ((e2 && e2.message) || e2)); }
                }
            },
            {
                label: (what === 'site') ? 'Remove this site' : 'Remove this domain',
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e2) { }
                    await remove();
                }
            },
            { type: 'separator' },
            {
                label: 'Go to the beginning · ' + fmt(begin),
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e2) { }
                    await goTo(begin, 'the beginning');
                }
            },
            {
                label: 'Go to the end · ' + fmt(end),
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e2) { }
                    await goTo(end, 'the end');
                }
            }
        ];

        let opened = false;
        try { if (graph.openFloatingMenu) opened = graph.openFloatingMenu(items, w.x, w.y, title); }
        catch (e2) { opened = false; }
        if (!opened) { try { graph.showSideMenu(items, w.x, w.y, title); opened = true; } catch (e2) { } }
        return opened;

        // ---- TAKING ONE OFF THE PLOT ------------------------------------------------------
        async function remove() {
            // The bar lives in a layer's intervals, and the layer is what is saved. The
            // registry entry has to go with it: it is what the press and the hover are
            // tested against, and an entry pointing at a bar nobody draws any more is a
            // press that opens a menu for something invisible.
            const L = e.layer || null;
            const arr = L && Array.isArray(L.intervals) ? L.intervals : null;
            const i = (arr && iv) ? arr.indexOf(iv) : -1;
            if (i < 0) {
                say('That ' + what + ' is not held by a layer this can edit, or it has been '
                    + 'removed already.');
                return false;
            }
            try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e2) { }
            arr.splice(i, 1);
            let left = 0;
            for (const o of [graph, graph && graph.graph]) {
                try {
                    if (!o) continue;
                    if (Array.isArray(o.__cddIntervals)) {
                        o.__cddIntervals = o.__cddIntervals.filter((x) => x && x.iv !== iv);
                        left = o.__cddIntervals.filter((x) => x && x.track === track).length;
                    }
                    if (o.__cddHover_transient_ === iv) o.__cddHover_transient_ = null;
                } catch (e2) { }
            }
            try { if (graph.rescale) graph.rescale(); } catch (e2) { }
            try { if (graph.wake) graph.wake(); } catch (e2) { }
            say('Removed ' + label + ' from ' + (L.name || 'the layer') + '. ' + fmt(left)
                + ' left on this track. This takes it off the plot, not out of CDD: '
                + 're-running the domain lookup brings it back. Undo puts it back now.');
            return true;
        }
    })();
}
