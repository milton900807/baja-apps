// A PDF OFF THE COMPUTER AND INTO THE ACCOUNT.
//
//     node tools/test/upload-binary.js
//
// WHAT WAS ACTUALLY WRONG. The Report position searches the account for PDFs. The upload control
// beside that list offered a fixed set of text extensions, so its system picker would not show a
// PDF; and anything that did get through was refused outright, because /save-user-data writes
// req.body.value with fs.writeFileSync(path, '' + value) -- a UTF-8 string, which turns a PDF
// into a file of the right name and the wrong bytes.
//
// /upload was already there and is binary-safe: multipart, parsed with formidable, written from
// a Buffer. Nothing on the server needed changing.
//
// WHAT THIS PINS.
//
//   CHUNKS GO IN ORDER AND NEVER IN PARALLEL. The route keeps one .part per upload and answers
//   409 to a chunk that is not the one it expected.
//
//   EVERY CHUNK CARRIES THE METADATA THE ROUTE DEMANDS. It answers "missing upload metadata" to a
//   request without uploadId or filename, which is why lib/core.js's uploadLargeFile cannot be
//   used for this -- it sends fileId instead and predates this version of the route.
//
//   THE LAST CHUNK MUST SAY completed. That is the one that checks the size and renames the .part
//   into place; a run that stops before it has written a .part and nothing else.
//
//   A FAILURE IS A FAILURE. The route reports its own failures as JSON with a `failed` field,
//   including on a 4xx, so the body is read whatever the status line says.
//
//   AND THE PATH THAT COMES BACK IS ONE THE REST OF THE APPLICATION CAN USE: the account's own
//   folder, which is an AES-encoded address only the server can compute, and which it hands back.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

// A stand-in for the browser's File: what the module uses is name, size and slice().
const makeFile = (name, bytes) => ({
    name: name, size: bytes.length,
    slice: (a, b) => ({ __part: bytes.slice(a, b) })
});

const run = async (file, serverOpts) => {
    const seen = [];
    const S = serverOpts || {};
    const parts = [];
    let expected = 0;
    global.window = { env: {}, location: { origin: 'https://x' } };
    global.FormData = class {
        constructor() { this.f = {}; }
        append(k, v) { this.f[k] = v; }
    };
    global.fetch = async (url, init) => {
        const f = init.body.f;
        seen.push(f);
        const want = ['user', 'type', 'uploadId', 'filename', 'chunkIndex', 'totalChunks', 'fileSize', 'path'];
        for (const k of want) {
            if (f[k] === undefined || f[k] === '') {
                return { ok: false, status: 400, json: async () => ({ failed: 'missing upload metadata' }) };
            }
        }
        const i = +f.chunkIndex;
        if (i !== expected) {
            return { ok: false, status: 409,
                json: async () => ({ failed: 'out of order chunk: expected ' + expected + ', got ' + i }) };
        }
        if (S.failAt === i) {
            return { ok: false, status: 500, json: async () => ({ failed: 'Error saving file' }) };
        }
        parts.push(f.file.__part);
        expected = i + 1;
        const last = i === (+f.totalChunks) - 1;
        if (last) {
            const whole = Buffer.concat(parts);
            if (whole.length !== +f.fileSize) {
                return { ok: false, status: 400,
                    json: async () => ({ failed: 'final size mismatch' }) };
            }
        }
        return { ok: true, status: 200, json: async () => ({
            success: [f.filename], folder: 'ab12cd34', completed: last,
            nextChunk: last ? undefined : expected
        }) };
    };
    const mod = new Function('exec', 'getUser', 'window', 'FormData', 'fetch',
        'return (' + fs.readFileSync('project/upload-file.js', 'utf8') + ')')(
        null, () => 'jeff@x.com', global.window, global.FormData, global.fetch);
    let out = null, threw = '';
    try { out = await mod({ file: file, user: 'jeff@x.com' }); } catch (e) { threw = '' + e.message; }
    return { out, threw, seen, bytes: Buffer.concat(parts) };
};

