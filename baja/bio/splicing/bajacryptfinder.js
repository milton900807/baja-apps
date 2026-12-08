function (graph, genegraph_panel_layout, presetTrack) {

    // BajaCrypticFinder: candidate TDP-43 cryptic exons in a gene, each with the
    // residual TDP-43 level at which it would be released.
    //   exec('baja/bio/splicing/bajacryptfinder.js', graph, genegraph_panel_layout [, track])
    //
    // One python entry point, gene-level:
    //   py/bio/cryptic/bajacrypt-finder.py   gene -> candidates + occupancy + T50 band
    //
    // THE CAVEAT IS PART OF THE ANSWER, not a footnote. Two stages, unequal:
    //   stage one  the BajaSplice exon model enumerates candidates. It recovers
    //              about a third of known cryptic exons, and which third shifts
    //              with min_site, so absence is not evidence against a locus.
    //   stage two  UG-tract occupancy ranks those candidates and implies a
    //              threshold band. Within a gene it ranks real cryptic exons
    //              near the top (66 genes, median 3.3 percentile) and predicts
    //              the measured threshold (rho -0.573).
    // About 364,000 loci in expressed genes score as high as the 381 known
    // cryptic exons, so a high rank is a candidate and the panel says so above
    // the table rather than below it.
    //
    // THE THRESHOLD IS A BAND. 80 calibration exons support four quantile bands;
    // the q25-q75 spread is shown because a single number read as a measurement.
    //
    // Scores by GENE, like bajanmd.js: candidates come from the model's own
    // enumeration over the gene, so a sequence selection does not narrow it.

    return new Promise((resolve) => {

        const restoreHover = () => {
            try { exec('baja/manchester/menu/mouse-over-highlight.js', graph, genegraph_panel_layout); } catch (e) { }
        };
        const resetModelsToolbar = () => {
            try { exec('baja/ml/predictive-models-toolbar.js', graph, genegraph_panel_layout); } catch (e) { }
        };
        const esc = (s) => ('' + (s === null || s === undefined ? '' : s))
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

        // description is 'gene_name;transcript_name' (track-flexi builds it that way).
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

        const sci = (v) => {
            const x = +v;
            if (!isFinite(x)) return 'n/a';
            if (x === 0) return '0';
            return (x >= 0.01) ? x.toFixed(3) : x.toExponential(2);
        };

        // Occupancy is the quantity this tool adds; the splice score is the exon
        // model's and is shown so the two can be compared, not combined.
        const occNote = (r) => {
            if (r.ug_occupancy === null || r.ug_occupancy === undefined) return 'occupancy unavailable';
            if (+r.ug_occupancy === 0) return 'no UG tract within 2 kb: nothing for TDP-43 to hold';
            return 'occupancy ' + sci(r.ug_occupancy);
        };

        const runOnTrack = async (track) => {
            const gene = geneOf(track);
            if (!gene) {
                graph.setMessage(' That track has no gene name to score. ');
                restoreHover();
                return false;
            }
            const server = window['env']['apiUrl'];
            try { exec('baja/lib/work-status.js', 'BajaCrypticFinder · ' + gene); } catch (e) { }
            graph.setMessage(' Enumerating candidate cryptic exons of ' + gene + ' (BajaCrypticFinder)… ');

            let data;
            try {
                data = await exec(server + '/py/bio/cryptic/bajacrypt-finder.py',
                    monitor('BajaCrypticFinder · ' + gene), '' + gene, '', '50', '1e-5');
            } catch (e) {
                graph.setMessage(' BajaCrypticFinder: ' + ((e && e.message) ? e.message : e) + ' ');
                try { exec('baja/lib/work-status.js', null); } catch (e2) { }
                restoreHover();
                return false;
            }
            try { exec('baja/lib/work-status.js', null); } catch (e) { }

            if (data && data.error) {
                graph.setMessage(' BajaCrypticFinder: ' + data.error + ' ');
                restoreHover();
                return false;
            }
            let rows = [];
            try { rows = JSON.parse((data && data.candidates) || '[]'); } catch (e) { rows = []; }

            // Not an error: a gene with no candidate above the site threshold is
            // a normal result, and so is a gene whose candidates all score zero.
            if (!rows.length) {
                graph.setMessage(' ' + gene + ' returned no candidate exon above the site '
                    + 'threshold, which is a normal result. ');
                restoreHover();
                return false;
            }

            const agRate = +(data.ag_rate || 0);
            const anchored = agRate >= 0.8;

            const byLabel = {}, contentItems = {}, listItems = [];
            rows.forEach((r) => {
                const label = r.chrom + ':' + r.exon_start + '-' + r.exon_end
                    + '   ' + r.length + ' nt'
                    + (anchored ? ('   T50 band ' + r.T50_band) : '');
                byLabel[label] = r;
                contentItems[label] = occNote(r)
                    + (anchored
                        ? ('. Threshold band ' + r.T50_band + ': measured T50 of calibration exons in '
                           + 'this band spans ' + (+r.T50_q25).toFixed(1) + ' to ' + (+r.T50_q75).toFixed(1)
                           + ' (median ' + (+r.T50_median).toFixed(1) + ').')
                        : '. Threshold not shown: the coordinate guard failed for this gene.')
                    + ' Splice-site probabilities: acceptor ' + sci(r.acc_prob)
                    + ', donor ' + sci(r.don_prob) + '.'
                    + (r.acceptor_annotated ? ' Acceptor is an annotated site, so this may be an ordinary exon.' : '')
                    + (r.in_frame ? ' In frame.' : ' Out of frame, so inclusion would disrupt the reading frame.')
                    + (r.acceptor_ok === false ? ' NO AG before this exon: its occupancy is mis-anchored.' : '');
                listItems.push(label);
            });

            const list = {
                wid: 'selection-list',
                data: {
                    single_selection: true, show_button: false, singleSelect: true,
                    listItems: listItems, contentItems: contentItems,
                    button_function: createIonFunction(() => {
                        restoreEditor();
                        resetModelsToolbar();
                    })
                }
            };

            const nZero = rows.filter((r) => +r.ug_occupancy === 0).length;
            const head = '<div style="padding:8px 4px;font-weight:700;">BajaCrypticFinder · '
                + esc(gene) + ' — candidate cryptic exons</div>'
                // The caution decides whether anything below is worth reading,
                // so it goes ABOVE the list, the way bajanmd.js puts the
                // reference probabilities above its ASO table.
                + '<div style="margin:4px;padding:8px;border-left:3px solid #d97706;'
                + 'background:#fffaf0;font-size:12.5px;">' + esc(data.caution || '') + '</div>'
                + '<div style="padding:4px 4px 8px 4px;font-size:12.5px;color:#5b6b7c;">'
                + esc(rows.length) + ' candidate' + (rows.length === 1 ? '' : 's') + '; '
                + esc(nZero) + ' with no UG tract within 2 kb. AG before the exon in '
                + Math.round(100 * agRate) + '% of them'
                + (anchored ? '.' : ', which is too low to trust the occupancy column.')
                + ' Higher occupancy means a LOWER threshold: more TDP-43 must be lost '
                + 'before the exon is released.</div>';

            const panel = {
                wid: 'card',
                data: {
                    cards: [[
                        { 'width': '100%', 'component': { wid: 'html', data: head } },
                        { 'width': '100%', 'component': list },
                        { 'width': '100%', 'component': { wid: 'html', data:
                            '<div style="padding:8px 4px;font-size:11.5px;color:#5b6b7c;">'
                            + 'Occupancy is a sum over UG tracts, each weighted by a saturating function of its '
                            + 'length (half-maximal at 24 nt) and by distance from the acceptor (100 nt scale). '
                            + 'Calibrated on 80 exons in 67 genes with a measured T50: rho -0.573, '
                            + 'cross-validated +0.546. UNC13A and TRAPPC12 are known exceptions, with low '
                            + 'occupancy and mid-range thresholds. A prediction, not a measurement.</div>' } },
                        { 'width': '100%', 'component': { wid: 'mt-button', data: { buttons: [
                            { label: 'Close', ionFunction: createIonFunction(() => {
                                restoreEditor();
                                resetModelsToolbar();
                            }) }
                        ] } } }
                    ]]
                }
            };

            CurrentLayout.clearComponent('mainPanel');
            CurrentLayout.setComponent('mainPanel', panel);
            graph.setMessage(' ' + gene + ': ' + rows.length + ' candidate exon'
                + (rows.length === 1 ? '' : 's') + '. ');
            return true;
        };

        // The track this was launched against, when there is one. Same rule as
        // bajanmd.js: only an UNAMBIGUOUS selection counts.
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
            try { graph.setMessage(' BajaCrypticFinder could not start: no editor layout was passed to it. '); } catch (e) { }
            resolve(false);
            return;
        }

        const pt = pickedTrack();
        if (pt) {
            runOnTrack(pt).then(resolve);
            return;
        }
        graph.clearMouseListeners();
        graph.setMouseMode('msg: Click on a track to find its candidate TDP-43 cryptic exons');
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
