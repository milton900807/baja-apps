// NOTHING FOUND IS NOT A DEAD END.
//
//     node tools/test/offer-to-add-when-nothing-found.js
//
// Typing an rsID that is not on the canvas ended at
//
//     cannot run: nothing on the canvas matches "rs752351930"
//
// over a lone Cancel button -- which answers a request to go to a variant by closing, while
// the editor has been able to place a variant named in words all along. The refusal was
// right about the canvas and wrong as an answer.
//
// whenStuck already exists for this ("a refusal with a way forward": it put an Open-it button
// beside Cancel when a model could not pick a track), so the fix is to let whenStuck depend on
// what was ASKED rather than being one fixed object per capability. What this pins down is the
// offer appearing for a variant, and -- the part that matters more -- NOT appearing for a
// missing compound or a misspelled track, because offering to add a variant called ASO-14 is
// worse than the refusal it replaces.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

const execd = [];
const load = async (p, ...a) => {
    // The placer itself is stubbed: what matters here is that the offer reaches it with the
    // query, not what the dialog does once it is open.
    if (/variant-from-prompt\.js$/.test(p)) { execd.push(a); return true; }
    const path = fs.existsSync(p) ? p : p + '.js';
    const src = fs.readFileSync(path, 'utf8');
    let f;
    try { f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {}); }
    catch (e) { return await new AF('exec', 'args', core + '\n' + src)(load, {}); }
    if (typeof f === 'function' && /^class[\s{]/.test(Function.prototype.toString.call(f))) return f;
    return f(...a);
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const mkTrack = (name, snps) => ({
    name: name, xi: 0, xf: 4000, sequence: 'A'.repeat(4000), annotations: [], track_layers: [],
    snpindels: snps || [], oligos: [],
    getSelectedRanges: () => [], tgraph: { X: (x) => x, Y: (y) => y, xi: 0, width: 4000 }
});

(async () => {
    // ---- THE SHAPE TEST, WHICH IS WHAT KEEPS THE OFFER HONEST -----------------------------
    const VS = await load('baja/data/variant-search.js', { track: [] }, { engineOnly: true });
    ok(typeof VS.looksLikeVariant === 'function', 'variant-search can say whether text names a variant');
    for (const t of ['rs752351930', 'RS6025', 'R237W', 'K27M', 'R237*', 'p.Arg175His', 'Arg237Trp',
                     'c.83A>T', '83A>T', 'c.83delA', 'c.83_85del', 'g.123A>G']) {
        ok(VS.looksLikeVariant(t) === true, 'names a variant: ' + t);
    }
    // The ones that must NOT be offered as something to add.
    for (const t of ['ASO-123', 'SPTLC2', 'pathogenic', 'exon 7', 'A1', 'the frameshift',
                     'DNM1', 'Foo123Bar', '', 'rs', '123']) {
        ok(VS.looksLikeVariant(t) === false, 'does NOT name a variant: ' + JSON.stringify(t));
    }
    ok(VS.looksLikeVariant('Foo123Bar') === false,
       'a three-letter shape whose ends are not residues is not a protein change');

    // ---- THE OFFER ---------------------------------------------------------------------------
    const t1 = mkTrack('SPTLC2');
    const graph = {
        track: [t1], getTracks: () => [t1], canvas: { width: 1200, height: 800 },
        setMessage() { }, setResultMessage() { }
    };
    const C = await load('baja/manchester/menu/editor-capabilities.js', graph, {});

    // The exact step from the screenshot.
    let p = C.preview({ capability: 'zoom_to_objects', args: { query: 'rs752351930', kind: 'variants' } });
    ok(p.ok, 'the step is understood');
    ok(/nothing on the canvas matches/.test(p.blocker || ''), 'and still refuses on the canvas: ' + p.blocker);
    ok(!!p.whenStuck, 'but no longer with nothing beside Cancel');
    ok(/^Add rs752351930 to /.test(p.whenStuck.label), 'the button says what it will do: ' + p.whenStuck.label);
    ok(/SPTLC2/.test(p.whenStuck.label),
       'and names the track when there is only one, so the offer is not a second question: ' + p.whenStuck.label);
    ok(typeof p.whenStuck.run === 'function', 'and it is runnable');

    // Pressing it reaches the placer with the query, which is the thing the request was after.
    execd.length = 0;
    await p.whenStuck.run();
    ok(execd.length === 1, 'pressing it places the variant rather than closing: ' + execd.length);
    ok(execd[0][execd[0].length - 1] === 'rs752351930',
       'with the query as the description: ' + JSON.stringify(execd[0][execd[0].length - 1]));
    ok(Array.isArray(execd[0][3]) && execd[0][3][0] === t1, 'onto the open track');

    // ---- WHERE THERE MUST BE NO OFFER ----------------------------------------------------------
    // A missing COMPOUND is not a variant to add. This is the one that would have made the
    // feature worse than the refusal.
    p = C.preview({ capability: 'zoom_to_objects', args: { query: 'ASO-14' } });
    ok(/nothing on the canvas matches/.test(p.blocker || ''), 'a missing compound still refuses');
    ok(!p.whenStuck, 'and is NOT offered as a variant to add, because ASO-14 is not a variant');

    p = C.preview({ capability: 'zoom_to_objects', args: { query: 'pathogenic' } });
    ok(!p.whenStuck, 'nor is a word that describes variants rather than naming one');

    p = C.preview({ capability: 'zoom_to_objects', args: { query: 'SPTLC3' } });
    ok(!p.whenStuck, 'nor a misspelled track name');

    // Asked for explicitly as something other than a variant, it is not one.
    p = C.preview({ capability: 'zoom_to_objects', args: { query: 'rs752351930', kind: 'compounds' } });
    ok(!p.whenStuck, 'a query restricted to compounds is not answered with a variant to add');

    // AND NOT WHEN IT IS NOT STUCK. The card only shows whenStuck when nothing can run, but
    // the offer must mean what it says on its own rather than relying on the caller to gate it.
    const found = mkTrack('DNM1', [{ xi: 100, xf: 100, name: 'rs6025', reference: 'G', alternate: 'A' }]);
    const g2 = {
        track: [found], getTracks: () => [found], canvas: { width: 1200, height: 800 },
        setMessage() { }, setResultMessage() { }
    };
    const C2 = await load('baja/manchester/menu/editor-capabilities.js', g2, {});
    p = C2.preview({ capability: 'zoom_to_objects', args: { query: 'rs6025', kind: 'variants' } });
    ok(!p.blocker, 'a variant that IS on the canvas does not refuse: ' + JSON.stringify(p.blocker));
    ok(!p.whenStuck, 'and is not offered as something to add, because it is already there');

    // Nowhere to put it is no offer to make.
    const g3 = { track: [], getTracks: () => [], canvas: { width: 1200, height: 800 }, setMessage() { }, setResultMessage() { } };
    const C3 = await load('baja/manchester/menu/editor-capabilities.js', g3, {});
    p = C3.preview({ capability: 'zoom_to_objects', args: { query: 'rs752351930', kind: 'variants' } });
    ok(!p.whenStuck, 'with no track open there is nowhere to add it, so nothing is offered');

    // ---- THE CAPABILITIES THAT ALREADY HAD whenStuck ARE UNCHANGED ------------------------------
    // Three model capabilities carry a fixed object. A function was added alongside, not
    // instead of, and breaking those would trade one dead end for three.
    const src = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    ok((src.match(/whenStuck: MODEL_SHELF/g) || []).length === 3, 'all three still declare the shelf');
    p = C.preview({ capability: 'bajasplice_psi', args: {} });
    if (p.ok && p.blocker) {
        ok(!!p.whenStuck && !!p.whenStuck.label,
           'and a plain object still comes through: ' + (p.whenStuck && p.whenStuck.label));
    } else {
        ok(true, 'bajasplice is not blocked on this canvas, so there is nothing to check here');
    }

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
