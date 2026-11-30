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
ok(!/synthesis_note/.test(row),
    'and nothing is written ABOUT a row beside it: a download is read for its sequences');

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

// ---- THE IDT ORDER FILE SPELLS THE ORDERING STRAND --------------------------------------
//
// The formatter writes whatever bases the chain holds, and the chain was built from
// o.sequence when that field held the TARGET: the order file was downloading the site the
// compound binds, with every modification in the right place.
const strands = src.slice(src.indexOf('const idtStrands = (idt, o, t) =>'),
    src.indexOf('// IDT names a tube by this'));
ok(strands.length > 100, 'the strand builder is there');
ok(/seqsOf\(o, t\)\.synthesis/.test(strands),
    'the letters come from the ordering strand');
ok(/__RESPELL\(code, order\)/.test(strands),
    'written into the chain’s own chemistry by the shared respeller');
ok(!/o\.synthesisSequence \|\| o\.sequence/.test(strands),
    'and never from o.sequence, which is the target');
// A duplex has two different strands and neither is "the" ordering strand.
ok(/A DUPLEX IS LEFT ALONE/.test(strands),
    'a duplex is not respelled over one of its strands');
// A chain and an ordering strand of different lengths are two molecules.
ok(/different molecules/.test(strands), 'a length mismatch is left out, not ordered');

// The four columns are IDT's own, so a fifth would be read as one of theirs: the reasons go
// beside the download.
const hub = src.slice(src.indexOf('const idtOrderRows = async'));
ok(/why\.push/.test(hub), 'what was left out, and why, is collected');
ok(/out\.why\.slice\(0, 2\)/.test(src), 'and reported with the download');
ok(!/'Notes'/.test(hub), 'without a fifth column in the order file itself');

// ---- ONE RESPELLER ------------------------------------------------------------------------
const exp = fs.readFileSync('baja/chem/export-idt.js', 'utf8');
ok(/exec\('baja\/chem\/respell-idt\.js'\)/.test(exp),
    'the compound export uses the same one, so an order placed from either is the same molecule');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
