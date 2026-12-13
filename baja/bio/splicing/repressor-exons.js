function (graph, genegraph_panel_layout, presetTrack, opts) {
    // REPRESSOR EXONS FOUND IN THE COVERAGE ON A TRACK, AND LABELLED WHERE THEY ARE.
    //   exec('baja/bio/splicing/repressor-exons.js', graph, genegraph_panel_layout [, track] [, opts])
    //
    // Baja-repressor-finder (py/baja-repressor-finder-lib) reads the coverage already loaded on
    // the track, promotes each bump above its intron's own background to an exon, and answers
    // whether including it DESTROYS the message or CHANGES the protein. The verdict is drawn as
    // a polygon layer against the coverage it came from.
    //
    // WHAT THIS IS NOT. BajaCrypticFinder (bajacryptfinder.js, bajacryptcoverage.js) ranks
    // candidate exons by UG occupancy and gives each a TDP-43 threshold band: it answers WHICH
    // RELEASES FIRST, by gene, into a table. The BajaSplice exon finder (cryptic-exon-layer.js)
    // answers WHERE A PAIR LOOKS LIKE AN EXON from sequence alone. This answers WHAT HAPPENS TO
    // THE MESSAGE if the exon goes in, from the reading frame, and needs no model to do it.
    // Three different questions about the same intron; none of them substitutes for another.
    //
    // WHY THE VERDICT CARRIES A PROBABILITY. The frame decides repressor against switch, and
    // the frame moves with the boundary. Several boundaries sit within a few bases of a
    // coverage edge and one base changes the frame, so taking the nearest AG and GT leaves the
    // verdict unsafe on 55% of candidates in a HEK sample. Weighting the boundary pairs by the
    // splice model's P(acceptor) x P(donor) and summing the verdict over them leaves 5%
    // genuinely split. Those are hatched rather than solid, and said out loud in the message.
    //
    // WHY MOST EXONS NAME NO RBP. A binding model asked which of 168 proteins holds an exon
    // reaches rank one for about a tenth of them. A name comes from the knockdown panel where
    // the exon is in it, or from a calibrated sequence signature, and TDP-43 is the only RBP
    // calibrated so far. No call is the usual answer and is the honest one.
    //
    // WHY INCLUSION IS NOT REPORTED HERE. Inclusion is the exon against the transcripts that
    // skipped it, and a bigWig holds no junction reads. A ratio with nothing in its denominator
    // is not a measurement, so it is left out rather than printed as 1.0.
    return new Promise(async (resolve) => {
        if (Array.isArray(presetTrack)) presetTrack = presetTrack.filter(Boolean)[0] || null;
        const o = opts || {};
        const PY = window['env']['apiUrl'] + '/py/bio/cryptic/repressor-exons-track.py';
        const TOP = (o.top != null) ? +o.top : 200;

        const say = (m) => { try { graph.setMessage(m); } catch (e) { } };
        const geneOf = (t) => ('' + ((t && (t.description || t.name || t.geneID)) || ''))
            .split(';')[0].split('(')[0].trim();

        const coverageOf = (track) => {
            // The bigWig the track is already drawing, however the loader recorded it. Asking
            // the user again for a file they have open is the wrong question.
            const keys = ['bigwig', 'bigWig', 'coverageFile', 'rnaseq', 'rnaSeq', 'bwFile'];
            for (const k of keys) if (track && track[k]) return '' + track[k];
            for (const L of (track && track.track_layers) || []) {
                for (const k of keys) if (L && L[k]) return '' + L[k];
                if (L && L.data_type && /\.bw$|\.bigwig$/i.test('' + L.data_type)) return '' + L.data_type;
            }
            return (o.coverage ? '' + o.coverage : '');
        };

        const spanOf = (track) => {
            if (track.genomicStart != null && track.genomicEnd != null) {
                return track.chromosome
                    ? ('' + track.chromosome + ':' + Math.min(+track.genomicStart, +track.genomicEnd)
                        + '-' + Math.max(+track.genomicStart, +track.genomicEnd))
                    : '';
            }
            return '';
        };

        const load = async (track) => {
            if (!track) { say(' No track selected. '); return null; }
            const gene = geneOf(track);
            const bw = coverageOf(track);
            if (!bw) {
                graph.setError(' This track has no coverage loaded. Load an RNASeq bigWig onto it '
                    + 'first, or run BajaCrypticFinder over coverage to pick a dataset. ');
                return null;
            }
            say(' Reading the coverage on ' + (track.name || 'the track') + '… ');

            // The python service reports its own progress through the monitor at param(0);
            // the real arguments start at param(1), as every service in py/bio does.
            const em = new EngineMonitor((m) => {
                try { say(' ' + m + ' '); } catch (e) { }
            });
            let res = null;
            try {
                res = await exec(PY, em, gene, bw, spanOf(track), TOP);
            } catch (e) {
                graph.setError(' The repressor finder could not run: ' + ((e && e.message) ? e.message : e) + ' ');
                return null;
            }
            if (res && res.error) {
                graph.setError(' The repressor finder could not run: ' + res.error + ' ');
                return null;
            }

            let rows = [];
            try { rows = JSON.parse(res.exons); } catch (e) { rows = []; }

            // NOTHING FOUND IS ITS OWN ANSWER. An intron with no bump above its own background
            // is a different result from an intron that was never looked at, and the message
            // says which.
            if (!rows.length) {
                say(' No coverage in the introns of ' + (gene || (track.name || 'this track'))
                    + ' stands above its own background, so there is nothing to call. '
                    + 'That is a statement about this sample, not about the gene. ');
                resolve({ exons: [], drawn: 0, repressor: 0, switch: 0 });
                return { exons: [], drawn: 0 };
            }

            const RepressorExonLayer = await exec('baja/bio/splicing/repressor-exon-layer.js');
            const tg = track.tgraph;
            const layer = new RepressorExonLayer((track.name || 'track') + '_RepressorExons',
                tg.xmin, tg.xmax, track);
            layer.color = 'rgba(201,58,92,0.25)';
            layer.fillstyle = layer.color;

            let drawn = 0, nRep = 0, nSw = 0, nNo = 0, nSplit = 0, offTranscript = 0, named = 0;
            for (const r of rows) {
                // Genomic to track-local where the track is a spliced transcript. An exon the
                // splicing removed is not on that mRNA; it is counted rather than dropped in
                // silence, because fewer than expected needs a reason beside it.
                let lo = +r.exonStart, hi = +r.exonEnd;
                if (track.genomicStart != null && track.genomicToLocal) {
                    let a0 = null, a1 = null;
                    try { a0 = track.genomicToLocal(+r.exonStart); a1 = track.genomicToLocal(+r.exonEnd); }
                    catch (e) { a0 = a1 = null; }
                    if (a0 == null || a1 == null) { offTranscript++; continue; }
                    lo = Math.min(a0, a1); hi = Math.max(a0, a1);
                }
                if (!isFinite(lo) || !isFinite(hi)) continue;

                const p = +r.consequenceProbability;
                if (r.consequence === 'repressor') nRep++;
                else if (r.consequence === 'switch') nSw++;
                else if (r.consequence === 'no_change') nNo++;
                if (p < 0.9) nSplit++;
                if (r.rbp && r.rbp !== 'no call') named++;

                const short = (r.consequence === 'repressor' ? 'decay'
                    : (r.consequence === 'switch' ? 'protein'
                        : (r.consequence === 'no_change' ? 'no change' : '?')))
                    + ' ' + p.toFixed(2)
                    + ((r.rbp && r.rbp !== 'no call') ? (' · ' + r.rbp) : '');
                layer.addExon(lo, hi, r.consequence, p, r.rbp, r.rbpProbability, short);
                drawn++;
            }

            if (!drawn) {
                say(' Every candidate fell outside this spliced transcript, so none could be drawn. '
                    + 'Run it on the genomic track instead. ');
                resolve({ exons: rows, drawn: 0, offTranscript: offTranscript });
                return { exons: rows, drawn: 0 };
            }

            track.addLayer(layer);
            if (layer.setTimedHighlight) layer.setTimedHighlight(4000);
            try { graph.refresh ? graph.refresh() : graph.draw(); } catch (e) { }
            if (graph.wake) { graph.wake(); setTimeout(() => { try { graph.wake(); } catch (e) { } }, 4100); }

            // WHICH BOUNDARY MODEL RAN, because the answer differs. Without BajaSplice the
            // boundaries are weighted by proximity, which is weaker, and a probability from
            // that should not be read as one from the splice model.
            say(' ' + drawn + ' exon(s) on ' + (track.name || 'the track') + ': '
                + nRep + ' destroy the message, ' + nSw + ' change the protein'
                + (nNo ? (', ' + nNo + ' change no protein (UTR or past the stop)') : '')
                + (nSplit ? (', ' + nSplit + ' too close to call and drawn hatched') : '')
                + (offTranscript ? (', ' + offTranscript + ' off the spliced transcript') : '')
                + '. ' + (named ? (named + ' with an RBP named; ') : 'No RBP named; ')
                + 'boundaries from ' + (res.boundaryModel || 'the splice model')
                + '. Below the line destroys the message, above it changes the protein. ');

            const out = {
                exons: rows, drawn: drawn, repressor: nRep, switch: nSw, noChange: nNo,
                split: nSplit,
                named: named, offTranscript: offTranscript,
                boundaryModel: res.boundaryModel || null, track: track.name || null
            };
            resolve(out);
            return out;
        };

        if (presetTrack) { if ((await load(presetTrack)) == null) resolve(null); return; }

        let selectedTrack = null;
        graph.clearMouseListeners('baja/manchester/menu/mouse-over-highlight.js');
        graph.setMouseMode('select-track');
        graph.selectOff();
        say(' Select a track with coverage loaded… ');
        const menuList = [
            { label: 'Repressor exons', header: true },
            {
                label: 'Find repressor exons here',
                click: async () => { if ((await load(selectedTrack)) == null) resolve(null); }
            },
            {
                label: 'Cancel',
                click: () => {
                    try { graph.clearMouseListeners(); graph.setMouseMode('navigate'); } catch (e) { }
                    say(' ');
                    resolve(null);
                }
            }
        ];
        graph.addMouseMoveListener((x, y) => {
            const i = graph.getTrack(x, y);
            if (i >= 0) { graph.deselectAllTracks(); if (graph.track[i]) graph.track[i].showResizeBar = true; }
        });
        graph.addMouseDownListener(async (x, y) => {
            const i = graph.getTrack(x, y);
            if (i >= 0) selectedTrack = graph.track[i];
            if (selectedTrack) graph.showMenu(menuList, x, y);
        });
    });
}
