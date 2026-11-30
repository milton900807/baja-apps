// A DOWNLOAD WITH THE TARGET IN BOTH SEQUENCE COLUMNS.
//
//     node tools/test/download-hub-sequences.js
//
// The download hub read o.sequence and o.synthesisSequence straight off the compound. On a
// minus-strand track generateCompound writes the SAME string into both, so an XLSX came out
// with "sequence" and "synthesisSequence" holding the identical eighteen bases -- the target
// twice, and the strand you would order nowhere. The name column held the target as well,
// because a compound placed from a two-column paste takes the first column as its name.
//
// Asserted against the shipping source: the hub wants a canvas, a widget layer and a
// download sink to exist.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const src = fs.readFileSync('manchester/io/download-hub.js', 'utf8');

// ---- THE SEQUENCES COME FROM THE ONE ACCESSOR -----------------------------------------
ok(/exec\('baja\/bio\/compound-sequences\.js'\)/.test(src),
    'the hub loads the accessor that works out which strand would be ordered');
ok(/const seqsOf = \(o, t\) =>/.test(src), 'and reads every sequence through it');

const row = src.slice(src.indexOf('const oligoRow = (t, o) =>'),
    src.indexOf('const oligoBed = (t, o) =>'));
ok(row.length > 100, 'the compound row builder is there');
ok(/target_sequence: q\.target/.test(row) && /synthesis_sequence: q\.synthesis/.test(row),
    'the target and the ordering strand are separate columns with different contents');
ok(!/synthesisSequence: o\.synthesisSequence/.test(row),
    'and neither is read straight off the compound');
ok(/synthesis_note: q\.synthesis_problem/.test(row),
    'with a column saying why there is no ordering strand when there is none, rather than '
    + 'an empty cell to be guessed at');

// ---- A SEQUENCE IS NOT A NAME -----------------------------------------------------------
ok(/const nameOf = \(o, t\) =>/.test(src), 'there is one rule for what a name is');
ok(/name: nameOf\(o, t\)/.test(row), 'and the row uses it');
const bed = src.slice(src.indexOf('const oligoBed = (t, o) =>'),
    src.indexOf('const snpRow = (t, v) =>'));
ok(/nameOf\(o, t\)/.test(bed), 'so does the BED row');
ok(!/o\.synthesisSequence/.test(bed), 'and its name carries the derived strand, not the field');

const aso = src.slice(src.indexOf('const asoReportRow = (t, o) =>'),
    src.indexOf('const asoReportRow = (t, o) =>') + 1400);
ok(/target_sequence: seqsOf\(o, t\)\.target/.test(aso)
    && /synthesis_sequence: seqsOf\(o, t\)\.synthesis/.test(aso),
    'and so does the per-ASO report, which had o.sequence as the target');
ok(!/name: o\.name != null \? o\.name : ''/.test(aso),
    'including its name column');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
