// GOING TO A COMPOUND MEANS THAT ONE IS LIT AND THE OTHERS ARE NOT.
//
//     node tools/test/select-one-compound.js
//
// Two traps, and both leave the screen looking almost right:
//
//   - THERE ARE TWO SELECTIONS. The editor keeps graph.selectedCompounds and
//     graph.__lassoSelection, and editor-capabilities.js takes the UNION of the two when
//     something acts on "the selected compounds". Clear one and a lassoed compound is
//     still selected as far as the next operation is concerned, with nothing on screen
//     saying so.
//   - EMPTYING THE LIST IS NOT DESELECTING. Each compound carries its own selected flag,
//     which is what it draws from, so a list emptied without deselecting leaves every one
//     of them still drawn as selected.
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

const cpd = (xi, xf, seq) => ({
    xi, xf, synthesisSequence: seq, type: 'aso', selected: false,
    setSelected(v) { this.selected = !!v; }
});

const mk = () => {
    const a = cpd(100, 117, 'AAAAAAAAAAAAAAAAAA');
    const b = cpd(200, 217, 'CCCCCCCCCCCCCCCCCC');
    const c = cpd(300, 317, 'GGGGGGGGGGGGGGGGGG');
    const track = { name: 'SPTLC2_mRNA', oligos: [a, b, c] };
    const graph = {
        track: [track], selectedCompounds: [], __lassoSelection: [], woke: false,
        wake() { this.woke = true; },
        setSelectedCompounds(s) { this.selectedCompounds = s; },
        deselectAllCompounds() {
            for (const s of this.selectedCompounds) { if (s.o && s.o.setSelected) s.o.setSelected(false); }
            this.selectedCompounds = [];
        }
    };
    return { graph, track, a, b, c };
};

const run = (g, t, m) => load('baja/chem/select-one-compound.js', g, t, m);

(async () => {
    // Start with a mess: two compounds selected by one route, a third by the other.
    let { graph, track, a, b, c } = mk();
    a.setSelected(true); b.setSelected(true);
    graph.selectedCompounds = [{ o: a, t: track }, { o: b, t: track }];
    graph.__lassoSelection = [{ kind: 'oligo', ref: c, track: track },
                              { kind: 'snp', ref: {}, track: track }];

    let r = await run(graph, track, { lo: 300, hi: 317, bases: 'GGGGGGGGGGGGGGGGGG' });
    ok(r.ok && r.found, 'it finds the compound at that span: ' + JSON.stringify({ ok: r.ok, found: r.found }));
    ok(r.compound === c, 'and it is the right one');

    // ---- ONE SELECTED --------------------------------------------------------------------
    ok(graph.selectedCompounds.length === 1 && graph.selectedCompounds[0].o === c,
        'the selection holds exactly that compound: ' + graph.selectedCompounds.length);
    ok(c.selected === true, 'which is drawn as selected');

    // ---- AND THE OTHERS ARE NOT, BY FLAG AS WELL AS BY LIST --------------------------------
    ok(a.selected === false && b.selected === false,
        'the others are deselected, not just removed from a list: '
        + JSON.stringify({ a: a.selected, b: b.selected }));

    // ---- BOTH ROUTES CLEARED ----------------------------------------------------------------
    ok(!graph.__lassoSelection.some((s) => s && s.kind === 'oligo'),
        'the lasso holds no compound either: ' + JSON.stringify(graph.__lassoSelection.map((s) => s.kind)));
    // A lasso can hold other kinds, and this is about compounds: a variant selection is
    // somebody else's and must survive.
    ok(graph.__lassoSelection.some((s) => s && s.kind === 'snp'),
        'while a selected variant is left alone');

    ok(graph.woke === true, 'and the canvas is woken, or nothing changes on screen');

    // ---- NOTHING THERE IS A REAL ANSWER ------------------------------------------------------
    // A sense hit or an unmatched oligo has nowhere to be selected, and the selection is
    // still cleared: arriving with the previous one still lit is the thing this stops.
    ({ graph, track, a, b, c } = mk());
    a.setSelected(true);
    graph.selectedCompounds = [{ o: a, t: track }];
    r = await run(graph, track, { lo: 900, hi: 917, bases: 'TTTTTTTTTTTTTTTTTT' });
    ok(r.ok && !r.found && r.compound === null,
        'a span with no compound says so rather than guessing: ' + JSON.stringify(
            { found: r.found, compound: r.compound }));
    ok(graph.selectedCompounds.length === 0 && a.selected === false,
        'and the previous selection is cleared anyway');

    // ---- THE SEQUENCE HAS TO MATCH, NOT JUST THE SPAN -----------------------------------------
    // Two compounds can share a span -- two chemistries over one site is what a walk makes --
    // and selecting whichever came first would light the wrong one.
    ({ graph, track, a, b, c } = mk());
    const other = cpd(100, 117, 'TTTTTTTTTTTTTTTTTT');
    track.oligos.push(other);
    r = await run(graph, track, { lo: 100, hi: 117, bases: 'TTTTTTTTTTTTTTTTTT' });
    ok(r.found && r.compound === other,
        'the one with the matching sequence is selected, not the first at that span');

    // ---- GIVEN THE COMPOUND ITSELF ------------------------------------------------------------
    // The other caller already holds the object; it should not have to describe it.
    ({ graph, track, a, b, c } = mk());
    r = await run(graph, track, { oligo: b });
    ok(r.found && r.compound === b && b.selected === true,
        'a caller holding the compound can pass it straight in');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
