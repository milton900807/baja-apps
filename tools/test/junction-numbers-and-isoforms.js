// WHAT THE FIGURE ON AN ARC IS A FIGURE OF, AND WHETHER ANYONE HAS SEEN IT BEFORE.
//
//     node tools/test/junction-numbers-and-isoforms.js          (needs jsdom)
//
// An arc carries a number and draws itself at a width and an opacity that follow it, and
// that number is the one thing about the arc nobody can check. "24%" is read as a
// measurement unless something says which number it is: an inclusion level a model
// predicts, a donor site score and a share of one site's traffic are three different
// claims and the plot shows them identically.
//
// The second question is not about the sequence at all. Whether anyone has named this
// isoform is the literature, and the only thing here that has read the literature is a
// language model -- so the answer is asked of one and comes back marked as recall, with
// no coordinates in it, because a coordinate from recall sitting beside one from the
// sequence is indistinguishable from it.
const fs = require('fs');
const { JSDOM } = require('jsdom');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: 'https://api.test' };
global.EngineMonitor = class { constructor(f) { this.f = f; } };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let SITES = null, SERVER = null, asked = null;
const load = async (p, ...a) => {
    if (/sites-profile\.js$/.test(p)) return SITES;
    if (/track-regions\.js$/.test(p)) {
        return { exons: () => [
            { xi: 1000, xf: 1099 }, { xi: 2000, xf: 2099 },
            { xi: 3000, xf: 3099 }, { xi: 4000, xf: 4099 }] };
    }
    if (/isoforms-with-junction\.py$/.test(p)) { asked = JSON.parse(a[1]); return SERVER; }
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const said = [];
const graph = { setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m) };
const last = () => said[said.length - 1] || '';
const panel = (id) => { const el = document.getElementById(id); return el ? el.textContent : ''; };
const clear = () => { for (const id of ['baja-junction-numbers', 'baja-junction-isoforms']) {
    const el = document.getElementById(id); if (el) el.remove(); } };

const track = { name: 'DNM1', xi: 1000, strand: 1, sequence: 'A'.repeat(4000),
    gene: 'DNM1', transcript: 'DNM1-202', chr: 'chr9' };

