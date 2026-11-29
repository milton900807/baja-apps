function (track) {

    // THE WHOLE PROTEIN THIS TRACK DRAWS.
    //   const p = await exec('baja/bio/orfs/track-peptide.js', track);
    //   p.seq, p.n, p.why, p.note
    //
    // READ OFF THE ORF, NOT OFF THE BASES. Three-frame translation of a track's sequence is
    // a different protein from the one on screen: the editor's amino-acid row comes from
    // orf.cdsi, which is the CDS spliced from the exons, so anything that copies or folds or
    // searches "the peptide" has to come from the same place or it is working on a protein
    // nobody is looking at.
    //
    // ONE SPAN, worked out from cdsi itself rather than from the Translation annotation's
    // bounds: getPeptideFromORF filters cdsi by index, so the span that returns ALL of it is
    // the span cdsi actually covers. A caller that guessed the bounds from somewhere else
    // would drop residues at one end on a track whose annotation and CDS disagree, and would
    // drop them silently.
    //
    // AND IT CROSS-CHECKS. orf.sequence is written at the same time as orf.cdsi and should
    // be the same protein. When the two disagree the cdsi walk wins, because that is what
    // the canvas draws -- but the disagreement is reported rather than resolved quietly,
    // since it means something upstream wrote one and not the other.
    return (async () => {
        const t = track;
        if (!t) return { seq: '', n: 0, why: 'there is no track', note: '' };
        const cdsi = (t.orf && t.orf.cdsi) || null;
        if (!cdsi || !cdsi.length) {
            return {
                seq: '', n: 0, note: '',
                why: 'this track has no ORF yet, so there is no peptide to take. '
                    + 'Recalculate ORF / peptide builds one.'
            };
        }

        let lo = Infinity, hi = -Infinity;
        for (const c of cdsi) {
            const i = +(c && c.index);
            if (!isFinite(i)) continue;
            if (i < lo) lo = i;
            if (i > hi) hi = i;
        }
        if (!isFinite(lo) || !isFinite(hi)) {
            return { seq: '', n: 0, note: '', why: 'the ORF has no codon positions to read' };
        }

        let seq = '';
        try { seq = '' + (t.getPeptideFromORF(lo, hi) || ''); } catch (e) { seq = ''; }
        if (!seq.length) {
            return {
                seq: '', n: 0, note: '',
                why: 'the ORF covers ' + cdsi.length + ' codon records but none of them carry '
                    + 'an amino acid, so there is no peptide to take'
            };
        }

        // The stored protein, for comparison only.
        let note = '';
        try {
            const stored = '' + ((t.orf && t.orf.sequence) || '');
            if (stored && stored.replace(/\*+$/, '') !== seq) {
                note = 'The codon walk gives ' + seq.length + ' aa and the stored protein '
                    + stored.replace(/\*+$/, '').length + ' aa. The codon walk is what the canvas '
                    + 'draws, so that is what was taken; the two disagreeing means something '
                    + 'wrote one and not the other.';
            }
        } catch (e) { note = ''; }

        // AN EXON CHANGED AND THE CDS HAS NOT CAUGHT UP. The flag is set when an exon is
        // added and cleared by the CDS rebuild, so finding it still set means the peptide in
        // hand is the one from before that exon. Said rather than fixed here: recomputing
        // behind a copy would change the track as a side effect of reading it.
        try {
            if (t.__exonsChanged_transient_) {
                note = (note ? (note + ' ') : '')
                    + 'An exon changed since the CDS was last built, so this is the protein from '
                    + 'before that change. Recalculate ORF / peptide first if that matters.';
            }
        } catch (e) { }

        return { seq: seq, n: seq.length, why: null, note: note, from: lo, to: hi };
    })();
}
