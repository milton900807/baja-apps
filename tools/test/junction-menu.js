// WHAT YOU CAN DO WITH A SPLICING EVENT, FROM THE ARC ITSELF.
//
//     node tools/test/junction-menu.js
//
// Pressing an arc went straight to its consequence for the protein. That is the first
// question about a splicing event and not the only one: the others are the ones you have
// while looking at the plot -- take this event off it, and get me to either end of it. A
// junction can span tens of kilobases, so its two ends are never on screen together and
// never at a zoom where the sequence can be read.
//
// The ends are named in TRANSCRIPT order. On a minus-strand track the donor is the larger
// coordinate, so "the beginning" is the right-hand end on screen; naming them left and
// right would be honest about the picture and wrong about the biology.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let framed = null, impacted = null, numbered = null, isoformed = null;
const load = async (p, ...a) => {
    if (/editor-capabilities\.js$/.test(p)) {
        return { frameRange: async (t, lo, hi) => { framed = { track: t, lo: lo, hi: hi }; } };
    }
    if (/junction-impact\.js$/.test(p)) { impacted = a[2]; return { ok: true }; }
    if (/junction-numbers\.js$/.test(p)) { numbered = a[2]; return { ok: true }; }
    if (/junction-isoforms\.js$/.test(p)) { isoformed = a[2]; return { ok: true }; }
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const said = [];
let floated = null, sided = null;
const mkGraph = (opts) => Object.assign({
    setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m),
    wake() { }, rescale() { }, pushOntoHistory() { this.history = (this.history || 0) + 1; },
    showSideMenu(items, x, y, title) { if (items) sided = { items, title }; },
    openFloatingMenu(items, x, y, title) { floated = { items, x, y, title }; return true; }
}, opts || {});
const last = () => said[said.length - 1] || '';
const item = (label) => (floated.items || []).find((i) => i.label && i.label.indexOf(label) === 0);

const run = (graph, track, j, layer) =>
    load('baja/bio/splicing/junction-menu.js', graph, track, j, layer, { x: 400, y: 120 });

