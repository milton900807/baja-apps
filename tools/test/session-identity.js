// THE SERVER LEARNS WHO IS CALLING.
//
//     node tools/test/session-identity.js
//
// Every endpoint on baja-server takes the caller's address out of the request and believes
// it: claimedEmail is named for what it does, and /save-user-data picks which account's folder
// to write into from req.body.user. Anyone willing to edit a request can read or write in any
// account's files. A group member list checked against a self-declared identity therefore
// grants nothing that was not already there, which is why this comes first.
//
// The address is verified ONCE, at the token exchange, where it came from the provider rather
// than from the client, and is then carried in a token this server signs. This exercises that
// signing for real: the functions are lifted out of the installer that puts them on the
// server, so what is tested is what ships.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const installer = fs.readFileSync('tools/hotfix/install-session-identity.py', 'utf8');

// ---- THE SHIPPED JAVASCRIPT, RUN ------------------------------------------------------
// JS_BLOCK is a JSON string literal in the installer, so JSON.parse gives back exactly the
// bytes that are written into dist/index.js.
const m = installer.match(/\nJS_BLOCK = ("(?:[^"\\]|\\.)*")\n/);
ok(!!m, 'the installer carries the compiled block');
const jsBlock = JSON.parse(m[1]);

// A fixed key, so a signature is reproducible, and no file is touched.
const sandbox = {
    require: (n) => (n === 'crypto' ? crypto : require(n)),
    process: { env: { BAJA_SESSION_SECRET: 'a-test-key-that-is-long-enough-to-use' } },
    console: { log: () => { }, warn: () => { } },
    fs, path, Buffer, Date, JSON, Math,
    userData: os.tmpdir(),
    app: { get: () => { } },          // the whoami route registers against this
    claimedEmail: () => '',
};
const run = new Function(...Object.keys(sandbox),
    jsBlock + '\nreturn { mintSession, sessionEmail, callerEmail, SESSION_TTL_MS };');
const S = run(...Object.values(sandbox));

const asHeader = (t) => ({ headers: { authorization: 'Bearer ' + t } });

// ---- A SESSION PROVES THE ADDRESS IT WAS MINTED FOR -------------------------------------
const tok = S.mintSession('jeff@example.com');
ok(!!tok && tok.indexOf('.') > 0, 'a session is minted as payload.signature: ' + tok.slice(0, 24) + '...');
ok(S.sessionEmail(asHeader(tok)) === 'jeff@example.com',
    'and verifies back to that address: ' + S.sessionEmail(asHeader(tok)));
// Case and whitespace are not a second identity.
ok(S.mintSession('  JEFF@Example.com ') && S.sessionEmail(asHeader(S.mintSession('  JEFF@Example.com '))) === 'jeff@example.com',
    'an address is folded to one form, so two spellings are not two accounts');

// ---- A TAMPERED SESSION PROVES NOTHING ----------------------------------------------------
// This is the whole point: the payload is readable and editable by anyone holding it, and the
// signature is what makes editing it useless.
const [payload, sig] = tok.split('.');
const other = Buffer.from(JSON.stringify({ e: 'someone@else.com', iat: Date.now(), exp: Date.now() + 1e9 }), 'utf8').toString('base64url');
ok(S.sessionEmail(asHeader(other + '.' + sig)) === '',
    'a payload swapped for another address is refused');
ok(S.sessionEmail(asHeader(payload + '.' + sig.slice(0, -1) + (sig.slice(-1) === 'A' ? 'B' : 'A'))) === '',
    'a signature with one byte changed is refused');
ok(S.sessionEmail(asHeader(payload)) === '', 'a payload with no signature at all is refused');
ok(S.sessionEmail(asHeader(other + '.')) === '', 'nor an empty signature');
ok(S.sessionEmail({ headers: {} }) === '', 'and no header proves nothing');
ok(S.sessionEmail(asHeader('not-a-token')) === '', 'neither does a word');

// A session signed with a DIFFERENT key is refused: this is what stops a token minted
// somewhere else, or an old one after the key is rotated.
const other_key = run(...Object.values(Object.assign({}, sandbox,
    { process: { env: { BAJA_SESSION_SECRET: 'a-different-key-of-sufficient-length' } } })));
ok(S.sessionEmail(asHeader(other_key.mintSession('jeff@example.com'))) === '',
    'a session signed with another key is refused');

// ---- AN EXPIRED SESSION IS NOT A SESSION ----------------------------------------------------
const expired = (() => {
    const p = Buffer.from(JSON.stringify({ e: 'jeff@example.com', iat: 1, exp: 2 }), 'utf8').toString('base64url');
    const sg = crypto.createHmac('sha256', Buffer.from(sandbox.process.env.BAJA_SESSION_SECRET, 'utf8')).update(p).digest('base64url');
    return p + '.' + sg;
})();
ok(S.sessionEmail(asHeader(expired)) === '',
    'a correctly signed but expired session is refused, so a leaked token does not last for ever');
ok(S.SESSION_TTL_MS === 30 * 24 * 60 * 60 * 1000, 'the life of one is thirty days: ' + S.SESSION_TTL_MS);

// ---- WHAT IS NOT AN ADDRESS IS NOT MINTED -------------------------------------------------
for (const bad of ['', 'nobody', 'sub-12345', '@example.com', null, undefined]) {
    ok(S.mintSession(bad) === '', 'nothing is minted for ' + JSON.stringify(bad));
}

