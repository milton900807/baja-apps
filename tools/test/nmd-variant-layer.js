// WHICH VARIANTS ON A TRACK TRIGGER DECAY, AND HOW TALL THEIR PEAKS ARE.
//
//     node tools/test/nmd-variant-layer.js
//
// A five-exon message built so that every leaf of the decision tree has a stop that lands
// on it, read once on the plus strand and once as a minus-strand gene held as the
// plus-strand slice. The second reading is the one that goes wrong quietly: the same
// variants must score the same when the transcript runs right to left on the other strand.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { }, getContext: () => ({}) }) };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
// Most modules are an expression (an anonymous function); track-layer.js is a statement body
// that returns a CLASS, which must be handed back rather than called.
const load = async (p, ...a) => {
    const src = fs.readFileSync(p, 'utf8');
    try {
        const f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {});
        return (typeof f === 'function') ? f(...a) : f;
    } catch (e) {
        if (!/Unexpected token/.test('' + (e && e.message))) throw e;
        return await new AF('exec', 'args', core + '\n' + src)(load, {});
    }
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const COMP = { A: 'T', C: 'G', G: 'C', T: 'A' };
const rc = (s) => s.split('').reverse().map((b) => COMP[b]).join('');
const rep = (s, n) => new Array(n + 1).join(s);

// ---- the message -------------------------------------------------------------------------
// GCA has no stop in any frame, so the only stops are the ones written in on purpose.
//   exon 1   12 nt 5' UTR, then ATG + 79 codons          (252 nt)
//   exon 2   150 codons, 450 nt: a LONG exon
//   exon 3   50 codons, with CTGAGC at codon 20-21: TGA one base out of frame
//   exon 4   50 codons, the penultimate exon
//   exon 5   19 codons + TAA, then 30 nt 3' UTR
const e1 = rep('C', 12) + 'ATG' + rep('GCA', 79);
const e2 = rep('GCA', 150);
const e3 = rep('GCA', 19) + 'CTGAGC' + rep('GCA', 29);
const e4 = rep('GCA', 50);
const e5 = rep('GCA', 19) + 'TAA' + rep('C', 30);
const EXONS = [e1, e2, e3, e4, e5];
const intron = 'GT' + rep('C', 96) + 'AG';
const XI = 1000;

// A plus-strand track: the message with its introns, laid out left to right.
const plusTrack = () => {
    let seq = '', x = XI;
    const ann = [], cdsi = [], at = [];
    EXONS.forEach((e, i) => {
        ann.push({ type: 'Exon', xi: x, xf: x + e.length - 1, strand: '+' });
        for (let k = 0; k < e.length; k++) at.push(x + k);
        seq += e; x += e.length;
        if (i < EXONS.length - 1) { seq += intron; x += intron.length; }
    });
    const m = EXONS.join(''), s0 = m.indexOf('ATG');
    for (let o = s0; o + 3 <= m.length; o += 3) {
        const codon = m.substr(o, 3);
        for (let ci = 0; ci < 3; ci++) cdsi.push({ index: at[o + ci], ci: ci, codon_index: (o - s0) / 3, codon: codon });
        if (codon === 'TAA') break;
    }
    return { name: 'PLUS', xi: XI, xf: XI + seq.length - 1, strand: 1, sequence: seq, annotations: ann,
        getExons() { return this.annotations; }, orf: { cdsi: cdsi }, snpindels: [], track_layers: [],
        addLayer(l) { this.track_layers.push(l); }, __at: at, __m: m, __s0: s0 };
};
// The same gene on the minus strand, held as the plus-strand slice: the text is the reverse
// complement, and every coordinate is mirrored.
const minusTrack = () => {
    const p = plusTrack();
    const N = p.sequence.length, mir = (x) => XI + (N - 1) - (x - XI);
    return { name: 'MINUS', xi: XI, xf: XI + N - 1, strand: 1, sequence: rc(p.sequence),
        annotations: p.annotations.map((a) => ({ type: 'Exon', xi: mir(a.xf), xf: mir(a.xi), strand: '-' })),
        getExons() { return this.annotations; },
        orf: { cdsi: p.orf.cdsi.map((c) => Object.assign({}, c, { index: mir(c.index) })) },
        snpindels: [], track_layers: [], addLayer(l) { this.track_layers.push(l); },
        __at: p.__at.map(mir), __m: p.__m, __s0: p.__s0 };
};

