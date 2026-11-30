// SYNOLIGO NOTATION: THE ORDER WRITTEN SO IT CAN BE READ.
//
//     node tools/test/export-synoligo.js
//
// An IDT code says /i2MOErC/ where this says (moeC), and it cannot write a 5-methyl
// cytosine on a MOE sugar at all. So this export exists to carry the compounds the IDT one
// has to refuse, and it is still an ORDER: the same rules apply. The bases are the
// synthesis sequence, a chemistry that cannot be written in full is left out and named, and
// a residue count that does not match the ordering strand is two different molecules.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const src = fs.readFileSync(p, 'utf8');
    try {
        const f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {});
        return (typeof f === 'function') ? f(...a) : f;
    } catch (e) {
        if (!/Unexpected token/.test('' + (e && e.message))) throw e;
        return await new AF('exec', 'args', core + '\n' + src)(load, {});
    }
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

const run = (list) => load('baja/chem/export-synoligo.js', list, {});

(async () => {
    // ---- THE SHAPE, AGAINST A HAND-WRITTEN EXAMPLE --------------------------------------
    // A 5-10-5 MOE gapmer with 5-methyl cytosines, written the way the vendor quotes are:
    // sugar in front of the base, bare letter for DNA, star for the phosphorothioate INTO
    // the next residue, grouped in threes.
    const chain = 'RNA1{moe(G)sp.moe(T)p.moe(T)p.moe(T)p.moe(A)p.d(T)sp.d(5meC)sp.d(A)sp.'
        + 'd(5meC)sp.d(T)sp.d(5meC)sp.d(A)sp.d(G)sp.d(A)sp.d(A)sp.moe(T)p.moe(5meC)p.'
        + 'moe(A)sp.moe(G)sp.moe(G)}$$$$';
    const SEQ = 'GTTTATCACTCAGAATCAGG';
    let r = await run([{ name: 'gapmer', synthesisSequence: SEQ, structure: chain }]);
    ok(r.rows.length === 1, 'it writes the compound: ' + JSON.stringify(r.skipped));
    const n = (r.rows[0] || {}).notation || '';
    ok(n === '(moeG)*(moeT)(moeT) (moeT)(moeA)T* (5Me-dC)*A*(5Me-dC)* T*(5Me-dC)*A* '
        + 'G*A*A* (moeT)(5Me-moeC)(moeA)* (moeG)*(moeG)',
        'exactly as the notation is written by hand: ' + n);

    // Each of those pieces, so a failure says which one broke.
    ok(/^\(moeG\)/.test(n), 'the sugar goes in front of the base');
    ok(n.indexOf('(5Me-dC)') >= 0, 'a methylated DNA cytosine is named, not written as C');
    ok(n.indexOf('(5Me-moeC)') >= 0, 'and so is a methylated MOE cytosine, which IDT cannot write');
    ok(/G\*A\*A\*/.test(n), 'the DNA gap is bare letters');
    ok(n.split(' ').every((g) => g.replace(/\*/g, '').split(/(?=\()|(?<=\))/).filter(Boolean).length <= 3),
        'and it is grouped in threes: ' + n.split(' ').length + ' groups');
    ok(!/\*$/.test(n), 'the last residue has no linkage after it, because there is nothing after it');

    // ---- WHAT THE IDT EXPORT HAS TO REFUSE, THIS CAN WRITE -------------------------------
    // The whole reason for a second format. The same compound, both exports.
    const idt = await load('baja/chem/export-idt.js',
        [{ name: 'gapmer', synthesisSequence: SEQ, structure: chain }], {});
    // An IDT code writes /i2MOErC/ for a MOE cytosine whether or not the chain recorded it
    // as methylated: the two monomers come out as the same code. It still exports -- whether
    // /i2MOErC/ means the methylated monomer is a convention with the vendor -- but the row
    // says what the code cannot distinguish, and THIS format writes it out.
    ok(idt.rows.length === 1, 'IDT writes it too: ' + JSON.stringify(idt.skipped));
    ok(/does not distinguish/.test(idt.rows[0].note || ''),
        'but says its code cannot tell the methylated monomer apart: ' + idt.rows[0].note);
    // The DNA methyls DO get a code (/i5Me-dC/). It is the one on the MOE sugar that comes
    // out as a plain /i2MOErC/, indistinguishable from the unmethylated monomer.
    ok(idt.rows[0].idt.indexOf('/i2MOErC/') >= 0 && idt.rows[0].idt.indexOf('5Me-2MOE') < 0,
        'the MOE cytosine has no methyl in the code: ' + idt.rows[0].idt);
    ok(n.indexOf('(5Me-moeC)') >= 0,
        'and the SynOligo notation writes it, which is what this format is for');

    // ---- BUT IT IS STILL AN ORDER --------------------------------------------------------
    // The bases are the ordering strand's, not the chain's. A chain built back when
    // o.sequence held the TARGET spells the target.
    r = await run([{ name: 'respelled', synthesisSequence: 'ACG',
        structure: 'RNA1{moe(T)sp.d(G)sp.moe(C)}$$$$' }]);
    ok((r.rows[0] || {}).notation === '(moeA)*C*(moeG)',
        'the synthesis sequence decides the letters: ' + (r.rows[0] || {}).notation);
    ok(/not the ones its chemistry was recorded with/.test((r.rows[0] || {}).note || ''),
        'and the row says the letters were not the chain’s: ' + (r.rows[0] || {}).note);

    // A 5-methyl mark belongs to a cytosine. Carrying it onto whatever base the ordering
    // strand puts there would write a monomer that does not exist.
    r = await run([{ name: 'methyl-moved', synthesisSequence: 'AAA',
        structure: 'RNA1{d(5meC)sp.d(5meC)sp.d(5meC)}$$$$' }]);
    ok((r.rows[0] || {}).notation === 'A*A*A',
        'a 5Me- mark is not carried onto an adenine: ' + (r.rows[0] || {}).notation);

    // ---- A COUNT THAT DOES NOT MATCH IS TWO MOLECULES -------------------------------------
    r = await run([{ name: 'mismatch', synthesisSequence: 'ACGT',
        structure: 'RNA1{moe(A)sp.d(C)sp.moe(G)}$$$$' }]);
    ok(r.rows.length === 0 && /different molecules/.test((r.skipped[0] || {}).why),
        'three residues and four bases are refused: ' + (r.skipped[0] || {}).why);

    // ---- A CHEMISTRY IT CANNOT NAME IS REFUSED, NOT WRITTEN AS DNA -------------------------
    r = await run([{ name: 'odd', synthesisSequence: 'ACG',
        structure: 'RNA1{xyz(A)sp.d(C)sp.moe(G)}$$$$' }]);
    ok(r.rows.length === 0 && /xyz/.test((r.skipped[0] || {}).why),
        'an unknown sugar is named: ' + (r.skipped[0] || {}).why);

    // ---- NO CHEMISTRY IS NOT A BARE SEQUENCE ------------------------------------------------
    r = await run([{ name: 'bare', synthesisSequence: 'ACGTACGTACGT' }]);
    ok(r.rows.length === 0 && /no chemistry/.test((r.skipped[0] || {}).why),
        'a compound with no chemistry is left out: ' + (r.skipped[0] || {}).why);

    // ---- IT ROUND-TRIPS THROUGH THE PARSER THAT READS QUOTES ---------------------------------
    // The notation this writes is read back by baja/chem/oligo-notation.js as the same
    // residues. If the two ever disagree, one of them is writing a molecule the other cannot
    // read, and this is the export that goes to a vendor.
    r = await run([{ name: 'rt', synthesisSequence: SEQ, structure: chain }]);
    const back = await load('baja/chem/oligo-notation.js', r.rows[0].notation, { min_length: 1 });
    ok(back.ok && back.oligos.length === 1, 'the parser reads it as one oligo');
    ok(back.oligos[0].bases === SEQ, 'with the same bases: ' + back.oligos[0].bases);
    ok(back.oligos[0].units.length === 20, 'and the same count: ' + back.oligos[0].units.length);
    const mo = back.oligos[0].units.filter((u) => u.sugar === 'moe').length;
    ok(mo === 10, 'and the same MOE positions: ' + mo);
    const me = back.oligos[0].units.filter((u) => u.five_methyl).length;
    ok(me === 4, 'and the same methyl marks: ' + me);

    // ---- A PASTED QUOTE GOES STRAIGHT BACK OUT ------------------------------------------------
    const QUOTE = '(moeT)*(5Me-moeC)(moeT) (moeT)(moeA)A* G*G*A* A*G*A* T*(moeA)(moeT) '
        + '(5MemoeC)*(moeA)*(moeT)';
    r = await run([{ name: 'from-quote', synthesisSequence: 'TCTTAAGGAAGATATCAT',
        notation: QUOTE }]);
    ok(r.rows.length === 1, 'a compound that came in as notation goes back out: '
        + JSON.stringify(r.skipped));
    ok(r.rows[0].chemistry_from === 'notation', 'read from the notation it carries');

    // ---- THE CSV HAS TITLES ---------------------------------------------------------------------
    r = await run([
        { name: 'ok1', synthesisSequence: SEQ, structure: chain },
        { name: 'bare1', synthesisSequence: 'ACGT' }
    ]);
    const lines = r.csv.split('\n');
    ok(/^"name","synoligo","synthesis_sequence","target_sequence"/.test(lines[0]),
        'the first line is the column titles: ' + lines[0].slice(0, 54));
    ok(lines.length === 3 && /NOT EXPORTED/.test(lines[2]),
        'and a refused compound is in the same file: ' + lines.length + ' lines');
    ok(r.text.indexOf('\t') > 0, 'the paste-ready two columns are there too');

    r = await run([]);
    ok(!r.ok && /no compounds/i.test(r.reason), 'an empty selection says so: ' + r.reason);

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
