// AN IDT EXPORT IS A PURCHASE ORDER, AND THAT CHANGES WHAT A FAILURE COSTS.
//
//     node tools/test/export-idt.js
//
// Every other export here is read and corrected if it is wrong. This one is pasted into a
// vendor's order form. A code with the modifications left out is not a broken file: it is
// a VALID order for an unmodified DNA oligo, and it will be synthesised, shipped and used
// before anyone notices the gapmer they paid for was eighteen bases of DNA.
//
// So the rule this pins is a refusal: a compound whose chemistry cannot be written in full
// is left OUT of the file and named, never written as a bare sequence.
//
// AND THE LETTERS ARE THE ORDERING STRAND'S. The chains in saved files were built from
// o.sequence while half the writers in the editor put the TARGET there, so a code spelled
// out of such a chain orders the site the compound binds -- a molecule that does nothing,
// on an order form that looks exactly right. The chemistry decides what each position is;
// the synthesis sequence decides which base sits in it.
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

// Entry 1 of the real quote: a 5-8-5 MOE gapmer with 5-methyl cytosines in the wings.
const NOTATION = '(moeT)*(5Me-moeC)(moeT) (moeT)(moeA)A* G*G*A* A*G*A* T*(moeA)(moeT) '
    + '(5MemoeC)*(moeA)*(moeT)';
// The same shape without the methyls, which IS fully writable with what the editor knows.
const PLAIN = '(moeT)*(moeC)(moeT) (moeT)(moeA)A* G*G*A* A*G*A* T*(moeA)(moeT) '
    + '(moeC)*(moeA)*(moeT)';

const run = (list) => load('baja/chem/export-idt.js', list, {});

// The bases PLAIN spells, and the stretch of transcript they are the antisense of. A
// compound needs one or the other for there to be an order at all.
const ORDER = 'TCTTAAGGAAGATATCAT';
const TARGET = 'ATGATATCTTCCTTAAGA';
const withOrder = (o) => Object.assign({ synthesisSequence: ORDER }, o);

