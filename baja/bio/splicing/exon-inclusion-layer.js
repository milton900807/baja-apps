function (graph, genegraph_panel_layout, presetTrack, opts) {
    // WHAT HOLDS THIS EXON IN, AND WHAT KEEPS IT OUT, drawn as two polygons.
    //   exec('baja/bio/splicing/exon-inclusion-layer.js', graph, genegraph_panel_layout, track, {
    //       acceptor: <track x>, donor: <track x> })
    //
    // The measurement is bajasplice/exon_cis.py through py/bio/splice/exon-inclusion-map.py:
    // a window is dinucleotide shuffled, the EXON is re-scored, and the change is what the
    // sequence under that window was contributing. This module only draws it.
    //
    // TWO LAYERS, NOT ONE SIGNED ONE. Inclusion above and exclusion below would read as one
    // quantity with a sign, and they are not: they are two different claims about what a
    // region does, and a reader filters and deletes them separately. Each carries its own
    // name so the track chip says which is which.
    //
    // ONLY WHAT IS SEPARABLE FROM THE SHUFFLING is drawn solid. A window whose delta sits
    // inside its own error bar is not a finding, and drawing it at the same weight as a real
    // one is how a map of noise comes to look like a map of regulation. Those are drawn
    // faint and are still there, because absent is a different claim from weak.
    return new Promise(async (resolve, reject) => {
        const o = opts || {};
        const track = presetTrack || null;
        if (!track) { graph.setError(' No track to map. '); resolve(null); return; }

        const seq = '' + (track.sequence || '');
        if (!seq) {
            graph.setError(' ' + (track.name || 'That track') + ' has no sequence, so there is'
                + ' nothing to score. ');
            resolve(null); return;
        }

        // The exon, as track x. Taken from the options when given, otherwise from the one
        // selected annotation, because guessing which exon was meant is worse than asking.
        let xi = (o.acceptor != null) ? +o.acceptor : null;
        let xf = (o.donor != null) ? +o.donor : null;
        if (xi == null || xf == null) {
            let picked = null;
            try {
                picked = (track.getSelectedAnnotations && track.getSelectedAnnotations()) || [];
            } catch (e) { picked = []; }
            if (picked.length === 1) { xi = +picked[0].xi; xf = +picked[0].xf; }
            else {
                graph.setMessage(' Select the exon to map, or name its acceptor and donor. '
                    + (picked.length > 1 ? 'More than one annotation is selected. ' : ''));
                resolve(null); return;
            }
        }
        if (!isFinite(xi) || !isFinite(xf) || xi === xf) {
            graph.setError(' That exon has no extent. '); resolve(null); return;
        }

        // TRANSCRIPT ORIENTATION, which is the only one on which "upstream" means anything.
        // The gene's strand comes off the annotations, not off track.strand, which on a
        // pre-mRNA track is the strand of the genomic slice and is always plus.
        let strand = 1;
        try {
            const St = await exec('baja/bio/track-strand.js');
            strand = St.geneStrand(track);
        } catch (e) { strand = (+track.strand >= 0) ? 1 : -1; }

        const lo = Math.min(xi, xf), hi = Math.max(xi, xf);
        const n = seq.length;
        const toIndex = (x) => Math.round(x - track.xi);
        let a = toIndex(lo), d = toIndex(hi);
        let used = seq;
        if (strand < 0) {
            // Reverse complement, and the indices flip with it: the acceptor of a
            // minus-strand exon is its HIGHER genomic coordinate.
            const comp = { A: 'T', C: 'G', G: 'C', T: 'A', N: 'N' };
            used = seq.split('').reverse().map((c) => comp[c] || 'N').join('');
            const a2 = (n - 1) - d, d2 = (n - 1) - a;
            a = a2; d = d2;
        }
        if (!(a >= 0 && a < d && d < n)) {
            graph.setError(' That exon is not inside the track sequence. '); resolve(null); return;
        }

        const em = new EngineMonitor((m) => { try { graph.setMessage(' ' + m + ' '); } catch (e) { } });
        graph.setMessage(' Shuffling windows and re-scoring the exon… ');

        let res;
        try {
            res = await exec(window['env']['apiUrl'] + '/py/bio/splice/exon-inclusion-map.py',
                em, used, a, d, (o.window || 50), (o.step || 25), (o.repeats || 8),
                (o.reach != null ? o.reach : ''), (o.rbps || ''));
        } catch (e) {
            graph.setError(' The map could not be built: ' + ((e && (e.message || e)) || 'it failed') + ' ');
            resolve(null); return;
        }
        if (res && res.error) { graph.setError(' ' + res.error + ' '); resolve(null); return; }

        let recs = [];
        try { recs = JSON.parse(res.records); } catch (e) { recs = []; }
        if (!recs.length) {
            graph.setMessage(' No windows were measurable for that exon. ');
            resolve({ records: [], drawn: 0 }); return;
        }

        const TrackLayer = await exec('baja/bio/track-layer.js');
        // Back to track x. The sequence was handed over in transcript orientation, so a
        // minus-strand result comes back on the flipped axis and has to be put back.
        const toX = (i) => (strand < 0) ? (track.xi + (n - 1 - i)) : (track.xi + i);

        const biggest = recs.reduce((m, r) => Math.max(m, Math.abs(+r.delta)), 0) || 1;
        const mk = (name, keep, color) => {
            const rows = recs.filter(keep);
            if (!rows.length) return null;
            const layer = new TrackLayer(name, track.xi, 0, track.xf, 1);
            layer.data_type = 'ExonInclusion';
            layer.color = color;
            layer.addPolygonPoint(toX(recs[0].start), 0);
            for (const r of rows) {
                const h = Math.abs(+r.delta) / biggest;
                const x1 = toX(+r.start), x2 = toX(+r.end);
                // A window is a BLOCK, not a point: the measurement applies to the whole
                // window, and a single point at its centre would draw a peak the data does
                // not support and invite reading an exact position off it.
                layer.addPolygonPoint(Math.min(x1, x2), 0);
                layer.addPolygonPoint(Math.min(x1, x2), h);
                layer.addPolygonPoint(Math.max(x1, x2), h);
                layer.addPolygonPoint(Math.max(x1, x2), 0);
            }
            layer.sortPolygonPoints();
            track.addLayer(layer);
            return rows.length;
        };

        const base = (track.name || 'exon') + '_' + (d - a + 1) + 'nt';
        const nIn = mk(base + '_holds_it_in', (r) => +r.delta > 0 && r.separable, '#2e9e6b');
        const nOut = mk(base + '_keeps_it_out', (r) => +r.delta < 0 && r.separable, '#c2483f');
        const nWeak = mk(base + '_below_its_own_noise',
            (r) => !r.separable && +r.delta !== 0, '#7b8794');

        try { graph.refresh ? graph.refresh() : graph.draw(); } catch (e) { }

        // EVERY NUMBER FROM THE RESULT, not from the request. The window count, which model
        // answered, and whether the walk was cut short at the receptive field, which is the
        // one that otherwise reads as "nothing regulatory out there".
        const clipped = (res.reachClipped === true || res.reachClipped === 'true');
        graph.setMessage(' ' + (res.windowsSearched || 0) + ' windows over '
            + (track.name || 'the track') + ': ' + (nIn || 0) + ' hold the exon in, '
            + (nOut || 0) + ' keep it out, ' + (nWeak || 0) + ' inside their own error bar. '
            + 'Exon score ' + (+res.referenceScore).toFixed(3) + ' from ' + (res.scoredWith || 'the model') + '. '
            + (clipped ? ('The walk stopped at the receptive field (' + res.receptiveField
                + ' nt); sequence beyond it cannot be measured, not measured as empty. ') : '')
            + 'A region carrying information the model uses is not a protein bound there. ');

        const out = { records: recs, inclusion: nIn || 0, exclusion: nOut || 0,
            weak: nWeak || 0, referenceScore: res.referenceScore,
            scoredWith: res.scoredWith, reachClipped: clipped };
        resolve(out);
    });
}
