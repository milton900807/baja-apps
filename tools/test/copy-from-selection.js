// COPYING OUT OF A SELECTION: NUCLEOTIDES, THE PROTEIN, AND FASTA.
//
//     node tools/test/copy-from-selection.js
//
// Two things are easy to get wrong here and neither shows on screen.
//
// THE PROTEIN. A selection is a span of NUCLEOTIDES. Translating the bases that fall inside
// it gives a peptide, and it is not the one the track is drawing: the reading frame comes
// from the ORF, not from where the user happened to drag. So the residues copied have to be
// the ones on screen, which means reading orf.cdsi.
//
// THE COPY. The old one was `if (navigator.clipboard) await writeText(...)` and then said
// "Copied": with no clipboard object it reported a copy having copied nothing, and a
// rejected write came out as a raw exception. A failed copy changes nothing on screen, so
// you find out at the paste, somewhere else, with no idea why.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, select() { }, setSelectionRange() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let shown = [], clip = null, mode = 'ok';
const load = async (p, ...a) => {
    if (/popup-menu\.js$/.test(p)) { shown.push(a[1]); return true; }
    if (/alphafold-available\.js$/.test(p)) return { up: false };
    if (/highlight-annotations-menu\.js$/.test(p)) return [];
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };
const setClip = (m) => {
    mode = m; clip = null;
    Object.defineProperty(global, 'navigator', {
        configurable: true, writable: true,
        value: (m === 'absent') ? {} : {
            clipboard: {
                writeText: async (s) => {
                    if (m === 'reject') throw new Error('Document is not focused');
                    clip = s;
                }
            }
        }
    });
};
global.document.execCommand = () => false;   // so a rejected write really fails

const said = [];
const PROT = 'MKTAYIAKQRQISFVKSHFSRQ';
// 1000 is codon 0 base 0. Residue n sits at 1000+3n .. 1002+3n.
const mkTrack = () => {
    const cdsi = [];
    let i = 1000;
    for (const aa of PROT) {
        cdsi.push({ ci: 0, index: i, aa: '' }, { ci: 1, index: i + 1, aa: '' }, { ci: 2, index: i + 2, aa: aa });
        i += 3;
    }
    // A sequence whose bases are deliberately NOT the codons of PROT: anything that
    // translates the selected bases instead of reading the ORF gets a different answer, and
    // this is what makes that difference visible.
    const seq = 'GGCCATTAGC'.repeat(400);
    return {
        name: 'DNM1', chr: 'chr9', strand: 1, xi: 0,
        markstart: 1000, markend: 1030, annotations: [], track_layers: [],
        orf: { sequence: PROT, cdsi: cdsi },
        tgraph: { X: (x) => x, Y: (y) => y },
        getSequenceRange(a, b) { return seq.slice(Math.floor(a), Math.ceil(b)); },
        getPeptideFromORF(a, b) {
            let p = '';
            for (const c of this.orf.cdsi) {
                if (c.index >= Math.floor(a) && c.index <= Math.floor(b) && c.ci === 2 && c.aa.length === 1) p += c.aa;
            }
            return p;
        },
        selectedRange() { return { start: this.markstart, end: this.markend }; },
        snpindels: [], oligos: [], highlight_features: {},
        highlightFeature() { return true; }, highlightableFeatures() { return []; },
        clearHighlights() { }, getProteinSequence() { return PROT; }
    };
};
const graph = {
    track: [], setMessage: (m) => said.push(m), setResultMessage: (m) => said.push(m),
    wake() { }, rescale() { }, pushOntoHistory() { }, showSideMenu() { }, showWindowMenu() { },
    animateTo() { }, deselectAllTracks() { }, setMouseMode() { }, canvas: { width: 1200 },
    X: (x) => x, Y: (y) => y
};
const last = () => said[said.length - 1] || '';

const open = async (t) => {
    shown = []; said.length = 0;
    graph.track = [t];
    await load('baja/manchester/menu/selected-sequence-menu.js', graph, t, {});
    const top = shown[0] || [];
    const seq = top.find((r) => /^Sequence/.test(r.label || ''));
    shown = [];
    await seq.click();
    const items = shown[shown.length - 1] || [];
    const copyRow = items.find((r) => /^Copy /.test(r.label || ''));
    shown = [];
    await copyRow.click();
    return { seqItems: items, copyItems: shown[shown.length - 1] || [] };
};

