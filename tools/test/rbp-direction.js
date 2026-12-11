// AN EXON, ITS STRAND AND ITS NEIGHBOURS GO TO THE SERVER; A LIST OF CANDIDATES COMES BACK.
//
//     node tools/test/rbp-direction.js
//
// baja/bio/rbp/rbp-direction.js does two things that can each be wrong without failing.
// It decides what to send: the sequence around the exon, which side is upstream, and how
// far each region may run before it hits the next exon. And it decides what to say: which
// rows are candidates, and that they are candidates and not forecasts. The server half is
// tools/test/rbp-direction.py; this is the half that runs in the browser.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
global.log = () => { };
global.EngineMonitor = class { constructor(f) { this.f = f; } };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let sent = null, reply = null, profiled = [], walked = [];
const load = async (p, ...a) => {
    if (p === '/py/bio/rbp/rbp-direction.py') { sent = a; if (reply instanceof Error) throw reply; return reply; }
    if (p === 'baja/lib/work-status.js') return null;
    if (p === 'baja/bio/rbp/rbp-profile.js') { profiled.push(a); return null; }
    if (p === 'baja/bio/splicing/aso-walk.js') { walked.push(a); return null; }
    const src = fs.readFileSync(p, 'utf8');
    let f;
    try { f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {}); }
    catch (e) { return await new AF('exec', 'args', core + '\n' + src)(load, {}); }
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

const mkGraph = () => {
    const g = { said: [], menu: null, title: null };
    g.setMessage = (m) => g.said.push(('' + m).trim());
    g.showSideMenu = (m) => { if (m) g.menu = m; };
    g.openMenuAtPointer = (m, title) => { g.menu = m; g.title = title; };
    return g;
};
// Bases are numbered so a test can tell exactly which ones were sent. End-exclusive, the
// way baja/bio/track-flexi.js does it.
const mkTrack = (strand, exons, len) => {
    const seq = Array.from({ length: len }, (_, i) => 'ACGT'[i % 4]).join('');
    return {
        name: 'GENE', xi: 1000, xf: 1000 + len - 1, strand: 1, sequence: seq,
        annotations: exons.map((e, i) => ({ type: 'Exon', index: i + 1, xi: e[0], xf: e[1], strand: strand })),
        getSequenceRange(a, b) { return seq.slice(Math.max(0, Math.floor(a) - 1000), Math.max(0, Math.floor(b) - 1000)); }
    };
};
const row = (o) => Object.assign({
    rbp: 'PTBP1', region: 'up_prox', direction: 'destabilizes', call: 'single', tier: 'single',
    block_gives: 'keep', blockable: true, core: false, eclip: '',
    tested: true, bound: true, raw: 0.95, specificity: 0.99, vs_shuffle: 1,
    at: 2850, site_lo: 2819, site_hi: 2882
}, o);
const answer = (rows, extra) => Object.assign({
    rows: JSON.stringify(rows), regions: JSON.stringify({ up_distal: 700, up_prox: 300, exon: 150, down_prox: 300, down_distal: 700 }),
    model: 'bajaclip_v3', model_note: '', error: null
}, extra || {});
const run = (g, t, a) => load('baja/bio/rbp/rbp-direction.js', g, {}, t, a);
const captions = (m) => m.filter((x) => x.header).map((x) => x.label);
const rowsOf = (m) => m.filter((x) => !x.header);

