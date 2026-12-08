function (graph, options) {

    // SELECT THE COMPOUNDS BY WHETHER THEY ARE ALLELE-SELECTIVE.
    //
    //   exec('.../select-compounds-on-reference.js', graph, { mode: 'selective' })
    //
    //   mode   'selective'         the target is the MUTANT reading of the sequence under it
    //                              and not the reference reading, so it binds the mutant copy
    //                              and not the wild-type one
    //          'not_selective'     everything else that could be answered: the complement of
    //                              selective, which is what the words mean (the default)
    //          'targets_reference' the narrower reading: its target IS the reference read at a
    //                              variant it sits on, so it binds the wild-type allele just
    //                              as well -- a design that went wrong, as against one that
    //                              was never about an allele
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
        // WHERE THE ANSWER GOES. setResultMessage puts it in the result area, which stays;
        // setMessage is a toast that fades. This file reports a six-way breakdown of a library
        // -- how many discriminate, how many sit on no variant, how many could not be compared
        // and why -- and all of it was going to the toast, so a selection that came back empty
        // looked like nothing happening at all and the reason was gone before it could be read.
        // Every message here now goes to the place that keeps it, falling back to the toast on
        // an older graph that has no result area.
        const say = (m) => {
            try { (graph.setResultMessage || graph.setMessage).call(graph, ' ' + m + ' '); }
            catch (e) { }
        };
        // The same destination for the calls that already build their own padded string.
        const say__raw = (m) => {
            try { (graph.setResultMessage || graph.setMessage).call(graph, m); } catch (e) { }
        };

        const MODES = ['selective', 'not_selective', 'targets_reference'];
        const mode = (MODES.indexOf(o.mode) >= 0) ? o.mode : 'not_selective';

        // WHAT THE REST OF THEM WERE, built once for both the marking and the selecting paths.
        // Every outcome is named rather than folded into "the others", because they are
        // different facts about a library and a count that hides them invites the wrong
        // conclusion: a canvas where nothing is selective because nothing sits on a variant
        // reads identically to one where nothing is selective because every design missed.
        const tailOf = (found, forMode) => {
            const rest = [];
            // For the complement mode the composition is already spelled out beside the count,
            // so only the selective ones and the unanswerable ones are left to report.
            const wide = (forMode === 'not_selective');
            const other = (forMode === 'selective') ? found.notSelective.length : found.selective.length;
            if (other) {
                rest.push(other + ' ' + (forMode === 'selective'
                    ? 'target the reference instead'
                    : 'are allele-selective'));
            }
            if (!wide && found.noVariant.length) {
                rest.push(found.noVariant.length + ' sit on no variant, so the question does not apply to '
                    + (found.noVariant.length === 1 ? 'it' : 'them'));
            }
            if (!wide && found.both.length) {
                rest.push(found.both.length + ' read the same on both copies, so '
                    + (found.both.length === 1 ? 'it discriminates' : 'they discriminate') + ' nothing');
            }
            if (!wide && found.neither.length) {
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
            try { say__raw(' ' + why + ' '); } catch (e) { }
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
                say__raw(' ' + (n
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

        // NOT ALLELE-SELECTIVE MEANS NOT ALLELE-SELECTIVE.
        //
        // This used to select only the compounds whose target IS the reference read at a
        // variant they sit on, which is a narrower thing than the words say. On a real canvas
        // -- 210 compounds, 155 of them selective -- the other 55 are mostly compounds tiled
        // across the region with no variant under them at all. They are not allele-selective;
        // they were in neither answer, so asking for the non-selective ones selected nothing
        // and the arithmetic did not add up.
        //
        // So not_selective is now the complement: every compound the question could be
        // answered for that is not selective. The finer distinction is still worth having and
        // is kept as targets_reference, because "its target is the wild-type read at a variant
        // it sits on" and "it does not discriminate anything" are different facts about a
        // design -- the first is a design that went wrong, the second is a design that was
        // never about an allele.
        //
        // The ones that could NOT be answered stay out of both. A maybe swept into an answer
        // is the thing this file has been careful about throughout, and it is why the counts
        // can still fall short of the total: the message says by how many and why.
        let hits;
        if (mode === 'selective') hits = found.selective;
        else if (mode === 'targets_reference') hits = found.notSelective;
        else {
            hits = found.notSelective
                .concat(found.noVariant)
                .concat(found.both)
                .concat(found.neither);
        }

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
                try { say__raw(' ' + why + ' '); } catch (e2) { }
                return { ok: false, why: why, selected: 0 };
            }
            // The count said is the number that actually took the selection, not the number
            // that matched: those two differing is the whole reason that file exists.
            picked = (did && did.drawn) || 0;
        }

        const tail = tailOf(found, mode);

        if (picked) {
            // WHAT THE SELECTION IS MADE OF. "55 compounds" is a number; "41 sit on no variant
            // and 14 target the reference" is an answer, and on a tiled design those are very
            // different findings about the library.
            let what;
            if (mode === 'selective') {
                what = 'the target is the mutant reading of the sequence under them and not the '
                    + 'reference one, so they bind the mutant copy only.';
            } else if (mode === 'targets_reference') {
                what = 'the target is the reference reading at a variant they sit on, so they '
                    + 'bind the wild-type allele as well as the mutant one.';
            } else {
                const bits = [];
                if (found.notSelective.length) bits.push(found.notSelective.length + ' target the reference');
                if (found.noVariant.length) bits.push(found.noVariant.length + ' sit on no variant at all');
                if (found.both.length) bits.push(found.both.length + ' read the same on both copies');
                if (found.neither.length) bits.push(found.neither.length + ' match neither copy');
                what = 'none of them discriminates an allele'
                    + (bits.length ? (' \u2014 ' + bits.join(', ') + '.') : '.');
            }
            say('Selected ' + picked + ' of ' + rows.length + ' compound'
                + (rows.length === 1 ? '' : 's') + ': ' + what + tail);
        } else if (hits.length) {
            // Found but not selected. add mode swallows a throw per compound, so all of them
            // failing left the search succeeding and the selection quietly unchanged.
            try {
                say__raw(' Found ' + hits.length + ' compound' + (hits.length === 1 ? '' : 's')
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
            try { say__raw(' ' + none + tail + eg + ' '); } catch (e) { }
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
