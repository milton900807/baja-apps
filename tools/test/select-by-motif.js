// FIND THE G-QUARTETS: A MOTIF IN THE STRAND THAT GETS MADE.
//
//     node tools/test/select-by-motif.js
//
// "find all g quartet structures" had no operation behind it, so the planner fell through to
// "open the library of all libraries, where a model or dataset for them may be listed" -- an
// answer to a question nobody asked, about a property every compound on the canvas already
// carries.
//
// IT IS A QUESTION ABOUT THE MOLECULE, NOT THE SITE. Four G in a row stack into a quadruplex in
// the OLIGO itself, which is a synthesis and a toxicity problem. The target carries CCCC at the
// same place, so a filter that looked at the target would answer a different question and
// answer it silently -- the shape of wrong answer this codebase keeps finding.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

(async () => {
    const F = await load('baja/bio/compound-filter.js');

    console.log('the motif is looked for in the strand that gets made');
    // The real pair from the SPTLC2 design: the oligo carries the G run, the site it binds
    // carries the C run.
    const quartet = { name: 'q', synthesisSequence: 'ATGGGGCAGTTTATCACTCA', sequence: 'TACCCCGTCAAATAGTGAGT' };
    const clean = { name: 'c', synthesisSequence: 'ATGGCGCAGTTTATCACTCA', sequence: 'TACCGCGTCAAATAGTGAGT' };
    ok(F.hasMotif(quartet, 'GGGG') === true, 'a four-G run in the oligo is found');
    ok(F.hasMotif(clean, 'GGGG') === false, 'and one without it is not');
    // THE CASE THAT WOULD HAVE BEEN WRONG SILENTLY.
    ok(F.hasMotif({ synthesisSequence: 'ATGCCCCAGT' }, 'GGGG') === false,
       'a compound whose TARGET would carry CCCC is not a G-quartet');
    ok(F.strandOf(quartet) === 'ATGGGGCAGTTTATCACTCA',
       'the strand read is the synthesis one: ' + F.strandOf(quartet));

    console.log('written either way it reads the same');
    ok(F.hasMotif({ synthesisSequence: 'AUGGGGCAGUU' }, 'GGGG') === true, 'an RNA-spelled oligo');
    ok(F.hasMotif(quartet, 'gggg') === true, 'a lowercase motif');
    ok(F.hasMotif({ synthesisSequence: 'AUGGGGCAGUU' }, 'ggug') === false,
       'and U in the motif is read as T, so it does not match a G there');

    console.log('and it falls back through the fields a compound actually carries');
    ok(F.hasMotif({ antisense: 'ATGGGGCAGT' }, 'GGGG') === true, 'an siRNA guide');
    ok(F.hasMotif({ sequence: 'ATGGGGCAGT' }, 'GGGG') === true,
       'and sequence last, for a compound no designer wrote a synthesis strand on');
    ok(F.hasMotif({}, 'GGGG') === false, 'a compound with no sequence at all matches nothing');
    ok(F.hasMotif(quartet, '') === true, 'and an empty motif filters nothing out');

    console.log('the filter uses it, and says so');
    {
        const rows = [{ o: quartet, t: {} }, { o: clean, t: {} }];
        ok(F.match(rows, { motif: 'GGGG' }).length === 1, 'one of the two matches');
        ok(F.match(rows, { motif: 'GGGG' })[0].o === quartet, 'and it is the right one');
        ok(F.match(rows, {}).length === 2, 'no motif keeps both');
        // Other criteria still apply alongside it.
        ok(F.match(rows, { motif: 'GGGG', name_contains: 'c' }).length === 0,
           'and it narrows with the rest rather than replacing them');
        ok(/the strand to order contains GGGG/.test(F.describe({ motif: 'GGGG' })),
           'the filter describes itself in terms of the strand: ' + F.describe({ motif: 'GGGG' }));
    }

    // ---- THE PROMPT CAN ASK FOR IT ------------------------------------------------------
    const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    const at = cap.indexOf("name: 'select_compounds',");
    const entry = cap.slice(at, cap.indexOf('count: (a) => chits(a).length', at));
    console.log('and the words people use reach it');
    for (const phrase of ['find all g quartet structures', 'G-quadruplexes', 'GGGG', 'G4 motifs',
                          'G-quartets', 'CpG']) {
        ok(entry.indexOf(phrase) >= 0, 'the summary names "' + phrase + '"');
    }
    ok(/motif: \{/.test(entry), 'the argument is declared');
    ok(/STRAND THAT GETS MADE, not in the/.test(entry),
       'and says which strand it reads, so a planner does not aim it at the target');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
