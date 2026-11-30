function (sym, species, kind, w) {

    // THE ALIGNMENTS FOR ONE GENE, FETCHED ONCE.
    //   const r = await exec('baja/bio/conservation-for.js', 'SPAG9', 'human', 'orthologues', w);
    //
    // py/bio/homolog-conservation.py takes the better part of a minute, because Ensembl
    // aligns each species at the moment it is asked. Three different things in the editor
    // want that same answer -- the full-screen map, the trace on the track, and now one
    // exon measured against the rest of the protein -- and asking three times is two
    // minutes of someone's time for nothing.
    //
    // ONE DEFINITION OF THE CACHE, which is why this is a file rather than a helper inside
    // the capability list. The cache is keyed on gene, species and kind; a second copy of
    // those three lines that keyed on gene alone would hand a caller the orthologs when it
    // asked for the paralogs, and the result would be a picture that looks right.
    //
    // Only an answer with species in it is kept. Caching a failure means the retry that
    // would have worked never reaches Ensembl.

    return (async () => {
        const g = ('' + (sym || '')).trim();
        const sp = ('' + (species || 'human')).trim() || 'human';
        const kd = (('' + (kind || 'orthologues')).indexOf('paralog') >= 0)
            ? 'paralogues' : 'orthologues';
        if (!g) return { status: 'ERROR', error: 'no gene symbol to look up' };

        try {
            const c = window.__bajaConservationCache;
            if (c && c.gene === g && c.species === sp && c.kind === kd && c.data) {
                try { if (w) w.step('Using the alignments already fetched for ' + g + ' …'); } catch (e) { }
                return c.data;
            }
        } catch (e) { }

        let r = null;
        try {
            r = await exec('py/bio/homolog-conservation.py', g, sp, kd,
                JSON.stringify({ max_species: 12 }));
        } catch (e) {
            r = { status: 'ERROR', error: ('' + (e && e.message ? e.message : e)) };
        }
        if (r && r.status === 'OK' && (r.species_rows || []).length) {
            try {
                window.__bajaConservationCache = { gene: g, species: sp, kind: kd, data: r };
            } catch (e) { }
        }
        return r;
    })();
}