(async () => {
    // Three exons: 1500-1600, 3000-3149, 3400-3500 on a 5000 nt track starting at 1000.
    const EXONS = [[1500, 1600], [3000, 3149], [3400, 3500]];

    console.log('what is sent, on the plus strand');
    let t = mkTrack('+', EXONS, 5000), g = mkGraph();
    reply = answer([row({})]);
    await run(g, t, t.annotations[1]);
    ok(sent && sent.length === 9, 'the server is called with the monitor and eight parameters');
    const [, seq, start, strand, orient, lo, hi, up, down] = sent;
    ok(start === '2000' && seq.length === 2150,
        'the exon with 1000 nt either side, and the last base included: ' + start + ', ' + seq.length + ' nt');
    ok(seq === t.sequence.slice(1000, 3150), 'exactly those bases, 2000 to 4149, in track order');
    ok(strand === '1' && orient === 'plus', 'plus strand');
    ok(lo === '3000' && hi === '3149', 'the exon as the annotation has it');
    ok(up === '1399' && down === '250',
        'upstream runs back to the previous exon (1399 nt), downstream to the next (250 nt): ' + up + ', ' + down);

    console.log('the minus strand turns it round');
    t = mkTrack('-', EXONS, 5000); g = mkGraph(); sent = null;
    await run(g, t, t.annotations[1]);
    ok(sent[3] === '-1', 'the strand is the GENE\'s, read off the annotations, not track.strand (which is 1 here)');
    ok(sent[7] === '250' && sent[8] === '1399',
        'so the HIGH side is upstream and the two limits swap: ' + sent[7] + ', ' + sent[8]);

    console.log('an exon at the very end of the track keeps its last base');
    t = mkTrack('+', [[1500, 1600], [5850, 5999]], 5000); g = mkGraph(); sent = null;
    await run(g, t, t.annotations[1]);
    ok(sent && sent[1].length === 1150 && sent[1].slice(-1) === t.sequence.slice(-1),
        'getSequenceRange is end-exclusive, so the request runs one past the exon');
    ok(sent[8] === '', 'and with no exon after it the downstream limit is left to the sequence end');

    console.log('what is said');
    t = mkTrack('+', EXONS, 5000); g = mkGraph();
    reply = answer([
        row({ rbp: 'HNRNPC', tier: 'replicated', call: 'replicated' }),
        row({ rbp: 'MATR3', region: 'down_prox', tier: 'replicated', call: 'replicated' }),
        row({ rbp: 'NSUN2', region: 'up_distal', direction: 'stabilizes', block_gives: 'skip' }),
        row({ rbp: 'QKI', bound: false, raw: 0.1, specificity: 0.4 }),
        row({ rbp: 'ZC3H8', region: 'up_distal', bound: false, tested: false, raw: null, specificity: null, site_lo: null, site_hi: null })
    ]);
    await run(g, t, t.annotations[1]);
    const caps = captions(g.menu), rws = rowsOf(g.menu);
    ok(rws.length === 3, 'three candidates, one per bound and blockable row');
    ok(g.title === 'BajaCLIP', 'opened at the pointer under the model\'s name');
    ok(rws.length === 3 && rws.every((r) => typeof r.click === 'function'),
        'only the proteins predicted to bind are rows: ' + rws.length);
    ok(g.menu.every((x) => !x.header || x.click === undefined),
        'a caption has no click, so it is not drawn as a button that does nothing');
    const iSkip = g.menu.findIndex((x) => x.header && /To PUSH IT OUT/.test(x.label));
    const iKeep = g.menu.findIndex((x) => x.header && /To HOLD IT IN/.test(x.label));
    ok(iSkip > 0 && iKeep > iSkip, 'one heading per goal, push-it-out first');
    ok(/NSUN2/.test(g.menu[iSkip + 1].label),
        'the one protein that HOLDS exons in is the whole push-it-out list: ' + g.menu[iSkip + 1].label);
    ok(/HNRNPC/.test(g.menu[iKeep + 1].label) && /MATR3/.test(g.menu[iKeep + 2].label),
        'and the two that push exons out are what you would block to hold it in');
    ok(/^● HNRNPC/.test(g.menu[iKeep + 1].label) && /^○ NSUN2/.test(g.menu[iSkip + 1].label),
        'both-cell-line calls are marked apart from single ones');
    ok(caps.some((c) => /candidate for an experiment, not a forecast/.test(c)),
        'and the menu says a row is a candidate, not a forecast that the exon moves');
    ok(/1 candidate to push it out, 2 to hold it in, of 4/.test(g.said[g.said.length - 1]),
        'the headline counts the goals apart, against what was scored: ' + g.said[g.said.length - 1]);

    console.log('a candidate opens the two things worth doing with it');
    const cand = rowsOf(g.menu).find((r) => /NSUN2/.test(r.label));
    cand.click();
    ok(g.menu[0].header && /site 2,819 to 2,882/.test(g.menu[0].label),
        'the span an oligo would have to cover is written out: ' + g.menu[0].label);
    profiled = []; walked = [];
    await rowsOf(g.menu).find((r) => /Profile/.test(r.label)).click();
    ok(profiled.length === 1 && profiled[0][4] === 'NSUN2'
        && profiled[0][3].start === 2000 && profiled[0][3].end === 4149,
        'one action profiles the protein over the stretch that was read');
    cand.click();
    const walkRow = rowsOf(g.menu).find((r) => /Walk an 18 nt oligo/.test(r.label));
    ok(captions(g.menu).some((c) => /WEAKENS it/.test(c)),
        'with a note on which way to read the walk when the goal is a skip');
    await walkRow.click();
    ok(walked.length === 1 && walked[0][4] === 18 && walked[0][2][0] === t,
        'the other walks an 18 nt oligo on this track');
    const wr = walked[0][3];
    ok(wr.start <= 2819 - 40 && wr.end >= 2882 + 40, 'over a range that covers the site: ' + JSON.stringify(wr));
    ok(wr.start <= 3000 && wr.end >= 3149,
        'and that still contains the exon, which aso-walk.js refuses to run without');
    g = mkGraph(); reply = answer([row({ site_lo: null, site_hi: null })]);
    await run(g, t, t.annotations[1]);
    rowsOf(g.menu)[0].click();
    walked = [];
    await rowsOf(g.menu).find((r) => /Walk an 18 nt/.test(r.label)).click();
    ok(walked.length === 0 && /nothing to walk/.test(g.said[g.said.length - 1]),
        'a row with no window position says so instead of walking a guessed range');

    console.log('nothing bound is an answer, and is worded as one');
    g = mkGraph(); reply = answer([row({ bound: false, raw: 0.1 })]);
    await run(g, t, t.annotations[1]);
    ok(rowsOf(g.menu).length === 0 && captions(g.menu).some((c) => /^None of the 1 measured/.test(c)),
        'no rows, and the caption says none were predicted to bind');
    ok(captions(g.menu).filter((c) => /none predicted here/.test(c)).length === 2,
        'and both goal headings say so, instead of one of them merely looking empty');

    console.log('a protein predicted here with no measured direction is its own answer');
    // SMN2 exon 7, which is what this section exists for: nothing CALLED binds, and the
    // protein that matters sits in a region the knockdown scan never called.
    g = mkGraph();
    reply = answer([
        row({ rbp: 'HNRNPC', bound: false, raw: 0.1, specificity: 0.4 }),
        row({
            rbp: 'HNRNPA1', region: 'down_prox', tier: 'uncalled', call: '', direction: '',
            block_gives: '', auroc: 0.406, lean: 'destabilizes', bound: true,
            raw: 0.71, specificity: 0.95
        })
    ], { no_head: JSON.stringify(['TRA2B', 'SRSF2']), n_uncalled_scored: 474 });
    await run(g, t, t.annotations[1]);
    let ucaps = captions(g.menu), urows = rowsOf(g.menu);
    ok(/None of the 1 measured protein and region pairs/.test(g.said[g.said.length - 1]),
        'the uncalled row is not counted among the measured pairs: ' + g.said[g.said.length - 1]);
    // Both the status line and the result message, counted rather than read off the end
    // of the list: they go to the same array here, so reading the last one would pass
    // whenever EITHER carried it, and the status line is the one a reader sees first.
    const alsoSaid = g.said.filter((m) => /1 other protein is predicted to bind here with no measured direction/.test(m));
    ok(alsoSaid.length === 2,
        'and both the status line and the result message say it is there, because an empty '
        + 'headline is what gets acted on: ' + alsoSaid.length);
    const iSkip2 = g.menu.findIndex((x) => x.header && /To PUSH IT OUT/.test(x.label));
    const iKeep2 = g.menu.findIndex((x) => x.header && /To HOLD IT IN/.test(x.label));
    const iNone = g.menu.findIndex((x) => x.header && /NO MEASURED DIRECTION/.test(x.label));
    ok(iNone > iKeep2 && iKeep2 > iSkip2, 'it gets its own heading, after both goal lists');
    ok(/\(1\)/.test(g.menu[iNone].label) && /not candidates/.test(g.menu[iNone].label),
        'the heading counts them and says they are not candidates: ' + g.menu[iNone].label);
    ok(!/HNRNPA1/.test(g.menu.slice(iSkip2, iNone).map((x) => x.label).join(' ')),
        'and it is in NEITHER goal list, because blocking it has no measured consequence');
    ok(urows.length === 1 && /^\? HNRNPA1/.test(urows[0].label),
        'one row, marked apart from a call: ' + (urows[0] || {}).label);
    ok(/no measured direction/.test(urows[0].label) && /auroc 0\.41/.test(urows[0].label)
        && /leans to pushing exons out/.test(urows[0].label),
        'carrying what the table did say, so a reader can judge it: ' + urows[0].label);
    ok(ucaps.some((c) => /HNRNPA1 is called upstream only/.test(c) && /ISS-N1/.test(c)),
        'with the case that makes the hole concrete named in a caption');
    ok(ucaps.some((c) => /474 uncalled pairs were scored here/.test(c)),
        'and the uncalled rows the server scored but did not send are counted, not dropped quietly');
    ok(ucaps.some((c) => /no head for TRA2B, SRSF2/.test(c)),
        'and a protein the running model cannot score at all is a third thing, also said');
    urows[0].click();
    ok(g.menu[0].header && /NO DIRECTION WAS MEASURED HERE/.test(g.menu[0].label),
        'opening it leads with that, not with a goal: ' + g.menu[0].label);
    ok(captions(g.menu).some((c) => /no measured consequence to blocking it/.test(c)),
        'and says plainly what is and is not known about the site');
    ok(rowsOf(g.menu).length === 2
        && rowsOf(g.menu).every((r) => /Profile|Walk an 18 nt/.test(r.label)),
        'it still leads to the two exploratory actions, which claim nothing');
    ok(!captions(g.menu).some((c) => /WEAKENS it/.test(c)),
        'but not to the note on reading a walk for a goal, because it has no goal');

    console.log('what could not be read, and which model read it');
    g = mkGraph();
    reply = answer([row({})], {
        regions: JSON.stringify({ up_distal: 0, up_prox: 300, exon: 150, down_prox: 300, down_distal: 0 }),
        model_note: 'The bajaclip_v3 weights are not installed on this server.'
    });
    await run(g, t, t.annotations[1]);
    ok(captions(g.menu).some((c) => /^Not read/.test(c) && /300 to 1,000 nt upstream/.test(c)),
        'a region squeezed out by the next exon is reported as not read');
    ok(captions(g.menu).some((c) => /not installed/.test(c)), 'and a substituted model is said on the menu');

    console.log('refusals say why');
    g = mkGraph(); sent = null;
    await run(g, t, null);
    ok(sent === null && /Point at an exon/.test(g.said[0]), 'no exon: ' + g.said[0]);
    g = mkGraph(); reply = answer([], { error: 'the direction table is not installed beside the model' });
    await run(g, t, t.annotations[1]);
    ok(g.menu === null && /not installed beside the model/.test(g.said[g.said.length - 1]),
        'a server refusal reaches the user in the server\'s words');
    g = mkGraph(); reply = new Error('socket closed');
    await run(g, t, t.annotations[1]);
    ok(/failed: socket closed/.test(g.said[g.said.length - 1]), 'a failed call is reported, not swallowed');
    g = mkGraph(); sent = null;
    const bare = mkTrack('+', EXONS, 5000); bare.getSequenceRange = () => '';
    await run(g, bare, bare.annotations[1]);
    ok(sent === null && /no sequence around this exon/.test(g.said[0]), 'a track with no sequence is not sent');

    console.log('it is on the exon\'s own menu');
    const gm = mkGraph(); gm.showSideMenu = (m) => { if (m) gm.menu = m; };
    const tt = mkTrack('+', EXONS, 5000);
    const models = await load('baja/bio/splicing/exon-ai-models.js', gm, {}, tt, tt.annotations[1]);
    const entry = (models || []).find((m) => /block a site to push this exon out/.test(m.label || ''));
    ok(!!entry && typeof entry.click === 'function', 'Exon, Models lists it');
    sent = null; reply = answer([row({})]);
    await entry.click(); await new Promise((r) => setTimeout(r, 20));
    ok(sent && sent[5] === '3000' && sent[6] === '3149', 'and it runs on the exon that was pointed at');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall assertions passed');
    process.exit(fails ? 1 : 0);
})();
