function (graph, track, junction, options) {

    // IS THIS A KNOWN ISOFORM? ASKED OF A MODEL, AND MARKED AS RECALL.
    //   await exec('baja/bio/splicing/junction-isoforms.js', graph, track, j, {});
    //
    // The editor can say what a junction would do to the protein, which is arithmetic on
    // the sequence in front of it. It cannot say whether anyone has seen this isoform
    // before, because that is the literature and the transcript databases, and the only
    // thing here that has read either is a language model.
    //
    // So it is asked, and everything it says is labelled as what it is. The server is
    // forbidden from returning coordinates -- the client already knows where the junction
    // is, and a coordinate from recall sitting beside one from the sequence is
    // indistinguishable from it. What comes back is identifiers to look up and sentences
    // to check, each with its own confidence, and an accession in the wrong shape is
    // dropped before it reaches here, because an accession is the part of a row a person
    // will paste into a browser.

    return (async () => {
        const o = options || {};
        const say = (m) => {
            try { graph.setResultMessage(' ' + m + ' '); }
            catch (e) { try { graph.setMessage(' ' + m + ' '); } catch (e2) { } }
        };
        const j = junction || {};
        const d = Math.floor(+j.d), a = Math.floor(+j.a);
        const fmt = (n) => (Math.round(+n) || 0).toLocaleString();
        if (!isFinite(d) || !isFinite(a)) {
            say('That arc carries no coordinates, so there is nothing to look up.');
            return { ok: false, why: 'no coordinates' };
        }
        const t = track || {};
        const plus = +(t.strand != null ? t.strand : 1) >= 0;
        const lo = Math.min(d, a), hi = Math.max(d, a);

        // The exons the client can see, as ordinals. The server is told which exons the
        // span covers so it can answer in the same numbering the person is looking at.
        let exons = [];
        try {
            const R = await exec('baja/bio/track-regions.js', t);
            exons = (R && R.exons && R.exons()) || [];
        } catch (e) { exons = []; }
        const table = exons.map((e, i) => ({
            i: i + 1,
            start: Math.min(+e.xi, +e.xf), end: Math.max(+e.xi, +e.xf),
            len: Math.abs(+e.xf - +e.xi) + 1
        }));
        const covered = table.filter((e) => e.start > lo && e.end < hi).map((e) => e.i);
        const endsAt = (x) => {
            for (const e of table) { if (Math.abs(e.end - x) <= 2 || Math.abs(e.start - x) <= 2) return e.i; }
            return null;
        };

        const ctx = {
            gene: (t.gene || t.name || '').split(/[_;]/)[0] || t.name || '',
            transcript: t.transcript || t.transcriptId || t.name || '',
            chr: t.chr || t.chromosome || '',
            strand: plus ? '+' : '-',
            donor: d, acceptor: a, span: hi - lo + 1,
            kind: j.kind || '', psi: (j.mag != null && isFinite(+j.mag)) ? +j.mag : null,
            annotated: !!j.annotated,
            donor_exon: endsAt(d), acceptor_exon: endsAt(a),
            exons: table.length, skipped_exons: covered, exon_table: table
        };
        if (!ctx.gene && !ctx.transcript) {
            say('This track has no gene or transcript name on it, so there is nothing to '
                + 'look the junction up against.');
            return { ok: false, why: 'no gene' };
        }

        say('Looking for known isoforms carrying this junction…');
        let res = null;
        try {
            const em = new EngineMonitor((m) => { try { say('' + m); } catch (e) { } });
            res = await exec(window['env']['apiUrl'] + '/py/bio/editor/isoforms-with-junction.py',
                em, JSON.stringify(ctx), ('' + (o.extra || '')));
        } catch (e) {
            say('That lookup could not be run: ' + ((e && e.message) || e));
            return { ok: false, why: 'call failed' };
        }
        if (!res || res.error) {
            say('No isoform lookup: ' + ((res && res.error) || 'the server returned nothing') + '.');
            return { ok: false, why: (res && res.error) || 'no answer' };
        }
        let rows = [];
        try { rows = JSON.parse(res.isoforms || '[]') || []; } catch (e) { rows = []; }
        const note = ('' + (res.note || '')).trim();

        if (!rows.length) {
            // AN EMPTY ANSWER IS A FINDING. Said as one, with whatever the model could say
            // about why, rather than as a lookup that broke.
            say('Nothing known was found for this junction'
                + (ctx.gene ? (' in ' + ctx.gene) : '') + '.'
                + (note ? (' ' + note) : ' That is an answer, not a failure: it means the '
                    + 'model knows of no named isoform using it, which for a junction a '
                    + 'splicing model has just proposed is the expected result.'));
            return { ok: true, rows: [], note: note, model: res.model || '' };
        }

        const OV = await exec('baja/lib/canvas-overlay-panel.js');
        const K = OV.colors;
        const esc = (x) => ('' + (x == null ? '' : x)).replace(/&/g, '&amp;')
            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const CONF = { high: K.ok, medium: K.warm, low: K.dim };
        const body = '<div style="color:' + K.dim + ';font:12.5px/1.6 ' + K.font
            + ';margin-bottom:14px;">' + esc(ctx.gene || t.name) + ' · ' + fmt(lo)
            + '–' + fmt(hi) + ' · ' + (j.kind || 'junction')
            + (covered.length ? (' · over exon' + (covered.length === 1 ? ' ' : 's ')
                + covered.join(', ')) : '') + '</div>'
            + rows.map((r) => '<div style="margin:0 0 16px;padding-left:10px;border-left:2px solid '
                + (CONF[r.confidence] || K.dim) + ';">'
                + '<div style="font:600 13px ' + K.font + ';color:' + K.text + ';">'
                + esc(r.name)
                + (r.accession ? ('<span style="color:' + K.accent + ';font-weight:500;"> · '
                    + esc(r.accession) + '</span>') : '')
                + '<span style="color:' + (CONF[r.confidence] || K.dim) + ';font-weight:600;"> · '
                + esc(r.confidence) + '</span></div>'
                + (r.exons ? ('<div style="color:' + K.dim + ';font:12px ' + K.font + ';">'
                    + esc(r.exons) + '</div>') : '')
                + (r.consequence ? ('<div style="color:' + K.text + ';font:12.5px/1.55 ' + K.font
                    + ';margin-top:3px;max-width:620px;">' + esc(r.consequence) + '</div>') : '')
                + (r.why ? ('<div style="color:' + K.dim + ';font:12px/1.5 ' + K.font
                    + ';margin-top:3px;max-width:620px;">' + esc(r.why) + '</div>') : '')
                + '</div>').join('')
            + (note ? ('<div style="margin-top:4px;color:' + K.warm + ';font:12px/1.6 ' + K.font
                + ';max-width:620px;">' + esc(note) + '</div>') : '')
            + '<div style="margin-top:16px;color:' + K.dim + ';font:12px/1.65 ' + K.font
            + ';max-width:620px;">This is RECALL, not a database query: a model was asked '
            + 'what is documented about this gene and these are its answers, with its own '
            + 'confidence on each. Nothing here was checked against Ensembl or RefSeq by '
            + 'this editor, and an accession is worth pasting into a browser before it is '
            + 'worth citing. The junction itself, and everything the editor says about what '
            + 'it does to the protein, comes from the sequence on this track and is not '
            + 'affected by any of this.</div>';

        OV.open({ id: 'baja-junction-isoforms',
            title: 'Known isoforms using this junction', body: body });
        say(rows.length + ' isoform' + (rows.length === 1 ? '' : 's') + ' suggested for '
            + fmt(lo) + '–' + fmt(hi) + '. All of it is model recall: check an '
            + 'accession before citing it.');
        return { ok: true, rows: rows, note: note, model: res.model || '' };
    })();
}