// ---- NOTHING IS ENFORCED YET ----------------------------------------------------------------
// The fallback is deliberate: a 403 today would lock out every client that has not started
// sending the token, which is all of them until the frontend ships.
const claimingSandbox = Object.assign({}, sandbox, { claimedEmail: () => 'claimed@example.com' });
const C = run(...Object.values(claimingSandbox));
ok(C.callerEmail({ headers: {} }) === 'claimed@example.com',
    'with no session, the caller is still whoever the request claims');
ok(C.callerEmail(asHeader(tok)) === 'jeff@example.com',
    'and a proved session wins over the claim: ' + C.callerEmail(asHeader(tok)));
ok(/enforcing: false/.test(installer), 'whoami says plainly that nothing is enforced');
ok(/WATCHING BEFORE ENFORCING/.test(installer), 'and a mismatch is logged rather than refused');

// ---- THE INSTALLER REFUSES RATHER THAN HALF-APPLYING -------------------------------------------
// A file that declares mintSession and never calls it starts, signs people in, and issues no
// session. Nothing about that looks wrong, which is what makes it worse than refusing.
ok(/EVERY ANCHOR OR NOTHING/.test(installer), 'it will not apply part of itself');
for (const anchor of ['ANCHOR_FUNCS not in s', 'not mint_at', 'WATCH_FIND not in s']) {
    ok(installer.indexOf(anchor) > 0, 'checking for ' + anchor);
}
ok(/node', '--check'/.test(installer), 'and dist is parsed before the real file is replaced');
ok(/before-session-/.test(installer), 'with the previous copy kept beside it');

// ---- THE INSTALLER, RUN AGAINST A FILE WITH THE THREE ANCHORS IN IT -------------------------
// Not a real server, but the three places this patches, in the shapes the compiled file has
// them. What it proves is the mechanism: the block lands, the result parses, and running it a
// second time changes nothing. The block it lands is byte for byte the one exercised above.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'baja-session-'));
try {
    fs.mkdirSync(path.join(tmp, 'dist'));
    const fixture = [
        "const express = require('express');",
        "const app = express();",
        "function clearForcedSignOut(e) { }",
        "app.post('/oidc/token', async (req, res) => {",
        "    const json = { id_token: 'x' };",
        "    let who = 'jeff@example.com';",
        "    if (who) clearForcedSignOut(who);",
        "    return res.json(json);",
        "});",
        "app.use((req, res, next) => {",
        "    const who = claimedEmail(req);",
        "    if (!who) return next();",
        "    return next();",
        "});",
        "function claimedEmail(req) { return ''; }",
        "const userData = '/tmp';",
        ""
    ].join('\n');
    fs.writeFileSync(path.join(tmp, 'dist', 'index.js'), fixture);

    const { execFileSync } = require('child_process');
    const once = execFileSync('python3', ['tools/hotfix/install-session-identity.py', tmp],
        { encoding: 'utf8' });
    ok(/patched index\.js/.test(once), 'the installer patches a compiled file');

    const after = fs.readFileSync(path.join(tmp, 'dist', 'index.js'), 'utf8');
    execFileSync('node', ['--check', path.join(tmp, 'dist', 'index.js')]);
    ok(true, 'and the result parses, which is checked before the real file is replaced');

    // WHAT THE TEST RAN IS WHAT LANDS. The block between the markers in the patched file is
    // the same text this test exercised above; otherwise the signing proved here would be
    // proving something other than what the server runs.
    const a = after.indexOf('// >>> baja session identity');
    const b = after.indexOf('// <<< baja session identity');
    const landed = after.slice(a + '// >>> baja session identity'.length, b).trim();
    ok(landed === jsBlock.trim(),
        'and is byte for byte the block whose signing was exercised above');

    ok(/json\.baja_session/.test(after), 'the token is minted at the exchange');
    ok(after.indexOf('if (who) clearForcedSignOut(who);') > 0,
        'with the line it was anchored to left intact');

    const twice = execFileSync('python3', ['tools/hotfix/install-session-identity.py', tmp],
        { encoding: 'utf8' });
    ok(/already has it/.test(twice), 'running it again changes nothing');
    ok(fs.readFileSync(path.join(tmp, 'dist', 'index.js'), 'utf8') === after,
        'and the file is identical, so a deploy can be re-run safely');

    ok(fs.readdirSync(path.join(tmp, 'dist')).some((f) => /before-session-/.test(f)),
        'the previous copy is kept beside it');

    // A FILE WITHOUT THE ANCHORS IS REFUSED, not half-patched.
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'baja-session-no-'));
    fs.mkdirSync(path.join(other, 'dist'));
    fs.writeFileSync(path.join(other, 'dist', 'index.js'), 'const app = 1;\n');
    let refused = '';
    try {
        execFileSync('python3', ['tools/hotfix/install-session-identity.py', other],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { refused = '' + ((e.stdout || '') + (e.stderr || '')); }
    ok(/Nothing was changed/.test(refused),
        'a file this does not recognise is refused: ' + refused.trim().split('\n').pop());
    ok(fs.readFileSync(path.join(other, 'dist', 'index.js'), 'utf8') === 'const app = 1;\n',
        'and is left exactly as it was');
    fs.rmSync(other, { recursive: true, force: true });
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
