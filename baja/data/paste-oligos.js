function (graph, genegraph_panel_layout, text, opts) {

    // A SYNTHESIS QUOTE WAS PASTED OVER THE BOARD.
    //   await exec('baja/data/paste-oligos.js', graph, layout, pastedText)
    //
    // Pasting a page of prose has always offered its transcripts and genes
    // (baja/data/paste-to-tracks.js). A vendor quote is a different document: it names no
    // accessions and carries no prose worth reading, and the thing in it is ninety-six
    // oligos written in a chemistry notation. That used to fall through every branch and do
    // nothing at all.
    //
    // THE TRIAGE IS A JUDGMENT, THE BASES ARE NOT. Deciding what a pasted page IS -- a
    // quote, a paper, a list of accessions -- is what a model is for. Turning
    // (moeT)*(5Me-moeC) into TC is not: it is an exact grammar, baja/chem/oligo-notation.js
    // parses it unit by unit, and an oligo either comes out whole or is not offered. A
    // model transcribing ninety-six twenty-mers gets some subtly wrong, and an oligo with
    // one wrong base maps to a plausible place and looks exactly like a correct result.
    // So the model is never asked for a sequence here, and this file does not call one at
    // all: the notation IS the detector, because the grammar is distinctive enough that a
    // mechanical test beats a judgment.
    //
    // NOTHING IS PLACED WITHOUT BEING SHOWN FIRST, the same rule the prose paste follows: a
    // paste is a cheap gesture and must not be able to rearrange the board on its own.
    //
    // Returns false when the text holds no oligos, so the caller can carry on to the other
    // paste handlers rather than treating this as the end of the line.

    const esc = (t) => ('' + (t == null ? '' : t)).replace(/&/g, '&amp;')
        .replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const say = (m) => { try { graph.setMessage(' ' + m + ' '); } catch (e) { } };

    return (async () => {
        const src = '' + (text || '');
        if (!src.trim()) return false;

        let parsed = null;
        try { parsed = await exec('baja/chem/oligo-notation.js', src, {}); }
        catch (e) { parsed = null; }
        if (!parsed || !parsed.ok || !(parsed.oligos || []).length) return false;

        const oligos = parsed.oligos;
        let mapped = null;
        try { mapped = await exec('baja/chem/map-oligos-to-tracks.js', graph, oligos, {}); }
        catch (e) { mapped = null; }

        const hits = (mapped && mapped.hits) || [];
        const unmatched = (mapped && mapped.unmatched) || oligos;

        // One row per oligo, in the order the quote lists them, because that is the order
        // the plate is in and the order someone reading the quote is looking at.
        const byOligo = new Map();
        for (const h of hits) {
            if (!byOligo.has(h.oligo)) byOligo.set(h.oligo, []);
            byOligo.get(h.oligo).push(h);
        }

        // ---- PLACED AS ANTISENSE COMPOUNDS ------------------------------------------------
        //
        // A quote's oligos ARE compounds, and reading them onto a panel and stopping leaves
        // the work of putting ninety-six of them on the board by hand. So each antisense
        // placement becomes a compound on the track it matched.
        //
        // ANTISENSE ONLY. A sense hit means the oligo matches the transcript AS WRITTEN,
        // which is a control, a sense strand or a design error -- it is not an antisense
        // compound against that track, and placing it as one would assert a design nobody
        // made. Those are reported and left on the panel.
        //
        // AND IT DOES NOT CREATE THE DUPLICATES IT WOULD THEN BE ASKED TO REMOVE. Pasting
        // the same quote twice is an ordinary thing to do. A compound already on the track
        // over the same span with the same sequence and type is left alone rather than
        // doubled, on the same key baja/bio/duplicate-compounds.js uses.
        let Oligo = null;
        try { Oligo = await exec('flexigraph/oligo.js'); } catch (e) { Oligo = null; }
        const senseHits = hits.filter((h) => h.orientation === 'sense');
        const placed = [];
        let skippedExisting = 0;
        if (typeof Oligo === 'function') {
            for (const h of hits) {
                if (h.orientation !== 'antisense') continue;
                const t = h.track;
                const lo = Math.min(h.start, h.end), hi = Math.max(h.start, h.end);
                const seq = ('' + h.oligo.bases).toUpperCase();
                const already = ((t.oligos || []) || []).some((x) => {
                    if (!x) return false;
                    const xlo = Math.min(+x.xi, +(x.xf != null ? x.xf : x.xi));
                    const xhi = Math.max(+x.xi, +(x.xf != null ? x.xf : x.xi));
                    const xs = ('' + (x.synthesisSequence || x.sequence || '')).toUpperCase();
                    return xlo === lo && xhi === hi && xs === seq
                        && ('' + (x.type || '')).toLowerCase() === 'aso';
                });
                if (already) { skippedExisting++; continue; }
                try {
                    // The STRUCTURE is left empty on purpose. track-flexi.js's addOligo posts
                    // every compound that has both a sequence and a structure to /verify, so a
                    // hundred-oligo paste would be a hundred round trips; and the vendor
                    // notation is not HELM, so putting it in the structure field would be
                    // claiming a representation this has not built. The chemistry is kept
                    // beside it instead, where it says what it is.
                    const o = new Oligo('aso', seq, '', lo, hi, 0);
                    o.name = seq;
                    // THE OLIGO IS THE ANTISENSE STRAND and the track holds the target, which
                    // is the pairing the rest of the editor expects on an ASO: sequence is
                    // what would be synthesised, targetSequence is what it binds.
                    o.sequence = seq;
                    o.synthesisSequence = seq;
                    try {
                        const tseq = ('' + (t.sequence || '')).toUpperCase();
                        const txi = +t.xi || 0;
                        o.targetSequence = tseq.slice(lo - txi, hi - txi + 1);
                        o.targetSite = o.targetSequence;
                    } catch (e) { }
                    try { o.setStrand(-1); } catch (e) { }
                    // What the notation said, kept as data rather than squeezed into a field
                    // meant for something else.
                    o.chemistry = h.oligo.chemistry || '';
                    o.gapmer = h.oligo.gapmer || null;
                    o.backbone = h.oligo.backbone || '';
                    o.pastedFrom = 'synthesis quote';
                    try { t.addOligo(o); }
                    catch (e) { t.oligos = (t.oligos || []).concat([o]); }
                    placed.push({ track: t.name || '(unnamed)', lo: lo, hi: hi, bases: seq });
                } catch (e) { }
            }
            try { if (graph.wake) graph.wake(); } catch (e) { }
        }

        // THE RESULT IS A PAGE, NOT A PANEL. A quote carries a hundred and sixty-nine
        // oligos; the side panel held a couple of dozen rows, said "+145 more", and gave no
        // way to reach any of them. baja/data/paste-oligos-view.js lists every one with
        // where it mapped and a button that goes there.
        //
        // The panel below remains the fallback rather than being deleted: with no page to
        // open -- a headless run, a surface with no DOM -- a short summary beats silence
        // about a hundred compounds that were just placed on the board.
        const out = { ok: true, oligos: oligos, hits: hits, unmatched: unmatched,
            placed: placed, skippedExisting: skippedExisting, senseNotPlaced: senseHits.length,
            parsed: parsed, mapped: mapped };

        let page = null;
        try { page = await exec('baja/data/paste-oligos-view.js', graph, genegraph_panel_layout, out); }
        catch (e) { page = null; }
        if (page) { out.page = true; return out; }

        const shape = (o) => (o.gapmer
            ? (o.gapmer.pattern + ' ' + o.gapmer.wing5 + '/DNA')
            : (o.chemistry || ''));
        const rows = [];
        rows.push(['read', oligos.length + ' oligo' + (oligos.length === 1 ? '' : 's')
            + ' parsed from the notation; ' + placed.length + ' placed as antisense compound'
            + (placed.length === 1 ? '' : 's') + ' on '
            + ((mapped && mapped.tracks) || 0) + ' track'
            + (((mapped && mapped.tracks) || 0) === 1 ? '' : 's') + '.'
            + (skippedExisting ? (' ' + skippedExisting + ' were already on the board over the '
                + 'same span and were not doubled.') : '')
            + (senseHits.length ? (' ' + senseHits.length + ' matched a track in the SENSE '
                + 'orientation and were not placed: an oligo matching the transcript as written '
                + 'is a control, a sense strand or a design error, not an antisense compound '
                + 'against it.') : '')]);
        let shown = 0;
        for (const o of oligos) {
            if (shown >= 24) break;
            const hs = byOligo.get(o) || [];
            const where = hs.length
                ? hs.map((h) => h.trackName + ' ' + h.start + '–' + h.end
                    + ' (' + h.orientation + ')').join('; ')
                : 'no exact match on any open track';
            rows.push([o.bases, shape(o) + ' · ' + where]);
            shown++;
        }
        if (oligos.length > shown) {
            rows.push(['+' + (oligos.length - shown) + ' more', 'All of them are in the result; '
                + 'the first ' + shown + ' are listed here.']);
        }
        if (unmatched.length) {
            rows.push([unmatched.length + ' unplaced',
                'Listed with their sequences rather than dropped. Only exact matches are '
                + 'placed: a 20-mer allowed a couple of mismatches lands on a transcript by '
                + 'chance often enough that the hits stop meaning anything.']);
        }
        if ((parsed.unknown || []).length) {
            rows.push(['notation not recognised', parsed.unknown.join(', ')
                + ' — a run stops at a token this does not know rather than skipping it, '
                + 'so any oligo containing one is short or absent above.']);
        }
        rows.push(['chemistry', 'Read unit by unit from the notation itself. No model '
            + 'transcribed a base.']);
        if (oligos.length && oligos[0].backbone) rows.push(['backbone', oligos[0].backbone + '.']);

        try {
            await exec('baja/bio/decor-help.js', { decor: { help: {
                title: oligos.length + ' oligos pasted',
                rows: rows,
                note: (mapped && mapped.note) || 'No track on the canvas carries a sequence to '
                    + 'map these against.' } } }, graph);
        } catch (e) { say(oligos.length + ' oligos read from the paste'); }

        return out;
    })();
}
