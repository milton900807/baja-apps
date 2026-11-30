// EVERY OLIGO THE PASTE READ, ON ONE PAGE, WITH A WAY TO GO AND LOOK AT EACH.
//
//     node tools/test/paste-oligos-view.js
//
// A quote carries a hundred and sixty-nine oligos. The side panel that reported them held
// a couple of dozen rows, said "+145 more", and offered no way to reach any of them: the
// compounds were on the track and finding one meant knowing its coordinate.
//
// The failure worth guarding against is a page that shows only what went well. Four
// outcomes are four different facts, and a plate that was mostly unplaced must not read as
// a complete answer:
//   placed / already there / sense (not placed) / unmatched
const fs = require('fs');
const { JSDOM } = require('jsdom');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.window = dom.window; global.document = dom.window.document;
global.window.env = { apiUrl: '' };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
let STUB = {}, framed = null;
const load = async (p, ...a) => {
    if (Object.prototype.hasOwnProperty.call(STUB, p)) return STUB[p](...a);
    const src = fs.readFileSync(p, 'utf8');
    try {
        const f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {});
        return (typeof f === 'function') ? f(...a) : f;
    } catch (e) {
        if (!/Unexpected token/.test('' + (e && e.message))) throw e;
        return await new AF('exec', 'args', core + '\n' + src)(load, {});
    }
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

STUB['baja/manchester/menu/editor-capabilities.js'] = async () => ({
    frameRange: async (track, lo, hi) => { framed = { track: track && track.name, lo, hi }; }
});
// Arriving at a compound with the previous selection still lit is arriving at a crowd, so
// the Go-to has to hand the selection over too -- through the one file that knows both
// selection routes have to be cleared.
let selected = null;
STUB['baja/chem/select-one-compound.js'] = async (g, t, m) => {
    selected = { track: t && t.name, lo: m.lo, hi: m.hi, bases: m.bases };
    return { ok: true, found: true, compound: {} };
};

const oligo = (bases, pattern) => ({
    bases: bases, length: bases.length, chemistry: "2'-O-MOE / DNA",
    gapmer: pattern ? { pattern: pattern, wing5: "2'-O-MOE", gap: 'DNA', wing3: "2'-O-MOE" } : null,
    backbone: '11 of 17 linkages are marked phosphorothioate'
});

const A = oligo('TCTTAAGGAAGATATCAT', '5-8-5');   // placed
const B = oligo('CTTTTTAGACAGCCTTAT', '5-8-5');   // already there
const C = oligo('ACTCTTTTTAGACAGCCT', '5-8-5');   // sense only
const D = oligo('AACTCTTTTTAGACAGCC', '5-8-5');   // unmatched

const trackA = { name: 'SPTLC2_mRNA' };
const RESULT = {
    ok: true,
    oligos: [A, B, C, D],
    hits: [
        { oligo: A, bases: A.bases, track: trackA, trackName: 'SPTLC2_mRNA', start: 1000, end: 1017, orientation: 'antisense' },
        { oligo: B, bases: B.bases, track: trackA, trackName: 'SPTLC2_mRNA', start: 2000, end: 2017, orientation: 'antisense' },
        { oligo: C, bases: C.bases, track: trackA, trackName: 'SPTLC2_mRNA', start: 3000, end: 3017, orientation: 'sense' }
    ],
    unmatched: [D],
    placed: [{ track: 'SPTLC2_mRNA', lo: 1000, hi: 1017, bases: A.bases }],
    skippedExisting: 1, senseNotPlaced: 1,
    parsed: { unknown: ['(LNA-N)'] },
    mapped: { tracks: 1, note: 'n' }
};

const open = (res) => load('baja/data/paste-oligos-view.js',
    { setMessage() { }, wake() { } }, null, res || RESULT);

