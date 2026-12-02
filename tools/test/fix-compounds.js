// FIX ALL COMPOUNDS: THE TARGET FROM THE TRACK, THE ORDERING STRAND FROM THE TARGET.
//
//     node tools/test/fix-compounds.js
//
// A compound carries a target and a strand to order, and a dozen paths write them. They have
// not agreed: some stored the genomic site and others the mRNA, some stored the strand to
// order and others the site, and a design tiled before a variant was loaded carries the
// reference where the patient has a mutation. Every one of those looks right on screen --
// twenty plausible bases either way -- and the sequence is what gets ordered.
//
// This pass rebuilds the target from the track as it currently reads, with the variants on it
// applied, derives the ordering strand from that target and the gene's strand, respells the
// HELM, and takes the verdict again. These run it against a real stretch of SPTLC2, which is
// a minus-strand gene, so the strand rule is the one verified against Ensembl: the oligo IS
// the genomic text rather than its reverse complement.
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

const C = { A: 'T', T: 'A', C: 'G', G: 'C' };
const rc = (s) => s.split('').reverse().map((b) => C[b]).join('');

// The real plus strand around chr14:77,562,457, where the compound in the design sits.
const PLUS = 'GTGATGCATGATTCAGTTCATCACTCAGAATCAGGCAACCCTGCAACATCACAGG';
const LO = 77562440;

const mkTrack = (geneStrand, snps) => {
    const t = {
        name: 'SPTLC2_mRNA', xi: LO, xf: LO + PLUS.length, sequence: PLUS, strand: 1, chr: '14',
        annotations: [{ type: 'Exon', name: 'e1', xi: LO, xf: LO + PLUS.length, strand: geneStrand }],
        snpindels: snps || [], oligos: [],
        getSequenceRange(a, b) { return PLUS.slice(Math.floor(a) - LO, Math.floor(b) - LO); }
    };
    return t;
};
const addOligo = (t, o) => { o.track = t; t.oligos.push(o); return o; };

