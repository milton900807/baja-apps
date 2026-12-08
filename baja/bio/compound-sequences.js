function () {

    // EVERY SEQUENCE A COMPOUND CARRIES, under one set of names.
    //
    //   const S = await exec('baja/bio/compound-sequences.js');
    //   const s = S.of(oligo, track);
    //   s.sequence  s.target  s.synthesis  s.sense  s.antisense  s.duplex  s.chemistry
    //   S.COLUMNS   the column headings, in the order S.row() writes them
    //   S.row(s)    those values, for a CSV or a sheet
    //
    // A download of "the sequences" used to write one column, filled from whichever of half
    // a dozen fields the compound happened to have. That is the ordering strand and nothing
    // else, and it leaves out the two things the sheet is usually FOR: what the compound
    // binds, and what you would send to be made.
    //
    //   target       the site on the transcript -- what it hybridises to. Stored on a
    //                designed compound; read off the track underneath one that was placed
    //                by hand, which is the only place it exists for those.
    //   synthesis    the strand you order, in the alphabet it was designed in.
    //   sense /      both strands of a duplex. An siRNA is two oligos and a sheet with one
    //   antisense    column cannot say which of them it is holding.
    //   duplex       the annotated duplex, where the designer wrote one.
    //   chemistry    HELM: the modifications and the backbone, which is what actually makes
    //                the order unambiguous.
    //
    // Empty strings rather than nulls: these go into CSVs and spreadsheets, and a compound
    // that has no duplex should leave a blank cell, not the word "null".
    return (async () => {
        // THE STRAND IS NOT SOMETHING THIS CAN WORK OUT FROM THE TEXT. Whether the track
        // string holds the transcript or the plus-strand slice of a minus-strand gene is
        // settled by track-strand.js, from the annotations, and asking it is the only way
        // to know which direction the ordering strand runs in.
        let Strand = null;
        try { Strand = await exec('baja/bio/track-strand.js'); } catch (e) { Strand = null; }

        const clean = (v) => ('' + (v == null ? '' : v)).trim();
        const first = (...vals) => { for (const v of vals) { const s = clean(v); if (s) return s; } return ''; };

        // What the compound binds. A designed one was told; a hand-placed one has to be read
        // off the track it sits on, at its own coordinates.
        // ONE TARGET SITE, EVEN WHEN THE FIELD HOLDS TWO SEQUENCES.
        //
        // targetSequence is written by several paths and some of them store TWO reads of the
        // one site, tab apart -- the two copies of an allele, differing at the single base
        // that discriminates:
        //
        //     CATGATTCAGTTTATCACTC<TAB>CATGATTCAGTTCATCACTC
        //
        // which is the duplex storage convention reused for a single-stranded oligo. Handed
        // back verbatim, that pair went into Copy target sequences, the XLSX, the CSV, the IDT
        // and SynOligo codes and every other consumer, because they all read s.target from
        // here. A target site is ONE sequence whether or not the compound is double-stranded:
        // a duplex keeps its two strands in sense and antisense, which are their own fields.
        //
        // So the stored value is split and the first read is the target. The rest are kept as
        // target_reads rather than dropped, so a field holding something other than reads of
        // one site stays visible.
        const readsIn = (v) => clean(v).split(/[\s,;|/]+/).map(clean).filter((x) => x.length);
        const targetOf = (o, track) => {
            const stored = first(o.targetSequence, o.targetSite, o.target_site, o.target_site_input_alphabet, o.targetSiteRna);
            if (stored) return readsIn(stored)[0] || stored;
            try {
                const a = +o.xi, b = +o.xf;
                if (!isFinite(a) || !isFinite(b)) return '';
                const lo = Math.floor(Math.min(a, b)), hi = Math.ceil(Math.max(a, b));
                if (hi <= lo) return '';
                if (track && typeof track.getSequenceRange === 'function') {
                    const s = clean(track.getSequenceRange(lo, hi));
                    if (s) return s;
                }
                if (track && typeof track.sequence === 'string' && track.sequence.length >= hi) {
                    return clean(track.sequence.slice(lo, hi));
                }
            } catch (e) { }
            return '';
        };

        // A SINGLE-STRANDED COMPOUND IS THE ANTISENSE OF WHAT IT BINDS, AND THAT IS DERIVED
        // RATHER THAN TRUSTED.
        //
        // synthesisSequence is written by a dozen different paths and they have not agreed:
        // some store the antisense, some store the target, and select-compounds.js reads
        // o.sequence as the TARGET while track-design-menu.js writes the antisense into it.
        // A field that means two things is a field that will be ordered wrongly, so for a
        // single-stranded oligo the ordering strand is worked out from the target -- the one
        // fact that is not ambiguous, because it is the stretch of transcript the compound
        // sits on -- and the stored value is kept beside it rather than used.
        //
        // SI-RNA IS LEFT ALONE. A duplex has two strands and neither is "the antisense of the
        // target" in the sense a gapmer is: the guide is, the passenger is its complement,
        // and reverse-complementing a stored duplex strand would produce the other strand and
        // call it the order. Anything carrying a sense strand, a duplex, or a duplex type
        // keeps exactly what it was given.
        //
        // AND WITHOUT A TARGET NOTHING IS DERIVED. A compound with no coordinates and no
        // stored target has nothing to derive from, and inventing one would be worse than
        // the inconsistency this fixes.
        const COMP = { A: 'T', T: 'A', C: 'G', G: 'C', U: 'A', N: 'N' };
        const rc = (seq) => {
            let out = '';
            for (let i = seq.length - 1; i >= 0; i--) out += (COMP[seq[i]] || 'N');
            return out;
        };
        // REJECTED, NOT STRIPPED. Taking the bases out of whatever is in the field turns
        // "not a sequence at all" into NTACNATAA and reverse-complements it into an order.
        // Whitespace is dropped because a pasted sequence carries it; anything else means
        // this is not a sequence and nothing is derived from it.
        // TWO SEQUENCES IN ONE FIELD ARE NOT ONE SEQUENCE. Collapsing the whitespace first
        // turned "TTCAGTTTATCACTCAGAAT<tab>ATTCTGAGTGATAAACTGAA" -- a target and its
        // antisense pasted into one cell -- into a single clean-looking 40-mer, which then
        // passed every base check and was offered as the strand to order. So internal
        // whitespace is a rejection, not something to tidy away; only the ends are trimmed.
        const norm = (v) => {
            const up = ('' + (v || '')).toUpperCase().trim();
            if (!up || /\s/.test(up) || /[^ACGTUN]/.test(up)) return '';
            return up.replace(/U/g, 'T');
        };
        const doubleStranded = (o) => {
            const t = ('' + (o.type || '')).toLowerCase();
            if (/sirna|si-rna|sirna|duplex|rnai|shrna|mirna|passenger/.test(t)) return true;
            if (first(o.sense, o.passenger)) return true;
            if (first(o.synthesisSequenceDuplex, o.duplex)) return true;
            return false;
        };

        const of = (o, track) => {
            if (!o) return { sequence: '', target: '', target_reads: [], synthesis: '', sense: '', antisense: '',
                duplex: '', chemistry: '', synthesis_from: '', synthesis_stored: '',
                synthesis_disagrees: false, synthesis_problem: '' };
            const antisense = first(o.antisense, o.guide);
            const sense = first(o.sense, o.passenger);
            // What the designer wrote, whatever it wrote: kept, and reported, but not trusted
            // for a single strand.
            const stored = first(o.synthesisSequence, antisense, o.sequence, sense);
            // AND o.sequence IS NOT A CANDIDATE FOR A SINGLE STRAND. It holds the TARGET by
            // the convention the rest of the editor writes to, so falling back to it hands
            // back the site the compound binds AS THE STRAND TO ORDER -- the exact molecule
            // that must never be synthesised, and indistinguishable on screen from the right
            // one. A single strand's stored order is synthesisSequence or the antisense, and
            // nothing else.
            const storedSingle = first(o.synthesisSequence, antisense);
            const target = targetOf(o, track);

            let synthesis = stored, from = stored ? 'stored' : '', disagrees = false;
            let problem = '';
            if (!doubleStranded(o)) {
                const st = norm(storedSingle);
                const t = norm(target);
                if (!st && clean(storedSingle)) {
                    problem = 'the stored synthesis sequence is not one sequence of bases: '
                        + JSON.stringify(('' + storedSingle).slice(0, 60));
                }
                // WHAT ACTUALLY BINDS THE SITE, WITH THE STRAND TAKEN INTO ACCOUNT.
                //
                // rc(target) is right only where the track string holds the transcript. The
                // current loader stores the PLUS-STRAND GENOMIC SLICE, on a minus-strand gene
                // too, and over such a span the track text ALREADY IS the oligo that binds
                // there: reverse-complementing it returns the mRNA, the sense strand, which
                // is the one molecule a knockdown oligo must not be. Nothing about the result
                // looks wrong, and every base of it differs from the right answer rather than
                // one, so there is no reading it off the screen.
                //
                // Derived from the coordinates when there are any, because that is what names
                // the strand; a compound carrying only a stored target sequence has no track
                // span to ask about and falls back to rc of it, which is all that string can
                // support.
                let derived = '';
                try {
                    if (Strand && track && isFinite(+o.xi) && isFinite(+o.xf)) {
                        derived = norm(Strand.antisenseFor(track, +o.xi, +o.xf));
                    }
                } catch (e) { derived = ''; }
                const fromSpan = !!derived;
                if (!derived && t) derived = rc(t);

                if (derived) {
                    // A STORED STRAND THAT READS AS AN ANTISENSE IS TRUSTED OVER THE DERIVED
                    // ONE, because the target this derives from may be the wrong ALLELE.
                    //
                    // Deriving rc(target) unconditionally was right about the field being
                    // untrustworthy and wrong about what to do instead. Where a compound has no
                    // stored targetSequence the target is read off the TRACK, which carries the
                    // REFERENCE allele -- so for an allele-selective design this derived the
                    // reverse complement of the wild-type copy, one base from the molecule that
                    // was wanted, and handed it to the IDT and SynOligo exports as the strand to
                    // order. That is the copy the design exists to spare.
                    //
                    // Which reading the stored field is in is measured, not assumed, the same
                    // way track.js decides it on paint: if it reads as the SITE it is the target
                    // and is derived from; if it reads as the site's complement it is an
                    // antisense, of this allele or of another one, and it is the thing the
                    // compound was built to be.
                    const off = (a, b) => {
                        let n = 0;
                        const m = Math.min(a.length, b.length);
                        if (a.length !== b.length) return Math.max(a.length, b.length);
                        for (let i = 0; i < m; i++) if (a[i] !== b[i]) n++;
                        return n;
                    };
                    // MEASURED AGAINST THE DERIVED ANTISENSE, not against the track text. On a
                    // minus-strand gene those are opposite readings, so comparing with the text
                    // called a correct stored oligo "the target" and replaced it with the sense
                    // strand: right to wrong, by the step that exists to catch wrong ones.
                    const storedIsAnti = st ? (off(st, derived) <= off(rc(st), derived)) : false;
                    if (st && storedIsAnti) {
                        synthesis = st;
                        from = 'stored';
                        // Still reported when the two differ: they differ exactly where the
                        // design discriminates, which is the thing worth seeing.
                        disagrees = (st !== derived);
                    } else {
                        disagrees = !!(st && st !== derived);
                        synthesis = derived;
                        from = fromSpan ? 'track' : 'target';
                    }
                } else if (st) {
                    synthesis = st;
                    from = 'stored';
                } else {
                    // NOTHING TO DERIVE FROM AND NOTHING ORDERABLE STORED. An empty answer is
                    // the honest one; the old fallback filled it with the target.
                    synthesis = '';
                    from = 'none';
                    problem = problem || 'it has no target to derive the ordering strand from '
                        + 'and no synthesis sequence of its own';
                }
            }
            // The whole stored value, so a consumer can say the field held more than one read
            // of the site rather than wondering where the second sequence went.
            const storedTarget = first(o.targetSequence, o.targetSite, o.target_site,
                o.target_site_input_alphabet, o.targetSiteRna);
            const targetReads = storedTarget ? readsIn(storedTarget) : (target ? [target] : []);
            return {
                sequence: first(o.sequence, synthesis, sense, antisense, o.seq),
                target: target,
                target_reads: targetReads,
                synthesis: synthesis,
                // Where the ordering strand came from, and what was stored if the two differ.
                // An export that is about to be sent to a vendor can say which it used.
                synthesis_from: from,
                synthesis_stored: doubleStranded(o) ? stored : storedSingle,
                synthesis_disagrees: disagrees,
                // Why there is no ordering strand, or why the stored one was unusable. Read
                // by anything that is about to put this in front of a vendor.
                synthesis_problem: problem,
                sense: sense,
                antisense: antisense,
                duplex: first(o.synthesisSequenceDuplex, o.duplex),
                chemistry: first(o.structure, o.helm),
            };
        };

        // Exported so nothing else has to define splitting a sequence field for itself:
        // baja/bio/compound-target-match.js asks the same question of the same fields, and two
        // definitions of where one sequence ends is how this drifts apart again.
        const splitReads = readsIn;

        const COLUMNS = ['sequence', 'target_sequence', 'synthesis_sequence', 'sense_strand',
            'antisense_strand', 'synthesis_duplex', 'chemistry_helm'];
        const row = (s) => [s.sequence, s.target, s.synthesis, s.sense, s.antisense, s.duplex, s.chemistry];

        // For FASTA, where one compound becomes several records: the ones it actually has,
        // each saying which strand it is. A record with no sequence is not written at all.
        const records = (o, track, name) => {
            const s = of(o, track);
            const nm = ('' + (name || o.name || o.id || 'compound')).replace(/\s+/g, '_');
            const out = [];
            const add = (suffix, seq) => { if (seq) out.push({ name: suffix ? (nm + '|' + suffix) : nm, sequence: seq }); };
            // The unsuffixed record is the strand you would order. When there isn't one it is
            // left out rather than filled from s.sequence, which is the target: a FASTA record
            // carrying the target under the compound's bare name reads as the order.
            add('', s.synthesis);
            if (s.target && s.target !== s.synthesis) add('target', s.target);
            if (s.sense && s.sense !== s.synthesis) add('sense', s.sense);
            if (s.antisense && s.antisense !== s.synthesis) add('antisense', s.antisense);
            return out;
        };

        return { of, row, records, COLUMNS, splitReads };
    })();
}
