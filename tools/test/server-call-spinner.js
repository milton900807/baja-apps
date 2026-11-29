// EVERY SERVER CALL THAT TAKES TIME SAYS SO, WHEREVER IT WAS STARTED FROM.
//
//     node tools/test/server-call-spinner.js
//
// The indicator was being added one caller at a time, and the callers nobody had got to yet
// still ran in silence: the exon comparison is one server call per exon with nothing but a
// corner line that fades, which reads exactly like a dead click. Every one of those calls
// goes through exec(), so that is where it is answered.
//
// WHAT CHANGED, AND WHY THIS FILE DID. That answer used to be working.js, which covers the
// screen, and this test asserted the panel. Covering the screen turned a one-minute model
// call into a one-minute outage of the editor, and because the panel went up and down per
// burst it flashed. The answer is now a badge in the corner that does not take the pointer
// and does not come and go between calls, so the assertions moved with it. The INTENT is
// the same and is still the point: a slow call says so, a quick one says nothing, a burst
// says it once, and a failure does not leave it running.
//
// In jsdom rather than a hand-rolled DOM, which is also what makes the pointer-events and
// position assertions below worth anything.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const badge = () => document.getElementById('baja-server-badge');
const panel = () => document.getElementById('baja-working');
// It shows after about half a second and lingers about a second, so the waits here are
// either side of those rather than on top of them.
const AFTER_SHOW = 700, AFTER_HIDE = 1400;

