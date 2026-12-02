function (graph, options) {

    // SELECT THE COMPOUNDS BY WHETHER THEY ARE ALLELE-SELECTIVE.
    //
    //   exec('.../select-compounds-on-reference.js', graph, { mode: 'selective' })
    //
    //   mode   'selective'      the target is the MUTANT reading of the sequence under it and
    //                           not the reference reading, so it binds the mutant copy and
    //                           not the wild-type one
    //          'not_selective'  the target is the REFERENCE reading, so it binds the wild-type
    //                           allele exactly as well as the mutant one (the default)
    //   track  a track name to limit it to; omit for every open track
    //   add    true to add to the current selection rather than replace it
    //   markOnly  work out every verdict and draw the AS badges, changing no selection
    //
    // The verdict comes from baja/bio/compound-target-match.js, which reads the compound's
    // target sequence, finds the variants it sits on, builds what the two copies read across
    // it, and says which one the target matches. A compound with NO variant under it is
    // neither: the question does not apply, and an earlier version of this answered it anyway.
    //
    // THIS IS NOT THE allele_only FILTER on select_compounds. That one keeps compounds the
    // allele-selective designer MARKED selective, so it cannot speak for a compound that was
    // pasted, imported or placed by hand. This asks the sequences, so it answers for all of
    // them, and where the two disagree this one reflects what is on the canvas now.

    return (async () => {
        const o = options || {};
        const mode = (o.mode === 'selective') ? 'selective' : 'not_selective';

        // WHAT THE REST OF THEM WERE, built once for both the marking and the selecting paths.
        // Every outcome is named rather than folded into "the others", because they are
        // different facts about a library and a count that hides them invites the wrong
        // conclusion: a canvas where nothing is selective because nothing sits on a variant
        // reads identically to one where nothing is selective because every design missed.
        const tailOf = (found, forMode) => {
            const rest = [];
            const other = (forMode === 'selective') ? found.notSelective.length : found.selective.length;
            if (other) {
                rest.push(other + ' ' + (forMode === 'selective'
                    ? 'target the reference instead'
                    : 'are allele-selective'));
            }
            if (found.noVariant.length) {
                rest.push(found.noVariant.length + ' sit on no variant, so the question does not apply to '
                    + (found.noVariant.length === 1 ? 'it' : 'them'));
            }
            if (found.both.length) {
                rest.push(found.both.length + ' read the same on both copies, so '
                    + (found.both.length === 1 ? 'it discriminates' : 'they discriminate') + ' nothing');
            }
            if (found.neither.length) {
                rest.push(found.neither.length + ' match neither copy');
            }
            if (found.unknown.length) {
                rest.push(found.unknown.length + ' could not be compared ('
                    + found.unknown.slice(0, 2).map((u) => u.result.name + ': ' + u.result.why).join('; ')
                    + (found.unknown.length > 2 ? '; and others' : '') + ')');
            }
            return rest.length ? (' Of the rest, ' + rest.join('; ') + '.') : '';
        };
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

        // The open tracks go in too, so a compound whose variants are on ANOTHER track is
        // reported as that rather than as having no variant under it.
        const found = M.scan(rows, graph.track || []);

        // MARK ONLY: work out every verdict and draw the AS badges, without touching the
        // selection. On a canvas of 210 compounds the badge is the useful part -- it says
        // which ones discriminate at a glance, where a selection says how many.
        if (o.markOnly) {
            const n = found.selective.length;
            try {
                graph.setMessage(' ' + (n
                    ? (n + ' of ' + rows.length + ' compound' + (rows.length === 1 ? '' : 's')
                        + ' marked AS: the target is the mutant reading of the sequence under them.')
                    : 'None of these compounds is allele-selective, so no AS badge was drawn.')
                    + tailOf(found, 'selective') + ' ');
            } catch (e) { }
            try { if (graph.wake) graph.wake(); } catch (e) { }
            return {
                ok: true, marked: n, scanned: rows.length,
                selective: found.selective.length, notSelective: found.notSelective.length,
                both: found.both.length, neither: found.neither.length,
                noVariant: found.noVariant.length, unanswered: found.unknown.length
            };
        }

        const hits = (mode === 'selective') ? found.selective : found.notSelective;

        // THROUGH THE ONE SELECTOR. setSelectedCompounds only assigns the array: what makes a
        // compound selected is its own flag, and the selection window is reconciled from that
        // flag by syncSelectionWindow. Done here by hand, this reported a selection that was
        // nowhere on the screen. See baja/chem/select-compounds-set.js.
        let picked = 0;
        if (hits.length) {
            let did = null;
            try {
                did = await exec('baja/chem/select-compounds-set.js', graph,
                    hits.map((h) => ({ o: h.o, t: h.t })), { add: !!o.add });
            } catch (e) {
                const why = 'Could not change the selection: ' + e;
                try { graph.setMessage(' ' + why + ' '); } catch (e2) { }
                return { ok: false, why: why, selected: 0 };
            }
            // The count said is the number that actually took the selection, not the number
            // that matched: those two differing is the whole reason that file exists.
            picked = (did && did.drawn) || 0;
        }

        const tail = tailOf(found, mode);

        if (picked) {
            try {
                graph.setMessage(' Selected ' + picked + ' of ' + rows.length + ' compound'
                    + (rows.length === 1 ? '' : 's') + ': '
                    + (mode === 'selective'
                        ? 'the target is the mutant reading of the sequence under them and not the reference one, so they bind the mutant copy only.'
                        : 'the target is the reference reading, so they bind the wild-type allele as well as the mutant one.')
                    + tail + ' ');
            } catch (e) { }
        } else if (hits.length) {
            // Found but not selected. add mode swallows a throw per compound, so all of them
            // failing left the search succeeding and the selection quietly unchanged.
            try {
                graph.setMessage(' Found ' + hits.length + ' compound' + (hits.length === 1 ? '' : 's')
                    + ' but could not add ' + (hits.length === 1 ? 'it' : 'them')
                    + ' to the selection, so the selection is unchanged. ');
            } catch (e) { }
        } else {
            // NOTHING MATCHED IS A FINDING, and which finding depends on why. The old selection
            // is left alone rather than cleared, so a search that found nothing does not also
            // lose what was in hand.
            const none = (mode === 'selective')
                ? 'None of these compounds is allele-selective.'
                : 'None of these compounds targets the reference.';
            // SHOW THE WORKING WHEN THERE IS NOTHING TO SHOW. A bare "none" over 210 compounds
            // is indistinguishable from a bug, and chasing that difference by guessing is how
            // this feature took five attempts. One worked example -- the read that was
            // compared, and what the two copies actually read across it -- turns the next
            // question into data.
            let eg = '';
            try {
                const first = (found.notSelective[0] || found.selective[0] || found.both[0]
                    || found.neither[0] || found.noVariant[0] || found.unknown[0]);
                const v = first && first.result;
                if (v && v.reference && v.mutant) {
                    eg = ' For example ' + v.name + ': it reads ' + v.target
                        + ', the reference copy is ' + v.reference + ' and the mutant copy is '
                        + v.mutant + ' (' + v.reading + ', '
                        + v.refMismatches + ' off the reference and ' + v.mutMismatches
                        + ' off the mutant).';
                } else if (v && v.why) {
                    eg = ' For example ' + v.name + ': ' + v.why + '.';
                }
            } catch (e) { eg = ''; }
            try { graph.setMessage(' ' + none + tail + eg + ' '); } catch (e) { }
        }

        return {
            ok: true, mode: mode, selected: picked, scanned: rows.length,
            selective: found.selective.length, notSelective: found.notSelective.length,
            both: found.both.length, neither: found.neither.length,
            noVariant: found.noVariant.length, unanswered: found.unknown.length,
            unknown: found.unknown.map((u) => ({ name: u.result.name, why: u.result.why }))
        };
    })();
}
