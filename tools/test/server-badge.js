// THE SERVER INDICATOR STAYS PUT, STAYS OUT OF THE WAY, AND CAN BE LEFT.
//
//     node tools/test/server-badge.js
//
// Three complaints, three things driven here for real.
//
// IT FLASHED. Every .py call raised and dropped a full-screen panel, so a screen firing
// several in a row strobed. The badge waits before its first appearance and lingers after
// the last call, and the test fires a burst to prove the DOM node is never taken away in
// between.
//
// IT TOOK THE EDITOR. The panel covered the canvas. The badge must not take the pointer
// anywhere except on its own button, which is checked rather than assumed.
//
// IT COULD NOT BE LEFT. Nothing in the engine or in works.py can cancel a running job, so
// the button stops WAITING and the rejection has to say so. A message that implied the work
// had been called off would be a lie about every layer underneath it.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- a DOM just big enough --------------------------------------------------------------
const mkEl = (tag) => ({
    tagName: tag, id: '', attrs: {}, children: [], parentNode: null, style: {},
    innerHTML: '', textContent: '', title: '', type: '',
    setAttribute(k, v) { this.attrs[k] = '' + v; },
    getAttribute(k) { return this.attrs[k]; },
    appendChild(n) { n.parentNode = this; this.children.push(n); return n; },
    removeChild(n) { this.children = this.children.filter((c) => c !== n); n.parentNode = null; },
    querySelector(sel) {
        const m = /\[data-id="([^"]+)"\]/.exec(sel);
        if (!m) return null;
        if (!this.__fields) this.__fields = {};
        if (!this.__fields[m[1]]) this.__fields[m[1]] = mkEl('div');
        return this.__fields[m[1]];
    }
});
const body = mkEl('body');
const head = mkEl('head');
global.document = {
    body: body, head: head,
    createElement: (t) => mkEl(t),
    getElementById: (id) => body.children.find((c) => c.id === id)
        || head.children.find((c) => c.id === id) || null
};
global.window = { env: { apiUrl: 'https://api.example' } };
global.requestAnimationFrame = (f) => setTimeout(f, 0);

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

const badgeEl = () => body.children.find((c) => c.id === 'baja-server-badge') || null;

