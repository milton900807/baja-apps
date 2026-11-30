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
const fn = src.slice(src.indexOf('const downloadIdt = async'),
    src.indexOf('// Filter the selection by SEQUENCE.'));
// The source wraps its strings across lines, so phrase checks run on a collapsed copy:
// otherwise the test is asserting where the line breaks fall rather than what it says.
const flat = fn.replace(/'\s*\+\s*'/g, '').replace(/\s+/g, ' ');

ok(fn.length > 400, 'the handler is in gene.js');

// ---- THE REPORT GETS A WINDOW, NOT A MENU ROW ---------------------------------------------
//
// A side-menu row is one line of fixed width and is cut off with an ellipsis, so the
// sentence that carries the answer was the part that did not fit: "none of the 1 compound
// could be expressed as an IDT ord…". The reasons are paragraphs and a list.
ok(/compounds-idt\.csv/.test(fn), 'the file is a CSV');
ok(/r\.csv \|\| r\.text/.test(fn), 'written from the column-titled text, not the bare pairs');
ok(/Paste-ready/.test(flat) && /textarea/.test(fn),
    'and the two paste-ready columns are in the window, for a vendor form');
ok(/noted\.slice\(0, 8\)/.test(fn),
    'a row the export had something to say about is said, not only written into the file');

ok(/showModal\(\{ wid: 'html'/.test(fn),
    'the report opens as a modal window');
ok(!/showSideMenu\(\[/.test(fn),
    'and not as a side menu, where the text is truncated');

// ---- EVERY BRANCH SHOWS SOMETHING --------------------------------------------------------
// Four ways out: nothing selected, the module would not load, the export refused, and the
// ordinary result. A branch that only writes a file leaves the all-refused case silent.
ok(/if \(!refs\.length\) \{ panel\(/.test(fn),
    'nothing selected says so');
ok(/could not be loaded/.test(fn),
    'a module that will not load says so, which is the branch a half-finished deploy lands in');
ok(/if \(!r \|\| !r\.ok\) \{\s*panel\(/.test(fn),
    'a refusal from the exporter is shown');
ok((fn.match(/panel\(/g) || []).length >= 5,
    'and the ordinary result is shown too: ' + (fn.match(/panel\(/g) || []).length + ' panels');
ok(!/this\.setMessage\(' ' \+ r\.rows\.length/.test(fn),
    'the result no longer goes only to a corner message that fades');

// ---- THE ALL-REFUSED CASE IS THE ONE THAT LOOKED DEAD ---------------------------------------
ok(/No file was written/.test(fn),
    'when nothing can be written, the panel says that in so many words');
// The ternary that picks "compound could" or "compounds could" sits between the two
// literals, so the contiguous part is what is matched here.
ok(/be expressed as an IDT order/.test(flat),
    'and says what the problem is rather than reporting a count of zero');

// ---- AND WHY EACH ONE WAS LEFT OUT ------------------------------------------------------------
// A count of refusals is not actionable. The reason per compound is.
ok(/r\.skipped\.slice\(0, 12\)/.test(fn), 'the refusals are listed, not just counted');
ok(/x\.name\) \+ ' \\u2014 ' \+ esc\(x\.why\)/.test(fn),
    'each with its own reason beside its name');
ok(/miss - 12/.test(flat) && /more/.test(flat), 'and a long list says how many it did not show');

// ---- THE FILE IS STILL WRITTEN WHEN THERE IS ONE ------------------------------------------------
ok(/compounds-idt\.csv/.test(fn) && /URL\.createObjectURL/.test(fn),
    'a real result still downloads');
ok(fn.indexOf('if (r.rows.length) {') < fn.indexOf('const miss'),
    'the download happens before the report, so the report describes what was written');

// ---- THE REASON THE REFUSALS EXIST IS ON THE PANEL -----------------------------------------------
// Without it the refusals read as the tool being broken rather than careful.
ok(/VALID order for an unmodified oligo/.test(flat),
    'the panel explains why a partial code is never written');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
