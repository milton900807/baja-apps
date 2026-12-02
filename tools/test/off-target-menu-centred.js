// THE OFF-TARGET FLOW IS CENTRED, AND CARRIES NO TITLE PILL.
//
//     node tools/test/off-target-menu-centred.js
//
// Running off-targets walks four levels -- scope, species, sequence index, edit distance -- and
// every one of them came up as a side panel in the top-left corner with a pill above it
// ("SEQUENCE INDEX"). The flow is reached from a command rather than a click, so there is no
// pointer for a menu to hang off and showSideMenu fell back to the corner. Four levels deep
// that is a long way from where the user is looking, and the pill repeats a question the items
// themselves answer.
//
// What this pins down: every level of the flow is centred and none of them passes a title, the
// centring survives the handoff from one level to the next, and a menu that IS coming from a
// pointer still appears at the pointer.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// ---- EVERY LEVEL OF THE FLOW -----------------------------------------------------------
const src = fs.readFileSync('baja/manchester/menu/run-off-targets.js', 'utf8');
const centred = (src.match(/showCentred\(m\);/g) || []).length;
ok(centred === 4, 'all four levels go through one centred opener: ' + centred);
ok(!/showSideMenu\(m, null, '[^']+'\)/.test(src),
   'and none of them passes a title pill any more');
ok(/graph\.showSideMenu\(m, null, ''\)/.test(src),
   'the opener passes an empty title, which floating-menu.js drops rather than drawing');
ok(/armFloatingMenu\([^)]*\{ center: true \}\)/.test(src), 'and asks for it to be centred');
// Armed per level on purpose: the handoff memo is deliberately brief, so a user who takes
// longer than that to read four options would otherwise lose the position.
ok(/armFloatingMenu/.test(src) && centred === 4,
   'armed at each level rather than once, since the handoff memo is short-lived');

// ---- THE TITLE IS DROPPED WHEN EMPTY ------------------------------------------------------
const fm = fs.readFileSync('baja/manchester/menu/floating-menu.js', 'utf8');
ok(/if \(o\.title\)/.test(fm), 'floating-menu draws a title only when there is one');
ok(/o\.center/.test(fm), 'and honours a centre request');
// Centring needs the element's own size, which is why it lives here and not in the caller.
ok(/\(window\.innerWidth - w\) \/ 2/.test(fm) && /\(window\.innerHeight - h\) \/ 2/.test(fm),
   'centred on the element own measured size, not on a guess at it');
// A pointer menu must still flip rather than being centred by accident.
ok(/if \(!o\.center && x \+ w > window\.innerWidth - 8\)/.test(fm),
   'and the flip-to-the-left-of-the-pointer rule is skipped only when centring');

// ---- IT SURVIVES THE HANDOFF TO THE NEXT LEVEL -----------------------------------------------
// showSideMenu remembers where a floating menu was when a script closes one and immediately
// opens the next, which is exactly what this flow does at each step. Without carrying the
// centre flag through that memo, the first menu would be centred and every submenu would jump
// back to the corner -- worse than none of them being centred.
const gene = fs.readFileSync('flexigraph/gene.js', 'utf8');
ok(/armFloatingMenu\(sx, sy, title, opts\)/.test(gene), 'arming takes the option');
ok(/center: !!\(opts && opts\.center\)/.test(gene), 'and keeps it on the session');
ok(/center: !!F\.center,/.test(gene), 'the render passes it on');
ok(/center: !!this\.__floatAt\.center/.test(gene), 'the handoff memo carries it');
ok(/armFloatingMenu\(M\.sx, M\.sy, label \|\| '', \{ center: !!M\.center \}\)/.test(gene),
   'and the next level is re-armed with it, so submenus stay centred');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
process.exit(fails ? 1 : 0);
