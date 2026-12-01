// A PROJECT'S OWN POSITIONS, AND WHEN EACH ONE WAS FILLED.
//
//     node tools/test/project-positions.js
//
// Status began as five fixed positions, which are the questions asked of every programme. But a
// project has steps nobody else's has -- a tox run, an ethics approval, a collaborator's assay --
// and a list that cannot hold them sends them to the free-text note on a file row, where nothing
// reads them.
//
// WHAT THIS PINS.
//
//   A POSITION RECORDS WHEN IT WAS FILLED, at the moment of filling. A file system records when
//   a FILE last changed, which is a different fact: a design saved this morning may have been
//   the primary design since August, and the page should say August.
//
//   THE FIVE BUILT-IN POSITIONS ARE NOT THE PROJECT'S TO DELETE. An empty one is an answer -- it
//   says the thing has not been done yet -- so there is nothing to tidy away.
//
//   A FILE ANSWERS ONE QUESTION. Moving a file into a second position empties the first, and
//   takes its date with it, or the page would claim the same file is two different things.
//
//   A BINARY IS REFUSED ON UPLOAD, BY ITS BYTES. /save-user-data writes req.body.value with
//   fs.writeFileSync(path, '' + value) -- a UTF-8 string. A .xlsx put through that comes back
//   with the right name and the wrong bytes: it opens as corrupt, or worse, half-opens. Storing
//   it anyway and letting somebody find out later is the failure that costs the most to find.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

const slotsSrc = fs.readFileSync('project/slots.js', 'utf8');
const pick = fs.readFileSync('project/pick-from-files.js', 'utf8');
const con = fs.readFileSync('project/console.js', 'utf8');
const dash = fs.readFileSync('project/dashboard.js', 'utf8');

// The real module, run.
const SL = new Function('return (' + slotsSrc + ')();')();

