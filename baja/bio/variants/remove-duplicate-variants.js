function (graph, tracks, opts) {

    // THE SAME MUTATION, LOADED TWICE.
    //   await exec('baja/bio/variants/remove-duplicate-variants.js', graph, [track],
    //              { by: 'nucleotide' });
    //
    // Loading ClinVar over a track that already carries it, or two overlapping sets, leaves
    // the same change on the canvas more than once: two lollipops on one base, two cards
    // saying the same thing, and every count on the canvas inflated by however many times
    // the set was loaded. Nothing in the editor could find them.
    //
    // WHAT COUNTS AS THE SAME is the whole question, and there are two answers that are
    // both right for different questions.
    //
    //   NUCLEOTIDE   the same change at the same base: position, kind, reference and
    //                alternate all equal. These are the same variant, full stop, and
    //                dropping the extra copies loses nothing at all.
    //
    //   PEPTIDE      the same residue substitution, A315T and A315T, whatever path through
    //                the codon got there. These are NOT the same variant: c.943G>A and
    //                c.943G>C can both give A315T, and they differ in the nucleotide, in
    //                what a guide or an ASO would have to do, and often in the evidence
    //                behind them. Collapsing them is a real decision and it throws
    //                something away, so it is never the default and the report names each
    //                nucleotide change that was dropped rather than reporting a count.
    //
    // WHICH COPY STAYS is not arbitrary either. Duplicates are rarely identical in what
    // they CARRY: one copy usually came from a set with clinical significance and a
    // condition on it and the other from a bare position list. The copy that knows the
    // most is kept, so de-duplicating a canvas never costs an annotation.
    //
    // Nothing here is clever about near-misses: a 3 bp deletion and a 4 bp deletion at the
    // same base are two variants, and this will say so by leaving both.

    return (async () => {
        const o = opts || {};
        const by = ('' + (o.by || 'nucleotide')).toLowerCase();
        // quiet: the caller is going to say what happened itself, in its own words. The variant
        // menu's Merge item does, because it is reporting on ONE marker rather than on a sweep of
        // the canvas -- and two messages, one overwriting the other, leaves whichever landed last
        // on screen and no way to tell which that was.
        const say = (m) => {
            if (o.quiet) return;
            try { graph.setResultMessage(' ' + m + ' '); }
            catch (e) { try { graph.setMessage(' ' + m + ' '); } catch (e2) { } }
        };
        const fmt = (n) => (Math.round(+n) || 0).toLocaleString();
        const refuse = (why) => { say(why); return { ok: false, why: why }; };

        const list = (Array.isArray(tracks) ? tracks : (tracks ? [tracks] : [])).filter(Boolean);
        if (!list.length) return refuse('No track to look at: open one, or name it.');
        if (by !== 'nucleotide' && by !== 'peptide' && by !== 'both') {
            return refuse('Duplicates can be matched by nucleotide, by peptide, or by both. '
                + '"' + by + '" is none of those.');
        }

        const dna = (x) => ('' + (x == null ? '' : x)).toUpperCase().replace(/U/g, 'T');
        // What a variant IS, as the canvas holds it. xf is in it because an indel's span is
        // part of the change: two deletions starting on the same base and ending elsewhere
        // are two deletions.
        const ntSig = (s) => [
            ('' + (s.type || 'snp')).toLowerCase(),
            Math.floor(+s.xi), Math.floor(+s.xf),
            dna(s.reference), dna(s.alternate != null ? s.alternate : s.sequence)
        ].join('|');

        // HOW MUCH A COPY KNOWS, so the one that is kept is the one worth keeping.
        const weight = (s) => {
            let w = 0;
            try {
                if (s.clinsig) w += 4;
                if (s.clindn) w += 2;
                if (s.name && !/^chr|^\d/.test('' + s.name)) w += 1;
                if (s.id) w += 1;
                if (s.quality != null) w += 1;
            } catch (e) { }
            return w;
        };

        const out = { ok: true, by: by, tracks: [], removed: 0, kept: 0, groups: [], filled: 0 };

        for (const t of list) {
            const snps = (t.snpindels || []).filter(Boolean);
            if (!snps.length) { out.tracks.push({ track: t, n: 0, removed: 0 }); continue; }

            // The peptide reading comes from the one place that reads variants as residue
            // substitutions, so "A315T" here and "A315T" in the motif report are the same
            // claim about the same codon.
            let pep = null;
            if (by === 'peptide' || by === 'both') {
                try {
                    const R = await exec('baja/bio/protein/variants-to-residues.js', t, {});
                    if (R && R.ok) {
                        pep = new Map();
                        for (const r of (R.list || [])) if (r && r.snp) pep.set(r.snp, r.spec);
                    }
                } catch (e) { pep = null; }
                if (!pep || !pep.size) {
                    return refuse(((t.name || 'This track')) + ': none of its variants can be '
                        + 'read as residue changes, so there is no peptide signature to match '
                        + 'on. That is what a track with no reading frame, or variants outside '
                        + 'the CDS, looks like. Matching by nucleotide still works.');
                }
            }

            const groups = new Map();
            for (const s of snps) {
                const keys = [];
                if (by === 'nucleotide' || by === 'both') keys.push('nt:' + ntSig(s));
                if (by === 'peptide' || by === 'both') {
                    const p = pep && pep.get(s);
                    // A variant with no residue reading is not a peptide duplicate of
                    // anything -- including of the other variants with no reading.
                    if (p) keys.push('pep:' + p);
                }
                if (!keys.length) continue;
                // WITH BOTH RULES AT ONCE, SAME MEANS SAME BY EITHER ONE, and that makes
                // one set rather than two overlapping ones. Three variants where the first
                // two share a nucleotide change and the third only shares the residue are
                // all the same mutation under this question, so joining a variant to
                // whichever group it happened to match FIRST was wrong: it left the third
                // one in a group of its own and reported no duplicate. Matching groups are
                // merged instead, and both keys point at the result.
                const found = [];
                for (const k of keys) {
                    const g = groups.get(k);
                    if (g && found.indexOf(g) < 0) found.push(g);
                }
                let bucket;
                if (!found.length) bucket = [];
                else {
                    bucket = found[0];
                    for (const g of found.slice(1)) {
                        for (const m of g) if (bucket.indexOf(m) < 0) bucket.push(m);
                        // Every key that pointed at the absorbed group now points here.
                        for (const [k, v] of groups) if (v === g) groups.set(k, bucket);
                    }
                }
                bucket.push(s);
                for (const k of keys) groups.set(k, bucket);
            }

            // Several keys point at one set, so the sets are taken once each.
            const seenB = new Set();
            const dupes = [...groups.entries()].filter(([, v]) => {
                if (v.length < 2 || seenB.has(v)) return false;
                seenB.add(v); return true;
            });
            if (!dupes.length) { out.tracks.push({ track: t, n: snps.length, removed: 0 }); continue; }

            const doomed = [];
            const mergedInto = [];
            for (const [key, members] of dupes) {
                // ONLY THE SET THE CALLER ASKED ABOUT, when it asked about one. The variant menu
                // offers this for the duplicate under the pointer, and running the whole canvas
                // from a menu item on one marker would take away variants somebody did not ask
                // about and was not looking at.
                if (o.only && members.indexOf(o.only) < 0) continue;
                const ranked = members.slice().sort((a, b) => weight(b) - weight(a));
                const keep = ranked[0];
                const drop = ranked.slice(1);

                // WHAT THE COPIES BEING DROPPED KNOW IS CARRIED ACROSS FIRST.
                //
                // Keeping the richest copy was most of the way there, and the comment above says
                // de-duplicating never costs an annotation -- but it did: two copies of one
                // change are rarely rich in the same places. A ClinVar record has the clinical
                // call and the condition; a change somebody described by hand has their words in
                // its comment and nothing else. Keeping the ClinVar copy threw away the note.
                //
                // ONLY INTO BLANKS. Nothing already on the keeper is overwritten, so the copy
                // that knows the most still decides every field it has an answer for, and the
                // rest are filled from whichever other copy knows. A field two copies disagree
                // about keeps the keeper's value: the alternative is choosing between two
                // sources on a field where they conflict, which is a judgement nothing here can
                // make and which would silently rewrite a clinical call.
                const filled = [];
                for (const other of drop) {
                    for (const f of ['clinsig', 'clindn', 'name', 'id', 'source', 'comment',
                        'structure', 'quality']) {
                        try {
                            const have = keep[f];
                            const has = (have !== undefined && have !== null && ('' + have) !== '');
                            const theirs = other[f];
                            const theyHave = (theirs !== undefined && theirs !== null
                                && ('' + theirs) !== '');
                            if (!has && theyHave) { keep[f] = theirs; filled.push(f); }
                        } catch (e) { }
                    }
                    // The annotation list is the one field where both copies' contents belong on
                    // the result: it is a bag of VCF-style fields, and two sources contribute
                    // different ones. Merged by field name, keeping the keeper's where both set
                    // the same one, for the reason above.
                    try {
                        const mine = Array.isArray(keep.annotations) ? keep.annotations.slice() : [];
                        const theirs = Array.isArray(other.annotations) ? other.annotations : [];
                        if (theirs.length) {
                            const nameOf = (a) => ('' + a).split('=')[0].toUpperCase();
                            const had = {};
                            for (const a of mine) had[nameOf(a)] = true;
                            let added = 0;
                            for (const a of theirs) {
                                if (had[nameOf(a)]) continue;
                                had[nameOf(a)] = true; mine.push(a); added++;
                            }
                            if (added) { keep.annotations = mine; filled.push('annotations'); }
                        }
                    } catch (e) { }
                }
                if (filled.length) mergedInto.push({ keep: keep, fields: filled });
                out.groups.push({
                    track: t, key: key,
                    kind: key.indexOf('pep:') === 0 ? 'peptide' : 'nucleotide',
                    label: key.replace(/^(nt|pep):/, ''),
                    n: members.length,
                    kept: keep,
                    dropped: drop,
                    // Which fields the keeper only has because another copy had them, so a
                    // report can say what a merge actually did rather than only what it removed.
                    filled: (mergedInto.length && mergedInto[mergedInto.length - 1].keep === keep)
                        ? mergedInto[mergedInto.length - 1].fields.slice() : [],
                    // For a peptide group the nucleotide changes differ, and that is the
                    // part worth printing rather than counting.
                    changes: members.map((s) => (dna(s.reference) || '?') + '>'
                        + (dna(s.alternate != null ? s.alternate : s.sequence) || '?')
                        + '@' + Math.floor(+s.xi))
                });
                doomed.push(...drop);
            }
            out.kept += (snps.length - doomed.length);
            for (const m of mergedInto) out.filled += m.fields.length;

            if (!o.dryRun && doomed.length) {
                try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
                const gone = new Set(doomed);
                let removed = 0;
                for (const s of doomed) {
                    // NOT "it did not throw", WHICH IS NOT THE SAME AS "it removed one".
                    // removesnp matches by identity and used to return nothing when it found
                    // nothing, so this counted a variant as removed whenever the call came back
                    // -- and the fallback below, which is what actually handles that case, never
                    // ran. It now reports, and a track class old enough not to is checked by
                    // looking at the array, which is the only thing that settles it.
                    let ok1 = false;
                    try {
                        const before = (t.snpindels || []).indexOf(s);
                        const said = t.removesnp(s);
                        const after = (t.snpindels || []).indexOf(s);
                        ok1 = (said === true) || (before >= 0 && after < 0);
                    } catch (e) { ok1 = false; }
                    if (!ok1) {
                        try {
                            const a = (t.snpindels || []);
                            const i = a.indexOf(s);
                            if (i >= 0) { a.splice(i, 1); ok1 = true; }
                        } catch (e) { ok1 = false; }
                    }
                    if (ok1) removed++;
                }
                // Anything the track would not let go of is still on the canvas, and a
                // report that counted it as removed would be wrong about what is on screen.
                const left = (t.snpindels || []).filter((s) => gone.has(s)).length;
                out.removed += removed - 0;
                out.tracks.push({ track: t, n: snps.length, removed: removed, stuck: left });
            } else {
                out.removed += doomed.length;
                out.tracks.push({ track: t, n: snps.length, removed: doomed.length, dryRun: true });
            }
        }

        try { if (graph.rescale) graph.rescale(); } catch (e) { }
        try { if (graph.wake) graph.wake(); } catch (e) { }

        const where = out.tracks.filter((x) => x.removed)
            .map((x) => (x.track.name || 'track') + ' (' + fmt(x.removed) + ' of ' + fmt(x.n) + ')')
            .join(', ');
        if (!out.removed) {
            say(list.map((t) => t.name || 'track').join(', ') + ': no duplicates by '
                + (by === 'both' ? 'nucleotide or peptide' : by) + '. Every variant on '
                + (list.length === 1 ? 'the track' : 'these tracks') + ' is a different change.');
            return out;
        }

        const pepGroups = out.groups.filter((g) => g.kind === 'peptide').length;
        say((o.dryRun ? 'Would remove ' : 'Removed ') + fmt(out.removed) + ' duplicate variant'
            + (out.removed === 1 ? '' : 's') + ' from ' + where + ', leaving ' + fmt(out.kept)
            + '. Matched by ' + (by === 'both' ? 'nucleotide and peptide' : by) + '; of each set '
            + 'the copy carrying the most (clinical significance, condition, an id) is the one '
            + 'kept, so nothing annotated was lost.'
            + (pepGroups ? (' ' + fmt(pepGroups) + ' of the sets matched on PEPTIDE only: those '
                + 'were different nucleotide changes giving the same residue, and the ones '
                + 'dropped are named in the report.') : '')
            + (o.dryRun ? ' Nothing was removed.' : ' Undo puts them back.'));
        return out;
    })();
}
