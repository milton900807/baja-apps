// HIGHLIGHTING SAYS WHAT IT DID, INCLUDING NOTHING.
//
//     node tools/test/highlight-annotations.js
//
// The old highlight menu set a flag and repainted. A type with no annotations on the track
// and a type with no highlighter to draw it both came out as a canvas that did not change,
// which is the hardest result there is to tell from a broken button. Three things are
// asserted here, all on the real code:
//
//   - the registry really has a polyA highlighter, and it converts BOTH ends through the
//     grid. The flexi draw loop used to hand it a raw track coordinate for the right edge
//     and a raw 0 for the baseline, so every highlight on a flexi track was painted off the
//     canvas and the feature looked as though it had not been found.
//   - highlightFeature refuses a feature it cannot draw instead of storing undefined.
//   - every row of the submenu reports, and the ones with nothing to highlight say so.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let scanned = null;
const load = async (p, ...a) => {
    if (/polya-signals\.js$/.test(p)) { scanned = { track: a[1], range: a[2], opts: a[3] }; return 3; }
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

const said = [];
const graph = {
    setMessage: (m) => said.push(m), setResultMessage: (m) => said.push(m),
    wake() { }, showSideMenu() { }
};
const last = () => said[said.length - 1] || '';

(async () => {
    // ---- THE REGISTRY ------------------------------------------------------------------
    const Highlighter = await load('baja/bio/highlighter.js');
    const H = new Highlighter().getTrackHighlighters();
    ok(typeof H['annotations.polyA'] === 'function', 'there is a polyA highlighter to draw with');

    // Six bases is a pixel or two at any zoom that shows a whole UTR, so the band has a
    // floor. A highlight nobody can see is the same result as no highlight at all.
    const drawn = [];
    const fakeG = {
        drawLine: (...a) => drawn.push(['line'].concat(a)),
        drawVerticalLine: (...a) => drawn.push(['v'].concat(a))
    };
    H['annotations.polyA'](fakeG, 400, 401, 100);
    const line = drawn.find((d) => d[0] === 'line');
    ok(!!line && (line[3] - line[1]) >= 7, 'and it widens a six-base feature enough to see');
    ok(drawn.filter((d) => d[0] === 'v').length === 2, 'marking both ends');

    // ---- BOTH ENDS GO THROUGH THE GRID -------------------------------------------------
    // Read off the real draw loop rather than trusted: this is the line that was wrong.
    const flexi = fs.readFileSync('baja/bio/track-flexi.js', 'utf8');
    ok(/hl\(graph, this\.grid\.X\(a\.xi\), this\.grid\.X\(a\.xf\), this\.grid\.Y\(0\)\)/.test(flexi),
        'the flexi draw loop converts both ends and the baseline');
    ok(!/hl\(graph, this\.grid\.X\(a\.xi\), \(a\.xf\), \(0\)\)/.test(flexi),
        'and no longer hands it a raw coordinate and a raw zero');

    // ---- REFUSING A FEATURE IT CANNOT DRAW ---------------------------------------------
    // The real method, lifted out of the real file and run against the real registry.
    const src = fs.readFileSync('baja/bio/track.js', 'utf8');
    const at = src.indexOf('    highlightFeature(feature_type, feature) {');
    const body = src.slice(at, src.indexOf('\n    }\n', at) + 6);
    const Track = new Function('highlighters', 'return class { highlight_features = {};\n' + body + '\n}')(H);
    const tr = new Track();
    ok(tr.highlightFeature('annotations', 'Exon') === true, 'a feature it can draw is accepted');
    ok(typeof tr.highlight_features['annotations.Exon'] === 'function', 'and stored as something callable');
    ok(tr.highlightFeature('annotations', 'Nonsense') === false, 'a feature it cannot draw is refused');
    ok(tr.highlight_features['annotations.Nonsense'] === undefined,
        'and nothing is stored under its name, so the track does not claim to be highlighting it');

    // ---- THE SUBMENU -------------------------------------------------------------------
    const mkTrack = (anns) => ({
        name: 'DNM1', annotations: anns, highlight_features: {},
        highlightFeature(ft, f) {
            if (typeof H[ft + '.' + f] !== 'function') return false;
            this.highlight_features[ft + '.' + f] = H[ft + '.' + f];
            return true;
        },
        highlightableFeatures(ft) {
            const pre = (ft || 'annotations') + '.';
            return Object.keys(H).filter((k) => k.indexOf(pre) === 0).map((k) => k.slice(pre.length));
        },
        clearHighlights() { this.highlight_features = {}; }
    });
    const t = mkTrack([
        { type: 'Exon', xi: 10, xf: 90 }, { type: 'Exon', xi: 200, xf: 260 },
        { type: 'snp', xi: 55, xf: 56 }
    ]);
    const rows = await load('baja/manchester/menu/highlight-annotations-menu.js', graph, t,
        { start: 100, end: 400 });
    const row = (p) => rows.find((r) => r.label && r.label.indexOf(p) === 0);

    ok(rows.length >= 8, 'the submenu has rows');
    ok(!!row('polyA signals over'), 'polyA is offered');
    ok(/300 nt selected/.test(row('polyA signals over').label),
        'and says it scans the selected range, not the whole track');
    ok(!!row('polyA signals, variant'), 'with the wider hexamer set as a separate scan');

    // THE COUNT IS IN THE LABEL, and a kind with none of them says so rather than being
    // hidden: that the track HAS no introns is itself the answer to why nothing lit up.
    ok(/Exons\s+2/.test(row('Exons').label), 'Exons says how many there are');
    ok(/none on this track/.test(row('Introns').label), 'Introns says there are none');

    await row('Exons').click();
    ok(typeof t.highlight_features['annotations.Exon'] === 'function', 'highlighting exons works');
    ok(/Highlighting 2 exons/.test(last()), 'and says how many it painted');

    await row('Introns').click();
    ok(t.highlight_features['annotations.Intron'] === undefined, 'highlighting introns changes nothing');
    ok(/nothing to highlight/.test(last()), 'and says why, rather than leaving a canvas that did not change');
    ok(/does not go and find them/.test(last()), 'and that highlighting paints what is there');

    // THE POLYA ROW SCANS, and over the range it was given.
    await row('polyA signals over').click();
    ok(scanned && scanned.track === t, 'the polyA row runs the scan on this track');
    ok(scanned && scanned.range.start === 100 && scanned.range.end === 400, 'over the selected range');
    ok(scanned && scanned.opts.variants === false, 'with the canonical hexamers only');
    await row('polyA signals, variant').click();
    ok(scanned && scanned.opts.variants === true, 'and the other row asks for the variants');

    // CLEARING A HIGHLIGHT IS NOT THROWING AWAY A SCAN. The marks are annotations; they
    // outlive the highlight, and there is a row of its own that removes them.
    const t2 = mkTrack([{ type: 'polyA', xi: 10, xf: 16 }, { type: 'Exon', xi: 1, xf: 5 }]);
    const rows2 = await load('baja/manchester/menu/highlight-annotations-menu.js', graph, t2, null);
    const row2 = (p) => rows2.find((r) => r.label && r.label.indexOf(p) === 0);
    ok(/the whole track/.test(row2('polyA signals over').label),
        'with no selection the polyA row says it scans the whole track');
    await row2('Clear highlights').click();
    ok(t2.annotations.filter((a) => a.type === 'polyA').length === 1,
        'clearing highlights keeps the polyA marks');
    ok(/still marked/.test(last()), 'and says so');
    await row2('Remove the polyA marks').click();
    ok(t2.annotations.filter((a) => a.type === 'polyA').length === 0, 'the row that removes them removes them');
    ok(t2.annotations.length === 1, 'and leaves everything else alone');
    await row2('Remove the polyA marks').click();
    ok(/no polyA marks/.test(last()), 'and says so when there are none left');

    // ---- NO ROW IS A BUTTON THAT DOES NOTHING ------------------------------------------
    // A caption is {label, header:true} with no click. A label with an empty click renders
    // as a button that does nothing when pressed.
    for (const r of rows) {
        if (r.header) { ok(!r.click, 'caption "' + r.label.trim().slice(0, 28) + '" has no click'); }
        else { ok(typeof r.click === 'function', 'row "' + r.label.trim().slice(0, 28) + '" does something'); }
    }

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
