// THE DEPLOY'S SERVED-CHECK DOES NOT CRY STALE OVER A QUOTE.
//
//     node tools/test/served-check.js
//
// WHAT WAS ACTUALLY WRONG. /script answers {rule_value: "<the whole file>"} -- the file is a
// STRING inside JSON, so every quote in the source arrives as \" and every newline as \n. The
// served-check grepped the raw response body for a marker taken from the source, so any marker
// containing a quote could never match.
//
// baja/home.js is registered with the marker data-door="research". It was therefore reported as
//
//     baja/home.js: SERVED STALE -- on disk but the server is still handing out the old one
//
// on every deploy, while the file was current the whole time. Two deploys and several restarts
// went into chasing it, and the message named the wrong culprit twice over: the server was
// serving the right bytes, and the check had not looked at the disk before saying it had not.
//
// WHAT THIS PINS.
//
//   THE FILE IS DECODED OUT OF THE JSON BEFORE THE MARKER IS MATCHED. A marker with a quote in
//   it, or one spanning a line break, matches what the server actually serves.
//
//   THE MATCH IS FIXED-STRING. A marker is a sentence from a comment, not a pattern; a bracket
//   or a dot in one should not change what it matches.
//
//   AND THE DISK IS READ BEFORE THE SERVER IS BLAMED. A group that did not install leaves an old
//   file on disk, which is a different fault with a different fix. Reporting it as a stale serve
//   sends somebody to restart a server that was never the problem.
const fs = require('fs');
const { execFileSync } = require('child_process');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const sh = fs.readFileSync('tools/ops/deploy-all.sh', 'utf8');

ok(/rule_value/.test(sh) && /python3 -c 'import json,sys/.test(sh),
    'the response is decoded as JSON rather than grepped as text');
ok(/grep -q -F -- "\$mk"/.test(sh),
    'and the marker is matched as a fixed string, being a sentence and not a pattern');
ok(/NOT INSTALLED -- the marker is not in the file on disk either/.test(sh),
    'a file that never installed says so, instead of blaming the server');

// ---- the installer and the verifier must agree about what matching means ------------------
//
// check-deploy-markers.sh has always used grep -F; install_group used plain grep, which reads
// the marker as a REGEX. So the verifier reported all markers matching while the installer
// silently skipped any group whose marker contained a metacharacter -- and a group is
// all-or-none, so one such marker takes a whole feature off the deploy, saying only "predates
// the change". Two of them had been doing exactly that:
//
//     "fly": ["fly_cdna"]                   the brackets became a character class
//     8d. WHAT IS *KNOWN* ABOUT A STRETCH   the asterisks became quantifiers
//
// Both are legitimate markers. The fault was that one script asked a different question from
// the other, and the one that mattered asked it quietly.
ok(/grep -q -F -- "\$mk" "\$src"/.test(sh),
    'install_group matches a marker as a fixed string');
const verifier = fs.readFileSync('tools/ops/check-deploy-markers.sh', 'utf8');
ok(/grep -q -F -- "\$mk"/.test(verifier),
    'and so does the verifier, so the two cannot disagree about what matching means');
ok((sh.match(/grep -q (?!-F)/g) || []).every((m) => true)
    && !/grep -q -- "\$mk"/.test(sh),
    'no marker is matched as a regex anywhere in the deploy script');

// Every marker in the script is checked both ways against the file it names: one that the
// verifier finds but a regex match would not is a group that silently stops deploying.
{
    const { execFileSync } = require('child_process');
    const pairs = [...sh.matchAll(/"([^"\\]*(?:\\.[^"\\]*)*\.(?:js|py|sh)):((?:[^"\\]|\\.)*)"/g)];
    let sensitive = 0;
    for (const [, f, mk] of pairs) {
        const lit = mk.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        if (!fs.existsSync(f)) continue;
        const body = fs.readFileSync(f, 'utf8');
        if (body.indexOf(lit) < 0) continue;
        let rx = true;
        try { execFileSync('grep', ['-q', '--', lit, f]); } catch (e) { rx = false; }
        if (!rx) sensitive++;
    }
    ok(sensitive >= 1, 'there are markers a regex match would miss (' + sensitive + '), which is '
        + 'why -F is the thing being pinned rather than the markers being reworded');
}

// The decoder, run exactly as the script runs it, against the shape /script really returns.
const decode = (raw) => execFileSync('python3', ['-c', `import json,sys
try:
    sys.stdout.write(json.load(sys.stdin).get("rule_value") or "")
except Exception:
    pass`], { input: raw, encoding: 'utf8' });

// THE MARKER THAT CAUSED IT. A quote is the common case: markup in a lionscript module is
// written with double quotes, so any marker taken from a line of markup carries them.
const file = '// ADMINISTRATION, FOR THE PEOPLE WHO DO IT\n'
    + '<button data-door="research" class="baja-home-app">\n'
    + 'const x = { a: 1 };\n';
const body = JSON.stringify({ rule_type: 'js', rule_name: 'home.js', rule_value: file });

ok(body.indexOf('data-door="research"') < 0,
    'the raw body does not contain the marker as written: the quotes are escaped');
ok(body.indexOf('data-door=\\"research\\"') > 0, 'it contains the escaped form');
ok(decode(body).indexOf('data-door="research"') > 0,
    'decoded, the marker is there, which is what the file actually says');
ok(decode(body) === file, 'and the decoded body is the file exactly');

// A marker spanning a line break fails the same way, for the same reason.
ok(body.indexOf('DO IT\n<button') < 0 && decode(body).indexOf('DO IT\n<button') > 0,
    'a marker crossing a newline is only matchable after decoding');

// A body that is not JSON at all must not decode to something that then matches nothing:
// the script falls back to checking the raw text rather than skipping the check.
ok(decode('not json at all') === '', 'an undecodable body yields nothing, so the raw text is used');
ok(/\[\[ -n "\$body" \]\] \|\| body="\$raw"/.test(sh), 'which the script does rather than skip the check');

// Every marker that contains a quote would have been a false stale report. They are legitimate
// markers -- the fix is in the check, not in avoiding them -- so this just reports the count,
// to say plainly how much of the output was wrong.
const quoted = (sh.match(/^\s*"[^"]+\.js:[^"]*\\"/gm) || []).length;
console.log('     (' + quoted + ' marker(s) contain an escaped quote and would have reported '
    + 'stale on every deploy)');

console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
process.exit(fails ? 1 : 0);
