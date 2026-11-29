// THE SELECTION MENU WAS REORGANIZED, AND NOTHING FELL OUT OF IT.
//
//     node tools/test/selection-menu-shape.js
//
// Reorganizing a menu is the change most likely to lose something quietly: a row moves into
// a submenu, a submenu is folded into another, and an entry nobody checked is simply gone,
// with nothing to notice it by until somebody goes looking for it months later.
//
// So this does not assert a shape it was told to expect. It drives the menu AS IT IS IN
// GIT, walks every submenu, and records what each leaf actually runs. Then it drives the
// working copy and asserts the second set covers the first. A row that was dropped shows up
// as a path that is no longer reachable, whatever it was called -- which keeps working as a
// guard on every later change to this menu, not just the one it was written for.
const fs = require('fs');
const cp = require('child_process');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };
global.navigator = { clipboard: { writeText: async () => { } } };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

// Everything below the menu is a stub that records. Nothing is actually run: the question
// is which doors the menu has, not what is behind them.
let ran = [], shown = [];
const mkLoad = (menuSrc) => {
    const load = async (p, ...a) => {
        if (/popup-menu\.js$/.test(p)) { shown.push(a[1]); return true; }
        if (/selected-sequence-menu\.js$/.test(p)) {
            const f = await new AF('exec', 'args', core + '\nreturn (' + menuSrc + ')')(load, {});
            return f(...a);
        }
        if (/alphafold-available\.js$/.test(p)) return { up: true };
        if (/highlight-annotations-menu\.js$/.test(p)) {
            const f = await new AF('exec', 'args', core + '\nreturn ('
                + fs.readFileSync('baja/manchester/menu/highlight-annotations-menu.js', 'utf8') + ')')(load, {});
            return f(...a);
        }
        ran.push(p);
        return null;
    };
    return load;
};

const mkTrack = () => ({
    name: 'DNM1', markstart: 1000, markend: 1225, strand: 1, xi: 0, xf: 5000,
    sequence: 'ACGT'.repeat(1250), annotations: [], track_layers: [], snpindels: [], oligos: [],
    tgraph: { xmin: 0, xmax: 5000, X: (x) => x, Y: (y) => y },
    orf: { sequence: 'MAAA', cdsi: [{ index: 1000 }, { index: 1003 }] },
    getSequenceRange(a, b) { return this.sequence.slice(a, b); },
    getPeptideFromORF() { return 'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ'; },
    selectedRange() { return { start: this.markstart, end: this.markend }; },
    highlight_features: {}, highlightFeature() { return true; },
    highlightableFeatures() { return ['Exon', 'Intron', 'snp', 'mutation-annotation', 'rna-binding', 'polyA']; },
    clearHighlights() { }
});
const mkGraph = () => ({
    track: [mkTrack()],
    setMessage() { }, setResultMessage() { }, wake() { }, rescale() { },
    pushOntoHistory() { }, showSideMenu() { }, showWindowMenu() { }, animateTo() { },
    deselectAllTracks() { }, setMouseMode() { },
    canvas: { width: 1200 }, X: (x) => x, Y: (y) => y
});

// Walk the tree. A row whose click opens another menu is a branch; anything else is a leaf,
// and what a leaf runs is whatever it asks exec for.
const walk = async (items, depth, out) => {
    for (const it of items || []) {
        if (!it || it.header) continue;
        out.labels.push(('' + it.label).trim());
        if (typeof it.click !== 'function') { out.dead.push(('' + it.label).trim()); continue; }
        const before = shown.length, mark = ran.length;
        try { await it.click(); } catch (e) { }
        if (shown.length > before) {
            const sub = shown[shown.length - 1];
            out.branches++;
            if (depth < 4) await walk(sub, depth + 1, out);
        } else {
            for (const p of ran.slice(mark)) out.paths.add(p);
            out.leaves++;
        }
    }
};

const drive = async (src) => {
    ran = []; shown = [];
    const load = mkLoad(src);
    global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };
    const g = mkGraph();
    await load('baja/manchester/menu/selected-sequence-menu.js', g, g.track[0], {});
    const top = shown[0] || [];
    const out = { labels: [], dead: [], paths: new Set(), leaves: 0, branches: 0 };
    await walk(top, 0, out);
    return { top: top, out: out };
};

(async () => {
    const nowSrc = fs.readFileSync('baja/manchester/menu/selected-sequence-menu.js', 'utf8');
    let oldSrc = null;
    try {
        oldSrc = cp.execSync('git show HEAD:baja/manchester/menu/selected-sequence-menu.js',
            { encoding: 'utf8', maxBuffer: 8 << 20 });
    } catch (e) { oldSrc = null; }

    const now = await drive(nowSrc);

    // ---- MORE COMPACT ------------------------------------------------------------------
    const topRows = now.top.filter((r) => r && !r.header);
    ok(topRows.length <= 9, 'the top level is nine rows or fewer (' + topRows.length + ')');
    const labels = topRows.map((r) => ('' + r.label).trim());
    ok(new Set(labels).size === labels.length, 'and no two of them are called the same thing');
    // The two rows called Data that led to different places were the reason for this change.
    const dataish = labels.filter((l) => /^Data/.test(l));
    ok(dataish.length <= 1, 'there is no longer more than one top-level row called Data');

    // ---- THE ROW JEFF ASKED FOR --------------------------------------------------------
    ok(labels.some((l) => /^Highlight annotations/.test(l)), 'Highlight annotations is at the top level');

    // ---- NO ROW IS A BUTTON THAT DOES NOTHING ------------------------------------------
    // A caption is {label, header:true} with no click. A label with an empty click renders
    // as a button that does nothing when pressed.
    ok(now.out.dead.length === 0, 'every row that is not a caption does something'
        + (now.out.dead.length ? (': ' + now.out.dead.join(', ')) : ''));

    // ---- AND POLYA IS REACHABLE FROM IT ------------------------------------------------
    ok(now.out.paths.has('baja/bio/polya/polya-signals.js'), 'the polyA scan is reachable from the menu');

    // ---- NOTHING WAS DROPPED -----------------------------------------------------------
    if (!oldSrc) {
        ok(false, 'the previous menu could not be read from git, so nothing could be compared');
    } else {
        const was = await drive(oldSrc);
        const missing = [];
        for (const p of was.out.paths) if (!now.out.paths.has(p)) missing.push(p);
        ok(missing.length === 0, 'every tool the old menu could reach is still reachable'
            + (missing.length ? (': ' + missing.join(', ')) : ''));
        ok(now.out.paths.size >= was.out.paths.size,
            'and the new menu reaches at least as much (' + was.out.paths.size + ' -> ' + now.out.paths.size + ')');
        // How many rows the menu HAD is deliberately not asserted against git. The commit
        // that cut it from thirteen to nine has landed, so a 'fewer than last time' check
        // would compare nine against nine from here on and fail on every commit that did
        // not shrink it further, which is almost all of them. The cap is a property of the
        // design and is asserted as one, at the top of this file.
    }

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
