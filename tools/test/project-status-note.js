// WHERE A PROJECT HAS GOT TO: A FACT, AND THEN A SENTENCE.
//
//     node tools/test/project-status-note.js
//
// Saving a project now writes a one-line summary that shows at the top of the project page and
// in the list of projects. That line is in the place where a reader stops reading and starts
// believing, so almost everything here is about keeping it honest.
//
// THE ORDER IS THE POINT. project/status-note.js reads the project and works out where it
// stands with NO MODEL INVOLVED: which positions are filled, what the schedule says, which stage
// today falls in, what is late. Then it compares that against the status the LAST sentence was
// written from, which the note carries with it, and that difference is what "what happened last
// time" means -- two snapshots of the same facts, not a model's recollection. Only then is a
// model asked to read those facts aloud in one sentence.
//
// WHAT THIS PINS.
//
//   A NUMBER IN THE SENTENCE IS A NUMBER ON THE PAGE. Everything the model is given is in the
//   status object, and the status object is stored beside the sentence, so any figure in it can
//   be checked. The prompt forbids rounding "70% done" into "nearly finished".
//
//   A MODEL'S SENTENCE SAYS IT IS ONE. It is marked as written by a model rather than shown as
//   something the project measured.
//
//   NO MODEL, NO PROBLEM. If the model cannot be reached the save still happens, the status
//   object is still right, and the screens fall back to a line assembled from that object --
//   plainer, and never wrong.
//
//   LATE MEANS PAST ITS END AND UNFINISHED, and only on a plan that records progress at all.
//   A forecast records none, so calling every stage of one late would be the first sentence on
//   every project that has not started.
//
//   SAVING IS NOT HELD UP BY WRITING. The project is written first and the sentence second, as
//   its own save, because a model takes seconds and can fail.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

const snSrc = fs.readFileSync('project/status-note.js', 'utf8');
const con = fs.readFileSync('project/console.js', 'utf8');
const dash = fs.readFileSync('project/dashboard.js', 'utf8');
const list = fs.readFileSync('project/projects-screen.js', 'utf8');
const py = fs.readFileSync('py/bio/project/status-line.py', 'utf8');

const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();

