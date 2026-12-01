// THE THREE PROJECTS MOST LIKELY TO BE WANTED, ON THE HOME PAGE.
//
//     node tools/test/home-recent.js
//
// Somebody with projects is nearly always on this page to get back into one of them, and had to
// go through Project, then Projects already under way, to find out which. The doors said what
// the application can do and nothing about the work in it.
//
// WHAT THIS PINS.
//
//   THE SAME THREE THE PROJECTS PAGE WOULD PUT AT THE TOP, in the same order: the order they
//   chose if they have one, otherwise most recently saved. Two pages disagreeing about which
//   project is the current one is worse than one of them not saying.
//
//   A ROW IS THE SAME THICKNESS WHATEVER THE PLAN. The thumbnail divided its height by the number
//   of stages, so a one-stage plan drew one 42px slab and a four-stage plan drew four 9px lines --
//   side by side on a page of cards they read as different kinds of thing, the slab looking like
//   a finished whole rather than a single stage.
//
//   TODAY IS THE POINT OF IT. A thumbnail without it is a picture of a schedule; with it, it is a
//   picture of where the work has got to. Drawn only when today is inside the span, because a
//   line pinned to the nearest end would claim the programme is starting or ending now -- and
//   when it is outside, that is said in words instead, since an absent line is indistinguishable
//   from one at the edge.
//
//   NOTHING WAITS ON IT, AND FAILURE DRAWS NOTHING. Listing folders is a request per folder, and
//   the doors are what somebody came for. A reader with no projects and a reader whose folders
//   could not be read both see the doors and nothing else.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

const home = fs.readFileSync('baja/home.js', 'utf8');
const hc = codeOf(home);

// ---- the thumbnail, run for real ---------------------------------------------------------
const PV = new Function('exec', 'window',
    'return (' + fs.readFileSync('fundraise/plan-view.js', 'utf8') + ')')(
    null, { innerWidth: 1200 });

