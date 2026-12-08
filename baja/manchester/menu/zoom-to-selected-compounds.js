function (graph, options) {

    // ZOOM TO THE SELECTED COMPOUNDS.
    //
    //   exec('baja/manchester/menu/zoom-to-selected-compounds.js', graph, { how: 'all' })
    //
    // 43 compounds selected out of 210, zoomed out to a 110 KB gene: the panel says there is a
    // selection and the canvas cannot show where, because out there a 20-mer is one or two
    // pixels wide. A marker helps; getting there is what was actually wanted, and it needs no
    // renderer path to cooperate.
    //
    //   how 'all'   frame every selected compound at once, which says where the clusters are
    //       'next'  step to the following one, wrapping at the end, which is how you read them
    //
    // The selection is read by BOTH routes the editor keeps -- a lasso writes __lassoSelection
    // and the filters write selectedCompounds -- because neither is wrong and the person means
    // whatever they are looking at as selected.
    //
    // Framed one TRACK at a time. A compound on the mRNA and one on the gene are measured in
    // different coordinate spaces, so a frame across both lands nowhere; the track carrying the
    // most of them is framed and the rest are named rather than silently left out of view.

    return (async () => {
        const o = options || {};
        const how = (o.how === 'next') ? 'next' : 'all';
        const say = (m) => {
            try { (graph.setResultMessage || graph.setMessage).call(graph, ' ' + m + ' '); }
            catch (e) { }
        };

        const picked = [];
        const seen = new Set();
        try {
            for (const s of (graph.__lassoSelection || [])) {
                if (s && s.kind === 'oligo' && s.ref && !seen.has(s.ref)) { seen.add(s.ref); picked.push(s.ref); }
            }
        } catch (e) { }
        try {
            for (const s of (graph.selectedCompounds || [])) {
                if (s && s.o && !seen.has(s.o)) { seen.add(s.o); picked.push(s.o); }
            }
        } catch (e) { }
        // The flag is the source of truth for what is drawn as selected, so a compound carrying
        // it belongs here even if neither store happens to list it.
        try {
            for (const t of (graph.track || [])) {
                for (const c of (t.oligos || [])) {
                    if (c && c.selected && !seen.has(c)) { seen.add(c); picked.push(c); }
                }
            }
        } catch (e) { }

        if (!picked.length) {
            say('Nothing is selected, so there is nowhere to go.');
            return { ok: false, why: 'nothing selected', framed: 0 };
        }

        const trackOf = (c) => {
            for (const t of (graph.track || [])) {
                if ((t.oligos || []).indexOf(c) >= 0) return t;
            }
            return null;
        };
        const placed = [];
        for (const c of picked) {
            const t = trackOf(c);
            if (t && c.xi != null && c.xf != null) placed.push({ o: c, t: t });
        }
        if (!placed.length) {
            say('The selected compounds are not on any open track, so there is nowhere to go.');
            return { ok: false, why: 'not on a track', framed: 0 };
        }
        placed.sort((p, q) => Math.min(p.o.xi, p.o.xf) - Math.min(q.o.xi, q.o.xf));

        // Framing is the graph's own, so this does not reinvent the zoom arithmetic.
        const frame = async (t, lo, hi) => {
            try {
                if (typeof graph.frameRange === 'function') { await graph.frameRange(t, lo, hi); return true; }
                if (typeof graph.setRange === 'function') { await graph.setRange(lo, hi); return true; }
                if (t && t.grid && typeof graph.zoomToRange === 'function') {
                    await graph.zoomToRange(t, lo, hi); return true;
                }
            } catch (e) { }
            return false;
        };

        if (how === 'next') {
            const i = ((+graph.__zoomSelIdx || 0) % placed.length + placed.length) % placed.length;
            graph.__zoomSelIdx = i + 1;
            const p = placed[i];
            const lo = Math.min(p.o.xi, p.o.xf), hi = Math.max(p.o.xi, p.o.xf);
            const pad = Math.max(20, Math.round((hi - lo) * 0.5));
            const did = await frame(p.t, lo - pad, hi + pad);
            try { if (graph.wake) graph.wake(); } catch (e) { }
            say(did
                ? ('Compound ' + (i + 1) + ' of ' + placed.length + ': '
                    + (p.o.name || p.o.id || 'compound') + ' on ' + (p.t.name || 'the track')
                    + '. Ask again for the next one.')
                : ('Could not move the view. Compound ' + (i + 1) + ' of ' + placed.length
                    + ' is at ' + Math.round(lo) + ' on ' + (p.t.name || 'the track') + '.'));
            return { ok: did, framed: did ? 1 : 0, index: i + 1, of: placed.length };
        }

        const byTrack = new Map();
        for (const p of placed) {
            if (!byTrack.has(p.t)) byTrack.set(p.t, []);
            byTrack.get(p.t).push(p.o);
        }
        let bestT = null, bestN = -1;
        for (const [t, list] of byTrack) { if (list.length > bestN) { bestN = list.length; bestT = t; } }
        const list = byTrack.get(bestT);
        let lo = Infinity, hi = -Infinity;
        for (const c of list) {
            lo = Math.min(lo, c.xi, c.xf);
            hi = Math.max(hi, c.xi, c.xf);
        }
        const pad = Math.max(20, Math.round((hi - lo) * 0.04));
        const did = await frame(bestT, lo - pad, hi + pad);
        try { if (graph.wake) graph.wake(); } catch (e) { }
        const others = (byTrack.size > 1)
            ? (' ' + (placed.length - bestN) + ' more are on '
                + Array.from(byTrack.keys()).filter((t) => t !== bestT)
                    .map((t) => t.name || 'another track').join(' and ') + '.')
            : '';
        say(did
            ? ('Framed ' + bestN + ' selected compound' + (bestN === 1 ? '' : 's') + ' on '
                + (bestT.name || 'the track') + ', spanning ' + Math.round(hi - lo) + ' bases.'
                + others + ' Ask for the next one to step through them.')
            : ('Could not move the view. The ' + bestN + ' selected compound'
                + (bestN === 1 ? ' is' : 's are') + ' between ' + Math.round(lo) + ' and '
                + Math.round(hi) + ' on ' + (bestT.name || 'the track') + '.' + others));
        return {
            ok: did, framed: did ? bestN : 0, selected: placed.length,
            track: (bestT && bestT.name) || '', lo: Math.round(lo), hi: Math.round(hi)
        };
    })();
}
