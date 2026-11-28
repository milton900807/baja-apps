function (graph, track, layer, interval, where) {

    // A THING DRAWN ON A LAYER, PRESSED, WITH WHAT YOU CAN DO TO IT.
    //   await exec('baja/bio/layers/interval-menu.js', graph, track, layer, iv, {x, y});
    //
    // The arcs and the CDD bars each got a menu because each had a registry behind it that
    // said what a press had landed on. Everything else drawn as an interval -- an RBP
    // binding site, a motif lane, an element somebody drew -- had none, and a press on it
    // did nothing at all.
    //
    // There is no registry here and there does not need to be one. TrackLayer records the
    // rectangle it painted on every interval it draws, so the thing under the pointer is
    // found by looking at what is on the screen rather than by whatever bookkeeping the
    // layer that drew it happened to keep. That makes this work for layers written since,
    // and for layers nobody thought about when this was written.
    //
    // THE ITEM AND THE LAYER ARE DIFFERENT THINGS, so they are different rows: one FUS
    // site is not FUS, and removing the site you pressed when you meant the lane (or the
    // reverse) is a mistake you only notice later. The layer rows say the layer's name.
    //
    // GREYING, HIDING AND REMOVING ARE THREE DIFFERENT THINGS and layer-ops.js already
    // refuses to guess between them; this menu offers them as three rows for the same
    // reason. Greying keeps the lane drawn and faint so something else can be read over
    // it, hiding stops it being drawn, removing means computing it again.

    return (async () => {
        const w = where || {};
        const say = (m) => {
            try { graph.setResultMessage(' ' + m + ' '); }
            catch (e) { try { graph.setMessage(' ' + m + ' '); } catch (e2) { } }
        };
        const iv = interval || null;
        const L = layer || null;
        if (!iv || !L) { say('There is nothing under that press to act on.'); return false; }
        const fmt = (n) => (Math.round(+n) || 0).toLocaleString();
        const lo = Math.min(+iv.x1, +iv.x2), hi = Math.max(+iv.x1, +iv.x2);
        const span = (isFinite(lo) && isFinite(hi)) ? (hi - lo + 1) : null;
        const label = ('' + (iv.label || iv.name || iv.text || '')).trim();
        const layerName = ('' + (L.name || L.data_type || 'this layer')).trim();
        const what = label || 'this item';
        const title = (label || layerName)
            + (span ? (' · ' + fmt(span) + ' nt') : '')
            + (isFinite(lo) ? (' · ' + fmt(lo) + (span > 1 ? ('–' + fmt(hi)) : '')) : '');

        const COLORS = [
            ['Red', 'rgba(239,68,68,0.75)'], ['Orange', 'rgba(249,115,22,0.75)'],
            ['Amber', 'rgba(251,191,36,0.78)'], ['Green', 'rgba(74,222,128,0.70)'],
            ['Teal', 'rgba(45,212,191,0.70)'], ['Blue', 'rgba(96,165,250,0.72)'],
            ['Violet', 'rgba(167,139,250,0.72)'], ['Pink', 'rgba(244,114,182,0.72)'],
            ['Grey', 'rgba(148,163,184,0.55)']
        ];
        const redraw = () => {
            try { if (graph.rescale) graph.rescale(); } catch (e) { }
            try { if (graph.wake) graph.wake(); } catch (e) { }
        };
        const history = () => { try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { } };
        const close = () => { try { graph.showSideMenu(null); } catch (e) { } };
        const ops = (action, extra) => exec('baja/bio/layers/layer-ops.js', graph,
            Object.assign({ action: action, match: layerName,
                track: (track && track.name) || undefined }, extra || {}));

        const items = [];

        // ---- WHAT IT IS ----------------------------------------------------------------
        // Whatever the layer already knows, rather than a panel invented here: a layer with
        // a help card has a better answer than anything this file could compose.
        items.push({
            label: 'What this is',
            click: async () => {
                close();
                try {
                    if (L.decor && L.decor.help) {
                        await exec('baja/bio/decor-help.js', L, graph, w.x, w.y);
                        return;
                    }
                } catch (e) { }
                say((label ? (label + ' · ') : '') + layerName
                    + (span ? (' · ' + fmt(lo) + '–' + fmt(hi) + ' · '
                        + fmt(span) + ' nt') : '')
                    + ((track && track.name) ? (' · on ' + track.name) : '')
                    + '. This layer carries no explanation of its own, so that is everything '
                    + 'known about this item here.');
            }
        });

        // ---- THE ITEM ------------------------------------------------------------------
        items.push({
            label: 'Color this item…',
            click: () => {
                const sub = COLORS.map(([name, css]) => ({
                    label: name,
                    click: () => {
                        close();
                        history();
                        iv.color = css;
                        redraw();
                        say(what + ' is now ' + name.toLowerCase() + '. Undo puts the colour back.');
                    }
                }));
                try { if (graph.openFloatingMenu) { graph.openFloatingMenu(sub, w.x, w.y, what); return; } }
                catch (e) { }
                try { graph.showSideMenu(sub, w.x, w.y, what); } catch (e) { }
            }
        });
        items.push({
            label: 'Grey out this item',
            click: () => {
                close();
                history();
                iv.color = 'rgba(148,163,184,0.42)';
                redraw();
                say(what + ' is greyed out. It is still drawn and still has its coordinates: '
                    + 'this is a colour, not a statement about the data.');
            }
        });
        items.push({
            label: 'Remove this item',
            click: () => {
                close();
                const arr = Array.isArray(L.intervals) ? L.intervals : null;
                const i = arr ? arr.indexOf(iv) : -1;
                if (i < 0) {
                    say('That item is no longer on ' + layerName + ': it may have been removed '
                        + 'already, or the layer rebuilt since this menu opened.');
                    return;
                }
                history();
                arr.splice(i, 1);
                // A painted rectangle outlives the thing it was painted for by one frame,
                // and a press in that frame would open a menu for something invisible.
                for (const o of [graph, graph && graph.graph]) {
                    try { if (o && o.__cddHover_transient_ === iv) o.__cddHover_transient_ = null; } catch (e) { }
                    try {
                        if (o && Array.isArray(o.__cddIntervals)) {
                            o.__cddIntervals = o.__cddIntervals.filter((x) => x && x.iv !== iv);
                        }
                    } catch (e) { }
                }
                redraw();
                say('Removed ' + what + ' from ' + layerName + '. ' + arr.length + ' left on it. '
                    + 'This takes it off the plot, not out of whatever produced it. Undo puts '
                    + 'it back.');
            }
        });

        // ---- THE LAYER IT BELONGS TO -----------------------------------------------------
        items.push({ type: 'separator' });
        items.push({
            label: 'Color ' + layerName + '…',
            click: () => {
                const sub = COLORS.map(([name, css]) => ({
                    label: name,
                    click: async () => { close(); history(); await ops('color', { color: css }); }
                }));
                try { if (graph.openFloatingMenu) { graph.openFloatingMenu(sub, w.x, w.y, layerName); return; } }
                catch (e) { }
                try { graph.showSideMenu(sub, w.x, w.y, layerName); } catch (e) { }
            }
        });
        items.push({
            // GREYING THIS LAYER AND FOCUSING ON IT ARE OPPOSITE OPERATIONS, and both are
            // wanted often enough to be worth two rows. This one takes the colour out of
            // the lane you pressed so something else can be read over it; the next greys
            // everything ELSE so this lane is the only colour on the canvas. focus-layer.js
            // is the one that does the second, and calling it for the first would grey the
            // whole track and look like a bug.
            label: 'Grey out ' + layerName,
            click: async () => {
                close();
                history();
                await ops('color', { color: 'rgba(148,163,184,0.42)' });
                say(layerName + ' is greyed out. It is still drawn and still in the layer '
                    + 'list: this is a colour, not a statement about the data.');
            }
        });
        items.push({
            label: 'Focus on ' + layerName,
            click: async () => {
                close();
                try {
                    await exec('baja/bio/layers/focus-layer.js', graph, L);
                    say('Everything else is greyed, so ' + layerName + ' is the only colour '
                        + 'on the canvas. Press this again, or focus nothing, to put it back.');
                } catch (e) {
                    say('That could not be focused: ' + ((e && e.message) || e));
                }
            }
        });
        items.push({
            label: 'Hide ' + layerName,
            click: async () => {
                close();
                await ops('hide');
                say(layerName + ' is hidden. It is still on the track and still in the layer '
                    + 'list, so it can be shown again without computing it a second time.');
            }
        });
        items.push({
            label: 'Remove ' + layerName,
            click: async () => {
                close();
                history();
                await ops('remove');
                say(layerName + ' is off ' + ((track && track.name) || 'the track')
                    + '. That one has to be computed again to get it back, or undo.');
            }
        });

        let opened = false;
        try { if (graph.openFloatingMenu) opened = graph.openFloatingMenu(items, w.x, w.y, title); }
        catch (e) { opened = false; }
        if (!opened) { try { graph.showSideMenu(items, w.x, w.y, title); opened = true; } catch (e) { } }
        return opened;
    })();
}
