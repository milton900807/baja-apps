function (graph, track, opts) {

    // WHICH VARIANTS ON THIS TRACK END THE MESSAGE EARLY ENOUGH TO DESTROY IT, DRAWN AS PEAKS.
    //   const r = await exec('baja/bio/variants/nmd-variant-layer.js', graph, track);
    //   r.rows     one per variant: { snp, label, x, effect, rule, score, stop_codon, why }
    //   r.layer    the name of the polygon layer the peaks were drawn on
    //   opts       { snps, halfWidth, quiet, computeOnly }
    //
    // BajaNMD already answers this for an EXON: put it in or take it out, and where does the
    // stop land. A variant asks the same question one base at a time. Each one is written
    // into the spliced message, the message is translated from the track's own start codon,
    // and the place the ribosome now stops is put through the rules that decide whether a
    // stop is read as premature.
    //
    // THE HEIGHT OF A PEAK IS AN EFFICACY, NOT A PROBABILITY. The numbers are the leaves of
    // the NMDetective-B decision tree (Lindeboom et al., Nat Genet 2019): the mean fall in
    // transcript level measured for premature stops of each kind. 0.65 is a stop that
    // triggers decay in full; the others are the four ways a stop escapes it.
    //
    //   last exon                         no junction complex downstream to mark it premature
    //   last 50 nt of the exon before it  the ribosome clears the last junction complex
    //   under 150 nt from the start       translation reinitiates downstream
    //   exon longer than 407 nt           partial escape, for reasons still argued over
    //
    // A variant that leaves the stop where it was -- missense, synonymous, in-frame, a UTR or
    // a deep intron -- scores 0 and draws nothing, which is the answer and not a gap. One
    // that cannot be read here (a splice site, the start codon, an allele the track does not
    // agree with) is NAMED in the rows rather than quietly scored 0, because "no decay" and
    // "not evaluated" are different statements and a flat trace would say the first.
    //
    // EVERYTHING IS READ IN THE TRANSCRIPT'S OWN DIRECTION. A minus-strand gene held as the
    // plus-strand slice runs right to left and on the other strand; track-strand.js settles
    // both per base, and the alleles come through allelesInFrame so the base written into
    // the message is the one the track's own text agrees is there.

    const o = opts || {};
    // The leaves of the tree, in the order the tree asks its questions.
    const SCORE = { last_exon: 0.00, ejc_50: 0.20, start_proximal: 0.12, long_exon: 0.41, trigger: 0.65 };
    const START_NT = 150, LONG_EXON_NT = 407, EJC_NT = 50, SPLICE_NT = 2;
    const RULE_TEXT = {
        last_exon: 'stop in the last exon: escapes decay',
        ejc_50: 'stop in the last ' + EJC_NT + ' nt of the penultimate exon: mostly escapes',
        start_proximal: 'stop under ' + START_NT + ' nt from the start codon: mostly escapes',
        long_exon: 'stop in an exon longer than ' + LONG_EXON_NT + ' nt: partial decay',
        trigger: 'premature stop upstream of the last junction: triggers decay',
        single_exon: 'single-exon transcript: no junction, so no decay by this route',
        none: 'the stop codon is where it was'
    };
    const STOP = { TAA: 1, TAG: 1, TGA: 1 };
    const AA = {
        TTT: 'F', TTC: 'F', TTA: 'L', TTG: 'L', CTT: 'L', CTC: 'L', CTA: 'L', CTG: 'L',
        ATT: 'I', ATC: 'I', ATA: 'I', ATG: 'M', GTT: 'V', GTC: 'V', GTA: 'V', GTG: 'V',
        TCT: 'S', TCC: 'S', TCA: 'S', TCG: 'S', CCT: 'P', CCC: 'P', CCA: 'P', CCG: 'P',
        ACT: 'T', ACC: 'T', ACA: 'T', ACG: 'T', GCT: 'A', GCC: 'A', GCA: 'A', GCG: 'A',
        TAT: 'Y', TAC: 'Y', TAA: '*', TAG: '*', CAT: 'H', CAC: 'H', CAA: 'Q', CAG: 'Q',
        AAT: 'N', AAC: 'N', AAA: 'K', AAG: 'K', GAT: 'D', GAC: 'D', GAA: 'E', GAG: 'E',
        TGT: 'C', TGC: 'C', TGA: '*', TGG: 'W', CGT: 'R', CGC: 'R', CGA: 'R', CGG: 'R',
        AGT: 'S', AGC: 'S', AGA: 'R', AGG: 'R', GGT: 'G', GGC: 'G', GGA: 'G', GGG: 'G'
    };

    const firstStop = (seq, from) => {
        for (let i = from; i + 3 <= seq.length; i += 3) {
            if (STOP[seq.substr(i, 3)]) return i;
        }
        return -1;
    };

    // The tree itself, on a message whose exons are `lens` long and whose stop starts at
    // `stop`. Kept apart from the drawing so the rules can be checked without a canvas.
    const judge = (lens, cdsStart, stop) => {
        if (lens.length < 2) return { rule: 'single_exon', score: 0 };
        let e = 0, end = 0;
        for (; e < lens.length; e++) { end += lens[e]; if (stop < end) break; }
        if (e >= lens.length - 1) return { rule: 'last_exon', score: SCORE.last_exon, exon: lens.length };
        const out = { exon: e + 1, to_junction: end - stop, from_start: stop - cdsStart, exon_len: lens[e] };
        let rule = 'trigger';
        if (e === lens.length - 2 && (end - stop) <= EJC_NT) rule = 'ejc_50';
        else if ((stop - cdsStart) < START_NT) rule = 'start_proximal';
        else if (lens[e] > LONG_EXON_NT) rule = 'long_exon';
        out.rule = rule; out.score = SCORE[rule];
        return out;
    };

    return (async () => {
        const t = track;
        if (!t) return { ok: false, why: 'no track to read' };
        const all = ((o.snps && o.snps.length) ? o.snps : (t.snpindels || [])).filter(Boolean);
        if (!all.length) return { ok: false, why: (t.name || 'this track') + ' has no variants on it' };

        const S = await exec('baja/bio/track-strand.js');
        const gs = S.geneStrand(t), orient = S.orientation(t);
        const storedAt = (x) => {
            const i = Math.floor(x) - Math.floor(+t.xi);
            const b = (t.sequence || '')[i];
            return b ? b.toUpperCase() : 'N';
        };

        // ---- the exons, in the order the message is read -----------------------------------
        let exons = [];
        try {
            const raw = (t.getExons ? t.getExons() : (t.annotations || []).filter((a) => a && a.type === 'Exon')) || [];
            const seen = {};
            for (const a of raw) {
                const lo = Math.floor(Math.min(+a.xi, +a.xf)), hi = Math.floor(Math.max(+a.xi, +a.xf));
                if (!isFinite(lo) || !isFinite(hi) || seen[lo + ':' + hi]) continue;
                seen[lo + ':' + hi] = 1;
                exons.push({ lo: lo, hi: hi });
            }
        } catch (e) { exons = []; }
        exons.sort((a, b) => a.lo - b.lo);
        if (!exons.length) return { ok: false, why: (t.name || 'this track') + ' has no exons, so there is no message to read a stop in' };
        for (let i = 1; i < exons.length; i++) {
            if (exons[i].lo <= exons[i - 1].hi) {
                return { ok: false, why: 'the exons on ' + (t.name || 'this track') + ' overlap one another, which '
                    + 'is more than one transcript; decay is a property of one' };
            }
        }
        if (gs < 0) exons.reverse();

        const parts = [], xs = [], lens = [];
        for (const e of exons) {
            lens.push(e.hi - e.lo + 1);
            if (gs < 0) { for (let x = e.hi; x >= e.lo; x--) { parts.push(S.codingBaseAt(t, x, orient) || 'N'); xs.push(x); } }
            else { for (let x = e.lo; x <= e.hi; x++) { parts.push(S.codingBaseAt(t, x, orient) || 'N'); xs.push(x); } }
        }
        const mrna = parts.join('');
        const offOf = new Map();
        for (let i = 0; i < xs.length; i++) offOf.set(xs[i], i);

        // ---- where translation starts: the track's own frame, checked against the message --
        let cdsi = null;
        try { cdsi = t.orf && t.orf.cdsi; } catch (e) { cdsi = null; }
        if (!cdsi || !cdsi.length) {
            try { if (t.generateORF) t.generateORF(); } catch (e) { }
            try { cdsi = t.orf && t.orf.cdsi; } catch (e) { cdsi = null; }
        }
        if (!cdsi || !cdsi.length) return { ok: false, why: (t.name || 'this track') + ' has no reading frame' };
        let cdsStart = -1;
        for (const c of cdsi) {
            if (!c || +c.codon_index !== 0) continue;
            const off = offOf.get(Math.round(+c.index));
            if (off != null && (cdsStart < 0 || off < cdsStart)) cdsStart = off;
        }
        if (cdsStart < 0 || mrna.substr(cdsStart, 3) !== 'ATG') {
            // NOT GUESSED. A frame that does not open on ATG in the spliced message is a
            // frame read on the wrong strand or against other exons, and every stop found
            // from it would be an invention.
            return { ok: false, why: 'the reading frame on ' + (t.name || 'this track') + ' does not open on '
                + 'ATG in its spliced message' + (cdsStart >= 0 ? (' (it reads ' + mrna.substr(cdsStart, 3) + ')') : '')
                + ', so a stop cannot be placed' };
        }
        const wtStop = firstStop(mrna, cdsStart);
        if (wtStop < 0) return { ok: false, why: 'no stop codon in frame on ' + (t.name || 'this track') };

        const toMessage = (s) => {
            const c = (gs < 0 && orient === 'plus') ? S.complement(s) : ('' + s).toUpperCase();
            return gs < 0 ? c.split('').reverse().join('') : c;
        };
        const labelOf = (v) => {
            const r = ('' + (v.reference || '')).toUpperCase(), a = ('' + (v.alternate || '')).toUpperCase();
            return (v.id ? (v.id + ' ') : '') + 'g.' + Math.round(+v.xi) + ((r && a) ? (' ' + r + '>' + a) : '');
        };

        // ---- each variant, written into the message ----------------------------------------
        const rows = [];
        for (const v of all) {
            const vx = Math.round(+v.xi);
            const row = { snp: v, label: labelOf(v), x: vx, score: null, rule: null, effect: null, why: null };
            rows.push(row);
            if (!isFinite(vx)) { row.why = 'it has no position'; continue; }
            if (('' + v.type) === 'AA') { row.why = 'a residue change with no base behind it'; continue; }

            let fr = null;
            try { fr = S.allelesInFrame(v, t, orient, (k) => storedAt(vx + k)); } catch (e) { fr = null; }
            if (!fr || fr.source === 'none' || !fr.ref) { row.why = 'its alleles could not be read'; continue; }
            if (fr.carries === 'alt') { row.why = 'the track already carries this allele, so there is no change to read'; continue; }
            if (!fr.checked) {
                row.why = 'the track reads ' + (fr.track_reads || '?') + ' where the variant\'s reference is ' + fr.ref
                    + ', on either strand';
                continue;
            }
            const refLen = fr.ref.length;
            const spanLo = vx, spanHi = vx + refLen - 1;
            const offs = [];
            for (let x = spanLo; x <= spanHi; x++) { const f = offOf.get(x); if (f != null) offs.push(f); }

            if (!offs.length) {
                let d = Infinity;
                for (const e of exons) {
                    d = Math.min(d, spanHi < e.lo ? (e.lo - spanHi) : (spanLo > e.hi ? (spanLo - e.hi) : 0));
                }
                const lo = Math.min(...xs), hi = Math.max(...xs);
                if (d <= SPLICE_NT && spanHi > lo && spanLo < hi) {
                    row.effect = 'splice site';
                    row.why = 'it changes a splice site; what the transcript becomes is a splicing question';
                } else {
                    row.effect = (spanHi < lo || spanLo > hi) ? 'outside the transcript' : 'intronic';
                    row.rule = 'none'; row.score = 0;
                }
                continue;
            }
            const start = Math.min(...offs);
            if (offs.length < refLen || (Math.max(...offs) - start) !== refLen - 1) {
                row.effect = 'exon boundary';
                row.why = 'it runs across an exon boundary; what the transcript becomes is a splicing question';
                continue;
            }
            const refM = toMessage(fr.ref), altM = toMessage(fr.alt);
            if (mrna.substr(start, refLen) !== refM) { row.why = 'its reference does not match the spliced message'; continue; }
            const end = start + refLen, delta = altM.length - refLen;

            if (end <= cdsStart) { row.effect = '5′ UTR'; row.rule = 'none'; row.score = 0; continue; }
            if (start >= wtStop + 3) { row.effect = '3′ UTR'; row.rule = 'none'; row.score = 0; continue; }
            if (start < cdsStart + 3) {
                row.effect = 'start codon';
                row.why = 'it changes the start codon; where translation begins instead is not read here';
                continue;
            }

            const mut = mrna.slice(0, start) + altM + mrna.slice(end);
            const stopM = firstStop(mut, cdsStart);
            if (stopM < 0) {
                row.effect = 'no stop';
                row.why = 'no stop codon is left in frame; non-stop decay is a different pathway';
                continue;
            }
            // Where that stop sits on the reference message, so "earlier" means earlier.
            const stopRef = (stopM >= start + altM.length) ? (stopM - delta) : stopM;
            row.stop_codon = Math.floor((stopM - cdsStart) / 3) + 1;

            if (stopRef === wtStop) {
                // The stop is where it was. Say what the change is instead.
                if (delta !== 0) row.effect = 'in-frame ' + (delta > 0 ? 'insertion' : 'deletion');
                else {
                    let same = true;
                    const c0 = start - ((start - cdsStart) % 3);
                    for (let i = c0; i < end; i += 3) {
                        if (AA[mrna.substr(i, 3)] !== AA[mut.substr(i, 3)]) { same = false; break; }
                    }
                    row.effect = same ? 'synonymous' : 'missense';
                }
                row.rule = 'none'; row.score = 0;
                continue;
            }

            const lensM = lens.slice();
            { let acc = 0; for (let i = 0; i < lensM.length; i++) { acc += lens[i]; if (start < acc) { lensM[i] += delta; break; } } }
            const j = judge(lensM, cdsStart, stopM);
            row.rule = j.rule; row.score = j.score;
            row.exon = j.exon; row.to_junction = j.to_junction; row.from_start = j.from_start;
            const early = stopRef < wtStop;
            row.effect = (delta % 3 !== 0)
                ? ('frameshift' + (early ? '' : ', reading past the normal stop'))
                : (early ? (delta === 0 ? 'nonsense' : 'in-frame change that makes a stop') : 'stop lost');
        }

        const scored = rows.filter((r) => r.score != null);
        const hits = scored.filter((r) => r.score > 0);
        const unread = rows.filter((r) => r.score == null);
        const summary = hits.length
            ? (hits.length + ' of ' + rows.length + ' variant' + (rows.length === 1 ? '' : 's') + ' on '
                + (t.name || 'the track') + ' put a stop where decay is predicted'
                + (unread.length ? ('; ' + unread.length + ' could not be read') : '') + '.')
            : ('None of the ' + rows.length + ' variant' + (rows.length === 1 ? '' : 's') + ' on '
                + (t.name || 'the track') + ' is predicted to trigger decay'
                + (unread.length ? (' (' + unread.length + ' could not be read)') : '') + '.');
        const result = { ok: true, rows: rows, scored: scored.length, triggering: hits.length,
            unread: unread.length, answer: summary, scores: SCORE };
        if (o.computeOnly) return result;

        // ---- the peaks ---------------------------------------------------------------------
        // ONE TRIANGLE PER VARIANT, APEX ON THE VARIANT. A peak one base wide is a hairline
        // at gene scale and vanishes, so each is given a base of a few hundred-ths of the
        // track. Where two stand closer than that the trace is the HIGHER of the two at
        // every x, worked out here: sorting the corners of overlapping triangles by x, which
        // is all the layer does with its points, would join them into a saw that touches
        // zero between two variants that never do.
        const lo = Math.min(+t.xi, +t.xf), hi = Math.max(+t.xi, +t.xf);
        const w = Math.max(1, +o.halfWidth || Math.round((hi - lo) / 400));
        const best = new Map();
        for (const r of hits) { if (!(best.get(r.x) >= r.score)) best.set(r.x, r.score); }
        const peaks = Array.from(best, ([x, s]) => ({ x: x, s: s })).sort((a, b) => a.x - b.x);
        const env = (x) => {
            let y = 0;
            for (const p of peaks) {
                if (p.x < x - w) continue;
                if (p.x > x + w) break;
                y = Math.max(y, p.s * (1 - Math.abs(x - p.x) / w));
            }
            return y;
        };
        const cand = [];
        for (let i = 0; i < peaks.length; i++) {
            const p = peaks[i];
            cand.push(p.x - w, p.x, p.x + w);
            for (let k = i + 1; k < peaks.length && peaks[k].x - p.x < 2 * w; k++) {
                const q = peaks[k];
                // falling side of p meets rising side of q
                cand.push((w * (p.s - q.s) + p.s * p.x + q.s * q.x) / (p.s + q.s));
            }
        }
        const pts = Array.from(new Set(cand.filter((x) => isFinite(x)).map((x) => Math.min(hi, Math.max(lo, x)))))
            .sort((a, b) => a - b).map((x) => ({ x: x, y: env(x) }));

        const TrackLayer = await exec('baja/bio/track-layer.js');
        const name = (t.name || 'track') + '_NMD';
        try {
            const keep = (t.track_layers || []).filter((l) => !l || l.name !== name);
            if (keep.length !== (t.track_layers || []).length) {
                try { if (t.noteLayerRemoved) {
                    for (const l of (t.track_layers || [])) { if (l && l.name === name) t.noteLayerRemoved(l); }
                } } catch (e) { }
                t.track_layers = keep;
            }
        } catch (e) { }

        const layer = new TrackLayer(name, lo, 0, hi, 1);
        layer.data_type = 'NMD_VARIANTS';
        try { layer.polygon_type = 'fill'; } catch (e) { }
        try { layer.fillstyle = 'rgba(190,60,45,0.55)'; layer.color = 'rgba(190,60,45,0.85)'; } catch (e) { }
        layer.addPolygonPoint(lo, 0);
        for (const p of pts) layer.addPolygonPoint(p.x, p.y);
        layer.addPolygonPoint(hi, 0);
        try { layer.sortPolygonPoints(); } catch (e) { }

        const fmt = (s) => (+s).toFixed(2);
        const order = rows.slice().sort((a, b) => ((b.score == null ? -1 : b.score) - (a.score == null ? -1 : a.score)) || (a.x - b.x));
        const CAP = 60;
        const help = { title: 'Predicted NMD for the variants on ' + (t.name || 'this track'), rows: [['answer', summary]], note:
            'Each variant is written into the spliced message and translated from the track’s start codon; the '
            + 'stop it produces is scored with the NMDetective-B decision tree (Lindeboom et al. 2019). The score is '
            + 'the mean fall in transcript level for stops of that kind, 0 to ' + fmt(SCORE.trigger) + ', not a '
            + 'probability. Splicing changes are not modelled, so a variant that moves a splice site is listed as '
            + 'not read rather than scored.' };
        for (const r of order.slice(0, CAP)) {
            help.rows.push([r.label, (r.score == null)
                ? ('not read: ' + (r.why || 'unknown'))
                : (fmt(r.score) + ' · ' + (r.effect || '') + (r.rule && r.rule !== 'none'
                    ? (' · stop at codon ' + r.stop_codon + ' · ' + RULE_TEXT[r.rule])
                    : (' · ' + RULE_TEXT.none)))]);
        }
        if (order.length > CAP) help.rows.push(['and', (order.length - CAP) + ' more, all scoring at or below the last one shown.']);
        layer.decor = {
            axis: { ticks: [0, SCORE.ejc_50, SCORE.long_exon, SCORE.trigger],
                labels: ['0', fmt(SCORE.ejc_50), fmt(SCORE.long_exon), fmt(SCORE.trigger)], title: 'NMD efficacy' },
            callout: { text: 'NMD: ' + hits.length + ' of ' + rows.length + ' variant' + (rows.length === 1 ? '' : 's')
                + ' predicted to trigger decay', x0: lo, x1: hi, color: 'rgba(190,60,45,0.95)' },
            help: help
        };
        try { t.addLayer(layer); } catch (e) { t.track_layers = (t.track_layers || []).concat([layer]); }
        try { if (graph && graph.wake) graph.wake(); } catch (e) { }
        if (!o.quiet) {
            try { await exec('baja/bio/decor-help.js', layer, graph); }
            catch (e) { try { graph.setResultMessage(summary); } catch (e2) { } }
        }
        result.layer = name; result.points = pts; result.halfWidth = w;
        return result;
    })();
}
