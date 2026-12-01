// MERGE A VARIANT WITH ITS DUPLICATE, FROM THE MARKER ITSELF.
//
//     node tools/test/merge-duplicate-variant.js
//
// Loading ClinVar over a track that already carries it leaves two lollipops on one base: two
// cards saying the same thing and every count inflated. There was nothing to do about it from
// the marker -- the bulk de-duplicator is in the Data menu and acts on the whole canvas, which is
// a lot to reach for when the duplicate is the one under the pointer.
//
// WHAT THIS PINS.
//
//   THE SAME CHANGE, NOT THE SAME PLACE. Position, kind, reference and alternate all have to
//   match. c.943G>A and c.943G>C sit on the same base and are NOT the same mutation; merging
//   them would throw one away.
//
//   WHAT THE DROPPED COPIES KNOW IS CARRIED ACROSS. Keeping the richest copy was most of the way
//   there, and the module said de-duplicating never costs an annotation -- but it did: two copies
//   of one change are rarely rich in the same places. A ClinVar record has the clinical call and
//   the condition; a change somebody described by hand has their words in its comment. Keeping
//   the ClinVar copy threw away the note.
//
//   ONLY INTO BLANKS. Nothing already on the keeper is overwritten, so a field the two copies
//   disagree about keeps the keeper's value. The alternative is choosing between two sources on a
//   field where they conflict, which is a judgement nothing here can make and which would
//   silently rewrite a clinical call.
//
//   AND ONLY THE SET THE CALLER ASKED ABOUT. Running the whole canvas from a menu item on one
//   marker would take away variants somebody did not ask about and was not looking at.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

// lib/core.js reads window as it loads; nothing here touches the DOM beyond that.
global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const AF = Object.getPrototypeOf(async function () { }).constructor;
const core = fs.readFileSync('lib/core.js', 'utf8');
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const said = [];
const graph = { setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m),
    wake() { }, rescale() { }, pushOntoHistory() { } };

let uid = 0;
const snp = (xi, ref, alt, extra) => Object.assign({
    xi: xi, xf: xi, type: 'snp', reference: ref, alternate: alt, uid: ++uid
}, extra || {});
const mkTrack = (snps) => ({
    name: 'SPTLC2', snpindels: snps,
    removesnp(s) { const i = this.snpindels.indexOf(s); if (i < 0) return false; this.snpindels.splice(i, 1); return true; }
});
const run = (t, opts) => load('baja/bio/variants/remove-duplicate-variants.js', graph, [t], opts || {});

