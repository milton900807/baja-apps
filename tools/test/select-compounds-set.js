// SELECTED MEANS SELECTED, NOT COUNTED.
//
//     node tools/test/select-compounds-set.js
//
// "Selected 210 of 210 compounds." over a selection panel showing the ONE compound the user
// had lassoed earlier. Nothing errored, nothing was missing from the deploy, and the count
// was right about the filter: it was wrong about the selection, which is the hardest kind of
// wrong to notice.
//
// graph.setSelectedCompounds is one line -- it assigns this.selectedCompounds. What makes a
// compound selected is its OWN selected flag, which flexigraph/gene.js calls the source of
// truth: the canvas draws from it, and syncSelectionWindow() rebuilds the selection window
// from it and "must be called after any change to what is selected". Three selectors assigned
// the array and did neither, and one of them said "see the selection window" while putting
// nothing in it. The lasso worked throughout, because addOligoToSelection sets the flag --
// which is why the panel kept showing exactly the lassoed compound and nothing else.
//
// Deselecting is also not the same as emptying the list: each compound keeps its own flag, so
// a previous selection stays drawn however the array is replaced.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

// An oligo that keeps its own flag, as the real one does.
const mkOligo = (name) => ({
    name: name, xi: 100, xf: 119, selected: false,
    setSelected(v) { this.selected = !!v; }
});
// A graph with the real setSelectedCompounds: one line, assigns the array, selects nothing.
const mkGraph = (oligos) => {
    const t = { name: 'SPTLC2', oligos: oligos };
    return {
        track: [t], __track: t, selectedCompounds: [], __lassoSelection: [], synced: 0, woke: 0,
        setSelectedCompounds(s) { this.selectedCompounds = s; },
        deselectAllCompounds() {
            for (const s of this.selectedCompounds) { if (s.o.setSelected) s.o.setSelected(false); }
            this.selectedCompounds = [];
        },
        syncSelectionWindow() { this.synced++; },
        wake() { this.woke++; },
        setMessage() { }, setResultMessage() { }
    };
};
const flagged = (g) => (g.__track.oligos || []).filter((o) => o.selected).length;

