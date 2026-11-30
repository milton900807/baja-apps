function (track, exon, opts) {

    // REMOVE THE DONOR AND THE EXON RUNS ON INTO THE NEXT ONE.
    //   const r = await exec('baja/bio/splicing/donor-merge.js', track, exon)
    //
    // The 5' splice site is the GT at the very start of the intron, immediately 3' of the
    // exon's last base. Take it out -- with an oligo over it, or a mutation -- and the
    // intron that followed it is no longer removed: the exon, that intron and the next exon
    // become one continuous stretch of mRNA. That is intron retention, and the shape of it
    // is a fused exon.
    //
    // RETENTION IS ONE OUTCOME OF THREE, AND THIS MODELS ONE OF THEM. A destroyed donor can
    // also send the spliceosome to a cryptic donor further along, or make the exon skip
    // altogether, and which of the three a given site does is not something sequence settles
    // on its own. So this says what retention WOULD do and says that it is retention it is
    // describing. Predict effect of removing on the same menu is the skipping arm of the
    // same question, and baja/bio/splicing/acceptor-competition.js scores the rival sites.
    //
    // THE WHOLE INTRON COMES WITH IT. The fused exon is not the two exons joined: it is the
    // two exons AND the intron between them, so its length is the intron's length plus both
    // exons', and whether the reading frame survives turns on that total. An intron is
    // rarely a multiple of three, which is why this nearly always frameshifts -- and why a
    // premature stop usually follows within the retained intron itself.
    //
    // ONE TRANSLATOR FOR EVERY EXON EDIT. The protein consequence comes from
    // baja/bio/orfs/exon-removal-impact.js in raw mode, which hands back the same walk and
    // the same NMD rules that exon removal and AG scanning use. A second translator here
    // would be a second answer to what a frameshift is.
    //
    // Read-only. apply-donor-merge.js makes the change.
    //
    // Resolves:
    //   { ok, reason?, plus, exonNo, nextName,
    //     donor: { gt: [p1, p2], reads, intact },
    //     intron: { lo, hi, length },
    //     fused: { xi, xf, length },
    //     frame: { shift, inFrame },
    //     before, after, outcome, nmd, headline, lines[] }

    return (async () => {
        const O = opts || {};
        const no = (why) => ({ ok: false, reason: why });
        if (!track) return no('There is no track.');
        if (!exon) return no('There is no exon.');

        // THE MACHINERY, NOT THE REMOVAL NARRATIVE. raw gives the translator, the NMD rules,
        // the strand, the base reader and the exon list, so this file tells its own story
        // over exactly the same arithmetic.
        let raw = null;
        try { raw = await exec('baja/bio/orfs/exon-removal-impact.js', track, exon, { raw: true }); }
        catch (e) { raw = null; }
        if (!raw || !raw.ok) {
            return no((raw && raw.reason)
                || ((track.name || 'This track') + ' has no start codon to translate from, so '
                    + 'what a retained intron would do to the protein cannot be worked out.'));
        }
        const plus = !!raw.plus;
        const baseAt = raw.baseAt;
        const translate = raw.translate;
        const nmdOf = raw.nmdOf;

        const all = (raw.exons || []).filter((e) => e && isFinite(+e.xi) && isFinite(+e.xf));
        if (all.length < 2) {
            return no((track.name || 'This track') + ' has fewer than two exons, so there is '
                + 'no intron to retain.');
        }
        // Transcript order, which is descending genomic order on a minus-strand gene.
        const ordered = all.slice().sort((a, b) => plus
            ? (Math.min(+a.xi, +a.xf) - Math.min(+b.xi, +b.xf))
            : (Math.max(+b.xi, +b.xf) - Math.max(+a.xi, +a.xf)));
        const idx = ordered.indexOf(exon);
        if (idx < 0) return no('That exon is not one of this track’s exons.');
        if (idx === ordered.length - 1) {
            return no('This is the last exon, so it has no donor to remove: its 3′ end is '
                + 'the end of the transcript, not a splice site. Removing a donor applies to '
                + 'an exon with another one after it.');
        }
        const next = ordered[idx + 1];
        const exonNo = idx + 1;

        const eLo = Math.min(+exon.xi, +exon.xf), eHi = Math.max(+exon.xi, +exon.xf);
        const nLo = Math.min(+next.xi, +next.xf), nHi = Math.max(+next.xi, +next.xf);
        const exonEnd = plus ? eHi : eLo;        // 3' end in transcript order: the donor side
        const nextEnd = plus ? nHi : nLo;        // the fused exon's new 3' end

        // ---- the donor itself ------------------------------------------------------------
        // The first two intronic bases, 3' of the exon's last base, read as the transcript
        // reads them. baseAt complements on a minus-strand gene, so GT is GT either way.
        const step = plus ? 1 : -1;
        const gP = exonEnd + step, tP = exonEnd + 2 * step;
        let reads = '??';
        try { reads = ((baseAt(gP) || '?') + (baseAt(tP) || '?')).toUpperCase(); } catch (e) { reads = '??'; }
        const intact = (reads === 'GT' || reads === 'GU');

        const intronLo = plus ? (eHi + 1) : (nHi + 1);
        const intronHi = plus ? (nLo - 1) : (eLo - 1);
        const intronLen = Math.max(0, intronHi - intronLo + 1);
        if (intronLen <= 0) {
            return no((exon.name || 'This exon') + ' and ' + (next.name || 'the next exon')
                + ' are adjacent with no intron between them, so there is nothing to retain.');
        }

        // ---- the fused exon ---------------------------------------------------------------
        // The two exons AND the intron: one continuous stretch from this exon's 5' end to
        // the next exon's 3' end.
        const fLo = Math.min(eLo, eHi, nLo, nHi), fHi = Math.max(eLo, eHi, nLo, nHi);
        const fused = { xi: fLo, xf: fHi, length: fHi - fLo + 1 };

        // ---- what the protein does --------------------------------------------------------
        const others = all.filter((e) => e !== exon && e !== next);
        const before = translate(all);
        const after = translate(others.concat([fused]));
        const beforeN = (before && before.protein) ? before.protein.length : 0;
        const afterN = (after && after.protein) ? after.protein.length : 0;
        const call = nmdOf(after);

        // The retained intron is what is inserted into the message, so the frame question is
        // the intron's length alone: the exons either side are unchanged.
        const inFrame = (intronLen % 3) === 0;

        const nm = (n) => (+n || 0).toLocaleString();
        const lines = [];
        lines.push((exon.name || 'This exon') + ' would run on into '
            + (next.name || 'the next exon') + ': ' + nm(eHi - eLo + 1) + ' nt + '
            + nm(intronLen) + ' nt of retained intron + ' + nm(nHi - nLo + 1)
            + ' nt = one exon of ' + nm(fused.length) + ' nt.');
        lines.push('The retained intron is ' + nm(intronLen) + ' nt, '
            + (inFrame ? 'a multiple of three, so the reading frame survives it'
                : 'not a multiple of three, so it shifts the reading frame') + '.');
        if (!intact) {
            lines.push('The two bases after this exon read ' + reads + ' rather than GT, so its '
                + 'annotated donor is not an intact GT on the sequence loaded. The merge below '
                + 'is still what retention of this intron would give.');
        }
        if (before && after) {
            lines.push('Protein: ' + nm(beforeN) + ' aa → ' + nm(afterN) + ' aa'
                + ((after && !after.stop) ? ', with no stop codon reached before the end of the '
                    + 'transcript' : '') + '.');
        }
        // WHERE THE STOP LANDS IS THE POINT. A retained intron usually carries one of its own
        // within a few dozen codons, and that is what decides NMD rather than the fusion.
        const stopEx = (after && after.stop) ? after.exonOfIdx(after.stopIdx) : null;
        const stopInIntron = !!(stopEx && stopEx === fused && after && after.stop
            && Math.min.apply(null, after.stop) >= intronLo
            && Math.max.apply(null, after.stop) <= intronHi);
        if (stopInIntron) {
            lines.push('The first stop codon falls inside the retained intron itself, which is '
                + 'the usual outcome: an intron is not under selection to stay open.');
        }

        let outcome = 'fused';
        if (!after || !after.protein) outcome = 'no-protein';
        else if (afterN === beforeN && inFrame) outcome = 'unchanged-length';
        const nmdWord = {
            'nmd': 'PTC → NMD predicted',
            'nmd-maybe-escape': 'PTC → NMD likely, may be incomplete',
            'nonstop': 'No stop → non-stop decay',
            'escapes': 'Escapes NMD → protein expected',
            'none': 'No translation to judge'
        }[call.call] || 'See notes';
        lines.push(nmdWord + (call.dist != null && call.dist >= 0
            ? (' (stop ' + nm(call.dist) + ' nt upstream of the last junction)') : '') + '.');

        const headline = (exon.name || 'This exon') + ' + ' + nm(intronLen) + ' nt intron + '
            + (next.name || 'next exon') + ' = ' + nm(fused.length) + ' nt, '
            + (inFrame ? 'in frame' : 'frameshift') + ', protein ' + nm(beforeN) + ' → '
            + nm(afterN) + ' aa.';

        return {
            ok: true, plus: plus, exonNo: exonNo,
            exonName: exon.name || null, nextName: next.name || null, next: next,
            donor: { gt: [gP, tP], reads: reads, intact: intact },
            intron: { lo: intronLo, hi: intronHi, length: intronLen },
            fused: fused, frame: { shift: intronLen % 3, inFrame: inFrame },
            before: { length: beforeN }, after: { length: afterN },
            outcome: outcome, nmd: call.call, nmdWord: nmdWord,
            headline: headline, lines: lines,
            note: 'Removing a donor does not have to give retention: the spliceosome can also '
                + 'take a cryptic donor further along, or skip the exon. This is the retention '
                + 'arm, worked out from the sequence; which arm a real site takes is not '
                + 'settled by sequence alone. Translation is from the annotated start codon to '
                + 'the first in-frame stop over the exons as they would then be, with the same '
                + 'NMD rules the other exon edits use. A prediction, not a measurement.'
        };
    })();
}
