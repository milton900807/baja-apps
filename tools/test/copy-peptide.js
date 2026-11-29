// THE PEPTIDE, COPIED, AND SAID SO.
//
//     node tools/test/copy-peptide.js
//
// A copy is the one action whose failure is invisible until much later: nothing on screen
// changes either way, and you find out at the paste, somewhere else, with no idea why.
// navigator.clipboard.writeText rejects on an insecure origin, an unfocused document and a
// declined permission, and the callers around this app were dropping that promise.
//
// So three things are driven for real here: that the peptide taken is the one the canvas
// draws (the cdsi walk, not a translation of the bases), that the copy falls back and then
// reports, and that the residue menu's own row does both and names its refusal.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.window = { env: { apiUrl: '' } };
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

// A clipboard that can be told how to fail, and a document that can host the fallback.
let wrote = null, cmdWrote = null;
const setClipboard = (mode) => {
    wrote = null; cmdWrote = null;
    // Node 22 ships a built-in `navigator`, and a plain assignment to it does nothing at
    // all -- which is why this test first reported the fallback path working perfectly and
    // the real clipboard never being reached.
    Object.defineProperty(global, 'navigator', {
        configurable: true, writable: true,
        value: (mode === 'absent') ? {} : {
            clipboard: {
                writeText: async (s) => {
                    if (mode === 'reject') throw new Error('Document is not focused');
                    wrote = s;
                }
            }
        }
    });
};
const body = { children: [], appendChild(n) { this.children.push(n); n.parentNode = this; }, removeChild(n) { this.children = this.children.filter((c) => c !== n); } };
global.document = {
    body: body,
    createElement: () => ({ style: {}, value: '', setAttribute() { }, select() { }, setSelectionRange() { } }),
    execCommand: (c) => { if (global.__execOk === false) return false; cmdWrote = c; return true; }
};

// A track shaped like the real one: cdsi is a list of CODON RECORDS, three per codon, and
// the amino acid sits on the ci === 2 entry. Anything that treats an entry as a coordinate
// gets this wrong, which is how "0-0" reached a message once before.
const mkTrack = (prot, from) => {
    const cdsi = [];
    let i = from;
    for (const aa of prot) {
        cdsi.push({ codon_index: cdsi.length / 3, ci: 0, index: i, aa: '' });
        cdsi.push({ codon_index: cdsi.length / 3, ci: 1, index: i + 1, aa: '' });
        cdsi.push({ codon_index: cdsi.length / 3, ci: 2, index: i + 2, aa: aa });
        i += 3;
    }
    return {
        name: 'DNM1', orf: { sequence: prot, cdsi: cdsi },
        getPeptideFromORF(a, b) {
            let p = '';
            for (const c of this.orf.cdsi) {
                if (c.index >= Math.floor(a) && c.index <= Math.floor(b) && c.ci === 2 && c.aa.length === 1) p += c.aa;
            }
            return p;
        }
    };
};

