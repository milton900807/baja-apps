// FILTER COMPOUNDS BY CHEMISTRY, AND SAY WHY EACH RULE IS THERE.
//
//     node tools/test/chemistry-rules.js
//
// The rules come from The Chemistry of RNA Therapeutics, and the numbers in them are somebody's
// published position rather than this codebase's opinion: a gapmer is 16 to 20 nt with a
// central DNA gap of 8 to 10, 40 to 60 percent GC, 55 to 65 C, predominantly phosphorothioate,
// avoiding CpG, long G runs and self-complementarity; an siRNA is 21 to 23 nt at 30 to 50
// percent GC with A or U at guide position 1 and a seed free of long GC stretches.
//
// WHICH IS WHY THE REASON TRAVELS WITH THE VERDICT. These rules REMOVE compounds from a design.
// A person looking at forty candidates that became twelve has to be able to see which rule did
// it and why that rule exists, and a reason that lives in a comment is a reason they will never
// read.
//
// AND WHY "COULD NOT BE JUDGED" IS ITS OWN ANSWER. A Tm rule with no chemistry-aware Tm, or a
// gap rule on a compound carrying no chemistry string, has no verdict. Counting those as passes
// is how a panel comes to report a design as clean when half of it was never checked.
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

// The real compound off the SPTLC2 canvas: a 5-10-5 2'-MOE gapmer, field for field.
const HELM = 'RNA1{[moe](A)[sp].[moe](T)p.[moe](G)p.[moe](A)p.[moe](T)p.d(T)[sp].d(C)[sp]'
    + '.d(A)[sp].d(G)[sp].d(T)[sp].d(T)[sp].d(T)[sp].d(A)[sp].d(T)[sp].d(C)[sp].[moe](A)p'
    + '.[moe](C)p.[moe](T)[sp].[moe](C)[sp].[moe](A)}$$$$';
const GAPMER = { name: 'real', type: 'gapmer', structure: HELM, synthesisSequence: 'ATGATTCAGTTTATCACTCA' };