(async () => {
    const S = await SL;
    const doc = { kind: 'project', files: [], primary: '', slots: {}, extraSlots: [], slotDates: {} };

    // ---- the five are there before anything is added -------------------------------------
    ok(S.SLOTS.length === 5, 'five positions every programme has');
    ok(S.all(doc).length === 5, 'and nothing else until the project adds one');
    ok(S.SLOTS.map((x) => x.key).join(',') === 'primary,compounds,screen,dose,raw',
        'in the order the work happens in');

    // ---- adding one ----------------------------------------------------------------------
    const row = S.addSlot(doc, 'Tox run');
    ok(!!row && row.label === 'Tox run', 'a position can be added');
    ok(!!row.added && !isNaN(Date.parse(row.added)), 'and is dated at the moment it is added');
    ok(S.all(doc).length === 6 && S.count(doc) === 6, 'and joins the list');
    ok(S.all(doc)[5].custom === true, 'marked as the project’s own, so the screens can offer to drop it');
    ok(S.all(doc)[0].custom !== true, 'and a built-in one is not');

    // A label with nothing sluggable in it still gets a key of its own.
    S.addSlot(doc, '????');
    S.addSlot(doc, 'Tox run');
    const keys = S.all(doc).map((x) => x.key);
    ok(keys.length === new Set(keys).size, 'two positions never share a key, whatever they are called');

    // ---- filling one records the date ------------------------------------------------------
    S.set(doc, 'compounds', '/u/projects/order.csv', 'order.csv');
    ok(S.pathOf(doc, 'compounds') === '/u/projects/order.csv', 'filling a position points it at the file');
    ok(!!S.dateOf(doc, 'compounds'), 'and records when');
    ok(doc.files.length === 1 && doc.files[0].role === 'Compounds ordered',
        'the file joins the project with the position as its role');
    ok(S.filled(doc) === 1, 'one of them filled in');

    // ---- a file answers one question ---------------------------------------------------------
    S.set(doc, 'raw', '/u/projects/order.csv', 'order.csv');
    ok(!S.pathOf(doc, 'compounds'), 'moving a file to another position empties the first');
    ok(!S.dateOf(doc, 'compounds'), 'and takes its date with it, so the page cannot claim both');
    ok(!!S.dateOf(doc, 'raw'), 'while the new one is dated');

    // ---- clearing -----------------------------------------------------------------------------
    S.clear(doc, 'raw');
    ok(!S.pathOf(doc, 'raw') && !S.dateOf(doc, 'raw'), 'clearing empties the position and its date');
    ok(doc.files.length === 1, 'and leaves the file in the project, which is a different question');

    // ---- the built-in five are not the project's to delete --------------------------------------
    S.removeSlot(doc, 'primary');
    ok(S.all(doc).filter((x) => x.key === 'primary').length === 1,
        'a built-in position cannot be removed: an empty one is itself an answer');
    const n = S.all(doc).length;
    S.removeSlot(doc, row.key);
    ok(S.all(doc).length === n - 1, 'one the project added can be');

    // ---- a custom position takes any file --------------------------------------------------------
    const tox = S.addSlot(doc, 'Ethics approval');
    const slot = S.find(doc, tox.key);
    ok(slot.match === S.ANY, 'a position the project invented takes any file: it knows what answers it, this module does not');
    ok(S.find(doc, 'nope') === null, 'and a key that is not a position is not one');

    // ---- the ceiling ----------------------------------------------------------------------------
    while (S.addSlot(doc, 'x' + Math.random())) { if (S.all(doc).length > 40) break; }
    ok(S.all(doc).length <= 5 + S.CUSTOM_MAX, 'a project cannot grow an unbounded list of positions');

    // ---- uploading: a binary is ROUTED by its bytes, no longer refused by them ----------------
    //
    // It used to be refused, which left the Report position searching the account for PDFs and
    // the upload control beside it refusing one. /upload was already there and is binary-safe, so
    // the sniff now picks the route instead of producing a message. tools/test/upload-binary.js
    // covers the upload itself; what is pinned here is that the sniff is still done on the bytes.
    const code = codeOf(pick);
    ok(/readAsArrayBuffer/.test(code), 'an upload is looked at as bytes before it is stored');
    ok(/0x50, 0x4b, 0x03, 0x04/.test(code), 'a zip-based file (xlsx, docx) is recognized');
    ok(/0x25, 0x50, 0x44, 0x46/.test(code), 'and a PDF');
    ok(/b\[i\] === 0/.test(code), 'and anything else with a NUL byte in it');
    ok(/save-user-data/.test(code) && /readAsText/.test(code),
        'a text file is read as text and saved into the account');
    ok(/const safe = /.test(code) && /slice\(0, 120\)/.test(code) && /\$\{?''\}?|upload\.txt/.test(code),
        'the name it is saved under is cleaned and bounded');
    ok(code.indexOf("replace(/^\\.+/, '')") >= 0, 'and cannot start with a dot');
    ok(/exec\('project\/upload-file\.js'/.test(code) && !/export it as CSV/i.test(pick),
        'and a binary goes through the binary-safe route rather than being turned away');

    // The reason the refusal exists, named where somebody changing it will read it.
    ok(/writeFileSync/.test(pick), 'with the server behavior that forces it written down beside it');

    // ---- the positions live on the files, read from one definition --------------------------------
    //
    // They used to be a section of their own on both screens. They are now the role beside each
    // file, which is the same statement in the one place the file already is.
    ok(/SL\.adding\(doc\)/.test(codeOf(con)),
        'the console builds the role list from the positions and kinds');
    // The count is gone: "0 of 5 filled in" over five rows that each said "Not yet" was the
    // same nothing said twice, and once the empty rows went there was nothing left to count.
    ok(!/SL\./.test(codeOf(dash)), 'and the dashboard needs none of it, having no positions to draw');
    ok(/SL\.set\(doc, /.test(codeOf(con)),
        'and setting one still goes through the module, so it stays exclusive and dated');
    ok(!/extraSlots/.test(codeOf(dash)), 'neither screen reaches past the module into the raw field');

    // ---- the file row's role dropdown IS the positions ---------------------------------------
    //
    // It offered Primary design, Design, Workbook, Analytics, Report, Data, Other -- a vocabulary
    // invented before Status existed. Two inches below it the same page asked the same question
    // in different words, so a file could be marked Analytics in one place and be nothing at all
    // in the other, with nothing reconciling the two. Workbook and Analytics named no question
    // anybody asks of a programme, which is why nothing ever read them.
    {
        const con = fs.readFileSync('project/console.js', 'utf8');
        const code = codeOf(con);
        ok(/const roleList = \(\) => addList\(\)/.test(code) && /SL\.adding\(doc\)/.test(code),
            'the roles come from the positions and kinds, so the two cannot drift apart');
        // EXCEPT THE PRIMARY DESIGN. That one has had its own control on this row all along --
        // the Primary badge, which marks and unmarks it -- so offering it in the dropdown as
        // well put one statement in two places on a single row, which is the thing this list
        // was consolidated to stop.
        ok(/filter\(\(x\) => x\.key !== 'primary'\)/.test(code),
            'the primary design is not offered in the dropdown, having its own badge on the same row');
        // AND SO DOES ANY ROLE THE LIST NO LONGER OFFERS. Guarding only the primary design left
        // the other way in: a project saved when the dropdown had other words in it -- the
        // Workbook and Analytics taken out of it above -- has a stored role that is not among the
        // options, and a select whose value is not an option displays the FIRST one. So the row
        // read "Compounds ordered" for a file that was the primary design, and the next change to
        // that row would have made it true. Found by rendering the screen, not by this test,
        // which had pinned the one expression instead of the rule.
        ok(/have\.indexOf\(cur\) < 0/.test(code) && /orphan \? '<option selected disabled>'/.test(code),
            'and a role the dropdown does not offer is shown as itself rather than read as the '
            + 'first option');
        ok(/const cur = isPrimary \? SL\.byKey\.primary\.label/.test(code),
            'the primary design being one such role, named by the badge beside it');
        ok(/!orphan && r === \(f\.role \|\| 'Other'\)/.test(code),
            'and nothing else in the list is selected while that one is');
        ok(!/'Workbook'/.test(code) && !/'Analytics'/.test(code),
            'Workbook and Analytics are gone, having never been read by anything');
        // The plain labels live in project/slots.js with the positions, each naming its own file
        // type, rather than as a list of bare words in the screen that draws them.
        ok(!/PLAIN_ROLES/.test(code), 'with no second list of labels kept in the screen');
        ok(S.KINDS.length === 3 && S.KINDS.every((x) => x.kind && x.match),
            'and a short tail of labels for files that answer none of the positions, each with a file type');
        ok(/const slot = slotForRole\(el\.value\);/.test(code) && /SL\.set\(doc, slot\.key/.test(code),
            'choosing a position in the dropdown fills that position');
        ok(/SL\.clear\(doc, x\.key\)/.test(code),
            'and choosing a plain label takes the file out of the position it held');
        ok(/SL\.set\(doc, 'primary', f\.path, f\.name\)/.test(code),
            'the Primary button goes the same way, so the primary design is dated like the rest');
        ok(!/doc\.primary = f\.path/.test(code),
            'and nothing sets the primary design by hand any more');
    }

    // ---- Status is a comment, and the positions live on the files -----------------------------
    //
    // Status was five named positions, one row each, with the empty ones as buttons. Two things
    // were wrong. What a file is FOR is already said on the file itself, in the role beside it,
    // so the positions were a second rendering of the same facts. And none of it was status: a
    // position being filled says a file exists, not how the work is going.
    //
    // What nothing else on the page can work out is the sentence somebody would say out loud --
    // the assay drifted, the vendor slipped a week. The chart has the dates and the files have
    // the artifacts; the comment is the only place for what neither of them knows.
    {
        const con = fs.readFileSync('project/console.js', 'utf8');
        const dash = fs.readFileSync('project/dashboard.js', 'utf8');
        const cc = codeOf(con), dc = codeOf(dash);

        ok(/id="pc-comment"/.test(cc), 'the console offers a box to type where it has got to');
        ok(/bindText\('pc-comment', 'comment'\)/.test(cc), 'and keeps what is typed in it');
        ok(/doc\.comment/.test(dc), 'the dashboard shows it');
        ok(!/Not yet/.test(cc) && !/Not yet/.test(dc), 'and neither lists what has not happened');
        ok(!/slotRow/.test(cc) && !/slotRow/.test(dc), 'with the position rows gone from both');
        ok(!/pc-slot/.test(cc), 'and their buttons with them');
        // The dashboard stopped needing the positions module at all; the console still uses it
        // for the role list on a file row, which is where the positions live now.
        ok(!/project\/slots\.js/.test(dc), 'the dashboard no longer reads the positions module');
        ok(/project\/slots\.js/.test(cc), 'and the console still does, for the role on a file');
        // An empty note draws nothing: a heading over a line explaining what could go under it
        // is the script this page spent the morning losing.
        ok(/\(''\s*\+\s*\(doc\.comment \|\| ''\)\)\.trim\(\)\s*\n?\s*\?/.test(dc)
            || /doc\.comment \|\| ''\)\)\.trim\(\)/.test(dc),
            'and says nothing at all when nothing is typed');
    }

    // ---- what a file is FOR decides which files are offered -----------------------------------
    //
    // "Add a file" used to show every file in the account, on the theory that the person knows
    // which extensions count. Saying what the file is for first is one more choice and several
    // fewer things to read: the chooser then searches for the files that could be it.
    {
        const con = fs.readFileSync('project/console.js', 'utf8');
        const code = codeOf(con);
        const d = { kind: 'project', files: [], primary: '', slots: {}, extraSlots: [], slotDates: {} };
        const names = S.adding(d).map((x) => x.label);

        ok(names.indexOf('Data') < 0,
            'Data is gone: every table in a programme is already one of the positions, so it named '
            + 'nothing the others did not and a file under it could not be found from the question asked');
        for (const n of ['Compounds ordered', 'Primary screen', 'Dose-response', 'Raw results', 'Design', 'Report', 'Other'])
            ok(names.indexOf(n) >= 0, 'you can add a ' + n.toLowerCase());

        const m = (label) => S.forLabel(d, label).match;
        ok(m('Design').test('x.baja') && m('Design').test('x.design') && !m('Design').test('x.csv'),
            'a design is a .baja or .design');
        for (const n of ['Compounds ordered', 'Raw results', 'Primary screen', 'Dose-response']) {
            ok(m(n).test('x.csv') && m(n).test('x.xlsx'), n + ' is a CSV or a spreadsheet');
            ok(!m(n).test('x.baja') && !m(n).test('x.pdf'), 'and not a design or a PDF');
            // .tsv and .xls are those same two formats under other extensions, and a chooser that
            // refuses the file somebody is looking straight at is the failure this screen exists
            // to avoid. It has happened twice.
            ok(m(n).test('x.tsv') && m(n).test('x.xls'), 'including the same formats under their other names');
        }
        ok(m('Report').test('x.pdf') && !m('Report').test('x.csv'), 'a report is a PDF');
        ok(m('Other').test('x.anything') && m('Other').test('x.pdf'), 'and Other is anything');
        ok(!m('Other').test('a-folder-with-no-extension'),
            'though still a file: something with no extension at all is not one');

        // The screen is built from that list rather than from its own copy of it.
        ok(/SL\.adding\(doc\)/.test(code), 'the console builds its Add dropdown from that one list');
        ok(/id="pc-add-kind"/.test(code) && !/'Add Design'/.test(code) && !/'Add another file'/.test(code),
            'and the two Add buttons are one dropdown');
        ok(/addKindSel\.value = '';/.test(code),
            'which resets to its prompt, being a verb rather than a setting the project is in');
        ok(/exclude: slot\.kind \? \(doc\.files \|\| \[\]\)\.map/.test(code),
            'adding under a plain label does not offer a file the project already has');
        ok(/const addKind = async/.test(code) === false, 'and the browse-everything path is gone, not merely unused');
    }

    console.log(fails ? '\n' + fails + ' failed' : '\nall good');
    process.exit(fails ? 1 : 0);
})();