(async () => {
    // ---- NOTHING AT ALL FOR QUICK WORK --------------------------------------------------
    const b = await load('baja/lib/server-badge.js');
    b.update([{ name: 'Plan', t0: Date.now() }]);
    ok(badgeEl() === null, 'nothing is drawn the moment work starts');
    b.update([]);
    await nap(700);
    ok(badgeEl() === null, 'and work that finishes quickly never draws anything at all');

    // ---- IT APPEARS WHEN THE WAIT IS REAL ------------------------------------------------
    const t0 = Date.now();
    b.update([{ name: 'Blast-uniprot', t0: t0 }]);
    await nap(700);
    const el = badgeEl();
    ok(!!el, 'a wait that goes on draws the badge');
    ok(/right:16px/.test(el.style.cssText) && /bottom:16px/.test(el.style.cssText),
        'in the corner, which is the one place nothing else lives');
    ok(/pointer-events:none/.test(el.style.cssText),
        'and it does not take the pointer, so the editor underneath stays live');
    const btn = el.children.find((c) => c.tagName === 'button');
    ok(!!btn, 'it carries a button');
    ok(/pointer-events:auto/.test(btn.style.cssText), 'which takes the pointer back for itself');
    ok(btn.textContent === 'Stop waiting',
        'labelled Stop waiting, not Cancel: nothing underneath can cancel a running job');
    ok(/not told to stop|carries on/.test(btn.title || ''),
        'and its tooltip says the work probably carries on at the server');
    ok(/Blast-uniprot/.test(el.querySelector('[data-id="what"]').textContent || ''),
        'it names what is running');
    ok(/running on the server/.test(el.querySelector('[data-id="clock"]').textContent || ''),
        'and says where');
    ok(/second/.test(el.querySelector('[data-id="clock"]').textContent || ''),
        'and counts, which is what tells you whether to keep waiting');

    // ---- A BURST IS ONE BADGE, NOT FIVE --------------------------------------------------
    const node = badgeEl();
    b.update([]);
    await nap(120);
    b.update([{ name: 'Plan', t0: Date.now() }]);
    await nap(120);
    b.update([]);
    await nap(120);
    b.update([{ name: 'Isoforms-with-junction', t0: Date.now() }]);
    await nap(120);
    ok(badgeEl() === node, 'a burst of calls never takes the badge away and puts it back');
    ok(/Isoforms-with-junction/.test(node.querySelector('[data-id="what"]').textContent || ''),
        'it just says what is running now');

    // Several at once: the oldest is named and the rest are counted.
    b.update([{ name: 'Plan', t0: t0 }, { name: 'Blast', t0: Date.now() }, { name: 'Sites', t0: Date.now() }]);
    await nap(50);
    const what = node.querySelector('[data-id="what"]').textContent || '';
    ok(/^Plan/.test(what) && /\+2 more/.test(what),
        'with several in flight the oldest is named and the others counted');

    // ---- AND IT GOES WHEN THE WORK DOES --------------------------------------------------
    b.update([]);
    await nap(400);
    ok(badgeEl() !== null, 'it lingers rather than vanishing the instant the last call lands');
    await nap(1200);
    ok(badgeEl() === null, 'and then it goes');

    // ---- STOP ----------------------------------------------------------------------------
    let stopped = 0;
    b.onStop(() => { stopped++; });
    b.update([{ name: 'Plan', t0: Date.now() }]);
    await nap(700);
    badgeEl().children.find((c) => c.tagName === 'button').onclick({ stopPropagation() { } });
    ok(stopped === 1, 'pressing it asks whoever is waiting to stop');
    b.destroy();

    // ---- NOW THE REAL WIRING IN core.js --------------------------------------------------
    // Driven through the real exec, so what is asserted is what a .py call actually does.
    let settle = null;
    const engine = {
        exec: (p, ...a) => {
            if (/\.py$/.test(p)) return new Promise((res, rej) => { settle = { res, rej }; });
            return load(p, ...a);
        },
        createIonFunction: (f) => f, getIonFunction: (r) => r
    };
    global.lion_engine = engine;
    const C = await new AF('exec', 'args', core
        + '\nreturn { exec: exec, stop: __bajaStopWaiting, W: __bajaServerWait };')(load, {});

    // THE TWO THAT STAY QUIET. The planner and the menu picker are asked from a card that
    // is already showing its own busy state over the words the user just typed, so a second
    // indicator about them is noise. They are not wrapped at all.
    const quiet = C.exec('py/bio/editor/plan.py', '{}');
    ok(C.W.waiters.length === 0, 'the planner is not wrapped: its card already says it is busy');
    settle.res({ ok: 1 });
    ok((await quiet).ok === 1, 'and it still answers');

    // A call that answers quickly shows nothing.
    let p = C.exec('py/bio/editor/isoforms-with-junction.py', '{}');
    ok(C.W.waiters.length === 1, 'a .py call is registered as something being waited for');
    ok(C.W.waiters[0].name === 'Isoforms with junction',
        'under a name taken from the script, not its path');
    settle.res({ ok: 1 });
    ok((await p).ok === 1, 'and its answer comes back untouched');
    ok(C.W.waiters.length === 0, 'with nothing left waiting');
    await nap(700);
    ok(badgeEl() === null, 'and a quick call never drew the badge');

    // A call that does not answer raises it.
    p = C.exec('py/bio/protein/blast-uniprot.py', '{}');
    await nap(700);
    ok(badgeEl() !== null, 'a call that goes on raises the badge');
    ok(/Blast uniprot/.test(badgeEl().querySelector('[data-id="what"]').textContent || ''),
        'naming the script being waited for');

    // STOP WAITING: the promise rejects, and says exactly what did and did not happen.
    let err = null;
    p.catch((e) => { err = e; });
    badgeEl().children.find((c) => c.tagName === 'button').onclick({ stopPropagation() { } });
    await nap(20);
    ok(!!err, 'stopping rejects the call that was being waited for, so the editor gets on');
    ok(err && err.__bajaStoppedWaiting === true, 'marked as a stop rather than a failure');
    ok(err && /was not asked to stop/.test(err.message),
        'and the message says the server was not told to stop');
    ok(err && /probably still running/.test(err.message), 'so nobody thinks the work was called off');
    ok(C.W.waiters.length === 0, 'nothing is left in the list');

    // A late answer to a call nobody is waiting for any more changes nothing.
    settle.res({ late: true });
    await nap(20);
    ok(C.W.waiters.length === 0, 'and an answer that arrives afterwards is simply ignored');
    await nap(1300);
    ok(badgeEl() === null, 'the badge goes once nothing is in flight');

    // A real failure is still a real failure, not a stop.
    p = C.exec('py/bio/editor/annotate-from-prompt.py', '{}');
    let err2 = null;
    p.catch((e) => { err2 = e; });
    settle.rej(new Error('the server fell over'));
    await nap(20);
    ok(err2 && /fell over/.test(err2.message), 'a server error still reaches the caller');
    ok(err2 && !err2.__bajaStoppedWaiting, 'and is not dressed up as a stop');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