(async () => {
    const fix = 'baja/chem/fix-compounds.js';

    console.log('a compound whose ordering strand is the transcript is corrected');
    {
        // THE CASE FROM THIS MORNING, on the real gene: the stored strand reads as the mRNA,
        // which is the one molecule a knockdown oligo must not be.
        const t = mkTrack('-');
        const site = PLUS.slice(17, 37);                      // 20 bases of the plus strand
        const o = addOligo(t, { id: 'a', xi: LO + 17, xf: LO + 37, type: 'gapmer',
            synthesisSequence: rc(site), targetSequence: rc(site),
            structure: 'RNA1{' + site.split('').map((b, i) => (i < 5 || i >= 15 ? '[moe](' + b + ')p' : 'd(' + b + ')[sp]')).join('.') + '}$$$$' });
        const r = await load(fix, { track: [t], wake: () => { } }, { scope: 'all' });
        ok(o.targetSequence === site, 'the target is rebuilt in the reference frame: ' + o.targetSequence);
        ok(o.synthesisSequence === site, 'and the ordering strand is the genomic text on this minus gene');
        ok(o.synthesisSequence !== rc(site), 'not the transcript');
        ok(r.synthesisFixed === 1, 'counted as one ordering strand corrected: ' + r.synthesisFixed);
        ok(o.__synthesisAsWritten === rc(site), 'with what was there kept, so nothing changed silently');
        ok(r.changed.length === 1 && /->/.test(r.changed[0].synthesis || ''),
           'and named in the report: ' + JSON.stringify(r.changed[0].synthesis));
    }

    console.log('a compound already right is left alone, and said to be');
    {
        const t = mkTrack('-');
        const site = PLUS.slice(17, 37);
        const o = addOligo(t, { id: 'b', xi: LO + 17, xf: LO + 37, type: 'gapmer',
            synthesisSequence: site, targetSequence: site });
        const r = await load(fix, { track: [t], wake: () => { } }, { scope: 'all' });
        ok(r.targetFixed === 0 && r.synthesisFixed === 0, 'nothing is counted as fixed');
        ok(!o.__synthesisAsWritten, 'and nothing is recorded as having been overwritten');
        ok(r.looked === 1, 'but it was looked at: ' + r.looked);
    }

    console.log('a variant under a compound is written into its target');
    {
        // The repair the whole thing is for: a design tiled before the variant was loaded
        // carries the reference where the patient has a mutation.
        const vX = LO + 31;                                   // inside the 20-mer below
        ok(PLUS[vX - LO] === 'C', 'the fixture reads C where the variant sits');
        const t = mkTrack('-', [{ name: 'rsTEST', xi: vX, reference: 'C', alternate: 'T' }]);
        const site = PLUS.slice(17, 37);
        const o = addOligo(t, { id: 'c', xi: LO + 17, xf: LO + 37, type: 'gapmer',
            synthesisSequence: site, targetSequence: site });
        const r = await load(fix, { track: [t], wake: () => { } }, { scope: 'all' });
        const want = site.slice(0, vX - LO - 17) + 'T' + site.slice(vX - LO - 17 + 1);
        ok(o.targetSequence === want, 'the alternate allele is in the target: ' + o.targetSequence);
        ok(o.targetSequence !== site, 'which is not the reference any more');
        ok(o.synthesisSequence === want, 'and the ordering strand follows it');
        ok(r.targetFixed === 1, 'counted as a target rebuilt');
        ok((o.__variantsApplied || []).join(',') === ('C>T@' + vX),
           'with the variant named on the compound: ' + (o.__variantsApplied || []).join(','));
    }

    console.log('a variant the track cannot confirm is not applied');
    {
        // allelesInFrame compares both readings of the reference against what the track reads.
        // Neither agreeing means the record does not belong to this sequence, and writing its
        // alternate in would give a target matching NEITHER copy at the one position that
        // matters, with nothing about the sequence looking wrong afterwards.
        const vX = LO + 31;
        const t = mkTrack('-', [{ name: 'rsWRONG', xi: vX, reference: 'A', alternate: 'T' }]);
        const site = PLUS.slice(17, 37);
        const o = addOligo(t, { id: 'c2', xi: LO + 17, xf: LO + 37, type: 'gapmer',
            synthesisSequence: site, targetSequence: site });
        const r = await load(fix, { track: [t], wake: () => { } }, { scope: 'all' });
        ok(o.targetSequence === site, 'the target is left as the track reads it: ' + o.targetSequence);
        ok(r.variantsSkipped === 1, 'and the record is counted as not applied: ' + r.variantsSkipped);
        const said = Object.keys(r.reasons).join(' ');
        ok(/rsWRONG/.test(said) && /the track reads/.test(said),
           'with the disagreement named rather than guessed at: ' + said);
    }

    console.log('and the chemistry is respelled to the corrected strand');
    {
        const t = mkTrack('-');
        const site = PLUS.slice(17, 37);
        const helm = 'RNA1{' + rc(site).split('').map((b, i) => (i < 5 || i >= 15 ? '[moe](' + b + ')p' : 'd(' + b + ')[sp]')).join('.') + '}$$$$';
        const o = addOligo(t, { id: 'd', xi: LO + 17, xf: LO + 37, type: 'gapmer',
            synthesisSequence: rc(site), structure: helm });
        const r = await load(fix, { track: [t], wake: () => { } }, { scope: 'all' });
        const basesOf = (h) => [...('' + h).matchAll(/\(([ACGTU])\)/g)].map((m) => m[1]).join('');
        ok(basesOf(o.structure) === site, 'the HELM now spells the corrected strand: ' + basesOf(o.structure));
        ok(r.helmRespelled === 1, 'counted as respelled');
        ok(o.__structureAsWritten === helm, 'with the original chain kept');
        // ONLY the bases change: the geometry is positional and belongs to the molecule.
        const sugars = (h) => [...('' + h).matchAll(/(\[moe\]|d)\(/g)].map((m) => m[1]).join(',');
        ok(sugars(o.structure) === sugars(helm), 'and every sugar is left where it was');
    }
    {
        // A chain of another length describes a different molecule and this cannot tell which.
        const t = mkTrack('-');
        const site = PLUS.slice(17, 37);
        const o = addOligo(t, { id: 'e', xi: LO + 17, xf: LO + 37, type: 'gapmer',
            synthesisSequence: rc(site), structure: 'RNA1{d(A)p.d(C)p.d(G)}$$$$' });
        const r = await load(fix, { track: [t], wake: () => { } }, { scope: 'all' });
        ok(o.structure === 'RNA1{d(A)p.d(C)p.d(G)}$$$$', 'a three-base chain is left alone');
        ok(o.__synthesisStructureStale === true && r.helmStale === 1, 'and flagged instead of rewritten');
    }

    console.log('a duplex is left entirely alone');
    {
        const t = mkTrack('-');
        const o = addOligo(t, { id: 'f', xi: LO + 17, xf: LO + 37, type: 'siRNA',
            sense: 'ACGUACGUACGUACGUACGU', antisense: 'ACGUACGUACGUACGUACGU',
            synthesisSequence: 'ACGTACGTACGTACGTACGT' });
        const r = await load(fix, { track: [t], wake: () => { } }, { scope: 'all' });
        ok(o.synthesisSequence === 'ACGTACGTACGTACGTACGT', 'its strands are its own');
        ok(r.duplex === 1 && r.synthesisFixed === 0, 'and it is counted as left alone');
    }

    console.log('what it cannot read it leaves, and says why');
    {
        const t = mkTrack('-');
        addOligo(t, { id: 'g', xi: LO + PLUS.length - 4, xf: LO + PLUS.length + 16, type: 'gapmer',
            synthesisSequence: 'ACGTACGTACGTACGTACGT' });
        addOligo(t, { id: 'h', xi: LO + 17, xf: LO + 37, type: 'gapmer' });
        const r = await load(fix, { track: [t], wake: () => { } }, { scope: 'all' });
        ok(r.unread === 2, 'both are counted as unread: ' + r.unread);
        ok(Object.keys(r.reasons).length >= 1, 'with a reason for each: ' + JSON.stringify(r.reasons));
        ok(r.targetFixed === 0, 'and nothing was written to them');
    }

    console.log('a plus-strand gene gets the other direction');
    {
        const t = mkTrack('+');
        const site = PLUS.slice(17, 37);
        const o = addOligo(t, { id: 'i', xi: LO + 17, xf: LO + 37, type: 'gapmer',
            synthesisSequence: site, targetSequence: site });
        await load(fix, { track: [t], wake: () => { } }, { scope: 'all' });
        ok(o.targetSequence === site, 'the target is still the genomic text');
        ok(o.synthesisSequence === rc(site), 'and the oligo is its reverse complement: ' + o.synthesisSequence);
    }

    console.log('the selection narrows it when there is one');
    {
        const t = mkTrack('-');
        const site = PLUS.slice(17, 37);
        const a = addOligo(t, { id: 'j', xi: LO + 17, xf: LO + 37, type: 'gapmer', synthesisSequence: rc(site) });
        const b = addOligo(t, { id: 'k', xi: LO + 17, xf: LO + 37, type: 'gapmer', synthesisSequence: rc(site) });
        const g = { track: [t], wake: () => { }, __lassoSelection: [{ kind: 'oligo', ref: a }] };
        const r = await load(fix, g, {});
        ok(r.looked === 1, 'only the selected one is looked at: ' + r.looked);
        ok(a.synthesisSequence === site && b.synthesisSequence === rc(site), 'and only it is changed');
        const r2 = await load(fix, g, { scope: 'all' });
        ok(r2.looked === 2 && b.synthesisSequence === site, 'scope all overrides the selection');
    }

    // ---- THE CAPABILITY ----------------------------------------------------------------
    const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    console.log('and the prompt can ask for it');
    ok(/name: 'fix_compounds'/.test(cap), 'the catalogue carries it');
    const entry = cap.slice(cap.indexOf("name: 'fix_compounds'"), cap.indexOf("name: 'export_compounds'"));
    for (const phrase of ['fix all compounds', 'update the synthesis sequences', 'reapply the variants',
                          'make the oligos match', 'the sequences are wrong']) {
        ok(entry.indexOf(phrase) >= 0, 'the summary names "' + phrase + '"');
    }
    ok(/exec\('baja\/chem\/fix-compounds\.js', graph, a\)/.test(entry), 'and runs the pass');
    ok(/changed nothing/.test(entry), 'with a different sentence for having changed nothing');
    ok(/r\.targetFixed/.test(entry) && /r\.synthesisFixed/.test(entry),
       'reporting the counts the pass took off the compounds afterwards');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