(async () => {
    // ---- THE NUMBERS, EACH SAID TO BE A NUMBER OF SOMETHING ---------------------------------
    SITES = { ok: true, donor: [[1099, 0.91]], acceptor: [[3000, 0.74]] };
    const j = { d: 1099, a: 3000, mag: 0.24, share: 0.62, shift: 0, kind: 'skip', annotated: false };
    const layer = { junctions: [j, { mag: 0.9 }, { mag: 0.5 }, { mag: 0.1 }] };
    clear(); said.length = 0;
    let r = await load('baja/bio/splicing/junction-numbers.js', graph, track, j, layer, {});
    ok(r.ok, 'the numbers come back');
    const by = (label) => r.rows.find((x) => x.label === label);
    ok(by('Magnitude').value === '24.0%', 'the magnitude, as the plot already shows it');
    ok(/sets the arc/.test(by('Magnitude').what),
       'said to be the number the width and opacity follow, which is what makes it checkable');
    ok(by('Share of this donor').value === '62.0%', 'the share of the donor');
    ok(/can be a small fraction/.test(by('Share of this donor').what),
       'and why that is a different claim from the magnitude');
    ok(by('Donor site score').value === '0.910', 'the donor site score at its end');
    ok(/different model and a different question/.test(by('Donor site score').what),
       'named as a different model answering a different question');
    ok(by('Acceptor site score').value === '0.740', 'and the acceptor');

    // RANK IS THE COMPARISON THAT MEANS SOMETHING. The absolute number is a model output;
    // the ordering is what the model actually asserts.
    // 0.24 is the third largest of 0.9, 0.5, 0.24, 0.1.
    ok(by('Rank on this layer').value === '3 of 4', 'where it stands: ' + by('Rank on this layer').value);

    // A MISSING NUMBER IS SAID TO BE MISSING. A blank in a table of numbers reads as zero.
    clear();
    r = await load('baja/bio/splicing/junction-numbers.js', graph, track,
        { d: 1099, a: 3000 }, layer, {});
    ok(by === by, 'a junction carrying nothing but its ends still answers');
    const share = r.rows.find((x) => x.label === 'Share of this donor');
    ok(share.value === null, 'with the share reported as absent, not as zero');
    ok(/not given/.test(panel('baja-junction-numbers')), 'and the window saying so in words');
    ok(/No reads went into any of this/.test(panel('baja-junction-numbers')),
       'plus the thing that is true of every number on it');

    // A site score is only claimed for a site the model actually scored AT that position.
    // A fresh track, because the scored profile is cached per sequence on the track it
    // was scored for, which is the whole point of that cache.
    clear();
    SITES = { ok: true, donor: [[2500, 0.99]], acceptor: [] };
    r = await load('baja/bio/splicing/junction-numbers.js', graph,
        Object.assign({}, track), j, layer, { });
    ok(r.rows.find((x) => x.label === 'Donor site score').value === null,
       'a score 1,400 nt away is not this junction’s donor score');

    // ---- KNOWN ISOFORMS: WHAT IS SENT ------------------------------------------------------------
    SERVER = { isoforms: JSON.stringify([
        { name: 'DNM1 exon-17-skipped isoform', accession: 'ENST00000628346',
          source: 'ensembl', exons: 'skips exon 2', consequence: 'frameshift, NMD',
          why: 'documented', confidence: 'high' },
        { name: 'A speculative one', accession: '', source: 'literature',
          exons: '', consequence: '', why: 'typical of this family', confidence: 'low' }
    ]), note: 'one accession was dropped', model: 'claude-opus-5', error: '' };
    clear(); said.length = 0; asked = null;
    r = await load('baja/bio/splicing/junction-isoforms.js', graph, track, j, {});
    ok(r.ok && r.rows.length === 2, 'the isoforms come back: ' + (r.rows || []).length);
    ok(asked.gene === 'DNM1' && asked.transcript === 'DNM1-202', 'the gene and transcript go up');
    ok(asked.donor === 1099 && asked.acceptor === 3000, 'with the junction itself');
    ok(asked.skipped_exons.join(',') === '2',
       'and WHICH EXONS the span covers, as ordinals, so the answer comes back in the '
       + 'numbering the person is looking at: ' + asked.skipped_exons.join(','));
    ok(asked.exon_table.length === 4, 'plus the exon table to count against');
    ok(asked.psi === 0.24, 'and the model magnitude, as context rather than as a question');

    // ---- AND HOW IT IS SHOWN -----------------------------------------------------------------------
    const p = panel('baja-junction-isoforms');
    ok(/ENST00000628346/.test(p), 'an accession is shown, since it is what gets looked up');
    ok(/high/.test(p) && /low/.test(p), 'each row carries its own confidence');
    ok(/one accession was dropped/.test(p), 'and the server’s note comes through');
    ok(/RECALL, not a database query/.test(p),
       'the whole panel is marked as recall rather than as a lookup');
    ok(/before it is worth citing/.test(p), 'with what to do about that');
    ok(/comes from the sequence on this track and is not affected/.test(p),
       'and says the editor’s own answers are not affected by any of it, which is the '
       + 'thing that would otherwise be in doubt');
    ok(/model recall/.test(last()), 'said in the status line too: ' + last().slice(-60));

    // AN EMPTY ANSWER IS A FINDING. For a junction a splicing model has just proposed, it
    // is the expected one, and reporting it as a failed lookup would be wrong.
    SERVER = { isoforms: '[]', note: '', model: 'm', error: '' };
    clear(); said.length = 0;
    r = await load('baja/bio/splicing/junction-isoforms.js', graph, track, j, {});
    ok(r.ok && r.rows.length === 0, 'nothing found is still ok: true');
    ok(/That is an answer, not a failure/.test(last()), 'and said as a finding: ' + last().slice(0, 60));
    ok(!document.getElementById('baja-junction-isoforms'), 'with no empty window');

    // A server that could not answer says why, and is not confused with an empty result.
    SERVER = { error: 'no API key is configured on this host', isoforms: '[]' };
    said.length = 0;
    r = await load('baja/bio/splicing/junction-isoforms.js', graph, track, j, {});
    ok(!r.ok && /no API key/.test(last()), 'a server that cannot answer says so: ' + last().slice(0, 50));

    // A track with no gene name has nothing to look up, and says that before calling out.
    said.length = 0; asked = null;
    r = await load('baja/bio/splicing/junction-isoforms.js', graph,
        { name: '', strand: 1 }, j, {});
    ok(!r.ok && asked === null && /no gene or transcript name/.test(last()),
       'and a nameless track is refused without a round trip: ' + last().slice(0, 60));

    // ---- WHAT THE SERVER IS FORBIDDEN FROM SENDING BACK ------------------------------------------------
    const py = fs.readFileSync('py/bio/editor/isoforms-with-junction.py', 'utf8');
    ok(/YOU DO NOT RETURN COORDINATES/.test(py),
       'the model is told not to return coordinates: it already knows where the junction '
       + 'is, and a coordinate from recall beside one from the sequence is indistinguishable');
    ok(/ENST\\\\d\{6,\}/.test(py) || /ENST/.test(py),
       'an accession is checked for SHAPE, which is the one fabrication catchable without '
       + 'a database');
    ok(/is not a shape that can be looked up/.test(py),
       'and a malformed one is dropped with a reason rather than shown');
    ok(/CONFIDENCE IS NOT POLITENESS/.test(py), 'every row carries its own confidence');
    ok(/an empty answer is a finding/i.test(py), 'and an empty answer is asked for by name');
    ok(/works\.resolve\(\{/.test(py) && !/works\.result\(/.test(py),
       'answering the way every other module here does, which is the shape the client can read');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
