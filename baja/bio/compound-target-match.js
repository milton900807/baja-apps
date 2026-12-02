function () {

    // IS THIS COMPOUND ALLELE-SELECTIVE?
    //
    //   const M = await exec('baja/bio/compound-target-match.js');
    //   const r = M.classify(track, oligo);
    //   r.verdict   'selective' | 'not_selective' | 'both' | 'neither' | 'no_variant'
    //   r.ok/r.why  false when the question cannot be answered for this compound, and why
    //
    // THE QUESTION ONLY EXISTS WHERE THERE IS A MUTATION. A compound is allele-selective when
    // it sits on a variant AND its target sequence is the MUTANT reading of the sequence under
    // it rather than the reference reading: that is what makes it bind the mutant copy and not
    // the wild-type one. So three things have to be established, and an earlier version of this
    // file established only the last of them:
    //
    //   1. which variants the compound actually covers -- with none, it is neither selective
    //      nor non-selective, the question does not apply, and answering anyway labels most of
    //      a library from a comparison that was never about alleles;
    //   2. what the two copies READ across the compound, which is not "the track" and "the
    //      track with the alt written in" (see the allele frame below);
    //   3. which of the two the compound's target matches.
    //
    // The first version compared the target against the plain track sequence and called a
    // match not-allele-selective. For a compound nowhere near a variant that is a wrong
    // answer rather than a missing one, and it could never find a selective compound at all:
    // "differs from the reference" was reported as discrimination when it is equally the
    // signature of an off-target oligo, a chemistry annotation or a design against another
    // isoform.
    //
    // THE ALLELE FRAME IS NOT A FIELD TO READ. baja/bio/track-strand.js settles which reading
    // of a variant belongs to this track by comparing both readings of the reference allele
    // with what the track actually reads there, because a variant that arrived by genomic
    // coordinate carries only the plus-strand pair and a coding-orientation track would take
    // it raw. It also reports carries:'alt' -- a track built from a sample already reads the
    // mutant, so writing the alt in changes nothing and every compound would score as
    // discriminating nothing. Both windows below are built by writing the settled ref and the
    // settled alt in explicitly, which is right whichever copy the track happens to hold.
    //
    // When track-strand cannot settle it (checked:false) this refuses for that compound and
    // says so. Its own comment is the reason: these sequences get synthesised.
    //
    // The ORIENTATION of the compound against the genome is measured, not assumed, in the same
    // four readings flexigraph/chem-draw.js measures -- with the genome or against it, as the
    // reference or as its complement. targetSequence is written in whatever frame the designer
    // was handed, so on a minus-strand gene it is the reverse complement of the genome, and
    // comparing it as written would call half a library mismatched by the accident of which
    // strand its gene sits on. Both windows are then scored in THE SAME reading, because two
    // counts taken in different readings are not comparable.

    // The strand reader is loaded ONCE here rather than per call, so classify can stay
    // synchronous: callers scan a few hundred compounds and an await per compound would turn
    // one question into a few hundred round trips.
    return (async () => {

    const Strand = await exec('baja/bio/track-strand.js');
    // Splitting a sequence field is defined once, in the helper that every export reads, so
    // the copy, the spreadsheet and this verdict cannot disagree about where one sequence ends.
    let Seqs = null;
    try { Seqs = await exec('baja/bio/compound-sequences.js'); } catch (e) { Seqs = null; }
    // The mutant copy of a window, spliced rather than written in place, so a variant that
    // changes the length of the sequence has a second copy to compare against at all.
    let MW = null;
    try { MW = await exec('baja/bio/mutant-window.js'); } catch (e) { MW = null; }

    const COMP = { A: 'T', C: 'G', G: 'C', T: 'A', U: 'A', N: 'N' };
    const bases = (s) => ('' + (s == null ? '' : s)).toUpperCase().replace(/[^ACGTUN]/g, '');
    const dna = (s) => bases(s).replace(/U/g, 'T');
    const up = (s) => ('' + (s == null ? '' : s)).toUpperCase();

    // ONE FIELD CAN HOLD MORE THAN ONE SEQUENCE, and dropping the separator welds them into
    // one. A duplex is stored as two sequences in a single field, tab or space apart, and a
    // single-stranded oligo stored the same way carries two reads of its target site -- the
    // two copies, differing at the one base that discriminates:
    //
    //     ATGCATGATTCAGTTTATCA<TAB>ATGCATGATTCAGTTCATCA
    //
    // bases() strips everything that is not a base, which is right INSIDE a sequence, where
    // gaps and chemistry annotation are not disagreements. Across a separator it is wrong: it
    // made that field a 40-base sequence, which then failed the footprint check against a
    // 20-base compound and was refused as spanning an indel. Every compound on the canvas came
    // back refused, for a reason that had nothing to do with the field.
    //
    // So the field is SPLIT first and cleaned per sequence. The first read is the one used:
    // for a single-stranded oligo there is one target, and the rest of this file measures the
    // reading and compares against both copies, so which of the two was written first does not
    // decide the verdict. How many there were is reported, so a field that holds something
    // other than reads of one site is visible rather than silently halved.
    const splitReads = (v) => {
        // The shared splitter decides where one sequence ends; the per-sequence cleanup is
        // this file's, because here a gap or an annotation character inside a sequence is not
        // a disagreement and must come out before the bases are compared.
        let parts;
        if (Seqs && typeof Seqs.splitReads === 'function') {
            try { parts = Seqs.splitReads(v); } catch (e) { parts = null; }
        }
        if (!parts) parts = ('' + (v == null ? '' : v)).split(/[\s,;|/]+/);
        const out = [];
        for (const t of parts) {
            const b = dna(t);
            if (b.length) out.push(b);
        }
        return out;
    };

    // THE TARGET SEQUENCE AS THE DESIGNERS WRITE IT. place-oligo-compounds.js,
    // track-design-menu.js and allele-selective-design.js all write targetSequence; a compound
    // with none falls back to its own sequence, which for a steric or gapmer design is the
    // synthesis strand. tools/test/compound-sequences.js records that o.sequence means the
    // target in some paths and the antisense of it in others, and that cannot mislead this:
    // the two differ by reverse-complement, which is one of the four readings.
    const targetOf = (o) => {
        const r = targetReadsOf(o);
        return r.length ? r[0] : '';
    };
    // EVERY FIELD THAT CARRIES A READ OF THE SITE, not the first one that is filled in.
    //
    // allele-selective-design.js writes THREE: targetSequence (genomic plus), targetDisplay
    // (complemented on a minus-strand gene) and targetRead (reversed, 5'->3' along the
    // transcript, which is what the canvas draws and the label shows). Other paths write
    // targetSite or leave only sequence. Stopping at the first filled field meant the verdict
    // depended on which one that happened to be: with the reference read in targetSequence and
    // the mutant read only in targetRead, every compound came back not-allele-selective.
    //
    // The name is deliberately NOT read. It is prose on designed compounds -- "rs752351930
    // gapmer P5 #3" -- and stripping it to bases yields junk that is not a read of anything.
    // Reads shorter or longer than the compound are dropped by the caller for the same reason.
    const TARGET_FIELDS = ['targetSequence', 'targetRead', 'targetDisplay', 'targetSite',
        'target_site', 'target_site_input_alphabet', 'targetSiteRna', 'sequence',
        'synthesisSequence'];
    const targetReadsOf = (o) => {
        if (!o) return [];
        const out = [];
        for (const f of TARGET_FIELDS) {
            for (const r of splitReads(o[f])) {
                if (out.indexOf(r) < 0) out.push(r);
            }
        }
        return out;
    };

    // XF IS EXCLUSIVE ON AN OLIGO, and reading it as inclusive refused every compound on the
    // canvas. A real one: xi 77562457, xf 77562477, a 20-base sequence. xf - xi is 20; the
    // +1 this used to add made it 21, which then disagreed with the 20-base read and was
    // reported as spanning an applied insertion or deletion. Nothing spanned anything -- all
    // 210 compounds were refused by an off-by-one, and the message named a cause that was not
    // there, which is why it took so long to see.
    //
    // Note that track.js stashes __genomicSpan as (xf - xi) + 1 and reads __genomicSite with
    // getSequenceRange(xi, xf + 2); on that same compound those come out 21 and 22 against a
    // 20-base oligo, so the convention is not written down consistently anywhere. The
    // sequence length is the thing to trust, and the window below is sliced to match it.
    const spanOf = (o) => (o && o.xi != null && o.xf != null) ? (o.xf - o.xi) : null;
    const vStart = (v) => (v && v.xi != null) ? v.xi : null;
    const vEnd = (v) => {
        if (!v) return null;
        if (v.xf != null) return v.xf;
        return (v.xi != null) ? v.xi : null;
    };

    // WHICH VARIANTS THIS COMPOUND SITS ON. Overlap, not containment: a variant under either
    // end of the oligo is still a base the oligo has to read.
    const variantsUnder = (track, o) => {
        if (!track || !o || o.xi == null || o.xf == null) return [];
        const all = [].concat(track.snpindels || []);
        // A composite track keeps its variants on the tracks it is made of.
        for (const sub of (track.tracks || [])) {
            for (const s of (sub && sub.snpindels) || []) all.push(s);
        }
        const lo = Math.min(o.xi, o.xf), hi = Math.max(o.xi, o.xf);
        return all.filter((v) => {
            const a = vStart(v), b = vEnd(v);
            return a != null && b != null && Math.min(a, b) <= hi && Math.max(a, b) >= lo;
        });
    };

    // ---- THE TWO COPIES, ACROSS THIS COMPOUND -------------------------------------------
    // Returns { ok, ref, mut, at, why } where at is the offsets inside the window the variants
    // cover. Both strings are the stored sequence with the SETTLED alleles written in, so the
    // result is the same whether the track holds the reference or the sample.
    const windows = (track, o, Strand, len) => {
        const n = (len != null) ? len : spanOf(o);
        if (!n || n < 1) return { ok: false, why: 'it has no span on the track' };
        let stored = '';
        // Sliced to the read's own length from xi, rather than to a span derived from xf: the
        // two agree on a well-formed compound, and where they do not it is xf that is wrong.
        try { stored = dna(track.getSequenceRange(o.xi, o.xi + n)); } catch (e) { stored = ''; }
        if (stored.length < n) {
            return {
                ok: false,
                why: 'the track gave ' + stored.length + ' bases across its ' + n + '-base footprint'
            };
        }
        const ref = stored.split('').slice(0, n);
        const mut = stored.split('').slice(0, n);
        const at = [];
        const orient = (Strand && Strand.orientation) ? Strand.orientation(track) : 'plus';

        for (const v of variantsUnder(track, o)) {
            const vx = Math.min(vStart(v), vEnd(v));
            // The track's own reading of this change, settled against what the track reads.
            let f = null;
            try {
                f = Strand.allelesInFrame(v, track, orient, (k) => {
                    try { return dna(track.getSequenceRange(vx + k, vx + k + 1)); } catch (e) { return ''; }
                });
            } catch (e) { f = null; }
            const nm = (v && (v.name || v.id)) || ('the variant at ' + vx);
            if (!f || !f.ref || !f.alt) {
                return { ok: false, why: 'the alleles of ' + nm + ' could not be read' };
            }
            // track-strand says plainly when the track could not settle which reading belongs
            // to it. Designing on an unsettled frame is the thing its own comment warns about.
            if (f.checked === false) {
                return {
                    ok: false,
                    why: 'the track does not read either allele of ' + nm + ' where it is recorded'
                        + (f.track_reads ? (' (it reads ' + f.track_reads + ')') : '')
                        + ', so which copy is which cannot be settled'
                };
            }
            // AN INDEL MAKES THE TWO COPIES DIFFERENT LENGTHS, AND THAT IS NOT A REASON TO
            // REFUSE.
            //
            // This gave up here: "changes the length of the sequence, so the two copies cannot
            // be compared base for base". True of writing one allele over another in place,
            // which is what the loop below does, and false of the question being asked. The
            // mutant copy is built by SPLICING -- the reference bases the allele covers are
            // replaced by the alternate, however many of each there are -- and the compound is
            // then compared with as many bases of each copy as it has residues.
            //
            // Refusing made every compound across a deletion come back undecided, so the AS
            // badge never appeared on one and "select the allele-selective compounds" left all
            // of them out. Those are the designs most likely to work: an oligo spanning a
            // deletion junction has no perfect match anywhere on the reference copy, where a
            // substitution gives it a single mismatch.
            if (up(f.ref).length !== up(f.alt).length) {
                if (!MW) {
                    return { ok: false, why: nm + ' changes the length of the sequence and the '
                        + 'window builder could not be loaded to splice it in' };
                }
                // Enough window either side for the compound plus whatever the allele adds.
                const pad = n + up(f.alt).length + up(f.ref).length + 4;
                const w = MW.build({
                    lo: o.xi, hi: o.xi + pad, vX: vx, ref: up(f.ref), alt: up(f.alt),
                    minus: false, orient: 'plus',
                    baseAt: (x) => { try { return dna(track.getSequenceRange(x, x + 1)) || 'N'; } catch (e) { return 'N'; } }
                });
                if (!w || w.mutTrack.length < n) {
                    return { ok: false, why: nm + ' does not sit cleanly inside the sequence '
                        + 'around this compound, so the mutant copy could not be built' };
                }
                // The mutant over this compound's own residue count. ref stays as the track
                // reads it: that IS the other copy, and across the junction the two diverge
                // from the variant onward rather than at one column, which is the whole reason
                // this design discriminates.
                const mTrack = w.mutTrack.slice(0, n).split('');
                const from = Math.max(0, vx - o.xi);
                for (let i = 0; i < n; i++) {
                    mut[i] = mTrack[i] || mut[i];
                    if (i >= from && ref[i] !== mut[i] && at.indexOf(i) < 0) at.push(i);
                }
                continue;
            }
            for (let k = 0; k < up(f.ref).length; k++) {
                const i = (vx + k) - o.xi;
                if (i < 0 || i >= n) continue;          // the part of it outside the oligo
                ref[i] = up(f.ref)[k];
                mut[i] = up(f.alt)[k];
                if (ref[i] !== mut[i]) at.push(i);
            }
        }
        return { ok: true, ref: ref.join(''), mut: mut.join(''), at: at };
    };

    // ---- SCORING ONE WINDOW IN ONE READING ------------------------------------------------
    const score = (target, win, mirror, same) => {
        const n = target.length;
        const at = [];
        for (let i = 0; i < n; i++) {
            const b = target[mirror ? (n - 1 - i) : i];
            const r = win[i];
            if (!b || !r) continue;
            if (b === 'N' || r === 'N') continue;          // unknown is not a disagreement
            if (!(same ? (b === r) : (COMP[b] === r))) at.push(i);
        }
        return at;
    };

    // ---- THE ANSWER -----------------------------------------------------------------------
    // IS THERE A VARIANT OVER THIS SPAN ON SOME OTHER TRACK? snp-menu.js records that an
    // mRNA and its gene can both draw the same variant, and the allele-selective designer
    // scans EVERY track for designable variants rather than the one under the pointer. So a
    // canvas can have the compounds on one track and the variants on another, and a compound
    // with nothing on its own track is then not the same fact as a compound in a clean
    // stretch: the first is a canvas this cannot read, the second is an answer.
    //
    // Reported rather than acted on. Pooling the variants across tracks would compare a
    // variant recorded in transcript coordinates against a span measured in genomic ones, and
    // a silently misplaced allele is exactly the wrong answer this file exists to avoid.
    const elsewhereOn = (tracks, track, o) => {
        const out = [];
        for (const t of (tracks || [])) {
            if (!t || t === track) continue;
            try {
                if (variantsUnder(t, o).length) out.push(t.name || 'another track');
            } catch (e) { }
        }
        return out;
    };

    const classify = (track, o, tracks) => {
        const name = (o && (o.name || o.id)) || 'compound';
        const reads = targetReadsOf(o);
        const target = reads.length ? reads[0] : '';
        if (!target.length) return { ok: false, name: name, why: 'it carries no target sequence to compare' };

        // THE READ'S OWN LENGTH DECIDES THE WINDOW, not the footprint and not the first read.
        //
        // This used to take n from the FIRST read, build one window of that length, and refuse
        // the whole compound when the footprint disagreed with it. On a real canvas that
        // refused 55 of 210 with messages like "it covers 14 bases of the track but its target
        // read is 18 long, from a field holding 2 sequences" -- and that message contains its
        // own answer: the field holds another read, and the one that fits was never tried
        // because the window had already been cut to the first one's length.
        //
        // A footprint that disagrees with a read is also not the anomaly it was treated as. A
        // compound over an exon junction covers more track than it is long, and one placed on a
        // transcript covers less; neither is an applied indel and neither is a reason to refuse.
        // So each read is compared against a window of ITS length, and a compound is only
        // refused when none of its reads could be lined up at all -- with the reason for each.
        const n = target.length;

        const vs = variantsUnder(track, o);
        // THE QUESTION DOES NOT APPLY. Not an error and not an answer: a compound with no
        // variant under it is neither selective nor non-selective, and calling it either
        // would label most of a library from a comparison that was never about alleles.
        if (!vs.length) {
            const other = elsewhereOn(tracks, track, o);
            if (other.length) {
                // The compounds and the variants are on different tracks. Answering this as
                // "no variant under it" would be true of its own track and useless.
                return {
                    ok: false, name: name, onOtherTracks: other,
                    why: 'there is no variant on ' + (track && track.name ? track.name : 'its own track')
                        + ' where it sits, but ' + other.join(' and ') + ' has one over the same span: '
                        + 'the compounds and the variants are on different tracks, so which copy '
                        + 'is which cannot be read from this one'
                };
            }
            return {
                ok: true, name: name, verdict: 'no_variant', variants: [],
                why: 'no variant under it, so allele-selectivity does not apply'
            };
        }

        if (!Strand || typeof Strand.allelesInFrame !== 'function') {
            return { ok: false, name: name, why: 'the strand reader was not available' };
        }

        // EVERY READ THE COMPOUND CARRIES, NOT JUST THE FIRST.
        //
        // An allele-selective design records BOTH copies -- it is built against the mutant and
        // scored against the reference -- so the compound carries two reads of its site that
        // differ at the discriminating base. Which of them lands in targetSequence and which in
        // the name, the label or targetRead is a storage convention, and it is not the same
        // convention in every path that writes compounds. Taking the first read made the
        // verdict depend on that order: a design whose reference read happened to be stored
        // first came back not-allele-selective, which is the wrong answer for every compound on
        // such a canvas and selects nothing when the selective ones are asked for.
        //
        // So the question asked of each read is whether it matches the MUTANT copy, and the
        // compound is selective if ANY of its reads does. That is the thing being asked -- does
        // this bind the mutant copy and not the wild-type one -- and it does not depend on
        // which read got written down first.
        //
        // ONE READING FOR BOTH WINDOWS, per read. Whichever of the four fits the two copies
        // best is the reading that read is in; scoring the two copies in different readings
        // would make the counts incomparable and the verdict arbitrary.
        const scoreRead = (seq, win) => {
            let b = null;
            for (const mirror of [false, true]) {
                for (const same of [false, true]) {
                    const r = score(seq, win.ref, mirror, same);
                    const m = score(seq, win.mut, mirror, same);
                    const fit = Math.min(r.length, m.length);
                    if (!b || fit < b.fit) b = { fit: fit, mirror: mirror, same: same, ref: r, mut: m };
                }
            }
            return b;
        };

        let best = null, bestWin = null, matchedRead = -1, used = 0;
        const refused = [];
        let sawUnchanged = false;
        for (let i = 0; i < reads.length; i++) {
            const seq = reads[i];
            const wi = windows(track, o, Strand, seq.length);
            if (!wi.ok) { refused.push(seq.length + '-base read: ' + wi.why); continue; }
            used++;
            if (!wi.at.length) { sawUnchanged = true; continue; }   // nothing to discriminate here
            const b = scoreRead(seq, wi);
            // The read that lands on the mutant copy wins outright; failing that, the best fit.
            const better = !best
                || (b.mut.length === 0 && best.mut.length !== 0)
                || (b.mut.length === best.mut.length && b.fit < best.fit);
            if (better) { best = b; bestWin = wi; matchedRead = i; }
        }

        if (!best) {
            // Either every read lines up on a window the variants do not change, or none of
            // them could be lined up at all. Those are different answers and both are given.
            if (sawUnchanged) {
                return {
                    ok: true, name: name, verdict: 'both', variants: vs.map(vName), at: [],
                    reads: reads.length,
                    why: 'the variants under it do not change the sequence it reads, so it cannot '
                        + 'tell the two copies apart'
                };
            }
            return {
                ok: false, name: name, reads: reads.length,
                why: 'none of its ' + reads.length + ' read' + (reads.length === 1 ? '' : 's')
                    + ' could be lined up with the track: ' + refused.join('; ')
            };
        }

        const w = bestWin;
        const matched = reads[matchedRead];
        const n2 = matched.length;
        const onRef = best.ref.length === 0;
        const onMut = best.mut.length === 0;
        const oriented = (n2 > 1) ? ((n2 - best.fit) >= Math.ceil(n2 * 0.75)) : true;
        let verdict;
        if (onMut && !onRef) verdict = 'selective';
        else if (onRef && !onMut) verdict = 'not_selective';
        else if (onRef && onMut) verdict = 'both';
        else verdict = 'neither';

        return {
            ok: true, name: name, verdict: verdict,
            variants: vs.map(vName),
            at: w.at,
            refMismatches: best.ref.length,
            mutMismatches: best.mut.length,
            n: n2, oriented: oriented,
            reading: (best.same ? 'as written' : 'complemented') + (best.mirror ? ', reversed' : ''),
            target: matched, reference: w.ref, mutant: w.mut,
            // Which reads were considered and which one the verdict came from, so an answer
            // can be checked against the compound rather than taken on trust.
            reads: reads.length, readsUsed: used, readMatched: matchedRead,
            allReads: reads
        };
    };

    const vName = (v) => (v && (v.name || v.id)) || 'a variant';

    // The plain booleans. A compound the question cannot be answered for, or does not apply
    // to, is NOT a match either way: a maybe must never be swept into a selection as a finding.
    const isSelective = (track, o) => {
        const r = classify(track, o);
        return !!(r.ok && r.verdict === 'selective');
    };
    const isNotSelective = (track, o) => {
        const r = classify(track, o);
        return !!(r.ok && r.verdict === 'not_selective');
    };

    // ---- OVER A WHOLE SET -------------------------------------------------------------------
    // rows are [{o, t}]. Every outcome gets its own pile, because they are different facts and
    // folding any of them together is how a selection comes to be trusted when it should not be:
    //
    //   selective       target is the mutant reading, not the reference one
    //   notSelective    target is the reference reading, so it binds the wild-type too
    //   both            the variant does not change what it reads: discriminates nothing
    //   neither         matches neither copy: not this site, or another isoform
    //   noVariant       nothing under it to be selective about
    //   unknown         could not be answered, with the reason kept
    // MARK THE COMPOUND WITH ITS VERDICT, so the canvas can draw an AS badge without redoing
    // this comparison every frame: it reads sequences, walks the variants and settles an allele
    // frame per compound, which is nothing to do sixty times a second. The flag is set only
    // where the question was actually answered -- a compound that could not be compared keeps
    // no flag rather than being marked not-selective, since those are different facts and a
    // badge is read as a finding.
    const markOn = (o, v) => {
        try {
            if (!v || !v.ok) { delete o.__alleleSelective; delete o.__alleleSelectiveWhy; return; }
            if (v.verdict === 'selective') {
                o.__alleleSelective = true;
                o.__alleleSelectiveWhy = 'its target is the mutant reading of '
                    + (v.variants || []).join(' and ') + ', not the reference one';
            } else if (v.verdict === 'not_selective' || v.verdict === 'both' || v.verdict === 'neither') {
                o.__alleleSelective = false;
                o.__alleleSelectiveWhy = v.why || '';
            } else {
                delete o.__alleleSelective;
                delete o.__alleleSelectiveWhy;
            }
        } catch (e) { }
    };

    const scan = (rows, tracks) => {
        const out = { selective: [], notSelective: [], both: [], neither: [], noVariant: [], unknown: [] };
        for (const r of (rows || [])) {
            if (!r || !r.o) continue;
            const v = classify(r.t, r.o, tracks);
            markOn(r.o, v);
            const e = { o: r.o, t: r.t, result: v };
            if (!v.ok) out.unknown.push(e);
            else if (v.verdict === 'selective') out.selective.push(e);
            else if (v.verdict === 'not_selective') out.notSelective.push(e);
            else if (v.verdict === 'both') out.both.push(e);
            else if (v.verdict === 'no_variant') out.noVariant.push(e);
            else out.neither.push(e);
        }
        return out;
    };

    return {
        COMP: COMP, bases: bases, dna: dna, Strand: Strand,
        splitReads: splitReads, targetOf: targetOf, targetReadsOf: targetReadsOf,
        variantsUnder: variantsUnder,
        windows: (track, o, len) => windows(track, o, Strand, len),
        classify: classify, isSelective: isSelective, isNotSelective: isNotSelective,
        scan: scan, markOn: markOn
    };

    })();
}
