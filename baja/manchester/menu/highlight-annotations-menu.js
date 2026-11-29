function (graph, track, range) {

    // HIGHLIGHT ANNOTATIONS. The rows for the "Highlight annotations" submenu, as a list,
    // so the selection menu and the track menu can both nest it and cannot drift apart.
    //   const rows = await exec('baja/manchester/menu/highlight-annotations-menu.js', graph, track, range);
    //
    // TWO KINDS OF ROW, and the difference matters enough to be said in the menu itself:
    //
    //   - the kinds already annotated on the track (exons, introns, SNPs, mutations, RBP
    //     sites). Highlighting one paints what is there. It is a TRACK-wide highlight: the
    //     renderer walks every annotation of that type, not the ones inside a selection, so
    //     a row here that claimed to be scoped to the selected range would be lying about
    //     what the canvas does.
    //
    //   - polyA, which is not annotated until something goes and finds it. The row runs the
    //     hexamer scan over the SELECTED RANGE, marks what it finds and leaves the track
    //     highlighting it. That row says it scans, because a row that reads "polyA" beside
    //     "Exons" would suggest the track already knows where the signals are.
    //
    // EVERY ROW REPORTS WHAT IT DID, including nothing. The old highlight menu set a flag
    // and repainted; a type with no annotations on the track and a type with no highlighter
    // to draw it both came out as a canvas that did not change, which is the hardest result
    // there is to tell from a broken button.
    return (async () => {
        const say = (m) => { try { graph.setMessage(' ' + m + ' '); } catch (e) { } };
        const t = track;
        if (!t) return [{ label: 'No track selected', header: true }];

        const can = (() => {
            try {
                if (typeof t.highlightableFeatures === 'function') return t.highlightableFeatures('annotations');
            } catch (e) { }
            return null;
        })();
        const drawable = (feature) => (can == null) ? true : (can.indexOf(feature) >= 0);

        const countOf = (feature) => {
            try { return (t.annotations || []).filter((a) => a && a.type === feature).length; } catch (e) { return 0; }
        };

        // ONE ROW FOR AN ALREADY-ANNOTATED KIND. Counted before it is highlighted so the
        // count in the label is the number the canvas is about to paint, and a kind with
        // none of them is still offered -- greyed out would hide that the track HAS no
        // exons, which is itself the answer to why nothing lit up.
        const mark = (label, feature) => {
            const n = countOf(feature);
            return {
                label: label + (n ? ('   ' + n.toLocaleString()) : '   none on this track'),
                move: () => { },
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    if (!n) {
                        say('No ' + label.toLowerCase() + ' are annotated on ' + (t.name || 'this track')
                            + ', so there is nothing to highlight. Highlighting paints annotations that '
                            + 'are already there; it does not go and find them.');
                        return;
                    }
                    let ok = false;
                    try { ok = (t.highlightFeature('annotations', feature) !== false); } catch (e) { ok = false; }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    if (!ok) {
                        say('There is no highlighter for ' + feature + ', so the ' + n + ' of them on '
                            + (t.name || 'this track') + ' cannot be painted. Nothing was changed.');
                        return;
                    }
                    say('Highlighting ' + n.toLocaleString() + ' ' + label.toLowerCase()
                        + ' across ' + (t.name || 'this track') + '.');
                }
            };
        };

        const lo = range ? Math.round(Math.min(+range.start, +range.end)) : null;
        const hi = range ? Math.round(Math.max(+range.start, +range.end)) : null;
        const span = (lo != null && hi != null && hi > lo) ? (hi - lo) : null;
        const scope = span ? (span.toLocaleString() + ' nt selected') : 'the whole track';

        // POLYA. The scan, not a flag: see the file it calls. Canonical and variant are two
        // rows rather than one row and a question, because they are two different scans and
        // the difference -- about 73% of real sites against about 95%, at several times the
        // chance rate -- is the thing being chosen between.
        const polya = (label, variants) => ({
            label: label,
            move: () => { },
            click: async () => {
                try { graph.showSideMenu(null); } catch (e) { }
                if (!drawable('polyA')) {
                    say('This track has no polyA highlighter, so a scan would mark the signals '
                        + 'without being able to paint them. Nothing was scanned.');
                    return;
                }
                try {
                    await exec('baja/bio/polya/polya-signals.js', graph, t,
                        (span ? { start: lo, end: hi } : null), { variants: !!variants });
                } catch (e) {
                    say('The polyA scan failed: ' + (e && e.message ? e.message : e));
                }
            }
        });

        const rows = [
            { label: 'Highlight on ' + (t.name || 'track'), header: true },
            polya('polyA signals over ' + scope + '…', false),
            polya('polyA signals, variant hexamers too…', true),
            { label: 'Already annotated · highlighted across the track', header: true },
            mark('Exons', 'Exon'),
            mark('Introns', 'Intron'),
            mark('SNPs', 'snp'),
            mark('Mutations', 'mutation-annotation'),
            mark('RBP sites', 'rna-binding'),
            {
                label: 'Clear highlights',
                move: () => { },
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    try { t.clearHighlights(); } catch (e) { }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    // The polyA MARKS are annotations and outlive the highlight on purpose:
                    // clearing a highlight should not throw away a scan's findings, and the
                    // row that removes them says so in its own words below.
                    say('Highlights cleared on ' + (t.name || 'this track')
                        + '. Any polyA signals found by a scan are still marked — they are '
                        + 'annotations, not a highlight.');
                }
            },
            {
                label: 'Remove the polyA marks',
                move: () => { },
                click: async () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    const before = (t.annotations || []).length;
                    try {
                        t.annotations = (t.annotations || []).filter((a) => !(a && a.type === 'polyA'));
                    } catch (e) { }
                    const gone = before - ((t.annotations || []).length);
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    say(gone
                        ? ('Removed ' + gone + ' polyA mark' + (gone === 1 ? '' : 's') + ' from '
                            + (t.name || 'this track') + '.')
                        : ('There are no polyA marks on ' + (t.name || 'this track') + ' to remove.'));
                }
            }
        ];
        return rows;
    })();
}
