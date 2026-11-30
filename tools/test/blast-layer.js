// THE BLAST HITS, ON THE TRACK, IN THE RIGHT PLACE.
//
//     node tools/test/blast-layer.js
//
// A BLAST alignment is an interval in PROTEIN space -- residues 412 to 540 of the query --
// and the canvas is an axis of nucleotides. Everything that can go wrong here goes wrong
// quietly, because a bar drawn in the wrong place still looks like a result:
//
//   - residue to coordinate. codonPos[i] is the track coordinate of residue i+1. Off by one
//     and every hit slides a codon; read from the wrong cdsi entries and the list is three
//     times too long, which maps residue 412 to somewhere near 137.
//   - the offset. A BLAST of a SELECTION returns positions 1-based within that selection.
//     Drawn as they stand, every hit lands at the start of the gene.
//   - the strand. codonPos runs 3'->5' on a minus-strand track, so a span taken as
//     [from, to] rather than [min, max] comes out backwards or empty.
//
// Each of those is driven here against coordinates worked out independently of the code.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
// Most lionscript modules are an expression -- an anonymous function body -- and a few,
// track-layer.js among them, are a STATEMENT body that ends in its own return. The real
// engine copes with both; a harness that only wraps one of them fails on the other with
// "Unexpected token 'return'", which looks like a broken module rather than a broken
// loader.
const load = async (p, ...a) => {
    const src = fs.readFileSync(p, 'utf8');
    try {
        // An expression body: the module IS a function, and exec calls it with the args.
        const f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {});
        return (typeof f === 'function') ? f(...a) : f;
    } catch (e) {
        if (!/Unexpected token/.test('' + (e && e.message))) throw e;
        // A statement body -- track-layer.js, track.js and a few others -- has already run
        // by the time it returns, and what it returns is the value: track-layer.js hands
        // back a CLASS. Calling it the way an expression module is called gives "Class
        // constructor cannot be invoked without 'new'", which reads as a broken module
        // rather than a harness that does not know the two shapes apart.
        return await new AF('exec', 'args', core + '\n' + src)(load, {});
    }
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

const said = [];
const graph = { setMessage: (m) => said.push(m), setResultMessage: (m) => said.push(m), wake() { } };
const last = () => said[said.length - 1] || '';

const PROT = 'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ';   // 33 residues
// Residue n (1-based) has its codon starting at 1000 + 3(n-1) on a plus-strand track.
// Wide enough for both strands: the minus-strand fixture walks its codons downward from
// 1000, so the track has to reach below zero.
const T_XI = -20000, T_XF = 64000;
const mkTrack = (strand) => {
    const cdsi = [];
    let i = 1000;
    for (const aa of PROT) {
        const step = (strand === -1) ? -1 : 1;
        cdsi.push({ ci: 0, index: i, aa: aa }, { ci: 1, index: i + step, aa: aa }, { ci: 2, index: i + 2 * step, aa: aa });
        i += 3 * step;
    }
    return {
        // A TRACK MUCH WIDER THAN THE HITS, which is the real case and the one this fixture
        // used to leave out: a gene track is tens of kilobases and its CDS is a fraction of
        // that. Without xi/xf here the layer's frame could not be checked at all, and the
        // stretch below went unnoticed.
        name: 'DNM1', strand: strand || 1, xi: T_XI, xf: T_XF,
        annotations: [], track_layers: [],
        orf: { sequence: PROT, cdsi: cdsi },
        addLayer(l) { this.track_layers.push(l); },
        getProteinSequence() { return PROT; }
    };
};
const hit = (acc, qf, qt, id) => ({
    acc: acc, desc: acc + ' protein', organism: 'Homo sapiens', len: 800,
    identity: id, align_len: (qt - qf + 1), matches: Math.round((qt - qf + 1) * id / 100),
    coverage: Math.round(100 * (qt - qf + 1) / PROT.length), evalue: 1e-40, bits: 300,
    q_from: qf, q_to: qt
});
const layerOf = (t) => (t.track_layers || []).find((l) => l && l.data_type === 'BLAST');

