// THE SAME QUESTION ACROSS MANY EXONS, AND WHICH ONE IT PICKS OUT.
//
//     node tools/test/acceptor-competition-sweep.js
//
// Three things have to hold or a sweep is worse than no sweep:
//
//   - ONE MODEL CALL. sites-profile.js is the slow part. Twenty exons must not mean twenty
//     requests for the same scores, and -- the quieter half -- every exon has to be ranked
//     against the SAME numbers, which separate calls cannot guarantee.
//   - CONTESTED MEANS SOMETHING. Sorting on margin alone floats an exon whose acceptor
//     scores 0.08 against a 0.07 rival to the top: two positions that are not splice sites
//     at all, ranked above the 0.99-against-0.96 that actually moves.
//   - WHAT COULD NOT BE MEASURED STAYS ON THE SCREEN. Fifteen rows for eighteen exons reads
//     as a complete answer.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let STUB = {}, calls = [];
const load = async (p, ...a) => {
    calls.push({ path: p, args: a });
    if (Object.prototype.hasOwnProperty.call(STUB, p)) return STUB[p](...a);
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

// Four exons at 1000, 3000, 5000 and 7000, each 200 long, acceptor AG two bases before.
const EXONS = [1000, 3000, 5000, 7000].map((x, i) => ({
    name: 'exon ' + (i + 1), xi: x, xf: x + 200, type: 'Exon'
}));
const TRACK = { name: 'STMN2', strand: 1, sequence: 'A', annotations: EXONS };

// exon 1: a real contest, 0.97 acceptor against a 0.96 rival 80 nt upstream.
// exon 2: a clear acceptor, 0.99 against 0.05.
// exon 3: two positions that are not splice sites, 0.08 against 0.07 -- the smallest margin
//         of the lot, and the one that must NOT be called contested.
// exon 4: refuses, as the first exon of a transcript does.
const PROFILE = {
    acceptor: [
        [998, 0.97], [918, 0.96],
        [2998, 0.99], [2918, 0.05],
        [4998, 0.08], [4918, 0.07],
        [6998, 0.50]
    ], donor: []
};

(async () => {
    let profileCalls = 0;
    STUB = {
        'baja/bio/splicing/sites-profile.js': async (t, o) => {
            if (o && o.profile) return { ok: true, acceptor: o.profile.acceptor, donor: [] };
            profileCalls++;
            return { ok: true, acceptor: PROFILE.acceptor, donor: [] };
        },
        'baja/bio/splicing/ag-scan.js': async (t, ex) => {
            if (ex.name === 'exon 4') {
                return { ok: false, reason: 'This is the first exon, so it has no acceptor to destroy.' };
            }
            const lo = Math.min(+ex.xi, +ex.xf);
            return { ok: true, plus: true, exonNo: 1,
                authentic: { ag: [lo - 2, lo - 1], reads: 'AG', intact: true } };
        }
    };

    const sweep = (o) => load('baja/bio/splicing/acceptor-competition-sweep.js', TRACK, EXONS, o || {});
    let r = await sweep({ window: 300 });
    ok(r.ok, 'the sweep runs: ' + (r.reason || ''));

    // ---- ONE MODEL CALL FOR THE WHOLE SWEEP ----------------------------------------------
    ok(profileCalls === 1, 'the site model was asked once for four exons, not four times: '
        + profileCalls);

    // ---- CONTESTED IS A DEFINITION, NOT THE SMALLEST MARGIN ------------------------------
    const by = {};
    for (const x of r.rows) by[x.exon] = x;
    ok(by['exon 1'].contested === true,
        '0.97 against a 0.96 rival is contested');
    ok(by['exon 3'].contested === false,
        '0.08 against 0.07 is NOT contested, though its margin is the smallest: margin '
        + by['exon 3'].margin + ', contested ' + by['exon 3'].contested);
    ok(by['exon 2'].contested === false, '0.99 against 0.05 is clear');
    ok(r.rows[0].exon === 'exon 1',
        'so the contested exon sorts first, not the one with the tiniest margin: '
        + r.rows.map((x) => x.exon).join(', '));
    ok(r.contested === 1 && /1 of 3 exons have a competing acceptor/.test(r.headline),
        'and the headline counts them: ' + r.headline);

    // ---- WHAT COULD NOT BE MEASURED IS REPORTED ------------------------------------------
    ok(r.measured === 3 && r.asked === 4, 'three of the four were measured');
    ok(r.skipped.length === 1 && /first exon/.test(r.skipped[0].reason),
        'and the fourth is listed with the reason it gave: '
        + JSON.stringify(r.skipped[0] || null));

    // ---- EACH ROW CARRIES ITS OWN MEASUREMENT --------------------------------------------
    // The list is only worth making because every row opens its own picture, and that costs
    // nothing only if the per-exon result travelled with the row.
    ok(by['exon 1'].result && by['exon 1'].result.ok && by['exon 1'].annotation === EXONS[0],
        'a row carries the full result and the annotation the picture needs');
    ok(by['exon 1'].rival_distance === -80 && by['exon 1'].rival_shift === -80,
        'with the rival’s direction and what it would do: '
        + by['exon 1'].rival_distance + ', ' + by['exon 1'].rival_shift);

    // ---- IT IS NOT PSI -------------------------------------------------------------------
    ok(/not PSI/.test(r.note) && /not PSI/.test(r.scale), 'the sweep says this is site strength, not PSI');
    ok(/Contested means/.test(r.note), 'and writes down what it counted as contested');

    // ---- EVERY EXON REFUSING IS A REFUSAL, NOT AN EMPTY TABLE ----------------------------
    STUB['baja/bio/splicing/ag-scan.js'] = async () => ({ ok: false, reason: 'no acceptor here' });
    r = await sweep({ window: 300 });
    ok(!r.ok && /None of the 4 exons could be measured/.test(r.reason),
        'a sweep where nothing could be measured says so: ' + r.reason);

    // ---- THE MODEL REFUSING IS THE MODEL'S REFUSAL ---------------------------------------
    STUB['baja/bio/splicing/sites-profile.js'] = async (t, o) =>
        (o && o.profile) ? { ok: true, acceptor: o.profile.acceptor, donor: [] }
            : { ok: false, reason: 'that sequence is spliced' };
    r = await sweep({ window: 300 });
    ok(!r.ok && /spliced/.test(r.reason),
        'and it is passed through once rather than repeated per exon: ' + r.reason);

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
    process.exit(fails ? 1 : 0);
})();
