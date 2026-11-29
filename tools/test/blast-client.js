// BLAST FROM THE EDITOR, WITHOUT THE ROUND TRIP THROUGH THE CLIPBOARD.
//
//     node tools/test/blast-client.js
//
// The server side is tested in tools/test/blast-uniprot.py. What is driven here is the part
// that decides WHAT gets searched and what happens while it is running: that the query is
// the protein the canvas draws rather than a translation of the raw bases, that a job which
// takes minutes is polled rather than held open, and that every way this can end -- no ORF,
// a refusal from EBI, a job still running when we stop waiting -- says which one it was.
//
// Nothing here touches the network: the endpoint is a stub that answers like EBI's.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: 'https://api.example' } };
global.document = { createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }) };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let calls = [], viewed = null, layered = null, picked = 'uniprotkb_swissprot', script = null;
let viewOpens = true;
const load = async (p, ...a) => {
    if (/blast-uniprot\.py$/.test(p)) {
        const cfg = JSON.parse(a[0]);
        calls.push(cfg);
        return script(cfg);
    }
    if (/blast-view\.js$/.test(p)) { viewed = a[1]; return viewOpens; }
    // The layer has its own test (tools/test/blast-layer.js), which drives the real
    // placement arithmetic. What matters HERE is what the client hands it.
    if (/blast-layer\.js$/.test(p)) { layered = { track: a[1], rows: a[2], meta: a[3] }; return { intervals: [1] }; }
    if (/pick-list\.js$/.test(p)) {
        const o = a[0];
        setTimeout(() => { o.onPick(picked ? { ref: picked } : null); }, 0);
        return new Promise(() => { });
    }
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

const said = [];
const graph = { setMessage: (m) => said.push(m), setResultMessage: (m) => said.push(m) };
const last = () => said[said.length - 1] || '';
const anySaid = (re) => said.some((m) => re.test(m));

const PROT = 'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ';
const mkTrack = (prot) => {
    const cdsi = [];
    let i = 1000;
    for (const aa of (prot || PROT)) {
        cdsi.push({ ci: 0, index: i, aa: '' }, { ci: 1, index: i + 1, aa: '' }, { ci: 2, index: i + 2, aa: aa });
        i += 3;
    }
    return {
        name: 'DNM1', strand: 1, orf: { sequence: prot || PROT, cdsi: cdsi },
        getPeptideFromORF(a, b) {
            let p = '';
            for (const c of this.orf.cdsi) {
                if (c.index >= Math.floor(a) && c.index <= Math.floor(b) && c.ci === 2 && c.aa.length === 1) p += c.aa;
            }
            return p;
        }
    };
};
const HIT = {
    acc: 'Q05193', desc: 'Dynamin-1', organism: 'Homo sapiens', len: 864,
    identity: 99.2, identity_from: 'counted', matches: 412, align_len: 415,
    coverage: 100, evalue: 0, bits: 1742, q_from: 1, q_to: 33, db: 'UNIPROTKB'
};
const finishes = (hits, after) => {
    let polls = 0;
    return (cfg) => {
        if (cfg.action === 'start') return { job: 'ncbiblast-X-1-p1m', database: cfg.database, database_label: 'UniProtKB/Swiss-Prot (reviewed)', query_len: (cfg.sequence || '').length, note: '', error: '' };
        polls++;
        if (polls < (after == null ? 1 : after)) return { status: 'RUNNING', hits: '[]', error: '' };
        return { status: 'FINISHED', hits: JSON.stringify(hits), query_len: 33, total: hits.length, note: '', error: '' };
    };
};
const reset = () => { calls = []; viewed = null; layered = null; viewOpens = true; said.length = 0; };
const OPT = { pollMs: 1, waitMs: 4000 };

(async () => {
    // ---- THE WHOLE PROTEIN, OFF THE ORF -------------------------------------------------
    reset();
    script = finishes([HIT], 3);
    const t0track = mkTrack();
    let rows = await load('baja/bio/protein/blast-uniprot.js', graph, t0track, OPT);
    const start = calls.find((c) => c.action === 'start');
    ok(!!start, 'the job is submitted');
    ok(start.sequence === PROT, 'with the protein the canvas draws, not a translation of the bases');
    ok(start.database === 'uniprotkb_swissprot', 'against reviewed Swiss-Prot by default');
    ok(calls.filter((c) => c.action === 'poll').length === 3, 'and polled until it finishes');
    ok(calls.filter((c) => c.action === 'poll').every((c) => c.job === 'ncbiblast-X-1-p1m'),
        'always about the job it started');

    ok(rows && rows.length === 1, 'the hits come back');
    ok(viewed && viewed.rows[0].acc === 'Q05193', 'and are handed to the view');
    ok(/UniProtKB\/Swiss-Prot/.test(viewed.subtitle || ''), 'which says which database was searched');
    ok(viewed.job === 'ncbiblast-X-1-p1m', 'and carries the job id, so the run can be found again');
    // The summary, not whichever message happens to be last: the layer speaks after it.
    const summary = () => said.find((m) => /hit/.test(m) && /Swiss-Prot|Best:|No hit/.test(m)) || '';
    ok(/Q05193/.test(summary()) && /Dynamin-1/.test(summary()), 'the summary names the best hit');
    ok(/99\.2% over 415 aligned/.test(summary()),
        'with the identity AND what it is a percentage of, which the number alone never says');

    // ---- AND IT GOES ON THE TRACK --------------------------------------------------------
    // The layer is the result that stays; the table is gone the moment it is closed.
    ok(layered && layered.rows.length === 1, 'the hits are handed to the layer');
    ok(layered && layered.track === t0track, 'for the track that was searched');
    ok(layered && layered.meta.database_label === 'UniProtKB/Swiss-Prot (reviewed)',
        'with the database named, so the layer can say what it answered about');
    ok(layered && layered.meta.job === 'ncbiblast-X-1-p1m', 'and the job, so the run can be found again');
    ok(layered && !layered.meta.offset, 'a whole-protein search needs no residue offset');
    ok(anySaid(/running at EBI|queued/i), 'and it said what it was doing while it waited');

    // ---- A SELECTED RANGE ---------------------------------------------------------------
    reset();
    script = finishes([HIT]);
    await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack(),
        Object.assign({ range: { start: 1000, end: 1050 } }, OPT));
    const s2 = calls.find((c) => c.action === 'start');
    ok(s2.sequence === PROT.slice(0, 17), 'a selected range searches only the residues in it');
    ok(s2.sequence.length < PROT.length, 'not the whole protein');
    ok(layered && typeof layered.meta.offset === 'number',
        'and the layer is told where in the protein that selection began');

    // ---- A TABLE THAT WILL NOT OPEN IS SAID, NOT SWALLOWED --------------------------------
    // The complaint this came from: a search that finishes and shows nothing is the one
    // outcome with no way back to the cause.
    reset();
    script = finishes([HIT]);
    viewOpens = false;
    await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack(), OPT);
    ok(said.some((m) => /could not be opened/.test(m)), 'a table that will not open says so');
    ok(said.some((m) => /BLAST layer/.test(m)), 'and names the layer that is holding the hits');
    viewOpens = true;

    // A range that holds no coding residues is a refusal with a reason, not an empty search.
    reset();
    script = finishes([HIT]);
    const none = await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack(),
        Object.assign({ range: { start: 50, end: 90 } }, OPT));
    ok(none === null && !calls.length, 'a range outside the CDS submits nothing');
    ok(/no coding residues/.test(last()), 'and says why');

    // ---- NOTHING TO SEARCH WITH ---------------------------------------------------------
    reset();
    const noOrf = await load('baja/bio/protein/blast-uniprot.js', graph,
        { name: 'X', orf: null }, OPT);
    ok(noOrf === null && !calls.length, 'a track with no ORF submits nothing');
    ok(/no ORF yet/.test(last()), 'and says that is why, rather than failing at EBI');

    reset();
    const tiny = await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack('MKTAYIA'), OPT);
    ok(tiny === null && !calls.length, 'a query too short to mean anything is stopped here');
    ok(/at least 11 residues/.test(last()) && /by chance/.test(last()),
        'and says both the limit and why it exists');

    // ---- THE DATABASE IS ASKED FOR ------------------------------------------------------
    reset();
    script = finishes([HIT]);
    picked = 'uniprotkb_human';
    await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack(), Object.assign({ ask: true }, OPT));
    ok(calls.find((c) => c.action === 'start').database === 'uniprotkb_human',
        'the database chosen in the list is the one searched');

    reset();
    picked = null;
    const cancelled = await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack(),
        Object.assign({ ask: true }, OPT));
    ok(cancelled === null && !calls.length, 'closing that list searches nothing');
    ok(/Nothing was searched/.test(last()), 'and says so');
    picked = 'uniprotkb_swissprot';

    // ---- NO HITS IS AN ANSWER ABOUT THE DATABASE ----------------------------------------
    reset();
    script = finishes([]);
    const empty = await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack(), OPT);
    ok(Array.isArray(empty) && empty.length === 0, 'an empty result is a result');
    ok(!!viewed, 'the view still opens');
    ok(said.some((m) => /not about the protein/.test(m)),
        'and the summary says a clean answer from one database is not a clean answer');

    // ---- EBI REFUSING -------------------------------------------------------------------
    reset();
    script = () => ({ error: 'EBI refused the BLAST (HTTP 400): parameter database is not valid' });
    const refused = await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack(), OPT);
    ok(refused === null, 'a refused submission returns nothing');
    ok(/not valid/.test(last()), "and passes on EBI's own words, which are the whole answer");
    ok(viewed === null, 'with no empty table drawn over it');

    // A job that fails partway is named, with its id.
    reset();
    script = (cfg) => cfg.action === 'start'
        ? { job: 'ncbiblast-X-1-p1m', database_label: 'Swiss-Prot', error: '' }
        : { error: 'The BLAST failed at EBI.', status: 'FAILURE' };
    await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack(), OPT);
    ok(/failed at EBI/.test(last()) && /ncbiblast-X-1-p1m/.test(last()),
        'a job that fails is named along with its id');

    // ---- STILL RUNNING WHEN WE STOP WAITING ---------------------------------------------
    // Not a failure, and it must not be reported as one: the search is still going at EBI
    // and the results keep for days, so the id is worth more than an apology.
    reset();
    script = (cfg) => cfg.action === 'start'
        ? { job: 'ncbiblast-SLOW-p1m', database_label: 'All of UniProtKB', error: '' }
        : { status: 'RUNNING', hits: '[]', error: '' };
    const slow = await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack(),
        { pollMs: 1, waitMs: 30000 });
    ok(slow === null, 'waiting stops');
    ok(/still running at EBI/.test(last()), 'and says the search did not');
    ok(/ncbiblast-SLOW-p1m/.test(last()), 'with the job id to find it by');
    ok(!/failed|error/i.test(last()), 'and does not call it a failure');

    // ---- A DROPPED POLL IS NOT A FAILURE ------------------------------------------------
    reset();
    let n = 0;
    script = (cfg) => {
        if (cfg.action === 'start') return { job: 'j', database_label: 'Swiss-Prot', error: '' };
        n++;
        if (n < 3) throw new Error('network blip');
        return { status: 'FINISHED', hits: JSON.stringify([HIT]), query_len: 33, total: 1, error: '' };
    };
    const survived = await load('baja/bio/protein/blast-uniprot.js', graph, mkTrack(), OPT);
    ok(survived && survived.length === 1, 'a poll that does not answer is retried, not fatal');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
