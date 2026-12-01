// A PROJECT'S SCHEDULE IS A GANTT CHART, AND THE SAME ONE A CAMPAIGN CARRIES.
//
//     node tools/test/project-schedule.js
//
// The fundraising console has drawn stages on a calendar with costs and milestones for a while.
// A project wants exactly that picture, so project/gantt.js writes the SAME plan object and
// hands it to the SAME renderer. One definition of what a plan is, one of how it looks.
//
// This drives the real arithmetic rather than describing it: toPlan is lifted out of
// project/gantt.js by reading the file, so a rewrite that changes the rule breaks this.
//
// WHAT IT PINS.
//
//   A PINNED DATE DOES NOT MOVE. The fundraising editor chains every stage onto the one
//   before it, which is the whole truth for work that has not happened. A project is
//   part-done: screening really did start on the 12th, and a schedule that slides it because
//   an earlier row was edited is telling somebody something untrue about their own programme.
//
//   A PINNED ROW DOES NOT DRAG THE ROWS AFTER IT BACKWARDS. Pin one stage early and the ones
//   following it carry on from whichever end is later, not from the pinned row's end, or they
//   would be drawn on top of work already finished.
//
//   DATES ARE READ AT NOON. Parsed as midnight UTC, every date lands on the day before
//   throughout the Americas -- a bug nobody reports because it reads as a typo.
//
//   A PART-DONE BAR IS DRAWN AT FULL LENGTH, faint, with the finished share solid over it.
//   Shrinking the bar to the done share would read as a shorter stage, which is a different
//   claim about the programme.
//
//   REMOVING A FILE FROM A PROJECT DOES NOT ASK, and nothing in these screens asks through
//   baja/lib/confirm.js. Its modal fallback renders UNDER a fixed overlay, so the question is
//   invisible and the button looks dead. That has now cost three rounds.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const gantt = fs.readFileSync('project/gantt.js', 'utf8');
const view = fs.readFileSync('fundraise/plan-view.js', 'utf8');
const con = fs.readFileSync('project/console.js', 'utf8');
const dash = fs.readFileSync('project/dashboard.js', 'utf8');
const kinds = fs.readFileSync('project/file-kinds.js', 'utf8');

// Code only: a rule asserted against a comment is a rule nobody is keeping.
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

// ---- the real toPlan, lifted out of the module ------------------------------------------
const grab = (src, name, endAt) => {
    const i = src.indexOf(name);
    if (i < 0) throw new Error('not found: ' + name);
    const j = src.indexOf(endAt, i);
    if (j < 0) throw new Error('no end for: ' + name);
    return src.slice(i, j);
};
const WEEK = 7 * 86400000;
const pieces = grab(gantt, '        const WEEK =', '        const model = modelFrom(O.plan);');
const PARTS_SRC = pieces;
const toPlan = (function () {
    // Everything the arithmetic needs and nothing that touches a document.
    const body = pieces
        .replace(/const newRow = [\s\S]*?\n        \};\n/, '')
        .replace(/const TEMPLATE = \[[\s\S]*?\n        \];\n/, '')
        .replace(/const modelFrom = [\s\S]*?\n        \};\n/, '');
    return new Function('return (() => {\n' + body + '\nreturn { toPlan, atNoon, PARTS, clampPct };\n})();')();
})();

const row = (over) => Object.assign(
    { name: 'stage', part: 'Design', start: '', weeks: 4, cost: 0, done: 0 }, over || {});
const day = (iso) => ('' + iso).slice(0, 10);

// ---- a pinned date stays exactly where it was put ----------------------------------------
{
    const p = toPlan.toPlan({
        name: 'x', currency: 'USD', start: '2026-01-05',
        rows: [
            row({ name: 'Design', weeks: 3 }),
            row({ name: 'Screening', weeks: 4, start: '2026-06-01' })
        ],
        milestones: []
    });
    ok(p.phases.length === 2, 'both stages reach the plan');
    ok(day(p.phases[0].start) === '2026-01-05', 'an unpinned first stage starts on the plan start');
    ok(day(p.phases[0].end) === '2026-01-26', 'three weeks is 21 days, not a month');
    ok(day(p.phases[1].start) === '2026-06-01',
        'a pinned stage starts on its own date, not at the end of the stage above it');
}