(async () => {
    // ---- A COMPOUND WITH NO CHEMISTRY AT ALL IS THE DANGEROUS ONE ------------------------
    // A bare sequence exports as a perfectly orderable unmodified DNA oligo: the wrong
    // molecule, bought at the right price.
    let r = await run([{ name: 'bare', synthesisSequence: 'ACGTACGTACGTACGTACGT' }]);
    ok(r.ok, 'it runs');
    ok(r.rows.length === 0, 'a compound with no chemistry writes no code: ' + r.rows.length);
    ok(r.skipped.length === 1 && /would order as unmodified DNA/.test(r.skipped[0].why),
        'and is named with that reason: ' + (r.skipped[0] || {}).why);
    ok(r.text === '', 'the file is empty rather than holding an orderable wrong molecule');

    // ---- CHEMISTRY THE EDITOR CANNOT WRITE IS REFUSED, NOT APPROXIMATED --------------------
    // The 5-methyl cytosine has no code in the editor's own converter. A plausible-looking
    // guess at a vendor code is the failure this file exists to avoid.
    r = await run([withOrder({ name: 'gapmer-5me', notation: NOTATION })]);
    ok(r.rows.length === 0, '5-methyl MOE C is not guessed at: ' + JSON.stringify(r.rows));
    ok(r.skipped.length === 1 && /5-methyl/.test(r.skipped[0].why),
        'and the monomer that stopped it is named: ' + (r.skipped[0] || {}).why);

    // ---- WHAT IT CAN WRITE, IT WRITES ------------------------------------------------------
    r = await run([withOrder({ name: 'gapmer', notation: PLAIN })]);
    ok(r.rows.length === 1, 'a MOE/DNA gapmer is written: ' + JSON.stringify(r.skipped));
    const idt = r.rows[0].idt;
    // IDT writes a modification as /5X/ at the 5' end, /iX/ inside and /3X/ at the 3' end,
    // plain DNA as a bare letter, and a star for the phosphorothioate.
    ok(/^\/52MOErT\//.test(idt), 'the 5′ end carries the 5-prefix code: ' + idt.slice(0, 12));
    ok(/\/32MOErT\/$/.test(idt), 'and the 3′ end the 3-prefix: ' + idt.slice(-12));
    ok(idt.indexOf('/i2MOErT/') >= 0, 'the interior ones use /i.../');
    ok(/[ACGT]\*[ACGT]/.test(idt), 'the DNA gap is bare letters with stars between them');
    ok((idt.match(/\*/g) || []).length === 11,
        'and the stars are the linkages the notation marks, not every position: '
        + (idt.match(/\*/g) || []).length);
    ok(r.rows[0].source === 'chemistry', 'read from the notation it was placed with');

    // ---- A COMPOUND WITH A CHAIN GOES THROUGH THE EDITOR'S OWN CONVERTER ---------------------
    // One opinion on what /i2MOErA/ means, not two.
    // The converter reads the base in brackets with the sugar AFTER it.
    r = await run([{ name: 'from-chain', synthesisSequence: 'ACG',
        structure: '[A]moe.sp.[C]d.sp.[G]moe' }]);
    ok(r.rows.length === 1 && r.rows[0].source === 'chain',
        'a compound carrying a chain is converted by the existing converter: '
        + JSON.stringify(r.rows[0] || r.skipped[0]));
    ok(/2MOEr/.test(r.rows[0].idt), 'and comes back as IDT codes: ' + r.rows[0].idt);

    // ---- A CONVERSION THAT DROPPED THE CHEMISTRY IS CAUGHT -----------------------------------
    //
    // The converter reads ONE spelling of a chain. A chain written another way falls through
    // its unknown-sugar branch, which emits the BARE BASE -- so a MOE gapmer comes back as
    // letters of DNA: not an error, not an empty string, a perfectly orderable wrong
    // molecule. This is the failure that costs a synthesis run, and it is not hypothetical:
    // the first version of this test wrote the chain the other way round and got "ACG" back.
    r = await run([{ name: 'other-spelling', synthesisSequence: 'ACG',
        structure: 'moe[A]sp.d[C]sp.moe[G]' }]);
    ok(r.rows.length === 0,
        'a chain naming MOE that converts to plain letters is NOT written: '
        + JSON.stringify(r.rows));
    ok(r.skipped.length === 1 && /came back as plain DNA/.test(r.skipped[0].why),
        'and is named as exactly that: ' + (r.skipped[0] || {}).why);

    // A chain that genuinely has no modifications is not caught by that guard: unmodified
    // DNA is a real thing to order, and refusing it would be the opposite mistake.
    r = await run([{ name: 'real-dna', synthesisSequence: 'ACG',
        structure: '[A]d.sp.[C]d.sp.[G]d' }]);
    ok(r.rows.length === 1 && r.rows[0].idt.indexOf('/') < 0,
        'a genuinely unmodified chain still exports: ' + JSON.stringify(r.rows[0] || r.skipped[0]));

    // ---- THE FILE AND THE REPORT AGREE ------------------------------------------------------
    r = await run([
        withOrder({ name: 'ok1', notation: PLAIN }),
        withOrder({ name: 'bad1', notation: NOTATION }),
        { name: 'bare1', synthesisSequence: 'ACGT' }
    ]);
    ok(r.rows.length === 1 && r.skipped.length === 2,
        'one written, two left out: ' + r.rows.length + '/' + r.skipped.length);
    ok(r.text.split('\n').length === 1, 'the file holds only the written one');
    ok(r.text.indexOf('\t') > 0, 'as name TAB code, which pastes into an order form');
    ok(/NOT in the file/.test(r.note), 'and the note says some were left out: '
        + r.note.slice(r.note.indexOf('compound')));
    ok(/would be synthesised and shipped/.test(r.note),
        'saying why that matters rather than just that it happened');

    // ---- THE LETTERS ARE THE ORDERING STRAND'S, NOT THE CHAIN'S ------------------------------
    //
    // This is the case that cost a synthesis run: a chain built back when o.sequence held the
    // TARGET spells the target, and the code that comes out of it orders the wrong molecule
    // while looking perfectly well formed. The chemistry is kept exactly as the converter
    // wrote it and only the bases are replaced.
    r = await run([{ name: 'chain-spells-target', synthesisSequence: 'ACG',
        structure: '[T]moe.sp.[G]d.sp.[C]moe' }]);
    ok(r.rows.length === 1, 'it is exported rather than refused: ' + JSON.stringify(r.skipped));
    ok(r.rows[0].idt === '/52MOErA/*C*/32MOErG/',
        'with the synthesis sequence’s bases in the chain’s own chemistry: ' + r.rows[0].idt);
    ok(r.rows[0].respelled === true, 'and it says the bases were not the chain’s own');

    // A chain that already agrees is not reported as respelled, so the flag means something.
    r = await run([{ name: 'agrees', synthesisSequence: 'ACG',
        structure: '[A]moe.sp.[C]d.sp.[G]moe' }]);
    ok(r.rows.length === 1 && r.rows[0].respelled === false,
        'a chain that already spells the order is left alone: '
        + JSON.stringify(r.rows[0] || r.skipped[0]));

    // ---- A LENGTH THAT DOES NOT MATCH IS TWO MOLECULES ----------------------------------------
    // One of the two is wrong and nothing here can say which, so neither is ordered.
    r = await run([{ name: 'mismatch', synthesisSequence: 'ACGT',
        structure: '[A]moe.sp.[C]d.sp.[G]moe' }]);
    ok(r.rows.length === 0 && /different molecules/.test((r.skipped[0] || {}).why),
        'a 3-position chain and a 4-base order are refused: '
        + JSON.stringify(r.rows[0] || r.skipped[0]));

    // ---- THE TARGET IS AN ORDER ONLY AFTER IT IS REVERSE-COMPLEMENTED -------------------------
    // A hand-placed compound has no stored order at all: it is read off the track beneath it.
    const track = { sequence: 'GGGG' + TARGET + 'GGGG', name: 't' };
    r = await run([{ oligo: { name: 'placed', notation: PLAIN, xi: 4, xf: 22 }, track: track }]);
    ok(r.rows.length === 1, 'a compound with only coordinates still exports: '
        + JSON.stringify(r.skipped));
    ok(r.rows[0].sequence === ORDER,
        'spelled with the antisense of the transcript underneath it, not the transcript: '
        + r.rows[0].sequence);

    // ---- TWO SEQUENCES IN ONE FIELD ARE NOT ONE LONG OLIGO ------------------------------------
    //
    // A target and its antisense pasted into the one cell. Taking the bases out of it gives a
    // clean-looking 36-mer that passes every check and is orderable, which is how it got as
    // far as an order form in the first place.
    r = await run([{ name: 'two-in-one', notation: PLAIN,
        synthesisSequence: TARGET + '\t' + ORDER }]);
    ok(r.rows.length === 0, 'it is not exported: ' + JSON.stringify(r.rows));
    ok(/not one sequence of bases/.test((r.skipped[0] || {}).why),
        'and the reason names the data error rather than the chemistry: '
        + (r.skipped[0] || {}).why);

    // ---- NO ORDERING STRAND IS NOT A BARE-SEQUENCE EXPORT --------------------------------------
    r = await run([{ name: 'nothing', notation: PLAIN }]);
    ok(r.rows.length === 0 && /no target/.test((r.skipped[0] || {}).why),
        'full chemistry and nothing to spell it with is refused: '
        + (r.skipped[0] || {}).why);

    // ---- THE SPELLING THE EDITOR ACTUALLY WRITES ----------------------------------------------
    //
    // generateCompound stores a full HELM string in the sugar-first spelling, and that is what
    // nearly every compound on a canvas carries. It was being handed to the bracket converter,
    // which fell through its unknown-sugar branch, returned bare letters, and was refused as
    // "plain DNA" -- so a perfectly orderable MOE gapmer could not be exported at all. That is
    // what "download IDT codes does nothing" was, underneath the missing panel.
    const HELM = 'RNA1{moe(A)sp.moe(C)sp.d(G)sp.d(T)sp.moe(A)}$$$$';
    r = await run([{ name: 'helm', synthesisSequence: 'ACGTA', structure: HELM }]);
    ok(r.rows.length === 1, 'a HELM chain is converted rather than refused: '
        + JSON.stringify(r.skipped));
    ok(/2MOEr/.test((r.rows[0] || {}).idt),
        'with its MOE positions written as codes: ' + (r.rows[0] || {}).idt);
    ok((r.rows[0] || {}).idt.indexOf('RNA1') < 0,
        'and the HELM envelope is not in the order: ' + (r.rows[0] || {}).idt);

    // The strict converter's own refusal still stands: a sugar it has no code for is named,
    // not quietly written as a bare letter.
    r = await run([{ name: 'odd-sugar', synthesisSequence: 'ACG',
        structure: 'RNA1{xyz(A)sp.d(C)sp.moe(G)}$$$$' }]);
    ok(r.rows.length === 0 && /xyz/.test((r.skipped[0] || {}).why),
        'an unknown sugar is named rather than dropped: ' + (r.skipped[0] || {}).why);

    // And the bracket spelling still goes to the converter that reads it.
    r = await run([{ name: 'bracket', synthesisSequence: 'ACG',
        structure: '[A]moe.sp.[C]d.sp.[G]moe' }]);
    ok(r.rows.length === 1 && r.rows[0].source === 'chain',
        'the older spelling is unaffected: ' + JSON.stringify(r.rows[0] || r.skipped[0]));

    // ---- A SEQUENCE IS NOT A NAME ---------------------------------------------------------
    //
    // A compound pasted from a two-column list takes the first column as its name, and that
    // column is the TARGET. The order form then read "TTCAGTTTATCACTCAGAAT <tab> /52MOErA/..."
    // -- a target in the name column beside a code for its antisense, which reads as the two
    // disagreeing when they are simply different strands.
    const tr = { name: 'SPTLC2', sequence: 'GGGG' + TARGET + 'GGGG' };
    r = await run([{ oligo: { name: TARGET, notation: PLAIN, xi: 4, xf: 22 }, track: tr }]);
    ok(r.rows.length === 1, 'it still exports: ' + JSON.stringify(r.skipped));
    ok(r.rows[0].name !== TARGET, 'the name column is not the target sequence: ' + r.rows[0].name);
    ok(r.rows[0].name === 'SPTLC2_4-22',
        'it is somewhere the compound can be traced back to: ' + r.rows[0].name);
    ok(!('note' in r.rows[0]), 'and the row says nothing about it: an order file is read for '
        + 'its sequences, not for commentary beside them');
    // A real name is left exactly as it is.
    r = await run([{ oligo: { name: 'ASO-17', notation: PLAIN, xi: 4, xf: 22 }, track: tr }]);
    ok(r.rows[0].name === 'ASO-17', 'a real name is untouched: ' + r.rows[0].name);

    // ---- A STORED TARGET THAT DISAGREES WITH THE TRACK ---------------------------------------
    //
    // The track under a compound can carry a variant, so the strand derived from the track and
    // the strand implied by a pasted target column differ by a base. The compound is still
    // exported -- which allele was meant is the designer's call -- and the file says nothing
    // about it, because the target and the ordering strand are both IN the file and can be
    // read against each other.
    const variant = TARGET.slice(0, 12) + (TARGET[12] === 'A' ? 'G' : 'A') + TARGET.slice(13);
    r = await run([{ oligo: { name: 'ASO-18', notation: PLAIN, xi: 4, xf: 22,
        targetSequence: variant }, track: tr }]);
    ok(r.rows.length === 1, 'it is still exported: ' + JSON.stringify(r.skipped));
    // Both strands are in the row and can be read against each other, which is what the two
    // columns are for. The ordering strand follows the STORED target when a compound carries
    // one, so a compound whose stored target holds the other allele orders against that
    // allele; the track is not quietly substituted for it.
    const rc = (x) => x.split('').reverse().map((c) => ({ A: 'T', T: 'A', C: 'G', G: 'C' }[c])).join('');
    ok(r.rows[0].target === variant, 'the target column holds what the compound stored: '
        + r.rows[0].target);
    ok(r.rows[0].sequence === rc(variant),
        'and the order is that target’s antisense, not the track’s: ' + r.rows[0].sequence);

    // ---- THE CSV HAS TITLES ------------------------------------------------------------------
    r = await run([
        { oligo: { name: 'ASO-19', notation: PLAIN, xi: 4, xf: 22 }, track: tr },
        { oligo: { name: 'no-chem', xi: 4, xf: 22 }, track: tr }
    ]);
    const lines = r.csv.split('\n');
    ok(/^"name","idt_code","synthesis_sequence","target_sequence"/.test(lines[0]),
        'the first line is the column titles: ' + lines[0].slice(0, 60));
    ok(lines.length === 3, 'one line per compound under it: ' + lines.length);
    ok(lines[1].indexOf('"' + ORDER + '"') > 0 && lines[1].indexOf('"' + TARGET + '"') > 0,
        'the order and the target it is aimed at are both in the row, to be checked '
        + 'against each other');
    ok(/no chemistry recorded/.test(lines[2]),
        'and a refused compound is in the same file, with its reason in the last column: '
        + lines[2].slice(0, 70));
    ok(lines[1].endsWith('""'),
        'which is empty on every row that IS in the file');
    ok(r.text.split('\n').length === 1 && r.text.indexOf('\t') > 0,
        'the paste-ready two columns are still there for a vendor form');
    ok(r.columns.length === lines[0].split('","').length,
        'the titles and the cells are the same width');

    // ---- NOTHING TO EXPORT -------------------------------------------------------------------
    r = await run([]);
    ok(!r.ok && /no compounds/i.test(r.reason), 'an empty selection says so: ' + r.reason);

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
