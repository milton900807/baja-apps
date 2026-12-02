// THE STRAND THAT GETS MADE MUST BE THE ANTISENSE.
//
//     node tools/test/synthesis-is-antisense.js
//
// A single-stranded ASO is the REVERSE COMPLEMENT of the site it binds. A real compound off
// the canvas had the target in synthesisSequence instead:
//
//     synthesisSequence   ATGATTCAGTTTATCACTCA     <- the target site, verbatim
//     the molecule        TGAGTGATAAACTGAATCAT     <- what must actually be made
//
// and the HELM in `structure` spelled the same target bases, so the chemistry string agreed
// with the wrong strand too. That is the molecule that must never be synthesised, and on
// screen it is indistinguishable from the right one: twenty plausible bases either way.
//
// track.js corrects it on every oligo paint, which is where every compound passes. What this
// pins down is that the correction is decided by MEASUREMENT rather than by the field's name --
// the field means the target in some paths and the antisense in others -- that it is cached
// rather than redone per frame, that it never touches a duplex, and that nothing is changed
// silently: the original is kept and the chemistry is flagged as no longer matching.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };
// track.js is a statement body that needs most of the editor to load, so the method under
// test is lifted out of it by source and compiled on its own. It takes only its argument and
// touches no other state, which is what makes that safe -- and it means these assertions run
// against the REAL text in track.js rather than a copy that could drift from it.
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const src = fs.readFileSync(p, 'utf8');
    const f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const trackSrc = fs.readFileSync('baja/bio/track.js', 'utf8');
const lift = (name) => {
    const at = trackSrc.indexOf('\n    ' + name + '(o) {');
    if (at < 0) return null;
    // Matched to the method's own closing indent rather than by counting braces: the body
    // contains braces inside string literals and regexes, and a counter walks straight past
    // the end on those.
    const i = trackSrc.indexOf('{', at);
    const close = trackSrc.indexOf('\n    }\n', i);
    if (i < 0 || close < 0) return null;
    return new Function('o', trackSrc.slice(i + 1, close));
};

const C = { A: 'T', C: 'G', G: 'C', T: 'A' };
const rc = (s) => s.split('').reverse().map((c) => C[c] || c).join('');

// The real compound, field for field.
const XI = 77562457, XF = 77562477;
const TARGET = 'ATGATTCAGTTTATCACTCA';          // the mutant target read it carries
const SITE = 'ATGATTCAGTTCATCACTCAGA';          // what the track reads there (22, as stashed)
const HELM = 'RNA1{[moe](A)[sp].[moe](T)p.[moe](G)p.[moe](A)p.[moe](T)p.d(T)[sp].d(C)[sp]'
    + '.d(A)[sp].d(G)[sp].d(T)[sp].d(T)[sp].d(T)[sp].d(A)[sp].d(T)[sp].d(C)[sp].[moe](A)p'
    + '.[moe](C)p.[moe](T)[sp].[moe](C)[sp].[moe](A)}$$$$';

