// THE COMPETITION, DRAWN, SAYS WHAT THE LIST COULD NOT.
//
//     node tools/test/acceptor-competition-view.js
//
// The panel this replaces printed "rank 1 of 4" directly above "level with a competing
// site", which reads as a contradiction and names neither site. The picture has to carry
// three things the list could not:
//
//   - THE RULE AT THE ACCEPTOR'S OWN SCORE, so a site that reaches it is visible without
//     anyone comparing four decimal places.
//   - THE TOP OF THE RANGE, STRETCHED. The model crowds strong sites against 1.0, so two
//     real acceptors draw as bars of the same height. That is the finding and not a
//     drawing fault, and the picture has to say so rather than look broken.
//   - DIRECTION AS CONSEQUENCE. Upstream lengthens the exon, downstream shortens it, and
//     a ghost of each shows where the 5' end would land.
const fs = require('fs');
const { JSDOM } = require('jsdom');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;
if (!global.window.env) global.window.env = { apiUrl: '' };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let STUB = {}, calls = [];
const load = async (p, ...a) => {
    calls.push({ path: p, args: a });
    if (Object.prototype.hasOwnProperty.call(STUB, p)) return STUB[p](...a);
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

// The shape acceptor-competition.js resolves, with the real numbers off STMN2's exon: a
// 0.9998 acceptor and a 0.9993 site 160 nt upstream, which is the case that made the list
// unreadable.
const RESULT = {
    ok: true, plus: true, window: 300, anchor: 998,
    exon: { lo: 1000, hi: 1200, no: 4, name: 'ENSE00003558824.1' },
    authentic: { x: 998, score: 0.9998, rank: 1, percentile_window: 100, percentile_track: 84.21 },
    rival: { x: 838, score: 0.9993, distance: -160, shift: -160, inFrame: false, where: 'in the intron' },
    margin: 0.0005, verdict: 'two sites at the top of the model’s range, 160 nt upstream apart',
    outOf: 4, scored_on_track: 19,
    rows: [
        { x: 998, score: 0.9998, distance: 0, near: true, isAuthentic: true, side: 'the annotated acceptor', where: 'in the intron', shift: 0, inFrame: true, rank: 1, outOf: 4, percentile_window: 100, percentile_track: 84.21 },
        { x: 838, score: 0.9993, distance: -160, near: false, isAuthentic: false, side: 'upstream, in the intron', where: 'in the intron', shift: -160, inFrame: false, rank: 2, outOf: 4, percentile_window: 75, percentile_track: 71.05 },
        { x: 746, score: 0.0872, distance: -252, near: false, isAuthentic: false, side: 'upstream, in the intron', where: 'in the intron', shift: -252, inFrame: true, rank: 3, outOf: 4, percentile_window: 50, percentile_track: 34.21 },
        { x: 1246, score: 0.0843, distance: 248, near: false, isAuthentic: false, side: 'downstream', where: 'inside the exon', shift: 248, inFrame: false, rank: 4, outOf: 4, percentile_window: 25, percentile_track: 31.58 }
    ],
    headline: 'Acceptor 0.9998, rank 1 of 4 within 300 bases.',
    scale: '3′ splice-site strength from the site model, not PSI',
    lines: ['Window: 300 bases either side of the acceptor, 4 scored positions in it.'],
    note: 'These are SITE STRENGTHS, not PSI.'
};

const TRACK = { name: 'STMN2', strand: 1 };
const EXON = { name: 'ENSE00003558824.1', xi: 1000, xf: 1200 };
const open = (res) => load('baja/bio/splicing/acceptor-competition-view.js', {}, TRACK, EXON, res || RESULT);

(async () => {
    let pop = await open();
    ok(pop && pop.el, 'it opens a panel');
    const svg = pop.el.querySelector('svg');
    ok(!!svg, 'and draws an SVG');
    const s = pop.el.innerHTML;

    // ---- THE RULE ------------------------------------------------------------------------
    ok(/anything reaching this line competes/.test(s),
        'a rule is drawn at the acceptor’s own score and labelled as the comparison');
    ok(s.indexOf('0.9998') >= 0 && s.indexOf('0.9993') >= 0,
        'both of the strong scores are on the picture');

    // ---- THE TOP OF THE RANGE, STRETCHED -------------------------------------------------
    ok(/top of the range, stretched/.test(s),
        'two sites above 0.90 get the stretched strip rather than two equal bars');
    ok(/not a gap this model resolves/.test(s),
        'and it says the 0.0005 between them is not a gap the model resolves');

    // With one strong site there is nothing to separate, so the strip is not drawn: it would
    // stretch a single point across the panel and invent a comparison.
    const oneStrong = JSON.parse(JSON.stringify(RESULT));
    oneStrong.rows[1].score = 0.22;
    pop.destroy();
    pop = await open(oneStrong);
    ok(!/top of the range, stretched/.test(pop.el.innerHTML),
        'with one strong site the strip is left off');

    // ---- DIRECTION IS DRAWN AS CONSEQUENCE -----------------------------------------------
    pop.destroy();
    pop = await open();
    const t = pop.el.textContent;
    ok(/LENGTHENS the exon/.test(t) && /SHORTENS it/.test(t),
        'the two sides of the acceptor are labelled by what a site there does');
    ok(/-160 nt · frameshift/.test(t),
        'the rival’s ghost exon carries its shift and its frame: '
        + (/-160 nt · frameshift/.test(t) ? 'yes' : t.slice(0, 120)));
    ok(/ENSE00003558824\.1/.test(t), 'the exon is named on the lane and in the title');

    // ---- IT IS NOT PSI, ON THE PICTURE TOO -----------------------------------------------
    ok(/not PSI/.test(t), 'the panel says these are site strengths and not PSI');

    // ---- THE COLOURS SAY WHAT THEY MEAN ---------------------------------------------------
    // A short orange bar and a short grey-blue bar are the same height and opposite
    // findings, so the key has to be on the screen and has to carry the actual threshold:
    // "reaches it" is a number, and a legend that hides the number is decoration.
    ok(/this exon\u2019s own acceptor/.test(pop.el.textContent)
        || /this exon’s own acceptor/.test(pop.el.textContent),
        'the key names the teal as the exon’s own acceptor');
    ok(/within 0\.05 of its score, or above/.test(pop.el.textContent),
        'and states the threshold at which a rival turns orange');
    ok(/at or above 0\.9498/.test(pop.el.textContent),
        'worked out against this acceptor rather than described in the abstract: '
        + (/at or above ([\d.]+)/.exec(pop.el.textContent) || [])[1]);
    ok(/the line a bar must reach to be a rival/.test(pop.el.textContent),
        'and the dashed rule is explained as that same line');

    // ---- A WIDER WINDOW IS A NEW QUESTION, NOT A ZOOM ------------------------------------
    // Re-scoring has to go back to the model: there may be sites outside this result that
    // are not in it at all, and redrawing the same rows wider would hide them.
    calls = [];
    STUB['baja/bio/splicing/acceptor-competition.js'] = async (tr, ex, o) => {
        const next = JSON.parse(JSON.stringify(RESULT));
        next.window = o.window;
        next.verdict = 'clearly the strongest site in the window';
        return next;
    };
    const btn = Array.from(pop.el.querySelectorAll('button[data-id]'))
        .find((b) => b.getAttribute('data-id') === 'w1000');
    ok(!!btn, 'there is a button for a wider window');
    btn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 20));
    const re = calls.find((c) => c.path === 'baja/bio/splicing/acceptor-competition.js');
    ok(!!re, 'pressing it re-runs the scorer rather than redrawing what is already here');
    ok(re && re.args[2] && re.args[2].window === 1000, 'with the window it names: '
        + JSON.stringify(re && re.args[2]));
    ok(/clearly the strongest/.test(pop.el.textContent), 'and the panel repaints from the new answer');

    // ---- DRAW ON THE TRACK -----------------------------------------------------------------
    // The layer is the lasting form of this answer, so the button hands the measurement
    // already in hand to the layer module rather than re-scoring, and the panel closes
    // behind it: a full-screen overlay left on top of the thing just drawn is the one
    // outcome nobody wants from a button called Draw on the track.
    let drew = null;
    STUB['baja/bio/splicing/acceptor-competition-layer.js'] = async (g, tr, ex, res) => {
        drew = { track: tr && tr.name, exon: ex && ex.name, window: res && res.window };
        return { layer: 'Acceptor competition \u00b7 ' + (ex && ex.name) };
    };
    let lb = Array.from(pop.el.querySelectorAll('button[data-id]'))
        .find((b2) => b2.getAttribute('data-id') === 'layer');
    ok(!!lb, 'there is a Draw on the track button');
    lb.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 20));
    ok(drew && drew.track === 'STMN2' && drew.exon === 'ENSE00003558824.1',
        'it draws this exon on this track: ' + JSON.stringify(drew));
    ok(drew && drew.window === 1000,
        'handing over the measurement on screen, not a re-scored one: window ' + (drew && drew.window));
    ok(document.querySelectorAll('#baja-acceptor-competition').length === 0,
        'and the panel closes behind it, leaving the canvas visible');

    // A layer that could not be drawn leaves everything up and says so, rather than closing
    // onto a track with nothing new on it.
    pop = await open();
    drew = null;
    STUB['baja/bio/splicing/acceptor-competition-layer.js'] = async () => null;
    lb = Array.from(pop.el.querySelectorAll('button[data-id]'))
        .find((b2) => b2.getAttribute('data-id') === 'layer');
    lb.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 20));
    ok(document.querySelectorAll('#baja-acceptor-competition').length === 1,
        'a refused layer leaves the panel open');
    ok(/could not be drawn/.test(pop.el.textContent), 'and says so rather than looking like a dead press');

    // ---- IT DOES NOT STACK ---------------------------------------------------------------
    // A second press of the menu item used to leave two full-screen panels, the older one
    // underneath holding numbers from a window nobody could see any more.
    const before = document.querySelectorAll('#baja-acceptor-competition').length;
    const second = await open();
    ok(document.querySelectorAll('#baja-acceptor-competition').length === 1,
        'opening it again replaces the one that was up (' + before + ' before)');
    second.destroy();
    ok(document.querySelectorAll('#baja-acceptor-competition').length === 0, 'and it closes cleanly');

    // ---- A REFUSAL IS NOT DRAWN ----------------------------------------------------------
    const none = await open({ ok: false, reason: 'the first exon has no acceptor' });
    ok(none === null, 'a refused result draws nothing and returns null, for the caller to report');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
