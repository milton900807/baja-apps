function (graph, track, opts) {

    // BLAST THIS PEPTIDE AGAINST UNIPROT, WITHOUT LEAVING THE EDITOR.
    //   await exec('baja/bio/protein/blast-uniprot.js', graph, track,
    //              { database: 'uniprotkb_swissprot', range: {start, end}, ask: true });
    //
    // The search runs at EMBL-EBI, which is the service UniProt's own BLAST button submits
    // to, against the same databases. So this and the website are the same search; what is
    // different is that the query is taken off the track rather than pasted, and the hits
    // come back here.
    //
    // THE QUERY IS THE PROTEIN THE CANVAS DRAWS. Read through track-peptide.js, which walks
    // orf.cdsi exactly as getPeptideFromORF does. Three-frame translation of the raw bases
    // would be a different protein from the one on screen, and a BLAST of it would answer a
    // question nobody asked.
    //
    // IT POLLS, because a BLAST takes anywhere from seconds to minutes. Holding one request
    // open for that long means a timeout somewhere in the chain decides the result while the
    // job carries on at EBI with nobody reading it. The interval backs off so a slow job
    // does not become a thousand requests, and it never polls faster than EBI asks.
    return (async () => {
        const O = opts || {};
        const say = (m) => { try { graph.setMessage(' ' + m + ' '); } catch (e) { } };
        const result = (m) => {
            try { (graph.setResultMessage || graph.setMessage).call(graph, ' ' + m + ' '); } catch (e) { }
        };
        const server = (() => { try { return window['env']['apiUrl']; } catch (e) { return ''; } })();
        if (!server) { say('No server is configured, so the BLAST cannot be sent.'); return null; }

        // ---- WHAT TO SEARCH WITH --------------------------------------------------------
        let seq = ('' + (O.sequence || '')).trim();
        let what = O.label || '';
        if (!seq) {
            if (!track) { say('No track to take a peptide from.'); return null; }
            const r = O.range;
            if (r && isFinite(+r.start) && isFinite(+r.end) && +r.end > +r.start) {
                // A SELECTED SPAN is still read off the ORF: getPeptideFromORF filters the
                // same codon records, so the residues are the track's own and not a
                // translation of whatever bases happen to fall in the selection.
                try { seq = ('' + (track.getPeptideFromORF(+r.start, +r.end) || '')).trim(); } catch (e) { seq = ''; }
                what = what || ((track.name || 'track') + ' ' + Math.round(+r.start) + '–' + Math.round(+r.end));
                if (!seq) {
                    say('The selected range holds no coding residues, so there is no peptide to '
                        + 'BLAST. Select a stretch inside the CDS, or BLAST the whole protein.');
                    return null;
                }
            } else {
                const p = await exec('baja/bio/orfs/track-peptide.js', track);
                if (!p || !p.seq) {
                    say('Nothing to BLAST: ' + ((p && p.why) || 'the peptide could not be read') + '.');
                    return null;
                }
                seq = p.seq;
                what = what || (track.name || 'track');
                if (p.note) say(p.note);
            }
        }
        if (seq.length < 11) {
            say('A protein BLAST needs at least 11 residues. This one has ' + seq.length
                + ', and a query that short matches thousands of proteins by chance.');
            return null;
        }

        // ---- WHICH DATABASE -------------------------------------------------------------
        let db = ('' + (O.database || '')).trim();
        if (!db && O.ask) {
            const DBS = [
                { id: 'uniprotkb_swissprot', label: 'UniProtKB/Swiss-Prot', sub: 'reviewed entries only · every hit is curated · the usual answer' },
                { id: 'uniprotkb_human', label: 'UniProtKB Human', sub: 'fastest · says nothing about other species' },
                { id: 'uniprotkb', label: 'All of UniProtKB', sub: 'Swiss-Prot and TrEMBL · thorough, slower, most hits unreviewed' },
                { id: 'uniprotkb_mammals', label: 'UniProtKB Mammals', sub: 'for an orthologue across mammals' },
                { id: 'uniprotkb_vertebrates', label: 'UniProtKB Vertebrates', sub: 'wider, for a conserved domain' },
                { id: 'uniprotkb_swissprotsv', label: 'Swiss-Prot isoforms', sub: 'the curated isoforms, for telling two apart' },
                { id: 'uniref90', label: 'UniRef90', sub: 'clusters at 90% · one representative per group' },
                { id: 'afdb', label: 'AlphaFold DB', sub: 'for a predicted structure to compare against' }
            ];
            db = await new Promise((resolve) => {
                let done = false;
                const once = (v) => { if (!done) { done = true; resolve(v); } };
                exec('baja/lib/pick-list.js', {
                    title: 'BLAST ' + seq.length.toLocaleString() + ' residues against',
                    subtitle: 'the search runs at EMBL-EBI, the same one the UniProt website '
                        + 'submits to · a narrow database is faster and says nothing about '
                        + 'what is outside it',
                    items: DBS.map((d) => ({ label: d.label, sub: d.sub, ref: d.id })),
                    onPick: (it) => once(it ? it.ref : null),
                    onClose: () => once(null)
                }).then((x) => { if (x === null) once(null); });
            });
            if (!db) { say('Nothing was searched.'); return null; }
        }
        if (!db) db = 'uniprotkb_swissprot';

        // ---- SUBMIT ---------------------------------------------------------------------
        const call = (payload) => exec(server + '/py/bio/protein/blast-uniprot.py',
            JSON.stringify(payload));

        say('Submitting ' + seq.length.toLocaleString() + ' residues to EBI…');
        let started = null;
        try {
            started = await call({
                action: 'start', sequence: seq, database: db,
                exp: O.exp || '10', alignments: O.alignments || 50,
                title: ('' + (what || 'baja')).slice(0, 60)
            });
        } catch (e) {
            result('The BLAST could not be submitted: ' + (e && e.message ? e.message : e));
            return null;
        }
        if (!started || started.error) {
            result('The BLAST was not run. ' + ((started && started.error) || 'The server said nothing.'));
            return null;
        }
        const job = started.job;
        const dbLabel = started.database_label || db;
        if (started.note) say(started.note);

        // ---- POLL -----------------------------------------------------------------------
        // Backing off: EBI asks that nobody poll faster than a couple of seconds, and a job
        // that has already run a minute is not about to finish in the next two. The cap
        // keeps a long job from being checked once and forgotten.
        const GIVE_UP_MS = Math.max(30000, +(O.waitMs || 300000));
        const t0 = Date.now();
        // The floor is not negotiable: EBI asks that nobody poll faster than a couple of
        // seconds, and a caller that wants to be checked on sooner does not get to decide
        // that on their behalf.
        let wait = Math.max(1000, +(O.pollMs || 2000));
        let done = null;
        while (Date.now() - t0 < GIVE_UP_MS) {
            await new Promise((r) => setTimeout(r, wait));
            wait = Math.min(8000, Math.round(wait * 1.35));
            let st = null;
            try { st = await call({ action: 'poll', job: job }); }
            catch (e) { st = null; }
            if (!st) { continue; }                        // a dropped poll is not a failure
            if (st.error) {
                result('The BLAST stopped: ' + st.error + ' (job ' + job + ')');
                return null;
            }
            if (st.status === 'FINISHED') { done = st; break; }
            const secs = Math.round((Date.now() - t0) / 1000);
            say('BLAST ' + (st.status === 'QUEUED' ? 'queued' : 'running') + ' at EBI against '
                + dbLabel + '… ' + secs + 's');
        }

        if (!done) {
            // NOT A FAILURE, AND SAID SO. The job is still running at EBI and its results
            // keep for a while, so the id is worth more than an apology.
            result('The BLAST is still running at EBI after '
                + Math.round((Date.now() - t0) / 1000) + 's, so this stopped waiting rather than '
                + 'the search stopping. Job ' + job + ' — EBI keeps results for a few days, '
                + 'and a long search of ' + dbLabel + ' is normal.');
            return null;
        }

        let rows = [];
        try { rows = JSON.parse(done.hits || '[]') || []; } catch (e) { rows = []; }

        // ---- SHOW -----------------------------------------------------------------------
        const best = rows[0];
        result(rows.length
            ? (rows.length + ' hit' + (rows.length === 1 ? '' : 's') + ' in ' + dbLabel
                + ' for ' + seq.length.toLocaleString() + ' aa of ' + (what || 'this track')
                + '. Best: ' + (best.acc || '?') + ' ' + (best.desc || '').slice(0, 60)
                + ' at ' + (best.identity == null ? '?' : best.identity) + '% over '
                + (best.align_len || '?') + ' aligned residues, E ' + (best.evalue == null ? '?' : best.evalue) + '.')
            : ('No hit in ' + dbLabel + ' for ' + seq.length.toLocaleString() + ' aa of '
                + (what || 'this track') + '. That is an answer about this database at this '
                + 'E-value and not about the protein.'));

        // ---- ON THE TRACK FIRST ---------------------------------------------------------
        //
        // The layer is the result that stays. An overlay answers "what is this protein" and
        // is gone the moment it is closed; a layer puts each hit over the codons it aligns
        // to, which is the half of the answer a table cannot carry, and it is still there
        // tomorrow. It is also built BEFORE the table on purpose: if drawing the table
        // fails, there is still something on screen rather than a search that finished and
        // showed nothing.
        //
        // A BLAST OF A SELECTION NEEDS ITS OFFSET. The query was the residues of the
        // selection, so hit positions are 1-based within it, and drawn as they stand every
        // hit from a selected-span search would land at the start of the gene -- which
        // looks like a result and is not one. The offset is the index of the selection's
        // first residue in the whole protein, read from the same codon list the layer draws
        // against, so the two cannot disagree about where residue 1 is.
        let offset = 0;
        if (O.range) {
            try {
                const cds = await exec('baja/bio/protein/protein-of-track.js', track);
                const a0 = Math.min(+O.range.start, +O.range.end);
                const b0 = Math.max(+O.range.start, +O.range.end);
                if (cds && Array.isArray(cds.codonPos)) {
                    const i = cds.codonPos.findIndex((x) => x >= a0 && x <= b0);
                    if (i > 0) offset = i;
                }
            } catch (e) { offset = 0; }
        }

        let layer = null;
        try {
            layer = await exec('baja/bio/protein/blast-layer.js', graph, track, rows, {
                database: db, database_label: dbLabel, job: job,
                queryLen: (done.query_len || seq.length), offset: offset
            });
        } catch (e) {
            result('The hits came back but could not be drawn on the track: '
                + (e && e.message ? e.message : e));
        }

        // ---- AND THE TABLE ----------------------------------------------------------------
        // Reported rather than awaited blindly. A search that finishes and shows nothing is
        // the one outcome with no way back to the cause, so a view that will not open says
        // so and names what else is holding the result.
        let drew = false;
        try {
            drew = !!(await exec('baja/bio/protein/blast-view.js', graph, {
                title: 'BLAST \u00b7 ' + (what || 'peptide'),
                subtitle: seq.length.toLocaleString() + ' residues against ' + dbLabel
                    + (done.total ? (' \u00b7 ' + done.total + ' hit' + (done.total === 1 ? '' : 's')) : ''),
                rows: rows, queryLen: (done.query_len || seq.length), job: job,
                database: db, database_label: dbLabel, note: done.note || ''
            }));
        } catch (e) { drew = false; }
        if (!drew && rows.length) {
            result((layer
                ? ('The ' + rows.length + ' hits are on ' + ((track && track.name) || 'the track')
                    + ' as a BLAST layer, but the table could not be opened')
                : ('The BLAST found ' + rows.length + ' hit' + (rows.length === 1 ? '' : 's')
                    + ', and neither the layer nor the table could be drawn'))
                + '. Job ' + job + ' \u2014 EBI keeps its results for a few days.');
        }
        return rows;
    })();
}
