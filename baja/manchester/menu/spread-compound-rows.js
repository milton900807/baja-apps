function (graph, tracks, opts) {

    // GIVE THE COMPOUND ROWS ENOUGH ROOM FOR THE LABELS THAT GO ABOVE THEM.
    //   const r = await exec('baja/manchester/menu/spread-compound-rows.js', graph, tracks,
    //                        { needPx: 44 });
    //   r.moved  how many compounds changed row height
    //   r.step   the world-unit row step it settled on
    //
    // The designer packs compounds 0.12 apart, which is "enough to clear a compound and its
    // labels" for the labels it knew about. Off-targets add another: the gene symbols are
    // drawn 30 px above each compound in 10 px type, so a row needs about 44 px of headroom
    // and 0.12 is only that at one particular zoom. At the zoom somebody actually runs
    // off-targets from, twenty compounds stack into a diagonal where every label is written
    // across the compound above it, and the names arrive unreadable.
    //
    // THE STEP IS MEASURED, NOT PICKED. A constant is what put them this close: 0.12 world
    // units is however many pixels the current y-scale makes it, so a bigger constant would
    // be too far apart at one zoom and still too close at another. The headroom the label
    // needs is known in PIXELS, and the same conversion the drawing code uses turns it back
    // into the world units the rows are laid out in.
    //
    // ROWS, NOT POSITIONS. Only the height changes. Which row a compound is on, and the
    // left-to-right packing that put two distant compounds on the same row, are both kept
    // exactly as the designer left them: a compound that moves sideways here would be a
    // different compound as far as the person watching is concerned.
    return (async () => {
        const o = opts || {};
        const needPx = Math.max(8, +o.needPx || 44);
        const list = (Array.isArray(tracks) ? tracks : [tracks]).filter(Boolean);
        const all = list.length ? list : ((graph && graph.track) || []).filter(Boolean);

        // PIXELS TO WORLD, through the same two steps the oligo drawing uses. Either graph can
        // refuse (no canvas yet, a scale of zero), and a bad number here would move every
        // compound somewhere arbitrary, so nothing moves unless the conversion answers.
        const worldStep = (track) => {
            try {
                const tg = track && track.tgraph;
                if (!tg || typeof tg.worldHeight !== 'function' || typeof graph.worldHeight !== 'function') return 0;
                const w = tg.worldHeight(graph.worldHeight(needPx));
                return (isFinite(w) && w > 0) ? w : 0;
            } catch (e) { return 0; }
        };

        let moved = 0, step = 0, widened = 0;
        for (const t of all) {
            const oligos = ((t && t.oligos) || []).filter((x) => x && isFinite(+x.y));
            if (oligos.length < 2) continue;
            const want = worldStep(t);
            if (!want) continue;

            // The rows as they stand. The floor is the lowest one rather than a constant,
            // because track.js moves it: a track showing a peptide row puts the compounds
            // above it, and re-deriving that here would be a second opinion about where the
            // bottom is.
            const ys = Array.from(new Set(oligos.map((x) => +x.y))).sort((a, b) => a - b);
            const floor = ys[0];
            if (ys.length < 2) continue;
            // The step in use, taken as the smallest gap between occupied rows -- not the
            // designer's constant, which this track may not have been laid out with.
            let have = Infinity;
            for (let i = 1; i < ys.length; i++) have = Math.min(have, ys[i] - ys[i - 1]);
            if (!isFinite(have) || have <= 0) continue;

            // ONLY WIDENS. Rows already far enough apart are left alone: closing them up to a
            // computed ideal would move compounds for no reason the person asked for, and at a
            // zoom where they were fine.
            if (have >= want) continue;

            const rowOf = (y) => Math.round((y - floor) / have);
            for (const x of oligos) {
                const ri = rowOf(+x.y);
                const ny = floor + ri * want;
                if (ny !== +x.y) { x.y = ny; moved++; }
            }
            widened++;
            step = Math.max(step, want);
        }
        try { if (moved && graph.wake) graph.wake(); } catch (e) { }
        return { moved: moved, tracks: widened, step: step, needPx: needPx };
    })();
}
