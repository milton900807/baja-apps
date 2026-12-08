// IS THIS CHANGE ALREADY ON A TRACK?
//
//     node tools/test/variant-already-placed.js
//
// "Put it on which track?" was the first thing somebody saw after naming a variant, whether or
// not that variant was already sitting on one of the tracks in front of them. The only way to
// find out was to add a second copy and notice -- and a track carrying the same change twice has
// every count wrong by one and two markers on the same base.
//
// WHAT THIS PINS.
//
//   THE SAME CHANGE IS WRITTEN SEVERAL WAYS AND THEY ALL MATCH. R237W and p.Arg237Trp are one
//   change. What is on the track was written by whatever put it there -- load-variants names a
//   ClinVar record by its rsID, variant-from-prompt names a described change formally -- and
//   almost never in the words somebody now types. A match on the exact string would therefore
//   miss the copy already there in nearly every case.
//
//   BOTH DIRECTIONS. A rule that only ever folds notation together eventually folds something it
//   should not, so the one-letter and three-letter forms each have to find the other, and
//   different changes have to stay different.
//
//   WHOLE TOKENS, NOT SUBSTRINGS. rs752351930 must not match rs7523519301, which is a different
//   variant: an rsID is a prefix of ten others, so a substring match would navigate to the wrong
//   row and call it the same change.
//
//   NOT MATCHED BY POSITION. Two different changes at one base are two variants, and calling them
//   the same because they share a coordinate would offer to navigate to the wrong one.
//
//   AND THE DIALOG OFFERS GOING TO IT BEFORE ADDING ANOTHER, with adding still on the list --
//   a second track legitimately wants its own marker for the same change, and a notation match is
//   a judgement the person should get to make.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

const VS = new Function('return (' + fs.readFileSync('baja/data/variant-search.js', 'utf8') + ')')()(
    null, { engineOnly: true });

// Variants as the two things that place them actually write them.
const fromClinVar = (rs, extra) => Object.assign({
    name: rs, id: rs, reference: 'C', alternate: 'T', xi: 4120,
    annotations: ['GENEINFO=SPTLC2', 'CLNSIG=Pathogenic', 'RS=' + rs.replace(/^rs/, '')]
}, extra || {});
const fromPrompt = (label, structure, typed) => ({
    name: label, reference: 'C', alternate: 'T', xi: 709,
    structure: structure, comment: typed, source: 'Described', annotations: ['GENEINFO=DNM1']
});

