// CLICKING A PANEL SHOWS WHAT CAN BE DONE, NOT A PILL TO CLICK AGAIN.
//
//     node tools/test/panels-open-their-options.js
//
// A side menu normally opens as a title chip that expands on hover. That is right for a
// menu nobody asked for -- one a tool or a load put up -- because it keeps the canvas
// clear. It is wrong for one the user just clicked a panel to get: the chip reads
// "Select…", which is the answer to a question they already asked, and getting to the
// options means reaching a second time for the same thing.
//
// The two panels in the top left are the case: the stats card and the selection card.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const src = fs.readFileSync('flexigraph/gene.js', 'utf8');

const fn = (name) => {
    const i = src.indexOf(name);
    if (i < 0) return '';
    return src.slice(i, i + 6000);
};

// ---- THE STATS CARD ------------------------------------------------------------------
// The DEFINITION, not the call site a few thousand lines above it.
const info = fn('openInfoPanelMenu() {');
ok(info.length > 100, 'the stats card has a menu');
ok(/__noCollapse = true/.test(info),
    'and every level of it opens showing its items rather than as a chip');
ok(/showSideMenu\(list, anchor/.test(info),
    'anchored under the card it was opened from');

// ---- THE SELECTION CARD --------------------------------------------------------------
// Its rows already opened expanded: openSelectionMenu records the row as the menu's parent
// and showSideMenu opens a menu whose parent was clicked recently. What was dead was the
// card's own surface.
const down = fn('// The selection card IS the menu');
ok(down.length > 100, 'the selection card handles its own press');
ok(/row && row\.item\.src/.test(down), 'a row opens that object’s menu');
ok(/row && row\.item\.more/.test(down), 'the overflow row opens the full list');
ok(/else this\.openSelectionMenu\(\);/.test(down),
    'and the header and the padding open the whole selection’s menu rather than '
    + 'swallowing the click');

// ---- THE COLLAPSE RULE ITSELF IS UNCHANGED FOR MENUS NOBODY ASKED FOR ------------------
// This is the point of the rule and it must survive: a menu that arrives on its own still
// opens discreetly.
ok(/collapsed = !__asked/.test(src),
    'a menu still opens collapsed unless it followed a click');
ok(/__noCollapse/.test(src.slice(src.indexOf('THE PILL IS FOR A MENU NOBODY ASKED FOR') - 2000,
    src.indexOf('THE PILL IS FOR A MENU NOBODY ASKED FOR'))),
    'and __noCollapse is the opt-out the panels use, not a new mechanism');

// ---- openSelectionMenu STILL NAMES ITSELF AFTER THE ROW ----------------------------------
const selm = fn('openSelectionMenu(rootEntry, rootY, asLibrary)');
ok(/__menuParent = \{ label: lbl \|\| 'Selected', t: Date\.now\(\) \}/.test(selm),
    'a row-opened menu is still named after the row, which is what makes it open expanded');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
