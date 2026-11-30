// A RETIRED MODEL ID IS ONE LINE TO FIX, NOT TWENTY-TWO.
//
//     node tools/test/model-retirement.js
//
// On 2026-11-30 claude-sonnet-4-5 was retired and the API started answering 404 for it.
// Every python tool named its own default, so the whole editor prompt bar died at once
// with "model: claude-sonnet-4-5 was not found" and the fix was a sweep of twenty-two
// literals while the application was down.
//
// claude_chat.resolve_model is the one place that now has to change, and it keeps a caller
// that still names the old id working -- a saved project, a scheduled job, a stored
// parameter -- rather than failing it.
const fs = require('fs');
const { execFileSync } = require('child_process');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// ---- NOTHING STILL NAMES THE RETIRED ID AS A DEFAULT ----------------------------------
const out = execFileSync('bash', ['-c',
    "grep -rln 'claude-sonnet-4-5' --include=*.py --include=*.js . 2>/dev/null "
    + "| grep -v node_modules || true"], { encoding: 'utf8' }).trim();
const files = out ? out.split('\n') : [];
const unexpected = files.filter((f) =>
    f.indexOf('py/ion-lib/claude_chat.py') < 0        // the retirement table itself
    && f.indexOf('py/ion-lib/claude_usage.py') < 0    // the price table keeps old ids
    && f.indexOf('tools/test/') < 0);
ok(unexpected.length === 0,
    'no tool still defaults to the retired id: ' + (unexpected.join(', ') || 'none'));

// ---- AND IT IS MAPPED RATHER THAN PASSED THROUGH ----------------------------------------
const got = execFileSync('python3', ['-c',
    "import sys; sys.path.insert(0,'py/ion-lib');\n"
    + "import claude_chat as c;\n"
    + "print('|'.join(c.resolve_model(m) for m in "
    + "['claude-sonnet-4-5','claude-sonnet-5-5','claude-opus-5','gpt-4o','']))"],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('|');

ok(got[0] === 'claude-sonnet-5-5',
    'a caller that still names the retired model keeps working: ' + got[0]);
ok(got[1] === 'claude-sonnet-5-5', 'the current one is passed through: ' + got[1]);
ok(got[2] === 'claude-opus-5',
    'and so is every other Claude model, unchanged: ' + got[2]);
ok(got[3] === got[4] && /^claude-/.test(got[3]),
    'a non-Claude id still routes to the fast model: ' + got[3]);

// ---- A SUBSTITUTION IS SAID, NOT DONE QUIETLY -------------------------------------------
// A different model reasons differently and costs differently, and the caller asked for
// the other one.
const chat = fs.readFileSync('py/ion-lib/claude_chat.py', 'utf8');
ok(/has been retired; using/.test(chat), 'the substitution is written to stderr');
ok(/_SAID_RETIRED/.test(chat), 'once per id, not once per call');

// ---- THE PRICE TABLE KNOWS THE SUCCESSORS ------------------------------------------------
// A model missing from the table is metered at the default rate, which is a quiet wrong
// number on a bill rather than an error.
const usage = fs.readFileSync('py/ion-lib/claude_usage.py', 'utf8');
for (const m of ['claude-sonnet-5-5', 'claude-haiku-5-5']) {
    ok(usage.indexOf('"' + m + '"') > 0, m + ' is priced: ' + (usage.indexOf('"' + m + '"') > 0));
}

// ---- A PARAMETER THE MODEL NO LONGER TAKES ------------------------------------------------
//
// The retirement fix moved every caller onto claude-sonnet-5-5, which then answered 400:
// "`temperature` is deprecated for this model". Every one of those callers is a script with
// nothing to say about sampling parameters, so the parameter is dropped and the request is
// asked again. The NAME comes from the error rather than a table here, because a table would
// have to be edited for every future model, which is the failure being fixed.
const probeSrc = [
    "import sys; sys.path.insert(0,'py/ion-lib')",
    "import claude_chat as c",
    "class R:",
    "    def __init__(s, code, text): s.status_code = code; s.text = text",
    "    def json(s): return {'ok': True}",
    "calls = []",
    "class Q:",
    "    Timeout = TimeoutError",
    "    @staticmethod",
    "    def post(url, headers=None, json=None, timeout=None):",
    "        calls.append(dict(json))",
    "        if 'temperature' in json:",
    "            return R(400, 'temperature is deprecated for this model')",
    "        return R(200, '{}')",
    "c.requests = Q",
    // max_retries = 0, which is what the callers here use: the drop must still get its
    // attempt, or the fix only works for the scripts that happen to configure retries.
    "t = c._Transport('k', 5, 0)",
    "r = t.post({'model': 'claude-sonnet-5-5', 'temperature': 0.2, 'messages': []})",
    "print(len(calls), 'temperature' in calls[-1], r.get('ok'))"
].join('\n');
const probeFile = require('os').tmpdir() + '/baja-param-drop-probe.py';
fs.writeFileSync(probeFile, probeSrc);
const probe = execFileSync('python3', [probeFile],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split(/\s+/);
try { fs.unlinkSync(probeFile); } catch (e) { }

ok(probe[0] === '2', 'the request is asked again after the parameter is dropped: '
    + probe[0] + ' attempts');
ok(probe[1] === 'False', 'without the parameter the model refused');
ok(probe[2] === 'True', 'and the call succeeds, with max_retries at 0 as the callers set it');

ok(/for key in \("temperature", "top_p", "top_k", "stop_sequences"\)/.test(chat),
    'the parameter is named by the error, not chosen from a table of models');
ok(/param_budget/.test(chat), 'and the retry is budgeted, so it cannot loop');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
