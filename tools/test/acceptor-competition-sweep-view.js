// A COLOUR MEANS ONE THING, IN BOTH VIEWS.
//
//     node tools/test/acceptor-competition-sweep-view.js
//
// Orange is "this rival reaches the acceptor" on the per-exon drawing. In the ranked table
// it was painted on every rival bar whatever it scored, so an exon whose strongest rival is
// 0.05 drew the same orange as one whose rival is 0.9993 -- contradicting the contested chip
// in the next column and the picture the row opens. Nothing caught it because the table had
// no test at all, which is the more useful half of this file.
const fs = require('fs');
const { JSDOM } = require('jsdom');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.window = dom.window; global.document = dom.window.document;
global.window.env = { apiUrl: '' };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
let STUB = {}, opened = [];
const load = async (p, ...a) => {
    if (Object.prototype.hasOwnProperty.call(STUB, p)) return STUB[p](...a);
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

const TEAL = '#36d1c4', HOT = '#e8743b', COLD = '#6f94a8';

const mkRow = (exon, acc, riv, contested, margin) => ({
    exon: exon, annotation: { name: exon }, result: { ok: true },
    acceptor: acc, rank: 1, outOf: 4, rival: riv,
    rival_distance: -160, rival_shift: -160, rival_in_frame: false,
    margin: margin, contested: contested
});
const SWEEP = {
    ok: true, track: 'STMN2', window: 300, contested: 1, measured: 3, asked: 4,
    rows: [
        mkRow('ENSE00003558824.1', 0.9998, 0.9993, true, 0.0005),
        mkRow('exon 9', 0.99, 0.05, false, 0.94),
        mkRow('exon 3', 0.95, null, false, null)
    ],
    skipped: [{ exon: 'exon 1', reason: 'This is the first exon, so it has no acceptor to destroy.' }],
    headline: '1 of 3 exons have a competing acceptor within 300 bases.',
    scale: '3′ splice-site strength from the site model, not PSI',
    note: 'Contested means a site within the window scoring at least 0.5 and within 0.05 of the exon’s own acceptor, or above it. SITE STRENGTHS, not PSI.'
};

const open = (sw) => load('baja/bio/splicing/acceptor-competition-sweep-view.js',
    {}, { name: 'STMN2' }, sw || SWEEP);

(async () => {
    let pop = await open();
    ok(pop && pop.el, 'it opens');
    const rows = Array.from(pop.el.querySelectorAll('tr')).slice(1);
    const fillsOf = (tr) => Array.from(tr.querySelectorAll('rect'))
        .map((r) => (r.getAttribute('fill') || '').toLowerCase());

    // ---- ORANGE MEANS THE SAME THING IT MEANS ON THE DRAWING -----------------------------
    const contested = fillsOf(rows[0]), clear = fillsOf(rows[1]);
    ok(contested.indexOf(TEAL) >= 0 && contested.indexOf(HOT) >= 0,
        'the contested row is teal over orange: ' + contested.join(', '));
    ok(clear.indexOf(TEAL) >= 0 && clear.indexOf(COLD) >= 0 && clear.indexOf(HOT) < 0,
        'a 0.05 rival is grey-blue, not orange: ' + clear.join(', '));

    // ---- AND THE KEY SAYS SO -------------------------------------------------------------
    const t = pop.el.textContent;
    ok(/where that rival competes/.test(t) && /does not reach the acceptor/.test(t),
        'the key distinguishes the two rival colours');

    // ---- A TINY MARGIN IS NOT ROUNDED AWAY -----------------------------------------------
    // toLocaleString rounds to three places, which turned 0.0005 into "+0.001" -- the same
    // false precision the per-exon verdict was changed to stop claiming.
    ok(/\+0\.0005/.test(t), 'a sub-0.01 margin keeps four decimals: '
        + (/\+0\.0\d+/.exec(t) || [])[0]);
    ok(/\+0\.94/.test(t), 'and an ordinary margin is not padded out: '
        + (/\+0\.94\d*/.exec(t) || [])[0]);

    // ---- AN EXON WITH NO RIVAL ------------------------------------------------------------
    const none = fillsOf(rows[2]);
    ok(none.indexOf(HOT) < 0 && none.indexOf(COLD) < 0,
        'an exon with nothing near it draws no rival bar at all: ' + none.join(', '));

    // ---- WHAT WAS NOT MEASURED IS ON THE SCREEN ------------------------------------------
    ok(/Not measured: exon 1/.test(t) && /first exon/.test(t),
        'the unmeasured exon is named with its reason, not dropped');

    // ---- EVERY ROW OPENS ITS OWN PICTURE --------------------------------------------------
    STUB['baja/bio/splicing/acceptor-competition-view.js'] = async (g, tr, ann) => {
        opened.push(ann && ann.name); return {};
    };
    const draw = rows[1].querySelector('button[data-id="open"]');
    draw.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    ok(opened.join(',') === 'exon 9', 'and it opens the one its row is about: ' + opened.join(','));
    ok(document.querySelectorAll('#baja-acceptor-sweep').length === 1,
        'with the ranking left open underneath to come back to');

    pop.destroy();
    ok(document.querySelectorAll('#baja-acceptor-sweep').length === 0, 'it closes cleanly');

    const bad = await open({ ok: false, reason: 'nothing could be measured' });
    ok(bad === null, 'a refused sweep draws nothing, for the caller to report');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
