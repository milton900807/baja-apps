// A PASTED LINE WITH TWO COLUMNS IS TWO THINGS.
//
//     node tools/test/pasted-line-is-one-sequence.js
//
// This is where "TGATTCAGTTTATCACTCAG<tab>CTGAGTGATGAACTGAATCA" came from. A two-column
// paste -- a target and its antisense out of a spreadsheet, one TAB between them -- was
// split correctly for the SEARCH, and then the raw line, tab and all, was stored as the
// compound's targetSequence. Biopolymer.generateCompound copies that straight into
// synthesisSequence, so the compound carried the whole line as the strand to order, and its
// span was the length of the whole line rather than the oligo.
//
// Nothing downstream could tell that from a long oligo. It is only visible if you read it.
//
// This asserts against the shipping sources rather than running the pasters, which want a
// canvas, a chemistry panel and a widget layer to exist.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const FILES = [
    'baja/chem/paste-sequences.js',
    'baja/chem/paste-sequences-w.js',
    'baja/chem/paste-sequences-without-chemistry.js',
    'baja/parsers/sirna-syntax-to-sequence.js'
];

for (const f of FILES) {
    const src = fs.readFileSync(f, 'utf8');

    // ---- THE COMPOUND IS BUILT FROM WHAT MATCHED, NOT FROM THE LINE ----------------------
    ok(src.indexOf("'targetSequence': in_seq") < 0,
        f + ': the raw pasted line is not stored as the target');
    ok(/'targetSequence':\s*seq,/.test(src),
        f + ': the sequence that matched the track is');
    ok(src.indexOf('+ in_seq.length') < 0,
        f + ': and the span is the oligo’s length, not the line’s');

    // ---- AND A LINE THAT IS NOT ONE SEQUENCE IS NOT PLACED AT ALL -------------------------
    // The split handles the columns it knows about. A guard is what covers the ones it does
    // not: a header row, a comma-separated pair, a name with a space in it.
    ok(/const oneSequence = /.test(src), f + ': there is a guard on what a sequence is');
    ok(/!\/\\s\/\.test\(up\)/.test(src),
        f + ': whitespace inside it means two things, not one long oligo');
    ok((src.match(/if \(!oneSequence\(seq\)\) \{ badPaste\(seq\); continue; \}/g) || []).length >= 1,
        f + ': and it is applied before a compound is made');
    ok(/graph\.setError\(/.test(src.slice(src.indexOf('const badPaste'))),
        f + ': a refusal is said out loud rather than swallowed');
}

// ---- THE GUARD'S OWN RULE ----------------------------------------------------------------
// Lifted from the source so the test cannot drift from it.
const src = fs.readFileSync('baja/chem/paste-sequences-w.js', 'utf8');
const body = src.slice(src.indexOf('const oneSequence ='));
const oneSequence = eval('(' + body.slice(body.indexOf('(v)'), body.indexOf('};') + 1) + ')');

ok(oneSequence('ACGTACGT') === true, 'bases are a sequence');
ok(oneSequence('acgtu') === true, 'in either case, and RNA too');
ok(oneSequence('TGATTCAGTTTATCACTCAG\tCTGAGTGATGAACTGAATCA') === false,
    'a target and its antisense with a tab between them are not');
ok(oneSequence('ASO-1 ACGTACGT') === false, 'nor a name and a sequence');
ok(oneSequence('') === false, 'nor nothing at all');
ok(oneSequence('hello') === false, 'nor a word');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
