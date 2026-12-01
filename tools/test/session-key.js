// THE SIGNING KEY SURVIVES A RESTART.
//
//     node tools/test/session-key.js
//
// WHAT WAS ACTUALLY WRONG, and it ran for a day before anybody could see it.
//
// install-session-identity.py injected JavaScript calling path.join(path.dirname(
// path.resolve(userData))). In dist/index.js there is no bare `path` -- TypeScript emits
// const path_1 = __importDefault(require("path")) -- so sessionKey() threw ReferenceError on
// its first line on every call. The throw is caught, and the fallback is a PER-PROCESS random
// key. So sessions were minted, looked entirely normal, and every one of them was invalidated by
// the next restart: thirty-eight restarts in a day, each silently signing everybody out, with
// nothing on any screen saying so. The only trace was one warning line per start.
//
// This is the shape of failure that costs the most: the fallback was written to keep sessions
// working rather than fail, the warning said exactly what had happened, and both were correct --
// and nobody reads a warning that has been there since the beginning.
//
// WHAT THIS PINS.
//
//   THE INJECTED CODE USES ONLY WHAT EXISTS IN A COMPILED MODULE. require('path') and __dirname
//   are there in dist/ and in src/ alike, so one line is right in both and no emitted identifier
//   has to be guessed at.
//
//   A TOKEN MINTED BY ONE PROCESS VERIFIES IN THE NEXT. That is the whole point of a key on disk,
//   and it is the assertion that would have caught this on the day it was written.
//
//   THE SCRIPT REPAIRS A FILE IT HAS ALREADY PATCHED. already() was the only question asked, so a
//   server carrying the broken version would be told it already had it and left throwing. The
//   marker says the patch is present, not that it works.
//
//   AND THE KEY IS NOT WORLD-READABLE. Anybody who can read it can mint a session for any address.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const SCRIPT = 'tools/hotfix/install-session-identity.py';
const src = fs.readFileSync(SCRIPT, 'utf8');

// ---- the shape of the injected code -------------------------------------------------------
ok(!/path\.join\(path\.dirname\(path\.resolve\(userData\)\)/.test(
    src.replace(/^BROKEN_KEYFILE = .*$/m, '').replace(/^# .*$/gm, '')),
    'the blocks no longer call bare path or userData');
ok(/require\('path'\)\.join\(__dirname/.test(src),
    'they use require(path) and __dirname, which exist in a compiled module');
ok(/BAJA_SESSION_KEY_FILE/.test(src),
    'and the location can be set outright, for a deployment that wants it elsewhere');
ok(/def repair\(/.test(src) && /if repair\(path_, is_js\)/.test(src),
    'an already-patched file is repaired rather than left alone');

// ---- the real thing: mint in one process, verify in another ---------------------------------
const ns = fs.mkdtempSync(path.join(os.tmpdir(), 'sesskey-'));
fs.mkdirSync(path.join(ns, 'dist'));

// Read JS_BLOCK out of the script itself, so this tests what is actually injected.
const block = JSON.parse('"' + /^JS_BLOCK = "([\s\S]*?)"$/m.exec(src)[1] + '"');
const mod = path.join(ns, 'dist', 'index.js');
fs.writeFileSync(mod,
    'const fs = require("fs");\n'
    + 'const app = { get: () => {}, use: () => {} };\n'
    + 'function claimedEmail(req) { return ""; }\n'
    + '// >>> baja session identity\n'
    + block
    + '\n// <<< baja session identity\n'
    + 'module.exports = { sessionKey, mintSession, sessionEmail };\n');

// A FRESH PROCESS EACH TIME, which is the only way to test this: a per-process key looks
// identical to a persisted one inside one process, which is exactly why it went unnoticed.
// console.log is silenced before the module is loaded: sessionKey() announces the key it
// generated on stdout, which would otherwise arrive mixed into the value being read.
const run = (expr) => execFileSync(process.execPath, ['-e',
    'console.log = () => {}; console.warn = () => {};'
    + 'const m = require(' + JSON.stringify(mod) + '); process.stdout.write(String(' + expr + '));'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

const token = run("m.mintSession('jeffmilto@gmail.com')");
ok(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token), 'a session is minted: ' + token.slice(0, 24) + '...');

const who = run('JSON.stringify(m.sessionEmail({headers:{"x-baja-session":' + JSON.stringify(token) + '}}))');
ok(who === '"jeffmilto@gmail.com"',
    'and a token minted by one process verifies in the next, which is the restart: ' + who);

const keyFile = path.join(ns, '.baja-session-key');
ok(fs.existsSync(keyFile), 'the key is beside the server, not inside the dist a deploy replaces');
ok((fs.statSync(keyFile).mode & 0o077) === 0, 'and is not readable by anybody else: '
    + (fs.statSync(keyFile).mode & 0o777).toString(8));

// A FORGED SIGNATURE IS NOT A SESSION, checked here because the whole admin gate rests on it.
const forged = token.split('.')[0] + '.' + 'x'.repeat(token.split('.')[1].length);
ok(run('JSON.stringify(m.sessionEmail({headers:{"x-baja-session":' + JSON.stringify(forged) + '}}))') === '""',
    'a payload with a wrong signature proves nothing');
ok(run('JSON.stringify(m.sessionEmail({headers:{}}))') === '""', 'and no header proves nothing');

// ---- the repair, against a file carrying the broken line ------------------------------------
const broken = fs.readFileSync(mod, 'utf8').replace(
    /const keyFile = \('' \+ \(process\.env\.BAJA_SESSION_KEY_FILE \|\| ''\)\)\.trim\(\)\s*\n\s*\|\| require\('path'\)\.join\(__dirname, '\.\.', '\.baja-session-key'\);/,
    "const keyFile = path.join(path.dirname(path.resolve(userData)), '.baja-session-key');");
ok(/path\.resolve\(userData\)/.test(broken), 'the fixture carries the line as it was deployed');
fs.writeFileSync(mod, broken);
fs.rmSync(keyFile, { force: true });

const out = execFileSync('python3', [SCRIPT, ns], { encoding: 'utf8' });
ok(/repaired the signing key path/.test(out), 'the script repairs it: ' + out.split('\n')
    .filter((l) => /repaired|left alone/.test(l)).join(' | '));
ok(!/path\.resolve\(userData\)/.test(fs.readFileSync(mod, 'utf8')), 'and the broken line is gone');

const t2 = run("m.mintSession('jeffmilto@gmail.com')");
ok(run('JSON.stringify(m.sessionEmail({headers:{"x-baja-session":' + JSON.stringify(t2) + '}}))')
    === '"jeffmilto@gmail.com"', 'after which a session survives a restart again');
ok(fs.readdirSync(ns).concat(fs.readdirSync(path.join(ns, 'dist')))
    .some((f) => /\.before-keyfix-/.test(f)), 'with the previous copy kept beside it');

// Running it twice changes nothing more.
const again = execFileSync('python3', [SCRIPT, ns], { encoding: 'utf8' });
ok(/already has it; left alone/.test(again), 'and a repaired file is then left alone: '
    + again.split('\n').filter((l) => /left alone|repaired/.test(l)).join(' | '));

fs.rmSync(ns, { recursive: true, force: true });
console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
process.exit(fails ? 1 : 0);
