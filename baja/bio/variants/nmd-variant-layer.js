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
    // THE HEIGHT OF A PEAK IS A MEASURED QUANTITY, PREDICTED: NMD efficiency as a fraction of
    // full decay, 0 to 1. It comes from BajaNMD-variant (nmd-variant-model.js), three small
    // models fitted to reporter experiments that walked a stop codon through each of the
    // ways a premature stop escapes, and read how much RNA was left:
    //
    //   start-proximal     how far from the start codon, and the sequence around the stop
    //   penultimate exon   how far from the last exon junction
    //   long exon          how far from the next junction, and how long the exon is
    //
    // LEARNED CURVES WHERE THE RULES HAD STEPS. The decision tree this replaced gave every
    // stop under 150 nt from the start one number and every stop past it another. Measured,
    // escape fades over about 150 nt rather than ending at a line, and a stop 3 kb from the
    // next junction decays far less than one 300 nt from it in the same exon.
    //
    // ONE THING IS STILL A RULE: a stop in the LAST EXON scores 0, because no experiment in
    // the training data puts one there. And where two models apply their fractions are
    // multiplied, which is an assumption. The rule tree's own verdict is kept on every row
    // (rule, rule_score) so the two can be read side by side, and it is what is drawn if
    // the model cannot be loaded.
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

    // ---- the model, evaluated exactly as py/bajanmd-lib/bajanmd/variant/predict.py does ----
    const ATG_CAP = 150;
    const contextOf = (seq, stop) => {
        const f = {};
        const kind = ({ TAA: 'UAA', TAG: 'UAG', TGA: 'UGA' })[seq.substr(stop, 3)] || '';
        for (const k of ['UAA', 'UAG', 'UGA']) f['stop_' + k] = (kind === k) ? 1 : 0;
        const p4 = seq.substr(stop + 3, 1);
        for (const b of 'ACGT') f['plus4_' + b] = (p4 === b) ? 1 : 0;
        const aa = (stop >= 3) ? (AA[seq.substr(stop - 3, 3)] || '') : '';
        for (const a1 of 'ACDEFGHIKLMNPQRSTVWY') f['m1_' + a1] = (aa === a1) ? 1 : 0;
        const j = seq.indexOf('ATG', stop + 3);
        if (j < 0 || j - stop > ATG_CAP) { f.next_atg = ATG_CAP; f.next_kozak = 0; }
        else {
            f.next_atg = j - stop;
            f.next_kozak = ((seq[j - 3] === 'A' || seq[j - 3] === 'G') ? 1 : 0) + ((seq[j + 3] === 'G') ? 1 : 0);
        }
        return f;
    };
    const regimeOf = (M, name, feats) => {
        const r = M.regimes[name];
        let y = r.base;
        for (const f of Object.keys(r.features)) {
            const tv = r.features[f], x = feats[f];
            if (x == null) { y += (r.neutral && r.neutral[f]) || 0; continue; }
            let i = 0;
            while (i < tv.t.length && tv.t[i] < x) i++;      // first threshold at or above x
            y += tv.v[i];
        }
        return Math.min(1, Math.max(0, y));
    };
    const predictWith = (M, q) => {
        const parts = {};
        if (q.n_exons < 2) return { efficiency: 0, regime: 'single_exon', parts: parts };
        if (q.exon_index >= q.n_exons - 1) return { efficiency: 0, regime: 'last_exon', parts: parts };
        let ctx = (q.seq != null && q.stop != null) ? contextOf(q.seq, q.stop) : {};
        if (q.stop_type && !Object.keys(ctx).length) {
            ctx = {}; for (const k of ['UAA', 'UAG', 'UGA']) ctx['stop_' + k] = (k === q.stop_type) ? 1 : 0;
        }
        const R = M.regimes;
        if (q.dist_start <= R.start_proximal.range.dist_start[1]) {
            parts.start_proximal = regimeOf(M, 'start_proximal', Object.assign({}, ctx, { dist_start: q.dist_start }));
        }
        if (q.exon_index === q.n_exons - 2 && q.to_end <= R.penultimate_exon.range.dist_junction[1]) {
            parts.penultimate_exon = regimeOf(M, 'penultimate_exon', Object.assign({}, ctx, { dist_junction: q.to_end }));
        }
        if (q.to_end > R.long_exon.range.to_end[0] - 1) {
            parts.long_exon = regimeOf(M, 'long_exon', Object.assign({}, ctx, { to_end: q.to_end, exon_len: q.exon_len }));
        }
        let e = 1, lead = 'trigger', low = 0.9;
        for (const k of Object.keys(parts)) { e *= parts[k]; if (parts[k] < low) { low = parts[k]; lead = k; } }
        return { efficiency: Math.round(e * 1e4) / 1e4, regime: lead, parts: parts };
    };
    const REGIME_TEXT = {
        trigger: 'nothing lets it escape: full decay',
        start_proximal: 'close to the start codon, where translation can begin again',
        penultimate_exon: 'close to the last exon junction',
        long_exon: 'far from the next exon junction',
        last_exon: 'in the last exon: escapes decay (a rule, not learned)',
        single_exon: 'single-exon transcript: no junction, so no decay by this route'
    };

    return (async () => {
        const t = track;
        if (!t) return { ok: false, why: 'no track to read' };
        const all = ((o.snps && o.snps.length) ? o.snps : (t.snpindels || [])).filter(Boolean);
        if (!all.length) return { ok: false, why: (t.name || 'this track') + ' has no variants on it' };

        const S = await exec('baja/bio/track-strand.js');
        // The rule tree is the fallback, so a missing model costs accuracy and not the answer.
        let M = null;
        if (o.method !== 'rules') {
            try { M = await exec('baja/bio/variants/nmd-variant-model.js'); } catch (e) { M = null; }
            if (!M || !M.regimes || !M.regimes.start_proximal) M = null;
        }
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
            row.rule = j.rule; row.rule_score = j.score;
            row.exon = j.exon; row.to_junction = j.to_junction; row.from_start = j.from_start;
            if (M) {
                let ei = 0, endOf = 0;
                for (; ei < lensM.length; ei++) { endOf += lensM[ei]; if (stopM < endOf) break; }
                const pr = predictWith(M, { n_exons: lensM.length, exon_index: ei, exon_len: lensM[Math.min(ei, lensM.length - 1)],
                    to_end: endOf - stopM, dist_start: stopM - cdsStart, seq: mut, stop: stopM });
                row.score = pr.efficiency; row.regime = pr.regime; row.parts = pr.parts;
            } else {
                // the tree's leaf as a fraction of its own triggering leaf, so both are 0 to 1
                row.score = Math.round((j.score / SCORE.trigger) * 1e4) / 1e4; row.regime = null;
            }
            const early = stopRef < wtStop;
            row.effect = (delta % 3 !== 0)
                ? ('frameshift' + (early ? '' : ', reading past the normal stop'))
                : (early ? (delta === 0 ? 'nonsense' : 'in-frame change that makes a stop') : 'stop lost');
        }

        const scored = rows.filter((r) => r.score != null);
        // A peak for anything that decays at all; "triggers decay" is kept for half or more.
        const hits = scored.filter((r) => r.score > 0.02);
        const strong = scored.filter((r) => r.score >= 0.5);
        const unread = rows.filter((r) => r.score == null);
        const nV = rows.length + ' variant' + (rows.length === 1 ? '' : 's');
        const summary = (strong.length
            ? (strong.length + ' of ' + nV + ' on ' + (t.name || 'the track') + ' put a stop where at least half '
                + 'of full decay is predicted')
            : ('None of the ' + nV + ' on ' + (t.name || 'the track') + ' is predicted to reach half of full decay'))
            + ((hits.length > strong.length) ? ('; ' + (hits.length - strong.length) + ' more decay in part') : '')
            + (unread.length ? ('; ' + unread.length + ' could not be read') : '') + '.'
            + (M ? '' : ' Scored with the rule tree: the trained model could not be loaded.');
        const result = { ok: true, rows: rows, scored: scored.length, triggering: strong.length,
            partial: hits.length - strong.length, unread: unread.length, answer: summary, scores: SCORE,
            method: M ? (M.name + ' ' + M.version) : 'rule tree',
            predict: M ? ((q) => predictWith(M, q)) : null };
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
        const V = (M && M.validation) || {};
        const held = (k) => (V[k] && V[k].model) ? ('R\u00b2 ' + V[k].model.r2 + ' on ' + V[k].held_out) : 'not reported';
        const help = { title: 'Predicted NMD for the variants on ' + (t.name || 'this track'), rows: [['answer', summary]], note: M
            ? ('Each variant is written into the spliced message and translated from the track\u2019s start codon. The '
                + 'stop it makes is scored by ' + M.name + ' ' + M.version + ', fitted to reporter experiments that moved a '
                + 'stop codon through each way a premature stop escapes decay (Veiner et al. 2026). The score is NMD '
                + 'efficiency as a fraction of full decay, 0 to 1. Held out: start-proximal ' + held('start_proximal')
                + '; penultimate exon ' + held('penultimate_exon') + '; long exon ' + held('long_exon') + '. A stop in the '
                + 'last exon scores 0 by rule. Splicing changes are not modelled, so a variant that moves a splice site '
                + 'is listed as not read rather than scored.')
            : ('The trained model could not be loaded, so each stop is scored with the NMDetective-B decision tree '
                + '(Lindeboom et al. 2019), shown as a fraction of its triggering value. Splicing changes are not modelled.') };
        for (const r of order.slice(0, CAP)) {
            let said;
            if (r.score == null) said = 'not read: ' + (r.why || 'unknown');
            else if (!r.rule || r.rule === 'none') said = fmt(r.score) + ' \u00b7 ' + (r.effect || '') + ' \u00b7 ' + RULE_TEXT.none;
            else {
                const partsSaid = r.parts ? Object.keys(r.parts).map((k) => k.replace(/_/g, ' ') + ' ' + fmt(r.parts[k])).join(', ') : '';
                said = fmt(r.score) + ' \u00b7 ' + (r.effect || '') + ' \u00b7 stop at codon ' + r.stop_codon + ' \u00b7 '
                    + (M ? (REGIME_TEXT[r.regime] || '') : RULE_TEXT[r.rule])
                    + (partsSaid ? (' (' + partsSaid + ')') : '')
                    + (M ? (' \u00b7 rule tree: ' + fmt(r.rule_score / SCORE.trigger)) : '');
            }
            help.rows.push([r.label, said]);
        }
        if (order.length > CAP) help.rows.push(['and', (order.length - CAP) + ' more, all scoring at or below the last one shown.']);
        layer.decor = {
            axis: { ticks: [0, 0.5, 1], labels: ['0', '0.5', '1'], title: 'NMD efficiency' },
            callout: { text: 'NMD: ' + strong.length + ' of ' + nV + ' at half of full decay or more'
                + ((hits.length > strong.length) ? (', ' + (hits.length - strong.length) + ' in part') : '')
                + (M ? '' : ' (rule tree)'), x0: lo, x1: hi, color: 'rgba(190,60,45,0.95)' },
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
