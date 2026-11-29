// A PREMATURE STOP IS DRAWN LIKE A STOP CODON, AND NOT LIKE THE STOP CODON.
//
//     node tools/test/ptc-shape.js
//
// It used to come out as the words "PTC TGA" in the generic label row: the single most
// consequential thing on the track, in the typeface of a footnote, while the annotated
// terminus three bases away got a pillar.
//
// So it gets the pillar. But not the SAME pillar: drawn in the stop's red with the stop's
// label, a track would carry two identical red STOP posts and nothing on screen would say
// which is the annotated terminus and which is the finding. Same cylinder, amber, labelled
// PTC. Both halves of that are asserted here, because either one alone is the bug.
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
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

// A canvas that records what it was asked to paint.
const mkCtx = () => {
    const c = {
        fills: [], strokes: [], ops: [],
        save() { }, restore() { }, beginPath() { }, moveTo() { }, lineTo() { },
        rect() { }, ellipse() { }, stroke() { this.strokes.push(this.strokeStyle); },
        fill() { this.fills.push(this.fillStyle); },
        createLinearGradient() {
            const g = { stops: [], addColorStop(o, col) { this.stops.push(col); c.ops.push(col); } };
            return g;
        }
    };
    return c;
};
const mkGraph = () => {
    const ctx = mkCtx();
    const texts = [], strings = [];
    return {
        ctx: ctx, texts: texts, strings: strings,
        canvas: { getCTX: () => ctx },
        screenWidth: (x) => x,
        X: (x) => x * 10, Y: (y) => y * 10,
        drawScreenText: (t, x, y, col) => texts.push({ t, x, y, col }),
        drawString: (t, x, y, col) => strings.push({ t, x, y, col }),
        drawScreenLine() { }, drawLine() { }, drawVerticalLine() { }
    };
};
const tgraph = { screenWidth: () => 10 };
const amberish = (c) => /rgb\((1[5-9]\d|2[0-5]\d),\s*(\d{1,3}),\s*(\d{1,3})\)/.test(c);

(async () => {
    const shapes = await load('flexigraph/gene-draw.js');

    ok(typeof shapes['PTC'] === 'function', 'there is a PTC shape at all');
    // TSS and STOP are deliberately no-ops: the Translation shape paints both of those
    // pillars from the one place that knows which end of a strand-aware span each belongs
    // at. A PTC is not an end of the translated span, so nothing else can draw it.
    ok(typeof shapes['STOP'] === 'function', 'STOP still exists');

    const g = mkGraph();
    shapes['PTC'](g, tgraph, 100, 102, 2, null, { name: 'PTC TGA', type: 'PTC' }, 1);

    // ---- IT IS THE PILLAR --------------------------------------------------------------
    ok(g.ctx.fills.length >= 3, 'it paints a cylinder rather than writing a word');
    const label = g.texts.find((x) => x.t === 'PTC');
    ok(!!label, 'labelled PTC above it');
    ok(!g.texts.some((x) => x.t === 'STOP'), 'and not STOP, which belongs to the annotated terminus');
    ok(!g.texts.some((x) => x.t === 'START'), 'nor START');
    ok(Math.abs(label.x - g.X(101)) < 1, 'centred on the codon it marks');

    // ---- AND IT IS NOT THE RED ONE -----------------------------------------------------
    // The stop pillar's red is drawn for comparison, from the same helper, so this asserts
    // a real difference rather than a colour somebody typed into a test.
    const gs = mkGraph();
    shapes['Translation'](gs, tgraph, 10, 200, 2, null, { strand: 1 }, 1);
    const stopReds = gs.ctx.ops.filter((c) => /^rgb\(/.test(c));
    const ptcCols = g.ctx.ops.filter((c) => /^rgb\(/.test(c));
    ok(ptcCols.length > 0 && stopReds.length > 0, 'both pillars paint through the same helper');
    ok(!ptcCols.some((c) => stopReds.indexOf(c) >= 0),
        'and the premature one shares not one colour with the annotated stop');
    ok(ptcCols.some(amberish), 'it is in the amber family, which reads as a warning, not an end');

    // ---- THE CODON IS READABLE WITHOUT OPENING ANYTHING --------------------------------
    const codon = g.strings.find((x) => x.t === 'TGA');
    ok(!!codon, 'the terminator itself is written under the pillar');
    ok(!g.strings.some((x) => /^PTC/.test(x.t)),
        'with the word PTC on the pillar rather than repeated underneath it');

    // An annotation with no name still draws a pillar; it just has nothing to write.
    const g2 = mkGraph();
    shapes['PTC'](g2, tgraph, 100, 102, 2, null, null, 1);
    ok(g2.ctx.fills.length >= 3 && g2.texts.some((x) => x.t === 'PTC'),
        'a PTC with no codon recorded still draws, rather than throwing mid-frame');

    // ---- AND THE REAL ANNOTATION PICKS IT UP -------------------------------------------
    // The constructor looks the shape up by type, so this is what connects the two halves:
    // without it the object is right and the drawing never happens.
    const Annotation = await load('flexigraph/annotation.js');
    const an = new Annotation('PTC', 'PTC TGA', 1135, 1137, 1);
    ok(typeof an.shapeFunction === 'function',
        'an Annotation of type PTC is born knowing how to draw itself');
    ok(an.type === 'PTC', 'and keeps the type, which is what the rest of the app matches on');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
