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
const pick = fs.readFileSync('project/pick-file.js', 'utf8');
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
ok(/primary: ''/.test(con) && /doc\.primary = f\.path/.test(con),
    'one design can be marked as the one the project IS');
// Two ways to say the same thing that could disagree is worse than one.
ok(/Choosing "Primary design" as a role and marking a primary are the same/.test(con),
    'and the role and the badge are kept as one statement, not two that can disagree');
// A project usually has one design, so the first one added is the obvious primary.
ok(/const firstDesign = /.test(con), 'the first design added becomes the primary by itself');
ok(/A second one changes nothing/.test(con),
    'and a second does not, because by then it is a real choice');

// ---- REMOVING FROM A PROJECT IS NOT DELETING -------------------------------------------
ok(/The file itself stays \+?\s*\n?\s*\+? ?'?in My Files|file itself stays/.test(con),
    'removing a file from the project says the file itself stays in My Files');
ok(/confirm\.js/.test(con), 'and asks first');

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
ok(/THE PRIMARY DESIGN GETS ITS OWN LINE/.test(dash),
    'the design the project IS gets its own line, not one row among nine');
ok(/exec\('project\/dashboard', picked\.path\)/.test(con),
    'the console opens another project as its dashboard, rather than arriving in an editor to '
    + 'read something');
ok(/pc-done/.test(con) && /DONE IS THE WAY BACK TO READING IT/.test(con),
    'with a Done that goes back to it, because editing is a thing somebody finishes');
ok(/Save the project before opening a file/.test(con),
    'leaving with unsaved edits is refused, because a project is cheap to save');

// ---- MY FILES IS THE SAME MY FILES --------------------------------------------------------
ok(/wid: 'simple-file-browser'/.test(pick),
    'the picker is the browser the editor Open screen uses, not a second one');
ok(/a console is a fixed overlay|appears BEHIND it/i.test(pick),
    'and the console is hidden while it is up, because a modal renders underneath it');
// A MAXIMISED SCREEN, NOT A DIALOG. This went through showModal twice and came back wrong
// both times: a small card with the names squeezed out, then a tall narrow strip with the
// names still missing. A Material dialog sizes itself around its content, and a browser handed
// no width reports back a grid of icons with nothing to read.
const pickCode = codeOf(pick);
ok(!/showModal/.test(pickCode), 'it is not a dialog');
ok(/clear\(\);\s*\n\s*showWidget\(\{/.test(pick),
    'it is drawn the way My Files is drawn: clear, then one card filling the window');
ok(/width: '100%',\s*\n\s*height: '100%'/.test(pick), 'at the full size of it');
// A dialog came with a close control; a maximised screen does not, and a screen with no way
// out is one someone has to reload the page to leave.
ok(/wid: 'button'/.test(pick) && /finish\(null\)/.test(pick),
    'with a way back that is a button widget, whose callback the framework wires');
ok(/if \(done\) return;/.test(pick) && (pick.match(/finish\(null\)/g) || []).length >= 3,
    'every way out answers exactly once, so the console cannot be left hidden');
ok(/hide\.style\.display = prev/.test(pick) && /catch \(e\) \{ \}/.test(pick),
    'and the console comes back whichever way the picker ends, including a throw');

// ---- IT HAS A DOOR --------------------------------------------------------------------------
ok(/label: 'Project Manager'/.test(apps) && /path: 'project\/console'/.test(apps),
    'the app is registered, so there is a way in that is not a typed URL');

// ---- AND IT SAYS WHAT IS NOT BUILT YET --------------------------------------------------------
ok(/Still to come/.test(con), 'the sections that are not built yet are named');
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
ok(/get-nodes/.test(list), 'the list is read from the endpoint the file browser itself lists from');
ok(/const projectsFor = async/.test(list),
    'and every place a project can be is one function, because that is what groups widen');
ok(/a group's folder becomes another root here/.test(list),
    'which is said, so the next hand knows where to add one');
// ANYWHERE IN THE ACCOUNT, not just a folder called "projects": people save files where the
// work is. tools/test/projects-screen-walk.js runs the walk against a fake drive.
ok(/MAX_DEPTH/.test(list) && /MAX_FOLDERS/.test(list),
    'the walk is bounded, because each folder is a request');
ok(/walkedAll = false/.test(list) && /may not be all of/.test(list),
    'and says so when a cap stopped it, rather than passing a short list off as the whole answer');
ok(/esc\(r\.folder\)/.test(list),
    'each row shows which folder it is in, since two can share a name now');
// A project that exists and cannot be parsed is exactly the one somebody needs to get at.
ok(/broken: !ok/.test(list) && /could not be read/.test(list),
    'a project whose file will not parse is still listed, and says so');
ok(/Promise\.all/.test(list),
    'the details are read in parallel: twenty projects is not twenty waits');
ok(/rows\.sort/.test(list), 'most recently saved first, which is the one being come back to');
ok(/No projects yet/.test(list), 'and an empty account is told what a project is for');
// Back from the list means back to where it was opened from, not a blank page.
ok(/await exec\('baja\/home\.js'\)/.test(home), 'going back from the list returns to the home screen');
ok(/wrap\.style\.display = wasHidden/.test(con), 'and to the console when it was opened from there');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