// ---- editing a row above a pinned one does not move it -----------------------------------
{
    const mk = (weeks) => toPlan.toPlan({
        name: 'x', currency: 'USD', start: '2026-01-05',
        rows: [row({ name: 'Design', weeks: weeks }), row({ name: 'Screening', weeks: 4, start: '2026-06-01' })],
        milestones: []
    });
    const a = mk(3), b = mk(30);
    ok(day(a.phases[1].start) === day(b.phases[1].start),
        'lengthening the stage above a pinned one leaves the pinned one where it is');
    ok(day(a.phases[0].end) !== day(b.phases[0].end), 'the edited stage itself did change');
}

// ---- an unpinned row follows the latest end, not the pinned row's end ---------------------
{
    const p = toPlan.toPlan({
        name: 'x', currency: 'USD', start: '2026-01-05',
        rows: [
            row({ name: 'Long', weeks: 40 }),
            row({ name: 'Pinned early', weeks: 2, start: '2026-02-02' }),
            row({ name: 'After', weeks: 3 })
        ],
        milestones: []
    });
    const longEnd = Date.parse(p.phases[0].end);
    ok(Date.parse(p.phases[2].start) >= longEnd,
        'a stage after one pinned early carries on from the work already done, not from the pin');
}

// ---- noon, so a date does not read a day early west of London -----------------------------
{
    const d = new Date(toPlan.atNoon('2026-03-09'));
    ok(d.getUTCHours() === 12 && d.getUTCMinutes() === 0, 'a date is read at midday, not midnight');
    // The stored string's own date is the date that was typed, in every zone the test runs in.
    // Midnight is the trap: read as midnight UTC, every date lands on the day before throughout
    // the Americas, which reads as a typo and so never gets reported.
    ok(d.toISOString().slice(0, 10) === '2026-03-09', 'and keeps its own day wherever it is built');
}

// ---- a row with no name or no duration is not a stage -------------------------------------
{
    const p = toPlan.toPlan({
        name: 'x', currency: 'USD', start: '2026-01-05',
        rows: [row({ name: '', weeks: 4 }), row({ name: 'Real', weeks: 0 }), row({ name: 'Real', weeks: 2 })],
        milestones: []
    });
    ok(p.phases.length === 1, 'a half-typed row does not land on the chart');
}

// ---- the plan is the shape the campaign renderer already draws ----------------------------
{
    const p = toPlan.toPlan({
        name: 'x', currency: 'GBP', start: '2026-01-05',
        rows: [row({ name: 'Design', weeks: 3, cost: 10000, part: 'Design', done: 60 }),
            row({ name: 'Screening', weeks: 4, cost: 20000, part: 'Screening' })],
        milestones: [{ name: 'IND filed', at: '2026-09-01' }]
    });
    ok(p.kind === 'program-plan', 'it declares itself the same kind the campaign carries');
    ok(p.total === 30000 && p.groups.length === 2, 'costs are summed into parts');
    ok(p.milestones.length === 1 && day(p.milestones[0].at) === '2026-09-01', 'a typed milestone survives');
    ok(p.phases[0].done === 60, 'how far along a stage is rides on the phase');
    ok(p.model && p.model.v === 2 && p.model.rows.length === 2,
        'the rows as typed are kept, so reopening shows the schedule built rather than one inferred back');

    // The renderer's own test, run on the real renderer.
    const PV = new Function('return (' + view + ')();')();
    const cleaned = PV.clean(p);
    ok(!!cleaned, 'the campaign renderer accepts a schedule built in a project');
    ok(cleaned.phases[0].done === 60, 'and keeps the done share through clean()');
    const html = PV.html(cleaned, { noHead: true, compact: false });
    ok(html.indexOf('60% done') >= 0 && html.indexOf('opacity:0.3') >= 0,
        'a part-done stage is drawn faint with its finished share over it, and says the figure');
    ok(html.indexOf('Screening') >= 0 && html.indexOf('Design') >= 0, 'both stages are drawn');
}

