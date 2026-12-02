function () {
    // Which strand does a MINUS-strand track's string hold?
    //
    // Two loaders disagree. The server's pre-mRNA payload is the plus-strand genomic slice
    // stored as is ('plus'); the older Ensembl path stored the transcript sequence reversed,
    // i.e. the coding strand laid out by ascending x ('coding'). Anything that has to read the
    // transcript off a minus-strand track -- the splicing models, a coding-sequence lookup --
    // needs to know which reverse to apply.
    //
    // Decided from the annotated exon boundaries: at each intron the plus-strand text reads AC
    // just before the exon's low edge (the donor GT, read backwards) and CT just after its high
    // edge (the acceptor AG), while the coding-strand text reads their complements TG and GA.
    // Majority wins; with no exons it is 'plus', which is what the current loader produces.
    // Plus-strand tracks are always 'plus'.
    const COMP = { A: 'T', C: 'G', G: 'C', T: 'A', N: 'N' };

    // WHICH STRAND IS THE GENE ON? NOT NECESSARILY track.strand.
    //
    // On a pre-mRNA track -- which is what the current loader produces -- this.strand is the
    // strand of the GENOMIC SLICE, always '+', not the strand of the gene sitting in it.
    // track.js's generateORF() says so in its own comment and works around it by reading the
    // strand off the annotations; everything here used to trust track.strand and so treated
    // every minus-strand gene as a plus-strand one.
    //
    // What that cost: H3C2 is histone H3.1 on the minus strand of chr6. Its coding sequence
    // read as the plus-strand text translates to MDGAKVCVLKEPYQVG..., which is not a protein,
    // and K28M -- the change that defines H3.1 K27M glioma -- was refused because residue 28
    // read A. Complemented, the same CDS reads MARTKQTARKSTGGKAPRKQLATKAARKSAP..., histone H3,
    // with K where K belongs. The gene was never mismapped; it was read backwards.
    //
    // The annotations carry the real answer, as GENCODE wrote it. track.strand is the
    // fallback, for a track that has no annotations to ask.
    const geneStrand = (track) => {
        try {
            for (const a of ((track && track.annotations) || [])) {
                const v = a && a.strand;
                if (v === '-' || v === -1 || v === '-1') return -1;
                if (v === '+' || v === 1 || v === '1') return 1;
            }
        } catch (e) { }
        return (+((track && track.strand) || 0) < 0) ? -1 : 1;
    };

    const orientation = (track) => {
        try {
            if (!track || geneStrand(track) >= 0) return 'plus';
            const seq = track.sequence;
            if (typeof seq !== 'string' || !Number.isFinite(+track.xi) || !track.getExons) return 'plus';
            const at = (x) => { const i = Math.floor(x) - Math.floor(+track.xi); return (i >= 0 && i < seq.length) ? seq[i].toUpperCase() : ''; };
            let plusHits = 0, codingHits = 0;
            for (const e of exonsOfTrack(track)) {
                const lo = Math.min(+e.xi, +e.xf), hi = Math.max(+e.xi, +e.xf);
                const donor = at(lo - 2) + at(lo - 1);
                const acceptor = at(hi + 1) + at(hi + 2);
                if (donor === 'AC') plusHits++; else if (donor === 'TG') codingHits++;
                if (acceptor === 'CT') plusHits++; else if (acceptor === 'GA') codingHits++;
            }
            return codingHits > plusHits ? 'coding' : 'plus';
        } catch (e) { return 'plus'; }
    };
    // The CODING-strand base at track x, whatever the track's storage orientation.
    const codingBaseAt = (track, x, orient) => {
        const i = Math.floor(x) - Math.floor(+track.xi);
        const seq = track.sequence || '';
        if (i < 0 || i >= seq.length) return '';
        const b = seq[i].toUpperCase();
        if (geneStrand(track) < 0 && (orient || orientation(track)) === 'plus') return COMP[b] || 'N';
        return b;
    };
    const complement = (s) => ('' + s).toUpperCase().split('').map((b) => COMP[b] || 'N').join('');
    const reverseComplement = (s) => complement(s).split('').reverse().join('');

    // THE TRANSCRIPT OVER A SPAN, 5' TO 3', WHATEVER THE TRACK HOLDS.
    //
    // A span of track x is a span of GENOMIC coordinates. Reading the string across it gives
    // the transcript only on a plus-strand gene; on a minus-strand one the transcript runs
    // the other way along x and, when the track holds the plus-strand slice, on the other
    // strand as well. codingBaseAt settles the strand per base, so this walks the span in
    // transcript order and asks it for each one.
    const transcriptRange = (track, lo, hi, orient) => {
        const a = Math.floor(Math.min(+lo, +hi)), b = Math.ceil(Math.max(+lo, +hi));
        if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return '';
        const or = orient || orientation(track);
        let out = '';
        if (geneStrand(track) < 0) { for (let x = b - 1; x >= a; x--) out += codingBaseAt(track, x, or); }
        else { for (let x = a; x < b; x++) out += codingBaseAt(track, x, or); }
        return out;
    };

    // THE OLIGO THAT BINDS THAT SPAN: the reverse complement of the transcript over it.
    //
    // THIS IS WHY IT CANNOT BE rc OF THE TRACK TEXT. For a gene on the minus strand held as
    // the plus-strand slice -- which is what the current loader produces -- the track text
    // over a span ALREADY IS the oligo that binds there, and reverse-complementing it hands
    // back the mRNA: the sense strand, the one molecule a knockdown oligo must not be. It is
    // not detectable by looking at it, and the two derivations differ for every base rather
    // than at one position, so there is no partial credit here.
    const antisenseFor = (track, lo, hi, orient) => reverseComplement(transcriptRange(track, lo, hi, orient));

    // THE VARIANT'S ALLELES IN THE FRAME THE TRACK IS STORED IN.
    //
    // A variant record carries its change twice over: `reference`/`alternate` are the PLUS
    // strand's bases and `reference0`/`alternate0` the CODING strand's. Which pair a track
    // wants depends on what its string actually holds, and for a minus-strand gene the two
    // are complements of one another. (They are complemented WITHOUT being reversed, which
    // is SnpIndel's convention and what lets a multi-base substitution be written straight
    // across its span.)
    //
    // Reading the wrong pair is almost invisible. The flanks come from the track and are
    // right; only the variant base is the complement of what it should be. An oligo built
    // on that matches NEITHER allele at the single position the whole design rests on, and
    // nothing about the sequence looks wrong. That is worth being careful about once:
    // these sequences get synthesised.
    //
    // Choosing by which field happens to be filled in is what fails, because a variant that
    // arrived by genomic coordinate -- from a VCF, from ClinVar, from a coordinate somebody
    // typed -- has only the plus-strand pair, and a coding-orientation track would then take
    // it raw. So the TRACK decides. Both readings of the reference allele are compared with
    // what the track actually reads at the variant, and the reading that agrees is the one
    // the alternate is taken from as well.
    //
    // Returns { ref, alt, source, checked }. checked is false when the track could not
    // settle it, and the caller should say so rather than quietly design.
    const allelesInFrame = (v, track, orient, readAt) => {
        const up = (s) => ('' + (s == null ? '' : s)).toUpperCase();
        const usable = (s) => /^[ACGT]+$/.test(s);
        const minus = geneStrand(track) < 0;
        const wantsPlus = !minus || (orient || orientation(track)) === 'plus';

        const plus = { ref: up(v && v.reference), alt: up(v && v.alternate) };
        const coding = { ref: up(v && v.reference0), alt: up(v && v.alternate0) };
        const flip = (p, name) => ({ ref: complement(p.ref), alt: complement(p.alt), source: name });

        // Every reading of the same change, best guess first: the pair written for this
        // frame, then the other pair complemented into it, then the remaining two.
        const order = wantsPlus
            ? [[plus, 'plus'], [coding, 'coding complemented'], [coding, 'coding'], [plus, 'plus complemented']]
            : [[coding, 'coding'], [plus, 'plus complemented'], [plus, 'plus'], [coding, 'coding complemented']];
        const tries = [];
        for (const [pair, name] of order) {
            if (!usable(pair.alt)) continue;
            const c = / complemented$/.test(name) ? flip(pair, name) : { ref: pair.ref, alt: pair.alt, source: name };
            if (!tries.some((x) => x.ref === c.ref && x.alt === c.alt)) tries.push(c);
        }
        if (!tries.length) return { ref: '', alt: '', source: 'none', checked: false };

        // WHAT THE TRACK READS ACROSS THE SPAN THE REFERENCE ALLELE COVERS.
        //
        // AS MANY BASES AS THE REFERENCE IS LONG, NOT AS MANY AS THE ALTERNATE. This read
        // alt.length bases and then compared them with ref, which is the same number only for
        // a substitution. For CT>C it read one base and asked whether it equalled CT, which
        // nothing can, so EVERY indel came back checked:false -- "the track reads C where the
        // variant says CT, on either strand" -- and callers that refuse to design on an
        // unconfirmed record refused all of them. The lengths differing is the whole point of
        // an indel, so the span to read is the reference's.
        //
        // Enough bases for the longest reading are read once; each one is then compared over
        // its own length.
        let maxRef = 0, maxAlt = 0;
        for (const c of tries) {
            if (('' + c.ref).length > maxRef) maxRef = ('' + c.ref).length;
            if (('' + c.alt).length > maxAlt) maxAlt = ('' + c.alt).length;
        }
        let read = '';
        if (typeof readAt === 'function') {
            for (let k = 0; k < Math.max(maxRef, maxAlt); k++) read += up(readAt(k));
        }
        const have = read.slice(0, maxRef);
        if (usable(have)) {
            for (const c of tries) {
                const span = read.slice(0, ('' + c.ref).length);
                if (usable(c.ref) && usable(span) && c.ref === span) {
                    return { ref: c.ref, alt: c.alt, source: c.source, checked: true };
                }
            }
        }
        // THE TRACK MAY HOLD THE VARIANT RATHER THAN THE REFERENCE. A track built from a
        // sample carries that sample's alleles, so the base under a variant is the ALT and
        // no reading's ref will ever agree with it. Reported rather than treated as a
        // disagreement, because the two are opposite situations: one is a record that does
        // not belong to this sequence, the other is a record that has already been applied
        // to it, and a design can be built on the second. Tested after the reference, so a
        // reading whose ref agrees still wins.
        // ONLY THE READING THAT BELONGS IN THIS FRAME is offered for this test. Across all
        // four readings of a substitution the refs cover two bases and the alts the other
        // two, so SOME reading matches whatever the track holds and 'the record does not
        // belong to this sequence' would stop being detectable at all. Asking it of the
        // frame's own reading keeps the claim worth making: this track reads the alt of the
        // change as it is written for this frame.
        // The same correction here: the ALT is compared over the alternate's own length.
        const own = tries[0];
        const ownAlt = read.slice(0, ('' + own.alt).length);
        if (usable(ownAlt) && usable(own.alt) && own.alt !== own.ref && own.alt === ownAlt) {
            return { ref: own.ref, alt: own.alt, source: own.source, checked: true, carries: 'alt', track_reads: ownAlt };
        }
        // Nothing agreed with the track: hand back the frame's own reading and say it is
        // unverified, so the caller can warn instead of pretending.
        return { ref: tries[0].ref, alt: tries[0].alt, source: tries[0].source, checked: false, track_reads: have };
    };

    return { orientation, codingBaseAt, complement, reverseComplement, geneStrand, allelesInFrame,
        transcriptRange, antisenseFor };
}