(async () => {
    const CHEM = await load('baja/chem/chemistry-of.js');
    const RULES = await load('baja/chem/chemistry-rules.js');
    const F = await load('baja/bio/compound-filter.js');

    console.log('the chemistry is read off the HELM');
    {
        const c = CHEM.of(GAPMER);
        ok(c.length === 20, 'twenty residues: ' + c.length);
        ok(c.sugars["2'-MOE"] === 10 && c.sugars.DNA === 10, 'ten MOE and ten DNA: ' + JSON.stringify(c.sugars));
        // THE GAP IS MEASURED, not taken from a template name that may have been edited since.
        ok(c.gap && c.gap.length === 10 && c.gap.start === 5, 'a ten-base DNA gap at residue 5');
        ok(c.wings.left === 5 && c.wings.right === 5, 'five MOE either side: the 5-10-5');
        ok(c.wings.chemistry.join() === "2'-MOE", 'and the wings are reported as MOE');
        // Over the linkages there ARE: a 20mer has 19, and counting 20 reports a fully
        // thioated oligo as 95 percent.
        ok(c.ps + c.po === 19, 'nineteen linkages across twenty residues: ' + (c.ps + c.po));
        ok(Math.round(c.psFraction * 100) === 68, '68 percent phosphorothioate');
        ok(c.problems.length === 0, 'and nothing it could not read');
    }

    console.log('a sugar it does not know is named, not folded into DNA');
    {
        // These get ordered. A 2'-F read as DNA is a different drug.
        const c = CHEM.of({ structure: 'RNA1{[zz9](A)p.d(C)p.d(G)}$$$$' });
        ok(c.sugars.zz9 === 1, 'the unknown token is counted under its own name');
        ok(/unknown sugar/.test(c.problems.join(' ')), 'and reported: ' + c.problems[0]);
        ok(!c.sugars.DNA || c.sugars.DNA === 2, 'the DNA residues are still just the DNA ones');
    }

    console.log('the rules judge it, and the reasons come with them');
    {
        const v = RULES.check(GAPMER);
        ok(v.modality === 'gapmer', 'it reads as a gapmer, from its own gap');
        ok(v.passed.indexOf('dna_gap_8_to_10') >= 0, 'the 8-to-10 gap rule passes');
        ok(v.passed.indexOf('mostly_ps') >= 0, 'and predominantly phosphorothioate');
        ok(v.passed.indexOf('gapmer_length') >= 0, 'and 16 to 20 nt');
        ok(v.passed.indexOf('no_cpg') >= 0 && v.passed.indexOf('no_long_g_run') >= 0,
           'no CpG and no long G run');
        // THE REAL COMPOUND FAILS THIS ONE, at 30 percent.
        ok(v.broken.indexOf('gapmer_gc_40_60') >= 0, 'and it breaks the 40-to-60 GC rule');
        ok(Math.round(RULES.gcOf(RULES.seqOf(GAPMER))) === 30, 'which it does at 30 percent GC');
        // AND THIS ONE IS NOT JUDGED AT ALL.
        ok(v.unknown.indexOf('gapmer_tm_55_65') >= 0,
           'the Tm rule is not judged without a chemistry-aware Tm');
        ok(v.broken.indexOf('gapmer_tm_55_65') < 0, 'rather than failed on an estimate');
        for (const k of v.passed.concat(v.broken)) {
            const r = RULES.byKey(k);
            ok(!!(r && r.why && r.why.length > 40 && r.source),
               k + ' carries its reason and its source: ' + (r && r.source));
        }
    }
    {
        // A nearest-neighbour estimate describes an UNMODIFIED duplex, and these rules are
        // written about oligos whose modified wings exist to raise affinity. Estimating one as
        // unmodified under-reports its Tm and fails good compounds for being too cold.
        ok(RULES.tmOf(GAPMER) === null, 'no Tm of its own');
        ok(Math.round(RULES.tmEstimate(RULES.seqOf(GAPMER))) === 44,
           'the estimate is 44, far under the 55 the rule asks for');
        const withTm = Object.assign({}, GAPMER, { tm: 61 });
        ok(RULES.check(withTm).passed.indexOf('gapmer_tm_55_65') >= 0,
           'and with a computed Tm of 61 the rule passes');
    }

    console.log('an siRNA is judged by the siRNA numbers, not the gapmer ones');
    {
        // Applying 40-to-60 GC to an siRNA would fail perfectly good compounds for breaking a
        // rule written about something else.
        const si = { type: 'sirna', sense: 'x', synthesisSequence: 'ATTCAGTTTATCACTCAGAAT' };
        const v = RULES.check(si);
        ok(v.modality === 'sirna', 'it reads as an siRNA');
        ok(v.passed.indexOf('sirna_21_23') >= 0, '21 nt passes the length rule');
        ok(v.passed.indexOf('guide_starts_au') >= 0, 'and A at guide position 1');
        ok(v.passed.concat(v.broken).indexOf('gapmer_gc_40_60') < 0,
           'and the gapmer GC rule is never applied to it');
        ok(v.passed.concat(v.broken).indexOf('sirna_gc_30_50') >= 0, 'its own GC rule is');
        const g = { type: 'sirna', sense: 'x', synthesisSequence: 'GTTCAGTTTATCACTCAGAAT' };
        ok(RULES.check(g).broken.indexOf('guide_starts_au') >= 0,
           'a guide starting G breaks the asymmetry rule');
    }

    console.log('the filter selects on all of it');
    {
        const noChem = { type: 'gapmer', synthesisSequence: 'ATGGGGCAGTTTATCACTCA' };
        const rows = [{ o: GAPMER, t: {} }, { o: noChem, t: {} }];
        ok(F.match(rows, { chemistry: "2'-MOE" }).length === 1, 'by sugar');
        for (const spelling of ['moe', 'MOE', '2-MOE', "2'-MOE"]) {
            ok(F.match(rows, { chemistry: spelling }).length === 1, 'written as "' + spelling + '"');
        }
        ok(F.match(rows, { chemistry: 'LNA' }).length === 0, 'and a sugar none of them carries');
        ok(F.match(rows, { has_gap: true }).length === 1, 'by having a DNA gap');
        ok(F.match(rows, { gap_min: 8, gap_max: 10 }).length === 1, 'by the length of it');
        ok(F.match(rows, { ps_min: 50 }).length === 1, 'by the phosphorothioate percentage');
        ok(F.match(rows, { backbone: 'mixed' }).length === 1, 'by the backbone');
        ok(F.match(rows, { breaks_rule: 'gapmer_gc_40_60' }).length === 1, 'by a named rule it breaks');
        ok(F.match(rows, { passes_rule: 'dna_gap_8_to_10' }).length === 1, 'or one it passes');
        ok(F.match(rows, { breaks_any_rule: true }).length === 2, 'or by breaking anything at all');
        // A COMPOUND WITH NO CHEMISTRY IS IN NEITHER SET. Not quietly kept and not quietly
        // dropped: neither answer is known to be true of it.
        ok(F.match(rows, { has_gap: false }).length === 0,
           'a compound with no chemistry is not counted as having no gap');
        ok(F.match(rows, { has_gap: true }).indexOf(rows[1]) < 0, 'nor as having one');
        // A rule that needs only the sequence is still judged on it.
        ok(F.match(rows, { breaks_rule: 'no_long_g_run' })[0].o === noChem,
           'while a sequence-only rule still judges it: the GGGG one');
        ok(/built with 2.-MOE/.test(F.describe({ chemistry: "2'-MOE" })),
           'and the filter says what it filtered on: ' + F.describe({ chemistry: "2'-MOE", has_gap: true }));
    }

    // ---- WHAT IS REGISTERED -------------------------------------------------------------
    // The catalogue wraps its summaries across concatenated string literals, so a phrase a
    // person would type is split over two lines in the source. Joined before searching, or the
    // test asserts on how the file is formatted rather than on what the summary says.
    const joined = (t) => t.replace(/'\s*\n\s*\+\s*'/g, '');
    const cap = joined(fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8'));
    console.log('and the prompts are registered');
    ok(/name: 'show_chemistry_rules'/.test(cap), 'the rules panel has a prompt');
    const panel = cap.slice(cap.indexOf("name: 'show_chemistry_rules'"), cap.indexOf("name: 'select_compounds',"));
    for (const phrase of ['show the design rules', 'what are the chemistry filters',
                          'why was that one filtered out', 'explain the filters']) {
        ok(panel.indexOf(phrase) >= 0, 'it answers "' + phrase + '"');
    }
    const sel = cap.slice(cap.indexOf("name: 'select_compounds',"), cap.indexOf('count: (a) => chits(a).length'));
    for (const phrase of ['select the MOE gapmers', 'the ones with no DNA gap',
                          'anything fully phosphorothioate', 'the morpholinos',
                          'everything that breaks a design rule']) {
        ok(sel.indexOf(phrase) >= 0, 'select_compounds answers "' + phrase + '"');
    }
    for (const p of ['chemistry:', 'backbone:', 'ps_min:', 'has_gap:', 'gap_min:', 'scaffold:',
                     'base_mod:', 'breaks_rule:', 'passes_rule:', 'breaks_any_rule:']) {
        ok(sel.indexOf(p) >= 0, 'and declares ' + p);
    }
    // remove_compounds shares these params, which is what makes "remove" work without a second
    // definition that could drift from this one.
    ok(/params: null,     \/\/ filled below: the same params as select_compounds/.test(cap),
       'and remove_compounds takes the same ones, so filter and remove cannot disagree');

    const pan = fs.readFileSync('baja/chem/chemistry-rules-panel.js', 'utf8');
    ok(/not judged/.test(pan), 'the panel counts what it could not judge');
    ok(/The Chemistry of RNA Therapeutics/.test(pan), 'and cites the book beside each reason');
    ok(/select-compounds-set\.js/.test(pan),
       'its select buttons go through the one selector every other path uses');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
