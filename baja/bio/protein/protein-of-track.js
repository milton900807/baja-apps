function (track) {

    // THE TRACK'S PROTEIN, AND WHERE EACH RESIDUE SITS ON THE TRACK.
    //   const cds = await exec('baja/bio/protein/protein-of-track.js', t);
    //   cds.protein            the one-letter sequence
    //   cds.codonPos[i]        the track coordinate of residue i+1's codon
    //
    // codonPos is the whole reason a result in PROTEIN space -- a domain, a BLAST
    // alignment, a motif -- can be drawn in genome space at all. Without it a hit at
    // "residues 412 to 540" has nowhere to go on a canvas whose axis is nucleotides.
    //
    // THREE ROUTES, IN ORDER, because one of them failing does not mean the track is
    // non-coding. The exon-aware CDS is the best answer; the per-codon list off orf.cdsi is
    // the fallback; getProteinSequence is the last word. That order was learned the hard way
    // in protein-domains.js, and this file exists because it had since been copied into
    // cdd-domain-layer.js and was about to be copied a third time: three versions of "what
    // is this track's protein" is three answers, and the one that drifts is found by a bar
    // drawn in the wrong place rather than by a failure.
    //
    // Returns null when there is nothing to map onto, which is a real answer about the
    // track and not an error: a non-coding track has no residues and no codon positions,
    // and a caller that cannot tell the difference will draw an empty layer and call it a
    // result.
    return (async () => {
        const t = track;
        if (!t) return null;

        try {
            // A stale NMD annotation would be rebuilt by generateORF below; dropping it
            // first is what protein-domains.js did and the reason is the same, that the old
            // one describes a frame that is about to be recomputed.
            for (const a of (t.annotations || [])) {
                if (a && a.type === 'NMD' && typeof t.removeAnnotation === 'function') t.removeAnnotation(a);
            }
            if (!(t.orf && t.orf.cdsi && t.orf.cdsi.length) && typeof t.generateORF === 'function') {
                t.generateORF();
            }
        } catch (e) { }

        const ok = (c) => !!(c && c.protein && ('' + c.protein).length >= 3
            && Array.isArray(c.codonPos) && c.codonPos.length);

        let cds = null;
        try { cds = (typeof t.getCDS === 'function') ? t.getCDS() : null; } catch (e) { cds = null; }

        if (!ok(cds)) {
            try {
                const cdsi = (t.orf && Array.isArray(t.orf.cdsi)) ? t.orf.cdsi : [];
                if (cdsi.length) {
                    const prot = [], pos = [];
                    // ci === 0 is the FIRST base of each codon, so one entry per residue and
                    // the coordinate is the codon's start. Reading every entry would give
                    // three copies of each residue and a codonPos list three times too long,
                    // which maps residue 412 to somewhere near residue 137.
                    for (const e of cdsi) {
                        if (e && (e.ci === 0 || e.ci === '0')) { prot.push(e.aa || 'X'); pos.push(e.index); }
                    }
                    if (prot.length >= 3) cds = { protein: prot.join(''), codonPos: pos };
                }
            } catch (e) { }
        }

        if (!ok(cds)) {
            let p = '';
            try { p = '' + ((typeof t.getProteinSequence === 'function') ? t.getProteinSequence() : ''); } catch (e) { p = ''; }
            if (p.length >= 3) cds = { protein: p, codonPos: (cds && cds.codonPos) || [] };
        }

        if (!cds || !cds.protein || ('' + cds.protein).length < 3) return null;
        if (!Array.isArray(cds.codonPos) || !cds.codonPos.length) return null;
        return cds;
    })();
}