(async () => {
    // Core's own exec, with the engine under it stubbed: a .py path returns a promise the
    // test controls, a .js path loads the real module.
    let release = null, calls = [];
    const engine = {
        exec: (p, ...a) => {
            calls.push(p);
            if (/\.py/.test(p)) return new Promise((res) => { release = () => res({ ok: true }); });
            const src = fs.readFileSync(p, 'utf8');
            return new AF('exec', 'args', core + '\nreturn (' + src + ')')(engine.exec, {})
                .then((f) => (typeof f === 'function' ? f(...a) : f));
        },
        createIonFunction: (f) => f, getIonFunction: (r) => r
    };
    global.lion_engine = engine;
    const api = await new AF('exec', 'args',
        core + '\nreturn { exec: exec, wait: __bajaServerWait, name: __bajaWaitName, quiet: __bajaWaitQuiet };')(engine.exec, {});

    ok(typeof api.exec === 'function', 'core has the one exec every call goes through');
    ok(api.name('py/baja/sequence-space/find-subseq.py') === 'Find subseq',
       'a script names itself readably: ' + api.name('py/baja/sequence-space/find-subseq.py'));

    // ---- a slow server call raises it by itself -----------------------------------------
    let p1 = api.exec('py/baja/sequence-space/find-subseq.py', 'AAA', 'CCC');
    await sleep(200);
    ok(!badge(), 'nothing is raised for a call that might still be quick');
    await sleep(500);
    ok(!!badge(), 'but a call still going after a moment raises it');
    ok(badge() && /Find subseq/.test(badge().textContent),
       'named for the script that is running: ' + (badge() ? badge().textContent.slice(0, 40) : ''));

    // ---- AND IT STAYS OUT OF THE WAY ----------------------------------------------------
    // The complaint that caused this change: the old panel covered the canvas, so the
    // editor was unusable for as long as a model took. These two assertions are the whole
    // difference.
    // Read off the parsed style rather than the text it was set from: jsdom normalises
    // cssText, so a regex over it is testing the formatter and not the rule.
    ok(badge().style.position === 'fixed' && !badge().style.inset, 'it does not cover the screen');
    ok(badge().style.pointerEvents === 'none',
       'and does not take the pointer, so the editor underneath stays live');
    const stop = badge().querySelector('button');
    ok(!!stop && stop.style.pointerEvents === 'auto',
       'except on its own button, which takes them back');
    ok(stop && stop.textContent === 'Stop waiting',
       'labelled for what it does: nothing here can cancel a job the server is already running');

    release(); await p1; await sleep(AFTER_HIDE);
    ok(!badge(), 'and it comes down once the call returns');

    // ---- a fast call raises nothing -----------------------------------------------------
    const fast = api.exec('py/x/quick.py');
    release(); await fast; await sleep(AFTER_SHOW);
    ok(!badge(), 'a call that returns at once never raises anything at all');

    // ---- a burst is ONE badge, not one per call -----------------------------------------
    // Twenty-two exons is twenty-two calls; raising and dropping between each is a strobe.
    const releases = [];
    const engine2 = Object.assign({}, engine, {
        exec: (p, ...a) => {
            if (/\.py/.test(p)) return new Promise((res) => releases.push(() => res({ ok: true })));
            return engine.exec(p, ...a);
        }
    });
    global.lion_engine = engine2;
    const api2 = await new AF('exec', 'args', core + '\nreturn { exec: exec, wait: __bajaServerWait };')(engine2.exec, {});
    const burst = [api2.exec('py/a.py'), api2.exec('py/b.py'), api2.exec('py/c.py')];
    await sleep(AFTER_SHOW);
    ok(!!badge(), 'the burst raises it');
    const was = badge();
    ok(/\+2 more/.test(was.textContent), 'and says how many are in flight');
    releases[0](); await burst[0]; await sleep(60);
    ok(badge() === was, 'the same node stays up while the rest are still running');
    releases[1](); releases[2](); await Promise.all(burst); await sleep(60);
    ok(badge() === was, 'and is still the same node a moment after the last one lands');
    await sleep(AFTER_HIDE);
    ok(!badge(), 'before coming down once: not once per call');
    ok(api2.wait.waiters.length === 0,
       'with nothing left counted as in flight: ' + api2.wait.waiters.length);

    // ---- a failure does not leave it running --------------------------------------------
    const engine3 = Object.assign({}, engine, {
        exec: (p, ...a) => (/\.py/.test(p)
            ? new Promise((res, rej) => { release = () => rej(new Error('server said no')); })
            : engine.exec(p, ...a))
    });
    global.lion_engine = engine3;
    const api3 = await new AF('exec', 'args', core + '\nreturn { exec: exec, wait: __bajaServerWait };')(engine3.exec, {});
    const bad = api3.exec('py/boom.py').catch((e) => e.message);
    await sleep(AFTER_SHOW);
    ok(!!badge(), 'up while it runs');
    release();
    ok((await bad) === 'server said no', 'the error still reaches the caller, unchanged');
    await sleep(AFTER_HIDE);
    ok(!badge(), 'and it does not outlive it');

    // ---- STOP WAITING --------------------------------------------------------------------
    const api4 = await new AF('exec', 'args', core + '\nreturn { exec: exec, wait: __bajaServerWait };')(engine.exec, {});
    global.lion_engine = engine;
    const stuck = api4.exec('py/forever.py').catch((e) => e);
    await sleep(AFTER_SHOW);
    ok(!!badge(), 'a call that never answers keeps it up');
    badge().querySelector('button').click();
    const e4 = await stuck;
    ok(e4 && e4.__bajaStoppedWaiting === true, 'pressing stop settles the call for the caller');
    ok(e4 && /was not asked to stop/.test(e4.message),
       'with a message that does not pretend the job was cancelled');
    ok(api4.wait.waiters.length === 0, 'and nothing is left being waited for');
    await sleep(AFTER_HIDE);
    ok(!badge(), 'and it goes');

    // ---- somebody else's panel is left alone ---------------------------------------------
    // An operation that raised its own is saying something more specific than this can
    // ("Searching exon 3 of 22"). The badge no longer competes with it: it is in a corner,
    // so both can be on screen, and neither takes the other down.
    global.lion_engine = engine;
    const mine = await engine.exec('baja/lib/working.js', 'Exons of DNM1 against DNM3', 'One search per exon.');
    mine.step('Searching exon 3 of 22');
    const p4 = api.exec('py/slow.py');
    await sleep(AFTER_SHOW);
    ok(panel() && /Searching exon 3 of 22/.test(panel().textContent),
       "the operation's own panel still says its own more specific thing");
    ok(!!badge(), 'and the badge is up beside it rather than instead of it');
    release(); await p4; await sleep(AFTER_HIDE);
    ok(!!panel() && /Searching exon 3 of 22/.test(panel().textContent),
       'a call finishing underneath does NOT take the owner\'s panel down');
    mine.done();
    await sleep(40);
    ok(!panel(), 'it goes when its own owner says so');

    // ---- the ask card asks for itself ----------------------------------------------------
    ok(api.quiet('/py/bio/editor/plan.py') === true,
       'the planner is left to the card, which is already showing its own busy state');
    ok(api.quiet('py/bio/search-region-in-track.py') === false, 'everything else is covered');

    console.log(fails ? ('\n' + fails + ' failed') : '\nall assertions passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