(async () => {
    // ---- THE FOUR THINGS YOU CAN DO ----------------------------------------------------------
    let j = { d: 128229311, a: 128233298, mag: 0.24, kind: 'skip' };
    let layer = { name: 'DNM1_psi_sashimi', junctions: [j, { d: 1, a: 2 }] };
    let track = { name: 'DNM1', strand: 1 };
    let graph = mkGraph();
    floated = null; said.length = 0;
    let opened = await run(graph, track, j, layer);
    ok(opened === true && !!floated, 'the press opens a menu at the arc, not a panel');
    ok(floated.x === 400 && floated.y === 120, 'where the arc was pressed');
    const labels = floated.items.filter((i) => i.label).map((i) => i.label);
    ok(labels.length === 7, 'with seven things on it: ' + labels.length);
    ok(/^Impact of this event/.test(labels[0]), labels[0]);
    ok(/^Quantify probabilities/.test(labels[1]), labels[1]);
    ok(/^Known isoforms with this event/.test(labels[2]), labels[2]);
    ok(/^Use this acceptor/.test(labels[3]), labels[3]);
    ok(/^Remove this splicing event/.test(labels[4]), labels[4]);
    ok(/^Go to the beginning/.test(labels[5]), labels[5]);
    ok(/^Go to the end/.test(labels[6]), labels[6]);
    ok(/128,229,311/.test(labels[5]) && /128,233,298/.test(labels[6]),
       'each end carrying the coordinate it will go to, so which way it went is visible');
    ok(/24%/.test(floated.title) && /128,229,311/.test(floated.title),
       'and the title saying which event this is: ' + floated.title);

    // ---- IMPACT ------------------------------------------------------------------------------
    impacted = null;
    await item('Impact').click();
    ok(impacted === j, 'the first item asks the same question the press used to ask');

    // ---- THE NUMBERS, AND WHAT IS KNOWN ------------------------------------------------------
    // The figure on an arc sets its width and opacity and is the one thing about it nobody
    // can check; whether anyone has seen the isoform is the literature, not the sequence.
    // Two different questions, so two items, and neither one is the impact panel.
    numbered = null; isoformed = null;
    await item('Quantify probabilities').click();
    ok(numbered === j, 'the numbers item asks about this junction');
    await item('Known isoforms').click();
    ok(isoformed === j, 'and so does the isoform lookup');

    // ---- GO TO EITHER END --------------------------------------------------------------------
    framed = null; said.length = 0;
    await item('Go to the beginning').click();
    ok(framed && framed.lo === 128229311 && framed.hi === 128229311,
       'the beginning is framed through the same frameRange every other go-to uses, so '
       + 'arriving from an arc looks like arriving from the prompt box');
    ok(framed.track === track, 'on the arc’s own track');
    ok(/the beginning of this splice/.test(last()), 'and says where it went: ' + last().slice(0, 60));
    framed = null;
    await item('Go to the end').click();
    ok(framed && framed.lo === 128233298, 'and the end is the other one');

    // TRANSCRIPT ORDER, NOT GENOMIC. On a minus-strand track the donor is the larger
    // coordinate: the beginning of the splice is the right-hand end on screen.
    const jm = { d: 128233298, a: 128229311, mag: 0.5 };
    floated = null; said.length = 0;
    await run(mkGraph(), { name: 'DNM3', strand: -1 }, jm, { name: 'L', junctions: [jm] });
    framed = null;
    await item('Go to the beginning').click();
    ok(framed.lo === 128233298,
       'minus strand: the beginning is the donor, which is the LARGER coordinate');
    ok(/minus strand/.test(last()) && /right-hand end/.test(last()),
       'said out loud, since the label would otherwise look like it went the wrong way');

    // ---- REMOVING THE EVENT ----------------------------------------------------------------------
    graph = mkGraph();
    j = { d: 10, a: 20, mag: 0.9 };
    const other = { d: 30, a: 40 };
    layer = { name: 'DNM1_psi_sashimi', junctions: [j, other] };
    graph.__arcHits_transient_ = [{ j: j }, { j: other }];
    graph.__arcHover_transient_ = j;
    floated = null; said.length = 0;
    await run(graph, track, j, layer);
    await item('Remove').click();
    ok(layer.junctions.length === 1 && layer.junctions[0] === other,
       'the event comes off the LAYER, which is the thing that is saved');
    ok(graph.history === 1, 'with history taken first, so undo puts it back');
    ok(graph.__arcHits_transient_.length === 1 && graph.__arcHits_transient_[0].j === other,
       'its stamp goes too: a stamp pointing at a junction that no longer exists would '
       + 'still answer a press until the next frame');
    ok(graph.__arcHover_transient_ === null, 'and nothing is left hovered');
    ok(/Removed the splice at 10–20/.test(last()), 'said plainly: ' + last().slice(0, 40));
    ok(/1 event left/.test(last()), 'with what is left');
    ok(/not out of the data the model returned/.test(last()),
       'and what it did NOT do, since removing an arc from a plot is not a finding about '
       + 'the transcript: ' + last().slice(-120));
    ok(/Undo puts it back/.test(last()), 'plus the way back');

    // Removing the same event twice is a thing that happens with a menu left open.
    said.length = 0;
    await item('Remove').click();
    ok(/no longer on the layer/.test(last()),
       'a second removal says so rather than removing something else: ' + last().slice(0, 50));
    ok(layer.junctions.length === 1, 'and removes nothing');

    // An arc whose layer this cannot edit refuses by name rather than appearing to work.
    graph = mkGraph(); floated = null; said.length = 0;
    await run(graph, track, { d: 1, a: 2 }, null);
    await item('Remove').click();
    ok(/not held by a layer this can edit/.test(last()), 'no layer, no removal: ' + last());

    // ---- WHAT IS REFUSED ---------------------------------------------------------------------------
    said.length = 0;
    const no = await run(mkGraph(), track, { kind: 'skip' }, layer);
    ok(no === false && /no coordinates/.test(last()), 'an arc with no coordinates: ' + last());

    // ---- THE FALLBACK -------------------------------------------------------------------------------
    sided = null;
    const plain = mkGraph({ openFloatingMenu: null });
    await run(plain, track, { d: 10, a: 20 }, layer);
    ok(sided && sided.items.length === 8,
       'with no floating menu the side menu still gets the items, rather than the press '
       + 'doing nothing');

    // ---- AND THE PRESS GOES HERE NOW -----------------------------------------------------------------
    const press = fs.readFileSync('baja/manchester/menu/layer-row-press.js', 'utf8');
    ok(/junction-menu\.js/.test(press), 'the press opens the menu');
    ok(!/junction-impact\.js/.test(press),
       'and not the panel directly, which is now the menu’s first item');
    ok(/arc\.layer/.test(press), 'handing over the layer the arc was drawn from, so it can be edited');
    const lay = fs.readFileSync('baja/bio/track-layer.js', 'utf8');
    ok(/layer: this/.test(lay), 'which the stamp has been carrying all along');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
