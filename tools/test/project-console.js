// A PROJECT IS THE WORK, NOT ONE OF THE FILES IT IS MADE OF.
//
//     node tools/test/project-console.js
//
// The work of getting one thing done is spread across four apps: a design in the editor, a
// workbook of costs and stages in Baja Project, data in Analytics, and whatever else is in My
// Files. Each knows its own file and nothing about the others, so there has been nowhere to
// see what a project IS -- which design is the one that matters, what it is costing, where it
// has got to.
//
// The two decisions this pins:
//
//   PATHS, NOT COPIES. A copy is a second version of a design the editor no longer updates:
//   the project shows last week's while the editor shows today's, and nothing on either
//   screen says which. A path keeps every file editable where it belongs.
//
//   NOT A FUNDRAISING PAGE. The console it is dressed as publishes a public display that
//   re-reads itself every few seconds, takes card payments and lists donors. A project needs
//   none of that and must not quietly acquire it. What the two share is how a console LOOKS.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const con = fs.readFileSync('project/console.js', 'utf8');
const shell = fs.readFileSync('baja/ui/console-shell.js', 'utf8');
const fund = fs.readFileSync('fundraise/console.js', 'utf8');
const pick = fs.readFileSync('project/pick-from-files.js', 'utf8');
const find = fs.readFileSync('project/find-files.js', 'utf8');
const apps = fs.readFileSync('baja/applications.js', 'utf8');

// THE WORD CHECKS BELOW READ THE CODE, NOT THE PROSE. Both files explain in comments what
// they deliberately are NOT -- "takes card payments and lists donors; a project needs none of
// that" -- and a check that counted those would be scoring the explanation of the boundary as
// a breach of it.
const codeOf = (src) => src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
const conCode = codeOf(con);
const shellCode = codeOf(shell);

// ---- PATHS, NOT COPIES -----------------------------------------------------------------
ok(/files: \[\]/.test(con) && /\{ path, name, role, kind, note, added \}/.test(con),
    'the document holds a list of files by path');
