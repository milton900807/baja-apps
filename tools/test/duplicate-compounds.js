// THE SAME COMPOUND TWICE, AND THE THREE CASES THAT ARE NOT THAT.
//
//     node tools/test/duplicate-compounds.js
//
// "find duplicate compounds" and "remove duplicate compounds" were both refused outright.
// The risk in answering them is not missing a duplicate, it is deleting something that was
// never one: this removes things, and three kinds of repeat are deliberate.
//
//   - THE SAME OLIGO AGAINST TWO TRANSCRIPTS is two facts about two targets. Collapsing
//     them silently deletes a comparison someone built.
//   - TWO CHEMISTRIES OVER ONE SITE is what a walk makes on purpose.
//   - TWO SPANS WITH THE SAME SEQUENCE is the same design placed twice deliberately.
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

const o = (xi, xf, seq, type, name) => ({ xi, xf, synthesisSequence: seq, type: type || 'ASO', name: name || '' });

const mkGraph = () => ({
    wake() { },
    track: [
        { name: 'SPTLC2_mRNA', oligos: [
            o(100, 119, 'ACGTACGTACGTACGTACGT', 'ASO', 'walk-1'),
            o(100, 119, 'ACGTACGTACGTACGTACGT', 'ASO', 'walk-1 copy'),   // a true duplicate
            o(100, 119, 'ACGTACGTACGTACGTACGT', 'ASO', 'walk-1'),        // and a third
            // SAME SPAN, DIFFERENT CHEMISTRY: what a walk makes on purpose.
            o(100, 119, 'mAmCmGTACGTACGTACGTmAmT', 'ASO', 'moe version'),
            // SAME SEQUENCE, DIFFERENT SPAN: placed twice deliberately.
            o(400, 419, 'ACGTACGTACGTACGTACGT', 'ASO', 'elsewhere'),
            // SAME SPAN AND SEQUENCE, DIFFERENT TYPE.
            o(100, 119, 'ACGTACGTACGTACGTACGT', 'SIRNA', 'sirna')
        ] },
        // SAME OLIGO ON ANOTHER TRANSCRIPT: two facts about two targets.
        { name: 'SPTLC1_mRNA', oligos: [
            o(100, 119, 'ACGTACGTACGTACGTACGT', 'ASO', 'other target')
        ] }
    ]
});

const run = (g, action) => load('baja/bio/duplicate-compounds.js', g, { action: action });

(async () => {
    let g = mkGraph();
    let r = await run(g, 'find');
    ok(r.ok, 'it runs: ' + (r.reason || ''));
    ok(r.compounds === 7, 'seven compounds on the canvas: ' + r.compounds);

    // ---- ONLY THE TRUE DUPLICATES ----------------------------------------------------------
    ok(r.groups.length === 1, 'exactly one group of duplicates: ' + r.groups.length);
    ok(r.duplicates === 2, 'two copies beyond the first: ' + r.duplicates);
    ok(r.groups[0].trackName === 'SPTLC2_mRNA' && r.groups[0].count === 3,
        'three identical placements on one track: ' + JSON.stringify(
            { t: r.groups[0].trackName, n: r.groups[0].count }));

    // ---- NAMES THAT DIFFER ARE SURFACED -----------------------------------------------------
    // Identical placements under different names usually mean two runs that labelled the same
    // design differently, and keeping the first silently loses the other label.
    ok(r.groups[0].names_differ === true && r.groups[0].names.length === 2,
        'the differing names are reported: ' + JSON.stringify(r.groups[0].names));
    ok(/only the first name survives/.test(r.note), 'and the note says what happens to them');

    // ---- FIND CHANGES NOTHING ----------------------------------------------------------------
    ok(g.track[0].oligos.length === 6 && r.removed === 0,
        'find deletes nothing: ' + g.track[0].oligos.length);

    // ---- REMOVE TAKES OUT EXACTLY WHAT FIND SHOWED -------------------------------------------
    g = mkGraph();
    const before = g.track[0].oligos.length;
    r = await run(g, 'remove');
    ok(r.removed === 2, 'two removed: ' + r.removed);
    ok(g.track[0].oligos.length === before - 2,
        'and the track is two shorter: ' + before + ' -> ' + g.track[0].oligos.length);

    const left = g.track[0].oligos;
    ok(left.filter((x) => x.type === 'ASO' && x.synthesisSequence === 'ACGTACGTACGTACGTACGT'
        && x.xi === 100).length === 1, 'one of the identical three survives');
    ok(left[0].name === 'walk-1', 'and it is the FIRST on the track, the earliest placement: '
        + left[0].name);
    ok(left.some((x) => x.synthesisSequence.indexOf('m') >= 0),
        'the other chemistry over the same site is untouched');
    ok(left.some((x) => x.xi === 400), 'the same sequence at another span is untouched');
    ok(left.some((x) => x.type === 'SIRNA'), 'the same span with another type is untouched');
    ok(g.track[1].oligos.length === 1,
        'and the copy on the OTHER transcript is untouched: ' + g.track[1].oligos.length);

    // ---- NOTHING TO DO IS AN ANSWER -----------------------------------------------------------
    r = await run(g, 'find');
    ok(r.ok && r.duplicates === 0 && /No duplicates/.test(r.headline),
        'running it again finds nothing and says so: ' + r.headline);

    // ---- THE DEFINITION IS WRITTEN DOWN --------------------------------------------------------
    ok(/same track, over the same span, with the same sequence and the same type/.test(r.note),
        'the note states what it counted as a duplicate');
    ok(/two different transcripts is two facts/.test(r.note),
        'and what it deliberately left alone');

    // ---- WHERE THIS AND THE CANVAS DISAGREE, IT SAYS SO ------------------------------------------
    //
    // track.js flags o.__dupSeq each frame and draws those compounds as a maroon stick. Its
    // key is sequence + START position and ignores both the end and the type, so it calls
    // things duplicates that this will not remove. The looser test must not drive a delete --
    // two compounds sharing a start and a sequence but differing in length or type are
    // different compounds -- but a maroon stick missing from the list is a question someone
    // will ask, so it is counted rather than left to be noticed.
    g = mkGraph();
    // Same start and sequence, different END: the canvas calls this a duplicate, this does not.
    const longer = o(100, 139, 'ACGTACGTACGTACGTACGT', 'ASO', 'longer');
    longer.__dupSeq = true;
    g.track[0].oligos.push(longer);
    r = await run(g, 'find');
    ok(r.flagged_on_canvas_only === 1,
        'a compound the canvas flags and this does not is counted: ' + r.flagged_on_canvas_only);
    ok(/drawn on the canvas as duplicated but not listed here/.test(r.note),
        'and the note explains the difference rather than leaving it to be noticed');
    ok(/START position alone, ignoring length and type/.test(r.note),
        'naming the canvas’s looser key: ' + r.note.slice(r.note.indexOf('canvas flags'), 200));

    r = await run(g, 'remove');
    ok(g.track[0].oligos.indexOf(longer) >= 0,
        'and it is NOT removed, because removing on the looser key is a destructive false positive');

    // ---- AN EMPTY BOARD -------------------------------------------------------------------------
    r = await run({ track: [] }, 'find');
    ok(!r.ok && /no tracks/i.test(r.reason), 'an empty canvas says so: ' + r.reason);

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
