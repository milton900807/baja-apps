function (track, annotation, opts) {

    // HOW CONSERVED IS THIS ONE EXON, AND WHICH ORTHOLOGS STILL HAVE IT.
    //   const r = await exec('baja/bio/exon-conservation.js', track, annotation, { w });
    //
    // Both halves of that come out of ONE measurement, which is why they are one file.
    // py/bio/homolog-conservation.py returns, per species, Ensembl's own pairwise protein
    // alignment projected onto the query's residue numbering: one character per residue,
    // '=' identical, '+' a conservative substitution, '.' a different residue, '-' nothing
    // aligned there. Read the slice of those strings that this exon's codons cover and you
    // have both answers at once -- how much of the exon each species kept, and whether that
    // species has anything aligned to the exon at all.
    //
    // THIS IS A MEASUREMENT, NOT A PREDICTION. Nothing here is modelled: the numbers are
    // counted off alignments Ensembl computed. The one inference is what an unaligned
    // stretch MEANS, and the answer stops short of the thing it cannot know: residues with
    // nothing aligned to them say the alignment did not place this exon in that species,
    // which is evidence the exon is absent or too diverged to align -- not proof that the
    // species lacks it. An exon can also go unaligned because the ortholog's own transcript
    // in Ensembl is a shorter one.
    //
    // IT IS A PROTEIN ALIGNMENT, so an exon with no codons in it -- a 5' or 3' UTR exon --
    // has no conservation to report here. That is a fact about the exon and is said as one,
    // because "0%" would be a different and false claim.
    //
    // AGAINST THE REST OF THE SAME PROTEIN. "82% identical" means nothing alone; the
    // question is always whether that is high or low for this gene, so the exon, the whole
    // protein and the gap between them are all reported together.

    return (async () => {
        const O = opts || {};
        const w = O.w || null;
        const no = (why) => ({ ok: false, reason: why });

        if (!track) return no('There is no track to measure.');
        if (!annotation) return no('There is no exon to measure.');

        const lo = Math.min(+annotation.xi, +annotation.xf);
        const hi = Math.max(+annotation.xi, +annotation.xf);
        if (!isFinite(lo) || !isFinite(hi) || hi <= lo) {
            return no('This exon has no span, so there is nothing to measure over.');
        }

        // ---- the exon's residues, off the track's own reading frame ---------------------
        // baja/bio/protein/protein-of-track.js is the editor's one answer to "what is this
        // track's protein and where does each residue sit", three fallback routes and all.
        let cds = null;
        try { cds = await exec('baja/bio/protein/protein-of-track.js', track); } catch (e) { cds = null; }
        const codonPos = (cds && Array.isArray(cds.codonPos)) ? cds.codonPos : [];
        const protein = '' + ((cds && cds.protein) || '');
        if (!codonPos.length) {
            return no((track.name || 'This track') + ' has no reading frame, so its exons have '
                + 'no residues to compare across species. Recalculate ORF / peptide first if '
                + 'it should have one.');
        }

        // A residue belongs to this exon when its codon STARTS inside it. A codon that
        // straddles a boundary belongs to one exon or the other and this is the rule that
        // picks; it moves at most one residue at each end of the exon.
        let r0 = null, r1 = null;
        for (let i = 0; i < codonPos.length; i++) {
            const p = +codonPos[i];
            if (!isFinite(p) || p < lo || p > hi) continue;
            if (r0 === null) r0 = i + 1;
            r1 = i + 1;
        }
        if (r0 === null) {
            return no(((annotation && annotation.name) || 'This exon') + ' holds no coding bases of '
                + (track.name || 'this track') + ', so it has no protein conservation. A UTR exon '
                + 'has no residue to be conserved, which is a fact about the exon and not a '
                + 'failed lookup.');
        }
        const nRes = r1 - r0 + 1;

        // ---- the alignments ------------------------------------------------------------
        const gene = ('' + (O.gene || track.gene || track.name || '')).trim();
        if (!gene) return no('No gene symbol to ask Ensembl about: name the track for its gene.');
        const species = ('' + (O.species || 'human')).trim() || 'human';
        const kind = (('' + (O.across || 'species')).indexOf('paralog') >= 0)
            ? 'paralogues' : 'orthologues';

        const r = await exec('baja/bio/conservation-for.js', gene, species, kind, w);
        if (!r || r.status !== 'OK' || !(r.species_rows || []).length) {
            return no((r && (r.error || r.note))
                || ('Ensembl returned no aligned ' + (kind === 'paralogues' ? 'paralog' : 'ortholog')
                    + ' for ' + gene + ', so there is nothing to measure this exon against.'));
        }

        const L = +(r.length || 0);
        const rows = (r.species_rows || []).filter((x) => x && x.states);
        // THE SAME GUARD THE TRACE USES. A residue number from one protein points at the
        // wrong codon of another, and the picture that comes of it looks entirely plausible.
        if (L && Math.abs(protein.length - L) > 2) {
            return no((track.name || 'The track') + ' is ' + protein.length.toLocaleString()
                + ' residues and Ensembl aligned ' + L.toLocaleString() + ' for ' + gene
                + ', so they are different transcripts and this exon’s residues do not point '
                + 'at the same places in both.');
        }
        if (r1 > (L || protein.length)) {
            return no('This exon reaches residue ' + r1.toLocaleString() + ' and the alignment is '
                + (L || protein.length).toLocaleString() + ' residues long, so the exon falls off '
                + 'the end of what was aligned.');
        }

        // ---- count, per species, over the exon and over the whole protein --------------
        const tally = (s, from, to) => {
            let ident = 0, simil = 0, diff = 0, gap = 0;
            for (let i = from - 1; i <= to - 1 && i < s.length; i++) {
                const c = s.charAt(i);
                if (c === '=') ident++;
                else if (c === '+') simil++;
                else if (c === '-') gap++;
                else diff++;
            }
            const n = Math.max(0, Math.min(to, s.length) - (from - 1));
            return { n: n, identical: ident, similar: simil, different: diff, unaligned: gap,
                aligned: n - gap };
        };

        const WHOLE_TO = Math.min(L || protein.length, protein.length);
        let exI = 0, exS = 0, exA = 0, alI = 0, alS = 0, alA = 0;
        const species_rows = [];
        for (const sp of rows) {
            const e = tally('' + sp.states, r0, r1);
            const a = tally('' + sp.states, 1, WHOLE_TO);
            // Identity over the ALIGNED residues of the exon, and coverage separately.
            // One number that mixed them would call an exon 5% conserved when what happened
            // is that 95% of it was never aligned, which is a different fact.
            const cov = e.n ? (e.aligned / e.n) : 0;
            const idOfAligned = e.aligned ? (e.identical / e.aligned) : 0;
            const simOfAligned = e.aligned ? ((e.identical + e.similar) / e.aligned) : 0;
            species_rows.push({
                symbol: sp.symbol || '', species: sp.species || '',
                species_common: sp.species_common || sp.species || '',
                // CARRIED THROUGH, NOT RE-DECIDED. py/bio/homologs.py holds the list of
                // species this editor has transcript indexes for, and a Load button offered
                // for a species outside it is a button that fails.
                loadable: (sp.loadable !== false),
                identity_gene: (sp.identity == null ? null : +sp.identity),
                exon_residues: e.n, exon_aligned: e.aligned, exon_identical: e.identical,
                exon_similar: e.similar, exon_unaligned: e.unaligned,
                coverage: cov, exon_identity: idOfAligned, exon_similarity: simOfAligned,
                // WORDS, NOT A BOOLEAN. "has the exon" is a claim this cannot make; what it
                // can say is how much of the exon the alignment placed in that species.
                verdict: (cov >= 0.8 ? 'has it' : (cov >= 0.3 ? 'partly aligned' : 'not aligned here')),
                whole_identity: a.aligned ? (a.identical / a.aligned) : 0
            });
            exI += e.identical; exS += e.similar; exA += e.aligned;
            alI += a.identical; alS += a.similar; alA += a.aligned;
        }
        species_rows.sort((x, y) => (y.coverage - x.coverage)
            || (y.exon_identity - x.exon_identity)
            || ('' + x.species_common).localeCompare('' + y.species_common));

        const exon = { residues: nRes, from: r0, to: r1,
            identity: exA ? (exI / exA) : 0, similarity: exA ? ((exI + exS) / exA) : 0,
            aligned: exA, of: nRes * species_rows.length };
        const whole = { residues: WHOLE_TO, identity: alA ? (alI / alA) : 0,
            similarity: alA ? ((alI + alS) / alA) : 0 };
        const delta = exon.identity - whole.identity;

        const have = species_rows.filter((x) => x.verdict === 'has it');
        const part = species_rows.filter((x) => x.verdict === 'partly aligned');
        const none = species_rows.filter((x) => x.verdict === 'not aligned here');

        const pct = (x) => ((Math.round((+x || 0) * 1000) / 10).toFixed(1) + '%');
        const name = (annotation && annotation.name) || 'this exon';
        const answer = name + ' is residues ' + r0 + '–' + r1 + ' ('
            + nRes.toLocaleString() + ' of ' + whole.residues.toLocaleString() + '), and across '
            + species_rows.length + ' ' + (kind === 'paralogues' ? 'paralogs' : 'species')
            + ' it is ' + pct(exon.identity) + ' identical where it aligns, against '
            + pct(whole.identity) + ' for the whole protein: '
            + (Math.abs(delta) < 0.02 ? 'about as conserved as the rest of the gene'
                : (delta > 0 ? (pct(delta) + ' MORE conserved than the rest of the gene')
                    : (pct(-delta) + ' LESS conserved than the rest of the gene'))) + '.';

        return { ok: true, gene: gene, kind: kind, species: species,
            exon_name: name, exon: exon, whole: whole, delta: delta,
            species_rows: species_rows, counts: { has: have.length, partial: part.length,
                absent: none.length, species: species_rows.length },
            protein_length: protein.length, data: r,
            answer: answer,
            note: 'Counted off Ensembl’s own pairwise protein alignments, one column per '
                + 'residue: a measurement, not a prediction. Identity is over the residues of '
                + 'this exon that aligned; coverage is how many of them aligned at all. '
                + 'Residues with nothing aligned mean the alignment did not place this exon in '
                + 'that species, which is evidence the exon is absent or too diverged to align '
                + 'and not proof of either.' };
    })();
}
