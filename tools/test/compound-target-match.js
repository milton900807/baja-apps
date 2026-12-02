// IS THE COMPOUND TARGETING THE SEQUENCE THAT IS ACTUALLY UNDER IT?
//
//     node tools/test/compound-target-match.js
//
// "find all compounds that are not allele selective" came back as not-something-we-do. The
// allele_only filter could not answer it: it reads a record the allele-selective designer
// writes, and most compounds on a canvas were never through that designer. The question is
// really about two sequences -- a compound whose target IS the reference under it binds the
// wild-type allele exactly as well as the mutant one, so it discriminates nothing.
//
// The trap is that this is NOT a string comparison, and chem-draw.js has already had and
// fixed the bug: targetSequence is written in whatever orientation the designer was handed,
// so on a PLUS-strand gene the target reads the same as the track and on a MINUS-strand gene
// it is the reverse complement of it. Both are the same biological fact -- the compound
// targets the reference -- and a comparison that assumes one convention calls half the
// library mismatched by the accident of which strand its gene is on. What this pins down is
// that both readings answer the same, that one edited base still reads as one mismatch, and
// that a compound the question CANNOT be answered for is named rather than quietly filed
// under either answer.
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

const COMP = { A: 'T', C: 'G', G: 'C', T: 'A' };
const rc = (s) => s.split('').reverse().map((c) => COMP[c] || c).join('');

// A track that answers for a span the way baja/bio/track.js does: end-exclusive.
const REF = 'ACGTTGCAAGGCTTACGATC';          // 20 bases at 1000..1019
const mkTrack = (seq, xi, name) => ({
    name: name || 'SPTLC2', xi: (xi == null ? 1000 : xi), sequence: (seq == null ? REF : seq).split(''), oligos: [],
    getSequenceRange(start, end) {
        let s = '';
        for (let i = Math.floor(start) - this.xi; i < Math.floor(end) - this.xi; i++) {
            if (this.sequence[i]) s += this.sequence[i];
        }
        return s;
    }
});
// xf is INCLUSIVE, which is what makes the span xf - xi + 1.
const mkOligo = (fields, xi, len) => Object.assign({
    name: 'oligo', xi: (xi == null ? 1000 : xi), xf: (xi == null ? 1000 : xi) + ((len == null ? 20 : len) - 1)
}, fields);

