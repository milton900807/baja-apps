function (graph, tracks, opts) {

    // LINE THE TRACKS UP DOWN THE LEFT.
    //   exec('baja/bio/align-tracks.js', graph, null, {})           // all of them
    //   exec('baja/bio/align-tracks.js', graph, [t1, t2], { sameScale: true })
    //
    // "left justify all" was a reasonable thing to ask and the editor had no answer: it
    // replied that it has no operation to align track left edges, which was true and is the
    // whole of the problem. Tracks end up at different horizontal origins -- one cut from a
    // gene, one loaded whole, one moved by hand -- and then nothing lines up and the eye has
    // no column to run down.
    //
    // IT MOVES NOTHING VERTICALLY. put-tracks-together.js already lines two tracks up AND
    // stacks them, which is the right answer to "put these next to each other" and the wrong
    // one to "left justify": the vertical order is something the user arranged and this has
    // no business touching it.
    //
    // SAME ORIGIN IS NOT SAME SCALE, and the difference is worth saying rather than quietly
    // half-doing. Two tracks drawn at different bases per pixel agree at their left edge and
    // drift apart as the eye moves right, and that drift reads as a difference between the
    // genes rather than as a difference in the drawing. So: the edges are aligned, and when
    // the scales still disagree the report says so and names the option that fixes it.
    return (async () => {
        const o = opts || {};
        const g = graph;
        if (!g) return { error: 'no canvas' };

        const all = (g.track || []).filter(Boolean);
        const chosen = (tracks && tracks.length) ? tracks.filter(Boolean) : all;
        if (chosen.length < 1) return { error: 'there are no tracks to line up' };

        // Either class of track can be on the board, and they keep their grid under
        // different names.
        const gridOf = (t) => (t && (t.grid || t.tgraph)) || null;
        const spanOf = (t) => {
            const n = Math.abs((+t.xf) - (+t.xi));
            return (isFinite(n) && n > 0) ? n : 0;
        };
        const usable = chosen.filter((t) => {
            const q = gridOf(t);
            return q && isFinite(+q.xi);
        });
        const skipped = chosen.length - usable.length;
        if (!usable.length) return { error: 'none of these tracks has a layout to move' };
        if (usable.length < 2) {
            return { error: 'there is only one track here, so there is nothing to line it up with' };
        }

        // THE LEFTMOST EDGE IS THE ONE EVERYTHING MOVES TO. Any shared value would line them
        // up; this one is the only one that moves nothing to the right, so the board stays
        // where the user is already looking instead of appearing to slide away.
        let x = Infinity;
        for (const t of usable) x = Math.min(x, +gridOf(t).xi);
        if (!isFinite(x)) return { error: 'these tracks have no left edge to read' };

        // The scale to match, when asked: the WIDEST track's bases per pixel, so matching it
        // makes the others narrower rather than pushing one off the right of the canvas.
        let scale = 0;
        if (o.sameScale) {
            let widest = null;
            for (const t of usable) {
                const q = gridOf(t), sp = spanOf(t);
                if (!sp || !isFinite(q.width)) continue;
                if (!widest || Math.abs(q.width) > Math.abs(gridOf(widest).width)) widest = t;
            }
            if (widest) {
                const q = gridOf(widest), sp = spanOf(widest);
                if (sp > 0 && isFinite(q.width)) scale = q.width / sp;
            }
        }

        const moved = [];
        for (const t of usable) {
            const q = gridOf(t);
            const was = +q.xi;
            q.xi = x;
            if (scale > 0) {
                const sp = spanOf(t);
                // Its own length at the shared scale: a longer transcript reaches further
                // right rather than being squeezed to one width, which would draw two
                // sequences of different lengths as the same length.
                if (sp > 0) q.width = sp * scale;
            }
            // EACH TRACK KEEPS ITS OWN COORDINATE WINDOW. A grid draws base b at
            // xi + (b - xmin) * width / (xmax - xmin), so handing a track someone else's
            // xmin and xmax changes its scale by the ratio of the two spans and shifts its
            // origin. put-tracks-together.js learned that the hard way on a track cut out of
            // a gene and numbered in genomic coordinates.
            try { q.setxmin(+t.xi); q.setxmax(+t.xf); } catch (e) { }
            try { q.rescale(); } catch (e) { }
            if (Math.abs(was - x) > 1e-9) moved.push(t.name || '(unnamed)');
        }

        // DO THE SCALES AGREE NOW? Measured, not assumed: sameScale may not have been asked
        // for, and even when it was a track with no span of its own is left as it is.
        const scales = [];
        for (const t of usable) {
            const q = gridOf(t), sp = spanOf(t);
            if (sp > 0 && isFinite(q.width)) scales.push(Math.abs(q.width) / sp);
        }
        let drift = false;
        if (scales.length > 1) {
            const lo = Math.min(...scales), hi = Math.max(...scales);
            drift = (lo > 0) && ((hi / lo) > 1.02);
        }

        try { if (g.rescale) g.rescale(); } catch (e) { }
        try { if (g.wake) g.wake(); } catch (e) { }

        const n = usable.length;
        let text = n + ' track' + (n === 1 ? '' : 's') + ' now start at the same left edge'
            + (moved.length ? ('; ' + moved.length + ' moved') : ', and none had to move')
            + '.';
        if (skipped) {
            text += ' ' + skipped + ' had no layout to move and ' + (skipped === 1 ? 'was' : 'were')
                + ' left alone.';
        }
        if (scale > 0) {
            text += ' They are drawn at one scale, so the same offset in each sits at the '
                + 'same place across.';
        } else if (drift) {
            // The honest half. Lining up the left edge of two tracks drawn at different
            // bases per pixel makes them agree at one point and nowhere else.
            text += ' Their scales still differ, so they agree at the left edge and drift '
                + 'apart to the right: ask to line them up at the same scale as well if you '
                + 'are reading across.';
        }
        return { aligned: n, moved: moved.length, names: moved, x: x,
            sameScale: scale > 0, drift: drift, text: text };
    })();
}