ok(!/graph-to-json|stringifyGraph|JSON\.stringify\(design/.test(con),
    'and nothing serialises a design into it');
ok(/a path that no longer opens/.test(con),
    'with the cost of that said: a file moved elsewhere leaves a path that does not open');
ok(/primary: ''/.test(con) && /SL\.set\(doc, 'primary', f\.path, f\.name\)/.test(con),
    'one design can be marked as the one the project IS');
// THREE ways to say the same thing now, and all three go through the same door: the Primary
// badge on a file row, the role dropdown on that row, and the Primary design position in
// Status. They were separate fields set by hand, so the badge could say one thing and the
// position another, and only the position was ever dated.
ok(/const roleList = \(\) => addList\(\)/.test(con) && /SL\.adding\(doc\)/.test(con),
    'the role dropdown offers the positions themselves rather than a vocabulary of its own');
ok(!/doc\.primary = f\.path/.test(codeOf(con)),
    'and nothing sets the primary design by hand beside them');
// A project usually has one design, so the first one added is the obvious primary.
ok(/const firstDesign = /.test(con), 'the first design added becomes the primary by itself');
ok(/A second design changes nothing/.test(con),
    'and a second does not, because by then it is a real choice');

// ---- REMOVING FROM A PROJECT IS NOT DELETING -------------------------------------------
//
// It USED to ask, through baja/lib/confirm.js, and that is exactly what broke it: the modal
// confirm.js falls back to renders UNDER a fixed overlay, so the question was invisible and
// Remove looked like a dead button. Nothing is being deleted -- the file stays in My Files and
// Add puts it back -- so it now removes the row and says so.
ok(/file itself is untouched|file itself stays/.test(con),
    'removing a file from the project says the file itself is untouched in My Files');
ok(codeOf(con).indexOf('confirm.js') < 0,
    'and does not ask through a dialog that renders beneath this very screen');

// ---- NOT A FUNDRAISING PAGE --------------------------------------------------------------
for (const no of ['stripe', 'checkout', 'donor', 'gifts', 'goal', 'raised', 'thermometer']) {
    ok(conCode.toLowerCase().indexOf(no) < 0, 'no ' + no + ' in the code');
}
ok(/NOT A FUNDRAISING PAGE/.test(con), 'and it says so, so the next hand knows it is deliberate');
// Raising money against a project already has a door.
ok(/Add to a fundraising campaign/.test(con),
    'pointing at the button that already exists for that');

// ---- ONE SHELL, SHARED --------------------------------------------------------------------
ok(/exec\('baja\/ui\/console-shell\.js'\)/.test(con), 'the project console takes its look from the shell');
ok(/exec\('baja\/ui\/console-shell\.js'\)/.test(fund), 'and so does the fundraising console');
ok(/const sec = SHELL\.sec/.test(fund) && /const tag = SHELL\.tag/.test(fund),
    'the helpers that grew in fundraising are now the shared ones');
// The shell must know how a console LOOKS and nothing about what either is for.
for (const no of ['stripe', 'campaign', 'project', 'donor', 'save-user-data']) {
    ok(shellCode.toLowerCase().indexOf(no) < 0, 'the shell code says nothing about ' + no);
}

// ---- THE FILE SET OPENS IN THE APP THAT OWNS EACH FILE -------------------------------------
// ONE table for what an extension means, in its own file, because a row's label, whether it
// offers Open, and which app that button goes to are three answers to the same question. Two
// screens read it; a third copy is where a new kind of file gets half-added.
const kinds = fs.readFileSync('project/file-kinds.js', 'utf8');
ok(/const KINDS = \[/.test(kinds), 'there is one table of what an extension means');
ok(!/const KINDS = \[/.test(con), 'and the console does not keep its own');
ok(/exec\('project\/file-kinds\.js'\)/.test(con), 'it reads that one');
for (const [ext, app] of [['baja', 'manchester/editor'], ['design', 'manchester/design-viewer'],
    ['mutmax', 'manchester/mutmatrix-viewer'], ['project', 'project/dashboard']]) {
    ok(kinds.indexOf(app) > 0, '.' + ext + ' opens in ' + app);
}
ok(/no viewer here/.test(fs.readFileSync('project/dashboard.js', 'utf8')),
    'and a file nothing here opens says so rather than offering a button that does nothing');
ok(/There is no app here that opens a/.test(con),
    'and a file nothing here can open says so rather than failing when pressed');

// ---- A PROJECT OPENS AS A DASHBOARD -----------------------------------------------------------
// Opening one is nearly always to READ it: which design is the one that matters, what is in
// it, where it has got to. The form that edits it is fourteen fields and a file list with
// Remove buttons, which is the wrong answer to "what is this project?".
const dash = fs.readFileSync('project/dashboard.js', 'utf8');
ok(/NOTHING HERE WRITES/.test(dash), 'the dashboard changes nothing');
for (const w of ['save(', 'save-user-data', 'dirty']) {
    ok(dash.indexOf(w) < 0, 'no ' + w + ' in it');
}
ok(/pd-edit/.test(dash) && /exec\('project\/console'/.test(dash),
    'and Edit is the way to the form that does change it');
// The single primary-design panel became five named positions: a programme is asked the same
// specific questions every time -- what was ordered, which screen was the real one, where is
// the dose-response, where is the raw data -- and an empty position answers one of them by
// saying the thing has not been done yet, which a missing row cannot.
// Status is a comment now: the positions became the role beside each file, which is the same
// statement in the one place the file already is, and the comment is what nothing else on the
// page can work out.
ok(/S\.sec\('Status'\)/.test(dash) && /doc\.comment/.test(dash),
    'the dashboard shows what the owner typed under Status');
ok(/id="pc-comment"/.test(con), 'and the console offers the box to type it in');
ok(/exec\('project\/dashboard', picked\.path\)/.test(con),
    'the console opens another project as its dashboard, rather than arriving in an editor to '
    + 'read something');
ok(/pc-done/.test(con) && /DONE IS THE WAY BACK TO READING IT/.test(con),
    'with a Done that goes back to it, because editing is a thing somebody finishes');
// Opening a file used to be refused outright while there were unsaved edits, because it
// replaced this page with the editor. It opens in a new tab now, so the project and its edits
// stay exactly where they are and there is nothing to refuse.
ok(codeOf(con).indexOf('Save the project before opening a file') < 0,
    'opening a file is no longer refused, because nothing is left behind to lose');
ok(/Press Close again to leave without saving/.test(con),
    'and closing with unsaved edits asks on the button itself, where it can actually be seen');

// ---- ADDING A DESIGN LISTS THE DESIGNS -----------------------------------------------------
//
// "Add a file" opened the Angular file browser, which was unusable twice over: a dialog sizes
// itself around its content so the names were squeezed out, and it showed EVERY file in the
// account when the question was "which design?". "Add the open design" needed a design already
// open in the editor, which from a project page reached from the home screen there never is --
// it answered with a red "No design is open" and nothing else.
// Both buttons are now one dropdown: say what the file is for, and the chooser searches for the
// files that could be it. "Add another file" showing the whole account was the same unusable
// shape as the browser it replaced, one layer up.
ok(/id="pc-add-kind"/.test(con), 'there is one Add control, and it asks what the file is for');
// AND NOTHING ABOVE IT. The section said "The files it is made of" over a paragraph about how a
// project points at files rather than holding copies and how to mark a primary: all true, all
// read once, all standing between somebody and the control that does the thing.
ok(!/The files it is made of/.test(codeOf(con)) && /S\.sec\(''\)/.test(codeOf(con)),
    'with no heading and no standing explanation above it');
ok(!/'Add Design'/.test(con) && !/'Add another file'/.test(con), 'rather than a button per kind');
// The extensions live with the position and the label (project/slots.js), not typed into a
// handler, so the Add dropdown, the row's role dropdown and the chooser cannot disagree about
// what a design or an order is.
ok(/SL\.forLabel\(doc, addKindSel\.value\)/.test(con),
    'and it asks for whatever that entry matches');
ok(/\\.\(baja\|design\)\$/.test(fs.readFileSync('project/slots.js', 'utf8')),
    'which for a design is .baja and .design, by extension');
ok(!/addOpenDesign/.test(con), 'the button that needed a design already open is gone');
ok(!/project\/pick-file\.js/.test(con), 'and so is the file browser it used to open');
ok(/exclude: slot\.kind \? \(doc\.files \|\| \[\]\)\.map/.test(con),
    'what is already in the project is not offered again under a plain label, which would invite a duplicate');

const pickCode = codeOf(pick);
ok(!/showModal/.test(pickCode) && !/simple-file-browser/.test(pickCode),
    'the chooser is drawn here, not handed to the widget layer that renders under these screens');
ok(/exec\('project\/find-files\.js'/.test(pick), 'and the search is the shared one');
ok(/hide\.style\.display = prev/.test(pick),
    'the console comes back whichever way the chooser ends');

// ---- ONE WALK ---------------------------------------------------------------------------------
// The projects screen wants every .project; the design chooser wants every .baja and .design.
// Two copies of a bounded recursive walk is two places for the cap, the de-duplication and the
// ordering to drift apart.
ok(/get-nodes/.test(find), 'the walk reads from the endpoint the file browser itself lists from');
ok(/MAX_FOLDERS/.test(find) && /MAX_DEPTH/.test(find), 'it is bounded, because each folder is a request');
ok(/whole = false/.test(find), 'and reports when a cap stopped it');
ok(/const shortFolder = /.test(find), 'the account root is dropped from the folder it shows');
ok(/seenDir\[q\]/.test(find), 'and no folder is walked twice');

// ---- IT HAS A DOOR --------------------------------------------------------------------------
ok(/label: 'Project Manager'/.test(apps) && /path: 'project\/console'/.test(apps),
    'the app is registered, so there is a way in that is not a typed URL');

// ---- AND IT DOES NOT ADVERTISE ITS OWN ROADMAP ------------------------------------------------
//
// It used to carry a "Still to come" section naming what had not been built. The intent was
// honesty -- better to say a thing is missing than to let somebody hunt for it -- but it is the
// one part of the page that is never about the reader's project, and they read it every time
// they open one. What is missing from a project is worth saying; what is missing from the
// application belongs in its release notes.
ok(!/Still to come/.test(codeOf(con)), 'the page does not spend the reader\u2019s attention on unbuilt features');
ok(/fundraise\/plan-editor\.js and plan-view\.js/.test(con),
    'with where they will come from, which is code that already exists');

// ---- THE WAY IN IS THE HOME SCREEN ----------------------------------------------------------
//
// A project is the work itself, as opposed to the apps the work is done in. Until there was a
// door for it, the only way in was to pick an app and remember which file in it belonged to
// what. The door is the other way round: start from the project, open the apps from inside it.
const home = fs.readFileSync('baja/home.js', 'utf8');
ok(/door\('project', 'Project'/.test(home), 'there is a Project door beside Funds and Design');
ok(/open\('project\/dashboard'/.test(home), 'and it opens a project as its dashboard');
ok(/data-proj="new"/.test(home) && /data-proj="mine"/.test(home),
    'with the same two ways in Funds has: a new one, and the ones already under way');
ok(/const pj = t\.closest\('\[data-proj\]'\)/.test(home),
    'and the press dispatch answers them, which is what the other hooks go through');
ok(/proj: async \(w\) =>/.test(home), 'the handler is there');
ok(/openDoor === 'project' \? PROJECT/.test(home),
    'the desktop panel knows what to draw');
ok(/project: \{ title: 'Project'/.test(home),
    'and so does the phone, where a door is a page of its own');

// WHICH PROJECTS EXIST IS ITS OWN SCREEN. Asking "which file?" of somebody who wants to know
// which PROJECTS there are is the wrong question, and a file browser answers it with every
// file in the account.
ok(/exec\('project\/projects-screen\.js'/.test(home),
    '"already under way" opens the list of projects');
ok(!/\.project/.test(home.slice(home.indexOf('const PROJECT'), home.indexOf('// An app marked'))),
    'and the home screen never reads the projects folder itself');
ok(/exec\('project\/projects-screen\.js'/.test(con),
    'so does the console, rather than carrying a second list');

const list = fs.readFileSync('project/projects-screen.js', 'utf8');
ok(/get-nodes/.test(list) || /find-files/.test(list),
    'the list is read from the endpoint the file browser itself lists from');
ok(/may not be all of/.test(list),
    'and says so when a cap stopped the search, rather than passing a short list off as the '
    + 'whole answer');
ok(/esc\(r\.folder\)/.test(list),
    'each row shows which folder it is in, since two can share a name now');
// A project that exists and cannot be parsed is exactly the one somebody needs to get at.
ok(/broken: !ok/.test(list) && /could not be read/.test(list),
    'a project whose file will not parse is still listed, and says so');
ok(/Promise\.all/.test(list),
    'the details are read in parallel: twenty projects is not twenty waits');
// MOST RECENTLY SAVED IS STILL THE DEFAULT, but no longer the only order: a list of twenty is
// read for different reasons -- what is running, what is finished, where is the one called SPTLC2
// -- and the save date answers none of them. project/order.js and tools/test/project-order.js
// cover the rest; what this pins is that coming back to the page still puts the project somebody
// left at the top.
ok(/const sorted = \(\) =>/.test(list) && /return base\.sort\(\(a, b\) => \('' \+ b\.updated\)/.test(list),
    'most recently saved first, which is the one being come back to, and still the default');
ok(/No projects yet/.test(list), 'and an empty account is told what a project is for');
// Back from the list means back to where it was opened from, not a blank page.
ok(/await exec\('baja\/home\.js'\)/.test(home), 'going back from the list returns to the home screen');
ok(/wrap\.style\.display = wasHidden/.test(con), 'and to the console when it was opened from there');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
