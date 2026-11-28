// A CAPTURE LISTENER THAT CALLS preventDefault HAS TO SAY IT IS NOT PASSIVE.
//
//     node tools/test/press-listeners-not-passive.js
//
// addEventListener(type, fn, true) sets useCapture and leaves `passive` to the browser.
// Chrome's answer for a press listener added that way is passive, so preventDefault does
// nothing at all -- and says so, once per press, forever:
//
//     Unable to preventDefault inside passive event listener invocation.
//
// It is not cosmetic. These handlers exist to CONSUME a press: they open a menu, or a
// panel, and the canvas underneath must not also pan, deselect or start a drag from the
// same press. Passive means the handler ran and the canvas acted anyway, which is the
// menu that opens while the view slides out from under it.
//
// This was found and fixed in layer-row-press.js, and the same line was sitting in two
// other files, which is the reason this test looks at all of them rather than at that one.
const fs = require('fs');
const path = require('path');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// Every .js under the source roots, read once.
const roots = ['baja', 'manchester', 'flexigraph', 'lib'];
const files = [];
const walk = (d) => {
    for (const n of fs.readdirSync(d)) {
        const f = path.join(d, n);
        const st = fs.statSync(f);
        if (st.isDirectory()) { if (n !== 'node_modules' && n !== 'demo') walk(f); }
        else if (n.endsWith('.js')) files.push(f);
    }
};
for (const r of roots) { try { walk(r); } catch (e) { } }
ok(files.length > 200, 'reading the whole source tree: ' + files.length + ' files');

// A press-ish event registered with the bare-true form, where THAT HANDLER calls
// preventDefault. Both halves matter: a dismiss-on-click-outside listener that never
// calls preventDefault is fine as it is, and flagging it would make this test noise that
// gets switched off.
const bodyOf = (src, name) => {
    const pats = [
        new RegExp('(?:const|let|var)\\s+' + name + '\\s*=\\s*(?:async\\s*)?\\(?[A-Za-z_$][\\w$]*\\)?\\s*=>\\s*\\{'),
        new RegExp('function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{')
    ];
    for (const re of pats) {
        const m = re.exec(src);
        if (!m) continue;
        let d = 0;
        const i = src.indexOf('{', m.index + m[0].length - 1);
        for (let k = i; k < src.length; k++) {
            if (src[k] === '{') d++;
            else if (src[k] === '}') { d--; if (!d) return src.slice(i, k); }
        }
    }
    return '';
};
const PRESS = /addEventListener\(\s*'(pointerdown|mousedown|touchstart|wheel|mousewheel)'\s*,\s*([A-Za-z_$][\w$]*)\s*,\s*true\s*\)/g;
const bad = [];
for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    if (src.indexOf('preventDefault') < 0) continue;
    for (const m of src.matchAll(PRESS)) {
        if (bodyOf(src, m[2]).indexOf('preventDefault') >= 0) bad.push(f + ': ' + m[0]);
    }
}
ok(bad.length === 0,
   'no press handler that calls preventDefault is registered with the bare-true form'
   + (bad.length ? (':\n       ' + bad.join('\n       ')) : ''));

// And the three that were: fixed, and still capture listeners, which is the half of the
// old call that was doing something.
for (const f of ['baja/manchester/menu/layer-row-press.js',
                 'baja/chem/ui/chem-part-press.js',
                 'baja/research.js',
                 'baja/home.js']) {
    const src = fs.readFileSync(f, 'utf8');
    const n = (src.match(/\{ capture: true, passive: false \}/g) || []).length;
    ok(n >= 2, f.split('/').pop() + ' registers its press listeners non-passive: ' + n);
    ok(/capture: true/.test(src), 'and still in the capture phase, which is why they were '
       + 'added with true in the first place');
    // AND PAST ZONE.JS, or none of the above survives the journey. Angular patches
    // addEventListener for change detection and does not pass an options object through:
    // the listener goes in as a plain capture listener, the browser applies its own
    // default for passive, and preventDefault keeps doing nothing but warn -- with the
    // warning pointing at a call site where by then there is nothing wrong.
    ok(/RAW\.add\([^,]+, 'pointerdown'/.test(src) && /RAW\.add\([^,]+, 'mousedown'/.test(src),
       f.split('/').pop() + ' registers them through raw-listener.js');
    ok(!/addEventListener\('(pointerdown|mousedown)'/.test(src),
       'and not through the patched addEventListener at all');
}

// The door itself.
const raw = fs.readFileSync('baja/lib/raw-listener.js', 'utf8');
ok(/__zone_symbol__addEventListener/.test(raw),
   'raw-listener asks zone.js for the original method, which is the supported way to get it');
ok(/target\.addEventListener\(type, fn, options\)/.test(raw),
   'and falls back to the ordinary one where there is no patch to work around');
ok(/__zone_symbol__removeEventListener/.test(raw),
   'with the matching remove, since a listener added through one must come off the other');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
process.exit(fails ? 1 : 0);
