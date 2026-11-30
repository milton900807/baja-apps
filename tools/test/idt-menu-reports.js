// "DOWNLOAD IDT CODES DOES NOTHING" -- AND IT WAS RIGHT.
//
//     node tools/test/idt-menu-reports.js
//
// The action reported through setMessage, a line in the corner that fades. When every
// compound is refused -- which is the common case, since a code missing a modification is
// a valid order for an unmodified oligo and is therefore never written -- there is no file
// either. No file and a message you can miss is indistinguishable from a dead menu item.
//
// A refusal here is not a failure, it is the answer. It has to be as visible as a download.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const src = fs.readFileSync('flexigraph/gene.js', 'utf8');
// ONE DEFINITION, and this is it. The selection menu and the whole-board menu both open
// exportCompounds; each decides only WHICH compounds. They used to write the whole thing
// out separately, so an IDT code -- the one export that becomes a purchase order -- had two
// implementations and the one nobody was looking at would have gone stale.
const fn = src.slice(src.indexOf('async exportCompounds(fmt, pairs) {'),
    src.indexOf('            _download(filename, content, mime) {'));
// The source wraps its strings across lines, so phrase checks run on a collapsed copy:
// otherwise the test is asserting where the line breaks fall rather than what it says.
const flat = fn.replace(/'\s*\+\s*'/g, '').replace(/\s+/g, ' ');

ok(fn.length > 400, 'the exporter is in gene.js');

// ---- AND BOTH MENUS GO THROUGH IT ---------------------------------------------------------
ok(/const downloadIdt = \(\) => this\.exportCompounds\('idt', selectedPairs\(\)\)/.test(src),
    'the selection menu delegates rather than repeating it');
ok(/this\.exportCompounds\(fmt, pairs\)/.test(src),
    'and so does the whole-board Export branch');
// Each caller passes the TRACK with each compound: a hand-placed compound has no stored
// target, and its ordering strand can only be worked out from the transcript underneath it.
ok((src.match(/oligo: ref, track: \(pe && pe\.track\) \|\| null/g) || []).length >= 1
    && /oligo: x\.o, track: x\.t/.test(src),
    'with the track beside each compound, which is where a hand-placed one’s target is');

// ---- THE REPORT GETS A WINDOW, NOT A MENU ROW ---------------------------------------------
//
// A side-menu row is one line of fixed width and is cut off with an ellipsis, so the
// sentence that carries the answer was the part that did not fit: "none of the 1 compound
// could be expressed as an IDT ord…". The reasons are paragraphs and a list.
ok(/compounds-idt\.csv/.test(fn), 'the file is a CSV');
ok(/r\.csv \|\| r\.text/.test(fn), 'written from the column-titled text, not the bare pairs');
ok(/Paste-ready/.test(flat) && /textarea/.test(fn),
    'and the two paste-ready columns are in the window, for a vendor form');
// Nothing is said about the rows that ARE in the file: an order file is read for its
// sequences, and commentary beside them is noise in the one place noise is expensive.
ok(!/x\.note/.test(fn), 'nothing is said about the rows that are in the file');

ok(/showModal\(\{ wid: 'html'/.test(fn),
    'the report opens as a modal window');
ok(!/showSideMenu\(\[/.test(fn),
    'and not as a side menu, where the text is truncated');

// ---- EVERY BRANCH SHOWS SOMETHING --------------------------------------------------------
// Four ways out: nothing selected, the module would not load, the export refused, and the
// ordinary result. A branch that only writes a file leaves the all-refused case silent.
ok(/if \(!list\.length\) \{ panel\('No compounds to export\.'\); return; \}/.test(fn),
    'nothing selected says so');
ok(/could not be loaded/.test(fn),
    'a module that will not load says so, which is the branch a half-finished deploy lands in');
ok(/if \(!r \|\| !r\.ok\) \{\s*panel\(/.test(fn),
    'a refusal from the exporter is shown');
ok((fn.match(/panel\(/g) || []).length >= 5,
    'and the ordinary result is shown too: ' + (fn.match(/panel\(/g) || []).length + ' panels');

// ---- THE OTHER TWO SHAPES -------------------------------------------------------------------
// A BED row with no chromosome is written with a "." rather than dropped, so the count in
// the file matches the count on screen, and the panel says how many a browser cannot place.
ok(/compounds\.bed/.test(fn) && /r\.chr \|\| '\.'/.test(fn), 'positions write a BED');
ok(/will not place/.test(flat), 'and it says which rows a genome browser cannot place');
// A sheet with one sequence column cannot say which strand it is holding.
ok(/compounds-sequences\.csv/.test(fn) && /r\.q\.target, r\.q\.synthesis/.test(fn),
    'sequences write the target and the ordering strand as separate columns');
ok(!/this\.setMessage\(' ' \+ r\.rows\.length/.test(fn),
    'the result no longer goes only to a corner message that fades');

// ---- THE ALL-REFUSED CASE IS THE ONE THAT LOOKED DEAD ---------------------------------------
ok(/No file was written/.test(fn),
    'when nothing can be written, the panel says that in so many words');
// The ternary that picks "compound could" or "compounds could" sits between the two
// literals, so the contiguous part is what is matched here.
// The format's own name, so one branch serves both orders.
ok(/be written as ' \+ title \+ '\./.test(flat),
    'and says what the problem is rather than reporting a count of zero');

// ---- AND WHY EACH ONE WAS LEFT OUT ------------------------------------------------------------
// A count of refusals is not actionable. The reason per compound is.
ok(/r\.skipped\.slice\(0, 12\)/.test(fn), 'the refusals are listed, not just counted');
ok(/x\.name\) \+ ' \\u2014 ' \+ esc\(x\.why\)/.test(fn),
    'each with its own reason beside its name');
ok(/miss - 12/.test(flat) && /more/.test(flat), 'and a long list says how many it did not show');

// ---- THE FILE IS STILL WRITTEN WHEN THERE IS ONE ------------------------------------------------
ok(/compounds-idt\.csv/.test(fn) && /this\._download\(file,/.test(fn),
    'a real result still downloads');
ok(fn.indexOf('if (r.rows.length) {') < fn.indexOf('const miss'),
    'the download happens before the report, so the report describes what was written');

// ---- THE REASON THE REFUSALS EXIST IS ON THE PANEL -----------------------------------------------
// Without it the refusals read as the tool being broken rather than careful.
ok(/VALID order for an unmodified oligo/.test(flat),
    'the panel explains why a partial code is never written');

// ---- THE WHOLE-BOARD MENU OFFERS ALL FOUR -----------------------------------------------------
// The Oligos branch already had "Highlight all oligos & Download", but that SELECTS
// everything first: wanting a file is not wanting the canvas lit up and the selection
// replaced.
const exportBranch = src.slice(src.indexOf('EXPORT EVERY COMPOUND ON THE BOARD'),
    src.indexOf('EXPORT EVERY COMPOUND ON THE BOARD') + 1800);
ok(/label: 'Export \u25b8'/.test(exportBranch), 'the Oligos branch has an Export item');
for (const [fmt, label] of [['idt', 'IDT codes'], ['synoligo', 'SynOligo notation'],
    ['sequences', 'Sequences'], ['bed', 'BED']]) {
    ok(exportBranch.indexOf("go('" + fmt + "')") > 0 && exportBranch.indexOf(label) > 0,
        'offering ' + label);
}
ok(!/addOligoToSelection/.test(exportBranch),
    'and it does not select everything on the way to writing a file');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
