function () {

    // THE TWO SEQUENCE FIELDS A DESIGNER WRITES, EACH MEANING ONE THING.
    //
    //   const F = await exec('baja/bio/compound-frames.js');
    //   const f = F.store(oligo, { target: designed, geneStrand: -1, refAt: slice });
    //
    //   sequence / targetSequence / targetSite    the site the oligo binds, in the
    //                                             REFERENCE GENOME frame
    //   synthesisSequence                         the strand to make, strand applied
    //
    // WHY THESE TWO AND NOT ONE. The target is what the oligo lines up with on the canvas and
    // the only place an allele can be read; the synthesis strand is what goes to the vendor.
    // They are the same molecule read two ways, and the conversion between them is the only
    // place the gene's strand belongs.
    //
    // THE TARGET FRAME IS THE REFERENCE GENOME, WHICHEVER STRAND THE GENE IS ON. That is what
    // makes it comparable: the track holds the reference, so a target in that frame can be
    // laid against it base for base and a column that disagrees IS the allele-selective base.
    // A target stored as the mRNA cannot be compared with anything without first knowing the
    // strand, which is how one field came to mean two things -- some designers wrote the
    // genomic site and others the mRNA, and every reader had to guess which.
    //
    // AND THE SYNTHESIS STRAND IS DERIVED, NOT TAKEN. A server that was handed the mRNA
    // returns an "antisense" in whatever frame it was working in, and storing that verbatim
    // is how the ordering strand came to depend on which sequence the designer happened to
    // send. Here it is worked out from the target and the gene strand, which is one rule:
    //
    //   gene on the plus strand    the mRNA IS the genomic text, so the oligo is its
    //                              reverse complement
    //   gene on the minus strand   the mRNA is the reverse complement of the genomic text,
    //                              so the oligo IS that text
    //
    // See tools/test/antisense-strand-direction.js: that second line is the one that was
    // wrong everywhere, and it is verifiable against Ensembl rather than a matter of taste.
    return {

        COMP: { A: 'T', C: 'G', G: 'C', T: 'A', U: 'A', N: 'N' },

        rc(seq) {
            const C = this.COMP;
            let out = '';
            const s = ('' + (seq || '')).toUpperCase().replace(/U/g, 'T');
            for (let i = s.length - 1; i >= 0; i--) out += (C[s[i]] || 'N');
            return out;
        },

        clean(seq) {
            const s = ('' + (seq || '')).toUpperCase().replace(/U/g, 'T');
            return /^[ACGTN]+$/.test(s) ? s : '';
        },

        // WHICH FRAME A DESIGNED SITE CAME BACK IN, MEASURED AGAINST THE REFERENCE UNDER IT.
        // Not assumed from the gene strand: what the server returns depends on which sequence
        // the caller sent it, and a caller that changes what it sends would silently invert
        // every target. Where there is no reference to measure against the caller's own
        // expectation stands, because a guess that cannot be checked is better left as the
        // one the caller can explain.
        toReferenceFrame(target, refAt, fallbackMinus) {
            const t = this.clean(target);
            if (!t) return '';
            const ref = this.clean(refAt);
            if (!ref || ref.length !== t.length) {
                return fallbackMinus ? this.rc(t) : t;
            }
            const off = (a, b) => {
                let n = 0;
                for (let i = 0; i < a.length; i++) if (a[i] !== 'N' && b[i] !== 'N' && a[i] !== b[i]) n++;
                return n;
            };
            // An allele-selective site differs from the reference in one or two places; the
            // other reading differs in most of them. The two are never close.
            return (off(t, ref) <= off(this.rc(t), ref)) ? t : this.rc(t);
        },

        // The strand to order, from a target in the reference-genome frame.
        synthesisFor(refFrameTarget, geneStrand) {
            const t = this.clean(refFrameTarget);
            if (!t) return '';
            return (+geneStrand < 0) ? t : this.rc(t);
        },

        // Writes both fields, and reports what it decided so a caller can say so.
        store(oligo, opts) {
            const o = opts || {};
            const minus = (+o.geneStrand < 0);
            const target = this.toReferenceFrame(o.target, o.refAt, minus);
            if (!target) return { target: '', synthesis: '', wrote: false };
            const synthesis = this.synthesisFor(target, o.geneStrand);
            const flipped = (this.clean(o.target) !== target);
            if (oligo) {
                oligo.sequence = target;
                oligo.targetSequence = target;
                oligo.targetSite = target;
                oligo.synthesisSequence = synthesis;
                if (flipped) oligo.__targetFrameFlipped = true;
            }
            return { target: target, synthesis: synthesis, flipped: flipped, wrote: true };
        }
    };
}
