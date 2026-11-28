// A DOMAIN OR A SITE ANSWERS THE SAME FOUR QUESTIONS AN ARC DOES.
//
//     node tools/test/domain-menu.js
//
// Pressing a CDD bar opened its panel and that was all there was. The other three are the
// ones you have while looking at the plot: take it off, and get me to either end of it. A
// GTPase domain runs for hundreds of residues, so its two ends are rarely on screen
// together.
//
// The bar is found by the rectangle it was PAINTED as, not by mapping its y through the
// track's grid: a layer draws through its own tgraph whose y range is not the track's,
// which put the hit band where the bar is not. That bug was found once already here for
// the motif lanes, and this is the same registry and the same fix.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let framed = null, paneled = null;
const load = async (p, ...a) => {
    if (/editor-capabilities\.js$/.test(p)) {
        return { frameRange: async (t, lo, hi) => { framed = { track: t, lo: lo, hi: hi }; } };
    }
    if (/cdd-domain-panel\.js$/.test(p)) { paneled = a[0]; return true; }
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const said = [];
let floated = null;
const mkGraph = (o) => Object.assign({
    setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m),
    wake() { }, rescale() { }, pushOntoHistory() { this.history = (this.history || 0) + 1; },
    showSideMenu() { }, openFloatingMenu(items, x, y, title) { floated = { items, x, y, title }; return true; }
}, o || {});
const last = () => said[said.length - 1] || '';
const item = (t) => (floated.items || []).find((i) => i.label && i.label.indexOf(t) === 0);

