// THE READING FRAME, WORKED OUT AGAIN FROM WHAT THE TRACK NOW HOLDS.
//
//     node tools/test/recalculate-orf.js
//
// The ORF is derived: the exon annotations and the sequence decide it, and the track
// computes it once. Everything that edits either of those leaves a protein on screen that
// was computed before the edit, and nothing marks it stale because nothing knows it is --
// it looks exactly like a protein that has just been worked out.
//
// Which is why "Recalculated." would be the least useful possible answer. The question
// behind the click is whether the frame moved, by how much, and whether the protein got
// shorter, which is what a premature stop looks like. A run that changes nothing has to
// say so too, since no change is usually the thing being checked for.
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

const said = [];
const graph = { setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m),
    wake() { }, rescale() { }, pushOntoHistory() { this.history = (this.history || 0) + 1; } };
const last = () => said[said.length - 1] || '';

const idx = (from, n) => Array.from({ length: n }, (_, i) => from + i);
const mkTrack = (orf, next) => ({
    name: 'DNM1', sequence: 'A'.repeat(4000), orf: orf,
    generateORF() { this.orf = (typeof next === 'function') ? next() : next; }
});
const run = (t) => load('baja/bio/orfs/recalculate-orf.js', graph, t, {});

(async () => {
    // ---- NOTHING CHANGED IS AN ANSWER -----------------------------------------------------------
    const same = { sequence: 'M'.repeat(100), cdsi: idx(1000, 300) };
    let t = mkTrack({ sequence: 'M'.repeat(100), cdsi: idx(1000, 300) }, same);
    said.length = 0;
    let r = await run(t);
    ok(r.ok && r.changed === false, 'an unchanged frame reports no change');
    ok(/100 aa from 300 nt/.test(last()), 'with the shape of it: ' + last().slice(0, 50));
    ok(/1,000–1,299/.test(last()),
       'and where the coding sequence runs, read out of the codon records rather than '
       + 'printed as 0–0: ' + (/of coding sequence[^.]*/.exec(last()) || [''])[0]);
    ok(/Identical to the protein that was already there/.test(last()),
       'said as a finding, which is usually the thing being checked for');
    ok(graph.history === 1, 'history is taken first, so undo puts the previous frame back');

    // ---- A FRAMESHIFT IS THE THING WORTH PRINTING -------------------------------------------------
    t = mkTrack({ sequence: 'M'.repeat(100), cdsi: idx(1000, 300) },
        { sequence: 'M'.repeat(40), cdsi: idx(1000, 121) });
    said.length = 0;
    r = await run(t);
    ok(r.changed === true && r.frameShift === true, 'a frame shift is reported as one');
    ok(/100 aa → 40 aa \(-60\)/.test(last()), 'with the protein change: ' + last().slice(-220, -120));
    ok(/not a multiple of three/.test(last()), 'and why everything downstream moves');
    ok(/premature stop looks like/.test(last()),
       'plus what a shorter protein usually means, and where to ask about NMD');

    // A change that keeps the frame is a different statement and gets a different sentence.
    t = mkTrack({ sequence: 'M'.repeat(100), cdsi: idx(1000, 300) },
        { sequence: 'M'.repeat(110), cdsi: idx(1000, 330) });
    said.length = 0;
    r = await run(t);
    ok(r.frameShift === false && /a multiple of three, so the frame downstream is unchanged/.test(last()),
       'a multiple of three is said to keep the frame: ' + last().slice(-130, -40));
    ok(!/premature stop/.test(last()), 'and a longer protein is not called a premature stop');

    // ---- NO FRAME AT ALL IS NOT A FAILURE -----------------------------------------------------------
    t = mkTrack({ sequence: 'M'.repeat(100), cdsi: idx(1000, 300) }, null);
    said.length = 0;
    r = await run(t);
    ok(r.ok === true, 'a track that yields no frame is still a successful run');
    ok(/not a failure of the calculation/.test(last()),
       'said as a property of the track: ' + last().slice(-120, -40));
    ok(/Translation annotation/.test(last()), 'naming what it reads, so there is something to fix');

    // ---- AND WHAT IS REFUSED --------------------------------------------------------------------------
    said.length = 0;
    r = await run({ name: 'empty', sequence: '', generateORF() { } });
    ok(!r.ok && /no sequence/.test(r.why), 'no sequence, no frame: ' + r.why.slice(0, 40));
    said.length = 0;
    r = await run({ name: 'plate', sequence: 'ACGT' });
    ok(!r.ok && /does not compute a reading frame/.test(r.why),
       'a track class that has no ORF at all says so rather than throwing');

    // A THROW LEAVES A STALE PROTEIN ON SCREEN, and saying "recalculated" over it would be
    // the one outcome that misleads.
    said.length = 0;
    r = await run({ name: 'DNM1', sequence: 'ACGT', orf: { sequence: 'MMM' },
        generateORF() { throw new Error('no start codon'); } });
    ok(!r.ok && /no start codon/.test(r.why), 'the reason comes through');
    ok(/out of date rather than current/.test(last()),
       'and the protein on screen is declared stale: ' + last().slice(-70));

    // ---- AND ASKED FOR IN WORDS, WITHOUT A ROUND TRIP ---------------------------------------
    // "update ORF peptide sequence on DNM1" came back as "the model declined this request",
    // which is a sentence about a safety classifier and not about the editor: the operation
    // is local, reads two annotations and changes nothing. A request this unambiguous
    // should not be making a round trip at all.
    const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    const i0 = cap.indexOf('if (/\\b(recalculat');
    const i1 = cap.indexOf('const spec = (LIST.find', i0);
    const planner = new Function('raw', 'tracks', cap.slice(i0, i1) + '\nreturn null;');
    const TRACKS = () => [{ name: 'DNM1' }, { name: 'DNM3' }];

    let plan = planner('update orf peptide sequence on dnm1', TRACKS);
    ok(plan && plan.capability === 'recalculate_orf',
       'the words that were declined now plan locally: ' + JSON.stringify(plan));
    ok(plan.args.track === 'DNM1', 'with the track taken from the sentence');
    for (const q of ['recalculate the orf', 'recompute the reading frame',
                     'refresh the peptide sequence', 'redo the translation',
                     're-calculate the cds']) {
        ok(!!planner(q, TRACKS), 'and so does "' + q + '"');
    }
    // NARROW ON PURPOSE. A verb of recalculation AND a noun for the frame, both required,
    // so a sentence merely mentioning a protein still goes to the planner that can read it.
    for (const q of ['show me the protein domains', 'update the variants',
                     'what is the peptide at this snp', 'recalculate the gc content']) {
        ok(planner(q, TRACKS) === null, '"' + q + '" is left to the planner');
    }
    ok(/name: 'recalculate_orf'/.test(cap), 'and the operation exists to be planned');
    ok(/update ORF peptide sequence/.test(cap), 'under the words it was asked for in');

    // ---- AND IT IS ON THE MENU -------------------------------------------------------------------------
    const mo = fs.readFileSync('baja/manchester/menu/mouse-over-highlight.js', 'utf8');
    ok(/Recalculate ORF \/ peptide/.test(mo), 'the Sequence menu offers it');
    ok(mo.indexOf("go('Translate / ORF...'") < mo.indexOf("go('Recalculate ORF / peptide'"),
       'next to Translate / ORF, which is what it is the other half of');

    // AND ON THE EXON MENU, which is the menu open at the moment the question arises:
    // adding an exon, extending one to a new acceptor and deleting one all move the stop,
    // and the protein on screen was worked out before that.
    const mf = fs.readFileSync('baja/manchester/menu/menu-factory.js', 'utf8');
    ok(/label: 'Recalculate ORF \/ peptide'/.test(mf), 'the exon menu offers it too');
    ok(/recalculate-orf\.js/.test(mf), 'through the same module, so both say the same thing');
    ok(mf.indexOf("label: 'Exon details'") < mf.indexOf("label: 'Recalculate ORF / peptide'"),
       'under Exon details, where what the exon IS is answered before what it did');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
