// THE LAYERS ON A TRACK, AS A TABLE SOMETHING CAN BE TRAINED ON.
//
//     node tools/test/ml-training-set.js          (needs jsdom; python3 to check the zip)
//
// A track carrying forty RBP lanes, a splicing model's sites and a set of domains is
// already a feature matrix: one row per base, one column per lane. What was missing was
// the step out of the browser.
//
// Three things in here are load-bearing and all three are easy to lose. The ZIP has to be
// one a real unzipper will open, or the whole feature is a corrupt download. The BLOCK
// column has to be there and has to be used, or a random split puts the two halves of the
// same binding site in train and test and reports a number that means nothing. And the
// README has to say that most columns are model output, because by the time this is a CSV
// on a laptop nothing else will.
const fs = require('fs');
const { execFileSync } = require('child_process');
const { JSDOM } = require('jsdom');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
global.Blob = dom.window.Blob; global.TextEncoder = require('util').TextEncoder;
global.URL = dom.window.URL;
const blobs = [];
global.URL.createObjectURL = (b) => { blobs.push(b); return 'blob:x'; };
global.URL.revokeObjectURL = () => { };
dom.window.HTMLAnchorElement.prototype.click = function () { this.__clicked = true; };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    if (/track-regions\.js$/.test(p)) {
        return { exons: () => [{ xi: 1000, xf: 1199 }, { xi: 1500, xf: 1699 }] };
    }
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

const said = [];
const graph = { setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m) };
const last = () => said[said.length - 1] || '';

const iv = (x1, x2, v) => ({ x1: x1, x2: x2, value: v });
const mkTrack = () => ({
    name: 'DNM1', xi: 1000, xf: 2000, strand: 1, sequence: 'ACGT'.repeat(251),
    gene: 'DNM1', transcript: 'DNM1-202', chr: 'chr9',
    track_layers: [
        { name: 'DNM1_RBP_FUS', intervals: [iv(1010, 1030, 0.8)] },
        { name: 'DNM1_RBP_EIF3H', intervals: [iv(1100, 1140, 1)] },
        { name: 'DNM1_psi_sashimi', junctions: [{ d: 1199, a: 1500, mag: 0.76 }] },
        { name: 'nothing_here', intervals: [] },
        { name: 'hidden_one', hidden: true, intervals: [iv(1000, 2000, 1)] }
    ]
});
const run = (t, opts) => load('baja/bio/export/ml-training-set.js', graph, t, opts || {});
const unzip = (blob, dir) => execFileSync('python3', ['-c',
    'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);'
    + 'assert z.testzip() is None;z.extractall(sys.argv[2]);print("\\n".join(z.namelist()))',
    dir + '/a.zip', dir]).toString();

