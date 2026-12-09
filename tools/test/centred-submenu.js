// A SUBMENU OF A CENTRED MENU IS CENTRED TOO.
//
//     node tools/test/centred-submenu.js
//
// The track menu opens in the middle of the window. Choosing Models from it opened the
// model list at the top-left corner, because a row's click is handed the coordinates its
// menu was given and a centred menu was given 0, 0: it was never at a point. Every level
// under a centred menu has to take the middle as well, whether the next level is another
// popup or an older script that calls graph.showSideMenu, and a row that opens NOTHING
// must not leave the middle armed for some unrelated menu opened afterwards.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// ---- a DOM just big enough -------------------------------------------------------------
const mkEl = (tag) => {
    const e = {
        tagName: tag, id: '', attrs: {}, children: [], parentNode: null,
        style: {}, innerHTML: '', offsetWidth: 240, offsetHeight: 300, handlers: {},
        setAttribute(k, v) { this.attrs[k] = '' + v; },
        getAttribute(k) { return this.attrs[k]; },
        appendChild(n) { n.parentNode = this; this.children.push(n); return n; },
        removeChild(n) { this.children = this.children.filter((c) => c !== n); n.parentNode = null; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        contains(n) { return n === this; },
        focus() { },
        addEventListener(t, f) { (this.handlers[t] = this.handlers[t] || []).push(f); },
        fire(t, ev) { for (const f of (this.handlers[t] || [])) f(ev || { stopPropagation() { }, preventDefault() { }, target: this }); }
    };
    return e;
};
const body = mkEl('body');
const docHandlers = {};
global.document = {
    body: body,
    createElement: (t) => mkEl(t),
    getElementById: (id) => body.children.find((c) => c.id === id) || null,
    querySelector: (sel) => {
        // Only what the code under test actually asks for.
        for (const c of body.children) {
            if (/aria-modal="true"/.test(sel) && c.getAttribute('aria-modal') === 'true') return c;
            if (/dialog\[open\]/.test(sel) && c.tagName === 'dialog') return c;
        }
        return null;
    },
    addEventListener(t, f) { (docHandlers[t] = docHandlers[t] || []).push(f); },
    removeEventListener(t, f) { docHandlers[t] = (docHandlers[t] || []).filter((g) => g !== f); },
    execCommand: () => true
};
const winHandlers = {};
global.window = {
    env: { apiUrl: '' }, innerWidth: 1600, innerHeight: 900,
    addEventListener(t, f) { (winHandlers[t] = winHandlers[t] || []).push(f); },
    removeEventListener(t, f) { winHandlers[t] = (winHandlers[t] || []).filter((g) => g !== f); }
};
Object.defineProperty(global, 'navigator', { configurable: true, writable: true, value: {} });

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a), createIonFunction: (f) => f, getIonFunction: (r) => r };

const mkGraph = () => {
    const g = { showSideMenu() { }, showWindowMenu() { }, __floatAt: null, armed: [],
        canvas: { getCTX: () => ({ canvas: { width: 1600, height: 800,
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 800 }) } }) },
        armFloatingMenu(sx, sy, title, opts) {
            this.__floatAt = { sx: sx, sy: sy, at: Date.now(), center: !!(opts && opts.center) };
            this.armed.push(this.__floatAt);
            return true;
        } };
    return g;
};
const panel = () => body.children.find((c) => c.id === 'baja-popup-menu') || null;
const backdrop = () => body.children.find((c) => c.id === 'baja-popup-backdrop') || null;
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 2));
const POP = 'baja/manchester/menu/popup-menu.js';
const centred = (el) => !!el && el.style.left === '50%' && el.style.top === '50%'
    && /translate\(-50%, ?-50%\)/.test(el.style.transform || '');
// Choose row i of whatever menu is open, the way a click on its button arrives.
const choose = (i) => {
    const el = panel();
    const btn = { disabled: false, getAttribute: () => '' + i };
    el.fire('click', { target: { closest: () => btn }, stopPropagation() { }, preventDefault() { } });
};
const pressElsewhere = () => {
    for (const f of (docHandlers['mousedown'] || []).slice()) f({ target: body });
};
const reset = () => {
    try { if (window.__bajaPopupMenu) window.__bajaPopupMenu.destroy(); } catch (e) { }
    try { if (window.__bajaPopupCentred) window.__bajaPopupCentred.cancel(); } catch (e) { }
    for (const k of Object.keys(docHandlers)) docHandlers[k] = [];
};

