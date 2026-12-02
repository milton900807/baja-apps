function (graph, options) {

    // SELECT THE COMPOUNDS WHOSE TARGET IS THE SEQUENCE UNDER THEM.
    //
    //   exec('baja/manchester/menu/select-compounds-on-reference.js', graph, { mode: 'same' })
    //
    //   mode   'same'    the target sequence IS the track sequence -- these discriminate
    //                    nothing and are the answer to "find all compounds that are not
    //                    allele selective" (the default)
    //          'differ'  the target differs from the track somewhere, so there is at least
    //                    one base of discrimination
    //   track  a track name to limit it to; omit for every open track
    //   add    true to add to the current selection rather than replace it
    //
    // A compound that targets the reference binds the wild-type allele exactly as well as the
    // mutant one, so it is not allele-selective whatever the design was meant to be. That is
    // decided from the two sequences by baja/bio/compound-target-match.js, which measures the
    // reading rather than assuming it -- see the comment there, and chem-draw.js, for why a
    // plain string comparison gets every minus-strand gene backwards.
    //
    // THIS IS NOT THE allele_only FILTER. That one reads cmp.alleleSelective, a record the
    // allele-selective designer wrote, and keeps compounds it marked selective. This asks the
    // sequences and so also answers for compounds that were pasted, imported or placed by
    // hand and carry no design record at all. The two can disagree -- a design intended to be
    // selective whose discriminating base was later edited away still carries the record --
    // and when they do, this one is the one that reflects what is on the canvas now.

    return (async () => {
        const o = options || {};
        const mode = (o.mode === 'differ') ? 'differ' : 'same';
        const M = await exec('baja/bio/compound-target-match.js');

        const want = ('' + (o.track || '')).trim().toLowerCase();
        const rows = [];
        for (const t of (graph.track || [])) {
            if (want && ('' + (t.name || '')).toLowerCase().indexOf(want) < 0) continue;
            for (const c of (t.oligos || [])) rows.push({ o: c, t: t });
        }
        if (!rows.length) {
            const why = want
                ? ('No compounds on a track matching "' + o.track + '".')
                : 'There are no compounds on the open tracks.';
            try { graph.setMessage(' ' + why + ' '); } catch (e) { }
            return { ok: false, why: why, selected: 0 };
        }

        const found = M.scan(rows);
        const hits = (mode === 'same') ? found.same : found.differ;

        // SELECTED FIRST, COUNTED FROM WHAT WAS SELECTED. Reporting a number worked out
        // before the call is the shape that has bitten this editor in four places; the count
        // said is the length of the list actually handed over.
        let picked = 0;
        if (hits.length) {
            try {
                if (o.add && typeof graph.addOligoToSelection === 'function') {
                    for (const h of hits) { try { graph.addOligoToSelection(h.o, h.t); picked++; } catch (e) { } }
                } else {
                    const sel = hits.map((h) => ({ o: h.o, t: h.t }));
                    graph.setSelectedCompounds(sel);
                    picked = sel.length;
                }
                graph.currentShape = null;
                try { if (graph.wake) graph.wake(); } catch (e) { }
            } catch (e) {
                const why = 'Could not change the selection: ' + e;
                try { graph.setMessage(' ' + why + ' '); } catch (e2) { }
                return { ok: false, why: why, selected: 0, same: found.same.length, differ: found.differ.length };
            }
        } else if (found.same.length || found.differ.length) {
            // Nothing matched is a FINDING, and saying it that way is the difference between
            // an answer and a failure. The old selection is left alone rather than cleared,
            // so a search that found nothing does not also lose what was in hand.
            //
            // Said only when something was actually COMPARED. With every compound unreadable
            // this used to announce that they all differ from the sequence under them, which
            // is not a finding about the sequences at all -- nothing was read, so nothing
            // differs. The report below says that instead.
            try {
                graph.setMessage(' ' + (mode === 'same'
                    ? 'Every compound that could be compared differs from the sequence under it, so none of them targets the reference: there is nothing that is not allele-selective here. '
                    : 'Every compound that could be compared targets the sequence under it exactly, so none of them discriminates. '));
            } catch (e) { }
        }

        // THE ONES NOBODY COULD READ ARE NAMED, not folded into the other answer. A compound
        // with no target sequence, or one spanning an applied deletion, is a different fact
        // from a compound that discriminates, and a selection that quietly swallowed the
        // difference would be trusted when it should not be.
        if (picked) {
            let msg = 'Selected ' + picked + ' of ' + rows.length + ' compound'
                + (rows.length === 1 ? '' : 's') + ': '
                + (mode === 'same'
                    ? 'the target sequence is the sequence under them, so they do not discriminate the allele.'
                    : 'the target differs from the sequence under them.');
            if (found.unknown.length) {
                msg += ' ' + found.unknown.length + ' could not be compared and '
                    + (found.unknown.length === 1 ? 'is' : 'are') + ' not in the selection ('
                    + found.unknown.slice(0, 3).map((u) => u.result.name + ': ' + u.result.why).join('; ')
                    + (found.unknown.length > 3 ? '; and others' : '') + ').';
            }
            try { graph.setMessage(' ' + msg + ' '); } catch (e) { }
        } else if (hits.length) {
            // FOUND BUT NOT SELECTED. add mode goes compound by compound and swallows a
            // throw per compound, so every one of them failing left hits.length set, picked
            // at zero, and NOTHING SAID -- the search succeeded and the selection silently
            // did not happen. That is the same shape as reporting a delete that did not
            // delete, and it is reported rather than left to be noticed.
            try {
                graph.setMessage(' Found ' + hits.length + ' compound' + (hits.length === 1 ? '' : 's')
                    + ' but could not add ' + (hits.length === 1 ? 'it' : 'them')
                    + ' to the selection, so the selection is unchanged. ');
            } catch (e) { }
        } else if (found.unknown.length) {
            try {
                graph.setMessage(' None could be compared: ' + found.unknown[0].result.why
                    + (found.unknown.length > 1 ? ' (and ' + (found.unknown.length - 1) + ' more). ' : '. '));
            } catch (e) { }
        }

        return {
            ok: true, mode: mode, selected: picked, scanned: rows.length,
            same: found.same.length, differ: found.differ.length,
            unanswered: found.unknown.length,
            // Named rather than counted, so a caller can report WHICH and why.
            unknown: found.unknown.map((u) => ({ name: u.result.name, why: u.result.why }))
        };
    })();
}
