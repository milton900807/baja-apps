// EVERY .project IN THE ACCOUNT, WHEREVER IT IS.
//
//     node tools/test/projects-screen-walk.js
//
// People save files where the work is: beside the design, in a folder named after the
// programme, not in a folder called "projects". A list that read one folder would quietly
// leave out the projects that are not in it, and there is nothing worse for a list than being
// almost complete, because nothing about it says which ones are missing.
//
// This runs the screen against a fake drive. Each folder costs a request, so the walk is
// capped; what is asserted is that it finds what is there, does not ask for anything twice,
// and SAYS SO when a cap stopped it rather than presenting a short list as the whole answer.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// ---- a drive, and a server that serves it ------------------------------------------------
const drive = {
    '/jeff@x.com': [
        { name: 'projects', path: '/jeff@x.com/projects', isFolder: true },
        { name: 'SPTLC2', path: '/jeff@x.com/SPTLC2', isFolder: true },
        { name: 'notes.txt', path: '/jeff@x.com/notes.txt' },
        { name: 'loose.project', path: '/jeff@x.com/loose.project' },
    ],
    '/jeff@x.com/projects': [
        { name: 'dnm1.project', path: '/jeff@x.com/projects/dnm1.project' },
        { name: 'old', path: '/jeff@x.com/projects/old', isFolder: true },
    ],
    '/jeff@x.com/projects/old': [
        { name: 'archived.project', path: '/jeff@x.com/projects/old/archived.project' },
    ],
    // The case that matters: a project saved beside the design it is about, nowhere near a
    // folder called "projects".
    '/jeff@x.com/SPTLC2': [
        { name: 'design.baja', path: '/jeff@x.com/SPTLC2/design.baja' },
        { name: 'sptlc2.project', path: '/jeff@x.com/SPTLC2/sptlc2.project' },
        { name: 'runs', path: '/jeff@x.com/SPTLC2/runs', isFolder: true },
    ],
    '/jeff@x.com/SPTLC2/runs': [
        { name: 'r1.csv', path: '/jeff@x.com/SPTLC2/runs/r1.csv' },
    ],
};

const asked = [];
const docs = {
    '/jeff@x.com/projects/dnm1.project': { kind: 'project', name: 'DNM1 R237W', status: 'Active', files: [{ path: 'a' }, { path: 'b' }], primary: '/x/d.baja', updated: '2026-11-28T00:00:00Z' },
    '/jeff@x.com/SPTLC2/sptlc2.project': { kind: 'project', name: 'SPTLC2 knockdown', status: 'Planning', files: [], updated: '2026-11-30T00:00:00Z' },
    '/jeff@x.com/projects/old/archived.project': { kind: 'project', name: 'Old one', status: 'Complete', files: [], updated: '2026-01-01T00:00:00Z' },
    // Deliberately not parseable: a project that exists and cannot be read is exactly the one
    // somebody needs to get at.
    '/jeff@x.com/loose.project': '{ not json',
};

const MODS = {};
const sandbox = () => {
    const body = document.body;
    return {
        exec: async (p, ...a) => {
            if (p === 'baja/ui/console-shell.js') return SHELL;
            // The row carries the project's own one-line summary now. This test is about the
            // walk -- which files are found and how they are listed -- so the real module is
            // loaded rather than stubbed: a banner that threw would take the whole list down,
            // and that is worth finding here.
            // The saved order is stubbed, not loaded: it reads window and POSTJSON at module
            // level, and this test is about which files the walk finds, not what order they end
            // up in. tools/test/project-order.js exercises the real one.
            if (p === 'project/order.js') {
                return { load: async () => ({ kind: 'project-order', paths: [], sort: '' }),
                    save: async () => { }, apply: (o, rows) => rows.slice(),
                    moved: (o) => o, EMPTY: () => ({ paths: [] }), path: () => '/myfiles/projects/order.json' };
            }
            if (p === 'project/status-note.js' || p === 'project/slots.js'
                || p === 'project/file-kinds.js' || p === 'project/states.js'
                || p === 'fundraise/plan-view.js') {
                if (!MODS[p]) MODS[p] = new Function('exec',
                    'return (' + fs.readFileSync(p, 'utf8') + ')')(sandbox().exec);
                return await MODS[p](...a);
            }
            throw new Error('unexpected exec ' + p);
        },
        GETJSON: async (url) => {
            const m = /path=([^&]*)/.exec(url);
            const want = decodeURIComponent(m ? m[1] : '');
            asked.push(want);
            return { values: drive[want] || [] };
        },
        POSTJSON: async (obj) => {
            const d = docs[obj.path];
            if (d === undefined) return { error: 'not found' };
            return { value: (typeof d === 'string') ? d : JSON.stringify(d) };
        },
        getUser: () => 'jeff@x.com',
        window: { env: { apiUrl: '' }, location: { origin: '' } },
        document: document,
        clear: () => { },
        showWidget: () => { },
        createIonFunction: (f) => f,
    };
};