(async () => {
    // A PDF big enough to need three chunks at the module's own size, so the ordering, the
    // appending and the final size check all actually happen.
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(9 * 1024 * 1024, 0x41)]);
    let r = await run(makeFile('final-report.pdf', pdf));
    ok(!r.threw, 'a PDF uploads: ' + (r.threw || 'no error'));
    ok(r.seen.length === 3, 'in chunks: ' + r.seen.length);
    ok(r.seen.map((f) => f.chunkIndex).join(',') === '0,1,2',
        'in order, because the route answers 409 to anything else: '
        + r.seen.map((f) => f.chunkIndex).join(','));
    ok(r.bytes.equals(pdf), 'and the bytes that arrive are the bytes that left');
    ok(r.bytes.slice(0, 5).toString() === '%PDF-', 'still a PDF at the other end');
    ok(r.out && r.out.path === '/ab12cd34/projects/final-report.pdf',
        'the path is the account folder the server named: ' + (r.out && r.out.path));
    ok(r.seen.every((f) => f.type === 'data'),
        'written as data, which is what puts it in the account rather than a temp folder');
    ok(r.seen.every((f) => f.uploadId === r.seen[0].uploadId),
        'one upload id throughout, so a retry does not append onto the last attempt');
    ok(r.seen.every((f) => +f.fileSize === pdf.length),
        'and the real size on every chunk, which is what the final check compares against');

    // A second attempt must not reuse the first attempt's id, or the route appends onto a .part
    // that is already half full.
    const r2 = await run(makeFile('final-report.pdf', pdf));
    ok(r2.seen[0].uploadId !== r.seen[0].uploadId, 'a second upload gets its own id');

    // Small enough for one chunk: still has to say completed.
    r = await run(makeFile('note.pdf', Buffer.from('%PDF-1.4 tiny')));
    ok(!r.threw && r.seen.length === 1 && r.out.name === 'note.pdf',
        'a small file is one chunk: ' + (r.threw || r.out.path));

    // A NAME THAT CANNOT BE A PATH. The server joins it onto a directory.
    r = await run(makeFile('../../etc/passwd.pdf', Buffer.from('%PDF-1.4')));
    ok(r.out && !/\.\./.test(r.out.path) && r.out.name.indexOf('/') < 0,
        'a name that tries to climb out is flattened: ' + (r.out && r.out.name));

    // A FAILURE MID-WAY IS A FAILURE, not a partial success reported as done.
    r = await run(makeFile('big.pdf', pdf), { failAt: 1 });
    ok(r.threw && /Error saving file/.test(r.threw),
        'a chunk the server refused stops the upload and says what it said: ' + r.threw);
    ok(!r.out, 'and nothing is handed back as though it had worked');

    // ---- the screens -------------------------------------------------------------------
    const pick = fs.readFileSync('project/pick-from-files.js', 'utf8');
    const code = codeOf(pick);
    ok(!/cannot be stored as it stands/.test(pick) && !/export it as CSV first/.test(pick),
        'the upload control no longer says a PDF cannot be stored');
    ok(/exec\('project\/upload-file\.js'/.test(code),
        'a binary goes through the binary-safe route');
    ok(/const kind = looksBinary/.test(code) && /if \(kind\) \{/.test(code),
        'and the sniff now picks the route rather than producing a refusal');
    ok(/save-user-data/.test(code),
        'while text keeps the simpler one: one request and no .part file left behind');
    ok(/O\.match && !O\.match\.test/.test(code),
        'and what the position asks for is checked before anything is sent, so a .txt cannot be '
        + 'uploaded into a position that only lists designs');
    ok(/O\.accept \? / .test(code),
        'the system picker offers what the position asks for');

    const slots = codeOf(fs.readFileSync('project/slots.js', 'utf8'));
    ok(/const accepts = \(match\) =>/.test(slots),
        'derived from the pattern that searches the account, not written out a second time '
        + 'beside each position');
    const SL = await new Function('exec', 'return (' + fs.readFileSync('project/slots.js', 'utf8') + ')')(null)();
    const rep = SL.adding({}).filter((x) => x.label === 'Report')[0];
    ok(SL.accepts(rep.match).accept === '.pdf',
        'so Report offers a PDF: ' + SL.accepts(rep.match).accept);
    ok(SL.accepts(SL.TABLE).accept === '.csv,.tsv,.xlsx,.xls',
        'and a results position offers every table format it searches for');
    ok(SL.accepts(SL.ANY).accept === '',
        'while Other offers everything, having asked for everything');

    // TWO LIMITS, AND THE SNIFF READS ONLY THE HEAD. Reading a two hundred megabyte report into
    // an ArrayBuffer to look at the first eight thousand bytes works on every file anybody tests
    // with and then stalls the tab on a real one.
    ok(/MAX_TEXT/.test(code) && /MAX_BINARY/.test(code),
        'a chunked upload is not held to the limit of the route it does not use');
    ok(/readAs\(file\.slice\(0, 8192\), 'buf'\)/.test(code),
        'and the sniff reads the first few kilobytes, not the whole file');
    ok(!/looksBinary\(await readAs\(file, 'buf'\)\)/.test(code),
        'never the whole file');

    const con = codeOf(fs.readFileSync('project/console.js', 'utf8'));
    ok(/accept: SL\.accepts\(slot\.match\)\.accept/.test(con),
        'and the console passes it through from the slot');

    console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
    process.exit(fails ? 1 : 0);
})();