(async () => {
    const M = await load('baja/bio/compound-target-match.js');
    const track = mkTrack();

    // ---- THE SAME SEQUENCE, BOTH WAYS ROUND ------------------------------------------------
    // A PLUS-strand gene: the transcript is the track, so the target reads the same as it.
    let r = M.compare(track, mkOligo({ targetSequence: REF }));
    ok(r.ok && r.same && r.mismatches === 0, 'a target written as the track reads as the same sequence');
    ok(/as written/.test(r.reading), 'in the as-written reading: ' + r.reading);

    // A MINUS-strand gene: the transcript is the reverse complement of the genome, so the
    // SAME fact appears as a completely different string. This is the one a plain string
    // comparison gets wrong, and it is half the library.
    r = M.compare(track, mkOligo({ targetSequence: rc(REF) }));
    ok(r.ok && r.same && r.mismatches === 0,
       'a target written as the reverse complement is the same sequence too, which is what a '
       + 'minus-strand gene looks like: ' + r.mismatches + ' mismatches');
    ok(/complemented/.test(r.reading) && /reversed/.test(r.reading), 'read as such: ' + r.reading);

    // U IS T. An siRNA target in RNA against a DNA track is the same sequence; saying
    // otherwise would make every siRNA a perfect discriminator of everything.
    r = M.compare(track, mkOligo({ targetSequence: rc(REF).replace(/T/g, 'U') }));
    ok(r.ok && r.same, 'an RNA target compares against a DNA track: ' + r.mismatches + ' mismatches');

    // ---- ONE EDITED BASE IS ONE MISMATCH ---------------------------------------------------
    // The allele-selective case: the designer built against the MUTANT, so the target differs
    // from the reference in exactly the discriminating position.
    const mutant = REF.slice(0, 9) + 'A' + REF.slice(10);     // G at index 9 becomes A
    ok(mutant !== REF, 'the mutant target differs from the reference');
    r = M.compare(track, mkOligo({ targetSequence: mutant }));
    ok(r.ok && !r.same && r.mismatches === 1, 'one edited base reads as one mismatch: ' + r.mismatches);
    ok(r.at.length === 1 && r.at[0] === 9,
       'and the position is named rather than counted, so a report can say which base discriminates: '
       + JSON.stringify(r.at));
    ok(r.oriented === true, 'one mismatch in twenty still establishes the reading');

    // Reversed too, which is the minus-strand version of the same design.
    r = M.compare(track, mkOligo({ targetSequence: rc(mutant) }));
    ok(r.ok && !r.same && r.mismatches === 1,
       'and the same design on a minus-strand gene is still ONE mismatch, not twenty: ' + r.mismatches);

    // A compound that agrees with nothing is not quietly reoriented into agreeing.
    r = M.compare(track, mkOligo({ targetSequence: 'AAAAAAAAAAAAAAAAAAAA' }));
    ok(r.ok && !r.same, 'a compound that is not this site at all is not the same sequence');
    ok(r.oriented === false,
       'and the reading is reported as NOT established, so the count is a floor rather than a figure');

    // ---- WHERE THE TARGET COMES FROM ---------------------------------------------------------
    r = M.compare(track, mkOligo({ sequence: rc(REF) }));
    ok(r.ok && r.same, 'a compound with no targetSequence falls back to its own sequence');
    ok(M.targetOf({ targetSequence: 'ACGT', sequence: 'TTTT' }) === 'ACGT',
       'targetSequence wins when both are there, because that is the field the designers write');
    ok(M.targetOf({ targetSequence: '   ', sequence: 'ACGT' }) === 'ACGT',
       'and a blank target is not a target');

    // THE AMBIGUOUS FIELD CANNOT MISLEAD THIS. compound-sequences.js records that o.sequence
    // means two different things depending on which path wrote it -- some store the target,
    // some the antisense of it -- and that a field meaning two things gets ordered wrongly.
    // Here it cannot: the target and its antisense are related by reverse-complement, which
    // is one of the four readings, so BOTH values answer the same.
    for (const [what, seq] of [['the target', REF], ['the antisense of the target', rc(REF)]]) {
        const v = M.compare(track, mkOligo({ sequence: seq }));
        ok(v.ok && v.same, 'with ' + what + ' in o.sequence the answer is the same: same=' + v.same);
    }
    for (const [what, seq] of [['the target', mutant], ['the antisense of the target', rc(mutant)]]) {
        const v = M.compare(track, mkOligo({ sequence: seq }));
        ok(v.ok && !v.same && v.mismatches === 1,
           'and with a mutant ' + what + ' it is one mismatch either way: ' + v.mismatches);
    }

    // ---- WHAT CANNOT BE ANSWERED IS SAID, NOT GUESSED -----------------------------------------
    r = M.compare(track, mkOligo({}));
    ok(!r.ok && /no target sequence/.test(r.why), 'no target sequence, no answer: ' + r.why);

    r = M.compare(mkTrack(''), mkOligo({ targetSequence: REF }));
    ok(!r.ok && /no sequence under it/.test(r.why), 'and no track sequence, no answer: ' + r.why);

    // A COMPOUND SPANNING AN APPLIED DELETION. Its genomic footprint is longer than itself by
    // the bases that were removed, so compared straight everything past the join is out of
    // register -- a block of disagreement that is the offset rather than anything the oligo
    // discriminates. Reporting that as mismatches would be a WRONG answer, not a missing one.
    const spanning = mkOligo({ targetSequence: REF.slice(0, 18) }, 1000, 20);
    r = M.compare(track, spanning);
    ok(!r.ok && /insertion or deletion/.test(r.why),
       'a compound spanning an applied indel is refused rather than reported as mismatched: ' + r.why);
    ok(r.mismatches === undefined, 'with no mismatch count at all, because there is not one to give');

    // Asking past the end of the track is short, not zero.
    r = M.compare(track, mkOligo({ targetSequence: REF }, 1015, 20));
    ok(!r.ok && /bases for a 20-base compound/.test(r.why), 'running off the track is said plainly: ' + r.why);

    // N is unknown, and unknown is not a disagreement.
    r = M.compare(mkTrack('ACGTTGCAANGCTTACGATC'), mkOligo({ targetSequence: REF }));
    ok(r.ok && r.same, 'an N in the reference is not counted as a mismatch');

    // ---- THE PLAIN BOOLEAN -------------------------------------------------------------------
    ok(M.matchesTrack(track, mkOligo({ targetSequence: rc(REF) })) === true, 'matchesTrack says yes');
    ok(M.matchesTrack(track, mkOligo({ targetSequence: mutant })) === false, 'and no');
    ok(M.matchesTrack(track, mkOligo({})) === false,
       'and a compound it cannot read is NOT a match: a maybe must never be swept in as a finding');

    // ---- OVER A SET ---------------------------------------------------------------------------
    const t2 = mkTrack();
    const a = mkOligo({ name: 'wt-binder', targetSequence: REF });
    const b = mkOligo({ name: 'selective', targetSequence: mutant });
    const c = mkOligo({ name: 'no-target' });
    const found = M.scan([{ o: a, t: t2 }, { o: b, t: t2 }, { o: c, t: t2 }]);
    ok(found.same.length === 1 && found.same[0].o === a, 'scan puts the reference-binder in same');
    ok(found.differ.length === 1 && found.differ[0].o === b, 'the discriminator in differ');
    ok(found.unknown.length === 1 && found.unknown[0].o === c,
       'and the unreadable one in its OWN pile rather than folded into differ, which is a '
       + 'different fact and would be trusted as the wrong one');
    ok(!!found.unknown[0].result.why, 'with the reason kept, so a report can name it');

    // ---- AND THE SELECTION ----------------------------------------------------------------------
    const said = [];
    const graph = {
        track: [t2], setMessage: (m) => said.push('' + m), wake() { },
        setSelectedCompounds(s) { this.sel = s; }
    };
    t2.oligos = [a, b, c];
    let out = await load('baja/manchester/menu/select-compounds-on-reference.js', graph, { mode: 'same' });
    ok(out.ok && out.selected === 1, 'the action selects the one that targets the reference: ' + out.selected);
    ok(graph.sel && graph.sel.length === 1 && graph.sel[0].o === a,
       'through setSelectedCompounds, the way the rest of the editor selects compounds');
    ok(/do not discriminate the allele/.test(said.join(' ')), 'and says what was selected and why');
    ok(/could not be compared/.test(said.join(' ')) && /no-target/.test(said.join(' ')),
       'and names the one it could not compare rather than leaving it to be assumed: ' + said.join(' ').slice(-150));
    ok(out.unanswered === 1 && out.unknown[0].name === 'no-target', 'reported back to the caller too');

    said.length = 0;
    out = await load('baja/manchester/menu/select-compounds-on-reference.js', graph, { mode: 'differ' });
    ok(out.selected === 1 && graph.sel[0].o === b, 'differ selects the discriminator instead');

    // NOTHING MATCHED IS A FINDING, and it does not also cost you the selection in hand.
    const t3 = mkTrack();
    t3.oligos = [b];
    const g3 = { track: [t3], setMessage: (m) => said.push('' + m), wake() { }, sel: ['kept'], setSelectedCompounds(s) { this.sel = s; } };
    said.length = 0;
    out = await load('baja/manchester/menu/select-compounds-on-reference.js', g3, { mode: 'same' });
    ok(out.ok && out.selected === 0, 'nothing matched is ok, not an error');
    ok(/nothing that is not allele-selective/.test(said.join(' ')),
       'said as a finding: ' + said.join(' ').slice(0, 120));
    ok(g3.sel[0] === 'kept', 'and the selection in hand is left alone rather than cleared');

    // NOTHING WAS COMPARED IS NOT THE SAME AS NOTHING MATCHED. With every compound
    // unreadable, this announced that they all differ from the sequence under them -- a
    // statement about sequences nobody read. Two messages, and the first one false.
    const t4 = mkTrack();
    t4.oligos = [mkOligo({ name: 'bare-1' }), mkOligo({ name: 'bare-2' })];
    const g4 = { track: [t4], setMessage: (m) => said.push('' + m), wake() { }, setSelectedCompounds(s) { this.sel = s; } };
    said.length = 0;
    out = await load('baja/manchester/menu/select-compounds-on-reference.js', g4, { mode: 'same' });
    ok(out.ok && out.selected === 0 && out.unanswered === 2, 'two unreadable compounds, nothing selected');
    ok(!/differs from the sequence under it/.test(said.join(' ')),
       'and it does NOT claim they differ from a sequence nobody could read: ' + said.join(' '));
    ok(/None could be compared/.test(said.join(' ')), 'it says that nothing could be compared: ' + said.join(' '));

    // FOUND BUT NOT SELECTED is reported too. add mode swallows a throw per compound, so
    // every one failing left the search succeeding and the selection silently unchanged.
    const t5 = mkTrack();
    t5.oligos = [mkOligo({ name: 'wt', targetSequence: REF })];
    const g5 = {
        track: [t5], setMessage: (m) => said.push('' + m), wake() { },
        setSelectedCompounds(s) { this.sel = s; },
        addOligoToSelection() { throw new Error('no'); }
    };
    said.length = 0;
    out = await load('baja/manchester/menu/select-compounds-on-reference.js', g5, { mode: 'same', add: true });
    ok(out.selected === 0, 'nothing made it into the selection');
    ok(/could not add/.test(said.join(' ')) && /selection is unchanged/.test(said.join(' ')),
       'and that is said rather than left to be noticed: ' + said.join(' '));

    // A track name that matches nothing says so instead of selecting everything.
    out = await load('baja/manchester/menu/select-compounds-on-reference.js', graph, { track: 'NOTATRACK' });
    ok(!out.ok && /No compounds on a track matching/.test(out.why), 'an unknown track is named: ' + out.why);

    // ---- THE NEGATION CANNOT BE EXPRESSED THROUGH THE FLAG THAT LOOKS LIKE IT ------------------
    // "select all compounds that are non-allele selective" has an obvious wrong reading:
    // select_compounds with allele_only false. compound-filter acts only when that flag is
    // TRUTHY, so the negation matches every compound and reports "Selected 210 of 210
    // compounds" -- a confident wrong answer rather than a refusal. Through remove_compounds,
    // which shares the same filter, it would DELETE all 210.
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
    const realWindow = global.window, realDoc = global.document;
    global.window = dom.window; global.document = dom.window.document;
    window.env = { apiUrl: '' };
    const capLoad = async (pp, ...aa) => {
        const path = fs.existsSync(pp) ? pp : pp + '.js';
        const src = fs.readFileSync(path, 'utf8');
        let f;
        try { f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(capLoad, {}); }
        catch (e) { return await new AF('exec', 'args', core + '\n' + src)(capLoad, {}); }
        if (typeof f === 'function' && /^class[\s{]/.test(Function.prototype.toString.call(f))) return f;
        return f(...aa);
    };
    global.lion_engine = { exec: (pp, ...aa) => capLoad(pp, ...aa), createIonFunction: (f) => f, getIonFunction: (r) => r };
    const ct = mkTrack();
    ct.oligos = [0, 1].map((i) => ({ name: 'ASO-' + i, xi: 0, xf: 19, targetSequence: REF }));
    const cg = {
        track: [ct], getTracks: () => [ct], canvas: { width: 1200, height: 800 },
        setMessage() { }, setResultMessage() { }
    };
    const CAP = await capLoad('baja/manchester/menu/editor-capabilities.js', cg, {});

    let sp = CAP.preview({ capability: 'select_compounds', args: { allele_only: false } });
    ok(sp.ok, 'the step is understood');
    ok(/cannot select the compounds that are NOT/.test(sp.blocker || ''),
       'but refuses rather than selecting every compound: ' + sp.blocker);
    ok(/compounds_on_reference/.test(sp.blocker || ''),
       'and names the capability that can answer it: ' + (sp.blocker || '').slice(-80));

    // The same filter removes, so the same guard has to be there, where the cost is deletion.
    sp = CAP.preview({ capability: 'remove_compounds', args: { allele_only: false } });
    ok(/cannot select the compounds that are NOT/.test(sp.blocker || ''),
       'and remove_compounds is guarded too, where the no-op would have DELETED all of them');

    // A REAL FILTER IS UNTOUCHED. The guard must not fire on an ordinary request that happens
    // to carry the flag alongside genuine criteria, nor on a plain "select all compounds".
    sp = CAP.preview({ capability: 'select_compounds', args: { allele_only: false, band: 'red' } });
    ok(!sp.blocker, 'a real filter carrying the flag still runs: ' + JSON.stringify(sp.blocker));
    sp = CAP.preview({ capability: 'select_compounds', args: {} });
    ok(!sp.blocker, 'and a plain select-all names no flag, so it is not a negation: ' + JSON.stringify(sp.blocker));
    sp = CAP.preview({ capability: 'select_compounds', args: { allele_only: true } });
    ok(!sp.blocker, 'and asking FOR the selective ones is what the flag does, so it runs');

    global.window = realWindow; global.document = realDoc;
    global.lion_engine = { exec: (pp, ...aa) => load(pp, ...aa) };

    // ---- REACHABLE FROM THE BOX -------------------------------------------------------------------
    const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    ok(/name: 'compounds_on_reference'/.test(cap), 'a prompt can ask for it');
    ok(/not allele selective/.test(cap), 'in the words it came back as not-something-we-do');
    ok(/non-allele selective/.test(cap), 'and in the words it was asked in: non-allele selective');
    ok(/IT DOES NOT NEGATE/.test(cap),
       'and the flag that looks like it could answer it says plainly that it cannot');
    ok(/NOT the allele_only filter/.test(cap),
       'and the summary keeps it apart from the designer-written filter, which answers a different question');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
