// FILES & FOLDER -> UPLOAD OPENED NOTHING, AND NOTHING WENT WRONG.
//
//     node tools/test/upload-opens-where-the-page-is.js
//
// baja/ml/upload-large-file.js ended with a hardcoded
//
//     CurrentLayout.clearComponent('mainPanel')
//     CurrentLayout.setComponent('mainPanel', design_params_panel_layout);
//
// and five of its six callers draw a mainPanel, so the name looked universal. The sixth,
// manchester/fb.js, is the Files & Folder page, and it draws mainFilePanel, mainFilePanel1
// and bottomPanel. Mounting into a ref the page never declared puts the panel nowhere and
// raises nothing: the caller wraps the whole thing in try/catch and reports what it
// catches, and there was nothing to catch. The menu item was indistinguishable from a dead
// one.
//
// Two assertions, because either alone would have passed while Upload stayed broken. The
// module has to mount where it is told, and every caller has to tell it a ref that its own
// page declares.
const fs = require('fs');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

const SRC = 'baja/ml/upload-large-file.js';

// ---- the module mounts where it is told -------------------------------------------
// Run, not read: a comment naming the parameter and a body still mounting into mainPanel
// would read correctly and behave exactly as before.
const runUpload = async (mountIn) => {
    const calls = [];
    const CurrentLayout = {
        clearComponent: (ref) => calls.push(['clear', ref]),
        setComponent: (ref, comp) => calls.push(['set', ref, comp]),
        reset: () => { }, stash: () => { }, getStashed: () => null
    };
    const fn = new AF('CurrentLayout', 'createIonFunction', 'getUser', 'exec', 'window',
        'console', 'return (' + fs.readFileSync(SRC, 'utf8') + ')')(
            CurrentLayout, (f) => f, () => 'someone@example.com', () => null,
            { env: { apiUrl: 'http://x' } }, console);
    await (await fn)('/some/folder/', undefined, undefined, mountIn);
    return calls;
};

(async () => {
    console.log('the panel goes where the caller says it goes');
    let calls = await runUpload('bottomPanel');
    const set = calls.filter((c) => c[0] === 'set');
    const cleared = calls.filter((c) => c[0] === 'clear');
    ok(set.length === 1 && set[0][1] === 'bottomPanel',
        'mounted into the ref it was handed: ' + JSON.stringify(set.map((c) => c[1])));
    ok(cleared.length === 1 && cleared[0][1] === 'bottomPanel',
        'and the SAME ref is the one emptied first, not a different one');
    ok(set[0][2] && typeof set[0][2] === 'object',
        'and something was actually mounted there');

    console.log('and into mainPanel when it is not told, so the five callers that predate this are untouched');
    calls = await runUpload(undefined);
    ok(calls.filter((c) => c[0] === 'set')[0][1] === 'mainPanel',
        'no mountIn still means mainPanel: ' + calls.filter((c) => c[0] === 'set')[0][1]);
    calls = await runUpload('');
    ok(calls.filter((c) => c[0] === 'set')[0][1] === 'mainPanel',
        'and an empty one does too, rather than mounting into ""');

    // ---- every caller names a ref its own page draws --------------------------------
    // THE RULE THAT WAS BROKEN, checked over every caller rather than over the one that
    // was reported. Five callers were right by accident: they happened to draw the ref
    // this module happened to name.
    console.log('every caller mounts into a componentRef its own page declares');
    const files = [];
    (function walk(dir) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.name === 'node_modules' || e.name === '.git' || e.name === 'tools') continue;
            const p = dir + '/' + e.name;
            if (e.isDirectory()) walk(p);
            else if (e.name.endsWith('.js')) files.push(p);
        }
    })('.');

    // WHOLE-LINE COMMENTS GO FIRST. The 4th argument is read by balancing parentheses,
    // and the callback passed as the 2nd argument is full of comments: an apostrophe in
    // one of them ("the browser's own ref") puts the scanner into a string it never
    // leaves, and the argument it then reports is whatever that lands on. This check
    // failed exactly that way on a comment reworded elsewhere in the same change, which
    // is the kind of false result a static check is otherwise good at hiding. Only
    // comments that START a line are removed, so a // inside a string literal is safe:
    // such a string is never the first thing on its line.
    const decomment = (t) => t.split('\n').map((l) => (/^\s*\/\//.test(l) ? '' : l)).join('\n');

    // The 4th argument, read by balancing parentheses rather than by a regex: the 2nd
    // argument is a multi-line callback in two of the callers, so a comma-splitting
    // pattern lands in the middle of it.
    const argsOf = (src, at) => {
        let i = src.indexOf('(', at), depth = 0, start = i + 1, args = [], q = null;
        for (; i < src.length; i++) {
            const c = src[i], prev = src[i - 1];
            if (q) { if (c === q && prev !== '\\') q = null; continue; }
            if (c === '"' || c === "'" || c === '`') { q = c; continue; }
            if (c === '(' || c === '[' || c === '{') depth++;
            else if (c === ')' || c === ']' || c === '}') {
                depth--;
                if (depth === 0) { args.push(src.slice(start, i).trim()); return args; }
            } else if (c === ',' && depth === 1) { args.push(src.slice(start, i).trim()); start = i + 1; }
        }
        return args;
    };

    let seen = 0;
    for (const f of files) {
        const src = decomment(fs.readFileSync(f, 'utf8'));
        let at = src.indexOf("exec('baja/ml/upload-large-file.js'");
        while (at >= 0) {
            seen++;
            const args = argsOf(src, at + 4);
            const m = (args[4] || '').replace(/^['"]|['"]$/g, '');
            const want = m || 'mainPanel';
            const refs = (src.match(/componentRef: *'[^']*'/g) || [])
                .map((x) => x.replace(/.*'([^']*)'.*/, '$1'));
            ok(refs.indexOf(want) >= 0,
                f.replace('./', '') + ' mounts into ' + want
                + ', and draws [' + refs.join(', ') + ']');
            at = src.indexOf("exec('baja/ml/upload-large-file.js'", at + 1);
        }
    }
    ok(seen === 6, 'all six callers were checked, not a subset: ' + seen);

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall assertions passed');
    process.exit(fails ? 1 : 0);
})();
