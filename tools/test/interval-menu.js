// A THING DRAWN ON A LAYER, PRESSED.
//
//     node tools/test/interval-menu.js
//
// The arcs and the CDD bars each got a menu because each had a registry behind it saying
// what a press had landed on. An RBP binding site, a motif lane, an element somebody drew
// had none, and a press on one did nothing at all.
//
// No registry is needed. TrackLayer records the rectangle it painted on every interval it
// draws, so the thing under the pointer is found by looking at what is ON THE SCREEN
// rather than at whatever bookkeeping the layer that drew it happened to keep. That covers
// layers written since, and layers nobody had thought of when this was written.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let opsCalls = [], focused = null, helped = null;
const load = async (p, ...a) => {
    if (/layer-ops\.js$/.test(p)) { opsCalls.push(a[1]); return { ok: true, matched: 1 }; }
    if (/focus-layer\.js$/.test(p)) { focused = a[1]; return true; }
    if (/decor-help\.js$/.test(p)) { helped = a[0]; return true; }
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const said = [];
let floated = null;
const mkGraph = (o) => Object.assign({
    setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m),
    wake() { }, rescale() { }, pushOntoHistory() { this.history = (this.history || 0) + 1; },
    showSideMenu() { },
    openFloatingMenu(items, x, y, title) { floated = { items, x, y, title }; return true; }
}, o || {});
const last = () => said[said.length - 1] || '';
const item = (t) => (floated.items || []).find((i) => i.label && i.label.indexOf(t) === 0);