(async () => {
    // ---- FOUND BY THE RECTANGLE IT WAS PAINTED AS ---------------------------------------------
    const press = fs.readFileSync('baja/manchester/menu/layer-row-press.js', 'utf8');
    const block = press.slice(press.indexOf('const cddAt = (g0, p) => {'),
        press.indexOf('// WHERE a canvas-painted menu is'));
    const cddAt = new Function(press.slice(press.indexOf('const cddHome = (g) => {'),
        press.indexOf('// WHERE a canvas-painted menu is')) + '\nreturn cddAt;')();

    const mkIv = (x, y, w, h) => ({ __px: { x: x, y: y, w: w, h: h } });
    const tr = { name: 'DNM1', strand: 1 };
    const domIv = mkIv(100, 200, 400, 12);
    const siteIv = mkIv(300, 206, 9, 12);
    const dom = { track: tr, kind: 'domain', x1: 1000, x2: 4000, iv: domIv,
        rec: { name: 'DYNc' }, layer: { name: 'DNM1_domains', intervals: [domIv, siteIv] } };
    const site = { track: tr, kind: 'site', x1: 2000, x2: 2008, iv: siteIv,
        rec: { name: 'GTP/Mg2+ binding site' }, layer: dom.layer };
    const G = { __cddIntervals: [dom, site] };

    ok(cddAt(G, { x: 150, y: 206 }) === dom, 'a press on the domain bar finds the domain');
    ok(cddAt(G, { x: 150, y: 214 }) === dom, 'anywhere down its depth');
    ok(cddAt(G, { x: 150, y: 260 }) === null, 'and well below it, nothing');
    ok(cddAt(G, { x: 50, y: 206 }) === null, 'outside its span, nothing');
    // A SITE WINS A TIE WITH THE DOMAIN IT SITS INSIDE: a domain is reachable anywhere
    // along its hundreds of residues, the site only here.
    ok(cddAt(G, { x: 304, y: 210 }) === site, 'a press where both overlap is the site');
    // The two-graphs rule again, which cost five deploys on the arcs.
    ok(cddAt({ graph: G }, { x: 150, y: 206 }) === dom,
       'and the registry is found on the inner graph as well as the outer');

    // ---- THE FOUR THINGS YOU CAN DO ----------------------------------------------------------------
    let graph = mkGraph();
    floated = null; said.length = 0;
    const open = (g, t, en) => load('baja/bio/protein/domain-menu.js', g, t, en, { x: 10, y: 20 });
    let opened = await open(graph, tr, dom);
    ok(opened === true && !!floated, 'pressing a domain opens a menu at the bar');
    const labels = floated.items.filter((i) => i.label).map((i) => i.label);
    ok(labels.length === 4, 'with four things on it: ' + labels.join(' | '));
    ok(/^What this domain is/.test(labels[0]), labels[0]);
    ok(/^Remove this domain/.test(labels[1]), labels[1]);
    ok(/^Go to the beginning · 1,000/.test(labels[2]), labels[2]);
    ok(/^Go to the end · 4,000/.test(labels[3]), labels[3]);
    ok(/DYNc/.test(floated.title) && /3,001 nt/.test(floated.title),
       'titled by what it is and how long: ' + floated.title);

    paneled = null;
    await item('What this domain').click();
    ok(paneled === dom.rec, 'the first item opens what the press used to open');

    framed = null;
    await item('Go to the beginning').click();
    ok(framed && framed.lo === 1000 && framed.track === tr,
       'the beginning is framed through the same frameRange every other go-to uses');
    await item('Go to the end').click();
    ok(framed.lo === 4000, 'and the end is the other one');

    // A site is named a site, not a domain: the two are different things and the menu says
    // which one the press landed on.
    floated = null;
    await open(mkGraph(), tr, site);
    ok(/^What this site is/.test(floated.items[0].label), floated.items[0].label);
    ok(/^Remove this site/.test(floated.items[1].label), floated.items[1].label);

    // ---- ENDS IN TRANSCRIPT ORDER -----------------------------------------------------------------
    floated = null; said.length = 0;
    await open(mkGraph(), { name: 'DNM3', strand: -1 }, dom);
    framed = null;
    await item('Go to the beginning').click();
    ok(framed.lo === 4000, 'minus strand: the beginning of a domain is the LARGER coordinate');
    ok(/right-hand end/.test(last()), 'and the message says which end of the screen that is');

    // ---- TAKING ONE OFF THE PLOT --------------------------------------------------------------------
    graph = mkGraph();
    graph.__cddIntervals = [dom, site];
    graph.__cddHover_transient_ = domIv;
    const layer = dom.layer;
    floated = null; said.length = 0;
    await open(graph, tr, dom);
    await item('Remove this domain').click();
    ok(layer.intervals.length === 1 && layer.intervals[0] === siteIv,
       'the bar comes off the LAYER, which is the thing that is saved');
    ok(graph.history === 1, 'with history taken first, so undo puts it back');
    ok(graph.__cddIntervals.length === 1 && graph.__cddIntervals[0] === site,
       'and its registry entry goes with it: an entry pointing at a bar nobody draws any '
       + 'more is a press that opens a menu for something invisible');
    ok(graph.__cddHover_transient_ === null, 'nothing is left hovered');
    ok(/Removed DYNc/.test(last()), 'said by name: ' + last().slice(0, 40));
    ok(/not out of CDD/.test(last()),
       'and what it did NOT do, since removing a bar is not a finding about the protein');

    said.length = 0;
    await item('Remove this domain').click();
    ok(/removed already/.test(last()), 'a second removal says so rather than removing something else');

    // ---- WHAT IS REFUSED ------------------------------------------------------------------------------
    said.length = 0;
    const no = await open(mkGraph(), tr, { rec: {}, kind: 'domain' });
    ok(no === false && /no coordinates/.test(last()), 'a bar with no coordinates: ' + last());

    // ---- AND THE HOVER --------------------------------------------------------------------------------
    const lay = fs.readFileSync('baja/bio/track-layer.js', 'utf8');
    ok(/THE BAR UNDER THE POINTER, LIT FROM BEHIND/.test(lay), 'a hovered bar is lit');
    ok((lay.match(/this\.drawHoverGlow\(ctx, graph, int\);/g) || []).length === 2,
       'from BOTH interval loops, since there are two in that file and a glow in one is a '
       + 'hover that works on half the layers: '
       + ((lay.match(/this\.drawHoverGlow\(ctx, graph, int\);/g) || []).length));
    const glow = lay.slice(lay.indexOf('drawHoverGlow(ctx, graph, int) {'),
        lay.indexOf('drawSashimi(tgraph, graph, track) {'));
    ok(/fillRect\(px\.x - pad/.test(glow), 'under the bar and wider, not instead of it');
    ok(/\[graph, graph && graph\.graph\]/.test(glow),
       'reading the hover off whichever graph carries it, like everything else here');
    const move = press.slice(press.indexOf('const onMove = (e) =>'));
    ok(/cddHome\(g\)/.test(move) && /__cddHover_transient_ = nowD/.test(move),
       'the hover is tracked on pointer move');
    ok(/el\.style\.cursor = \(h1 \|\| h2\)/.test(move),
       'and the cursor is set once from both, since two blocks each writing it meant '
       + 'whichever ran second cleared the other');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
