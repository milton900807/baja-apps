function (graph, opts) {

    // COMPOUNDS THAT ARE THE SAME COMPOUND TWICE.
    //   const r = await exec('baja/bio/duplicate-compounds.js', graph, { action: 'find' });
    //   const r = await exec('baja/bio/duplicate-compounds.js', graph, { action: 'remove' });
    //
    // Running a walk twice, pasting a plate twice, loading a design that was already on the
    // board: the compounds pile up in the same places and nothing on the canvas says which
    // of two bars drawn on top of each other is which.
    //
    // WHAT COUNTS AS A DUPLICATE IS A DECISION AND IT IS WRITTEN DOWN. Two compounds are
    // the same one when they are ON THE SAME TRACK, over the SAME SPAN, with the SAME
    // sequence. Not "same sequence anywhere": the same oligo placed against two transcripts
    // is two facts about two targets, and collapsing them would quietly delete a
    // comparison. Not "same span" alone either: two different chemistries over one site is
    // exactly what a walk produces on purpose.
    //
    // THE ONE THAT IS KEPT IS THE FIRST. Order on the track is the order they arrived, so
    // the survivor is the earliest placement and the later copies go. Anything the copies
    // carry that the first does not -- a name, off-target results -- is reported rather
    // than merged, because merging two records into one is a judgment this cannot make.
    //
    // FIND AND REMOVE ARE THE SAME WALK. The only difference is whether anything is deleted,
    // so what remove takes out is exactly what find showed.
    //
    // Resolves { ok, groups: [{ trackName, span, sequence, count, keep, drop[] }],
    //            duplicates, removed, compounds, tracks, note }

    return (async () => {
        const O = opts || {};
        const remove = ('' + (O.action || 'find')).toLowerCase() === 'remove';
        const tracks = ((graph && graph.track) || []).filter(Boolean);
        if (!tracks.length) return { ok: false, reason: 'There are no tracks on the canvas.', groups: [] };

        const num = (v) => (v == null || !isFinite(+v)) ? null : Math.round(+v);
        // The sequence a compound actually is. synthesisSequence carries the chemistry, so
        // two compounds differing only in chemistry are NOT duplicates and must not be
        // keyed together; where it is missing the bases are the best the record offers.
        const seqOf = (o) => ('' + (o.synthesisSequence || o.sequence || o.bases || '')).trim();

        let total = 0;
        const groups = [];
        for (const t of tracks) {
            const list = (t.oligos || []).filter(Boolean);
            total += list.length;
            if (list.length < 2) continue;
            const seen = new Map();
            for (const o of list) {
                const lo = num(Math.min(+o.xi, +(o.xf != null ? o.xf : o.xi)));
                const hi = num(Math.max(+o.xi, +(o.xf != null ? o.xf : o.xi)));
                const key = lo + ':' + hi + ':' + seqOf(o).toUpperCase() + ':'
                    + ('' + (o.type || '')).toUpperCase();
                if (!seen.has(key)) seen.set(key, []);
                seen.get(key).push(o);
            }
            for (const [key, members] of seen) {
                if (members.length < 2) continue;
                const first = members[0];
                const dropped = members.slice(1);
                const lo = num(Math.min(+first.xi, +(first.xf != null ? first.xf : first.xi)));
                const hi = num(Math.max(+first.xi, +(first.xf != null ? first.xf : first.xi)));
                // NAMES THAT DIFFER ARE WORTH SEEING. Identical placements with different
                // names usually mean two runs that labelled the same design differently, and
                // keeping the first silently loses the other label.
                const names = [];
                for (const m of members) {
                    const n = ('' + (m.name || m.id || '')).trim();
                    if (n && names.indexOf(n) < 0) names.push(n);
                }
                groups.push({
                    trackName: t.name || '(unnamed)', track: t,
                    span: [lo, hi], sequence: seqOf(first), type: first.type || null,
                    count: members.length, keep: first, drop: dropped,
                    names: names, names_differ: names.length > 1
                });
            }
        }

        // ---- WHERE THIS AND THE CANVAS PART COMPANY -------------------------------------
        //
        // baja/bio/track.js already has a definition of "duplicate compound": it flags
        // o.__dupSeq each frame and draws those as a maroon stick with a yellow glow. Its
        // key is sequence + START position, and it looks at neither the END nor the type.
        // This one keys on the whole span, the sequence and the type, so the two can
        // disagree in both directions -- a stick drawn maroon that is not in this list, and
        // in principle the reverse.
        //
        // THE STRICTER KEY WINS HERE BECAUSE THIS ONE DELETES. Two compounds sharing a start
        // and a sequence but differing in length or type are different compounds, and
        // removing one on the canvas's looser key would be a destructive false positive.
        // But a maroon stick missing from this list is a question someone will ask, so it is
        // counted and said rather than left to be noticed.
        let flaggedElsewhere = 0;
        try {
            const inGroups = new Set();
            for (const g of groups) { inGroups.add(g.keep); for (const d of g.drop) inGroups.add(d); }
            for (const t of tracks) {
                for (const o of ((t && t.oligos) || [])) {
                    if (o && o.__dupSeq && !inGroups.has(o)) flaggedElsewhere++;
                }
            }
        } catch (e) { flaggedElsewhere = 0; }

        const dupes = groups.reduce((n, g) => n + g.drop.length, 0);
        let removed = 0;
        if (remove && dupes) {
            for (const g of groups) {
                const gone = new Set(g.drop);
                const t = g.track;
                try {
                    t.oligos = (t.oligos || []).filter((o) => !gone.has(o));
                    removed += g.drop.length;
                } catch (e) { }
            }
            try { if (graph.wake) graph.wake(); } catch (e) { }
        }

        const nm = (n) => (+n || 0).toLocaleString();
        const differing = groups.filter((g) => g.names_differ).length;
        const note = 'Two compounds count as the same one when they are on the same track, '
            + 'over the same span, with the same sequence and the same type. The same oligo '
            + 'against two different transcripts is two facts and is left alone; two '
            + 'chemistries over one site is what a walk makes on purpose and is left alone '
            + 'too. The copy that is kept is the first on the track, which is the earliest '
            + 'placement.'
            + (flaggedElsewhere ? (' ' + nm(flaggedElsewhere) + ' compound'
                + (flaggedElsewhere === 1 ? ' is' : 's are') + ' drawn on the canvas as '
                + 'duplicated but not listed here: the canvas flags a repeat by sequence and '
                + 'START position alone, ignoring length and type, and this does not remove on '
                + 'that looser test because two compounds sharing a start and a sequence but '
                + 'differing in length or type are different compounds.') : '')
            + (differing ? (' ' + nm(differing) + ' group'
                + (differing === 1 ? ' has' : 's have') + ' copies under more than one name, '
                + 'listed below: only the first name survives.') : '');

        return {
            ok: true, groups: groups, duplicates: dupes, removed: removed,
            flagged_on_canvas_only: flaggedElsewhere,
            compounds: total, tracks: tracks.length,
            headline: dupes
                ? (remove
                    ? (nm(removed) + ' duplicate compound' + (removed === 1 ? '' : 's')
                        + ' removed from ' + nm(groups.length) + ' place'
                        + (groups.length === 1 ? '' : 's') + '; ' + nm(total - removed)
                        + ' remain.')
                    : (nm(dupes) + ' duplicate compound' + (dupes === 1 ? '' : 's') + ' across '
                        + nm(groups.length) + ' place' + (groups.length === 1 ? '' : 's')
                        + ', out of ' + nm(total) + ' on the canvas.'))
                : ('No duplicates: all ' + nm(total) + ' compound'
                    + (total === 1 ? '' : 's') + ' on the canvas differ in track, span, '
                    + 'sequence or type.'),
            note: note
        };
    })();
}