// ---- a stage that has not started must not look like one that is finished -----------------
//
// The first cut drew only the part-done stages faint, so a stage at 0% drew exactly like one
// at 100%: both solid, both apparently finished. A five-stage chart said a programme was done
// when two of its stages had not started. Once ANY stage reports progress, every bar is faint
// with its finished share over it.
{
    const PV = new Function('return (' + view + ')();')();
    const mk = (dones) => PV.clean({
        kind: 'program-plan', currency: 'USD', total: 0,
        phases: dones.map((d, i) => ({
            name: 'S' + i, group: 'Design',
            start: new Date(Date.UTC(2026, 0, 5 + i * 30, 12)).toISOString(),
            end: new Date(Date.UTC(2026, 0, 26 + i * 30, 12)).toISOString(),
            cost: 0, done: d
        })),
        milestones: [], groups: []
    });
    const tracked = PV.html(mk([100, 0]), { noHead: true, compact: false });
    ok(/not started/.test(tracked), 'a stage at nought per cent says so');
    ok(/>done</.test(tracked) || /done</.test(tracked), 'and a finished one says it is done');
    ok((tracked.match(/opacity:0\.3/g) || []).length === 2,
        'every bar on a plan that tracks progress is drawn faint, the finished one included');

    // A forecast reports no progress anywhere and must draw exactly as it always did.
    const forecast = PV.html(mk([0, 0]), { noHead: true, compact: false });
    ok(!/opacity:0\.3/.test(forecast), 'a plan that tracks nothing draws solid, as a forecast always has');
    ok(!/not started/.test(forecast), 'and does not label every stage as not started');

    const code = codeOf(view);
    ok(/const tracking = /.test(code), 'whether a plan tracks progress is decided once, for the whole plan');
    ok(/todayIn/.test(code), 'today is marked, which is what makes a part-filled bar mean anything');
}

// ---- nothing in these screens asks through the modal that renders underneath them ---------
for (const [nm, src] of [['console', con], ['dashboard', dash], ['gantt', gantt]]) {
    const code = codeOf(src);
    ok(code.indexOf('confirm.js') < 0, nm + ' does not open a dialog that renders under its own overlay');
    ok(code.indexOf('showModal') < 0, nm + ' does not reach for the widget layer');
}

// ---- a file opens beside the project, not instead of it ----------------------------------
{
    const code = codeOf(kinds);
    ok(/window\.open\(/.test(code), 'a file opens in a new tab');
    ok(/_blank/.test(code) && /noopener/.test(code), 'in a new tab, with no handle back on this page');
    ok(/pushState/.test(code), 'and falls back to this tab when the browser refuses the pop-up');
    ok(codeOf(con).indexOf('Save the project before opening a file') < 0,
        'opening a file no longer has to refuse because the project would be lost');
}

// ---- the schedule screen can save, so the work does not sit unsaved behind it -------------
//
// It used to offer only "Use this schedule", which handed the plan back to the project console
// and left it unsaved there: the work was done, the chart was right, and nothing on the screen
// said that closing the tab would lose all of it. The second press was somewhere else entirely.
{
    const g = codeOf(gantt);
    ok(/O\.save/.test(g), 'the schedule screen saves through the caller, which owns the document');
    ok(/g-done/.test(g), 'and offers a way out once it is written');
    ok(/Nothing to save yet/.test(gantt),
        'an empty schedule is refused rather than written over a real one');
    ok(/unsaved\(\)/.test(g) && /Press again to leave without/.test(gantt),
        'and leaving with unsaved changes says so, on the button, where it can be seen');
    const c = codeOf(con);
    ok(/const writeDoc = /.test(c) && /throw new Error/.test(c),
        'writing the project throws rather than reporting, so another screen can say what went wrong');
    ok(/save: async \(p\) =>/.test(c), 'and the console hands that down to the schedule screen');
}

// ---- the schedule is on both screens -----------------------------------------------------
ok(/project\/gantt\.js/.test(codeOf(con)), 'the console opens the schedule editor');
ok(/fundraise\/plan-view\.js/.test(codeOf(con)), 'and draws it with the shared renderer');
ok(/fundraise\/plan-view\.js/.test(codeOf(dash)), 'the dashboard draws it with the same one');
ok(!/plan-view[\s\S]{0,400}function html/.test(codeOf(con)), 'and neither screen grew its own renderer');

console.log(fails ? '\n' + fails + ' failed' : '\nall good');
process.exit(fails ? 1 : 0);
