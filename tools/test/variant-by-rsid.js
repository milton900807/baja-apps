// "load rs1567203083" PLACES THAT VARIANT, WITHOUT ASKING FOR IT AGAIN.
//
//     node tools/test/variant-by-rsid.js
//
// The facility existed and could not be reached. The ask box reported "not something the
// editor can do: loading one specific variant by rsID", because the capability that accepts
// rsIDs also said "For KNOWN variants from a database use load_variants instead" -- and
// load_variants fetches a SET over a region and cannot fetch one named variant. The planner
// followed that sentence to the module that cannot do it and gave up.
//
// Behind that, the rsID handoff dropped the text: variant-from-prompt.js correctly decided an
// rsID is not a change on a transcript's CDS and opened the variant-from-text loader with an
// EMPTY form, so even when it was reached, somebody had to retype what they had just typed.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let PY_CALLS = [];
let PY_REPLY = null;
let PANEL_SET = 0;
const load = async (p, ...a) => {
    if (/prompt-to-variant\.py$/.test(p)) { PY_CALLS.push(a); return PY_REPLY; }
    if (/mouse-over-highlight\.js$/.test(p)) return null;
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
// core.js defines CurrentLayout itself and delegates to the engine, so the stub belongs on
// lion_engine: a CurrentLayout set here is replaced when core loads.
global.lion_engine = {
    exec: (p, ...a) => load(p, ...a),
    createIonFunction: (f) => f,
    clearComponent() { },
    setComponent() { PANEL_SET++; },
    reset() { }, getStashed() { return null; }
};

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

// rs1567203083, as prompt-to-variant.py resolves one: a position and the bases, plus the
// Ensembl id of a transcript that covers it for the case where nothing loaded does.
const VARIANT = {
    label: 'rs1567203083', name: 'rs1567203083', chr: 'chr16', xi: 1738500,
    reference: 'C', alternate: 'T', type: 'snp', ensembl: 'ENST00000268171'
};

const mkTrack = (over) => Object.assign({
    name: 'MAPK8IP3', xi: 1738273, xf: 1754312, strand: 1, chr: 'chr16',
    annotations: [], added: [],
    getExons() { return []; },
    add(a) { this.added.push(a); return a; },
    select() { }, deselect() { }
}, over || {});

const mkGraph = (trackList) => ({
    track: trackList, messages: [], errors: [],
    setMessage(m) { this.messages.push('' + m); },
    setError(m) { this.errors.push('' + m); },
    setMouseMode() { }, clearMouseListeners() { }, selectOff() { }, wake() { },
    addMouseMoveListener() { }, addMouseDownListener() { }, showMenu() { },
    deselectAllTracks() { }, addTrackToSelection() { }, getTrack() { return -1; },
    refresh() { }, draw() { }, zoomToTrack() { }, grid: null,
    add: async () => null
});

(async () => {
    // ---- the loader, driven with text, does not put up a form ------------------------
    {
        PY_CALLS = []; PANEL_SET = 0;
        PY_REPLY = { variant: JSON.stringify(VARIANT) };
        const t = mkTrack();
        const g = mkGraph([t]);
        await Promise.race([
            load('baja/data/prompt-variant.js', '', g, {}, 'rs1567203083'),
            new Promise((r) => setTimeout(r, 3000))
        ]);
        ok(PY_CALLS.length === 1, 'the resolver is called once');
        ok(PY_CALLS[0][1] === 'rs1567203083', 'with the rsID as given, not an empty box');
        ok(PANEL_SET === 0, 'and no form is rendered, because the variant was already named');
    }

    // ---- without text it still asks ---------------------------------------------------
    {
        PY_CALLS = []; PANEL_SET = 0;
        PY_REPLY = { variant: JSON.stringify(VARIANT) };
        const g = mkGraph([mkTrack()]);
        load('baja/data/prompt-variant.js', '', g, {});
        await new Promise((r) => setTimeout(r, 200));
        ok(PANEL_SET > 0, 'with nothing named, the form is still how it asks');
        ok(PY_CALLS.length === 0, 'and nothing is resolved until it is answered');
    }

    // ---- the handoff carries the text ---------------------------------------------------
    //
    // variant-from-prompt.js is what the ask box reaches. It hands rsIDs on, and used to hand
    // them on without the rsID.
    {
        const src = fs.readFileSync('baja/data/variant-from-prompt.js', 'utf8');
        ok(/prompt-variant\.js',\s*server,\s*graph,\s*genegraph_panel_layout,\s*text\)/.test(src),
           'the rsID handoff passes the text to the loader');
        ok(!/opening the variant-from-text loader/.test(src),
           'and no longer says it is opening a loader it now drives directly');
    }

    // ---- and the ask box is told which capability owns an rsID ---------------------------
    //
    // This is the part that actually failed. Both descriptions are checked, because the bug
    // was not a missing capability: it was one description claiming rsIDs and then sending
    // them to another that cannot do them.
    {
        const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
        const i = cap.indexOf("name: 'add_variant_from_description'");
        const j = cap.indexOf("name: 'load_layer_set'");
        const k = cap.indexOf("name: 'load_variants'");
        ok(i > 0 && k > 0, 'both capabilities are there');
        const addBlock = cap.slice(i, i + 4000);
        ok(/THIS IS THE ONE THAT LOADS A SINGLE/.test(addBlock),
           'the one that can do it says so in terms a planner cannot read past');
        ok(/load rs1567203083/.test(addBlock),
           'and names the phrasing that failed as a trigger');
        ok(!/For KNOWN variants from a database use load_variants instead/.test(addBlock),
           'and no longer sends every database variant, including a named rsID, elsewhere');
        const loadBlock = cap.slice(k, k + 2500);
        ok(/IT CANNOT FETCH ONE NAMED VARIANT/.test(loadBlock),
           'and the set-fetching one says it cannot do a single named variant');
        ok(/add_variant_from_description/.test(loadBlock), 'and names where that request goes');
    }

    // ---- AN rsID IS A SHAPE, NOT A LIST OF IDS -----------------------------------------
    //
    // Naming rs1567203083 in a summary made that ONE id route and left every other one
    // matching nothing, which is the same bug wearing the fix's clothes. The matcher reads
    // any rs-number as the word rsID, so an id nobody has written down anywhere routes too.
    {
        const t = mkTrack();
        const g = mkGraph([t]);
        const C = await load('baja/manchester/menu/editor-capabilities.js', g, {});
        ok(typeof C.suggest === 'function', 'the catalogue can place a request');

        const first = (q) => (C.suggest(q, 2)[0] || {}).name;
        ok(first('load rs1567203083') === 'add_variant_from_description',
           'the id from the report routes to the operation that places one variant');
        ok(first('load rs999999999') === 'add_variant_from_description',
           'and so does an id that appears nowhere in the catalogue');
        ok(first('where is rs3216477') === 'add_variant_from_description',
           'and an rsID asked about rather than loaded');

        // And the set request still goes the other way. Widening one description pulled this
        // onto the wrong operation once already.
        ok(first('add pathology snps to selected sequence') === 'load_variants',
           'while a request for a SET over a selection still goes to load_variants');
        ok(first('load clinvar pathogenic snps') === 'load_variants',
           'and so does a database query naming no single variant');
    }

    console.log('');
    if (fails) console.log(fails + ' FAILED');
    else console.log('all passed');
    process.exit(fails ? 1 : 0);
})();