(async () => {
    // ---- FOUND BY WHAT IS ON THE SCREEN -------------------------------------------------------
    const press = fs.readFileSync('baja/manchester/menu/layer-row-press.js', 'utf8');
    const ivAt = new Function(press.slice(press.indexOf('const ivAt = (g0, p) => {'),
        press.indexOf('\n        };', press.indexOf('const ivAt = (g0, p) => {')) + 11)
        + '\nreturn ivAt;')();

    const mkIv = (x, y, w, h, extra) => Object.assign({ __px: { x, y, w, h } }, extra || {});
    const wide = mkIv(100, 200, 400, 10, { label: 'FUS cluster', x1: 1000, x2: 2000 });
    const narrow = mkIv(300, 200, 8, 10, { label: 'FUS site', x1: 1500, x2: 1507 });
    const layer = { name: 'DNM3_RBP_FUS', intervals: [wide, narrow] };
    const track = { name: 'DNM3', track_layers: [layer] };
    const G = { track: [track] };

    ok(ivAt(G, { x: 150, y: 205 }).iv === wide, 'a press on a bar finds it');
    ok(ivAt(G, { x: 150, y: 205 }).layer === layer, 'with the layer it belongs to');
    ok(ivAt(G, { x: 150, y: 205 }).track === track, 'and the track');
    ok(ivAt(G, { x: 150, y: 260 }) === null, 'away from it, nothing');
    // THE SMALLEST ONE WINS: lanes nest, and the big one is reachable along its whole
    // length while the small one is only here.
    ok(ivAt(G, { x: 304, y: 205 }).iv === narrow, 'a press where two overlap takes the smaller');
    // The two-graphs rule, which cost five deploys on the arcs.
    ok(ivAt({ graph: G }, { x: 150, y: 205 }).iv === wide, 'found from the outer graph too');
    // A layer that is not being drawn has nothing on screen to press.
    layer.hidden = true;
    ok(ivAt(G, { x: 150, y: 205 }) === null, 'a hidden layer is not pressable');
    layer.hidden = false;
    // An interval the renderer has not painted yet has no rectangle, and guessing one is
    // how the motif lanes ended up hit-testable in a band where no bar was.
    ok(ivAt({ track: [{ track_layers: [{ name: 'x', intervals: [{ x1: 1, x2: 2 }] }] }] },
        { x: 1, y: 1 }) === null, 'an unpainted interval is not hit');

    // ---- THE ITEM AND THE LAYER ARE DIFFERENT THINGS ---------------------------------------------
    let graph = mkGraph();
    floated = null; said.length = 0; opsCalls = [];
    const open = (g, t, L, iv) => load('baja/bio/layers/interval-menu.js', g, t, L, iv, { x: 5, y: 6 });
    let opened = await open(graph, track, layer, narrow);
    ok(opened === true && !!floated, 'pressing an item opens a menu at it');
    const labels = floated.items.filter((i) => i.label).map((i) => i.label);
    ok(labels.length === 9, 'with nine rows: ' + labels.join(' | '));
    ok(/FUS site/.test(floated.title) && /1,500/.test(floated.title),
       'titled by what was pressed: ' + floated.title);
    // One FUS site is not FUS, and removing the one you pressed when you meant the lane is
    // a mistake you only notice later.
    ok(labels.filter((l) => /this item/.test(l)).length === 3,
       'three rows name the ITEM: ' + labels.filter((l) => /this item/.test(l)).join(', '));
    ok(labels.filter((l) => /DNM3_RBP_FUS/.test(l)).length === 5,
       'five name the LAYER, by its name: '
       + labels.filter((l) => /DNM3_RBP_FUS/.test(l)).join(', '));

    // ---- COLOUR, GREY, REMOVE: THE ITEM -----------------------------------------------------------
    await item('Color this item').click();
    const sub = floated.items;
    ok(sub.length === 9 && sub[0].label === 'Red', 'colours open as their own menu');
    sub.find((c) => c.label === 'Violet').click();
    ok(/167, ?139, ?250/.test(narrow.color), 'the item takes the colour: ' + narrow.color);
    ok(graph.history === 1, 'with history first, so undo puts it back');

    floated = null; await open(graph, track, layer, narrow);
    await item('Grey out this item').click();
    ok(/148, ?163, ?184/.test(narrow.color), 'greying an item is a colour');
    ok(/not a statement about the data/.test(last()),
       'said to be a colour and nothing more: ' + last().slice(-50));

    floated = null; said.length = 0;
    await open(graph, track, layer, narrow);
    await item('Remove this item').click();
    ok(layer.intervals.length === 1 && layer.intervals[0] === wide, 'the item comes off the layer');
    ok(/1 left on it/.test(last()), 'with what is left: ' + last().slice(0, 50));
    ok(/not out of whatever produced it/.test(last()), 'and what it did not do');
    said.length = 0;
    await item('Remove this item').click();
    ok(/no longer on DNM3_RBP_FUS/.test(last()), 'a second removal says so rather than removing another');

    // ---- AND THE LAYER, THROUGH THE ONE FILE THAT DOES LAYERS -----------------------------------------
    // layer-ops.js already refuses to guess between hiding, greying and removing. This
    // menu offers them as three rows for the same reason, and does none of them itself.
    floated = null; opsCalls = [];
    await open(mkGraph(), track, layer, wide);
    await item('Hide DNM3_RBP_FUS').click();
    ok(opsCalls.length === 1 && opsCalls[0].action === 'hide' && opsCalls[0].match === 'DNM3_RBP_FUS',
       'hiding goes through layer-ops: ' + JSON.stringify(opsCalls[0]));
    ok(opsCalls[0].track === 'DNM3', 'naming the track, so two layers of the same name on '
       + 'different tracks are not both hit');
    await item('Remove DNM3_RBP_FUS').click();
    ok(opsCalls[1].action === 'remove', 'and so does removing');
    await item('Grey out DNM3_RBP_FUS').click();
    ok(opsCalls[2].action === 'color' && /148/.test(opsCalls[2].color),
       'greying the layer is a colour through the same file');

    // GREYING THIS LAYER AND FOCUSING ON IT ARE OPPOSITE OPERATIONS. focus-layer greys
    // everything ELSE, so using it for "grey this one" would grey the whole track and read
    // as a bug.
    focused = null;
    await item('Focus on DNM3_RBP_FUS').click();
    ok(focused === layer, 'focus goes to focus-layer, which greys the others');
    ok(opsCalls.length === 3, 'and is not confused with greying this one');

    // ---- WHAT IT IS ------------------------------------------------------------------------------------
    // Whatever the layer already knows beats anything this file could compose.
    floated = null; helped = null;
    layer.decor = { help: { title: 'FUS', rows: [], note: 'x' } };
    await open(mkGraph(), track, layer, wide);
    await item('What this is').click();
    ok(helped === layer, 'a layer with a help card answers with it');
    delete layer.decor;
    floated = null; said.length = 0;
    await open(mkGraph(), track, layer, wide);
    await item('What this is').click();
    ok(/FUS cluster/.test(last()) && /carries no explanation of its own/.test(last()),
       'and one without says what little is known: ' + last().slice(0, 60));

    // ---- REFUSALS AND WIRING ------------------------------------------------------------------------------
    said.length = 0;
    ok((await open(mkGraph(), track, null, null)) === false && /nothing under that press/.test(last()),
       'no item, no menu: ' + last());
    ok(/interval-menu\.js/.test(press), 'the press opens this menu');
    ok(press.indexOf('const dom = cddAt(g, p);') < press.indexOf('const iv = ivAt(g, p);'),
       'after the CDD test, so a domain keeps its own tailored menu');
    const move = press.slice(press.indexOf('const onMove = (e) =>'));
    ok(/ivAt\(g, p\)/.test(move), 'and the same items light up on hover');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