// A variant at message offset `off`, written the way a genomic record is: plus-strand
// alleles at the lowest coordinate it covers.
const variant = (t, minus, off, refM, altM, id) => {
    const xsCovered = []; for (let k = 0; k < refM.length; k++) xsCovered.push(t.__at[off + k]);
    const xi = Math.min(...xsCovered);
    const ref = minus ? rc(refM) : refM, alt = minus ? rc(altM) : altM;
    return { type: refM.length === altM.length ? 'snp' : (altM.length > refM.length ? 'ins' : 'del'),
        xi: xi, xf: xi + ref.length, reference: ref, alternate: alt, id: id };
};
// codon k (1-based) of the reading frame -> message offset of its first base
const codonOff = (t, k) => t.__s0 + 3 * (k - 1);
const E = (n) => EXONS.slice(0, n).join('').length;     // message offset where exon n+1 starts

const cases = (t, minus) => {
    const m = t.__m, s0 = t.__s0;
    const stopAt = (k, id) => variant(t, minus, codonOff(t, k), m.substr(codonOff(t, k), 3), 'TAA', id);
    const inExon = (n, back) => Math.floor((E(n) - back - s0) / 3) + 1;   // a codon `back` nt before exon n ends
    const list = [
        ['start_proximal', stopAt(10, 'near-start')],
        ['long_exon', stopAt(inExon(2, 200), 'long-exon')],
        ['trigger', stopAt(inExon(3, 100), 'mid')],
        ['ejc_50', stopAt(inExon(4, 30), 'last-50')],
        ['trigger', stopAt(inExon(4, 90), 'penultimate-far')],
        ['last_exon', stopAt(inExon(5, 60), 'last-exon')]
    ];
    return list;
};