(async () => {
    setClip('ok');
    const t = mkTrack();
    const { seqItems, copyItems } = await open(t);
    const row = (p) => copyItems.find((r) => r.label && r.label.indexOf(p) === 0);

    // ---- THE DRAWER ---------------------------------------------------------------------
    ok(!!seqItems.find((r) => /^Copy /.test(r.label || '')), 'Sequence has a Copy drawer');
    ok(!seqItems.some((r) => /^Copy sequence$/.test(r.label || '')),
        'and the loose copy rows are no longer at that level');
    ok(!!row('Sequence'), 'the drawer copies the nucleotides');
    ok(!!row('Reverse complement'), 'and the reverse complement');
    ok(!!row('Peptide'), 'and the protein, which is what was missing');
    ok(!!row('Sequence as FASTA') && !!row('Peptide as FASTA'), 'with FASTA for both');

    // The counts are in the labels, in the right units.
    ok(/30 nt/.test(row('Sequence').label), 'the nucleotide row says how many nt');
    ok(/10 aa/.test(row('Peptide').label), 'and the peptide row how many aa, not nt');

    // ---- THE PROTEIN IS THE ONE ON SCREEN -------------------------------------------------
    // 1000..1030 covers ten whole codons: residue n's third base sits at 1002+3n, so the
    // last one that fits is n=9. A three-frame translation of the bases in that span would
    // give something else entirely, which is the whole point.
    await row('Peptide').click();
    ok(clip === PROT.slice(0, 10), 'the peptide copied is read off the ORF: ' + JSON.stringify(clip));
    ok(/Copied peptide \(10 aa\)/.test(last()), 'and reported in residues');
    const bases = t.getSequenceRange(1000, 1030);
    ok(clip !== bases, 'not the bases that happen to lie under the selection');

    await row('Sequence').click();
    ok(clip === bases, 'the nucleotide row copies exactly the selected bases');
    ok(/Copied selection \(30 nt\)/.test(last()), 'reported in bases');

    await row('Reverse complement').click();
    ok(clip === bases.split('').reverse().map((b) => ({ A: 'T', T: 'A', G: 'C', C: 'G' }[b] || 'N')).join(''),
        'and the reverse complement is the reverse complement');

    // ---- FASTA CARRIES ITS PROVENANCE -----------------------------------------------------
    // A bare block of letters pasted somewhere else has lost which gene, which coordinates
    // and which strand it came from.
    await row('Sequence as FASTA').click();
    const lines = clip.split('\n');
    ok(lines[0].startsWith('>DNM1'), 'the FASTA header names the track');
    ok(/chr9:1000-1030/.test(lines[0]), 'and where it came from');
    ok(/\(\+\)/.test(lines[0]), 'and which strand');
    ok(/nt 30 nt/.test(lines[0]), 'and what and how much');
    ok(lines[1] === bases, 'with the sequence under it');
    ok(lines.every((l, i) => i === 0 || l.length <= 60), 'wrapped at 60, which is what reads FASTA');

    await row('Peptide as FASTA').click();
    ok(/^>DNM1 /.test(clip) && /protein 10 aa/.test(clip), 'the protein FASTA says it is protein');
    ok(clip.split('\n')[1] === PROT.slice(0, 10), 'with the residues under it');

    // A minus-strand track says so in the header rather than quietly claiming plus.
    const m = mkTrack();
    m.strand = -1;
    const mm = await open(m);
    await mm.copyItems.find((r) => /^Sequence as FASTA/.test(r.label)).click();
    ok(/\(-\)/.test(clip.split('\n')[0]), 'a minus-strand track is labelled minus');

    // ---- NO ORF, NO PEPTIDE ROW -----------------------------------------------------------
    const bare = mkTrack();
    bare.orf = null;
    const nb = await open(bare);
    ok(!nb.copyItems.some((r) => /^Peptide/.test(r.label || '')),
        'a selection with no coding bases is offered no peptide row at all');
    ok(nb.copyItems.some((r) => /^Sequence/.test(r.label || '')), 'but the nucleotides are still there');

    // ---- A FAILED COPY SAYS SO -------------------------------------------------------------
    setClip('reject');
    const f = await open(mkTrack());
    await f.copyItems.find((r) => /^Sequence /.test(r.label)).click();
    ok(!/Copied/.test(last()), 'a refused copy does not claim to have copied');
    ok(/Could not copy selection/.test(last()), 'it says what did not go');
    ok(/not focused/.test(last()), 'and why, in the browser\'s own words');

    setClip('absent');
    const g2 = await open(mkTrack());
    await g2.copyItems.find((r) => /^Sequence /.test(r.label)).click();
    ok(!/Copied/.test(last()),
        'and with no clipboard at all it still does not claim a copy that never happened');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