(async () => {
    // ---- THE CASE THAT WAS WRONG: Models, from the centred track menu --------------------
    let graph = mkGraph();
    let got = null;
    const models = [{ label: 'Splicing ▸', click: (sx, sy) => load(POP, graph, [{ label: 'BajaSplice', click: () => { } }], sx, sy, { title: 'Splicing' }) },
        { label: 'Secretion', click: () => { } }];
    const top = [{ label: 'Models...', click: (sx, sy) => { got = [sx, sy]; return load(POP, graph, models, sx, sy, { title: 'Models' }); } },
        { label: 'Delete track', click: () => { } }];

    await load(POP, graph, top, 0, 0, { modal: true, title: 'MAPK8IP3_mRNA' });
    ok(centred(panel()), 'the track menu opens in the middle');
    choose(0); await tick();
    ok(got && got[0] === 0 && got[1] === 0, 'its row is handed 0, 0, which is what sent the submenu to the corner');
    ok(centred(panel()), 'and the Models menu it opens is in the middle as well');
    ok(!!backdrop() && panel().getAttribute('aria-modal') === 'true', 'over a backdrop, marked modal, like its parent');
    ok(body.children.filter((c) => c.id === 'baja-popup-backdrop').length === 1, 'one backdrop, not one per level');

    // ---- AND THE LEVEL UNDER THAT --------------------------------------------------------
    choose(0); await tick();
    ok(centred(panel()), 'a submenu of the submenu is centred too');
    ok(/Splicing/.test(panel().innerHTML), 'and it is the right one');
    reset();

    // ---- A SUBMENU THAT TAKES A MOMENT TO ARRIVE -----------------------------------------
    graph = mkGraph();
    const slow = [{ label: 'Models...', click: async (sx, sy) => { await tick(20); return load(POP, graph, models, sx, sy, { title: 'Models' }); } }];
    await load(POP, graph, slow, 0, 0, { modal: true, title: 'T' });
    choose(0); await tick(40);
    ok(centred(panel()), 'a submenu that loads something first still lands in the middle');
    reset();

    // ---- A MENU AT THE POINTER KEEPS ITS SUBMENUS AT THE POINTER --------------------------
    graph = mkGraph();
    const atPointer = [{ label: 'More ▸', click: (sx, sy) => load(POP, graph, models, sx, sy, { title: 'More' }) }];
    await load(POP, graph, atPointer, 400, 300, { title: 'Here' });
    ok(!centred(panel()), 'a menu opened at the pointer is at the pointer');
    choose(0); await tick();
    ok(!centred(panel()) && /px$/.test(panel().style.left), 'and so is its submenu: ' + panel().style.left + ', ' + panel().style.top);
    ok(!backdrop(), 'with no backdrop');
    ok(graph.armed.length === 0, 'and nothing is armed for it');
    reset();

    // ---- A CALLER THAT WANTS THE POINTER SAYS SO -----------------------------------------
    graph = mkGraph();
    const insists = [{ label: 'Pick a spot ▸', click: () => load(POP, graph, models, 500, 200, { title: 'Spot', modal: false }) }];
    await load(POP, graph, insists, 0, 0, { modal: true, title: 'T' });
    choose(0); await tick();
    ok(!centred(panel()), 'modal: false is honoured under a centred parent');
    reset();

    // ---- A ROW THAT OPENS NOTHING DOES NOT CENTRE WHATEVER COMES NEXT ---------------------
    graph = mkGraph();
    let ran = 0;
    const runs = [{ label: 'Secretion', click: () => { ran++; } }];
    await load(POP, graph, runs, 0, 0, { modal: true, title: 'T' });
    choose(0); await tick();
    ok(ran === 1 && panel() === null, 'a row that runs a tool closes the menu and opens nothing');
    ok(!!window.__bajaPopupCentred, 'the middle is on offer for the moment');
    ok(graph.armed.length === 1 && graph.armed[0].center, 'and for a script that uses the side menu: a centred floating session is armed');
    pressElsewhere();
    ok(!window.__bajaPopupCentred, 'the next press anywhere withdraws it');
    ok(graph.__floatAt === null, 'and disarms the floating session nothing drew in');
    await load(POP, graph, models, 700, 400, { title: 'Later' });
    ok(!centred(panel()), 'so a menu opened at the pointer afterwards is at the pointer');
    reset();

    // ---- A SIDE MENU THAT DID DRAW IS LEFT ALONE -----------------------------------------
    graph = mkGraph();
    const side = [{ label: 'Variants ▸', click: () => { graph.__floatAt.rendered = true; } }];
    await load(POP, graph, side, 0, 0, { modal: true, title: 'T' });
    choose(0); await tick();
    const live = graph.__floatAt;
    pressElsewhere();
    ok(graph.__floatAt === live && live.center, 'a floating menu already on screen keeps its session through a press');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