(async () => {
    const V = await PV();
    ok(typeof V.thumb === 'function', 'there is a thumbnail renderer beside the full view');

    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const four = {
        phases: [
            { name: 'A', group: 'g', start: day(-60), end: day(-20), cost: 1, done: 100 },
            { name: 'B', group: 'g', start: day(-20), end: day(20), cost: 1, done: 70 },
            { name: 'C', group: 'g', start: day(20), end: day(60), cost: 1, done: 0 },
            { name: 'D', group: 'g', start: day(60), end: day(90), cost: 1, done: 0 }
        ],
        milestones: [{ name: 'Lead', at: day(45) }]
    };
    const one = {
        phases: [{ name: 'Only', group: 'g', start: day(-10), end: day(30), cost: 1, done: 0 }],
        milestones: []
    };

    const a = V.thumb(four, { light: true, height: 42 });
    const b = V.thumb(one, { light: true, height: 42 });
    ok(!!a && !!b, 'both a four-stage and a one-stage plan draw');

    // THE ROW THICKNESS IS THE SAME IN BOTH, which is the thing that was wrong.
    const rowsOf = (html) => (html.match(/height:(\d+)px;margin-bottom/g) || [])
        .map((m) => +/(\d+)/.exec(m)[1]);
    ok(rowsOf(a).length === 4 && rowsOf(b).length === 1,
        'one row per stage: ' + rowsOf(a).length + ' and ' + rowsOf(b).length);
    ok(rowsOf(a).concat(rowsOf(b)).every((h) => h === rowsOf(a)[0]),
        'every row the same thickness, whatever the plan: ' + rowsOf(a).concat(rowsOf(b)).join(','));

    // TODAY, which is the whole point.
    ok(/border-left:2px solid/.test(a), 'today is drawn when it is inside the span');
    const future = V.thumb({
        phases: [{ name: 'X', group: 'g', start: day(30), end: day(60), cost: 1, done: 0 }],
        milestones: []
    }, { light: true });
    ok(!/border-left:2px solid/.test(future) && /not started/.test(future),
        'and said in words when it is not, because an absent line reads as one at the edge');
    const past = V.thumb({
        phases: [{ name: 'X', group: 'g', start: day(-90), end: day(-30), cost: 1, done: 0 }],
        milestones: []
    }, { light: true });
    ok(/past its end/.test(past), 'including when the whole plan is behind us');

    // A plan with no stages draws nothing at all, so a caller can test it rather than framing an
    // empty box with a date range in it.
    ok(V.thumb(null, {}) === '' && V.thumb({ phases: [], milestones: [] }, {}) === '',
        'a plan with no stages draws nothing');

    // Light and dark, because this goes on a white page and on the consoles.
    ok(V.thumb(four, { light: true }) !== V.thumb(four, { light: false }),
        'and it is drawn for the page it sits on');

    // A STAGE AT 0% IS NOT A STAGE AT 100%. Once anything reports progress every bar is faint
    // with its finished share over it -- the same rule as the full view, so a thumbnail and the
    // chart it links to do not disagree about what a bar means.
    ok(/opacity:0\.33/.test(a), 'a tracked plan draws its bars faint with the done share over');
    ok(!/opacity:0\.33/.test(b), 'and an untracked one draws them solid');

    // ---- the home page -----------------------------------------------------------------
    ok(/id="baja-home-recent"/.test(hc), 'the page leaves a place for them');
    ok(/exec\('project\/find-files\.js'/.test(hc) && /exec\('project\/order\.js'/.test(hc),
        'filled from the same walk and the same saved order as the projects page');
    ok(/OR\.apply\(ord, files\)/.test(hc),
        'so the top three here are its top three, rather than a second opinion');
    ok(/files\.slice\(0, 3\)/.test(hc), 'three of them');
    ok(/PV\.thumb\(doc\.plan/.test(hc), 'each with its schedule, where there is one');
    ok(/data-openproj="/.test(hc) && /openProject: async \(pth\)/.test(hc),
        'and pressing one opens that project');
    ok(/project\/dashboard/.test(hc.split('openProject')[1] || ''),
        'at the dashboard, which is where the full chart is');

    // ---- A PROJECT IN A GROUP IS ONE OF THESE TOO -------------------------------------
    //
    // The walk only ever sees this person's own folders, so a project somebody else owns and put
    // in a group they are in was not a candidate at all -- and that is exactly the project two
    // people working together come back to. Being in the group is what makes it theirs to open.
    ok(/exec\('project\/groups\.js'\)/.test(hc), 'the groups are read as well as the folders');
    ok(/if \(!g\.mine\) continue;/.test(hc),
        'only groups this person is IN -- the list is global and shows other people\u2019s, whose '
        + 'projects are not theirs to pick up');
    ok(/if \(!pr\.path \|\| seen\[pr\.path\]\) continue;/.test(hc),
        'a project of their own that is also in a group is one project, not two');
    ok(/files\.sort\(\(a, b\) => \('' \+ b\.when\)\.localeCompare/.test(hc),
        'and the whole list is sorted again after the merge, or the order is all of mine then all '
        + 'of theirs, which is not what most recently edited means');
    // The dates are not the same KIND of date, and that is said rather than glossed: nothing here
    // can read another account's file times.
    ok(/when it was put in the group, which is not when it was last/i.test(home),
        'with the difference between the two dates written down');
    ok(/f\.group && f\.owner && f\.owner !== who/.test(hc),
        'a card for somebody else\u2019s project says whose it is and which group it came from');
    // Reading it may be refused -- a group's list is not the folder's .share list -- and the card
    // is still drawn, from what the group recorded.
    ok(/may not be readable, and that is not a fault/i.test(home),
        'and a project that cannot be read is still listed, without a chart');

    // The saved order is applied AFTER the merge, so it still wins and a project the order has
    // never seen arrives in recency order rather than at random.
    const mergeAt = hc.indexOf('files.sort((a, b)');
    const orderAt = hc.indexOf('OR.apply(ord, files)');
    ok(mergeAt > 0 && orderAt > mergeAt,
        'the order they chose is applied after the merge, so it still decides');

    // BOUNDED, AND AFTER THE PAGE. A home page that reads three hundred folders to draw three
    // cards has spent somebody's first second on the wrong thing.
    ok(/maxFolders: 120/.test(hc) && /maxDepth: 4/.test(hc),
        'the walk is bounded tighter than the list page: this is a glance, not the list');
    const slotAt = hc.indexOf("getElementById('baja-home-recent')");
    const drawAt = hc.indexOf('const DOORS =');
    ok(drawAt >= 0 && slotAt > drawAt,
        'and it runs after the page is built, so the doors do not wait on reading folders');

    // FAILURE DRAWS NOTHING. A shortcut that reports its own machinery is worse than an absent
    // one, and these calls are the ones most likely to fail on a cold account.
    ok(/a shortcut that reports its own machinery/.test(home),
        'a failure leaves the doors and nothing else');
    ok(/if \(!files\.length\) return;/.test(hc), 'and an account with no projects draws no heading');
    ok(/catch \(e\) \{ chart = ''; \}/.test(hc),
        'a plan that will not draw costs its card its chart, not the whole row');
    ok(/catch \(e\) \{ line = ''; \}/.test(hc), 'and the same for its summary line');

    // The card must be allowed to shrink, or one long status line sets the width of the row.
    ok(/min-width:0;overflow:hidden/.test(hc),
        'the card may shrink below its content, so a long sentence ellipsises instead of widening it');
    ok(/align-items:flex-start/.test(hc),
        'and the names line up along the top rather than floating in boxes of different heights');

    console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
    process.exit(fails ? 1 : 0);
})();
