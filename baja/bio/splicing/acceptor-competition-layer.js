function (graph, track, exon, result) {

    // THE COMPETING ACCEPTORS, AS A LAYER ON THE TRACK.
    //   await exec('baja/bio/splicing/acceptor-competition-layer.js', graph, t, exon, r)
    //
    // The full-screen picture answers the question and then it is gone. On the track the
    // answer sits against the sequence, beside the exons either side, next to whatever else
    // is drawn there -- a variant, a domain, an ASO walk -- which is where a competing
    // acceptor stops being a number and becomes a thing in a place.
    //
    // THE BAR IS THE CONSEQUENCE, NOT THE SITE. An acceptor is two bases. At gene zoom two
    // bases is less than a pixel, so a layer of true-width site markers would be a row of
    // invisible ticks, and widening them to be seen would draw a 2 nt feature as a 200 nt
    // one -- a lie told for legibility. What has real width here is what using the site
    // would DO: the stretch between it and the exon's 5' end, which is the bases the exon
    // would gain (a site upstream, in the intron) or lose (a site downstream, inside the
    // exon). That span is the thing worth seeing against the sequence, and it is measured
    // rather than invented. The label on every bar says so.
    //
    // COLOUR MEANS WHAT IT MEANS EVERYWHERE ELSE: teal the exon's own acceptor, orange a
    // rival that reaches it, grey-blue a site that was scored and does not. The same three
    // facts as the drawing and the table, so nothing has to be relearned.
    //
    // ONE LAYER PER EXON. Running it again for the same exon replaces that exon's layer,
    // because that is a rerun; running it for a DIFFERENT exon adds one, because comparing
    // two exons on one track is a reason to have both.
    //
    // SITE STRENGTH, NOT PSI, in the panel as everywhere else.

    return (async () => {
        const t = track;
        const r = result;
        const say = (m) => { try { graph.setMessage(' ' + m + ' '); } catch (e) { } };
        if (!t || !r || !r.ok) return null;

        const exName = (r.exon && r.exon.name) || (exon && exon.name) || 'this exon';
        const NAME = 'Acceptor competition · ' + exName;

        let TrackLayer = null;
        try { TrackLayer = await exec('baja/bio/track-layer.js'); } catch (e) { TrackLayer = null; }
        if (typeof TrackLayer !== 'function') {
            say('The competing acceptors could not be drawn: the layer class could not be '
                + 'loaded. The full-screen view has them.');
            return null;
        }

        // MATCHED ON A FIELD, NOT ON THE NAME. TrackLayer sanitises what it is given --
        // 'Acceptor competition · exon 16' comes back as
        // 'Acceptor_competition_exon_16' -- so comparing against the name as passed never
        // matches and every rerun quietly stacks another layer.
        try {
            t.track_layers = (t.track_layers || []).filter(
                (l) => !(l && ('' + l.data_type) === 'ACCEPTOR_COMPETITION'
                    && ('' + l.ac_exon) === exName));
        } catch (e) { }

        const plus = !!r.plus;
        const exStart = plus ? Math.min(+r.exon.lo, +r.exon.hi) : Math.max(+r.exon.lo, +r.exon.hi);
        const mine = (r.rows || []).find((x) => x.isAuthentic) || null;
        const reaches = (x) => !x.near && mine && mine.score != null && x.score >= mine.score - 0.05;

        // A SCORE FLOOR, SAID RATHER THAN SILENT. Every scored position in the window would
        // be a row of noise around the two or three that matter; the ones left out are the
        // weakest and are all in the full-screen view.
        const FLOOR = 0.3;
        const keep = (r.rows || []).filter((x) => x.isAuthentic || x.score >= FLOOR || reaches(x));
        const left = (r.rows || []).length - keep.length;
        if (!keep.length) {
            say('Nothing to draw: no site in the window scores above ' + FLOOR
                + '. The full-screen view has them all.');
            return null;
        }

        const spans = [];
        for (const x of keep) {
            // The acceptor itself has no stretch -- it IS the boundary -- so it is drawn as
            // the two bases of its own AG rather than as a zero-width bar.
            const a = plus ? +x.x : (+x.x - 1);
            const b = a + 1;
            const isSelf = !!x.isAuthentic;
            const from = isSelf ? a : Math.min(a, plus ? exStart : exStart);
            const to = isSelf ? b : Math.max(b, plus ? exStart : exStart);
            spans.push({
                x1: Math.min(from, to), x2: Math.max(from, to),
                score: x.score, self: isSelf, hot: reaches(x),
                label: (isSelf
                    ? (x.score + ' · this exon’s acceptor')
                    : (x.score + ' · ' + (x.shift < 0 ? 'would add ' : 'would remove ')
                        + Math.abs(x.shift).toLocaleString() + ' nt · '
                        + (x.inFrame ? 'in frame' : 'frameshift')))
            });
        }

        // THE LAYER'S X DOMAIN IS THE TRACK'S, NOT THE DATA'S.
        //
        // Every frame the track sets each of its layers' screen width to the TRACK's full
        // width (track.js: l.setWidth(graph.screenWidth(this.tgraph.width))), while the
        // layer's own x range stays whatever the constructor was given. So a layer built
        // over the span of its own data is stretched from that span across the whole track:
        // this window is ~600 bases of a 64 kb gene, and its first bar came out as a line
        // across the entire screen. baja/bio/conservation-layer.js builds over
        // track.xi..track.xf for exactly this reason, and so does this.
        //
        // The intervals are in track coordinates either way. Only the frame they are read
        // against changes, which is the whole of the fault.
        const lo = Math.min(+t.xi, +t.xf), hi = Math.max(+t.xi, +t.xf);
        if (!isFinite(lo) || !isFinite(hi) || hi <= lo) {
            say('The competing acceptors could not be drawn: ' + (t.name || 'the track')
                + ' has no coordinate range to draw against.');
            return null;
        }
        const layer = new TrackLayer(NAME, lo, 0, hi, 1);
        layer.type = 'TrackLayer';
        layer.data_type = 'ACCEPTOR_COMPETITION';
        layer.ac_exon = exName;
        layer.ac_window = r.window;
        layer.drawStyle = 'interval';
        layer.color = 'rgba(111,148,168,0.20)';
        layer.fillstyle = 'rgba(111,148,168,0.20)';
        try { layer.setLabelFont('10px Arial'); } catch (e) { }
        // This layer's content IS its labels: a bar saying nothing is a stripe of colour,
        // and the default threshold only shows names once individual bases are readable.
        layer.labelZoomThreshold = 0;
        layer.avoidLabelOverlap = true;

        // THE BAND IS 0 TO 1 AND NOTHING MAY LEAVE IT. A layer's own tgraph has y 0..1, set
        // by the constructor above; a ladder that steps past 1 puts its top lanes off the
        // track, which is exactly what the BLAST layer did before its ladder was made to fit
        // the band by construction.
        const BASE = 0.40, STEP = 0.14, MAX_LANES = 5;
        layer.barHeightPx = 9;
        layer.laneStep = STEP;
        // A FLOOR ON THE DRAWN WIDTH, NOT ON THE COORDINATES. The acceptor's own bar is the
        // two bases of its AG, which at whole-gene zoom is a fraction of a pixel and draws
        // as nothing at all. minIntervalPx widens what is PAINTED and leaves x1 and x2
        // alone, so the tick sits exactly where the site is.
        layer.minIntervalPx = 3;
        // Two rivals on opposite sides of the acceptor both end at the exon's 5' end, so
        // their spans overlap and can coincide exactly. addInterval drops a bar whose span
        // matches one already stored unless this is set.
        layer.allowStackedIntervals = true;

        const colourOf = (sp) => sp.self ? 'rgba(54,209,196,0.85)'
            : (sp.hot ? 'rgba(232,116,59,0.78)' : 'rgba(111,148,168,0.45)');

        // The acceptor first so it takes the lane nearest the track, then the strongest
        // rivals: the lanes that exist hold the sites worth reading.
        spans.sort((a, b) => (b.self ? 1 : 0) - (a.self ? 1 : 0) || (b.score - a.score));
        const laneEnd = [];
        let drawn = 0, skipped = 0;
        for (const sp of spans) {
            let lane = 0;
            while (lane < laneEnd.length && laneEnd[lane] > sp.x1) lane++;
            if (lane >= MAX_LANES) { skipped++; continue; }
            laneEnd[lane] = sp.x2;
            const y = BASE + lane * STEP;
            try { layer.addInterval(sp.x1, sp.x2, y, sp.label); } catch (e) { continue; }
            try { layer.setIntervalColor(sp.x1, sp.x2, y, sp.label, colourOf(sp)); } catch (e) { }
            drawn++;
        }
        if (!(layer.intervals || []).length) {
            say('The competing acceptors could not be drawn on ' + (t.name || 'the track')
                + '. The full-screen view has them.');
            return null;
        }

        try { t.addLayer(layer); }
        catch (e) { t.track_layers = (t.track_layers || []).concat([layer]); }
        try { if (graph.wake) graph.wake(); } catch (e) { }

        // ---- the half a bar cannot carry ------------------------------------------------
        const info = [];
        info.push(['what the bars are', 'Each bar is the stretch between a competing acceptor '
            + 'and this exon’s 5′ end: the bases the exon would GAIN if that site were '
            + 'used (a site upstream, in the intron) or LOSE (a site downstream, inside the '
            + 'exon). It is not the width of the site, which is two bases and would be '
            + 'invisible at this zoom. The exon’s own acceptor is drawn as its own AG.']);
        info.push(['colour', 'Teal is this exon’s own acceptor. Orange is a site that '
            + 'reaches it: within 0.05 of its score, or above. Grey-blue was scored here and '
            + 'does not reach it. The same three meanings as the full-screen view.']);
        if (mine && mine.score != null) {
            info.push(['the acceptor', mine.score + ', rank ' + mine.rank + ' of ' + r.outOf
                + ' inside ±' + r.window.toLocaleString() + ' nt, above '
                + mine.percentile_track + '% of every acceptor position on this track.']);
        }
        if (r.rival) {
            info.push(['strongest rival', r.rival.score + ', '
                + Math.abs(r.rival.distance).toLocaleString() + ' nt '
                + (r.rival.distance < 0 ? 'upstream' : 'downstream') + ', '
                + (r.rival.inFrame ? 'in frame' : 'a frameshift') + ' if used.']);
        }
        if (left) {
            info.push([left + ' not drawn', 'They score below ' + FLOOR + ' and would be a row '
                + 'of noise around the sites that matter. They are all in the full-screen view.']);
        }
        if (skipped) {
            info.push([skipped + ' overlapping not drawn', 'Their spans overlap the ones above '
                + 'and would have stacked off the top of the track.']);
        }
        info.push(['not PSI', 'These are SITE STRENGTHS: how much a position looks like a '
            + '3′ splice site, not what fraction of transcripts used it. A close rival is a '
            + 'reason to expect the 5′ end to move, not a measurement that it does.']);

        try {
            await exec('baja/bio/decor-help.js', {
                decor: { help: { title: NAME, rows: info,
                    note: 'Drawn from the same measurement as the full-screen view: '
                        + r.outOf + ' scored positions within ±'
                        + r.window.toLocaleString() + ' nt of this exon’s acceptor.' } }
            }, graph);
        } catch (e) { say(r.headline); }

        return { layer: NAME, drawn: drawn, skipped: skipped, below_floor: left };
    })();
}
