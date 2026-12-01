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

    // ---- uploading: a binary is refused by its bytes ------------------------------------------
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
    ok(/export it as CSV/i.test(pick), 'and a refusal says what to do instead');

    // The reason the refusal exists, named where somebody changing it will read it.
    ok(/writeFileSync/.test(pick), 'with the server behavior that forces it written down beside it');

    // ---- both screens read the whole list from one definition ------------------------------------
    ok(/SL\.all\(doc\)/.test(codeOf(con)), 'the console lists every position, built-in and added');
    ok(/SL\.all\(doc\)/.test(codeOf(dash)), 'and so does the dashboard');
    // The count is gone: "0 of 5 filled in" over five rows that each said "Not yet" was the
    // same nothing said twice, and once the empty rows went there was nothing left to count.
    ok(!/of ' \+ SL\.count\(doc\)/.test(codeOf(dash)), 'and neither screen counts them at the reader');
    ok(/SL\.dateOf/.test(codeOf(con)) && /SL\.dateOf/.test(codeOf(dash)),
        'and both show when a position was filled');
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
        ok(/const roleList = \(\) => SL\.all\(doc\)/.test(code),
            'the roles come from the positions, so the two cannot drift apart');
        ok(!/'Workbook'/.test(code) && !/'Analytics'/.test(code),
            'Workbook and Analytics are gone, having never been read by anything');
        ok(/PLAIN_ROLES = \['Design', 'Report', 'Data', 'Other'\]/.test(code),
            'with a short tail for files that answer none of the positions');
        ok(/const slot = slotForRole\(el\.value\);/.test(code) && /SL\.set\(doc, slot\.key/.test(code),
            'choosing a position in the dropdown fills that position');
        ok(/SL\.clear\(doc, x\.key\)/.test(code),
            'and choosing a plain label takes the file out of the position it held');
        ok(/SL\.set\(doc, 'primary', f\.path, f\.name\)/.test(code),
            'the Primary button goes the same way, so the primary design is dated like the rest');
        ok(!/doc\.primary = f\.path/.test(code),
            'and nothing sets the primary design by hand any more');
    }

    // ---- Status shows what happened, not a list of what has not ------------------------------
    //
    // Every position used to get a row whether or not it was filled, and every empty one carried
    // a sentence explaining what would go in it. Five cards of standing prose stood between the
    // reader and anything true of their own project. "An empty position is itself an answer" is
    // right the first time somebody reads the page and a script by the third.
    {
        const con = fs.readFileSync('project/console.js', 'utf8');
        const dash = fs.readFileSync('project/dashboard.js', 'utf8');
        const cc = codeOf(con), dc = codeOf(dash);

        for (const [nm, code] of [['the console', cc], ['the dashboard', dc]]) {
            ok(/filter\(\(x\) => SL\.pathOf\(doc, x\.key\)\)/.test(code),
                nm + ' lists the positions that are filled');
            ok(!/Not yet\. ' \+ esc\(slot\.note\)/.test(code) && !/esc\(slot\.note\) \+ '<\/div>'/.test(code),
                nm + ' does not print a paragraph about each position that is not');
        }
        // Nothing is unsaid: what is missing is named, once.
        ok(/Not yet: ' \+ esc\(left\.join/.test(dc),
            'the dashboard names what is missing in one line rather than a card each');
        ok(/title="' \+ esc\(x\.note\)/.test(cc),
            'and in the console the sentence becomes the add button\u2019s tooltip, available and silent');
        ok(/class="pc-slot-add" data-k="'\s*\+ esc\(x\.key\)/.test(cc),
            'with a button per empty position, which is fewer presses than a card each as well as less to read');

        // The page does not advertise its own roadmap to somebody reading their project.
        ok(!/Still to come/.test(cc) && !/Still to come/.test(dc), 'and nothing promises future features');
        ok(!/An empty position is an answer too/.test(cc), 'nor explains itself above the answer');
    }

    console.log(fails ? '\n' + fails + ' failed' : '\nall good');
    process.exit(fails ? 1 : 0);
})();
