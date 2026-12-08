function (graph, genegraph_panel_layout, presetTrack) {

    // BajaCrypticFinder over loaded coverage: candidate TDP-43 cryptic exons in a
    // gene, each with its sequence prior AND the coverage measured in one chosen
    // RNASeq dataset.
    //   exec('baja/bio/splicing/bajacryptcoverage.js', graph, genegraph_panel_layout [, track])
    //
    // Two python entry points:
    //   py/bio/list-rnaseq-library.py    the datasets under BIG_DATA/RNASeq
    //   py/bio/cryptic/bajacrypt-track.py  gene + bigWig -> candidates with bumps
    //
    // THE TWO COLUMNS ARE NOT THE SAME KIND OF THING, and the panel keeps them
    // apart on purpose:
    //   occupancy  a SEQUENCE PRIOR. About 364,000 loci in expressed genes score
    //              as high as the 381 known cryptic exons, so it cannot detect.
    //   bump       EVIDENCE FROM THIS SAMPLE, (E-I)/(X-I) over the exon against
    //              its flanking intron and its annotated neighbours.
    // The disagreements are the point: a high-occupancy candidate with no
    // coverage here, or coverage where the sequence model rates nothing. A
    // blended score would erase both, so there is no blended score.
    //
    // RANKED BY BUMP OVER DECOY. A bump cannot tell a spliced-in exon from
    // retained intron; the decoy is a window of equal length deeper in the same
    // intron, read from the same library, and is the null for that. Candidates
    // that could not be measured sort LAST rather than being dropped: "nothing
    // was sequenced here" is a different answer from "not included here".

    return new Promise((resolve) => {

        const restoreHover = () => {
            try { graph.clearMouseListeners(); } catch (e) { }
            try { graph.setMouseMode('navigate'); } catch (e) { }
            try { exec('baja/manchester/menu/mouse-over-highlight.js', graph, genegraph_panel_layout); } catch (e) { }
        };
        const resetModelsToolbar = () => {
            try { exec('baja/ml/predictive-models-toolbar.js', graph, genegraph_panel_layout); } catch (e) { }
        };
        const say = (m) => { try { graph.setResultMessage(m); } catch (e) { try { graph.setMessage(m); } catch (e2) { } } };
        const esc = (s) => ('' + (s === null || s === undefined ? '' : s))
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

        const geneOf = (t) => {
            const raw = '' + ((t && (t.description || t.name || t.geneID)) || '');
            return raw.split(';')[0].split('(')[0].trim();
        };

        const restoreEditor = () => {
            try {
                if (CurrentLayout.getStashed && CurrentLayout.getStashed('mainPanel')) {
                    CurrentLayout.reset('mainPanel');
                    return;
                }
            } catch (e) { }
            try { CurrentLayout.clearComponent('mainPanel'); } catch (e) { }
            if (genegraph_panel_layout) {
                try { CurrentLayout.setComponent('mainPanel', genegraph_panel_layout); } catch (e) { }
            }
        };

        const monitor = (prefix) => new EngineMonitor((m) => {
            try { graph.setMessage(' ' + m + ' '); } catch (e) { }
            try { exec('baja/lib/work-status.js', prefix + '  ·  ' + m); } catch (e) { }
        });

        const num = (v, d) => {
            if (v === null || v === undefined) return '—';
            const x = +v;
            if (!isFinite(x)) return '—';
            return x.toFixed(d === undefined ? 3 : d);
        };
        const sci = (v) => {
            if (v === null || v === undefined) return '—';
            const x = +v;
            if (!isFinite(x)) return '—';
            if (x === 0) return '0';
            return (x >= 0.01) ? x.toFixed(3) : x.toExponential(2);
        };


        // ---- draw the candidates on the track --------------------------------
        // Annotation(type, label, xi, xf [, strand]) then track.add(an), the idiom
        // in map-off-targets.js and sequence-exons-match.js. The TYPE carries the
        // verdict rather than the label, so the mark says what it is without the
        // user hovering: a candidate whose bump does not beat its own decoy is
        // drawn as a different type from one that does, and an unmeasurable one
        // as a third. Encoding that in the label only would make the three look
        // identical on the canvas.
        const annotateTrack = (track, gene, ds, rows) => {
            let drawn = 0, skipped = 0;
            rows.forEach((r) => {
                const over = r.bump_over_decoy;
                const type = (!r.measurable) ? 'CrypticExon-NotMeasured'
                    : (over === null || over === undefined) ? 'CrypticExon-NoDecoy'
                        : (+over > 0) ? 'CrypticExon-Supported'
                            : 'CrypticExon-NotSupported';
                // exon_start is 1-based inclusive; annotations here are drawn in
                // the track's own coordinates, which the splice-site entries in
                // mutation-from-track-sequence.js build the same way.
                const xi = +r.exon_start - 1, xf = +r.exon_end;
                if (!isFinite(xi) || !isFinite(xf) || xf <= xi) { skipped++; return; }
                const label = (r.measurable && over !== null && over !== undefined)
                    ? ('bump-decoy ' + (+over).toFixed(3))
                    : (r.measurable ? 'no decoy' : 'not measured');
                try {
                    track.add(new Annotation(type, label, xi, xf, track.strand));
                    drawn++;
                } catch (e) { skipped++; }
            });
            // Repaint through whatever this build exposes; every one is optional.
            try { graph.refresh(); } catch (e) { }
            try { graph.repaint(); } catch (e) { }
            try { graph.draw(); } catch (e) { }
            say(' ' + drawn + ' candidate' + (drawn === 1 ? '' : 's') + ' drawn on '
                + esc(gene) + ' from ' + esc(ds.label || ds.name)
                + (skipped ? (', ' + skipped + ' skipped') : '') + '. ');
            return drawn;
        };

        // ---- step 2: score the gene against one dataset ----------------------
        const scoreWith = async (gene, ds, track) => {
            const server = window['env']['apiUrl'];
            const where = gene + ' · ' + (ds.label || ds.name);
            try { exec('baja/lib/work-status.js', 'BajaCrypticFinder · ' + where); } catch (e) { }
            graph.setMessage(' Reading coverage at candidate cryptic exons of ' + gene + '… ');

            let data;
            try {
                data = await exec(server + '/py/bio/cryptic/bajacrypt-track.py',
                    monitor('BajaCrypticFinder · ' + where),
                    '' + gene, '' + ds.path, '', '50', '1e-5');
            } catch (e) {
                say(' BajaCrypticFinder: ' + ((e && e.message) ? e.message : e) + ' ');
                try { exec('baja/lib/work-status.js', null); } catch (e2) { }
                return false;
            }
            try { exec('baja/lib/work-status.js', null); } catch (e) { }

            if (data && data.error) {
                say(' BajaCrypticFinder: ' + data.error + ' ');
                return false;
            }
            let rows = [];
            try { rows = JSON.parse((data && data.candidates) || '[]'); } catch (e) { rows = []; }
            if (!rows.length) {
                say(' ' + gene + ' returned no candidate exon above the site threshold, '
                    + 'which is a normal result. ');
                return false;
            }

            const agRate = +(data.ag_rate || 0);
            const anchored = agRate >= 0.8;
            const nMeas = +(data.n_measurable || 0);

            let html = '<div style="padding:8px 4px;font-weight:700;">BajaCrypticFinder · '
                + esc(gene) + ' <span style="font-weight:400;color:#5b6b7c;">over '
                + esc(ds.label || ds.name) + '</span></div>'
                // The caution decides whether the table below is worth reading,
                // so it goes ABOVE it, as bajanmd.js does with its reference
                // probabilities.
                + '<div style="margin:4px;padding:8px;border-left:3px solid #d97706;'
                + 'background:#fffaf0;font-size:12.5px;">' + esc(data.caution || '') + '</div>'
                + '<div style="padding:4px 4px 8px 4px;font-size:12.5px;color:#5b6b7c;">'
                + esc(rows.length) + ' candidate' + (rows.length === 1 ? '' : 's') + ', '
                + esc(nMeas) + ' measurable in this dataset'
                + (nMeas < rows.length ? ' (the rest had too little coverage at the neighbouring exons to form a ratio)' : '')
                + '. Ranked by bump minus decoy.</div>'
                + '<table style="width:100%;border-collapse:collapse;font-size:12px;">'
                + '<tr style="text-align:left;border-bottom:1px solid #ccd;">'
                + '<th>exon</th><th>nt</th><th>bump</th><th>decoy</th><th>bump−decoy</th>'
                + '<th>occupancy</th><th>' + (anchored ? 'T50 band' : '') + '</th><th>notes</th></tr>';

            rows.forEach((r) => {
                const notes = [];
                if (!r.measurable) notes.push('not measurable here');
                else if (!r.has_decoy) notes.push('no room for a decoy');
                if (r.acceptor_annotated) notes.push('annotated acceptor');
                if (r.acceptor_ok === false) notes.push('no AG: occupancy mis-anchored');
                if (+r.ug_occupancy === 0) notes.push('no UG tract within 2 kb');
                html += '<tr style="border-bottom:1px solid #eef;'
                    + (r.measurable ? '' : 'color:#8a94a0;') + '">'
                    + '<td style="font-family:monospace;">' + esc(r.chrom) + ':' + esc(r.exon_start) + '-' + esc(r.exon_end) + '</td>'
                    + '<td>' + esc(r.length) + '</td>'
                    + '<td>' + esc(num(r.bump)) + '</td>'
                    + '<td>' + esc(num(r.decoy_bump)) + '</td>'
                    + '<td><b>' + esc(num(r.bump_over_decoy)) + '</b></td>'
                    + '<td>' + esc(sci(r.ug_occupancy)) + '</td>'
                    + '<td>' + (anchored ? esc(r.T50_band) : '') + '</td>'
                    + '<td style="color:#8a6d3b;">' + esc(notes.join(', ')) + '</td></tr>';
            });
            html += '</table>'
                + '<div style="padding:8px 4px;font-size:11.5px;color:#5b6b7c;">'
                + 'bump is (E−I)/(X−I): 0 means the exon is no higher than the intron '
                + 'around it, 1 means it is as high as its annotated neighbours. The decoy is '
                + 'an equal-length window deeper in the same intron, so bump−decoy is the '
                + 'excess over local intronic noise in this same library. Occupancy is a '
                + 'sequence prior from UG-tract geometry, calibrated against measured T50 '
                + '(rho −0.573 on 80 exons in 67 genes); it is not a detection. A bump '
                + 'cannot separate a spliced-in exon from retained intron: junction counts '
                + 'are the measurement for that.</div>';

            showModal({ wid: 'card', data: { cards: [[
                { 'width': '100%', 'component': { wid: 'html', data: html } },
                { 'width': '100%', 'component': { wid: 'mt-button', data: { buttons: [
                    { label: 'Draw these on the track', ionFunction: createIonFunction(() => {
                        if (track) annotateTrack(track, gene, ds, rows);
                        else say(' No track to draw on. ');
                    }) }
                ] } } }
            ]] } });
            say(' ' + gene + ': ' + nMeas + ' of ' + rows.length + ' candidates measurable in '
                + (ds.label || ds.name) + '. ');
            return true;
        };

        // ---- step 1: which dataset ------------------------------------------
        const pickDataset = async (gene, track) => {
            let datasets = [];
            try {
                const r = await exec('py/bio/list-rnaseq-library.py', monitor('BajaCrypticFinder · datasets'));
                try { datasets = JSON.parse(r.datasets) || []; } catch (e) { datasets = []; }
                if (r && r.error) {
                    say(' BajaCrypticFinder: ' + r.error + ' ');
                    return false;
                }
            } catch (e) {
                say(' BajaCrypticFinder: could not list the RNASeq library: '
                    + ((e && e.message) ? e.message : e) + ' ');
                return false;
            }
            if (!datasets.length) {
                say(' No RNASeq datasets were found under BIG_DATA/RNASeq, so there is '
                    + 'no coverage to score against. ');
                return false;
            }

            const byLabel = {}, contentItems = {}, listItems = [];
            datasets.forEach((d) => {
                const label = (d.species ? (d.species + ' · ') : '') + (d.label || d.name);
                byLabel[label] = d;
                contentItems[label] = (d.tissue ? (d.tissue + '. ') : '') + (d.name || '');
                listItems.push(label);
            });

            const panel = { wid: 'card', data: { cards: [[
                { 'width': '100%', 'component': { wid: 'html', data:
                    '<div style="padding:8px 4px;font-weight:700;">BajaCrypticFinder · '
                    + esc(gene) + ' — score against which dataset?</div>'
                    + '<div style="padding:0 4px 8px 4px;font-size:12.5px;color:#5b6b7c;">'
                    + 'Coverage is read from one bigWig, so this is evidence from one sample. '
                    + 'Pick the dataset whose tissue or condition the question is about; a '
                    + 'TDP-43-depleted sample is where a repressor exon should appear.</div>' } },
                { 'width': '100%', 'component': { wid: 'selection-list', data: {
                    single_selection: true, show_button: false, singleSelect: true,
                    listItems: listItems, contentItems: contentItems,
                    button_function: createIonFunction((items) => {
                        const d = items && items[0] && byLabel[items[0]];
                        restoreEditor();
                        resetModelsToolbar();
                        if (d) scoreWith(gene, d, track);
                    })
                } } },
                { 'width': '100%', 'component': { wid: 'mt-button', data: { buttons: [
                    { label: 'Close', ionFunction: createIonFunction(() => {
                        restoreEditor(); resetModelsToolbar();
                    }) }
                ] } } }
            ]] } };

            CurrentLayout.clearComponent('mainPanel');
            CurrentLayout.setComponent('mainPanel', panel);
            return true;
        };

        const runOnTrack = async (track) => {
            const gene = geneOf(track);
            if (!gene) {
                say(' That track has no gene name to score. ');
                restoreHover();
                return false;
            }
            return await pickDataset(gene, track);
        };

        const __presetList = Array.isArray(presetTrack)
            ? presetTrack.filter(Boolean)
            : (presetTrack ? [presetTrack] : []);
        const pickedTrack = () => {
            if (__presetList.length === 1) return __presetList[0];
            try {
                const sel = (graph.track || []).filter((t) => t && t.showResizeBar);
                if (sel.length === 1) return sel[0];
            } catch (e) { }
            return null;
        };

        let __canRestore = !!genegraph_panel_layout;
        try { __canRestore = __canRestore || !!(CurrentLayout.getStashed && CurrentLayout.getStashed('mainPanel')); } catch (e) { }
        if (!__canRestore) {
            try { say(' BajaCrypticFinder could not start: no editor layout was passed to it. '); } catch (e) { }
            resolve(false);
            return;
        }

        const pt = pickedTrack();
        if (pt) {
            runOnTrack(pt).then(resolve);
            return;
        }
        graph.clearMouseListeners();
        graph.setMouseMode('msg: Click on a track to score its candidate cryptic exons against loaded coverage');
        graph.addMouseDownListener(async (x, y) => {
            const ti = graph.getTrack(x, y);
            if (ti < 0) return;
            const track = graph.track[ti];
            graph.clearMouseListeners();
            graph.setMouseMode('navigate');
            await runOnTrack(track);
        });
        resolve(true);
    });
}
