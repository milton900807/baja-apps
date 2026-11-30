function (graph, hits, opts) {

    // PUTTING MAPPED OLIGOS ON THE TRACKS THEY MAPPED TO.
    //   const r = await exec('baja/chem/place-oligo-compounds.js', graph, hits, {});
    //
    // One definition, because two callers want it: the paste that reads a quote, and the
    // retry button on the page it opens. Written twice, the two would drift on exactly the
    // details that matter -- which orientation gets placed, which fields carry the oligo
    // and which carry the target, and whether a second run doubles the board.
    //
    // ANTISENSE ONLY. A sense hit means the oligo matches the transcript AS WRITTEN: a
    // control, a sense strand or a design error. It is not an antisense compound against
    // that track and placing it as one would assert a design nobody made.
    //
    // THE OLIGO IS THE ANTISENSE STRAND AND THE TRACK HOLDS THE TARGET. sequence and
    // synthesisSequence get the oligo as written; targetSequence gets the track's own bases
    // at the hit, which are its reverse complement. The wrong way round gives every
    // compound a target identical to itself, which looks entirely plausible on screen.
    //
    // AND IT DOES NOT CREATE THE DUPLICATES IT WOULD THEN BE ASKED TO REMOVE. A compound
    // already on the track over the same span with the same sequence and type is left
    // alone, on the same key baja/bio/duplicate-compounds.js uses.
    //
    // Resolves { ok, placed: [{track, lo, hi, bases, mismatches}], skippedExisting, sense }

    return (async () => {
        const O = opts || {};
        const list = (hits || []).filter(Boolean);
        const sense = list.filter((h) => h.orientation === 'sense').length;

        let Oligo = null;
        try { Oligo = await exec('flexigraph/oligo.js'); } catch (e) { Oligo = null; }
        if (typeof Oligo !== 'function') {
            return { ok: false, reason: 'The compound class could not be loaded, so nothing '
                + 'was placed.', placed: [], skippedExisting: 0, sense: sense };
        }

        const placed = [];
        let skippedExisting = 0;
        for (const h of list) {
            if (h.orientation !== 'antisense') continue;
            const t = h.track;
            if (!t) continue;
            const lo = Math.min(h.start, h.end), hi = Math.max(h.start, h.end);
            const seq = ('' + (h.oligo ? h.oligo.bases : h.bases)).toUpperCase();
            if (!isFinite(lo) || !isFinite(hi) || !seq) continue;
            const already = ((t.oligos || [])).some((x) => {
                if (!x) return false;
                const xlo = Math.min(+x.xi, +(x.xf != null ? x.xf : x.xi));
                const xhi = Math.max(+x.xi, +(x.xf != null ? x.xf : x.xi));
                const xs = ('' + (x.synthesisSequence || x.sequence || '')).toUpperCase();
                return xlo === lo && xhi === hi && xs === seq
                    && ('' + (x.type || '')).toLowerCase() === 'aso';
            });
            if (already) { skippedExisting++; continue; }
            try {
                // The STRUCTURE is left empty on purpose: track-flexi.js's addOligo posts
                // every compound carrying both a sequence and a structure to /verify, so a
                // hundred-oligo paste would be a hundred round trips, and the vendor
                // notation is not HELM.
                const o = new Oligo('aso', seq, '', lo, hi, 0);
                o.name = seq;
                // sequence IS THE TARGET and synthesisSequence is what would be ordered.
                // This put the oligo in both, which made "copy target sequences" hand back
                // the oligo, and left the compound disagreeing with the convention nearly
                // every other writer in the application follows.
                o.synthesisSequence = seq;
                try {
                    const tseq = ('' + (t.sequence || '')).toUpperCase();
                    const txi = +t.xi || 0;
                    o.targetSequence = tseq.slice(lo - txi, hi - txi + 1);
                    o.targetSite = o.targetSequence;
                    o.sequence = o.targetSequence;
                } catch (e) { }
                // Without a readable target there is nothing to put in sequence, and the
                // oligo is not the target: left empty rather than filled with the wrong one.
                if (!o.sequence) o.sequence = '';
                try { o.setStrand(-1); } catch (e) { }
                const src = h.oligo || {};
                o.chemistry = src.chemistry || '';
                o.gapmer = src.gapmer || null;
                o.backbone = src.backbone || '';
                // THE NOTATION ITSELF, KEPT. chemistry and gapmer are summaries and cannot
                // be turned back into per-unit chemistry, which is what an IDT order needs.
                // The vendor's own string is complete and is one short field, where the
                // parsed units would be eighteen objects per compound in every saved file.
                // baja/chem/export-idt.js re-reads it through the same parser.
                o.notation = src.raw || '';
                o.pastedFrom = 'synthesis quote';
                // A COMPOUND PLACED ON A LOOSENED MATCH SAYS SO, on the compound itself and
                // not only in the report that put it there. Someone looking at this bar a
                // week later has the report nowhere, and an inexact placement that looks
                // like an exact one is the whole risk of allowing mismatches at all.
                if (h.mismatches) {
                    o.mismatches = h.mismatches;
                    o.name = seq + ' (' + h.mismatches + 'mm)';
                }
                try { t.addOligo(o); }
                catch (e) { t.oligos = (t.oligos || []).concat([o]); }
                placed.push({ track: t.name || '(unnamed)', lo: lo, hi: hi, bases: seq,
                    mismatches: h.mismatches || 0 });
            } catch (e) { }
        }
        try { if (graph && graph.wake) graph.wake(); } catch (e) { }
        return { ok: true, placed: placed, skippedExisting: skippedExisting, sense: sense };
    })();
}
