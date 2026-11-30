function (graph, track, rows, meta) {

    // THE BLAST HITS, AS A LAYER ON THE TRACK.
    //   await exec('baja/bio/protein/blast-layer.js', graph, t, rows,
    //              { database_label, job, queryLen, offset });
    //
    // A table in an overlay answers "what is this protein"; it is gone the moment it is
    // closed and it says nothing about WHERE on the track each hit sits. A BLAST alignment
    // is an interval in protein space -- residues 412 to 540 of the query -- and the one
    // thing the editor is good at is showing an interval against the sequence. So the hits
    // go on the track: one bar per hit, over the codons it aligns to, and a hit that covers
    // one domain and not the rest is then obvious rather than a number in a column.
    //
    // THE BARS ARE THE SAME EVIDENCE AS THE TABLE, NOT A SUMMARY OF IT. Each one spans the
    // query residues the alignment actually covered, so a 40% coverage hit is visibly short.
    // Nothing is rounded into a verdict and no hit is dropped for being weak: the colour
    // carries identity and the help panel carries the numbers, and which hits matter is the
    // reader's call.
    //
    // ONE LAYER PER DATABASE. Searching Swiss-Prot and then all of UniProtKB is two
    // questions with two answers, and stacking the second on the first would present them
    // as one. A repeat of the SAME database replaces its own layer, because that is a rerun
    // rather than a second result.
    return (async () => {
        const M = meta || {};
        const t = track;
        const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
        const say = (m) => { try { graph.setMessage(' ' + m + ' '); } catch (e) { } };
        if (!t) return null;

        const dbLabel = ('' + (M.database_label || M.database || 'UniProt')).trim();
        const NAME = 'BLAST · ' + dbLabel;

        // WHERE EACH RESIDUE SITS. One definition, shared with the domain layer: without
        // codonPos a hit at "residues 412 to 540" has nowhere to go on an axis of bases.
        let cds = null;
        try { cds = await exec('baja/bio/protein/protein-of-track.js', t); } catch (e) { cds = null; }
        if (!cds) {
            say('The hits could not be drawn on ' + (t.name || 'the track') + ': it has no '
                + 'coding sequence to place them against. The table has them.');
            return null;
        }
        const posOf = (aa) => (aa >= 1 && aa <= cds.codonPos.length) ? cds.codonPos[aa - 1] : -1;

        // THE OFFSET, for a BLAST of a SELECTION. The query was residues of the selection,
        // so hit coordinates are 1-based within it; the first of them is residue `offset` of
        // the whole protein. Without this every hit from a selected-span search would be
        // drawn at the start of the gene, which looks like a result and is not one.
        const off = Math.max(0, Math.round(+M.offset || 0));

        let TrackLayer = null;
        try { TrackLayer = await exec('baja/bio/track-layer.js'); } catch (e) { TrackLayer = null; }
        if (typeof TrackLayer !== 'function') {
            say('The hits could not be drawn: the layer class could not be loaded. '
                + 'The table has them.');
            return null;
        }

        // A rerun of the same database replaces its own layer rather than stacking.
        //
        // MATCHED ON A FIELD, NOT ON THE NAME. TrackLayer sanitises what it is given --
        // 'BLAST \u00b7 UniProtKB/Swiss-Prot (reviewed)' comes back as
        // 'BLAST_UniProtKB_Swiss_Prot_reviewed' -- so a comparison against the name as
        // passed never matches and every rerun quietly stacks another layer. blast_db is
        // set here and read here, so nothing in between can reshape it.
        try {
            t.track_layers = (t.track_layers || []).filter(
                (l) => !(l && ('' + l.data_type) === 'BLAST' && ('' + l.blast_db) === dbLabel));
        } catch (e) { }

        // Built in the order the hits arrived, which is EBI's ranking by E value.
        const spans = [];
        for (const h of list) {
            const a = posOf(off + (+h.q_from || 0)), b = posOf(off + (+h.q_to || 0));
            if (a < 0 || b < 0) continue;
            // codonPos runs 3'->5' on a minus-strand track, so the span is ordered here
            // rather than assumed; +2 takes in the last codon's remaining two bases.
            spans.push({
                x1: Math.min(a, b), x2: Math.max(a, b) + 2,
                nm: ('' + (h.acc || '?')) + (h.organism ? ('  ' + h.organism) : ''),
                h: h
            });
        }
        if (!spans.length) {
            say(list.length
                ? ('None of the ' + list.length + ' hits could be placed on ' + (t.name || 'the track')
                    + ': their query positions fall outside its coding sequence. The table has them.')
                : ('No hits to draw.'));
            return null;
        }

        // THE LAYER'S X DOMAIN IS THE TRACK'S, NOT THE HITS'.
        //
        // Every frame the track sets each layer's screen width to the TRACK's full width
        // (track.js: l.setWidth(graph.screenWidth(this.tgraph.width))) while the layer's own
        // x range stays whatever the constructor was given. Built over the hits' own span,
        // this layer was therefore stretched from that span across the whole track: for a
        // whole-protein BLAST on a gene track the CDS is a fraction of the gene, and for a
        // BLAST of a SELECTION it is a fraction of that again. The bars landed in the wrong
        // place by the ratio between the two, which is a picture that looks entirely
        // plausible.
        //
        // Every other layer in the editor builds over the track -- conservation-layer.js,
        // cdd-domain-layer.js, cis-attribution.js, aso-walk.js -- and this was the outlier.
        // The intervals are in track coordinates either way; only the frame they are read
        // against changes.
        const lo = Math.min(+t.xi, +t.xf), hi = Math.max(+t.xi, +t.xf);
        if (!isFinite(lo) || !isFinite(hi) || hi <= lo) {
            say('The hits could not be drawn: ' + (t.name || 'the track')
                + ' has no coordinate range to draw them against. The table has them.');
            return null;
        }
        const layer = new TrackLayer(NAME, lo, 0, hi, 1);
        layer.type = 'TrackLayer';
        layer.data_type = 'BLAST';
        layer.blast_db = dbLabel;
        layer.drawStyle = 'interval';
        layer.color = 'rgba(43,120,191,0.20)';
        layer.fillstyle = 'rgba(43,120,191,0.20)';
        try { layer.setLabelFont('10px Arial'); } catch (e) { }
        // A whole gene in view is exactly where this layer is worth having, and the default
        // label threshold only shows names once the bases are readable: the hits would draw
        // as unlabelled slivers. This layer's content IS its labels.
        layer.labelZoomThreshold = 0;
        layer.avoidLabelOverlap = true;
        // THE BAND IS 0 TO 1, AND NOTHING MAY LEAVE IT.
        //
        // A layer has its own tgraph with its own y range, set by the constructor above:
        // (name, lo, 0, hi, 1) means y runs 0..1. The first version of this used the domain
        // layer's ladder -- 0.50 with a 0.22 step -- which puts lane 3 at 1.16, outside the
        // band. The domain layer gets away with that because a protein rarely has four
        // overlapping domains. A BLAST against UniProtKB Human returns fifty hits and most
        // of them span the WHOLE protein, so almost every one claimed a lane of its own and
        // the bars climbed off the top of the track, which is exactly what they did.
        //
        // So the ladder fits the band by construction and the lane count is capped, rather
        // than either being left to the data.
        const BASE = 0.40, STEP = 0.14, MAX_LANES = 5;
        layer.barHeightPx = 9;
        layer.laneStep = STEP;
        // TWO HITS MAY COVER THE SAME RESIDUES, and here they routinely do: a BLAST against
        // a whole-proteome database returns many proteins aligning over the same stretch.
        // addInterval drops a bar whose span matches one already stored unless this is set,
        // so without it the ten best hits over the same domain would come out as one bar
        // and nine silently missing results.
        layer.allowStackedIntervals = true;

        // COLOUR CARRIES IDENTITY, on one hue so the bars read as one kind of thing and the
        // eye is comparing shade rather than guessing at a legend. Full identity is solid;
        // a distant homologue is faint. The number itself is in the help panel, because a
        // shade is a hint and not a measurement.
        const shadeOf = (pct) => {
            const p = (pct == null || !isFinite(pct)) ? 40 : Math.max(0, Math.min(100, +pct));
            return 'hsla(209,72%,46%,' + (0.14 + 0.46 * (p / 100)).toFixed(3) + ')';
        };

        // BEST FIRST, AND ONLY WHAT FITS.
        //
        // EBI returns hits ordered by E value, so the order they arrive in IS the ranking,
        // and keeping it means the lanes that exist hold the best hits rather than whichever
        // happened to start furthest left. A hit that would need a sixth lane is not drawn:
        // fifty near-identical full-length bars is a wall rather than a picture, and the
        // ones left out are the weakest and are all still in the panel and the table.
        //
        // Leaving something out quietly would be the worse half of this, so both numbers
        // are counted and said.
        const laneEnd = [];
        let drawn = 0, skipped = 0;
        for (const sp of spans) {
            let lane = 0;
            while (lane < laneEnd.length && laneEnd[lane] > sp.x1) lane++;
            if (lane >= MAX_LANES) { skipped++; continue; }
            laneEnd[lane] = sp.x2;
            const y = BASE + lane * STEP;
            try { layer.addInterval(sp.x1, sp.x2, y, sp.nm); } catch (e) { continue; }
            try { layer.setIntervalColor(sp.x1, sp.x2, y, sp.nm, shadeOf(sp.h.identity)); } catch (e) { }
            drawn++;
        }
        if (!(layer.intervals || []).length) {
            say('The hits could not be drawn on ' + (t.name || 'the track') + '. The table has them.');
            return null;
        }

        // ---- THE INFORMATION, which is the half of this that a bar cannot carry ----------
        const ev = (x) => {
            if (x == null || !isFinite(x)) return '--';
            if (x === 0) return '0';
            if (x < 0.001 || x >= 10000) return (+x).toExponential(1);
            return (+x).toPrecision(2);
        };
        const pct = (x) => (x == null || !isFinite(x)) ? '--' : ((+x).toFixed(1) + '%');
        const info = [];
        for (const sp of list.slice(0, 8)) {
            info.push([('' + (sp.acc || '?')), [
                sp.desc ? ('' + sp.desc).slice(0, 70) : null,
                sp.organism || null,
                (sp.identity != null) ? (pct(sp.identity) + ' identity'
                    + (sp.align_len ? (' over ' + sp.align_len + ' aligned residues') : '')) : null,
                (sp.coverage != null) ? (pct(sp.coverage) + ' of the query') : null,
                'E ' + ev(sp.evalue)
            ].filter(Boolean).join(' · ')]);
        }
        if (list.length > info.length) {
            info.push(['+' + (list.length - info.length) + ' more', 'Hover a bar for its accession.']);
        }
        if (skipped) {
            info.push([drawn + ' of ' + list.length + ' drawn',
                'The other ' + skipped + ' overlap these and would have stacked off the top of '
                + 'the track, so they are not drawn. They are the weakest by E value and are '
                + 'all listed above and in the table.']);
        }
        info.push(['bars', 'Each bar is one BLAST hit, drawn over the codons encoding the query '
            + 'residues its alignment covered. A hit that matches one domain and nothing else '
            + 'is a short bar, which is the thing a percentage in a table does not show.']);
        info.push(['shade', 'Darker is higher identity, on one hue. The shade is a hint; the '
            + 'numbers above are the measurement.']);
        info.push(['identity', 'Counted over the ALIGNED stretch, not the whole query, with '
            + 'the aligned length beside it. Query coverage is the other number: how much of '
            + 'the protein the alignment spans at all.']);
        info.push(['E value', 'How many hits this good would be expected by chance in a '
            + 'database this size. It depends on the database, so it is not comparable '
            + 'between searches of different ones.']);

        layer.decor = {
            callout: {
                text: 'UniProt BLAST: ' + list.length + ' hit' + (list.length === 1 ? '' : 's')
                    + (skipped ? (' · ' + drawn + ' drawn') : '')
                    + ' · ' + dbLabel,
                x0: lo, x1: hi, color: 'rgba(30,90,160,0.95)'
            },
            help: {
                title: 'BLAST hits against ' + dbLabel,
                rows: info,
                note: 'Search: blastp at EMBL-EBI, which is the service the UniProt website’s '
                    + 'own BLAST button submits to, against the same databases'
                    + (M.job ? (' · job ' + M.job) : '')
                    + (M.queryLen ? (' · query ' + M.queryLen + ' aa') : '')
                    + '. A hit means the sequences resemble each other; it does not show the two '
                    + 'proteins do the same thing, and a database searched is the only database '
                    + 'answered about.'
            }
        };

        try {
            if (typeof t.addLayer === 'function') t.addLayer(layer);
            else (t.track_layers = t.track_layers || []).push(layer);
        } catch (e) {
            say('The hits could not be added to ' + (t.name || 'the track') + ': ' + e
                + '. The table has them.');
            return null;
        }
        try { if (graph.wake) graph.wake(); } catch (e) { }
        return layer;
    })();
}