(async () => {
    const run = (t, o) => load('baja/bio/variants/nmd-variant-layer.js', null, t, Object.assign({ computeOnly: true }, o || {}));
    const WANT = { start_proximal: 0.12, long_exon: 0.41, trigger: 0.65, ejc_50: 0.20, last_exon: 0 };

    for (const minus of [false, true]) {
        const tag = minus ? 'minus strand: ' : 'plus strand: ';
        const t = minus ? minusTrack() : plusTrack();
        const list = cases(t, minus);
        t.snpindels = list.map((c) => c[1]);
        let r = await run(t);
        ok(r && r.ok, tag + 'the track is read' + (r && r.why ? (' (' + r.why + ')') : ''));
        if (!r || !r.ok) continue;
        ok(/BajaNMD-variant/.test(r.method), tag + 'scored by the trained model: ' + r.method);
        const by = {};
        list.forEach((c, i) => {
            const row = r.rows[i]; by[c[1].id] = row;
            // the rule tree's verdict is still on every row, for reading the two side by side
            ok(row.rule === c[0] && row.rule_score === WANT[c[0]],
                tag + c[1].id + ' -> rule ' + row.rule + ' ' + row.rule_score + ', model ' + row.score + ' (' + (row.why || row.regime) + ')');
            ok(row.effect === 'nonsense', tag + c[1].id + ' is called nonsense: ' + row.effect);
        });
        // WHAT THE EXPERIMENTS SAY, which is not always what the rules said.
        ok(by['near-start'].score < 0.05 && by['near-start'].regime === 'start_proximal',
            tag + 'a stop 27 nt from the start escapes: ' + by['near-start'].score);
        ok(by['mid'].score >= 0.95 && by['mid'].regime === 'trigger', tag + 'a stop with nothing to help it decays in full: ' + by['mid'].score);
        ok(by['last-50'].score > 0.05 && by['last-50'].score < 0.35 && by['last-50'].regime === 'penultimate_exon',
            tag + 'a stop 30 nt before the last junction mostly escapes: ' + by['last-50'].score);
        ok(by['penultimate-far'].score >= 0.9, tag + 'one 90 nt before it does not: ' + by['penultimate-far'].score);
        ok(by['last-exon'].score === 0 && by['last-exon'].regime === 'last_exon', tag + 'the last exon is still 0, by rule');
        ok(by['long-exon'].score >= 0.9 && by['long-exon'].rule === 'long_exon',
            tag + 'a 450 nt exon is NOT long enough to escape, whatever the 407 nt rule says: model '
            + by['long-exon'].score + ' against rule ' + (by['long-exon'].rule_score / 0.65).toFixed(2));
        ok(r.triggering === 3 && r.partial === 1, tag + 'three reach half of full decay and one decays in part: '
            + r.triggering + ', ' + r.partial);

        // and the rule tree alone, when asked for or when the model is missing
        const rr = await run(t, { method: 'rules' });
        ok(rr.method === 'rule tree' && rr.rows[2].score === 1 && Math.abs(rr.rows[0].score - 0.12 / 0.65) < 1e-3,
            tag + 'method: rules scores with the tree, as a fraction of its triggering leaf: ' + rr.rows.map((x) => x.score).join(', '));

        // ---- changes that leave the stop where it was --------------------------------------
        const m = t.__m, c30 = codonOff(t, 30);
        t.snpindels = [
            variant(t, minus, c30, 'G', 'A', 'missense'),           // GCA -> ACA
            variant(t, minus, c30 + 2, 'A', 'T', 'synonymous'),     // GCA -> GCT
            variant(t, minus, c30, 'GCA', '', 'inframe-del'),
            variant(t, minus, 2, 'C', 'T', 'utr5'),
            variant(t, minus, m.length - 5, 'C', 'T', 'utr3')
        ];
        // a deletion needs its anchor base the way a VCF writes it
        t.snpindels[2] = variant(t, minus, c30 - 1, m.substr(c30 - 1, 4), m.substr(c30 - 1, 1), 'inframe-del');
        r = await run(t);
        const eff = r.rows.map((x) => x.effect + ':' + x.score);
        ok(r.rows[0].effect === 'missense' && r.rows[0].score === 0, tag + 'a missense change scores 0: ' + eff[0]);
        ok(r.rows[1].effect === 'synonymous' && r.rows[1].score === 0, tag + 'so does a synonymous one: ' + eff[1]);
        ok(/in-frame deletion/.test(r.rows[2].effect) && r.rows[2].score === 0, tag + 'and an in-frame deletion: ' + eff[2]);
        ok(/UTR/.test(r.rows[3].effect) && r.rows[3].score === 0 && /UTR/.test(r.rows[4].effect) && r.rows[4].score === 0,
            tag + 'and both UTRs: ' + eff[3] + ', ' + eff[4]);
        ok(r.triggering === 0, tag + 'none of them is a peak');

        // ---- a frameshift: one base out, and the TGA hidden in CTGAGC comes into frame ----
        const e3start = E(2), del = e3start + 6;                    // inside exon 3, upstream of CTGAGC
        t.snpindels = [variant(t, minus, del - 1, m.substr(del - 1, 2), m.substr(del - 1, 1), 'fs')];
        r = await run(t);
        const fsr = r.rows[0];
        ok(fsr.effect === 'frameshift' && fsr.rule === 'trigger' && fsr.rule_score === 0.65 && fsr.score >= 0.95,
            tag + 'a frameshift is followed to the stop it makes: ' + fsr.effect + ' ' + fsr.rule + ' ' + fsr.score
            + (fsr.why ? (' (' + fsr.why + ')') : ''));
        const tgaCodon = Math.floor((e3start + 19 * 3 + 1 - 1 - t.__s0) / 3) + 1;
        ok(fsr.stop_codon === tgaCodon, tag + 'at the codon the TGA falls in: ' + fsr.stop_codon + ' vs ' + tgaCodon);

        // ---- what cannot be read is said, not scored 0 -------------------------------------
        const donorX = minus ? (t.__at[E(1) - 1] - 1) : (t.__at[E(1) - 1] + 1);   // first intron base after exon 1
        const deepX = minus ? (t.__at[E(1) - 1] - 50) : (t.__at[E(1) - 1] + 50);
        const baseAt = (x) => t.sequence[x - XI];
        const flip = (b) => (b === 'C' ? 'A' : 'C');
        t.snpindels = [
            { type: 'snp', xi: donorX, xf: donorX + 1, reference: baseAt(donorX), alternate: flip(baseAt(donorX)), id: 'donor' },
            { type: 'snp', xi: deepX, xf: deepX + 1, reference: baseAt(deepX), alternate: flip(baseAt(deepX)), id: 'deep' },
            { type: 'snp', xi: t.__at[c30], xf: t.__at[c30] + 1, reference: 'T', alternate: 'A', id: 'wrong-ref' }
        ];
        r = await run(t);
        ok(r.rows[0].score === null && /splice/.test(r.rows[0].why), tag + 'a splice-site change is not read: ' + r.rows[0].why);
        ok(r.rows[1].score === 0 && r.rows[1].effect === 'intronic', tag + 'a deep intronic one scores 0: ' + r.rows[1].effect);
        ok(r.rows[2].score === null && /track reads/.test(r.rows[2].why), tag + 'a reference the track disagrees with is refused: ' + r.rows[2].why);
        ok(r.unread === 2, tag + 'and the count of unread variants says so: ' + r.unread);
    }

    // ---- THE DRAWING -----------------------------------------------------------------------
    const t = plusTrack();
    const list = cases(t, false);
    t.snpindels = list.map((c) => c[1]);
    let r = null;
    try {
        r = await load('baja/bio/variants/nmd-variant-layer.js', { wake() { } }, t, { quiet: true, halfWidth: 10 });
    } catch (e) { r = { ok: false, why: '' + (e && e.message) }; }
    ok(r && r.ok && r.layer === 'PLUS_NMD', 'the peaks are drawn on a layer named for the track' + (r && r.why ? (': ' + r.why) : ''));
    if (r && r.ok) {
        const layer = t.track_layers[0];
        ok(layer && layer.polygon_type === 'fill' && layer.polygonpts.length > 6, 'as a filled polygon: ' + (layer && layer.polygonpts.length) + ' points');
        const yAt = (x) => { const p = layer.polygonpts.find((q) => q.x === x); return p ? p.y : null; };
        list.forEach((c, i) => {
            const want = r.rows[i].score;
            if (want > 0.02) ok(Math.abs(yAt(c[1].xi) - want) < 1e-9, 'apex over ' + c[1].id + ' is its score: ' + yAt(c[1].xi));
            else ok(yAt(c[1].xi) == null, 'no peak over ' + c[1].id + ', which escapes');
        });
        ok(layer.decor.axis.ticks.join() === '0,0.5,1' && /held out|Held out/.test(layer.decor.help.note),
            'the axis runs 0 to 1 and the panel says how the model did on held-out data');
        ok(layer.polygonpts.every((p, i, a) => i === 0 || a[i - 1].x <= p.x), 'points run left to right');
        ok(layer.decor && layer.decor.axis && /NMD/.test(layer.decor.callout.text), 'with an axis and a label: ' + layer.decor.callout.text);
        ok(layer.decor.help.rows.length === 1 + list.length, 'and a row per variant behind the "?"');

        // two variants closer than a peak is wide: the trace between them is the higher of
        // the two slopes, never a dip to zero
        const a = list[2][1], aOff = t.__at.indexOf(a.xi);
        const near = variant(t, false, aOff + 6, t.__m.substr(aOff + 6, 3), 'TAA', 'neighbour');
        t.snpindels = [a, near]; t.track_layers = [];
        r = await load('baja/bio/variants/nmd-variant-layer.js', { wake() { } }, t, { quiet: true, halfWidth: 10 });
        const L2 = t.track_layers[0];
        const between = L2.polygonpts.filter((p) => p.x > a.xi && p.x < near.xi);
        ok(between.length >= 1 && between.every((p) => p.y > 0), 'two close peaks do not drop to zero between them: '
            + between.map((p) => p.y.toFixed(2)).join(','));
        ok(t.track_layers.length === 1, 'and drawing again replaces the layer rather than stacking a second');
    }

    // ---- THE BROWSER AND PYTHON EVALUATE THE SAME MODEL -------------------------------------
    // model.json carries inputs and the answers predict.py gave for them. The layer's own
    // arithmetic has to give the same ones, or the number on screen is not the number that
    // was validated.
    const mj = JSON.parse(fs.readFileSync('py/bajanmd-lib/bajanmd/variant/model.json', 'utf8'));
    const tp = plusTrack(); tp.snpindels = [cases(tp, false)[0][1]];
    const live = await load('baja/bio/variants/nmd-variant-layer.js', null, tp, { computeOnly: true });
    let worst = 0, regimeOk = true;
    for (const v of mj.test_vectors) {
        const got = live.predict(v.in);
        worst = Math.max(worst, Math.abs(got.efficiency - v.out.efficiency));
        if (got.regime !== v.out.regime) regimeOk = false;
        for (const k of Object.keys(v.out.parts)) worst = Math.max(worst, Math.abs(got.parts[k] - v.out.parts[k]));
    }
    ok(mj.test_vectors.length >= 20 && worst < 1e-4, mj.test_vectors.length + ' test vectors agree with predict.py to ' + worst.toExponential(1));
    ok(regimeOk, 'and name the same regime');
    const js = await load('baja/bio/variants/nmd-variant-model.js');
    ok(JSON.stringify(js.regimes) === JSON.stringify(mj.regimes), 'the browser copy holds exactly the tables in model.json');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
