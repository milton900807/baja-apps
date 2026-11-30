// THE SPELLING THE SAVED FILES ACTUALLY HOLD.
//
//     node tools/test/saved-chain-spelling.js
//
// A compound's chain on the server is written "[moe](T)[sp]" -- monomer name in brackets,
// linkage in brackets -- not "moe(T)sp" the way the chemistry templates write it. Both
// readers in this application matched the bare form only, so a linkage written "[sp]" was
// read as NO LINKAGE AT ALL.
//
// That is not a formatting difference. A fully phosphorothioated gapmer came out of the IDT
// export with no stars anywhere: a valid order for the same bases with twenty
// phosphodiester bonds, which would be synthesised, shipped, and degraded in serum before it
// reached anything. Nothing about the file would have looked wrong.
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

// Verbatim from a download of a real design: a 5-8-5 MOE gapmer on SPTLC2, every linkage a
// phosphorothioate.
const SAVED = 'RNA1{[moe](T)[sp].[moe](C)[sp].[moe](T)[sp].[moe](T)[sp].[moe](A)[sp].d(A)[sp].'
    + 'd(G)[sp].d(G)[sp].d(A)[sp].d(A)[sp].d(G)[sp].d(A)[sp].d(T)[sp].[moe](A)[sp].[moe](T)[sp].'
    + '[moe](C)[sp].[moe](A)[sp].[moe](T)}$$$$';
// The same molecule in the template spelling, which both readers already handled.
const TEMPLATE = SAVED.replace(/\[moe\]/g, 'moe').replace(/\[sp\]/g, 'sp');
const ORDER = 'TCTTAAGGAAGATATCAT';

(async () => {
    // ---- THE RESIDUE READER --------------------------------------------------------------
    const R = await load('baja/chem/chain-residues.js', { structure: SAVED }, {});
    ok(R.ok && !R.problems.length, 'the saved spelling is read: ' + JSON.stringify(R.problems));
    ok(R.units.length === 18, 'all eighteen residues: ' + R.units.length);
    ok(R.units.filter((u) => u.sugar === 'moe').length === 10,
        'ten MOE, five each wing: ' + R.units.filter((u) => u.sugar === 'moe').length);
    // 18 residues, 17 bonds between them, every one of them a phosphorothioate.
    ok(R.units.filter((u) => u.ps_after).length === 17,
        'and SEVENTEEN phosphorothioates, not nought: ' + R.units.filter((u) => u.ps_after).length);

    // ---- THE TWO SPELLINGS ARE THE SAME MOLECULE --------------------------------------------
    const T = await load('baja/chem/chain-residues.js', { structure: TEMPLATE }, {});
    ok(JSON.stringify(R.units) === JSON.stringify(T.units),
        'the bracketed and bare spellings read identically, which is what they are');

    // ---- AND THE ORDER CARRIES THE BACKBONE -------------------------------------------------
    const c = { name: 'SPTLC2-aso', synthesisSequence: ORDER, structure: SAVED };
    const idt = await load('baja/chem/export-idt.js', [c], {});
    ok(idt.rows.length === 1, 'the IDT export writes it: ' + JSON.stringify(idt.skipped));
    ok((idt.rows[0].idt.match(/\*/g) || []).length === 17,
        'with every phosphorothioate in the code: '
        + (idt.rows[0].idt.match(/\*/g) || []).length + ' stars');
    const bare = await load('baja/chem/export-idt.js',
        [{ name: 'x', synthesisSequence: ORDER, structure: TEMPLATE }], {});
    ok(bare.rows[0].idt === idt.rows[0].idt,
        'and the two spellings give the same order, which they must');

    const syn = await load('baja/chem/export-synoligo.js', [c], {});
    ok(syn.rows.length === 1 && (syn.rows[0].notation.match(/\*/g) || []).length === 17,
        'the SynOligo notation too: ' + (syn.rows.length
            ? (syn.rows[0].notation.match(/\*/g) || []).length + ' stars'
            : JSON.stringify(syn.skipped)));

    // ---- A PHOSPHODIESTER CHAIN IS STILL WRITTEN WITHOUT STARS --------------------------------
    // The guard must not become "every linkage is a phosphorothioate", which would be the
    // same failure pointing the other way.
    const pe = await load('baja/chem/export-idt.js', [{ name: 'pe', synthesisSequence: 'ACG',
        structure: 'RNA1{[moe](A)[p].d(C)[p].[moe](G)}$$$$' }], {});
    ok(pe.rows.length === 1 && pe.rows[0].idt.indexOf('*') < 0,
        'a [p] backbone has no stars: ' + (pe.rows[0] || pe.skipped[0]).idt);

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