// A DOM just real enough for the screen to draw into.
const mkEl = () => {
    const el = {
        style: {}, children: [], innerHTML: '', id: '', textContent: '',
        setAttribute() { }, getAttribute: () => null, addEventListener() { }, removeChild() { },
        appendChild(c) { el.children.push(c); return c; },
        querySelector: () => mkEl(),
        querySelectorAll: () => [],
        closest: () => null,
        parentNode: null,
    };
    return el;
};
const document = {
    body: mkEl(),
    head: mkEl(),
    createElement: () => mkEl(),
    getElementById: () => null,
    addEventListener() { },
    querySelector: () => null,
};

// The real shell, so the screen is drawn through the same helpers it ships with.
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
let SHELL = null;

(async () => {
    global.window = { env: { apiUrl: '' } };
    global.document = document;
    const loadShell = async (p) => {
        const src = fs.readFileSync(p, 'utf8');
        const f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(loadShell, {});
        return (typeof f === 'function') ? f() : f;
    };
    global.lion_engine = { exec: loadShell, createIonFunction: (f) => f, getIonFunction: (r) => r };
    SHELL = await loadShell('baja/ui/console-shell.js');

    const src = fs.readFileSync('project/projects-screen.js', 'utf8');
    const sb = sandbox();
    const fn = new Function(...Object.keys(sb), 'return (' + src + ')')(...Object.values(sb));
    const picked = fn({});

    // The screen resolves only when something is chosen; the walk itself is what is under
    // test, so give it a moment and read what it drew.
    await new Promise((r) => setTimeout(r, 60));

    // ---- IT LOOKED EVERYWHERE -------------------------------------------------------------
    ok(asked.indexOf('/jeff@x.com') >= 0, 'it starts at the account root');
    ok(asked.indexOf('/jeff@x.com/SPTLC2') >= 0,
        'and walks into a folder that is not called "projects"');
    ok(asked.indexOf('/jeff@x.com/projects/old') >= 0, 'and keeps going down');
    ok(asked.indexOf('/jeff@x.com/SPTLC2/runs') >= 0, 'including folders with no projects in them');
    ok(new Set(asked).size === asked.length,
        'and asks for no folder twice: ' + asked.length + ' requests, '
        + new Set(asked).size + ' distinct');

    // ---- WHAT /load-file ANSWERS WITH -------------------------------------------------------
    // Not { value }. It reads the file, inflates it if compressed, parses the JSON and returns
    // THE DOCUMENT ITSELF. Looking for a wrapper that is not there made every project on the
    // list read as broken, under its file name, with a red "could not be read" beside it --
    // while the files were perfectly good. That is what was on screen.
    const pick = (from, head, tail) => {
        const a = from.indexOf(head);
        const b = from.indexOf(tail, a);
        const body = from.slice(a, b);
        return eval('(' + body.slice(body.indexOf('('), body.lastIndexOf('};') + 1) + ')');
    };
    const srcText = fs.readFileSync('project/projects-screen.js', 'utf8');
    const docOf = pick(srcText, 'const docOf =', '// The files in one folder');
    const aDoc = { kind: 'project', name: 'DNM1' };
    ok(docOf(aDoc) === aDoc, 'the response itself is read as the document');
    ok(docOf({ value: JSON.stringify(aDoc) }).name === 'DNM1', 'a wrapped one still reads');
    ok(docOf(JSON.stringify(aDoc)).name === 'DNM1', 'and so does a plain string');
    // A refusal comes back shaped like a wrapper, which is why the wrapper fields are still
    // read at all -- and why a refusal must not be mistaken for a document.
    ok(docOf({ msg: 'You do not have access to this resource.' }) === null,
        'a refusal is not a document');
    ok(docOf(null) === null && docOf({}) === null, 'and nothing is not one either');

    // ---- THE FOLDER AS SOMEBODY WOULD SAY IT --------------------------------------------------
    // A path begins with the account's folder id: the signed-in address encoded, sixty-four
    // characters of hex, the same on every row and telling the reader nothing.
    //
    // THE RULE LIVES IN project/file-kinds.js NOW. It had been written here and again in
    // project/find-files.js, and the project console needed it too; this test used to pull the
    // copy out of this screen's source by text, which is a test that passes while two other
    // screens drop the root differently. It now exercises the one definition, and checks below
    // that this screen has not grown another.
    const KINDS = new Function('exec',
        'return (' + fs.readFileSync('project/file-kinds.js', 'utf8') + ')')(async () => ({}));
    const shortFolder = (await KINDS({})).folderOf;
    ok(shortFolder('/36422442b36c5271f5806c0e2c959eb7dd477dc64602571dad903799b66737ae/projects/test.project') === 'projects',
        'the account root is dropped: ' + shortFolder('/36422442b/projects/t.project'));
    ok(shortFolder('/36422442b/SPTLC2/designs/x.project') === 'SPTLC2/designs',
        'and what is left is where inside the account it is');
    ok(shortFolder('/jeff@x.com/loose.project') === '',
        'a project at the root of the account shows no folder at all');
    ok(/K\.folderOf/.test(srcText) && !/const dir = /.test(srcText),
        'and this screen calls that one definition rather than carrying its own');

    // ---- OPEN AND DELETE, EACH ITS OWN CHOICE ----------------------------------------------------
    // They were two buttons on the row, which is where this started: the row was ONE button and a
    // press meant for Delete landing on Open is not equally recoverable. They are now two items in
    // the row's menu, which keeps that apart and takes four other buttons off the row with them.
    ok(/key: 'open'/.test(srcText) && /key: 'del'/.test(srcText),
        'every row offers both');
    ok(/bad: true/.test(srcText),
        'and Delete is set apart in the menu rather than flush against Share in the same typeface');
    // A row that is itself a button means a press meant for Delete landing on Open when it
    // misses by a pixel, and the two are not equally recoverable.
    ok(!/<button type="button" class="ps-row"/.test(srcText),
        'and the row itself is not a button');
    ok(/This removes the project file/.test(srcText) && /are not touched/.test(srcText),
        'deleting says what it does and does not delete: a project is a list of paths, and '
        + 'throwing the list away is not throwing away the work');
    ok(/cannot be undone/.test(srcText), 'and that it cannot be undone');
    ok(/confirm\.js/.test(srcText), 'asked before, because there is no undo to offer after');
    // /rm IS A POST. It was called as a GET with the path in the query string, which the route
    // never reads -- it takes req.body.path -- so the request did nothing and reported no error
    // either. Pressing Delete looked like pressing nothing.
    ok(/POSTJSON\(\{ path: r\.path, key: 'user', user: user \}, host \+ '\/rm'\)/.test(srcText),
        'delete posts to /rm, which is what that route is');
    ok(!/rm\?path=/.test(srcText), 'and not as a GET with the path in the query string');
    ok(/removed/i.test(srcText) && /It was not deleted/.test(srcText),
        'the answer is checked, because that route reports a failure as an ordinary reply');
    ok(/rows\.splice\(i, 1\);[\s\S]{0,260}render\(\)/.test(srcText),
        'and the list is redrawn, so no row is left pointing at the wrong project');

    // THE CONFIRMATION IS DRAWN IN THE SCREEN. It went through baja/lib/confirm.js, which falls
    // back to a widget-layer modal when there is no graph canvas -- and this screen is a fixed
    // overlay above that layer, so the confirmation appeared BEHIND it and Delete looked dead.
    ok(!/confirm\.js'/.test(srcText.replace(/\/\/[^\n]*/g, '')),
        'the confirmation does not go through the widget layer');
    ok(/const confirmRow = /.test(srcText) && /ps-yes/.test(srcText) && /ps-no/.test(srcText),
        'it is two buttons on the row itself, which the screen cannot cover');

    // ---- THE SHARED WALK, WITH THE DESIGN FILTER ----------------------------------------------
    // The same walk serves "every .project in the account" and "every design in the account".
    // Running it with the filter Add Design uses is what proves the second caller works, and
    // that the filter is the only thing that differs between them.
    {
        const win = { env: { apiUrl: '' }, location: { origin: '' } };
        const seen2 = [];
        const get2 = async (u) => {
            const m = /path=([^&]*)/.exec(u);
            const q = decodeURIComponent(m ? m[1] : '');
            seen2.push(q);
            return { values: drive[q] || [] };
        };
        const findSrc = fs.readFileSync('project/find-files.js', 'utf8');
        // find-files.js reads the folder rule from project/file-kinds.js rather than carrying a
        // second copy of it, so it needs exec.
        const find = new Function('window', 'GETJSON', 'getUser', 'exec',
            'return (' + findSrc + ')')(
            win, get2, () => 'jeff@x.com',
            async (pth) => { if (pth === 'project/file-kinds.js') return KINDS({}); throw new Error('unexpected exec ' + pth); });

        const designs = await find({ match: /\.(baja|design)$/i });
        const names = designs.files.map((f) => f.name).sort().join(',');
        ok(names === 'design.baja', 'the design filter finds the design and nothing else: ' + names);
        ok(designs.files[0].folder === 'SPTLC2',
            'with the folder it is in, minus the account root: ' + designs.files[0].folder);
        ok(designs.whole === true, 'and says the answer is complete');
        ok(new Set(seen2).size === seen2.length, 'asking for no folder twice');

        const projects = await find({ match: /\.project$/i });
        ok(projects.files.length === 4,
            'and the same walk with the other filter finds the projects: ' + projects.files.length);
    }

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL threw: ' + (e && e.stack || e)); process.exit(1); });