(async () => {
    const PROT = 'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ';

    // ---- THE WHOLE PROTEIN, FROM THE WALK THE CANVAS DRAWS -----------------------------
    const t = mkTrack(PROT, 1000);
    const p = await load('baja/bio/orfs/track-peptide.js', t);
    ok(p.seq === PROT, 'the whole peptide comes back, first residue to last');
    ok(p.n === PROT.length, 'with its length');
    ok(!p.why, 'and no refusal');
    ok(!p.note, 'and nothing to warn about when the stored protein agrees');

    // The span is read off cdsi, not guessed: a track whose codons start somewhere other
    // than zero still gives all of them.
    const far = mkTrack(PROT, 128225948);
    ok((await load('baja/bio/orfs/track-peptide.js', far)).seq === PROT,
        'and the span is taken from the codons themselves, wherever they sit');

    // ---- WHEN THERE IS NOTHING TO TAKE -------------------------------------------------
    const none = await load('baja/bio/orfs/track-peptide.js', { name: 'X', orf: null });
    ok(none.seq === '' && /no ORF yet/.test(none.why), 'a track with no ORF refuses by name');
    ok(/Recalculate ORF/.test(none.why), 'and says what would make one');
    const empty = await load('baja/bio/orfs/track-peptide.js',
        { name: 'X', orf: { sequence: '', cdsi: [{ ci: 0, index: 5, aa: '' }] }, getPeptideFromORF: () => '' });
    ok(empty.seq === '' && /amino acid/.test(empty.why), 'codon records carrying no residue refuse by name');

    // ---- WHEN THE TWO COPIES OF THE PROTEIN DISAGREE -----------------------------------
    const dis = mkTrack(PROT, 1000);
    dis.orf.sequence = PROT.slice(0, 10);
    const pd = await load('baja/bio/orfs/track-peptide.js', dis);
    ok(pd.seq === PROT, 'the codon walk wins, because that is what the canvas draws');
    ok(/disagree/.test(pd.note), 'and the disagreement is reported rather than resolved quietly');

    // A trailing stop on the stored protein is not a disagreement.
    const star = mkTrack(PROT, 1000);
    star.orf.sequence = PROT + '*';
    ok(!(await load('baja/bio/orfs/track-peptide.js', star)).note,
        'a trailing stop on the stored protein is not reported as a disagreement');

    // ---- AN EXON MOVED AND THE CDS HAS NOT CAUGHT UP -----------------------------------
    const stale = mkTrack(PROT, 1000);
    stale.__exonsChanged_transient_ = true;
    const ps = await load('baja/bio/orfs/track-peptide.js', stale);
    ok(ps.seq === PROT, 'a stale track still hands over what it has');
    ok(/before that change/.test(ps.note), 'and says it is the protein from before the exon changed');
    ok(!/^$/.test(ps.note) && !ps.why, 'said rather than refused: reading should not rewrite the track');

    // ---- THE COPY ITSELF ---------------------------------------------------------------
    setClipboard('ok');
    let r = await load('baja/lib/copy-text.js', PROT, 'peptide');
    ok(r.ok && wrote === PROT, 'the clipboard gets the text');
    ok(r.how === 'clipboard' && r.n === PROT.length, 'and the result says how and how much');

    // A REJECTED WRITE FALLS BACK rather than vanishing.
    setClipboard('reject');
    global.__execOk = true;
    r = await load('baja/lib/copy-text.js', PROT, 'peptide');
    ok(r.ok && r.how === 'execCommand', 'a rejected clipboard write falls back to the old way');
    ok(cmdWrote === 'copy', 'which really ran');
    ok(body.children.length === 0, 'and left no textarea behind');

    // BOTH REFUSED: a reason, and the FIRST one, which is the informative one.
    setClipboard('reject');
    global.__execOk = false;
    r = await load('baja/lib/copy-text.js', PROT, 'peptide');
    ok(!r.ok, 'when both refuse, the copy reports failure');
    ok(/not focused/.test(r.why), 'naming why the real clipboard refused, not just the fallback');
    ok(body.children.length === 0, 'and still left no textarea behind');
    global.__execOk = true;

    setClipboard('ok');
    r = await load('baja/lib/copy-text.js', '', 'peptide');
    ok(!r.ok && /nothing to copy/.test(r.why), 'copying nothing is a refusal, not a success');

    // ---- THE ROW ON THE RESIDUE MENU ---------------------------------------------------
    // Built from the real file: the array literal the menu assembles, run with the same
    // exec and a track and graph of our own.
    const src = fs.readFileSync('baja/manchester/menu/mouse-over-highlight.js', 'utf8');
    const a0 = src.indexOf('                            let __pepLen = 0;');
    const a1 = src.indexOf('\n                            ];', a0);
    ok(a0 > 0 && a1 > a0, 'the residue menu block was found in the file');
    const block = src.slice(a0, a1 + 31);
    const build = new AF('exec', 'track', 'graph', '__res', 'mergedMenu',
        block + '\nreturn mergedMenu.items;');

    const said = [];
    const graph = { setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m), pushOntoHistory() { } };
    const last = () => said[said.length - 1] || '';

    let items = await build(load, t, graph, 'Ser467 (TCC)', { items: [] });
    const copyRow = items.find((i) => i.label && /^Copy peptide sequence/.test(i.label));
    ok(!!copyRow, 'the residue menu has a row that copies the peptide');
    ok(/33 aa/.test(copyRow.label), 'and says how long it is before it is pressed');
    ok(items.some((i) => i.label === 'Update ORF'), 'and Update ORF is still there');
    ok(items[0] && items[0].header, 'under the residue it was opened on');

    setClipboard('ok');
    await copyRow.click();
    ok(wrote === PROT, 'pressing it copies the whole protein, not the one residue');
    ok(/Copied the 33 aa DNM1 peptide/.test(last()), 'and says what went');

    // A REFUSED COPY IS NAMED. This is the case that used to be invisible.
    setClipboard('reject');
    global.__execOk = false;
    await copyRow.click();
    ok(/could not be copied/.test(last()) && /not focused/.test(last()),
        'a copy the browser refuses is reported, with the reason');
    global.__execOk = true;

    // NO PEPTIDE, NO SILENT EMPTY CLIPBOARD.
    setClipboard('ok');
    items = await build(load, { name: 'X', orf: null }, graph, 'Ser1', { items: [] });
    const row2 = items.find((i) => i.label && /^Copy peptide sequence/.test(i.label));
    ok(!/aa/.test(row2.label), 'with no ORF the row does not claim a length');
    await row2.click();
    ok(wrote === null, 'and pressing it puts nothing on the clipboard');
    ok(/Nothing was copied/.test(last()) && /no ORF yet/.test(last()), 'and says why');

    // THE STALE NOTE REACHES THE USER, rather than stopping at the accessor.
    setClipboard('ok');
    items = await build(load, stale, graph, 'Ser467', { items: [] });
    await items.find((i) => /^Copy peptide sequence/.test(i.label || '')).click();
    ok(wrote === PROT, 'a stale track still copies');
    ok(/before that change/.test(last()), 'and the warning is said, not swallowed');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
