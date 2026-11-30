function (graph, genegraph_panel_layout, track, annotation) {
    // WHICH PROTEINS HOLD THIS EXON IN, AND WHICH PUSH IT OUT. rbp-competition.js answers
    // "what binds this stretch"; this answers a question about one exon: of the proteins
    // whose knockdown moves exons in a MEASURED direction, which are predicted to sit on
    // this exon in the place where they act.
    //
    //   exec('baja/bio/rbp/rbp-direction.js', graph, genegraph_panel_layout, track, annotation)
    //
    // TWO DIFFERENT KINDS OF FACT, KEPT APART ON THE SCREEN. The direction is measured:
    // ENCODE knocked each protein down in two cell lines, and the table records whether
    // exons it is predicted to occupy in a region are the ones lost without it (it holds
    // them in) or gained (it keeps them out). The binding is predicted, by BajaCLIP, for
    // the exon in front of you. So a row reads "predicted to bind upstream, where it
    // destabilizes exons". It does not read "this exon will be skipped", and the menu
    // says so in a caption, because no binding model -- measured eCLIP peaks included --
    // picks out the exons that move in a knockdown much better than chance. The tool is
    // a list of candidates worth an experiment, and it should look like one.
    //
    // WHICH SIDE IS UPSTREAM is the gene's strand, not the track's, and a minus-strand
    // track stores its string one of two ways. Both come from baja/bio/track-strand.js,
    // which reads them off the annotations and the exon boundaries; this file decides
    // neither, and tools/test/rbp-direction.py plants a site on a known side to check
    // that the server puts it there.
    return (async () => {
        const say = (m) => { try { graph.setMessage(' ' + m + ' '); } catch (e) { } };
        const t = track;
        if (!t) { say('No track selected.'); return graph; }
        const a = annotation || {};
        if (!isFinite(+a.xi) || !isFinite(+a.xf)) {
            say('Point at an exon first: this reads the sequence around one exon.');
            return graph;
        }
        const lo = Math.round(Math.min(+a.xi, +a.xf));
        const hi = Math.round(Math.max(+a.xi, +a.xf));

        let Strand = null;
        try { Strand = await exec('baja/bio/track-strand.js'); } catch (e) { Strand = null; }
        const gstrand = Strand ? Strand.geneStrand(t) : ((+t.strand < 0) ? -1 : 1);
        const orient = Strand ? Strand.orientation(t) : 'plus';
        const plus = gstrand >= 0;

        // HOW FAR EACH REGION MAY RUN: to the neighbouring exon, and no further. The
        // directions were measured on intronic sequence, so a short intron shortens the
        // region instead of letting it read the next exon and call that "upstream". With
        // no neighbour on a side the limit is left blank and the sequence end decides.
        let leftGap = '', rightGap = '';
        try {
            let prevHi = null, nextLo = null;
            for (const e of exonsOfTrack(t)) {
                const elo = Math.min(+e.xi, +e.xf), ehi = Math.max(+e.xi, +e.xf);
                if (!isFinite(elo) || !isFinite(ehi)) continue;
                if (ehi < lo && (prevHi === null || ehi > prevHi)) prevHi = ehi;
                if (elo > hi && (nextLo === null || elo < nextLo)) nextLo = elo;
            }
            if (prevHi !== null) leftGap = '' + Math.max(0, Math.round(lo - prevHi - 1));
            if (nextLo !== null) rightGap = '' + Math.max(0, Math.round(nextLo - hi - 1));
        } catch (e) { }
        const upLimit = plus ? leftGap : rightGap;
        const downLimit = plus ? rightGap : leftGap;

        // 1000 nt either side is as far as any region reaches; more would be traffic.
        const REACH = 1000;
        const tlo = Math.min(+t.xi, +t.xf), thi = Math.max(+t.xi, +t.xf);
        const start = Math.max(Math.floor(tlo), lo - REACH);
        const end = Math.min(Math.ceil(thi), hi + REACH);
        // getSequenceRange is END-EXCLUSIVE and an exon's xf is its last base, so the
        // request runs one past `end`. Asking for (start, end) drops the final base, and
        // when the exon is the last thing on the track that base is the exon's own.
        let seq = '';
        try {
            seq = ('' + ((t.getSequenceRange ? t.getSequenceRange(start, end + 1) : '') || ''))
                .toUpperCase().replace(/U/g, 'T').replace(/[^ACGTN]/g, 'N');
        } catch (e) { seq = ''; }
        if (!seq.length) {
            say((t.name || 'That track') + ' has no sequence around this exon to read.');
            return graph;
        }
        // THE SEQUENCE HAS TO ACTUALLY CONTAIN THE EXON. A track that hands back a
        // shorter string than was asked for would otherwise be scored as though the
        // missing end were there, and the positions that come back would be off by it.
        if (start + seq.length - 1 < hi) {
            say((t.name || 'That track') + ' only has sequence up to ' + (start + seq.length - 1)
                + ', short of this exon\'s end at ' + hi + '.');
            return graph;
        }

        const exonLabel = 'exon' + (a.index != null ? (' ' + a.index) : '')
            + ' (' + (hi - lo + 1).toLocaleString() + ' nt)';
        const where = (t.name || 'track') + ' · ' + exonLabel;
        const status = (phase) => {
            try {
                exec('baja/lib/work-status.js',
                    'BajaCLIP · what holds this exon in or out → ' + where + (phase ? ('  ·  ' + phase) : ''));
            } catch (e) { }
        };
        status('scoring');
        say('Reading the proteins around ' + exonLabel + '…');

        let data = null;
        try {
            const em = new EngineMonitor((m) => { try { log(m); say('' + m); status('' + m); } catch (e) { } });
            data = await exec(window['env']['apiUrl'] + '/py/bio/rbp/rbp-direction.py',
                em, seq, '' + start, '' + gstrand, orient, '' + lo, '' + hi, upLimit, downLimit);
        } catch (e) {
            say('RBP direction failed: ' + (e && e.message ? e.message : e));
            try { exec('baja/lib/work-status.js', ''); } catch (e2) { }
            return graph;
        }
        try { exec('baja/lib/work-status.js', ''); } catch (e) { }

        if (!data) { say('RBP direction: the server sent nothing back.'); return graph; }
        if (data.error) { say('RBP direction: ' + data.error); return graph; }
        let rows = [], regions = {};
        try { rows = JSON.parse(data.rows || '[]'); } catch (e) { rows = []; }
        try { regions = JSON.parse(data.regions || '{}'); } catch (e) { regions = {}; }
        if (!rows.length) {
            say('No protein with a measured direction could be scored here.');
            return graph;
        }

        const REGION = {
            up_distal: '300 to 1,000 nt upstream', up_prox: 'the 300 nt upstream',
            exon: 'in the exon', down_prox: 'the 300 nt downstream',
            down_distal: '300 to 1,000 nt downstream'
        };
        const pct = (x) => Math.round(100 * (+x || 0)) + '%';
        const bound = rows.filter((r) => r.bound);
        const out = bound.filter((r) => r.direction === 'destabilizes');
        const inn = bound.filter((r) => r.direction === 'stabilizes');
        const tested = rows.filter((r) => r.tested).length;

        const headline = bound.length
            ? (bound.length + ' of ' + tested + ' measured protein and region pairs are predicted '
                + 'to bind ' + exonLabel + ': ' + out.length + ' where the protein destabilizes exons, '
                + inn.length + ' where it stabilizes them.')
            : ('None of the ' + tested + ' measured protein and region pairs is predicted to bind '
                + exonLabel + '. That is an answer about these proteins, not about the exon: '
                + 'only proteins with a knockdown and a clear direction are in the table.');
        say(headline);
        try { (graph.setResultMessage || graph.setMessage).call(graph, ' ' + headline + ' '); } catch (e) { }

        // Each row leads somewhere: it draws that protein's own profile across everything
        // that was read, with the existing tool, so "predicted to bind upstream" can be
        // looked at rather than taken on trust.
        const rowFor = (r) => ({
            label: (r.call === 'replicated' ? '● ' : '○ ') + r.rbp + (r.core ? ' *' : '')
                + '   ' + (REGION[r.region] || r.region)
                + ' · beats ' + pct(r.specificity) + ' of proteins · raw ' + r.raw,
            move: () => { },
            click: async () => {
                try { graph.showSideMenu(null); } catch (e) { }
                try {
                    await exec('baja/bio/rbp/rbp-profile.js', graph, genegraph_panel_layout,
                        t, { start: start, end: end }, r.rbp);
                } catch (e) { say('Could not profile ' + r.rbp + ': ' + (e && e.message ? e.message : e)); }
            }
        });

        // Captions are {label, header: true} with NO click. An empty click would draw a
        // button that does nothing when pressed.
        const menu = [{ label: 'What holds ' + exonLabel + ' in, or pushes it out', header: true }];
        if (out.length) {
            menu.push({ label: 'Predicted to bind where it DESTABILIZES (pushes exons out)', header: true });
            out.forEach((r) => menu.push(rowFor(r)));
        }
        if (inn.length) {
            menu.push({ label: 'Predicted to bind where it STABILIZES (holds exons in)', header: true });
            inn.forEach((r) => menu.push(rowFor(r)));
        }
        if (!bound.length) menu.push({ label: headline, header: true });
        if (bound.some((r) => r.core)) {
            menu.push({
                label: '* General splicing machinery. "Destabilizes" here means exons with strong '
                    + 'sites for it survive its knockdown, not that it represses.', header: true
            });
        }
        // A region the neighbouring exon squeezed to nothing was not scored, and that is
        // different from being scored and found empty.
        const none = Object.keys(REGION).filter((k) => regions[k] != null && +regions[k] < 20);
        if (none.length) {
            menu.push({
                label: 'Not read (too little intron before the next exon): '
                    + none.map((k) => REGION[k]).join('; ') + '.', header: true
            });
        }
        if (data.model_note) menu.push({ label: '' + data.model_note, header: true });
        menu.push({
            label: '● direction held in both cell lines   ○ one cell line. Directions are measured '
                + '(ENCODE knockdowns, K562 and HepG2); binding is predicted. A row is a candidate, '
                + 'not a forecast that this exon moves.', header: true
        });
        if (graph.openMenuAtPointer) graph.openMenuAtPointer(menu, 'BajaCLIP');
        else graph.showSideMenu(menu);
        return graph;
    })();
}