(async () => {
    // ---- what the dropped copy knows is carried across ------------------------------------
    {
        // One from ClinVar: the clinical call and the condition, no words from anybody.
        const fromDb = snp(4120, 'C', 'T', {
            name: 'rs752351930', clinsig: 'Pathogenic', clindn: 'Hereditary sensory neuropathy',
            annotations: ['GENEINFO=SPTLC2', 'CLNSIG=Pathogenic']
        });
        // One described by hand: the note, and nothing a database would have given it.
        const byHand = snp(4120, 'C', 'T', {
            name: 'SPTLC2 p.Cys133Trp', source: 'Described',
            comment: 'the one Tucker flagged on the call',
            structure: 'p.Cys133Trp  c.399C>T',
            annotations: ['GENEINFO=SPTLC2', 'DESCRIBEDBY=jeff']
        });
        const t = mkTrack([fromDb, byHand]);
        said.length = 0;
        const r = await run(t, { by: 'nucleotide', only: fromDb, quiet: true });

        ok(r.ok && r.removed === 1, 'one copy goes: ' + r.removed);
        ok(t.snpindels.length === 1, 'and one is left');
        const kept = t.snpindels[0];
        ok(kept === fromDb, 'the copy that knew the most is the one kept');
        // THE POINT OF MERGING RATHER THAN REMOVING.
        ok(kept.comment === 'the one Tucker flagged on the call',
            'and it now carries the note the other copy had: ' + JSON.stringify(kept.comment));
        ok(kept.structure === 'p.Cys133Trp  c.399C>T', 'and its structure');
        ok(r.filled > 0, 'the result counts what was carried across: ' + r.filled);

        // ONLY INTO BLANKS. The keeper's own clinical call is untouched.
        ok(kept.clinsig === 'Pathogenic', 'nothing already set is overwritten');
        ok(kept.name === 'rs752351930',
            'including the name, so the richer copy still decides every field it has');
        // The annotation bag is the one field where both contribute, merged by field name.
        ok(kept.annotations.indexOf('DESCRIBEDBY=jeff') >= 0,
            'annotations the other copy had are added: ' + kept.annotations.join(', '));
        ok(kept.annotations.filter((a) => /^GENEINFO=/.test(a)).length === 1,
            'and one both set appears once, with the keeper’s value');
        ok(kept.annotations.indexOf('CLNSIG=Pathogenic') >= 0, 'while its own are kept');
        ok(said.length === 0, 'quiet means the caller does the talking');
    }

    // ---- a conflicting field keeps the keeper's value -------------------------------------
    {
        const a = snp(500, 'G', 'A', { clinsig: 'Pathogenic', clindn: 'X', name: 'rs1' });
        const b = snp(500, 'G', 'A', { clinsig: 'Benign', name: 'rs1-other' });
        const t = mkTrack([a, b]);
        const r = await run(t, { by: 'nucleotide', only: a, quiet: true });
        ok(r.removed === 1 && t.snpindels[0] === a, 'the richer copy is kept');
        ok(t.snpindels[0].clinsig === 'Pathogenic',
            'a field the two disagree about is NOT taken from the copy being dropped: '
            + t.snpindels[0].clinsig);
    }

    // ---- the same place is not the same change --------------------------------------------
    {
        const a = snp(943, 'G', 'A'), b = snp(943, 'G', 'C');
        const t = mkTrack([a, b]);
        const r = await run(t, { by: 'nucleotide', only: a, quiet: true });
        ok(r.removed === 0 && t.snpindels.length === 2,
            'two different changes at one base are two variants and both stay');
    }

    // ---- only the set asked about -----------------------------------------------------------
    {
        const a1 = snp(100, 'A', 'G'), a2 = snp(100, 'A', 'G');
        const b1 = snp(900, 'T', 'C'), b2 = snp(900, 'T', 'C');
        const t = mkTrack([a1, a2, b1, b2]);
        const r = await run(t, { by: 'nucleotide', only: a1, quiet: true });
        ok(r.removed === 1, 'only one copy goes: ' + r.removed);
        ok(t.snpindels.indexOf(b1) >= 0 && t.snpindels.indexOf(b2) >= 0,
            'the duplicate pair somebody was NOT looking at is left alone');
        // Without `only`, the whole canvas is still swept, which is what the Data menu wants.
        const r2 = await run(t, { by: 'nucleotide', quiet: true });
        ok(r2.removed === 1 && t.snpindels.length === 2,
            'and the bulk path is unchanged: ' + r2.removed);
    }

    // ---- an indel span is part of the change ------------------------------------------------
    {
        const a = Object.assign(snp(70, 'ACG', ''), { type: 'del', xf: 73 });
        const b = Object.assign(snp(70, 'ACGT', ''), { type: 'del', xf: 74 });
        const t = mkTrack([a, b]);
        const r = await run(t, { by: 'nucleotide', only: a, quiet: true });
        ok(r.removed === 0,
            'a 3 bp and a 4 bp deletion at the same base are two deletions');
    }

    // ---- the menu item --------------------------------------------------------------------
    const menu = fs.readFileSync('baja/manchester/menu/snp-menu.js', 'utf8');
    const mc = codeOf(menu);
    ok(/label: 'Merge with duplicate'/.test(mc), 'the marker offers it');
    ok(/if \(twins\.length\) \{/.test(mc),
        'only when there really is one: an item that is always there and usually does nothing '
        + 'teaches people to ignore it');
    ok(/const sigOf = \(sn\) =>/.test(mc) && /dnaOf\(sn\.reference\)/.test(mc),
        'matched on the same signature the de-duplicator uses, not on position alone');
    ok(/only: snp, quiet: true/.test(mc),
        'scoped to this variant, and quiet so one message is shown rather than two fighting');
    ok(/Nothing was merged: the other copies are no/.test(menu),
        'a merge that removed nothing says so, like the delete beside it');
    ok(/exec\('baja\/lib\/confirm\.js'/.test(mc.split("label: 'Merge with duplicate'")[1] || ''),
        'and it asks first, since it takes things off the canvas');
    ok(/Could not open the confirmation/.test(
        (mc.split("label: 'Merge with duplicate'")[1] || '').slice(0, 3000)),
        'with no silent merge when the confirmation cannot be shown');

    console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
    process.exit(fails ? 1 : 0);
})();
