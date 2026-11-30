// HOW CONSERVED IS ONE EXON, AND WHICH ORTHOLOGS HAVE IT.
//
//     node tools/test/exon-conservation.js
//
// The fault this guards against is a single percentage. An exon can read as 25% conserved
// because three residues in four changed, or because three residues in four were never
// aligned, and those are opposite facts: the first is a fast-evolving exon every species
// has, the second is an exon most of them do not. Identity and coverage are therefore
// counted and reported separately, and the test that matters most below is the species
// whose exon is 100% identical over a quarter of its length.
//
// It also pins the two refusals that must name themselves rather than return a zero: a UTR
// exon has no residues, and an alignment of a different transcript puts this exon's residue
// numbers on someone else's codons.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

// The two things exon-conservation.js reaches out to, stubbed: the track's protein, and the
// alignments. Everything in between is the real module.
let STUB = {};
const load = async (p, ...a) => {
    if (Object.prototype.hasOwnProperty.call(STUB, p)) return STUB[p](...a);
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

// Ten codons, three bases each, starting at base 100.
const CODON_POS = [100, 103, 106, 109, 112, 115, 118, 121, 124, 127];
const PROTEIN = 'MKVLTAGEDW';

const sp = (common, symbol, states, extra) => Object.assign({
    symbol: symbol, species: common, species_common: common, identity: 80, states: states
}, extra || {});

// Exon covers bases 106..116, so the codons starting at 106, 109, 112 and 115 are its own:
// residues 3, 4, 5 and 6. States indices 2..5.
const SPECIES = [
    sp('mouse', 'Spag9', '=========='),           // 4/4 aligned, 4 identical
    sp('dog', 'SPAG9', '=====+----'),             // 4/4 aligned, 3 identical
    sp('fly', 'spag', '==.+......'),              // 4/4 aligned, 0 identical, 1 similar
    sp('chicken', 'SPAG9', '==-=-====='),         // 2/4 aligned -> partly
    sp('rat', 'Spag9', '==--=-===='),             // 1/4 aligned, that one identical
    sp('zebrafish', 'spag9', '==========', { loadable: false })
];

const DATA = { status: 'OK', length: 10, species_rows: SPECIES };

const mkTrack = () => ({
    name: 'SPAG9', gene: 'SPAG9',
    orf: { cdsi: [] }
});

const exon = (xi, xf, name) => ({ name: name || 'exon 3', xi: xi, xf: xf, type: 'Exon' });

const run = (track, ann, o) => load('baja/bio/exon-conservation.js', track, ann, o || {});

(async () => {
    STUB = {
        'baja/bio/protein/protein-of-track.js': async () => ({ protein: PROTEIN, codonPos: CODON_POS }),
        'baja/bio/conservation-for.js': async () => DATA
    };

    let r = await run(mkTrack(), exon(106, 116));
    ok(r.ok, 'it measures an exon that holds codons: ' + (r.reason || ''));

    // ---- THE EXON'S OWN RESIDUES ---------------------------------------------------------
    // A residue belongs to the exon when its codon STARTS inside it. 115 starts inside,
    // 118 does not, and an off-by-one here moves every number below.
    ok(r.exon.from === 3 && r.exon.to === 6 && r.exon.residues === 4,
        'residues 3-6, four of them: got ' + r.exon.from + '-' + r.exon.to + ' (' + r.exon.residues + ')');

    const by = {};
    for (const x of r.species_rows) by[x.species_common] = x;

    // ---- IDENTITY AND COVERAGE ARE TWO NUMBERS -------------------------------------------
    // Rat kept one residue of this exon and that one is identical. Over the aligned part it
    // is 100% identical; over the exon it covers a quarter. A module that returned one
    // number would have to pick, and either pick is a false statement.
    ok(by.rat.exon_aligned === 1 && by.rat.exon_identical === 1,
        'rat: 1 of the 4 exon residues aligned, and it is identical');
    ok(Math.abs(by.rat.exon_identity - 1) < 1e-9,
        'rat is 100% identical over what aligned: ' + by.rat.exon_identity);
    ok(Math.abs(by.rat.coverage - 0.25) < 1e-9,
        'and covers a quarter of the exon: ' + by.rat.coverage);
    ok(by.rat.verdict === 'not aligned here',
        'so rat is not counted as having the exon despite the 100%: ' + by.rat.verdict);

    ok(by.chicken.exon_aligned === 2 && by.chicken.verdict === 'partly aligned',
        'chicken aligns half the exon and is called partly aligned: ' + by.chicken.verdict);
    ok(by.mouse.verdict === 'has it' && Math.abs(by.mouse.exon_identity - 1) < 1e-9,
        'mouse has it, 100% identical');
    ok(by.dog.verdict === 'has it' && Math.abs(by.dog.exon_identity - 0.75) < 1e-9,
        'dog has it at 75% identical: ' + by.dog.exon_identity);

    // A CONSERVATIVE SUBSTITUTION IS NOT AN IDENTITY. Fly keeps nothing identical in this
    // exon and one residue conservatively; folding the two together would report 25%
    // identical and lose the distinction the alignment was asked for.
    ok(by.fly.exon_identity === 0 && Math.abs(by.fly.exon_similarity - 0.25) < 1e-9,
        'fly: 0% identical, 25% identical-or-conservative');

    // ---- AGAINST THE REST OF THE SAME PROTEIN --------------------------------------------
    // Pooled over the six species: 4+4+4+2+1+4 = 19 aligned columns of the 24 the exon has
    // across them, and 4+3+0+2+1+4 = 14 of those identical. The point of the assertion is
    // that the exon figure and the whole-protein figure below it are computed over
    // different denominators and both are reported.
    ok(r.exon.aligned === 19 && Math.abs(r.exon.identity - (14 / 19)) < 1e-9,
        'the exon pools to 14 identical of 19 aligned columns: ' + r.exon.aligned + ', ' + r.exon.identity);
    ok(r.whole.identity > 0 && r.whole.identity !== r.exon.identity,
        'the whole protein is reported separately: ' + r.whole.identity);
    ok(Math.abs(r.delta - (r.exon.identity - r.whole.identity)) < 1e-9,
        'and the gap between them is the difference of those two');
    ok(/more conserved|less conserved|about as conserved/i.test(r.answer),
        'the answer says which way round it came out: ' + r.answer);

    // ---- THE ORTHOLOG ROWS ---------------------------------------------------------------
    // Ranked by how much of THIS exon each one has, which is the question, rather than by
    // whole-gene identity, which is the list that already existed.
    let cov = r.species_rows.map((x) => x.coverage);
    ok(cov.every((v, i) => i === 0 || cov[i - 1] >= v),
        'rows are ranked by coverage of this exon: ' + cov.join(','));
    ok(by.zebrafish.loadable === false,
        'a species this editor has no transcripts for is carried through as not loadable');
    ok(by.mouse.loadable === true, 'and one it does have is loadable');
    // Zebrafish HAS the exon -- it is only a species with no transcripts here to load -- so
    // it counts among the four that have it and is listed with the Load button withheld.
    ok(r.counts.has === 4 && r.counts.partial === 1 && r.counts.absent === 1,
        'counts: ' + JSON.stringify(r.counts));

    // NOT A PREDICTION, AND NOT PROOF EITHER. Both halves are said out loud.
    ok(/measurement, not a prediction/i.test(r.note), 'the note says it is a measurement');
    ok(/not proof/i.test(r.note), 'and that an unaligned exon is evidence, not proof');

    // ---- A UTR EXON IS AN ANSWER, NOT A ZERO ---------------------------------------------
    r = await run(mkTrack(), exon(10, 60, 'exon 1'));
    ok(!r.ok && /no coding bases/i.test(r.reason),
        'an exon with no codons says so by name: ' + r.reason);
    ok(!/0%|0\.0%/.test(r.reason), 'and does not report it as 0% conserved');

    // ---- A DIFFERENT TRANSCRIPT IS REFUSED ----------------------------------------------
    // Residue 6 of a 10-residue protein is not residue 6 of a 400-residue one. The numbers
    // would all come out, which is exactly why this has to be checked rather than trusted.
    STUB['baja/bio/conservation-for.js'] = async () => ({
        status: 'OK', length: 400,
        species_rows: [sp('mouse', 'Spag9', new Array(401).join('='))]
    });
    r = await run(mkTrack(), exon(106, 116));
    ok(!r.ok && /different transcripts/i.test(r.reason),
        'an alignment of another transcript is refused by name: ' + r.reason);

    // ---- NO READING FRAME ---------------------------------------------------------------
    STUB['baja/bio/protein/protein-of-track.js'] = async () => null;
    r = await run(mkTrack(), exon(106, 116));
    ok(!r.ok && /no reading frame/i.test(r.reason),
        'a track with no frame says that, and says what to do: ' + r.reason);

    // ---- ENSEMBL CAME BACK EMPTY --------------------------------------------------------
    STUB['baja/bio/protein/protein-of-track.js'] = async () => ({ protein: PROTEIN, codonPos: CODON_POS });
    STUB['baja/bio/conservation-for.js'] = async () => ({ status: 'ERROR', error: 'Ensembl timed out' });
    r = await run(mkTrack(), exon(106, 116));
    ok(!r.ok && /Ensembl timed out/.test(r.reason),
        'the reason Ensembl gave is passed through rather than replaced: ' + r.reason);

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
