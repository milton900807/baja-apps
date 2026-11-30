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
        // A quote's oligos ARE compounds, and reading them onto a page and stopping leaves
        // the work of putting ninety-six of them on the board by hand. The placing itself
        // lives in baja/chem/place-oligo-compounds.js, because the retry button on the
        // page does the same thing and two copies would drift on the details that matter:
        // which orientation gets placed, which field carries the oligo and which the
        // target, and whether a second run doubles the board.
        const senseHits = hits.filter((h) => h.orientation === 'sense');
        let placed = [], skippedExisting = 0;
        try {
            const put = await exec('baja/chem/place-oligo-compounds.js', graph, hits, {});
            if (put && put.ok) { placed = put.placed || []; skippedExisting = put.skippedExisting || 0; }
        } catch (e) { }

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
