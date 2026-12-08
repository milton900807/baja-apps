function (graph, genegraph_panel_layout, presetTrack, opts) {
    // THE BAJASPLICE EXON FINDER, DRAWN ON THE TRACK IT SEARCHED.
    //   exec('baja/bio/splicing/cryptic-exon-layer.js', graph, genegraph_panel_layout [, track] [, opts])
    //
    // WHY THIS AND NOT cryptic-exon-candidates.js, which is also in this folder and also
    // returns acceptor/donor pairs. That module filters sites at 0.15 and pairs what
    // survives. bajasplice/exons.py states the measurement that rules the approach out for
    // cryptic exons: their two sites are individually WEAK, median probability 0.02 at the
    // acceptor and 0.09 at the donor across the TDP-43 set. A 0.15 floor discards the real
    // ones before pairing begins, so that module answers a different question -- where are
    // the strong unannotated pairs -- and this one is what a cryptic exon search needs.
    //
    // find_exons enumerates pairs from a floor of 0.001 and scores each PAIR with ExonNet
    // over the SpliceNet trunk features at both ends, across the exon body and both flanks,
    // plus length and UG-repeat content: AUC 0.866 on held-out data against 13,816
    // dinucleotide-matched decoys. The finding stays in the library; this only draws it.
    //
    // GENE MODE WHERE THERE IS A GENE. A gene search masks the annotation, so the list is
    // novel exons; a region search masks nothing and returns annotated exons too. The
    // difference decides what the list MEANS, so it is reported and never inferred.
    //
    // Nothing here says the spliceosome uses a candidate. ExonNet says the pair looks like
    // an exon, and for the exon_cryptic checkpoint, like a TDP-43 repressed one.
    //
    // THE OTHER ENTRY POINT, and how this differs. BajaCrypticFinder
    // (baja/bio/splicing/bajacryptfinder.js, in the models library) runs the SAME enumeration
    // -- bajacrypt_tdp_43.find calls find_exons too -- and then ranks the candidates by
    // UG-tract occupancy and gives each a TDP-43 threshold band. It answers BY GENE, into a
    // table. This draws the candidates where they are on the track, which is the question
    // "what is in this intron" rather than "which of these releases first". When the ranking
    // or the threshold is what somebody wants, that panel is the better answer and this one
    // should not be mistaken for it.
    return new Promise(async (resolve, reject) => {
        if (Array.isArray(presetTrack)) presetTrack = presetTrack.filter(Boolean)[0] || null;
        const o = opts || {};
        const PY = window['env']['apiUrl'] + '/py/bio/splice/exon-finder.py';
        const TOP = (o.top != null) ? +o.top : 20;
        const STRONG = (o.strong != null) ? +o.strong : 0.5;
        const COLOUR = { strong: '#d94f8a', weak: '#7a5c86', annotated: '#5b6b7a' };

        const spanOf = (track) => {
            let a = +track.xi, b = +track.xf;
            if (track.genomicStart != null && track.genomicEnd != null) {
                return { lo: Math.min(+track.genomicStart, +track.genomicEnd),
                    hi: Math.max(+track.genomicStart, +track.genomicEnd), child: false };
            }
            return { lo: Math.min(a, b), hi: Math.max(a, b), child: !!track.parent };
        };

        const load = async (track) => {
            if (!track) return null;

            const chr = track.chr || track.chromosome || '';
            const span = spanOf(track);
            const gene = ('' + (o.gene || track.gene || track.geneName || '')).trim();

            // A SPLICED TRANSCRIPT TRACK CARRIES NO INTRONS, which is the one place a
            // cryptic exon can be, so searching it would be searching the wrong sequence.
            // Said as its own answer rather than as an empty result.
            if (!gene && span.child) {
                graph.setMessage(' ' + (track.name || 'That track') + ' is a spliced transcript'
                    + ' and has no introns to search. Run this on the gene track, or name the'
                    + ' gene so the finder can mask the annotation itself. ');
                return null;
            }
            if (!gene && (!chr || !isFinite(span.lo) || !isFinite(span.hi))) {
                graph.setMessage(' ' + (track.name || 'That track') + ' has no gene name and no'
                    + ' chromosome and range, so there is nothing to search. ');
                return null;
            }

            // The GENE strand, not the strand of the genomic slice: on a pre-mRNA track
            // track.strand is the window's, always +, while the annotations carry the gene's.
            let strand = (+track.strand >= 0) ? 1 : -1;
            try {
                const St = await exec('baja/bio/track-strand.js');
                strand = St.geneStrand(track);
            } catch (e) { }

            const em = new EngineMonitor((m) => {
                try { log(m); graph.setMessage(' ' + m + ' '); } catch (e) { }
            });
            graph.setMessage(gene
                ? (' Scoring candidate exon pairs in ' + gene + '… ')
                : (' Scoring candidate exon pairs across ' + chr + ':'
                    + Math.round(span.lo) + '-' + Math.round(span.hi) + '… '));

            let res;
            try {
                res = await exec(PY, em, gene, chr, Math.round(span.lo), Math.round(span.hi),
                    strand, TOP, (o.model || ''), (o.lengths ? JSON.stringify(o.lengths) : ''));
            } catch (e) {
                graph.setError(' Could not run the exon finder on ' + (track.name || 'the track')
                    + ': ' + ((e && (e.message || e)) || 'the request failed') + ' ');
                return null;
            }
            if (res && res.error) {
                graph.setError(' The exon finder could not run: ' + res.error + ' ');
                return null;
            }

            let rows = [];
            try { rows = JSON.parse(res.exons); } catch (e) { rows = []; }

            // NOTHING FOUND IS ITS OWN ANSWER, and the finder says how many pairs it
            // considered, so an empty list can say whether it searched and found nothing or
            // never had anything to search.
            if (!rows.length) {
                const n = (res.pairsConsidered != null) ? +res.pairsConsidered : null;
                graph.setMessage(' No candidate exons returned for '
                    + (gene || (track.name || 'the track'))
                    + ((n != null)
                        ? (': ' + n + ' acceptor and donor pair(s) were scored and none ranked.')
                        : '. The finder scored no pairs, which usually means the region holds no'
                            + ' AG and GT pair of a plausible exon length.') + ' ');
                resolve({ exons: [], drawn: 0, strong: 0, model: res.model || null });
                return { exons: [], drawn: 0 };
            }

            const Annotation = await exec('flexigraph/annotation.js');
            let drawn = 0, strong = 0, annotated = 0, offTranscript = 0;
            for (const r of rows) {
                // Genomic to track-local where the track is a transcript; a candidate the
                // splicing removed is not on the mRNA, and is counted rather than dropped
                // silently, because fewer than expected needs a reason beside it.
                let lo = +r.exonStart, hi = +r.exonEnd;
                if (span.child) {
                    let a0 = null, a1 = null;
                    try {
                        a0 = track.genomicToLocal(+r.exonStart);
                        a1 = track.genomicToLocal(+r.exonEnd);
                    } catch (e) { a0 = a1 = null; }
                    if (a0 == null || a1 == null) { offTranscript++; continue; }
                    lo = Math.min(a0, a1); hi = Math.max(a0, a1);
                }
                if (!isFinite(lo) || !isFinite(hi)) continue;

                const isAnnotated = !!(r.acceptorAnnotated || r.donorAnnotated);
                if (isAnnotated) annotated++;
                const isStrong = +r.score >= STRONG;
                if (isStrong) strong++;

                const label = 'exon candidate ' + r.length + ' nt'
                    + (r.inFrame ? ', in frame' : ', frame-shifting')
                    + ' · ' + (+r.score).toFixed(3)
                    + ' · acceptor ' + (+r.acceptorProb).toFixed(3)
                    + ', donor ' + (+r.donorProb).toFixed(3)
                    + (isAnnotated ? ' · an annotated end' : '');
                const a = new Annotation('cryptic-exon', label, lo, hi);
                a.color = isAnnotated ? COLOUR.annotated : (isStrong ? COLOUR.strong : COLOUR.weak);
                a.exonScore = +r.score;
                a.exonRank = +r.rank;
                a.exonInFrame = !!r.inFrame;
                a.exonAnnotatedEnd = isAnnotated;
                try { track.add(a); drawn++; } catch (e) { }
            }

            try { graph.refresh ? graph.refresh() : graph.draw(); } catch (e) { }

            // WHICH MODEL, AND WHETHER THE ANNOTATION WAS MASKED. The same gene answers
            // differently under exon and exon_cryptic, and a region search returns annotated
            // exons a gene search hides. A count without those two facts cannot be read.
            const masked = (res.annotationMasked === true || res.annotationMasked === 'true');
            graph.setMessage(' ' + drawn + ' candidate exon(s) on ' + (track.name || 'the track')
                + ', ' + strong + ' scoring ' + STRONG + ' or better'
                + (annotated ? (', ' + annotated + ' with an annotated end') : '')
                + (offTranscript ? (', ' + offTranscript + ' off the spliced transcript') : '')
                + '. ' + (masked
                    ? 'Annotated exons were masked, so these are novel.'
                    : 'Nothing was masked, so annotated exons are in this list.')
                + (res.model ? (' Model: ' + res.model + '.') : '')
                + ' The model says the pair looks like an exon, not that it is spliced. ');

            const out = { exons: rows, drawn: drawn, strong: strong, annotated: annotated,
                offTranscript: offTranscript, model: res.model || null, masked: masked,
                pairsConsidered: (res.pairsConsidered != null) ? +res.pairsConsidered : null,
                track: track.name || null };
            resolve(out);
            return out;
        };

        if (presetTrack) {
            if ((await load(presetTrack)) == null) resolve(null);
            return;
        }

        let selectedTrack = null;
        graph.clearMouseListeners('baja/manchester/menu/mouse-over-highlight.js');
        graph.setMouseMode('select-track');
        graph.selectOff();
        graph.setMessage(' Select a track to run the exon finder on… ');
        const menuList = [
            { label: 'BajaSplice exon finder', header: true },
            {
                label: 'Find candidate exons here',
                click: async () => { if ((await load(selectedTrack)) == null) resolve(null); }
            },
            {
                label: 'Cancel',
                click: () => {
                    try { graph.clearMouseListeners(); graph.setMouseMode('navigate'); } catch (e) { }
                    graph.setMessage(' ');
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
