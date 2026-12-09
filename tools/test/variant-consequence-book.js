// VARIANT CONSEQUENCE ANALYSIS IS ON THE MODEL SHELF, AND IT IS THE SAME MODULE.
//
//     node tools/test/variant-consequence-book.js
//
// The NMD layer could be reached from a track's Variants menu and by prompt, but not from
// Machine Learning. The shelf entry must exist under the name it was asked for, get its
// tracks the way every other book does, and run the one module rather than a copy of it.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

global.window = { env: { apiUrl: '' } };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const calls = [];
const load = async (p, ...a) => {
    if (p === 'baja/bio/variants/nmd-variant-layer.js') {
        calls.push({ track: a[1], opts: a[2] });
        return (a[1] && a[1].bad) ? { ok: false, why: 'it has no reading frame' }
            : { ok: true, answer: '2 of 5 variants on ' + a[1].name + ' put a stop where decay is predicted.' };
    }
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

(async () => {
    const said = [];
    const graph = { setResultMessage: (m) => said.push(m), setMessage: (m) => said.push(m) };
    const tracks = [{ name: 'MAPK8IP3_mRNA' }];
    let asked = null;
    const runOn = (title, fn) => { asked = title; return fn(tracks); };
    const cat = await load('baja/ml/models-catalogue.js', graph, {}, tracks, runOn);
    const book = (cat.books || []).find((b) => b.title === 'Variant consequence analysis');
    ok(!!book, 'the shelf has a book called Variant consequence analysis');
    if (book) {
        ok(book.ready === true && !book.group, 'ready, and at the top level of the Models menu');
        ok(book.docs && /NOT A TRAINED MODEL/.test(book.docs.provenance) && /NOT A PROBABILITY/.test(book.docs.usage),
            'its card says what the number is and is not');
        const r = await book.open();
        ok(asked === 'Variant consequence analysis', 'it asks for its tracks the way every book does');
        ok(calls.length === 1 && calls[0].track === tracks[0], 'and runs the NMD layer module on that track');
        ok(calls[0].opts && calls[0].opts.quiet === false, 'opening the per-variant panel when there is one track');
        ok(r && r.ok && /2 of 5 variants/.test(said[said.length - 1] || ''), 'and says what it found: ' + (said[said.length - 1] || '').trim());

        // several tracks: one panel would cover the next, so the answers are said together
        calls.length = 0; said.length = 0;
        tracks.push({ name: 'SOD1', bad: true });
        await book.open();
        ok(calls.length === 2 && calls.every((c) => c.opts.quiet === true), 'over several tracks it runs each without stacking panels');
        ok(/MAPK8IP3_mRNA/.test(said[0]) && /SOD1: it has no reading frame/.test(said[0]), 'and a track that could not be read is named: ' + said[0].trim());
    }
    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
