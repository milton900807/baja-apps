// NO MODEL OR VENDOR NAME REACHES THE SCREEN.
//
//     node tools/test/no-model-name-in-ui.js
//
// Two surfaces name a feature after the script that implements it, and one of those scripts
// is named after the model it was built against. So the waiting badge announced "Snp info
// claude" for several seconds every time somebody clicked More information on a variant, and
// the credits table listed a feature by the same name. A third leak was in the python: a
// timeout rejected with "Claude request timed out", and a failed .py call is reported to the
// user verbatim.
//
// Which model is behind a feature is an implementation detail of this codebase. On screen it
// reads as a leaked internal, and the feature has a name of its own worth showing instead.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// The scrubber lives in lib/core.js, which is prepended to every module, so it is lifted out
// and run rather than described.
const src = fs.readFileSync('lib/core.js', 'utf8');
const a = src.indexOf('var __BAJA_MODEL_WORDS'), b = src.indexOf('function __bajaWaitName');
ok(a > 0 && b > a, 'lib/core.js carries the scrubber');
const uiName = new Function(src.slice(a, b) + ' return __bajaUiName;')();
const c2 = src.indexOf('function __bajaWaitName'), d2 = src.indexOf('\n}', c2);
const waitName = new Function(src.slice(a, d2 + 2) + ' return __bajaWaitName;')();

console.log('the name the waiting badge shows');
// THE CASE THAT WAS REPORTED.
ok(waitName('py/snps/snp_info_claude.py') === 'SNP info',
   'snp_info_claude.py no longer announces the model: ' + waitName('py/snps/snp_info_claude.py'));
ok(!/claude/i.test(waitName('py/snps/snp_info_claude.py')), 'and carries no trace of it');
ok(waitName('/py/usage/claude-usage-report.py') === 'Usage report',
   'nor does the usage report: ' + waitName('/py/usage/claude-usage-report.py'));
ok(waitName('py/sequence/prompt-action.py') === 'Prompt action',
   'a script with no model in its name is unchanged');
ok(waitName('py/editor/x.py?v=3') === 'X', 'a cache-busting query is still stripped');
ok(waitName('py/ion-lib/claude_chat.py') === 'Chat', 'and the chat library reads as Chat');
ok(waitName('') === 'Working', 'with Working as the fallback, as before');
ok(waitName('py/snps/claude.py') === 'Working',
   'and a name that is ONLY the model falls back rather than going blank');

console.log('and the name the credits table shows');
const usage = fs.readFileSync('baja/manchester/menu/my-claude-usage.js', 'utf8');
ok(/const title = \(f\) => __bajaUiName\(f\)/.test(usage),
   'the table runs feature names through the same scrubber');
ok(!/replace\(\/\[-_\]\+\/g, . .\)\.replace\(\/\\b\\w\/g/.test(usage),
   'and no longer prettifies them on its own, which is how the two drifted apart');
ok(uiName('snp_info_claude') === 'SNP info', 'so a recorded feature tag is scrubbed too');

console.log('what the scrubber must not do');
// GPT is a real gene symbol -- glutamic-pyruvic transaminase -- so a broad sweep at anything
// model-shaped would quietly rename somebody's gene. The list stays short for that reason.
ok(uiName('gpt-expression') === 'Gpt expression', 'a gene that looks like a model is left alone');
ok(uiName('opus-count') === 'Count', 'while a model word is taken out as a whole word');
ok(uiName('claudette-scores') === 'Claudette scores', 'and only as a whole word');
ok(uiName('design-helm-chemistry') === 'Design HELM chemistry',
   'acronyms come back as acronyms rather than sentence case: ' + uiName('design-helm-chemistry'));
ok(uiName('export-idt') === 'Export IDT', 'IDT too');
ok(uiName('map-variant-to-track') === 'Map variant to track', 'and ordinary words are left as words');

console.log('the python says what went wrong without naming the model');
const chat = fs.readFileSync('py/ion-lib/claude_chat.py', 'utf8');
const raised = chat.split('\n').filter((l) => /APITimeoutError\(|APIConnectionError\(/.test(l) && /"/.test(l));
ok(raised.length >= 2, 'the two failure paths still report something: ' + raised.length);
ok(!raised.some((l) => /Claude/.test(l)),
   'and neither of them names the model any more');
ok(/the model did not answer within/.test(chat) && /the model could not be reached/.test(chat),
   'they say what happened in words a user can act on');

console.log('and nothing else user-facing carries the name');
// Source comments and import names are not the user interface, so this looks only at the
// strings and labels that get drawn.
const uiFiles = ['baja/lib/server-badge.js', 'baja/manchester/menu/snp-menu.js',
                 'baja/manchester/menu/my-claude-usage.js', 'baja/manchester/menu/text-extract.js'];
for (const f of uiFiles) {
    const t = fs.readFileSync(f, 'utf8');
    // A quoted string holding the word, excluding the exec() paths that name a script on disk.
    const hits = (t.match(/(['"`])[^'"`\n]*\bclaude\b[^'"`\n]*\1/gi) || [])
        .filter((h) => !/\.py/.test(h));
    ok(hits.length === 0, f + ' draws no string naming the model' + (hits.length ? (': ' + hits[0]) : ''));
}

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
process.exit(fails ? 1 : 0);
