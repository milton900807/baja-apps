// WHAT THE ADMIN SCREENS SAY WHEN A CALL FAILS.
//
//     node tools/test/admin-call.js
//
// WHAT WAS ACTUALLY WRONG. The Subscriptions screen reported
//
//     Could not read them: [object Object]
//
// FunctionUtil.POSTJSON and GETJSON resolve on a non-2xx instead of rejecting, and hand back
// Angular's HttpErrorResponse -- an object, with the server's own body nested under .error. Both
// admin screens did `throw new Error('' + r.error)`, which stringifies that object. So in the one
// situation where somebody most needs to be told which ordinary thing is wrong -- the server not
// installed, no session being minted, not an administrator -- the screen said nothing at all.
//
// WHAT THIS PINS.
//
//   EVERY SHAPE PRODUCES WORDS. No reply, whatever it is made of, may come out as [object Object]
//   or as an empty message.
//
//   404 IS A MISSING DEPLOYMENT, NOT A REFUSAL. These routes reach a server only when it is
//   installed; calling that "the server refused" sends somebody to the administrator list to look
//   for a problem that is not there.
//
//   401 NAMES THE FRONTEND. The session is minted by the Angular build, so a server installed
//   without --frontend refuses every call here, and the message has to say so or the deployment
//   looks complete.
//
//   THE SERVER'S OWN WORDS WIN. Anything the server wrote is shown instead of a sentence invented
//   here, however deeply it is nested.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const src = fs.readFileSync('admin/call.js', 'utf8');

// Run the module body the way exec does, with the two transports stubbed.
let reply = null;
const run = async (path_, body) => {
    global.window = { env: {}, location: { origin: 'https://x' } };
    global.GETJSON = async () => reply;
    global.POSTJSON = async () => reply;
    const f = new (Object.getPrototypeOf(async function () { }).constructor)(
        'exec', 'path_', 'bodyObj', 'window', 'GETJSON', 'POSTJSON',
        'return (' + src + ')(path_, bodyObj);');
    return f(null, path_, body, global.window, global.GETJSON, global.POSTJSON);
};
const threw = async (r, path_) => {
    reply = r;
    try { const v = await run(path_ || '/admin/subscriptions'); return { msg: '', value: v }; }
    catch (e) { return { msg: '' + (e && e.message), value: null }; }
};

(async () => {
    // The exact reply that produced the report in the screenshot: Angular's HttpErrorResponse
    // for a route the deployment does not have.
    let r = await threw({ status: 404, error: { error: 'Cannot GET /admin/subscriptions' } });
    ok(!/\[object Object\]/.test(r.msg), '404 does not stringify an object: ' + r.msg);
    ok(/not been installed|no .*route/i.test(r.msg), '404 reads as a missing deployment');
    ok(!/refused/i.test(r.msg), '404 is not reported as a refusal');

    // An HttpErrorResponse whose body is a bare string, and one with no body at all.
    r = await threw({ status: 404, error: 'Cannot GET /admin/admins' }, '/admin/admins');
    ok(/admin\/admins/.test(r.msg) && !/\[object Object\]/.test(r.msg), '404 with a string body: ' + r.msg);
    r = await threw({ status: 404, error: {} });
    ok(r.msg && !/\[object Object\]/.test(r.msg), '404 with an empty body still says something: ' + r.msg);

    r = await threw({ status: 401, error: { error: 'no session' } });
    ok(/frontend/.test(r.msg), '401 names the frontend build: ' + r.msg);

    r = await threw({ status: 403, error: { error: 'not an administrator' } });
    ok(/administrator/.test(r.msg) && !/\[object Object\]/.test(r.msg), '403 says which: ' + r.msg);

    r = await threw({ status: 500, error: { error: 'ENOENT' } });
    ok(/ENOENT/.test(r.msg), 'a 500 shows what the server said: ' + r.msg);

    // The server's own words win over anything invented here, however nested.
    r = await threw({ status: 403, error: { error: { error: 'violetresearch.org is not yours' } } });
    ok(/violetresearch\.org is not yours/.test(r.msg), 'a twice-nested body is still read: ' + r.msg);

    // Nothing about the reply says it failed: hand it back untouched rather than inventing one.
    reply = { domains: ['violetresearch.org'], entries: [] };
    const good = await run('/admin/subscriptions');
    ok(good && good.domains && good.domains[0] === 'violetresearch.org', 'a good reply comes back whole');

    // No shape at all may come out as the message that says nothing.
    for (const bad of [null, undefined, 0, '', { error: {} }, { error: { error: {} } },
    { status: 0, error: { error: null } }, { status: 418, error: { error: {} } }]) {
        const g = await threw(bad);
        ok(!/\[object Object\]/.test(g.msg) && g.msg !== '',
            'readable for ' + JSON.stringify(bad) + ': ' + g.msg);
    }

    // Neither screen may still be stringifying the response itself.
    for (const p of ['admin/subscriptions.js', 'admin/admins.js']) {
        const t = fs.readFileSync(p, 'utf8');
        ok(!/'' \+ r\.error/.test(t), p + ' no longer stringifies r.error');
        ok(/exec\('admin\/call\.js'/.test(t), p + ' goes through the one reader');
    }

    console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
    process.exit(fails ? 1 : 0);
})();