(async () => {
    // ---- RESIDUES LAND ON THEIR CODONS --------------------------------------------------
    let t = mkTrack(1);
    let L = await load('baja/bio/protein/blast-layer.js', graph, t, [hit('Q05193', 1, 33, 99)], {
        database_label: 'UniProtKB/Swiss-Prot (reviewed)', job: 'ncbiblast-X-p1m', queryLen: 33
    });
    ok(!!L && layerOf(t) === L, 'the layer goes on the track');
    // THE LAYER'S FRAME IS THE TRACK'S, NOT THE HITS'. Every frame the track sets its
    // layers' screen width to the TRACK's width while the layer's x range stays whatever
    // the constructor got, so a layer built over the hits' own span is stretched from that
    // span across the whole track: bars wrong by the ratio between the two, which looks
    // entirely plausible. Every other layer in the editor builds over the track, and this
    // one did not; the fixture had no xi/xf, so nothing here could see it.
    ok(L && L.tgraph && +L.tgraph.xmin === T_XI && +L.tgraph.xmax === T_XF,
        'the layer spans the track, not the hits: '
        + (L && L.tgraph ? (L.tgraph.xmin + '..' + L.tgraph.xmax) : 'no tgraph')
        + ' against ' + T_XI + '..' + T_XF);
    let iv = (L.intervals || [])[0];
    // Residue 1 starts at 1000; residue 33 starts at 1000 + 3*32 = 1096 and its last base
    // is 1098. Worked out here rather than read off the code.
    ok(iv && iv.x1 === 1000, 'a hit from residue 1 starts at the first codon: ' + (iv && iv.x1));
    ok(iv && iv.x2 === 1098, 'and runs to the last base of the last codon: ' + (iv && iv.x2));

    t = mkTrack(1);
    L = await load('baja/bio/protein/blast-layer.js', graph, t, [hit('P50570', 11, 20, 61)], {});
    iv = (L.intervals || [])[0];
    ok(iv.x1 === 1000 + 3 * 10 && iv.x2 === 1000 + 3 * 19 + 2,
        'a hit over residues 11-20 covers exactly those codons: ' + iv.x1 + '-' + iv.x2);

    // ---- THE OFFSET FOR A BLAST OF A SELECTION -------------------------------------------
    // The same hit, reported 1-based within a selection that began at residue 11, has to
    // land where residues 11-20 are -- not at the start of the gene.
    t = mkTrack(1);
    L = await load('baja/bio/protein/blast-layer.js', graph, t, [hit('P50570', 1, 10, 61)],
        { offset: 10 });
    iv = (L.intervals || [])[0];
    ok(iv.x1 === 1000 + 3 * 10, 'an offset hit is placed at the residues it really covers');
    ok(iv.x1 !== 1000, 'and not at the start of the gene, which is what it would look like');

    // ---- MINUS STRAND ---------------------------------------------------------------------
    // codonPos descends, so a span taken as [from, to] comes out backwards.
    t = mkTrack(-1);
    L = await load('baja/bio/protein/blast-layer.js', graph, t, [hit('Q05193', 11, 20, 90)], {});
    iv = (L.intervals || [])[0];
    ok(iv.x2 > iv.x1, 'on a minus-strand track the span is still ordered low to high');
    // Residue 11 starts at 1000-30 = 970, residue 20 at 1000-57 = 943. Low end is 943.
    ok(iv.x1 === 943 && iv.x2 === 972,
        'over the codons those residues actually occupy: ' + iv.x1 + '-' + iv.x2);

    // ---- LANES, SO OVERLAPS ARE BOTH VISIBLE ----------------------------------------------
    t = mkTrack(1);
    L = await load('baja/bio/protein/blast-layer.js', graph, t,
        [hit('A', 1, 20, 90), hit('B', 5, 25, 70), hit('C', 26, 33, 55)], {});
    const ys = (L.intervals || []).map((v) => v.y);
    ok(L.intervals.length === 3, 'every hit gets a bar');
    ok(ys[0] !== ys[1], 'two hits that overlap are put in different lanes');
    ok(new Set(ys).size < 3, 'and one that does not share a lane with an earlier bar reuses it');

    // ---- AND EVERY BAR STAYS INSIDE THE BAND ----------------------------------------------
    //
    // A layer has its OWN y range, set by its constructor: new TrackLayer(name, lo, 0, hi, 1)
    // means 0..1. The first version of this file borrowed the domain layer's ladder, 0.50
    // with a 0.22 step, which puts lane 3 at 1.16 -- outside it. The domain layer gets away
    // with that because a protein rarely has four overlapping domains; a BLAST against
    // UniProtKB Human returns fifty hits that nearly all span the whole protein, so almost
    // every one took a lane of its own and the bars climbed off the top of the track.
    //
    // Fifty full-length hits is exactly that case, so it is the fixture.
    const fifty = [];
    for (let i = 0; i < 50; i++) fifty.push(hit('A' + i, 1, 33, 95 - i));
    t = mkTrack(1);
    L = await load('baja/bio/protein/blast-layer.js', graph, t, fifty, { database_label: 'UniProtKB Human' });
    const inBand = (L.intervals || []).every((v) => v.y >= 0 && v.y <= 1);
    ok(inBand, 'fifty overlapping hits all stay within the layer\'s 0..1 band');
    ok(Math.max(...L.intervals.map((v) => v.y)) <= 1,
        'the highest bar is still on the track: ' + Math.max(...L.intervals.map((v) => v.y)));
    ok(L.intervals.length < fifty.length,
        'and the ones that would not fit are not drawn rather than stacked off the top');
    ok(new Set(L.intervals.map((v) => v.y)).size <= 5, 'at most five lanes');

    // NOT DRAWING SOMETHING QUIETLY WOULD BE THE WORSE HALF. The count says both numbers.
    ok(/50 hits/.test(L.decor.callout.text), 'the callout still says how many were found');
    ok(/drawn/.test(L.decor.callout.text), 'and how many of them are on the track');
    const skipRow = JSON.stringify(L.decor.help.rows);
    ok(/of 50 drawn/.test(skipRow), 'the panel says the same');
    ok(/weakest by E value/.test(skipRow), 'and which ones were left off');
    ok(/in the table/.test(skipRow), 'and where they still are');

    // The best hits are the ones kept: EBI returns them by E value and that order is held.
    // The interval's label lives in `t`, which is also what makes two bars over the same
    // span distinct -- addInterval drops a duplicate span unless the layer allows stacking.
    ok((L.intervals || []).some((v) => /^A0\b/.test('' + (v.t || ''))),
        'the hits kept are the first ones EBI returned');
    ok((L.intervals || []).length > 1,
        'and hits covering the SAME residues each get their own bar rather than collapsing');

    // A handful of hits is drawn in full, with no note about skipping.
    t = mkTrack(1);
    L = await load('baja/bio/protein/blast-layer.js', graph, t, fifty.slice(0, 3), {});
    ok(L.intervals.length === 3, 'three overlapping hits all fit');
    ok(!/drawn/.test(L.decor.callout.text), 'and nothing is said about leaving any out');

    // ---- THE INFORMATION ------------------------------------------------------------------
    ok(L.decor && L.decor.callout && /3 hits/.test(L.decor.callout.text),
        'the layer is labelled with how many hits it holds');
    ok(/UniProt BLAST/.test(L.decor.callout.text), 'and what they are');
    const rowsText = JSON.stringify(L.decor.help.rows);
    ok(/identity/.test(rowsText) && /over \d+ aligned residues/.test(rowsText),
        'the help panel gives identity WITH what it is a percentage of');
    ok(/of the query/.test(rowsText), 'and query coverage separately, which is the other number');
    ok(/E /.test(rowsText), 'and the E value');
    ok(/Homo sapiens/.test(rowsText), 'naming the organism, which is half of what a hit means');
    ok(/EMBL-EBI/.test(L.decor.help.note), 'and says where the search ran');
    ok(/does not show the two/.test(L.decor.help.note),
        'and that resemblance is not shared function');
    ok(/only database answered about/.test(L.decor.help.note),
        'and that one database is one database');

    // ---- A RERUN REPLACES ITS OWN LAYER, A DIFFERENT DATABASE DOES NOT ---------------------
    t = mkTrack(1);
    await load('baja/bio/protein/blast-layer.js', graph, t, [hit('A', 1, 10, 90)],
        { database_label: 'UniProtKB/Swiss-Prot (reviewed)' });
    await load('baja/bio/protein/blast-layer.js', graph, t, [hit('A', 1, 10, 90)],
        { database_label: 'UniProtKB/Swiss-Prot (reviewed)' });
    ok(t.track_layers.filter((l) => l.data_type === 'BLAST').length === 1,
        'searching the same database twice replaces the layer rather than stacking');
    await load('baja/bio/protein/blast-layer.js', graph, t, [hit('B', 1, 10, 90)],
        { database_label: 'UniProtKB Human' });
    ok(t.track_layers.filter((l) => l.data_type === 'BLAST').length === 2,
        'but a different database is a different question and keeps its own layer');

    // ---- WHEN IT CANNOT BE DRAWN, IT SAYS SO ----------------------------------------------
    said.length = 0;
    const bare = { name: 'X', annotations: [], track_layers: [], orf: null };
    const none = await load('baja/bio/protein/blast-layer.js', graph, bare, [hit('A', 1, 10, 90)], {});
    ok(none === null, 'a track with no coding sequence gets no layer');
    ok(/no coding sequence/.test(last()), 'and is told why');
    ok(/table has them/.test(last()), 'and where the hits still are');

    said.length = 0;
    t = mkTrack(1);
    const off = await load('baja/bio/protein/blast-layer.js', graph, t, [hit('A', 900, 950, 90)], {});
    ok(off === null, 'hits whose residues fall outside the protein are not drawn somewhere wrong');
    ok(/outside its coding sequence/.test(last()), 'and that is said rather than shown as an empty layer');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
