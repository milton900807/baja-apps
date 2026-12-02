function (graph, opts) {

    // BRING EVERY COMPOUND BACK INTO AGREEMENT WITH THE TRACK UNDER IT.
    //   const r = await exec('baja/chem/fix-compounds.js', graph, { scope: 'all' });
    //
    // Three things, in this order, for each compound:
    //
    //   1. the TARGET is rebuilt from the track as it currently reads, with every variant
    //      inside the compound applied, in the REFERENCE GENOME frame
    //   2. the SYNTHESIS strand is derived from that target and the gene's strand
    //   3. the allele-selective verdict is taken again from the result
    //
    // WHY THIS EXISTS. A compound carries a target and an ordering strand, and a dozen paths
    // write them. They have not agreed: some stored the genomic site and others the mRNA, some
    // stored the strand to order and others the site, and a design tiled before a variant was
    // loaded carries the reference where the patient has a mutation. Every one of those looks
    // right on screen -- twenty plausible bases either way -- and the sequence is what gets
    // ordered.
    //
    // IT REPORTS WHAT IT CHANGED, PER COMPOUND, AND WHAT IT COULD NOT READ. A repair pass that
    // says "fixed 216 compounds" is indistinguishable from one that silently did nothing, and
    // the counts here are taken from the compounds afterwards rather than from the list that
    // went in.
    //
    // NOTHING IS INVENTED. A compound the track cannot be read under -- no sequence, no
    // coordinates, a span that runs off the end -- is left exactly as it was and counted as
    // unread. A duplex is left alone entirely: its two strands are its own and neither is
    // "the antisense of the target" in the way a gapmer's is.
    return (async () => {
        const o = opts || {};
        const F = await exec('baja/bio/compound-frames.js');
        const Strand = await exec('baja/bio/track-strand.js');
        let Match = null;
        try { Match = await exec('baja/bio/compound-target-match.js'); } catch (e) { Match = null; }

        const tracks = ((graph && graph.track) || []).filter(Boolean);
        const sel = new Set();
        for (const e of ((graph && graph.__lassoSelection) || [])) {
            if (e && e.kind === 'oligo' && e.ref) sel.add(e.ref);
        }
        for (const e of ((graph && graph.selectedCompounds) || [])) { if (e && e.o) sel.add(e.o); }
        const onlySelected = (o.scope === 'selected') || (o.scope !== 'all' && sel.size > 0);

        const COMPL = { A: 'T', C: 'G', G: 'C', T: 'A', U: 'A', N: 'N' };
        const clean = (s) => ('' + (s || '')).toUpperCase().replace(/U/g, 'T');
        const isDuplex = (c) => {
            const t = ('' + ((c && c.type) || '')).toLowerCase();
            if (/sirna|si-rna|duplex|rnai|shrna|mirna|passenger/.test(t)) return true;
            return !!(c && (c.sense || c.passenger || c.duplex || c.synthesisSequenceDuplex));
        };

        const out = {
            looked: 0, targetFixed: 0, synthesisFixed: 0, helmRespelled: 0, helmStale: 0,
            unread: 0, duplex: 0, selective: 0, notSelective: 0, undecided: 0, variantsSkipped: 0,
            reasons: {}, changed: []
        };
        const why = (k) => { out.reasons[k] = (out.reasons[k] || 0) + 1; };

        for (const t of tracks) {
            const geneStrand = (() => { try { return Strand.geneStrand(t); } catch (e) { return 1; } })();
            const minus = geneStrand < 0;
            const baseAt = (x) => {
                try {
                    const i = Math.floor(x) - Math.floor(+t.xi);
                    const b = (t.sequence || '')[i];
                    return b ? ('' + b).toUpperCase() : '';
                } catch (e) { return ''; }
            };
            // The variants on this track, each read in the frame the track is actually stored
            // in -- not from whichever allele field happens to be filled in. allelesInFrame
            // compares both readings of the reference against what the track reads and takes
            // the one that agrees, which is the only way to be sure the base written in is the
            // one the record means. A variant it cannot settle is skipped rather than guessed.
            const orient = (() => { try { return Strand.orientation(t); } catch (e) { return 'plus'; } })();
            const variants = [], skipped = [];
            for (const v of ((t.snpindels) || [])) {
                if (!v || v.xi == null) continue;
                const vx = Math.round(v.xi);
                let fr = null;
                try { fr = Strand.allelesInFrame(v, t, orient, (k) => baseAt(vx + k)); } catch (e) { fr = null; }
                if (!fr || !/^[ACGT]+$/.test('' + fr.alt) || !/^[ACGT]+$/.test('' + fr.ref)) continue;
                // A RECORD THE TRACK CANNOT CONFIRM IS NOT APPLIED.
                //
                // allelesInFrame compares both readings of the reference against what the
                // track actually reads; checked:false means neither agreed, which is a record
                // that does not belong to this sequence -- another assembly, or a position off
                // by a base or two. Writing its alternate in anyway produces a target that
                // matches NEITHER copy at the one position the design rests on, and nothing
                // about the sequence looks wrong afterwards. carries:'alt' is the other way
                // round and is fine: the track already reads the mutant, so there is nothing
                // to write.
                if (!fr.checked) { skipped.push({ v: v, reads: fr.track_reads || '?', says: fr.ref }); continue; }
                // carries:'alt' means the track ALREADY reads the mutant there, so writing it
                // in again changes nothing and is not a repair.
                variants.push({ x: vx, ref: fr.ref, alt: fr.alt, applied: fr.carries === 'alt', checked: !!fr.checked });
            }
            variants.sort((a, b) => a.x - b.x);
            for (const sk of skipped) {
                why('variant ' + ((sk.v && sk.v.name) || 'record') + ' says the reference reads '
                    + sk.says + ' where the track reads ' + sk.reads + ', so it was not applied');
                out.variantsSkipped++;
            }

            for (const c of ((t.oligos) || [])) {
                if (!c) continue;
                if (onlySelected && !sel.has(c)) continue;
                out.looked++;
                if (isDuplex(c)) { out.duplex++; continue; }

                const n = clean(c.synthesisSequence || c.sequence || c.targetSequence).replace(/[^ACGTN]/g, '').length;
                const xi = Math.round(+c.xi);
                if (!isFinite(xi) || !n) { out.unread++; why('no sequence or no position'); continue; }

                // ---- THE TARGET, AS THE TRACK CURRENTLY READS IT -----------------------
                // Walked base by base from xi, writing in each variant as it is reached and
                // taking as many bases as the compound has residues. An applied deletion makes
                // the oligo cover more of the track than it has, and an insertion fewer, so the
                // walk stops on the RESIDUE count rather than on a coordinate.
                let target = '', x = xi, guard = 0, ran = false;
                const touched = [];
                while (target.length < n) {
                    if (++guard > n * 8 + 64) { ran = true; break; }      // a pathological pileup
                    const v = variants.find((q) => q.x === x && !q.applied);
                    if (v) {
                        target += v.alt;
                        touched.push(v);
                        x += v.ref.length;
                        continue;
                    }
                    const b = baseAt(x);
                    if (!b) { ran = true; break; }                        // off the end of the track
                    target += b;
                    x++;
                }
                if (ran || target.length < n) { out.unread++; why('the track could not be read across it'); continue; }
                target = target.slice(0, n);

                // ---- WRITE BOTH FIELDS ------------------------------------------------
                const beforeTarget = clean(c.targetSequence || c.sequence);
                const beforeSynth = clean(c.synthesisSequence);
                const synthesis = F.synthesisFor(target, geneStrand);
                if (!synthesis) { out.unread++; why('the ordering strand could not be derived'); continue; }

                if (beforeTarget !== target) {
                    if (!c.__targetAsWritten) c.__targetAsWritten = c.targetSequence || c.sequence || '';
                    out.targetFixed++;
                }
                if (beforeSynth !== synthesis) {
                    if (!c.__synthesisAsWritten) c.__synthesisAsWritten = c.synthesisSequence || '';
                    out.synthesisFixed++;
                }
                c.sequence = target;
                c.targetSequence = target;
                c.targetSite = target;
                c.synthesisSequence = synthesis;
                // The reading the rest of the editor shows: the strand the oligo BINDS, which
                // on a minus-strand gene held as the plus slice is the complement of the target.
                c.targetDisplay = (minus && orient === 'plus')
                    ? target.split('').map((b) => COMPL[b] || 'N').join('')
                    : target;

                // ---- AND THE CHEMISTRY SPELLS THE SAME MOLECULE ------------------------
                // Only the bases change. A gapmer's geometry is positional -- the wings, the
                // gap, the linkages -- and that belongs to the molecule's positions, not to its
                // bases. A chain of a different length is describing a different molecule and
                // this cannot tell which, so it is flagged rather than rewritten.
                const respell = (helm) => {
                    const str = '' + helm;
                    const end = str.indexOf('}');
                    const body = (end < 0) ? str : str.slice(0, end);
                    const rest = (end < 0) ? '' : str.slice(end);
                    let i = 0, bad = false;
                    const next = body.replace(/\(([ACGTUacgtu])\)/g, (m) => {
                        if (i >= synthesis.length) { bad = true; return m; }
                        return '(' + synthesis[i++] + ')';
                    });
                    if (bad || i !== synthesis.length) return null;
                    return next + rest;
                };
                let respelled = false, stale = false;
                for (const f of ['structure', 'helm']) {
                    if (!c[f]) continue;
                    const nx = respell(c[f]);
                    if (nx == null) { stale = true; continue; }
                    if (nx !== c[f]) {
                        if (!c['__' + f + 'AsWritten']) c['__' + f + 'AsWritten'] = c[f];
                        c[f] = nx;
                        respelled = true;
                    }
                }
                if (respelled) out.helmRespelled++;
                if (stale) { c.__synthesisStructureStale = true; out.helmStale++; }

                // The measurement this invalidates, so the badge is not left asserting a
                // verdict about a sequence that has since changed.
                c.__antisenseKey = null;
                if (touched.length) {
                    c.__variantsApplied = touched.map((v) => v.ref + '>' + v.alt + '@' + v.x);
                }
                if (beforeTarget !== target || beforeSynth !== synthesis) {
                    out.changed.push({
                        name: c.name || c.id || ('compound at ' + xi),
                        target: (beforeTarget !== target) ? (beforeTarget + ' -> ' + target) : null,
                        synthesis: (beforeSynth !== synthesis) ? (beforeSynth + ' -> ' + synthesis) : null
                    });
                }
            }
        }

        // ---- AND THE VERDICT, TAKEN AGAIN FROM WHAT IS NOW THERE ----------------------
        // Re-measured rather than kept: the targets just changed, so every stored verdict is
        // about a sequence that no longer exists. Counted from the compounds afterwards.
        if (Match && Match.scan) {
            const rows = [];
            for (const t of tracks) {
                for (const c of ((t.oligos) || [])) {
                    if (!c) continue;
                    if (onlySelected && !sel.has(c)) continue;
                    rows.push({ o: c, t: t });
                }
            }
            try { Match.scan(rows, tracks); } catch (e) { }
            for (const r of rows) {
                if (r.o.__alleleSelective === true) out.selective++;
                else if (r.o.__alleleSelective === false) out.notSelective++;
                else out.undecided++;
            }
        }

        try { if (graph.wake) graph.wake(); } catch (e) { }
        return out;
    })();
}
