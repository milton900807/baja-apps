function (track, bwPath) {
    // Apply a bigWig coverage onto `track` as an RNASeq TrackLayer.
    //   const ok = await exec('baja/data/apply-bigwig-to-track.js', track, path);
    // Resolves true when a layer was added, false otherwise (logged, not thrown).
    //
    // Lifted from baja/data/my-data.js's 'Add RNASeq' track-first flow (click a track, then
    // pick a file) so the FILE-FIRST flow -- pick the bigWig, then say which track it goes
    // on -- gets the same conversion rather than a second copy of it. The same reason
    // apply-bed-to-track.js and apply-vcf-to-track.js exist.
    //
    // The range is the track's selected sequence when it has one and its whole extent
    // otherwise, taken from selectedRange() because that resolves world-coordinate marks
    // and offset marks to the same absolute span.
    return (async () => {
        if (!track) { log('apply-bigwig: no track'); return false; }
        if (!bwPath) { log('apply-bigwig: no file'); return false; }
        if (track.chr === undefined || track.chr === null) {
            // The read is BY CHROMOSOME, so a track without one cannot be read against at
            // all. Said rather than attempted: the request would come back empty and look
            // like a file with no coverage over this gene.
            log('apply-bigwig: ' + (track.name || 'the track') + ' has no chromosome');
            return 'no-chromosome';
        }

        const TrackLayer = await exec('baja/bio/track-layer.js');
        const em = new EngineMonitor((msg) => { log(msg); });

        const epath = ('' + bwPath).replace(/\/+/g, '/');
        const range = { start: track.xi, end: track.xf };
        {
            const sel = (track.selectedRange && track.selectedRange()) || null;
            if (sel) { range.start = sel.start; range.end = sel.end; }
        }

        // chrX / chrY are named X and Y in the bigWig; everything else is passed through.
        const fix = (ochr) => (/^chrx$/i.test(ochr) ? 'X' : (/^chry$/i.test(ochr) ? 'Y' : ochr));

        let res;
        try {
            res = await exec('py/baja/bigwig/view-bigwig-userdata.py',
                em, epath, range.start, range.end, fix(track.chr));
        } catch (e) {
            log('apply-bigwig: the read failed: ' + ((e && (e.message || e)) || e));
            return false;
        }

        try {
            const rv = JSON.parse(res.values);
            if (!Array.isArray(rv) || !rv.length) {
                // AN EMPTY READ IS NOT A FAILURE, and it is not a layer either. Adding a flat
                // layer for it would draw a confident zero across the gene, which reads as
                // measured and is not.
                log('apply-bigwig: no coverage in ' + epath + ' over '
                    + track.chr + ':' + range.start + '-' + range.end);
                return 'empty';
            }

            // Named for the file, minus whichever extension it carries.
            const base = ('' + bwPath).split('/').pop().replace(/\.(bw|bigwig)$/i, '');
            const layer = new TrackLayer(base, track.xi, 0, track.xf, 1);
            layer.data_type = 'RNASeq';

            let max_exp = rv.reduce((max, tuple) => Math.max(max, tuple[1]), -Infinity);
            if (!max_exp || !isFinite(max_exp)) max_exp = 1.0;

            layer.addPolygonPoint(range.start, 0);
            for (const v of rv) {
                // v[1] can be null where the bigWig has no data for a base. `v === NaN` was
                // the old guard and is never true: NaN is not equal to itself, so it tested
                // nothing and a missing value went through as NaN into the polygon.
                const y = Number(v && v[1]);
                layer.addPolygonPoint(v[0], isFinite(y) ? y / max_exp : 0);
            }
            layer.addPolygonPoint(range.end, 0);
            layer.sortPolygonPoints();
            track.addLayer(layer);
            return true;
        } catch (e) {
            log('apply-bigwig: could not read the values for ' + (track.name || 'the track')
                + ': ' + ((e && (e.message || e)) || e));
            return false;
        }
    })();
}