(async () => {
    const run = lift('__ensureAntisense');
    ok(typeof run === 'function', 'track.js carries the check and it lifts out cleanly');

    // ---- THE REAL COMPOUND --------------------------------------------------------------
    const o = {
        name: TARGET, id: 'mwk3zjere85aq8', xi: XI, xf: XF, strand: -1, type: 'gapmer',
        sequence: TARGET, synthesisSequence: TARGET, structure: HELM, __genomicSite: SITE
    };
    run(o);
    ok(o.synthesisSequence === rc(TARGET),
       'the target in synthesisSequence is replaced by the antisense: ' + o.synthesisSequence);
    ok(o.synthesisSequence === 'TGAGTGATAAACTGAATCAT', 'which is the molecule to make');
    ok(o.__synthesisAsWritten === TARGET,
       'and what was written is kept, so nothing is changed silently: ' + o.__synthesisAsWritten);
    ok(o.__synthesisFlipped === true, 'with the correction flagged');
    // AND THE HELM IS RESPELLED TO MATCH, so the chemistry string and the sequence never
    // describe two different molecules.
    const basesOf = (h) => [...('' + h).matchAll(/\(([ACGTU])\)/g)].map((m) => m[1]).join('');
    ok(basesOf(o.structure) === rc(TARGET),
       'the HELM now spells the corrected strand: ' + basesOf(o.structure));
    ok(o.__synthesisStructureRespelled === true, 'and says it was respelled');
    ok(o.__structureAsWritten === HELM, 'with the original chain kept');
    // ONLY the bases change. The gapmer geometry is positional -- five MOE wings, a ten-base
    // DNA gap, five more -- and that layout belongs to the molecule's positions, not its
    // bases. Rewriting the sugars and linkages would be inventing chemistry.
    const sugarsOf = (h) => [...('' + h).matchAll(/(\[moe\]|d)\(/g)].map((m) => m[1]).join(',');
    const linksOf = (h) => [...('' + h).matchAll(/\)(\[sp\]|p)/g)].map((m) => m[1]).join(',');
    ok(sugarsOf(o.structure) === sugarsOf(HELM),
       'every sugar is left exactly where the designer put it');
    ok(linksOf(o.structure) === linksOf(HELM), 'and every linkage too');
    ok(/^RNA1\{/.test(o.structure) && /\}\$\$\$\$$/.test(o.structure),
       'and the chain is still a well-formed HELM: ' + o.structure.slice(0, 24) + ' ... '
       + o.structure.slice(-10));
    ok(!o.__synthesisStructureStale,
       'so the chemistry is no longer flagged as out of step, because it is not');

    // A CHAIN OF ANOTHER LENGTH IS NOT REWRITTEN. It is describing a different molecule and
    // this cannot tell which, so the disagreement is flagged instead of papered over.
    {
        const shortChain = {
            type: 'gapmer', xi: XI, xf: XF, synthesisSequence: TARGET, __genomicSite: SITE,
            structure: 'RNA1{d(A)p.d(C)p.d(G)}$$$$'
        };
        run(shortChain);
        ok(shortChain.synthesisSequence === rc(TARGET), 'the strand is still corrected');
        ok(shortChain.structure === 'RNA1{d(A)p.d(C)p.d(G)}$$$$',
           'but a 3-base chain against a 20-base strand is left alone: ' + shortChain.structure);
        ok(shortChain.__synthesisStructureStale === true, 'and flagged as out of step instead');
        ok(!shortChain.__synthesisStructureRespelled, 'and not claimed as respelled');
    }

    // ---- ALREADY THE ANTISENSE: LEFT ALONE -------------------------------------------------
    // The thing that must not happen twice. Flipping an already-correct strand would hand back
    // the target, which is the failure this exists to stop, in reverse.
    const good = {
        type: 'gapmer', xi: XI, xf: XF, synthesisSequence: rc(TARGET), __genomicSite: SITE
    };
    run(good);
    ok(good.synthesisSequence === rc(TARGET), 'an antisense strand is left exactly as it is');
    ok(!good.__synthesisFlipped, 'and not flagged as corrected');
    // Twice is the same as once.
    run(o); run(o);
    ok(o.synthesisSequence === rc(TARGET), 'and running again does not flip it back: ' + o.synthesisSequence);

    // ---- DECIDED BY MEASUREMENT, NOT BY THE FIELD NAME ---------------------------------------
    // One base off the site is still the target: an allele-selective target differs from the
    // reference by about one base while its reverse complement differs by about twenty, so the
    // two readings are never close and no allele frame is needed to tell them apart.
    const off1 = {
        type: 'gapmer', xi: XI, xf: XF, synthesisSequence: SITE.slice(0, 20), __genomicSite: SITE
    };
    run(off1);
    ok(off1.synthesisSequence === rc(SITE.slice(0, 20)),
       'a target matching the reference exactly is flipped too: ' + off1.synthesisSequence);

    // ---- A DUPLEX IS NOT TOUCHED ---------------------------------------------------------------
    for (const d of [{ type: 'sirna' }, { type: 'gapmer', sense: 'ACGUACGUACGUACGUACGU' },
                     { type: 'gapmer', duplex: 'x' }]) {
        const dup = Object.assign({ xi: XI, xf: XF, synthesisSequence: TARGET, __genomicSite: SITE }, d);
        run(dup);
        ok(dup.synthesisSequence === TARGET,
           'a double-stranded compound keeps its strands in sense/antisense and is left alone: '
           + JSON.stringify(d));
    }

    // ---- NOTHING TO MEASURE AGAINST IS NOTHING TO CHANGE ---------------------------------------
    const noSite = { type: 'gapmer', xi: XI, xf: XF, synthesisSequence: TARGET };
    run(noSite);
    ok(noSite.synthesisSequence === TARGET && !noSite.__synthesisFlipped,
       'with no track sequence stashed, the strand is left alone rather than guessed at');
    const empty = { type: 'gapmer', xi: XI, xf: XF, __genomicSite: SITE };
    run(empty);
    ok(!empty.synthesisSequence, 'and a compound with no synthesis sequence is not given one');

    // A compound that matches neither reading is not this site; nothing is inferred.
    const foreign = {
        type: 'gapmer', xi: XI, xf: XF, synthesisSequence: 'ACACACACACACACACACAC', __genomicSite: SITE
    };
    run(foreign);
    ok(!foreign.__synthesisFlipped, 'a strand that is neither reading of the site is left as it is');

    // ---- AND THE ORDER THAT GOES TO THE VENDOR ---------------------------------------------------
    // The whole point. export-idt.js already respells the chain from the ordering strand that
    // compound-sequences.js works out -- but that derived rc(target) unconditionally, and with
    // no stored targetSequence the target is read off the TRACK, which carries the REFERENCE
    // allele. So the IDT code ordered the reverse complement of the wild-type copy: one base
    // from the molecule wanted, and that base is the one the design exists to discriminate.
    {
        const track = {
            name: 'SPTLC2', xi: XI, strand: -1, sequence: SITE.split(''),
            getSequenceRange(a, b) {
                let out = '';
                for (let i = Math.floor(a) - this.xi; i < Math.floor(b) - this.xi; i++) {
                    if (this.sequence[i]) out += this.sequence[i];
                }
                return out;
            }
        };
        const mk = (synth) => ({
            name: TARGET, id: 'mwk3zjere85aq8', xi: XI, xf: XF, strand: -1, type: 'gapmer',
            sequence: TARGET, synthesisSequence: synth, structure: HELM
        });

        // A compound still carrying the TARGET in the field: nothing better is known, so the
        // derived strand is used, as before.
        const before = await load('baja/chem/export-idt.js', [{ oligo: mk(TARGET), track: track }], {});
        ok(before.rows.length === 1, 'the target-carrying compound still exports');
        ok(before.rows[0].sequence === rc(SITE.slice(0, 20)),
           'as the reverse complement of the site, which is all it can be: ' + before.rows[0].sequence);

        // A compound whose field has been corrected on paint: the stored strand reads as an
        // antisense of this site, so it is trusted over a target that may be the wrong allele.
        const after = await load('baja/chem/export-idt.js',
            [{ oligo: mk(rc(TARGET)), track: track }], {});
        ok(after.rows.length === 1, 'the corrected compound exports');
        ok(after.rows[0].sequence === rc(TARGET),
           'and the ORDER is the molecule that was wanted: ' + after.rows[0].sequence);
        ok(after.rows[0].sequence !== rc(SITE.slice(0, 20)),
           'not the reverse complement of the wild-type copy, which is what it used to be');
        // And the code itself carries that base, not the other one.
        ok(/G\*A\*T\*A\*A\*A\*C/.test(after.rows[0].idt),
           'the IDT code spells it through the gap: ' + after.rows[0].idt.slice(40, 70));
        ok(!/G\*A\*T\*G\*A\*A\*C/.test(after.rows[0].idt),
           'and no longer spells the wild-type base there');
    }

    // ---- AND IT RUNS ON EVERY PAINT ---------------------------------------------------------------
    const src = fs.readFileSync('baja/bio/track.js', 'utf8');
    ok((src.match(/__ensureAntisense\(o\)/g) || []).length >= 2,
       'called from both paint paths, since compounds go through draw at one zoom and '
       + 'drawDetail at another: ' + (src.match(/__ensureAntisense\(o\)/g) || []).length);
    ok(/__antisenseKey/.test(src),
       'and cached on what was measured, so a paint path does not redo it every frame');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