(async () => {
    // ---- WHAT THE OLD WAY DID, PINNED SO IT CANNOT COME BACK QUIETLY ------------------------
    let os = [mkOligo('a'), mkOligo('b'), mkOligo('c')];
    let g = mkGraph(os);
    g.setSelectedCompounds(os.map((o) => ({ o: o, t: g.__track })));
    ok(g.selectedCompounds.length === 3, 'setSelectedCompounds holds three');
    ok(flagged(g) === 0,
       'and selects NONE of them: the array is not the selection, which is the whole bug');
    ok(g.synced === 0, 'and the selection window is never told: ' + g.synced);

    // ---- THE ONE SELECTOR -------------------------------------------------------------------
    os = [mkOligo('a'), mkOligo('b'), mkOligo('c')];
    g = mkGraph(os);
    let r = await load('baja/chem/select-compounds-set.js', g, os.map((o) => ({ o: o, t: g.__track })), {});
    ok(r.ok && r.selected === 3, 'the selector takes three');
    ok(r.drawn === 3, 'and three actually take the selection: ' + r.drawn);
    ok(flagged(g) === 3, 'the flag is set on each, which is what the canvas and the panel read');
    ok(g.selectedCompounds.length === 3, 'and the array is held too, which is what operations read');
    ok(g.synced >= 1, 'and syncSelectionWindow is called, which rebuilds the panel: ' + g.synced);
    ok(g.woke >= 1, 'and the canvas is woken');

    // ---- THE LASSOED COMPOUND THAT WAS STILL THERE -------------------------------------------
    // The panel kept showing one compound because the lasso had flagged it and nothing since
    // had unflagged it. Replacing the array does not deselect: the flags have to be cleared.
    os = [mkOligo('a'), mkOligo('b'), mkOligo('lassoed')];
    g = mkGraph(os);
    os[2].selected = true;                                   // as the lasso leaves it
    g.__lassoSelection = [{ kind: 'oligo', ref: os[2], label: 'lassoed' }];
    r = await load('baja/chem/select-compounds-set.js', g, [{ o: os[0], t: g.__track }], {});
    ok(os[0].selected === true, 'the new selection is flagged');
    ok(os[2].selected === false,
       'and the previously lassoed compound is UNflagged, so it stops being selected');
    ok(g.__lassoSelection.length === 0,
       'and its lasso entry goes, since the editor takes the UNION of the two and clearing one is not clearing');
    ok(flagged(g) === 1, 'exactly one compound is selected afterwards: ' + flagged(g));

    // add keeps what was there, which is what Add to selection means.
    os = [mkOligo('a'), mkOligo('b'), mkOligo('kept')];
    g = mkGraph(os);
    os[2].selected = true;
    g.selectedCompounds = [{ o: os[2], t: g.__track }];
    r = await load('baja/chem/select-compounds-set.js', g, [{ o: os[0], t: g.__track }], { add: true });
    ok(os[2].selected === true && os[0].selected === true, 'add leaves the earlier selection flagged');
    ok(g.selectedCompounds.length === 2, 'and the array holds both: ' + g.selectedCompounds.length);
    ok(!g.selectedCompounds.some((k, i) => g.selectedCompounds.findIndex((x) => x.o === k.o) !== i),
       'with no compound listed twice');

    // ---- THE COUNT IS TAKEN FROM WHAT HAPPENED ------------------------------------------------
    // A compound that will not take the flag must not be reported as selected: reporting the
    // input back is how "Selected 210 of 210" came to be printed over a panel showing one.
    os = [mkOligo('a'), mkOligo('b')];
    os[1].setSelected = function () { };                     // takes the call, stores nothing
    g = mkGraph(os);
    r = await load('baja/chem/select-compounds-set.js', g, os.map((o) => ({ o: o, t: g.__track })), {});
    ok(r.selected === 2 && r.drawn === 1,
       'two asked for, one selected, and the difference is reported: ' + r.drawn + '/' + r.selected);
    ok(/did not take the selection/.test(r.why || ''), 'and said in words: ' + r.why);

    // Nothing to select is not an error.
    g = mkGraph([mkOligo('a')]);
    r = await load('baja/chem/select-compounds-set.js', g, [], {});
    ok(r.ok && r.drawn === 0, 'an empty set selects nothing and does not fail');

    // A graph without syncSelectionWindow still selects: the editor has older graphs about.
    os = [mkOligo('a')];
    g = mkGraph(os);
    delete g.syncSelectionWindow;
    r = await load('baja/chem/select-compounds-set.js', g, [{ o: os[0], t: g.__track }], {});
    ok(r.drawn === 1 && os[0].selected === true, 'a graph with no selection window still selects');

    // ---- AND EVERY SELECTOR GOES THROUGH IT ------------------------------------------------------
    // Three of them had the same bug, so the fix is one file they all call rather than three
    // copies of the procedure that can drift apart again.
    const users = [
        ['baja/manchester/menu/select-compounds-on-reference.js', 'the allele-selectivity selector'],
        ['baja/manchester/menu/select-compounds-by.js', 'Select by criteria'],
        ['baja/manchester/menu/editor-capabilities.js', 'the select_compounds capability']
    ];
    for (const [f, what] of users) {
        const src = fs.readFileSync(f, 'utf8');
        ok(src.indexOf('baja/chem/select-compounds-set.js') >= 0, what + ' goes through the one selector');
    }
    const capSrc = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    ok(!/graph\.setSelectedCompounds\(hits\.map/.test(capSrc),
       'and no capability assigns the array as if that selected something');
    const bySrc = fs.readFileSync('baja/manchester/menu/select-compounds-by.js', 'utf8');
    ok(!/graph\.setSelectedCompounds\(hits\.map/.test(bySrc), 'nor does Select by criteria');

    // ---- AND THE FOUR SELECT ALL ROWS -------------------------------------------------------
    // The same code sat at four indents in four files: gather every oligo, assign the array,
    // print "Total selected: 210". None of them flagged anything, so all four selected nothing
    // while reporting a number. Fixed through the same file, and pinned here because four
    // copies of one procedure is how this drifted apart in the first place.
    for (const f of ['experimental/init.js',
                     'baja/manchester/annotation/dynamic-rule-application.js',
                     'baja/manchester/open-screen-noli.js',
                     'baja/manchester/open-screen-minimal.js',
                     'baja/manchester/open-screen-m.js',
                     'baja/manchester/menu/compounds-editor.js']) {
        const src = fs.readFileSync(f, 'utf8');
        ok(src.indexOf('baja/chem/select-compounds-set.js') >= 0, f + ' Select all goes through the one selector');
        ok(!/graph\.setSelectedCompounds\(total\)/.test(src),
           f + ' no longer assigns the array as if that selected something');
        ok(!/setMessage\('Total selected: ' \+ total\.length\)/.test(src),
           f + ' no longer counts what it gathered instead of what it selected');
    }

    // The AI filter and the warnings-only row had the same bug in their own wording.
    for (const f of ['baja/manchester/menu/compound-ai-filter.js',
                     'baja/manchester/menu/compounds-editor.js']) {
        const src = fs.readFileSync(f, 'utf8');
        ok(src.indexOf('baja/chem/select-compounds-set.js') >= 0, f + ' selects through the one selector');
    }
    // EVERY compound selector in the editor, so a tenth copy cannot appear quietly. Only the
    // two that flag for themselves may assign the array.
    const ALLOWED = ['baja/manchester/select-compounds.js', 'baja/manchester/select-compounds-move.js'];
    const { execSync } = require('child_process');
    const hits = execSync("grep -rln 'setSelectedCompounds' --include=*.js baja experimental lib flexigraph || true")
        .toString().trim().split('\n').filter(Boolean)
        .filter((f) => f.indexOf('flexigraph/') !== 0);
    for (const f of hits) {
        if (ALLOWED.indexOf(f) >= 0) continue;
        const src = fs.readFileSync(f, 'utf8');
        // select-track-annotations.js selects ANNOTATIONS through this call, which are
        // different objects with their own highlighted flag, so it is not a compound selector
        // and must not be put through one.
        if (f.indexOf('select-track-annotations') >= 0) continue;
        const assigns = /setSelectedCompounds\((total|hits\.map|total_selected)/.test(src);
        ok(!assigns, f + ' does not assign the array as if that selected something');
    }

    // The two paths that were ALREADY right are left alone: the lasso and the move selector
    // both call setSelected and then build the list FROM the flag, which is why the lasso
    // worked throughout and was the only thing the panel ever showed.
    for (const f of ['baja/manchester/select-compounds.js', 'baja/manchester/select-compounds-move.js']) {
        const src = fs.readFileSync(f, 'utf8');
        ok(/setSelected\(true\)/.test(src), f + ' still flags, as it always did');
    }

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
