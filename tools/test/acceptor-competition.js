// WHAT COMPETES WITH AN EXON'S ACCEPTOR, AND IN WHICH DIRECTION.
//
//     node tools/test/acceptor-competition.js
//
// Three things here are quiet when they are wrong:
//
//   - LEAVING THE INCUMBENT OUT. acceptor-candidates.js excludes annotated acceptors on
//     purpose, and a competition measured that way reports the top rival as the winner of a
//     contest with one entrant. The annotated acceptor has to be ranked with the rest.
//   - THE SIGN. An acceptor upstream of this one extends the exon; one downstream truncates
//     it. Both are "a competing acceptor" and they are opposite events.
//   - THE MINUS STRAND. Two bases on in transcript order is x - 2 there, and getting it
//     wrong puts every shift out by four -- which still reads as a plausible number, and
//     flips in-frame to out-of-frame.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let STUB = {};
const load = async (p, ...a) => {
    if (Object.prototype.hasOwnProperty.call(STUB, p)) return STUB[p](...a);
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

const run = (track, exon, o) => load('baja/bio/splicing/acceptor-competition.js', track, exon, o || {});

// ---- a plus-strand exon at 1000..1200, acceptor AG at 998/999 ---------------------------
const PLUS_EXON = { name: 'exon 4', xi: 1000, xf: 1200, type: 'Exon' };
const plusScan = async () => ({
    ok: true, plus: true, exonNo: 4,
    authentic: { ag: [998, 999], reads: 'AG', intact: true }
});
// The annotated acceptor, a strong rival 60 bases upstream in the intron, a weak one inside
// the exon, and one far outside the window that must not be counted.
const PLUS_PROFILE = {
    acceptor: [
        [998, 0.61],      // the annotated acceptor itself
        [938, 0.88],      // 60 upstream, in the intron -> would EXTEND the exon
        [1040, 0.22],     // 42 downstream, inside the exon -> would TRUNCATE it
        [1057, 0.95],     // 59 downstream, inside the exon, and the strongest thing here
        [5000, 0.99]      // far outside the window
    ],
    donor: []
};

(async () => {
    STUB = {
        'baja/bio/splicing/ag-scan.js': plusScan,
        'baja/bio/splicing/sites-profile.js': async () => ({ ok: true, acceptor: PLUS_PROFILE.acceptor, donor: [] })
    };

    let r = await run({ name: 'STMN2', strand: 1 }, PLUS_EXON, { window: 300 });
    ok(r.ok, 'it runs: ' + (r.reason || ''));

    // ---- THE INCUMBENT IS IN THE RANKING -------------------------------------------------
    ok(r.authentic && r.authentic.score === 0.61,
        'the annotated acceptor has its own score in the result: ' + JSON.stringify(r.authentic && r.authentic.score));
    const self = r.rows.filter((x) => x.isAuthentic);
    ok(self.length === 1, 'and appears exactly once in the rows, flagged as itself');
    ok(r.outOf === 4, 'four scored positions inside the window, the far one excluded: ' + r.outOf);

    // ---- WHO WINS, AND BY HOW MUCH -------------------------------------------------------
    ok(r.rival && r.rival.x === 1057, 'the strongest rival is the 0.95 at 1057: ' + (r.rival && r.rival.x));
    ok(Math.abs(r.margin - (0.61 - 0.95)) < 1e-9, 'the margin is negative: ' + r.margin);
    ok(/outscored/i.test(r.verdict), 'and the verdict says it is outscored: ' + r.verdict);
    ok(r.authentic.rank === 3, 'the acceptor ranks third of the four: ' + r.authentic.rank);

    // ---- DIRECTION, NAMED ----------------------------------------------------------------
    const at = (x) => r.rows.find((y) => y.x === x);
    ok(/upstream/.test(at(938).side) && at(938).where === 'in the intron',
        '938 is upstream in the intron: ' + at(938).side);
    ok(at(938).shift === -60, 'using it would extend the exon by 60 bases: ' + at(938).shift);
    ok(/downstream/.test(at(1057).side) && at(1057).where === 'inside the exon',
        '1057 is downstream inside the exon: ' + at(1057).side + ', ' + at(1057).where);
    ok(at(1057).shift === 59, 'using it would truncate the exon by 59 bases: ' + at(1057).shift);
    // 59 is not a multiple of three; 60 is. The frame call has to follow the distance.
    ok(at(1057).inFrame === false && at(938).inFrame === true,
        'frame follows the distance: 59 shifts it, 60 does not');

    // ---- TWO DENOMINATORS ----------------------------------------------------------------
    // Inside the window the acceptor is third of four. Across the track it also sits under
    // the 0.99 that the window excluded, so the two percentiles are not the same number --
    // which is the whole reason both are reported.
    ok(at(998).percentile_window !== at(998).percentile_track,
        'the window rank and the track rank differ: ' + at(998).percentile_window
        + ' vs ' + at(998).percentile_track);
    ok(r.scored_on_track === 5, 'the track denominator is every scored position: ' + r.scored_on_track);

    // ---- IT IS NOT PSI, AND SAYS SO ------------------------------------------------------
    ok(/not PSI/i.test(r.scale) && /not PSI/i.test(r.note),
        'the scale and the note both say this is site strength and not PSI');
    ok(!/\bPSI\b/.test(r.headline), 'and the headline does not call a site score a PSI');

    // ---- THE MINUS STRAND ----------------------------------------------------------------
    // Same geometry mirrored: the exon runs 1200 down to 1000 in transcript order, its
    // acceptor AG is at 1202/1201, and two bases on in transcript order is x - 2.
    STUB['baja/bio/splicing/ag-scan.js'] = async () => ({
        ok: true, plus: false, exonNo: 4,
        authentic: { ag: [1202, 1201], reads: 'AG', intact: true }
    });
    STUB['baja/bio/splicing/sites-profile.js'] = async () => ({
        ok: true, donor: [],
        acceptor: [[1202, 0.61], [1262, 0.88], [1143, 0.95]]
    });
    r = await run({ name: 'STMN2', strand: -1 }, { name: 'exon 4', xi: 1000, xf: 1200 }, { window: 300 });
    ok(r.ok, 'it runs on a minus-strand exon: ' + (r.reason || ''));
    const m = (x) => r.rows.find((y) => y.x === x);
    ok(m(1202).shift === 0, 'the annotated acceptor shifts the exon by nothing: ' + m(1202).shift);
    ok(/upstream/.test(m(1262).side) && m(1262).shift === -60,
        '1262 is upstream and extends the exon by 60: ' + m(1262).side + ', ' + m(1262).shift);
    ok(/downstream/.test(m(1143).side) && m(1143).shift === 59,
        '1143 is downstream and truncates it by 59: ' + m(1143).side + ', ' + m(1143).shift);
    ok(m(1143).inFrame === false && m(1262).inFrame === true,
        'and the frame call on the minus strand matches the plus-strand one');

    // ---- THE WINDOW IS A WINDOW ----------------------------------------------------------
    STUB['baja/bio/splicing/ag-scan.js'] = plusScan;
    STUB['baja/bio/splicing/sites-profile.js'] = async () => ({ ok: true, donor: [], acceptor: PLUS_PROFILE.acceptor });
    r = await run({ name: 'STMN2', strand: 1 }, PLUS_EXON, { window: 50 });
    ok(r.ok && r.outOf === 2, 'a 50-base window holds only the acceptor and the 1040: ' + r.outOf);
    ok(r.rival && r.rival.x === 1040, 'so the rival is the weak one inside the exon: ' + (r.rival && r.rival.x));
    ok(/strongest site in the window|ahead/i.test(r.verdict),
        'and now the acceptor wins its window: ' + r.verdict);

    // ---- A SITE THE MODEL DID NOT SCORE --------------------------------------------------
    // Reported, not hidden. Dropping the incumbent silently would hand back the top rival as
    // the winner of a one-horse race.
    STUB['baja/bio/splicing/sites-profile.js'] = async () => ({
        ok: true, donor: [], acceptor: [[938, 0.88], [1057, 0.95]]
    });
    r = await run({ name: 'STMN2', strand: 1 }, PLUS_EXON, { window: 300 });
    ok(r.ok && r.authentic.score === null && /not.*scored/i.test(r.headline),
        'an unscored annotated acceptor is said out loud: ' + r.headline);
    ok(!r.rows.some((x) => x.isAuthentic), 'and no other row is mislabelled as the acceptor');

    // ---- TWO SATURATED SITES ARE NOT A RANKING -------------------------------------------
    // The real case that made this readable: a 0.9998 acceptor with a 0.9993 site 160 nt
    // upstream. Rank 1 of 4 and "level with a competing site" read as a contradiction, and
    // neither said WHICH site. A gap of 0.0005 between two scores crowded against 1.0 is not
    // something the model resolves, and the verdict now says that rather than awarding a
    // rank on it.
    STUB['baja/bio/splicing/ag-scan.js'] = plusScan;
    STUB['baja/bio/splicing/sites-profile.js'] = async () => ({
        ok: true, donor: [], acceptor: [[998, 0.9998], [838, 0.9993], [746, 0.0872], [1246, 0.0843]]
    });
    r = await run({ name: 'STMN2', strand: 1 }, PLUS_EXON, { window: 300 });
    ok(r.ok && r.authentic.rank === 1, 'the acceptor still ranks first: ' + r.authentic.rank);
    ok(/top of the model/i.test(r.verdict), 'but the verdict says they are both at the top: ' + r.verdict);
    ok(/160 nt upstream/.test(r.verdict), 'and names the site and its distance: ' + r.verdict);
    ok(r.lines.some((l) => /not a gap the model can be read as resolving/i.test(l)),
        'and a line says the ranking between them means nothing');
    ok(r.lines.some((l) => /TWO strong acceptors/.test(l)),
        'while saying what it does mean: two strong acceptors here');

    // A clear win still reads as a clear win, so the wording above is not applied to
    // everything: 0.95 against 0.22 is a real difference the model does resolve.
    STUB['baja/bio/splicing/sites-profile.js'] = async () => ({
        ok: true, donor: [], acceptor: [[998, 0.95], [838, 0.22]]
    });
    r = await run({ name: 'STMN2', strand: 1 }, PLUS_EXON, { window: 300 });
    ok(/strongest site in the window/i.test(r.verdict) && !/top of the model/i.test(r.verdict),
        'a real margin is still called a win: ' + r.verdict);

    // ---- BOTH BASES OF ONE AG ARE ONE SITE -----------------------------------------------
    // The model scores positions, so 998 and 999 -- the A and the G of the same acceptor --
    // can both come back. Counting the second as a competitor makes the site a rival to
    // itself and reports a margin of a few hundredths as competition.
    STUB['baja/bio/splicing/ag-scan.js'] = plusScan;
    STUB['baja/bio/splicing/sites-profile.js'] = async () => ({
        ok: true, donor: [], acceptor: [[998, 0.61], [999, 0.58], [1040, 0.22]]
    });
    r = await run({ name: 'STMN2', strand: 1 }, PLUS_EXON, { window: 300 });
    ok(r.ok && r.rows.filter((x) => x.isAuthentic).length === 1,
        'exactly one row is the acceptor, the better-scoring of the two bases');
    ok(r.authentic.score === 0.61, 'and it is the 0.61, not the 0.58: ' + r.authentic.score);
    ok(/the same AG/.test((r.rows.find((x) => x.x === 999) || {}).side || ''),
        'the other base is named as the same AG: ' + (r.rows.find((x) => x.x === 999) || {}).side);
    ok(r.rival && r.rival.x === 1040,
        'and the rival is a different site, not the acceptor\u2019s own other base: '
        + (r.rival && r.rival.x));
    ok(Math.abs(r.margin - (0.61 - 0.22)) < 1e-9, 'so the margin is against that: ' + r.margin);

    // ---- REFUSALS KEEP THEIR OWN REASONS -------------------------------------------------
    STUB['baja/bio/splicing/ag-scan.js'] = async () => ({
        ok: false, reason: 'This is the first exon, so it has no acceptor to destroy: its 5′ end is the '
            + 'transcription start, not a splice site.'
    });
    r = await run({ name: 'STMN2', strand: 1 }, PLUS_EXON, {});
    ok(!r.ok && /first exon/.test(r.reason),
        'the first exon is refused in ag-scan.js’s own words: ' + r.reason);

    STUB['baja/bio/splicing/ag-scan.js'] = plusScan;
    STUB['baja/bio/splicing/sites-profile.js'] = async () => ({ ok: false, reason: 'that sequence is spliced' });
    r = await run({ name: 'STMN2', strand: 1 }, PLUS_EXON, {});
    ok(!r.ok && /spliced/.test(r.reason),
        'and the model’s own refusal is passed through, not replaced: ' + r.reason);

    STUB['baja/bio/splicing/sites-profile.js'] = async () => ({ ok: true, donor: [], acceptor: [[5000, 0.9]] });
    r = await run({ name: 'STMN2', strand: 1 }, PLUS_EXON, { window: 300 });
    ok(!r.ok && /within 300 bases/i.test(r.reason) && /wider window/i.test(r.reason),
        'an empty window says so and says what would change it: ' + r.reason);

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