(async () => {
    let pop = await open();
    ok(pop && pop.el, 'the page opens');
    const t = pop.el.textContent;
    const trs = Array.from(pop.el.querySelectorAll('tr')).slice(1);
    ok(trs.length === 4, 'one row per oligo, all four of them: ' + trs.length);

    // ---- EVERY OLIGO IS ON IT, NOT THE FIRST TWO DOZEN --------------------------------------
    for (const o of [A, B, C, D]) {
        ok(t.indexOf(o.bases) >= 0, 'the page carries ' + o.bases);
    }
    ok(!/\+\d+ more/.test(t), 'and nothing is elided behind a "+N more"');

    // ---- FOUR OUTCOMES, EACH NAMED ------------------------------------------------------------
    // A page showing only the placed ones would read as a complete answer to a plate that
    // was mostly unplaced.
    ok(/placed/.test(t), 'placed is named');
    ok(/already there/.test(t), 'so is already there');
    ok(/sense/.test(t), 'so is a sense match');
    ok(/unmatched/.test(t), 'and so is an oligo that matched nothing');
    ok(/1 placed as antisense compounds/.test(t) || /1 placed/.test(t),
        'and the header counts them: ' + t.slice(t.indexOf('oligos read'), t.indexOf('oligos read') + 160));

    // ---- A BUTTON ONLY WHERE THERE IS SOMEWHERE TO GO -----------------------------------------
    const buttons = Array.from(pop.el.querySelectorAll('button[data-id="go"]'));
    ok(buttons.length === 3,
        'three rows have somewhere to go; the unmatched one has no button: ' + buttons.length);

    // ---- AND IT GOES THERE, THROUGH THE EDITOR'S OWN FRAMING ------------------------------------
    framed = null;
    buttons[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 20));
    ok(framed && framed.track === 'SPTLC2_mRNA' && framed.lo === 1000 && framed.hi === 1017,
        'pressing it frames that oligo on its track: ' + JSON.stringify(framed));

    // ---- AND IT SELECTS THAT ONE, AND ONLY THAT ONE -------------------------------------------
    ok(selected && selected.lo === 1000 && selected.bases === A.bases,
        'the Go-to asks for that compound to be the selection: ' + JSON.stringify(selected));

    // ---- CLOSED BEFORE THE MOVE ------------------------------------------------------------------
    // The page covers the canvas: framing a compound behind a full-screen panel is a move
    // nobody can see, and Escape is not an answer to a view that has already changed.
    ok(document.querySelectorAll('#baja-pasted-oligos').length === 0,
        'and the page closes so the move is visible');

    // ---- THE SENSE ROW GOES TO ITS HIT TOO --------------------------------------------------------
    // It was not placed as a compound, but it IS somewhere on the track, and that is the
    // thing someone will want to look at to decide what it is.
    pop = await open();
    const bs = Array.from(pop.el.querySelectorAll('button[data-id="go"]'));
    framed = null;
    bs[2].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 20));
    ok(framed && framed.lo === 3000, 'the sense match can be gone to as well: ' + JSON.stringify(framed));

    // ---- WHAT THE NOTATION COULD NOT READ IS ON THE PAGE ---------------------------------------------
    pop = await open();
    ok(/\(LNA-N\)/.test(pop.el.textContent),
        'an unrecognised token is shown, since any oligo holding one is short or missing');

    // ---- GO TO IT PUTS THE PAGE DOWN; CLOSE THROWS IT AWAY ---------------------------------------
    //
    // The list is the thing being worked through, and re-pasting a quote to get back to row
    // 40 is not a way to work. A go-to has to take the page off the screen -- framing a
    // compound behind a full-screen panel is a move nobody can see -- but it must leave a
    // way back. Close, and Escape, are what throw it away.
    pop = await open();
    let gb = Array.from(pop.el.querySelectorAll('button[data-id="go"]'));
    gb[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 20));
    ok(document.querySelectorAll('#baja-pasted-oligos').length === 0,
        'the page comes off the screen so the move is visible');
    let chip = document.getElementById('baja-pasted-oligos-back');
    ok(!!chip, 'and a way back is left on screen');
    ok(/Back to the 4 oligos/.test(chip.textContent),
        'saying what it goes back to: ' + chip.textContent);
    ok(!!window.__bajaPastedOligoStash && window.__bajaPastedOligoStash.result,
        'with the result kept rather than thrown away');

    chip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 20));
    ok(document.querySelectorAll('#baja-pasted-oligos').length === 1,
        'pressing it brings the same page back');
    ok(!document.getElementById('baja-pasted-oligos-back'),
        'and the way back goes, since the page it pointed at is now on screen');
    const back = document.querySelector('#baja-pasted-oligos');
    ok(/AACTCTTTTTAGACAGCC/.test(back.textContent),
        'with every row still on it, including the unmatched one');

    // CLOSE IS THE ONE THAT REMOVES IT.
    const closeBtn = Array.from(back.querySelectorAll('button[data-id="close"]'))[0];
    closeBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 20));
    ok(document.querySelectorAll('#baja-pasted-oligos').length === 0, 'Close takes the page away');
    ok(!document.getElementById('baja-pasted-oligos-back'),
        'and leaves no way back, which is what Close means');
    ok(!window.__bajaPastedOligoStash, 'the result is dropped too');

    // ESCAPE IS A CLOSE, not a set-aside: a key that looks like dismissing should dismiss.
    pop = await open();
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((res) => setTimeout(res, 20));
    ok(document.querySelectorAll('#baja-pasted-oligos').length === 0, 'Escape closes it');
    ok(!window.__bajaPastedOligoStash && !document.getElementById('baja-pasted-oligos-back'),
        'and removes it, the same as Close');

    // ---- RETRYING THE UNMATCHED AT A LOOSER TOLERANCE -------------------------------------------
    //
    // The retry must touch ONLY the unmatched. Re-running everything would re-place oligos
    // that already have an exact home, at a looser tolerance, and an exact placement quietly
    // replaced by a two-mismatch one is the worst thing this could do.
    let askedWith = null, placedWith = null;
    STUB['baja/chem/map-oligos-to-tracks.js'] = async (g, list, o) => {
        askedWith = { n: list.length, bases: list.map((x) => x.bases), mm: o && o.mismatches };
        return { ok: true, mismatches: o.mismatches, unmatched: [],
            note: 'roughly under 0.1 hit is expected by chance alone',
            hits: [{ oligo: list[0], bases: list[0].bases, track: trackA,
                trackName: 'SPTLC2_mRNA', start: 4000, end: 4017,
                orientation: 'antisense', exact: false, mismatches: 1 }] };
    };
    STUB['baja/chem/place-oligo-compounds.js'] = async (g, hits) => {
        placedWith = hits.map((h) => h.mismatches);
        return { ok: true, placed: [{ track: 'SPTLC2_mRNA', lo: 4000, hi: 4017,
            bases: hits[0].bases, mismatches: 1 }], skippedExisting: 0, sense: 0 };
    };

    pop = await open();
    let retry = Array.from(pop.el.querySelectorAll('button[data-id="mm1"]'));
    ok(retry.length === 1, 'the page offers a retry for the unmatched: ' + retry.length);
    ok(/Retry the 1 unmatched at 1 mismatch/.test(pop.el.textContent),
        'naming how many it would retry: '
        + (/Retry[^<]*/.exec(pop.el.textContent) || [])[0]);

    retry[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 30));
    ok(askedWith && askedWith.n === 1 && askedWith.bases[0] === D.bases,
        'only the unmatched oligo is searched again: ' + JSON.stringify(askedWith));
    ok(askedWith && askedWith.mm === 1, 'at the tolerance the button names: ' + (askedWith || {}).mm);
    ok(placedWith && placedWith[0] === 1, 'and the new hit is placed carrying its mismatch count');

    // ---- THE REBUILT PAGE DOES NOT CALL AN INEXACT PLACEMENT AN EXACT ONE -------------------------
    const after = document.querySelector('#baja-pasted-oligos');
    ok(!!after, 'the page comes back after the retry');
    const t2 = after.textContent;
    ok(/placed · 1mm/.test(t2) || /placed · 1mm/.test(t2),
        'the retried row is marked as placed on a mismatch, not simply placed: '
        + (/placed[^A-Za-z]{0,4}1mm/.exec(t2) || ['(not found)'])[0]);
    ok(/1 of 1 placed at 1 substitution/.test(t2),
        'and the outcome of the retry is carried onto the rebuilt page: '
        + (/\d+ of \d+ placed at[^.]*/.exec(t2) || [])[0]);
    ok(/expected by chance alone/.test(t2),
        'with the chance rate the looser search reported');

    // ---- UP TO THREE ----------------------------------------------------------------------------
    // Three is the widest offered. What it costs is not hidden: the chance rate comes back
    // with the result and lands on the page, which is where the decision about whether a
    // three-mismatch hit means anything actually gets made.
    pop = await open();
    for (const n of [1, 2, 3]) {
        ok(pop.el.querySelectorAll('button[data-id="mm' + n + '"]').length === 1,
            'a retry at ' + n + ' is offered');
    }
    ok(pop.el.querySelectorAll('button[data-id="mm4"]').length === 0,
        'and four is not, since a tolerance that keeps climbing stops being a search');
    askedWith = null;
    pop.el.querySelector('button[data-id="mm3"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 30));
    ok(askedWith && askedWith.mm === 3, 'and the third button asks for three: ' + (askedWith || {}).mm);
    try { document.querySelector('#baja-pasted-oligos')
        .querySelector('button[data-id="close"]')
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); } catch (e) { }

    // With nothing unmatched there is nothing to loosen, so no button at all.
    const allPlaced = JSON.parse(JSON.stringify({ ...RESULT, oligos: [A], hits: [], unmatched: [] }));
    allPlaced.oligos = [A];
    allPlaced.hits = [{ oligo: A, bases: A.bases, track: null, trackName: 'SPTLC2_mRNA',
        start: 1000, end: 1017, orientation: 'antisense' }];
    allPlaced.unmatched = [];
    const none2 = await open(allPlaced);
    ok(none2.el.querySelectorAll('button[data-id="mm1"]').length === 0,
        'with nothing unmatched the retry button is not offered');
    none2.destroy();

    // ---- IT DOES NOT STACK ----------------------------------------------------------------------------
    const again = await open();
    ok(document.querySelectorAll('#baja-pasted-oligos').length === 1,
        'opening it again replaces the one that was up');
    again.destroy();
    ok(document.querySelectorAll('#baja-pasted-oligos').length === 0, 'and it closes cleanly');

    // ---- A REFUSED RESULT DRAWS NOTHING ----------------------------------------------------------------
    const none = await open({ ok: false });
    ok(none === null, 'a result that is not ok draws no page, for the caller to report');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