(async () => {
    // ---- the forms one change takes -----------------------------------------------------
    const keys = (t) => VS.variantKeys(t);
    ok(keys('R237W').indexOf('ARG237TRP') >= 0 && keys('R237W').indexOf('P.ARG237TRP') >= 0,
        'a one-letter change also answers to the formal spelling: ' + keys('R237W').join(', '));
    ok(keys('p.Arg237Trp').indexOf('R237W') >= 0,
        'and the formal spelling to the short one: ' + keys('p.Arg237Trp').join(', '));
    ok(keys('Arg237Trp').indexOf('R237W') >= 0, 'with or without the p. prefix');
    ok(keys('R237*').indexOf('ARG237TER') >= 0, 'a stop is Ter: ' + keys('R237*').join(', '));
    ok(keys('752351930').indexOf('RS752351930') >= 0, 'a bare number is read as an rsID');
    ok(keys('c.709C>T').indexOf('709C>T') >= 0, 'and a cDNA change drops its prefix');
    ok(keys('').length === 0 && keys('   ').length === 0, 'nothing named is no keys');
    // Anything unparseable still yields its own text, so an exact repeat is recognised.
    ok(keys('some odd thing').length > 0, 'a change nobody can parse is still itself');

    // ---- what is already on a track -------------------------------------------------------
    const tClin = { name: 'SPTLC2', snpindels: [fromClinVar('rs752351930'), fromClinVar('rs7523519301')] };
    const tDesc = { name: 'DNM1', snpindels: [fromPrompt('DNM1 p.Arg237Trp', 'p.Arg237Trp  c.709C>T', 'R237W')] };
    const all = [tClin, tDesc];

    let hits = VS.findPlaced(all, 'rs752351930');
    ok(hits.length === 1 && hits[0].track === tClin,
        'an rsID finds the loaded variant: ' + hits.length);
    ok(hits[0].why === 'RS752351930', 'and says which token matched: ' + hits[0].why);

    // THE SUBSTRING TRAP. rs7523519301 is a different variant, and an rsID is a prefix of others.
    ok(VS.findPlaced(all, 'rs7523519301').length === 1
        && VS.findPlaced(all, 'rs7523519301')[0].v.name === 'rs7523519301',
        'a longer rsID finds only itself, not the one it starts with');
    ok(VS.findPlaced([tClin], 'rs75235193').length === 0,
        'and a shorter one finds nothing rather than the longer variant');

    // THE POINT OF THE WHOLE THING: typed one way, on the track the other way.
    hits = VS.findPlaced(all, 'R237W');
    ok(hits.length === 1 && hits[0].track === tDesc,
        'R237W finds the copy written as p.Arg237Trp: ' + hits.length);
    ok(VS.findPlaced(all, 'p.Arg237Trp').length === 1, 'and the other way round');
    ok(VS.findPlaced(all, 'c.709C>T').length === 1, 'as does the cDNA change it was placed with');

    // DIFFERENT CHANGES STAY DIFFERENT.
    for (const other of ['R237Q', 'R238W', 'K27M', 'rs999999', 'c.710C>T']) {
        ok(VS.findPlaced(all, other).length === 0, 'and a different change is not a match: ' + other);
    }

    // NOT BY POSITION. Two changes at one base are two variants.
    const samePos = { name: 'X', snpindels: [{ name: 'rs1', reference: 'C', alternate: 'A', xi: 709 }] };
    ok(VS.findPlaced([samePos], 'R237W').length === 0,
        'a different change at the same base is not the same variant');

    // Nothing to search, and nothing named, are both empty rather than an error.
    ok(VS.findPlaced([], 'R237W').length === 0 && VS.findPlaced(null, 'R237W').length === 0,
        'no tracks is no hits');
    ok(VS.findPlaced(all, '').length === 0, 'and nothing named is no hits');
    ok(VS.findPlaced([{ name: 'empty' }, { name: 'nulls', snpindels: [null, undefined] }], 'R237W')
        .length === 0, 'a track with no variants, or holes in its list, does not throw');

    // ---- the dialog ------------------------------------------------------------------------
    const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    const cc = codeOf(cap);
    ok(/const placedAlready = \(a\) =>/.test(cc) && /VS\.findPlaced\(list, desc\)/.test(cc),
        'the dialog asks before it offers to add');
    // Scoped to the named track: "is R237W already on DNM1" is a question about DNM1, and a copy
    // on another track would send somebody somewhere they did not ask about.
    ok(/const t = pickTrack\(a\);\s*\n\s*const list = t \? \[t\] : tracks\(\);/.test(cc),
        'scoped to the track the request names, when it names one');
    ok(/label: 'Go to it on '/.test(cc), 'the copies are offered as somewhere to go');
    ok(/'Add it to ' \+ c\.label \+ ' anyway'/.test(cc),
        'and adding is still offered, because a second track may want its own marker');
    ok(/That change is already on a track/.test(cap),
        'with a title that says what was found rather than asking the original question');
    // A single choice is taken rather than asked, so a decided track must still offer both or
    // asking to add would navigate instead.
    ok(/if \(!add\.length\) \{/.test(cc),
        'a request naming its track still gets both options rather than one that is taken for it');
    ok(/a second marker for the same change/.test(cap), 'and is told what adding would mean');
    ok(/if \(a\.__goAt != null\)/.test(cc) && /frameRange\(h\.track/.test(cc),
        'going to it uses the one navigation function rather than working it out again');
    ok(/selectVariants\(\[h\.v\]\)/.test(cc),
        'and selects it on arrival, which is the same highlight a click gives');
    ok(/That variant is no longer on the track/.test(cap),
        'a variant deleted between the question and the answer says so rather than throwing');

    console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
    process.exit(fails ? 1 : 0);
})();
