// GETTING TO THE SELECTION, NOT JUST BEING TOLD IT EXISTS.
//
//     node tools/test/zoom-to-selected-compounds.js
//
// 43 compounds selected out of 210, zoomed out to a 110 KB gene: the panel says there is a
// selection and the canvas cannot show where, because out there a 20-mer is one or two pixels
// wide. A marker helps, but it depends on a renderer path running at that zoom; going there
// does not, which is why this exists as well.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const MOD = 'baja/manchester/menu/zoom-to-selected-compounds.js';
const mkO = (name, xi, len) => ({ name: name, xi: xi, xf: xi + (len || 20), selected: false });
const mkG = () => {
    const gene = { name: 'SPTLC2', oligos: [] };
    const mrna = { name: 'SPTLC2_mRNA', oligos: [] };
    const framed = [];
    return {
        track: [gene, mrna], __gene: gene, __mrna: mrna, framed: framed,
        __lassoSelection: [], selectedCompounds: [], wake() { },
        frameRange(t, lo, hi) { framed.push({ t: t, lo: lo, hi: hi }); },
        said: [], setResultMessage(m) { this.said.push('' + m); }
    };
};

(async () => {
    // ---- IT FINDS THE SELECTION BY EVERY ROUTE THE EDITOR KEEPS ----------------------------
    // Three stores, none of them wrong, and a selection made by any of them is the one the
    // person is looking at.
    for (const [how, put] of [
        ['the selected flag', (g, o) => { o.selected = true; }],
        ['a lasso', (g, o) => { g.__lassoSelection.push({ kind: 'oligo', ref: o, track: g.__gene }); }],
        ['setSelectedCompounds', (g, o) => { g.selectedCompounds.push({ o: o, t: g.__gene }); }]
    ]) {
        const g = mkG();
        const o = mkO('a', 1000);
        g.__gene.oligos = [o];
        put(g, o);
        const r = await load(MOD, g, {});
        ok(r.ok && r.framed === 1, 'found through ' + how + ': ' + r.framed);
        ok(g.framed.length === 1, 'and the view was moved');
    }

    // ---- FRAMING THEM ALL -------------------------------------------------------------------
    {
        const g = mkG();
        const os = [mkO('a', 1000), mkO('b', 5000), mkO('c', 9000), mkO('d', 40000)];
        g.__gene.oligos = os;
        for (const o of os) o.selected = true;
        const r = await load(MOD, g, {});
        ok(r.framed === 4, 'all four are framed: ' + r.framed);
        const f = g.framed[0];
        ok(f.lo <= 1000 && f.hi >= 40020, 'the frame covers the first and the last: '
           + f.lo + '..' + f.hi);
        ok(f.t === g.__gene, 'on the track they are on');
        ok(/spanning \d+ bases/.test(g.said.join(' ')), 'and says how far they spread: '
           + g.said.join(' ').slice(0, 90));
    }

    // ---- STEPPING THROUGH THEM ----------------------------------------------------------------
    // Framing 43 across a whole gene says where the clusters are; reading them one at a time is
    // what next is for, and it has to wrap or the last one is a dead end.
    {
        const g = mkG();
        const os = [mkO('a', 1000), mkO('b', 5000), mkO('c', 9000)];
        g.__gene.oligos = os;
        for (const o of os) o.selected = true;
        const seen = [];
        for (let i = 0; i < 4; i++) {
            const r = await load(MOD, g, { how: 'next' });
            seen.push(r.index);
        }
        ok(seen.join(',') === '1,2,3,1', 'next steps in order and wraps: ' + seen.join(','));
        ok(g.framed.length === 4, 'moving the view each time');
        ok(g.framed[0].lo < 1000 && g.framed[0].hi > 1020,
           'with padding around the compound rather than its exact span: '
           + g.framed[0].lo + '..' + g.framed[0].hi);
        // In ascending position, so stepping reads along the gene rather than in whatever
        // order the selection happened to be built.
        ok(g.framed[0].lo < g.framed[1].lo && g.framed[1].lo < g.framed[2].lo,
           'and in ascending position along the track');
    }

    // ---- TWO TRACKS ARE TWO COORDINATE SPACES ---------------------------------------------------
    // A compound on the mRNA and one on the gene are measured differently, so a frame across
    // both lands nowhere. The track with the most of them is framed and the rest are NAMED
    // rather than silently left out of the view.
    {
        const g = mkG();
        const geneOnes = [mkO('a', 1000), mkO('b', 2000), mkO('c', 3000)];
        const mrnaOne = mkO('m', 500);
        g.__gene.oligos = geneOnes;
        g.__mrna.oligos = [mrnaOne];
        for (const o of geneOnes.concat([mrnaOne])) o.selected = true;
        const r = await load(MOD, g, {});
        ok(r.framed === 3 && r.track === 'SPTLC2', 'the track carrying the most is framed: ' + r.track);
        ok(g.framed[0].t === g.__gene, 'and the frame is set in that track');
        ok(/1 more are on SPTLC2_mRNA/.test(g.said.join(' ')),
           'with the others named rather than dropped: ' + g.said.join(' ').slice(-70));
    }

    // ---- NOTHING TO GO TO IS SAID, NOT GUESSED ----------------------------------------------------
    {
        const g = mkG();
        g.__gene.oligos = [mkO('a', 1000)];
        let r = await load(MOD, g, {});
        ok(!r.ok && /nothing selected/.test(r.why || ''), 'no selection, nowhere to go: ' + r.why);
        ok(/Nothing is selected/.test(g.said.join(' ')), 'and said so');
        ok(g.framed.length === 0, 'without moving the view');

        // Selected but not on any open track: a real state after a track is closed.
        const g2 = mkG();
        const orphan = mkO('gone', 1000);
        orphan.selected = true;
        g2.selectedCompounds = [{ o: orphan, t: null }];
        r = await load(MOD, g2, {});
        ok(!r.ok && /not on a track/.test(r.why || ''), 'an orphaned selection is named: ' + r.why);
    }

    // ---- A GRAPH THAT CANNOT FRAME STILL SAYS WHERE THEY ARE ----------------------------------------
    // The whole point is finding them, so when the view cannot be moved the coordinates are
    // given instead of the request failing silently.
    {
        const g = mkG();
        delete g.frameRange;
        const o = mkO('a', 7000);
        o.selected = true;
        g.__gene.oligos = [o];
        const r = await load(MOD, g, {});
        ok(r.framed === 0, 'nothing was framed');
        ok(/Could not move the view/.test(g.said.join(' ')) && /7000/.test(g.said.join(' ')),
           'but the position is given so they can still be found: ' + g.said.join(' ').slice(0, 110));
    }

    // ---- ONE IMPLEMENTATION, TWO WAYS IN -------------------------------------------------------------
    const capSrc = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    ok(/name: 'zoom_to_selected_compounds'/.test(capSrc), 'a prompt can ask for it');
    ok(capSrc.indexOf(MOD) >= 0, 'and the capability calls the one module rather than its own copy');
    const menuSrc = fs.readFileSync('baja/manchester/menu/compounds-editor.js', 'utf8');
    ok(menuSrc.indexOf(MOD) >= 0, 'as does a menu row');
    // Scoped to this capability's own text: reportSet elsewhere in the file reads the same
    // selection helper for an unrelated purpose, and that is not a duplicate of this.
    {
        const at = capSrc.indexOf("name: 'zoom_to_selected_compounds'");
        const body = capSrc.slice(at, capSrc.indexOf("preview: (a) => ((a && a.how === 'next')", at));
        ok(!/byTrack|frameRange\(/.test(body),
           'and the framing logic itself is gone from the capability, which only delegates');
        ok(body.indexOf(MOD) >= 0, 'to the module');
    }

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