(async () => {
    // The real module, with the real slots and the real renderer behind it.
    const mods = {
        'project/slots.js': fs.readFileSync('project/slots.js', 'utf8'),
        'fundraise/plan-view.js': fs.readFileSync('fundraise/plan-view.js', 'utf8'),
        'project/status-note.js': snSrc
    };
    const cache = {};
    let asked = null;
    let failModel = false;
    const exec = async (path, ...args) => {
        if (path === '/py/bio/project/status-line.py') {
            asked = { status: JSON.parse(args[1]), changed: JSON.parse(args[2]) };
            if (failModel) throw new Error('model unreachable');
            return { status: 'OK', line: 'Synthesis is running at 70% done; the primary screen was filled with screen.csv.', model: 'claude-sonnet-5-5' };
        }
        if (!mods[path]) throw new Error('no module ' + path);
        if (!cache[path]) cache[path] = new Function('exec', 'return (' + mods[path] + ')')(exec);
        return await cache[path](...args);
    };
    global.EngineMonitor = function () { };
    const SN = await exec('project/status-note.js');

    const now = Date.now();
    const doc = {
        kind: 'project', name: 'SPTLC2', status: 'Active', started: '2026-09-29', due: '',
        updated: iso(now), updatedBy: 'jeffmilto@gmail.com',
        files: [{ path: '/u/p/sptlc2.baja', name: 'sptlc2.baja', role: 'Primary design', added: '2026-11-01' }],
        comment: 'Vendor slipped a week on the oligos.',
        primary: '/u/p/sptlc2.baja',
        extraSlots: [], slotDates: { primary: iso(now - 30 * DAY) },
        plan: {
            kind: 'program-plan', currency: 'USD', total: 260000,
            phases: [
                { name: 'Design', group: 'Design', start: iso(now - 60 * DAY), end: iso(now - 40 * DAY), cost: 10000, done: 100 },
                { name: 'Synthesis', group: 'Synthesis', start: iso(now - 40 * DAY), end: iso(now + 10 * DAY), cost: 250000, done: 70 },
                { name: 'Primary screen', group: 'Screening', start: iso(now + 12 * DAY), end: iso(now + 40 * DAY), cost: 0, done: 0 }
            ],
            milestones: [], groups: [{ name: 'Design', cost: 10000 }, { name: 'Synthesis', cost: 250000 }]
        }
    };

    // ---- the facts, with no model anywhere near them ---------------------------------
    const st = SN.build(doc, 'jeffmilto@gmail.com');
    ok(st.name === 'SPTLC2' && st.state === 'Active', 'the status object carries what the project says it is');
    // THE STATUS OBJECT IS THREE THINGS: the chart, the files, and what the owner typed. The
    // positions it used to carry were a second rendering of what the files already say about
    // themselves, and a position being filled says a file exists rather than how the work goes.
    ok(st.files.length === 1 && st.files[0].name === 'sptlc2.baja' && st.files[0].role === 'Primary design',
        'the files are named, each with what it is for');
    ok(JSON.stringify(st.files).indexOf('/u/p/') < 0,
        'by name only: what a file is called is worth saying, where it sits in an account is not');
    ok(st.positions === undefined, 'and there are no positions to render twice');
    ok(typeof st.comment === 'string', 'the owner\u2019s own note is in it');
    ok(st.schedule && st.schedule.stages === 3, 'the schedule is read through the renderer that draws it');
    ok(st.schedule.now_running.length === 1 && st.schedule.now_running[0].name === 'Synthesis',
        'the stage today falls in is worked out here, not guessed at by a model');
    ok(st.schedule.now_running[0].done === 70, 'with its progress as recorded, unrounded');
    ok(st.schedule.next_up && st.schedule.next_up.name === 'Primary screen', 'and the one after it');
    ok(st.schedule.late.length === 0, 'a finished stage in the past is not late');

    // ---- late is past its end AND unfinished -----------------------------------------
    {
        const d2 = JSON.parse(JSON.stringify(doc));
        d2.plan.phases[1].end = iso(now - 11 * DAY);
        const s2 = SN.build(d2, '');
        ok(s2.schedule.late.length === 1 && s2.schedule.late[0].name === 'Synthesis',
            'a stage past its end and unfinished is late');
        ok(s2.schedule.late[0].days_over === 11, 'by a number of days anybody can check');

        // A forecast records no progress at all, so none of it is late.
        const d3 = JSON.parse(JSON.stringify(d2));
        for (const ph of d3.plan.phases) ph.done = 0;
        const s3 = SN.build(d3, '');
        ok(s3.schedule.tracking_progress === false && s3.schedule.late.length === 0,
            'a plan that records no progress has nothing late, because nothing is claimed about it');
    }

    // ---- what happened last time is a diff, not a memory -------------------------------
    {
        const before = SN.build(doc, '');
        const after = JSON.parse(JSON.stringify(doc));
        after.files.push({ path: '/u/p/screen.csv', name: 'screen.csv', role: 'Primary screen', added: '2026-12-01' });
        after.comment = 'Oligos arrived. Screening set up for Monday.';
        const st2 = SN.build(after, '');
        const ch = SN.changed(before, st2);
        // BY NAME. "Added 1 file" was true and useless; which file, and what it is for, is what
        // somebody wants from a line saying what happened last time.
        //
        // AND SAID TO BE A FILE. A bare filename in a status line reads as the name of a thing
        // that was done -- "added SPTLC2-ko-rerun.xlsx" looks like a rerun somebody performed --
        // and nothing in the sentence tells the reader otherwise. The role is the qualifier where
        // there is one.
        ok(ch.some((x) => /added the primary screen file screen\.csv/.test(x)),
            'a file arriving since the last save is said by name, by what it is for, and as a file: '
            + ch.join(' | '));
        ok(!ch.some((x) => /(^|[\s(])screen\.csv/.test(x) && !/file screen\.csv/.test(x)),
            'and never as a bare name');
        ok(ch.some((x) => /the note now says: Oligos arrived/.test(x)),
            'and the owner\u2019s note is carried, not merely reported as changed');
        ok(SN.changed(before, before).length === 0,
            'a project that did not change says nothing changed, rather than inventing movement');
        ok(SN.changed(null, st2).length === 0,
            'and a first-ever save has nothing to compare against, so it claims no history');
    }

    // ---- the model is given the facts and nothing else ---------------------------------
    {
        const ch = ['Primary screen was filled with screen.csv'];
        const got = await SN.ask(st, ch);
        ok(/70% done/.test(got.line), 'the sentence comes back');
        ok(asked && asked.status.schedule.now_running[0].done === 70,
            'and the model was handed the worked-out status, not the project document');
        ok(asked.changed.length === 1, 'and the list of what moved');
        ok(JSON.stringify(asked.status).indexOf('/u/p/') < 0,
            'no full paths go out: a file is named, its place in the account is not');
    }

    // ---- no model, no problem ----------------------------------------------------------
    {
        failModel = true;
        const got = await SN.ask(st, []);
        failModel = false;
        ok(got.line === '', 'an unreachable model returns no sentence rather than a made-up one');
        const p = SN.plain(st);
        ok(/Synthesis is running at 70% done/.test(p), 'and the facts still make a plainer line: ' + p);
        // NOT A COUNT OF POSITIONS. It used to end "0 of 5 positions filled", which says nothing:
        // the positions are listed in full further down the same page, each one saying whether it
        // is filled and with what, so a tally is a worse copy of what is already on screen -- and
        // at zero it spends the most prominent line on the page saying nothing happened.
        ok(!/\d+ of \d+/.test(p), 'and does not count the positions at it: ' + p);
        ok(/sptlc2\.baja|Vendor slipped/.test(p),
            'it names the file or says what the owner said, which are facts about the project');
        ok(/^[A-Z]/.test(p), 'and it is a sentence, so it starts like one: ' + p);
        ok(!/\d{4}-\d{2}-\d{2}/.test(p),
            'with its dates read as dates rather than as fields: ' + p);

        // An empty project says so, in a sentence, rather than reporting zeroes.
        const empty = SN.plain(SN.build({ kind: 'project', name: 'New one', files: [], comment: '' }, ''));
        ok(empty === 'Nothing recorded yet beyond the name.', 'an empty project gets one true short line: ' + empty);
        ok(!/0 of/.test(empty), 'and never "0 of 5"');
        ok(SN.text({ name: 'x', note: null, files: [], primary: '' }).byModel === false,
            'a project with no sentence is not presented as having one');
    }

    // ---- a model's sentence says it is one ----------------------------------------------
    {
        const S = await (new Function('exec', 'return (' + fs.readFileSync('baja/ui/console-shell.js', 'utf8') + ')')(exec))();
        const withNote = Object.assign({}, doc, {
            note: { line: 'Synthesis is running at 70% done.', written_by: 'model',
                model: 'claude-sonnet-5-5', built: iso(now), status: st, changed: [] }
        });
        const html = SN.banner(withNote, S);
        ok(/Summary/.test(html), 'the line is marked as a summary rather than shown as a measurement');
        ok(/claude-sonnet-5-5/.test(html), 'and names the model that wrote it');
        ok(/70% done/.test(html), 'and shows the sentence');

        const plainDoc = Object.assign({}, doc, { note: null });
        const html2 = SN.banner(plainDoc, S);
        ok(!/Summary/.test(html2),
            'a line the project assembled from its own figures carries no such mark, having nothing to attribute');
        ok(html2.length > 60, 'but is still shown');

        // It must escape: the sentence arrives from a model and goes into a page.
        const nasty = Object.assign({}, doc, {
            note: { line: 'x <img src=q onerror=alert(1)> y', written_by: 'model', model: 'm', built: iso(now), status: st }
        });
        ok(SN.banner(nasty, S).indexOf('<img') < 0, 'and a sentence is escaped on the way into the page');
    }

    // ---- saving is not held up by writing -------------------------------------------------
    {
        const c = codeOf(con);
        ok(/await writeDoc\(\);[\s\S]{0,400}addNote\(\);/.test(c),
            'the project is written first and the sentence second');
        ok(!/await addNote\(\)/.test(c), 'and the save does not wait on the model');
        ok(/doc\.note = \{/.test(c) && /status: st/.test(c),
            'the facts the sentence was written from are stored with it, so the next save can diff them');
        ok(/written_by: got\.line \? 'model' : ''/.test(c), 'and the sentence records that a model wrote it');
    }

    // ---- all three screens show the same line, drawn by one definition ---------------------
    for (const [name, src] of [['console', con], ['dashboard', dash], ['the projects list', list]]) {
        ok(/SN\.banner\(/.test(codeOf(src)), name + ' shows the line');
    }
    ok((codeOf(dash).match(/font:14px\/1\.55 system-ui;color:#dff1f7/g) || []).length === 0,
        'and none of them draws its own version of it');

    // ---- the prompt forbids the things that would make the line unsafe ----------------------
    ok(/ONLY WHAT YOU ARE GIVEN/.test(py), 'the prompt says the facts are the only source');
    ok(/DO NOT ROUND, SOFTEN OR CHARACTERISE A NUMBER/.test(py), 'and that a figure is not to be softened');
    ok(/NO JUDGEMENT AND NO ADVICE/.test(py), 'and that it is not to judge or advise');
    ok(/COUNT NOTHING/.test(py),
        'and that it may not fall back on a tally, which it has the figures to do');
    // THE SUMMARY READS THREE THINGS: the chart, the files and the owner's note.
    ok(/the Gantt chart/.test(py) && /its milestones placed against today/.test(py),
        'the prompt says the schedule it is given includes the milestones, placed against today');
    ok(/each with what it is for \(its role\)/.test(py), 'and the files with what each is for');
    ok(/THE OWNER'S NOTE \(STATUS\.comment\) IS THE BEST THING YOU HAVE/.test(py),
        'and that the owner\u2019s note is the one thing nothing else could have worked out');
    ok(/Never contradict it/.test(py),
        'and is never to be contradicted by the chart, because the person who typed it knows more');
    ok(/MILESTONES ARE WHAT A PROGRAMME IS MEASURED BY/.test(py),
        'with milestones preferred to stages where both would fit');
    ok(/temperature=0/.test(py), 'asked at temperature zero, since this is reporting and not writing');
    ok(/resolve_model/.test(py), 'and through the one place a retired model id is mapped');
    ok(/works\.resolve\(\{"status": "ERROR", "line": ""/.test(py),
        'a failure returns no line rather than a half-written one');

    // ---- A STATUS OBJECT SAVED BY AN OLDER VERSION ---------------------------------------
    //
    // THIS IS THE ONE THAT BROKE THE PROJECTS PAGE. The status object used to carry `files` as a
    // COUNT with a `positions` array beside it; it now carries `files` as a list of
    // {name, role, added} and no positions. Every project saved before that change has the old
    // shape sitting in doc.note.status, and plain() went straight to st.files.slice --
    // "(st.files || []).slice is not a function" -- which threw while drawing the row, took the
    // whole list with it, and left the page on "Reading your folders..." for ever.
    //
    // A stored object is a record written by whatever version was running that day. Every read
    // of one goes through readStatus, which treats a field of the wrong type as absent rather
    // than trusting it into a method call.
    {
        const OLD = {
            name: 'SPTLC2', state: 'Active', files: 3,          // a COUNT, as it used to be
            positions: [{ key: 'primary', label: 'Primary design', filled: true, file: 'x.baja' }],
            positions_filled: 1, positions_total: 5,
            schedule: { stages: 2, now_running: [{ name: 'Synthesis', done: 70, end: '2026-12-11' }],
                late: [], next_up: null, tracking_progress: true, milestones: [] },
            last_saved: '2026-11-30'
        };

        let line = null;
        try { line = SN.plain(OLD); } catch (e) { line = 'THREW: ' + e.message; }
        ok(typeof line === 'string' && line.indexOf('THREW') < 0,
            'the old shape does not throw on its way to a sentence: ' + line);
        ok(/Synthesis is running at 70% done/.test(line),
            'and what it does still carry is still said');
        // What cannot be recovered is not invented: the old status recorded that there were
        // three files, not which three.
        const r = SN.readStatus(OLD);
        ok(Array.isArray(r.files) && r.files.length === 0, 'the file list comes back empty rather than wrong');
        ok(r.file_count === 3, 'with the count kept, since that is what was actually recorded');
        ok(r.positions === undefined, 'and the positions are not carried forward');

        // changed() reads a stored status too, and iterating a number is the same crash.
        let ch = null;
        try { ch = SN.changed(OLD, SN.build(doc, '')); } catch (e) { ch = 'THREW: ' + e.message; }
        ok(Array.isArray(ch), 'diffing against the old shape does not throw either');

        // And the row that draws it must never take the page down, whatever is in the document.
        const S2 = await (new Function('exec', 'return (' + fs.readFileSync('baja/ui/console-shell.js', 'utf8') + ')')(exec))();
        for (const bad of [
            { note: { line: '', status: OLD } },
            { note: { status: { files: 'not even a number' } } },
            { note: { status: [] } },
            { note: 'a string where an object goes' },
            { files: 7 },
            null
        ]) {
            let html = null;
            try { html = SN.banner(bad, S2); } catch (e) { html = 'THREW: ' + e.message; }
            ok(typeof html === 'string' && html.indexOf('THREW') < 0,
                'a banner from ' + JSON.stringify(bad).slice(0, 46) + ' is a string, not a throw');
        }

        const list = fs.readFileSync('project/projects-screen.js', 'utf8');
        ok(/catch \(e\) \{ return brokenRow\(r, i, e\); \}/.test(list),
            'and a row that cannot be drawn is one broken row, not an empty page');
        ok(/Could not draw the list/.test(list),
            'with the page saying what happened rather than sitting on "Reading your folders"');
    }

    console.log(fails ? '\n' + fails + ' failed' : '\nall good');
    process.exit(fails ? 1 : 0);
})();
