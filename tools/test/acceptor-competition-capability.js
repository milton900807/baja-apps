// "RUN THIS ON WHATEVER EXONS ARE VISIBLE" HAS TO MEAN THE ONES ON SCREEN.
//
//     node tools/test/acceptor-competition-capability.js
//
// The whole value of asking this from a prompt is the scope: not "exon 16" but "the ones in
// front of me". So the scope words have to resolve to real sets, and visible has to be
// TESTED against the canvas rather than assumed from the track being open. A track with
// eighteen exons and two on screen would otherwise cost a minute of model time and answer a
// question nobody asked.
//
// It also pins the refusals, because every one of them is a sentence the user reads instead
// of a result: nothing on screen, nothing selected, no such exon number.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
let STUB = {};
const load = async (p, ...a) => {
    if (Object.prototype.hasOwnProperty.call(STUB, p)) return STUB[p](...a);
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, []);
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

// Six exons 200 long at 1000..11000. The canvas is 1200 px wide and the view is scaled so
// that only the first two are inside it: tgraph.X is the identity, graph.X divides by 4, so
// base 4800 lands at pixel 1200 and everything past it is off the right edge.
const EXONS = [1000, 3000, 5000, 7000, 9000, 11000].map((x, i) => ({
    name: 'exon ' + (i + 1), xi: x, xf: x + 200, type: 'Exon'
}));
const mkTrack = () => ({
    name: 'STMN2', strand: 1, sequence: 'ACGT', annotations: EXONS.slice(),
    tgraph: { X: (b) => b, Y: (v) => v },
    getExons: () => EXONS.slice()
});

const mkGraph = (t) => ({
    track: [t], selectedTrack: t,
    canvas: { width: 1200, height: 800 },
    X: (wx) => wx / 4, Y: (wy) => wy,
    setMessage() { }, setResultMessage() { }, showSideMenu() { }, wake() { }
});

const capsFor = async (t, g) => load('baja/manchester/menu/editor-capabilities.js', g, null, null);

(async () => {
    const t = mkTrack();
    const g = mkGraph(t);
    const CAP = await capsFor(t, g);
    const cap = CAP.list.find((c) => c.name === 'acceptor_competition');
    ok(!!cap, 'the capability is registered under a name a prompt can reach');
    ok(/not PSI/i.test(cap.summary), 'and its summary says this is site strength, not PSI');
    ok(/visible/i.test(cap.params.exons.about), 'the exons parameter offers the visible scope');
    for (const k of Object.keys(cap.params)) {
        ok(cap.params[k].required === true || cap.params[k].default != null,
            'the ' + k + ' parameter says what happens without it');
    }

    // ---- VISIBLE IS TESTED AGAINST THE CANVAS --------------------------------------------
    // Exons 1 and 2 are at 1000 and 3000, which land at pixels 250 and 750. Exon 3 is at
    // 5000, pixel 1250, off the right edge of a 1200 px canvas.
    let p = cap.preview({});
    ok(/2 exon acceptors/.test(p),
        'with no scope said, it sweeps the two exons actually on screen: ' + p);
    p = cap.preview({ exons: 'the exons visible on the canvas' });
    ok(/2 exon acceptors/.test(p),
        'and the parameter default arriving as its own prose still reads as visible: ' + p);
    p = cap.preview({ exons: 'all' });
    ok(/6 exon acceptors/.test(p), 'all means every exon of the track: ' + p);

    // Scroll the view so everything fits: now visible and all agree, which is the check that
    // the visible test is reading the canvas rather than returning a fixed number.
    g.X = (wx) => wx / 10;
    p = cap.preview({});
    ok(/6 exon acceptors/.test(p), 'zoomed out, all six are visible: ' + p);
    g.X = (wx) => wx / 4;

    // ---- ONE EXON BY NAME OR NUMBER ------------------------------------------------------
    p = cap.preview({ exons: 'exon 5' });
    ok(/acceptor of exon 5/.test(p), 'an exon can be named: ' + p);
    ok(cap.argBlocker({ exons: 'exon 99' }).indexOf('no exon 99') >= 0,
        'and a number past the end says so: ' + cap.argBlocker({ exons: 'exon 99' }));

    // ---- SELECTED ------------------------------------------------------------------------
    ok(/nothing is selected/.test(cap.argBlocker({ exons: 'selected' })),
        'selected with no selection refuses by name: ' + cap.argBlocker({ exons: 'selected' }));
    t.markstart = 2900; t.markend = 5300;
    p = cap.preview({ exons: 'selected' });
    ok(/2 exon acceptors/.test(p), 'a selection over exons 2 and 3 takes those two: ' + p);
    t.markstart = 100; t.markend = 200;
    ok(/holds no exon/.test(cap.argBlocker({ exons: 'selected' })),
        'a selection with no exon in it says that: ' + cap.argBlocker({ exons: 'selected' }));
    delete t.markstart; delete t.markend;

    // ---- NOTHING ON SCREEN ---------------------------------------------------------------
    g.X = (wx) => wx / 4 - 100000;
    ok(/no exon of STMN2 is on screen/.test(cap.argBlocker({})),
        'scrolled away entirely, it says so and says what to do: ' + cap.argBlocker({}));
    g.X = (wx) => wx / 4;

    // ---- A TRACK WITH NO SEQUENCE --------------------------------------------------------
    const noSeq = mkTrack(); noSeq.sequence = '';
    const g2 = mkGraph(noSeq);
    const CAP2 = await capsFor(noSeq, g2);
    const cap2 = CAP2.list.find((c) => c.name === 'acceptor_competition');
    ok(/no sequence/.test(cap2.argBlocker({})),
        'a track with no sequence cannot be scored, and says why: ' + cap2.argBlocker({}));

    // ---- ONE EXON GETS THE PICTURE, MANY GET THE RANKING ---------------------------------
    // A ranking of one is not an answer, and the drawing is what the single-exon question
    // wanted in the first place.
    let opened = [];
    STUB['baja/bio/splicing/acceptor-competition.js'] = async () => ({ ok: true, headline: 'one exon', rows: [] });
    STUB['baja/bio/splicing/acceptor-competition-view.js'] = async () => { opened.push('view'); return {}; };
    STUB['baja/bio/splicing/acceptor-competition-sweep.js'] = async (tr, list) =>
        ({ ok: true, headline: 'swept ' + list.length, rows: [], measured: list.length });
    STUB['baja/bio/splicing/acceptor-competition-sweep-view.js'] = async () => { opened.push('sweep'); return {}; };
    STUB['baja/lib/working.js'] = async () => ({ step() { }, done() { }, fail() { } });

    await cap.run({ exons: 'exon 5' });
    ok(opened.join(',') === 'view', 'one exon opens the drawing: ' + opened.join(','));
    opened = [];
    await cap.run({ exons: 'all' });
    ok(opened.join(',') === 'sweep', 'many exons open the ranking: ' + opened.join(','));

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