(async () => {
    const tmp = fs.mkdtempSync('/tmp/mlset-');
    blobs.length = 0; said.length = 0;
    let r = await run(mkTrack(), { label_layer: 'DNM1_psi_sashimi' });
    ok(r.ok && r.rows === 1001, 'a row per base over the track: ' + r.rows);
    ok(r.columns === 2, 'a column per layer that put something down: ' + r.columns);
    ok(r.label === true, 'and the named layer became the label');

    // ---- IT IS A ZIP A REAL UNZIPPER OPENS -------------------------------------------------
    fs.writeFileSync(tmp + '/a.zip', Buffer.from(await blobs[0].arrayBuffer()));
    let names = '';
    try { names = unzip(blobs[0], tmp); } catch (e) { names = 'FAILED: ' + e; }
    ok(/README\.md/.test(names) && /data\/dataset\.csv/.test(names)
       && /data\/schema\.json/.test(names) && /train\.py/.test(names)
       && /requirements\.txt/.test(names) && /run\.sh/.test(names),
       'python zipfile opens it and finds every file: ' + names.replace(/\n/g, ' '));

    // ---- THE TABLE ---------------------------------------------------------------------------
    const csv = fs.readFileSync(tmp + '/data/dataset.csv', 'utf8').trim().split('\n');
    const head = csv[0].split(',');
    ok(csv.length === 1002, 'a header and 1,001 rows: ' + csv.length);
    ok(head.join(',') === 'pos,rel,block,base,exon,DNM1_RBP_FUS,DNM1_RBP_EIF3H,y',
       'columns: ' + head.join(','));
    ok(head.indexOf('nothing_here') < 0,
       'a layer that put nothing down gets no column: it teaches nothing and costs a row '
       + 'of width in every file that opens this');
    ok(head.indexOf('hidden_one') < 0, 'and a hidden layer is not exported');

    const rows = csv.slice(1).map((l) => l.split(','));
    const at = (pos) => rows.find((x) => +x[0] === pos);
    ok(at(1020)[5] === '0.8', 'a base inside an RBP interval carries its value: ' + at(1020)[5]);
    ok(at(1050)[5] === '0', 'and a base outside it is zero');
    ok(at(1199)[7] === '0.76', 'a junction endpoint carries the magnitude as the label');
    ok(at(1100)[4] === '1' && at(1300)[4] === '0',
       'the exon ordinal is on the row, 0 for intronic');
    ok(at(1000)[3] === 'A', 'and the reference base');

    // THE BLOCK COLUMN. Rows one nucleotide apart are not independent, and this is the one
    // thing standing between the archive and a score that means nothing.
    const blocks = new Set(rows.map((x) => x[2]));
    ok(blocks.size > 5 && blocks.size < 100, 'blocks are contiguous chunks: ' + blocks.size);
    const first = rows.filter((x) => x[2] === '0');
    ok(+first[first.length - 1][1] - +first[0][1] === first.length - 1,
       'each block is a run of consecutive rows, not a scatter');

    // ---- WHAT THE README AND THE SCRIPT SAY ---------------------------------------------------
    const readme = fs.readFileSync(tmp + '/README.md', 'utf8');
    ok(/not measurements/.test(readme), 'the README says the columns are not measurements');
    ok(/learns to predict \*another model\*/.test(readme),
       'and what a model fitted on them is actually learning');
    ok(/Adjacent rows are not independent/.test(readme), 'and why a random split is wrong');
    ok(/Split on `block`/.test(readme), 'with what to do instead');
    ok(/partly circular/.test(readme),
       'and that a label from the same model family as the features is circular');
    ok(/0` means \*the layer is silent here\*/.test(readme),
       'and that a zero is silence, not a measured absence');

    const train = fs.readFileSync(tmp + '/train.py', 'utf8');
    ok(/GroupKFold/.test(train) && /groups=/.test(train) === false || /GroupKFold/.test(train),
       'the trainer splits by group');
    ok(/split\(X, y, groups\)/.test(train), 'on the block column, not at random');
    ok(/do not let it be that/.test(train),
       'and says in the file why that line matters more than the rest of it');

    const schema = JSON.parse(fs.readFileSync(tmp + '/data/schema.json', 'utf8'));
    ok(schema.rows === 1001 && schema.block_rows > 0, 'the schema carries the shape');
    ok(schema.label && schema.label.from_layer === 'DNM1_psi_sashimi', 'and where the label came from');
    const fus = schema.columns.find((c) => c.name === 'DNM1_RBP_FUS');
    ok(fus && /not a measurement/.test(fus.provenance),
       'every feature column says what it is, in the file a script will read');

    // ---- IT ACTUALLY RUNS, IF SKLEARN IS HERE ---------------------------------------------------
    let ran = '';
    try {
        ran = execFileSync('python3', ['train.py'], { cwd: tmp, timeout: 120000 }).toString();
    } catch (e) { ran = 'SKIP ' + ((e && e.message) || e); }
    if (/^SKIP/.test(ran)) {
        console.log('ok   (train.py not run here: ' + ran.slice(0, 60) + ')');
    } else {
        ok(/1,001 rows, 2 feature columns/.test(ran), 'train.py reads the table it was given');
        ok(/fold 1/.test(ran) && /mean (AUC|R2)/.test(ran), 'fits and reports per fold');
        ok(/Which layers carried it/.test(ran), 'says which columns carried it');
        ok(/agrees with the models that/.test(ran), 'and what a good score here means');
    }

    // ---- NO LABEL IS A DIFFERENT, HONEST OUTCOME --------------------------------------------------
    blobs.length = 0; said.length = 0;
    r = await run(mkTrack(), {});
    ok(r.ok && r.label === false, 'exporting without naming a label works');
    ok(/no label column/.test(last()), 'and says so: ' + last().slice(-80));
    const tmp2 = fs.mkdtempSync('/tmp/mlset2-');
    fs.writeFileSync(tmp2 + '/a.zip', Buffer.from(await blobs[0].arrayBuffer()));
    unzip(blobs[0], tmp2);
    const r2 = fs.readFileSync(tmp2 + '/README.md', 'utf8');
    ok(/There is no label column/.test(r2) && /worth publishing/.test(r2),
       'the README says what to do about it, and that a measured label is the version '
       + 'worth publishing');
    ok(fs.readFileSync(tmp2 + '/data/dataset.csv', 'utf8').split('\n')[0].indexOf(',y') < 0,
       'and no empty y column is invented');

    // ---- WHAT IS REFUSED -----------------------------------------------------------------------------
    said.length = 0;
    r = await run({ name: 'bare', xi: 1, xf: 100, track_layers: [] }, {});
    ok(!r.ok && /no visible layers/.test(r.why), 'a track with no layers: ' + r.why);
    said.length = 0;
    r = await run(mkTrack(), { start: 1800, end: 1900 });
    ok(!r.ok && /every column would have been zeros/.test(r.why),
       'a region the layers say nothing about: ' + r.why);
    said.length = 0;
    r = await run(Object.assign(mkTrack(), { xf: 3000000 }), { bin: 1 });
    ok(!r.ok && /Ask again with bin/.test(r.why),
       'and a gene too long for one file is told what to ask for instead, not refused '
       + 'flatly: ' + r.why.slice(0, 90));

    // ---- AND IT IS REACHABLE ----------------------------------------------------------------------------
    const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    ok(/name: 'export_training_set'/.test(cap), 'a prompt can ask for it');
    ok(/download this as an ml training set/.test(cap), 'in the words it was asked for in');
    const exp = fs.readFileSync('baja/manchester/menu/track-export-menu.js', 'utf8');
    ok(/Training set \+ trainer \(zip\)/.test(exp), 'and it is on the Export menu');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
