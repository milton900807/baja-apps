function () {

    // DOES THIS COMPOUND TARGET THE SEQUENCE THAT IS ACTUALLY UNDER IT?
    //
    //   const M = await exec('baja/bio/compound-target-match.js');
    //   const r = M.compare(track, oligo);
    //   r.same          // the target sequence and the track sequence are the SAME sequence
    //   r.mismatches    // how many bases differ in the best reading
    //   r.ok / r.why    // false when the question cannot be answered, and why
    //
    // A compound whose target sequence is the reference sequence under it discriminates
    // NOTHING: it binds the wild-type allele exactly as well as the mutant one. That is what
    // not-allele-selective means, and it is a property of the two sequences rather than of
    // anything the designer wrote down, so it can be answered for compounds that carry no
    // design record at all -- pasted oligos, imported libraries, anything placed by hand.
    //
    // NOT A STRING COMPARISON, and this is the whole difficulty. flexigraph/chem-draw.js has
    // already had and fixed this bug, and says so in its own comment: targetSequence is not a
    // fixed convention, it is whatever the designer was handed, and on a MINUS-STRAND gene
    // that is the mRNA, which is the reverse complement of the genome. An oligo on a
    // plus-strand gene is the complement of the reference while one on a minus-strand gene is
    // the reference itself. Comparing the field against the track slice as written would call
    // half the library mismatched and the other half identical by the accident of which
    // strand its gene sits on.
    //
    // So the orientation is MEASURED, not assumed, exactly as the renderer measures it: four
    // readings -- with the genome or against it, as the reference or as its complement -- and
    // whichever fits best is the reading the compound is in. The same four readings as the
    // drawing means the count here and the marks on the canvas cannot disagree.
    //
    // U IS T. An siRNA target written in RNA and a track written in DNA are the same
    // sequence, and saying otherwise would make every siRNA a perfect discriminator.

    const COMP = { A: 'T', C: 'G', G: 'C', T: 'A', U: 'A', N: 'N' };

    // Anything that is not a base is not a disagreement: gaps, spaces and chemistry
    // annotation are dropped rather than counted as mismatches.
    const bases = (s) => ('' + (s == null ? '' : s)).toUpperCase().replace(/[^ACGTUN]/g, '');
    const dna = (s) => bases(s).replace(/U/g, 'T');

    // THE TARGET SEQUENCE AS THE DESIGNERS WRITE IT. place-oligo-compounds.js,
    // track-design-menu.js and allele-selective-design.js all write targetSequence; a
    // compound that has none is falling back to its own sequence, which for a steric or
    // gapmer design is the synthesis strand -- still answerable, because the reading is
    // measured rather than assumed.
    //
    // AND THAT IS WHY THE AMBIGUOUS FIELD CANNOT MISLEAD THIS. tools/test/compound-sequences.js
    // records that o.sequence means two different things depending on which path wrote it:
    // some store the target, some the antisense of it. A field meaning two things is a field
    // that gets ordered wrongly, and it has been. Here it cannot be: the target and its
    // antisense are related by reverse-complement, which is one of the four readings below,
    // so both values give the same answer to whether this compound targets the reference.
    const targetOf = (o) => {
        if (!o) return '';
        const fields = [o.targetSequence, o.targetDisplay, o.sequence, o.synthesisSequence];
        for (const f of fields) { const b = dna(f); if (b.length) return b; }
        return '';
    };

    // THE REFERENCE UNDER IT, from the track rather than from anything cached on the
    // compound. getSequenceRange is end-exclusive and the compound end is stored inclusively,
    // so the span is xf - xi + 1 bases starting at xi.
    const refUnder = (track, o) => {
        if (!track || !o) return '';
        try { return dna(track.getSequenceRange(o.xi, o.xf + 1)); } catch (e) { return ''; }
    };

    // How many bases of the track this compound covers. A compound built against a sequence
    // with a deletion applied is SHORTER than its genomic footprint by exactly the bases that
    // were removed, and comparing across that join straight puts everything past it out of
    // register -- a block of disagreement that is the offset rather than a base the oligo
    // discriminates. track.js keeps the same number under __genomicSpan for the renderer.
    const footprint = (o) => (o && o.xi != null && o.xf != null) ? ((o.xf - o.xi) + 1) : null;

    // ---- THE COMPARISON ------------------------------------------------------------------
    // Four readings, best fit wins, and the mismatch positions come back from that reading so
    // a caller can say WHICH base discriminates rather than only how many.
    const compare = (track, o) => {
        const target = targetOf(o);
        const name = (o && (o.name || o.id)) || 'compound';
        if (!target.length) {
            return { ok: false, why: 'it carries no target sequence to compare', name: name };
        }
        const n = target.length;
        const refRaw = refUnder(track, o);
        if (!refRaw.length) {
            return {
                ok: false, name: name,
                why: 'the track has no sequence under it, so there is nothing to compare against'
            };
        }
        const span = footprint(o);
        // A COMPOUND THAT SPANS AN APPLIED DELETION IS NOT ANSWERED, it is reported. Lining it
        // up would take the renderer's two-segment walk, and guessing instead would report
        // disagreement for a compound that matches the reference perfectly either side of the
        // join -- a wrong answer rather than a missing one.
        if (span != null && span !== n) {
            return {
                ok: false, name: name,
                why: 'it covers ' + span + ' bases of the track but is ' + n + ' long, so it spans '
                    + 'an applied insertion or deletion and the two cannot be lined up base for base'
            };
        }
        if (refRaw.length < n) {
            return {
                ok: false, name: name,
                why: 'the track gave ' + refRaw.length + ' bases for a ' + n + '-base compound'
            };
        }
        const ref = refRaw.slice(0, n);

        const read = (mirror, same) => {
            const at = [];
            for (let i = 0; i < n; i++) {
                const b = target[mirror ? (n - 1 - i) : i];
                const r = ref[i];
                if (!b || !r) continue;
                if (b === 'N' || r === 'N') continue;      // unknown is not a disagreement
                const hit = same ? (b === r) : (COMP[b] === r);
                if (!hit) at.push(i);
            }
            return at;
        };

        let best = null;
        for (const mirror of [false, true]) {
            for (const same of [false, true]) {
                const at = read(mirror, same);
                if (!best || at.length < best.at.length) best = { at: at, mirror: mirror, same: same };
            }
        }

        const fit = n - best.at.length;
        // Below three quarters, none of the four readings is the right one, so the ORIENTATION
        // is not established and the count is a floor rather than a figure. The boolean is
        // still safe either way: if no reading is perfect the two sequences are not the same.
        const oriented = (n > 1) ? (fit >= Math.ceil(n * 0.75)) : true;
        return {
            ok: true, name: name,
            same: best.at.length === 0,
            mismatches: best.at.length,
            at: best.at,
            n: n,
            oriented: oriented,
            // Which of the four readings it was found in, in words, so a report can say it.
            reading: (best.same ? 'as written' : 'complemented')
                + (best.mirror ? ', reversed' : ''),
            target: target,
            reference: ref
        };
    };

    // The plain question, for a caller that wants a boolean and nothing else. A compound the
    // question cannot be answered for is NOT a match: a maybe must never be swept into a
    // selection as though it were a finding.
    const matchesTrack = (track, o) => {
        const r = compare(track, o);
        return !!(r.ok && r.same);
    };

    // ---- OVER A WHOLE SET -----------------------------------------------------------------
    // rows are [{o, t}], the shape the compound filter and the selection both use. The ones
    // that could not be answered come back SEPARATELY rather than being dropped into the
    // no-match pile, because a compound nobody could read is a different fact from a compound
    // that discriminates, and quietly filing it as the second is how a selection comes to be
    // trusted when it should not be.
    const scan = (rows) => {
        const same = [], differ = [], unknown = [];
        for (const r of (rows || [])) {
            if (!r || !r.o) continue;
            const v = compare(r.t, r.o);
            const entry = { o: r.o, t: r.t, result: v };
            if (!v.ok) unknown.push(entry);
            else if (v.same) same.push(entry);
            else differ.push(entry);
        }
        return { same: same, differ: differ, unknown: unknown };
    };

    return {
        COMP: COMP, bases: bases, dna: dna,
        targetOf: targetOf, refUnder: refUnder, footprint: footprint,
        compare: compare, matchesTrack: matchesTrack, scan: scan
    };
}
