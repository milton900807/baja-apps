function () {

    // WHICH COMPOUNDS AN EXPORT COVERS, DECIDED IN ONE PLACE.
    //   const S = await exec('baja/bio/compound-export-scope.js');
    //   const r = S.resolve(graph, { track: 'SPTLC2', scope: 'all' });
    //   r.rows   -> [{ o, t }]            the compounds to write
    //   r.tracks -> [track] | null        the tracks a name resolved to
    //   r.usesSelection                   whether the selection narrowed it
    //   r.note   -> ''                    why it is empty, in a sentence
    //
    // ONE RESOLVER BECAUSE THE PREVIEW AND THE FILE MUST AGREE. The Ask box previews a step
    // and counts it before running, and the exporter decides again when it writes. Two copies
    // of this rule is how "export 1 compound" is previewed for a request that then writes 276,
    // or the other way round, and the number someone reads is the one they trust.
    return {

        // A NAME MAY FIT MORE THAN ONE TRACK. Asking to export SPTLC2 when the design holds
        // SPTLC2_mRNA and SPTLC2 means both: refusing as ambiguous answers a question nobody
        // asked, and silently picking one writes an order file missing half the compounds.
        // An exact name wins outright, so a track called exactly SPTLC2 is not widened by its
        // neighbors; otherwise every track the name fits is taken.
        tracksNamed(tracks, name) {
            const norm = (x) => ('' + (x == null ? '' : x)).toLowerCase().replace(/[^a-z0-9]+/g, '');
            const q = norm(name);
            const all = (tracks || []).filter(Boolean);
            if (!q) return null;
            const exact = all.filter((t) => norm(t.name) === q);
            if (exact.length) return exact;
            const pre = all.filter((t) => norm(t.name).indexOf(q) === 0);
            if (pre.length) return pre;
            return all.filter((t) => norm(t.name).indexOf(q) >= 0);
        },

        // The same union the rest of the editor uses: a compound picked with the lasso and one
        // picked by a filter are both selected, and a person looking at a selection does not
        // know which store it went into.
        selectedSet(graph) {
            const s = new Set();
            for (const e of ((graph && graph.__lassoSelection) || [])) {
                if (e && e.kind === 'oligo' && e.ref) s.add(e.ref);
            }
            for (const e of ((graph && graph.selectedCompounds) || [])) { if (e && e.o) s.add(e.o); }
            return s;
        },

        resolve(graph, opts) {
            const o = opts || {};
            const tracks = ((graph && graph.track) || []).filter(Boolean);
            const all = [];
            for (const t of tracks) for (const c of (t.oligos || [])) all.push({ o: c, t: t });

            const hit = o.track ? this.tracksNamed(tracks, o.track) : null;
            const names = () => tracks.map((t) => t.name || 'unnamed').join(', ');
            if (hit && !hit.length) {
                return { rows: [], tracks: [], usesSelection: false, unknownTrack: true,
                    note: 'no track here is called ' + o.track + ' (open: ' + names() + ')' };
            }

            // THE SELECTION NARROWS A NAMED TRACK ONLY WHEN IT WAS ASKED FOR BY NAME. A lasso
            // pick left over from earlier is not a reason to write 1 compound of 276 into a
            // file whose name says the whole track.
            const sel = this.selectedSet(graph);
            const usesSelection = (o.scope === 'selected')
                || (o.scope !== 'all' && !hit && sel.size > 0);

            let rows = all;
            if (hit) rows = rows.filter((r) => hit.indexOf(r.t) >= 0);
            if (usesSelection) rows = rows.filter((r) => sel.has(r.o));

            let note = '';
            if (!rows.length) {
                const on = hit ? hit.map((t) => t.name || 'unnamed').join(' or ') : '';
                note = hit
                    ? ((usesSelection ? 'nothing is selected on ' : 'there are no compounds on ') + on)
                    : (usesSelection ? 'nothing is selected' : 'there are no compounds to export');
            }
            return { rows: rows, tracks: hit, usesSelection: usesSelection, note: note };
        }
    };
}
