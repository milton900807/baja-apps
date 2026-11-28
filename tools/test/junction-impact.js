// WHAT AN ARC WOULD DO TO THE PROTEIN, AND THE PRESS THAT ASKS.
//
//     node tools/test/junction-impact.js          (needs jsdom)
//
// An arc stands for a splice. What matters about it is what the transcript becomes if that
// splice happens, and the arc was the one mark on a sashimi track that could not be asked.
// Two things are checked: that the ISOFORM THE ARC IMPLIES is built correctly -- everything
// the arc spans is gone, an exon it covers whole is dropped, one it covers in part is
// trimmed -- and that a press lands on the curve that was actually drawn.
const fs = require('fs');
const { JSDOM } = require('jsdom');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

// Four exons, 100 nt each, at 1000, 2000, 3000, 4000. The raw machinery is stubbed so this
// tests the isoform this module builds, not the translator it borrows.
const EX = [{ xi: 1000, xf: 1099 }, { xi: 2000, xf: 2099 }, { xi: 3000, xf: 3099 }, { xi: 4000, xf: 4099 }];
let TRANSLATED = null;
const RAW = {
    ok: true, plus: true, exons: EX,
    before: { protein: 'M'.repeat(133) },
    translate: (set) => {
        TRANSLATED = set;
        const nt = set.reduce((s, e) => s + (Math.abs(e.xf - e.xi) + 1), 0);
        return { protein: 'M'.repeat(Math.floor(nt / 3)), stop: true };
    },
    nmdOf: () => ({ call: 'nmd', why: 'upstream', dist: 300 })
};
let RAW_OVERRIDE = null;
const load = async (p, ...a) => {
    if (/exon-removal-impact\.js$/.test(p)) return (RAW_OVERRIDE || RAW);
    const body = fs.readFileSync(p, 'utf8');
    const src = /^\s*(?:\/\/[^\n]*\n|\s)*return\b/.test(body) ? (core + '\n' + body) : (core + '\nreturn (' + body + ')');
    const f = await new AF('exec', 'args', src)(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const said = [];
const graph = { setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m) };
const track = { name: 'DNM1' };
const run = (j) => load('baja/bio/splicing/junction-impact.js', graph, track, j, {});
const last = () => said[said.length - 1] || '';
const panel = () => { const el = document.getElementById('baja-junction-impact'); return el ? el.textContent : ''; };
const clear = () => { try { const el = document.getElementById('baja-junction-impact'); if (el) el.remove(); } catch (e) { } };

(async () => {
    // ---- A SKIP: THE EXON IT SPANS IS GONE ------------------------------------------------
    clear();
    let r = await run({ d: 1099, a: 3000, kind: 'skip', exon: 2, mag: 0.23 });
    ok(r.ok && r.dropped.join(',') === '2', 'the exon the arc spans is dropped: ' + r.dropped.join(','));
    ok(TRANSLATED.length === 3, 'and the isoform translated is the rest: ' + TRANSLATED.length + ' exons');
    ok(/Frameshift|In frame/.test(r.headline), 'with a consequence: ' + r.headline);
    ok(r.nmd === 'nmd' && /premature termination/.test(r.headline),
       'and the NMD call from the same rules the exon menu uses');
    ok(/exon 2 spliced out entirely/.test(r.lines.join(' ')), 'the reasoning says what went');

    // HOW OFTEN IS NOT WHAT. The same consequence at 3% and at 97% is not the same finding,
    // so the rate is carried and kept apart from the consequence.
    ok(r.rate === 0.23, 'the arc’s own magnitude comes through: ' + r.rate);
    ok(/23%/.test(panel()) && /separate question/.test(panel()),
       'and the window keeps it apart from what the splice does');

    // ---- A CRYPTIC SITE: THE EXON IS TRIMMED, NOT LOST --------------------------------------
    clear();
    r = await run({ d: 2050, a: 3000, kind: 'new', annotated: false });
    ok(r.dropped.length === 0 && r.trimmed.length === 1, 'nothing is dropped, one exon is trimmed');
    ok(r.trimmed[0].exon === 2 && r.trimmed[0].was === 100 && r.trimmed[0].now === 51,
       'to the part outside the arc: ' + JSON.stringify(r.trimmed[0]));
    ok(TRANSLATED.length === 4, 'so the isoform still has four exons');
    ok(TRANSLATED[1].xf === 2050, 'the trimmed one ending where the new donor is: ' + TRANSLATED[1].xf);
    ok(/not in the annotation/.test(panel()),
       'and the window says the junction is not one the transcript carries');

    // An acceptor moved into an exon trims it from the other end.
    clear();
    r = await run({ d: 2099, a: 3050, kind: 'new', annotated: false });
    ok(r.trimmed.length === 1 && r.trimmed[0].exon === 3 && r.trimmed[0].now === 50,
       'a late acceptor trims the exon it lands in: ' + JSON.stringify(r.trimmed[0]));

    // ---- AN ARC OVER TWO EXONS -------------------------------------------------------------
    clear();
    r = await run({ d: 1099, a: 4000, kind: 'skip' });
    ok(r.dropped.join(',') === '2,3', 'an arc over two exons drops both: ' + r.dropped.join(','));

    // ---- THE CANONICAL JUNCTION IS AN ANSWER -------------------------------------------------
    // An arc over an intron the transcript already splices out changes nothing, and saying
    // "no impact" without saying why reads as a calculation that failed.
    clear();
    said.length = 0;
    r = await run({ d: 1099, a: 2000, kind: 'junction' });
    ok(r.ok && r.outcome === 'unchanged', 'the annotated junction is reported as unchanged');
    // SHORT, BECAUSE IT IS THE COMMONEST ARC ON THE PLOT. Most arcs on a sashimi track
    // are the annotated junction, so this sentence is read dozens of times in a sitting.
    // The first version explained at length why nothing had happened, which is the right
    // instinct for a refusal and the wrong one for a complete answer.
    ok(last().trim() === 'Annotated splicing, no change.', 'in four words: ' + last().trim());
    ok(last().length < 40, 'and not a paragraph about why nothing happened');
    ok(!document.getElementById('baja-junction-impact'),
       'and no window of consequences for a splice that has none');

    // ---- WHAT IS REFUSED ----------------------------------------------------------------------
    said.length = 0;
    r = await run({ kind: 'skip' });
    ok(!r.ok && r.why === 'no coordinates', 'an arc with no coordinates is refused');
    RAW_OVERRIDE = { ok: false, reason: 'no start codon on this transcript' };
    said.length = 0;
    r = await run({ d: 1099, a: 3000 });
    ok(!r.ok && /start codon/.test(r.why), 'and a transcript with no reading frame says why');
    ok(/cannot be read as a protein change/.test(last()), 'out loud: ' + last());
    RAW_OVERRIDE = null;

    // ---- THE PRESS -----------------------------------------------------------------------------
    // The hit test, lifted from the editor so this is the arithmetic that ships.
    const src = fs.readFileSync('baja/manchester/menu/layer-row-press.js', 'utf8');
    const aStart = src.indexOf('const arcHome = (g) => {');
    const aEnd = src.indexOf('\n        };', src.indexOf('const arcAt = (g0, p) => {'));
    const block = src.slice(aStart, aEnd + '\n        };'.length);
    const arcAt = new Function(block + '\nreturn arcAt;')();

    // WHERE THIS TEST LIVES IS THE WHOLE BUG, THREE TIMES OVER.
    //
    //   1. inside graph.getTrack(x, y) >= 0, which asks whose ROW the pointer is in, while
    //      an arc is drawn above its track and often most of the canvas above it;
    //   2. on mouse-UP, which runs after showContextMenu and is skipped outright whenever a
    //      menu is already on screen;
    //   3. on mouse-DOWN through the graph's own listeners and pressPx -- which measures in
    //      CSS pixels while the canvas is painted in its backing store. On a scaled display
    //      those differ by the device pixel ratio, so every arc read as far from a pointer
    //      sitting on it.
    //
    // layer-row-press.js exists for exactly this: a window listener in the capture phase
    // that converts the press with el.width / r.width and tests it against where things
    // were painted. The layer rows and the "?" buttons are there for the same reasons.
    ok(/toCanvas/.test(src) && /el\.width \/ r\.width/.test(src),
       'the arc test lives where the press is converted to CANVAS pixels, scaling included');
    const mo = fs.readFileSync('baja/manchester/menu/mouse-over-highlight.js', 'utf8');
    ok(mo.indexOf('junction-impact') < 0,
       'and nowhere else: one answer to where a press on an arc goes');
    ok(/hit-tested in layer-row-press\.js/.test(mo),
       'with a line where it used to be saying where it went');
    ok(src.indexOf('const arc = arcAt(g, p);') < src.indexOf('const helpLayer = helpAt(g, p);'),
       'an arc is drawn over the track furniture, so it is asked first');

    // ---- AND BEFORE ANYTHING ABOUT MENUS ---------------------------------------------------------
    // The second half of why no press ever landed. overCanvasMenu opens with "is any menu
    // visible anywhere", with no bounds on it, so while the track's layer list is up -- and
    // it is up in every screenshot of this editor -- every press that was not on a layer
    // row returned before the arc was looked at. It is also why both attempts in
    // mouse-over-highlight.js failed: that handler runs inside if (!graph.menuVisible()).
    ok(src.indexOf('const arc = arcAt(g, p);') < src.indexOf('if (overCanvasMenu(g, p)) {'),
       'the arc is asked before the menu gate that discards presses while any menu is open');
    ok(/if \(!insideCanvasMenu\(g, p\)\) \{/.test(src),
       'giving way only to a menu the pointer is actually inside');
    const bounds = src.slice(src.indexOf('const insideCanvasMenu = (g, p) =>'),
        src.indexOf('const overCanvasMenu = (g, p) =>'));
    ok(!/menuVisible/.test(bounds),
       'and that test asks WHERE a menu is, not WHETHER one is open: ' + bounds.length + ' chars');
    ok(/__bounds/.test(bounds), 'by its painted bounds');

    // preventDefault does nothing in a passive listener, and Chrome said so on every press:
    // a press this file consumed was consumed only halfway, so the canvas panned under the
    // menu it opened.
    ok(/pointerdown', onPress, \{ capture: true, passive: false \}/.test(src),
       'the press listener is registered non-passive, so preventDefault is real');
    ok(/mousedown', onPress, \{ capture: true, passive: false \}/.test(src),
       'both of them, since either may be the one the browser sends');
    // The press is consumed before the menu is opened, so the canvas neither pans nor
    // deselects from it. Both halves, in that order, within the same branch.
    const arcBranch = src.slice(src.indexOf('const arc = arcAt(g, p);'),
        src.indexOf('// The \"?\" after a layer'));
    ok(/e\.stopImmediatePropagation\(\);/.test(arcBranch) && /e\.preventDefault\(\);/.test(arcBranch),
       'and a press it takes does not also pan the canvas');
    ok(arcBranch.indexOf('e.stopImmediatePropagation();') < arcBranch.indexOf('junction-menu'),
       'consumed before the menu opens, not after');

    // ---- WHICH OF THE TWO GRAPHS THE STAMPS ARE ON ------------------------------------------
    // A layer is drawn by gene.js as plot.draw(this.graph), so drawSashimi stamps the INNER
    // graph, while this handler is handed the object that WRAPS it. Reading the stamps off
    // the outer one found undefined every time: a hit test that can only say no, however
    // right the geometry is. The same mistake was made once already here with the
    // track-link painters, and the fix was the same -- ask both.
    ok(/const arcHome = \(g\) =>/.test(src), 'the stamps are looked for on both graphs');
    ok(/\[g, g && g\.graph, g && g\.graph && g\.graph\.graph\]/.test(src),
       'the wrapper, the one inside it, and one more in case');

    // An arc centred at (500, 400) with radius 200: its crest is at (500, 200).
    const j = { d: 1, a: 2 };
    const nowPx = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    const tr = { name: 'DNM1' };
    const arc = { track: tr, j: j, cx: 500, cy: 400, r: 200, t: nowPx,
        a0: -Math.PI * 0.75, a1: -Math.PI * 0.25 };
    const G = { __arcHits_transient_: [arc], __arcHitsAt_transient_: nowPx };
    const at = (x, y) => arcAt(G, { x: x, y: y });
    // The shape the editor actually has: an outer object with the drawn one inside it.
    const WRAPPED = { name: 'gene', graph: G };
    ok(arcAt(WRAPPED, { x: 500, y: 200 }) === arc,
       'an arc stamped on the inner graph is found from the outer one, which is the object '
       + 'this handler is given');
    ok(arcAt({ graph: { graph: G } }, { x: 500, y: 200 }) === arc, 'and one further in');
    ok(arcAt({ name: 'nothing' }, { x: 500, y: 200 }) === null,
       'while a graph with no arcs anywhere is still a miss, not a crash');
    ok(at(500, 200) === arc, 'a press on the crest of the arc finds it');
    ok(at(500, 207) === arc, 'and a few pixels off it, since an arc is a thin line');
    ok(at(500, 240) === null, 'well away from it finds nothing');
    // The rest of the circle is not the arc: it runs under the track and off the screen.
    ok(at(500, 600) === null, 'the far side of the same circle is not a hit');
    ok(at(300, 400) === null, 'nor its sides');

    // ---- STALE AGAINST THE LAST DRAW, NEVER AGAINST THE CLOCK ------------------------------
    // THIS was the actual bug, through all three homes, and the geometry was never wrong.
    // The rule used to be "stamped within 400 ms of now", and a canvas does not redraw
    // while nobody is touching it: it draws on wake and sits there. Read the screen, move
    // the pointer, press -- the stamps are seconds old, nothing has moved, every one of
    // them is exactly right, and all of them were thrown away for being old. The longer
    // you looked before pressing, the surer the failure.
    const idle = { __arcHits_transient_: [{ track: tr, j: j, cx: 500, cy: 400, r: 200,
        t: nowPx - 30000, a0: -Math.PI * 0.75, a1: -Math.PI * 0.25 }],
        __arcHitsAt_transient_: nowPx - 30000 };
    ok(arcAt(idle, { x: 500, y: 200 }) !== null,
       'an arc drawn thirty seconds ago on a canvas that has not redrawn since is still '
       + 'under the pointer, and is still pressable');

    // What makes a stamp stale is a NEWER draw that did not restamp it: a layer hidden,
    // removed or scrolled out leaves its last stamps behind while the rest refresh.
    ok(arcAt({ __arcHits_transient_: [Object.assign({}, arc, { t: nowPx - 5000 })],
        __arcHitsAt_transient_: nowPx }, { x: 500, y: 200 }) === null,
       'an arc from a layer that did not draw in the latest pass is not hit');
    // Within one pass several layers stamp a few milliseconds apart, and none of them is
    // stale against the others.
    ok(arcAt({ __arcHits_transient_: [Object.assign({}, arc, { t: nowPx - 40 })],
        __arcHitsAt_transient_: nowPx }, { x: 500, y: 200 }) !== null,
       'and layers stamping milliseconds apart in one pass are all current');
    // The rule the "?" buttons have always used, which is why they work on an idle canvas.
    ok(/__decorHelpLastDraw/.test(src) && /hr\.t < last - 300/.test(src),
       'the same rule helpAt uses, in the same file');
    ok(!/now - \(e2\.t/.test(src) && !/now - \(g\.__arcHitsAt_transient_/.test(src),
       'and no comparison to the clock is left in the arc test');

    // Two tracks' arcs share the list, and the nearer curve answers.
    const other = { track: { name: 'DNM3' }, j: { d: 9, a: 10 }, cx: 500, cy: 900, r: 200,
        t: nowPx, a0: -Math.PI * 0.75, a1: -Math.PI * 0.25 };
    const G2 = { __arcHits_transient_: [other, arc], __arcHitsAt_transient_: nowPx };
    ok(arcAt(G2, { x: 500, y: 200 }) === arc,
       'with several tracks drawing arcs, the one under the pointer answers');
    ok(arcAt(G2, { x: 500, y: 700 }).track.name === 'DNM3',
       'and the other one when the pointer is on it');

    // ---- AND WHEN IT MISSES, IT SAYS WHY ---------------------------------------------------------
    // Three states look identical from the chair, and guessing between them has cost three
    // deploys. Every press records which one it was where __bajaLayerRowInfo() reads.
    ok(/const arcMiss = \(g0, p\) =>/.test(src), 'a missed press records what it had to work with');
    ok(/on: arcHome\(g0\) === g0 \? 'outer'/.test(src),
       'including WHICH graph the stamps were found on, since no arcs and arcs on the other '
       + 'object look identical from the chair and that is what cost five deploys');
    ok(['stamped:', 'fromLastDraw:', 'nearestPx:', 'onDrawnSpan:'].every((k) => src.indexOf(k) >= 0),
       'how many arcs were stamped, how many of them the latest draw pass stamped, how near '
       + 'the closest came, and whether the press was on its drawn span rather than on the '
       + 'rest of the circle');
    ok(/rec\.arcs = arcMiss\(g, p\);/.test(src), 'on every press, hit or miss');

    // ---- THE STAMPS DO NOT PILE UP ------------------------------------------------------
    // The first version reset them only after a 120 ms gap between frames, which during a
    // pan or any continuous redraw never happens: every frame APPENDED a few hundred more,
    // and the tracks carrying the most junctions were the first to stop drawing. So this
    // drives the real reset and the real push, as drawSashimi runs them, over many frames.
    const lay = fs.readFileSync('baja/bio/track-layer.js', 'utf8');
    const resetRaw = lay.slice(lay.indexOf('const __prev = graph.__arcHits_transient_;'),
        lay.indexOf('for (let j of __ordered) {'));
    // Without the try/catch that wraps it in the file, whose opening brace is above the slice.
    // `this` in the file is the layer being drawn; here it is the one passed in.
    const reset = resetRaw.slice(0, resetRaw.indexOf('} catch (e) { }'))
        .replace('e.layer !== this', 'e.layer !== self');
    const push = lay.slice(lay.indexOf('graph.__arcHits_transient_.push({'),
        lay.indexOf('} catch (e) { }', lay.indexOf('graph.__arcHits_transient_.push({')));
    const frame = new Function('graph', 'self', 'track', 'n', `
        ${reset}
        for (let i = 0; i < n; i++) {
            const j = { d: i, a: i + 1 }, centerX = 0, centerY = 0, radius = 1,
                aL = 0, aR = 1, x1 = 0, x2 = 1, isGhost = false, isSkip = false;
            ${push.replace('layer: this', 'layer: self')}
        }`);
    const g3 = {}, layerA = { id: 'A' }, layerB = { id: 'B' };
    for (let f = 0; f < 50; f++) { frame(g3, layerA, track, 200); frame(g3, layerB, track, 200); }
    ok(g3.__arcHits_transient_.length === 400,
       'fifty frames of two layers with two hundred junctions each leave four hundred stamps, '
       + 'not twenty thousand: ' + g3.__arcHits_transient_.length);
    frame(g3, layerA, track, 3);
    ok(g3.__arcHits_transient_.length === 203,
       'and redrawing one layer replaces only its own: ' + g3.__arcHits_transient_.length);
    ok(g3.__arcHits_transient_.filter((e) => e.layer === layerB).length === 200,
       'the other layer in the same frame keeps its arcs');
    ok(/_transient_$/.test('__arcHits_transient_') && /__arcHits_transient_/.test(lay),
       'and the key ends in _transient_, so the saver does not try to write the canvas '
       + 'geometry, the layer and the track into the file');

    const layer = fs.readFileSync('baja/bio/track-layer.js', 'utf8');
    ok(/WHERE THIS ARC WAS JUST DRAWN/.test(layer), 'the renderer stamps what it drew');

    // ---- AND THE ONE UNDER THE POINTER IS LIT -------------------------------------------------
    // Nothing on screen said an arc could be pressed: it is one line among forty. The glow
    // answers that before anyone clicks, and it is also the honest readout of this hit
    // test -- a highlight that follows the pointer means the press will land, and one that
    // never appears means it was never going to, which is a question answered by moving
    // the mouse rather than by a deploy.
    const glow = layer.slice(layer.indexOf('THE ARC UNDER THE POINTER, LIT FROM BEHIND'),
        layer.indexOf('ctx.setLineDash([]);\n                ctx.restore();'));
    ok(/__arcHover_transient_/.test(glow), 'the renderer asks which arc is hovered');
    ok(/_transient_/.test('__arcHover_transient_'),
       'on a key the saver leaves out, since it is a pointer position and not a design');
    const seq = [...glow.matchAll(/ctx\.(arc|stroke)\(/g)].map((m) => m[1]).join(',');
    ok(seq.indexOf('arc,stroke') === 0,
       'the glow is stroked BEFORE the arc, so it sits under it: ' + seq);
    ok(/\+ 9;/.test(glow) && /globalAlpha = 0\.28/.test(glow),
       'wider and softer than the line, not instead of it');
    ok(!/__width = /.test(glow) && !/lineWidth = \(isGhost \? arcGhostWidth : __width\) \+ 9;[\s\S]*__width =/.test(glow),
       'and the arc keeps its own width: thickening the hovered line would be saying its '
       + 'magnitude had changed, on a plot where width IS magnitude');
    ok(/shadowColor = donorColor/.test(glow),
       'the shadow takes a colour string: assigning the arc gradient to it is ignored, '
       + 'which is a glow that silently never appears');

    const press = fs.readFileSync('baja/manchester/menu/layer-row-press.js', 'utf8');
    const move = press.slice(press.indexOf('const onMove = (e) =>'));
    ok(/AN ARC UNDER THE POINTER LIGHTS UP/.test(move), 'the hover is tracked on pointer move');
    ok(/if \(was !== now\)/.test(move), 'and repaints only when it changes, not on every move');
    ok(/el\.style\.cursor = \(h1 \|\| h2\) \? 'pointer' : '';/.test(move),
       'with the cursor saying it too, set once from the arcs and the domain bars together');
    ok(/arcHome\(g\)/.test(move),
       'on whichever of the two graphs the arcs were stamped, like the press');
    ok(/junction-menu\.js/.test(src),
       'and the press opens that junction\u2019s menu, whose first item is the impact');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
