// A MENU ABOUT A TRACK IS NOT ABOUT A POINT ON THE CANVAS.
//
//     node tools/test/modal-menu.js
//
// The track menu was placed at the press. The track's name tab sits at the top-left of the
// track, so that put it in the corner on top of the layers panel; and the route through the
// selection box used showSideMenu, which collapses the whole thing to a chip in that same
// corner, so the options were in the corner either way and one more press behind a pill.
//
// Modal mode in popup-menu.js is the fix, and this drives it: centred, over a backdrop that
// swallows the press, marked aria-modal so the canvas press handler stands down, scrollable
// rather than dismissed by a wheel, and leaving NOTHING behind when it closes. A backdrop
// left on the page is an invisible sheet over everything that eats every press, which is a
// far worse failure than a menu that would not open.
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

let windowed = null;
const graph = { showSideMenu() { }, showWindowMenu: (l, x, y, w) => { windowed = { l, x, y, w }; } };
const panel = () => body.children.find((c) => c.id === 'baja-popup-menu') || null;
const backdrop = () => body.children.find((c) => c.id === 'baja-popup-backdrop') || null;
const items = [{ label: 'Layers ▸', click: () => { } }, { label: 'Delete track', click: () => { } }];
const tick = () => new Promise((r) => setTimeout(r, 1));

(async () => {
    // ---- CENTRED -----------------------------------------------------------------------
    let pop = await load('baja/manchester/menu/popup-menu.js', graph, items, 0, 0,
        { modal: true, title: 'DNM1' });
    const el = panel();
    ok(!!el, 'a modal menu opens');
    ok(el.style.left === '50%' && el.style.top === '50%', 'in the middle of the window');
    ok(/translate\(-50%, ?-50%\)/.test(el.style.transform || ''),
        'by transform, so it stays centred when the window is resized');
    ok(/max-height/.test(el.style.cssText || '') && /overflow-y:auto/.test(el.style.cssText || ''),
        'and scrolls rather than running off the screen');

    // ---- MODAL -------------------------------------------------------------------------
    ok(!!backdrop(), 'with a backdrop behind it');
    const zEl = +((el.style.cssText.match(/z-index:(\d+)/) || [])[1] || 0);
    const zBk = +((backdrop().style.cssText.match(/z-index:(\d+)/) || [])[1] || 0);
    ok(zBk < zEl, 'the backdrop is behind the menu, not over it');
    ok(el.getAttribute('aria-modal') === 'true', 'and it is marked aria-modal');

    // THE CANVAS STANDS DOWN. layer-row-press.js already tests for exactly this marker, so
    // the two are checked against each other rather than trusted to agree.
    const press = fs.readFileSync('baja/manchester/menu/layer-row-press.js', 'utf8');
    const i0 = press.indexOf('const modalOpen = (g) => {');
    const modalOpen = new Function(press.slice(i0, press.indexOf('\n        };', i0) + 11)
        + '\nreturn modalOpen;')();
    ok(modalOpen({}) === true, 'and the canvas press handler sees a modal is open');

    // ---- A WHEEL SCROLLS IT, IT DOES NOT DISMISS IT -------------------------------------
    await tick();
    ok(!(docHandlers['wheel'] || []).length, 'a wheel does not dismiss a modal');
    ok(!(winHandlers['resize'] || []).length, 'and a resize does not either: it re-centres');

    // ---- IT CLOSES, AND TAKES THE BACKDROP WITH IT --------------------------------------
    let closed = 0;
    pop = await load('baja/manchester/menu/popup-menu.js', graph, items, 0, 0,
        { modal: true, title: 'DNM1', onClose: () => { closed++; } });
    ok(body.children.filter((c) => c.id === 'baja-popup-menu').length === 1,
        'opening another replaces the first rather than stacking');
    ok(body.children.filter((c) => c.id === 'baja-popup-backdrop').length === 1,
        'and leaves one backdrop, not two');
    ok(closed === 0, 'and handing off to the next level is not a dismissal');

    backdrop().fire('mousedown', { stopPropagation() { }, preventDefault() { }, target: backdrop() });
    ok(panel() === null, 'pressing the backdrop closes it');
    ok(backdrop() === null, 'and the backdrop goes with it');
    ok(closed === 1, 'and that IS a dismissal');
    ok(modalOpen({}) === false, 'so the canvas takes its presses back');

    // Escape, the same way.
    await load('baja/manchester/menu/popup-menu.js', graph, items, 0, 0, { modal: true, title: 'DNM1' });
    await tick();
    for (const f of (docHandlers['keydown'] || [])) f({ key: 'Escape', preventDefault() { } });
    ok(panel() === null && backdrop() === null, 'Escape closes it and clears the backdrop');

    // ---- AND THE ORDINARY POINTER MENU IS UNCHANGED -------------------------------------
    await load('baja/manchester/menu/popup-menu.js', graph, items, 400, 300, { title: 'Thing' });
    const el2 = panel();
    ok(!!el2, 'a non-modal menu still opens');
    ok(backdrop() === null, 'with no backdrop');
    ok(el2.getAttribute('aria-modal') !== 'true', 'and no modal marker');
    ok(!/translate\(-50%/.test(el2.style.transform || ''), 'placed at the press, not centred');
    ok(el2.style.left !== '50%', 'at real pixel coordinates');
    await tick();
    ok((docHandlers['wheel'] || []).length > 0, 'and a wheel still dismisses that one');
    try { if (global.window.__bajaPopupMenu) global.window.__bajaPopupMenu.destroy(); } catch (e) { }

    // ---- A PHONE STILL GETS THE FULL-SCREEN LIST ----------------------------------------
    // isMobile is a const in lib/core.js, so it cannot be stubbed from outside: it is
    // driven through what it actually reads, which is the user agent.
    Object.defineProperty(global, 'navigator', {
        configurable: true, writable: true,
        value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }
    });
    windowed = null;
    const r = await load('baja/manchester/menu/popup-menu.js', graph, items, 0, 0, { modal: true });
    ok(r === null && windowed && windowed.l.length === 2,
        'a phone is handed the full-screen list, which is already modal and already centred');
    ok(panel() === null && backdrop() === null, 'and no panel or backdrop is built for it');
    Object.defineProperty(global, 'navigator', { configurable: true, writable: true, value: {} });

    // ---- THE SELECTION MENU GOES THROUGH IT ---------------------------------------------
    // One funnel for the whole tree, so a submenu cannot come out in a different shape from
    // its parent. Read off gene.js rather than assumed.
    const gene = fs.readFileSync('flexigraph/gene.js', 'utf8');
    const si = gene.indexOf('                const show = (list, label) => {');
    const sblk = gene.slice(si, gene.indexOf('\n                };', si));
    ok(/popup-menu\.js/.test(sblk) && /modal: true/.test(sblk),
        'the selection menu opens the centred modal');
    ok(/__side\(\)/.test(sblk), 'and still falls back to the side menu if that throws');
    ok(!/No renderer choice here any more/.test(gene.slice(si, si + 900)),
        'and the comment that said it was always showSideMenu is gone');
    ok(/window\.__bajaPopupMenu && window\.__bajaPopupMenu\.destroy/.test(
        gene.slice(Math.max(0, si - 2500), si)),
        'and closing the selection menu takes the modal down too');

    // ---- AND SO DOES THE TRACK MENU, BY EITHER ROUTE ------------------------------------
    const moh = fs.readFileSync('baja/manchester/menu/mouse-over-highlight.js', 'utf8');
    ok(/CENTRED, WHICHEVER WAY IT WAS OPENED/.test(moh), 'the track menu is centred however it is opened');
    ok(!/__at\.x, __at\.y, \{ title: \(selectedTrack/.test(moh),
        'and is no longer placed at the name tab, which is in the corner');
    ok(/__trackModal\(__in, __title, __top\)/.test(moh),
        'its drawers open as modals too, instead of collapsing to a chip');
    ok(/label: '\\u2039 Back'/.test(moh) || /‹ Back/.test(moh),
        'with a Back that returns to the level above');
    ok(/graph\.addTrackToSelection\(selectedTrack, __trackMenu\)/.test(moh),
        'and the track is still registered in the selection box');

    // ---- ONLY THE NAME TAB OPENS IT ----------------------------------------------------
    // Making the menu a modal lost the gate that said WHEN to open it, so a press on an
    // exon opened the exon's menu and the whole track menu on top of it. The real tail of
    // that handler is lifted out and run both ways rather than read.
    const t0 = moh.indexOf('                const __items = Array.isArray(__trackMenu)');
    const t1 = moh.indexOf('graph.showSideMenu(__trackMenu, null, __top.title);', t0);
    ok(t0 > 0 && t1 > t0, 'the track menu tail was found in the file');
    const tail = moh.slice(t0, t1 + 51);
    const run = new AF('exec', 'graph', 'selectedTrack', '__trackMenu', '__top', 'tabMenuAt', tail);

    let opened = null, sided = null, registered = null;
    const g2 = {
        addTrackToSelection: (t, m) => { registered = { t, m }; },
        showSideMenu: (m, a, l) => { sided = l; }
    };
    const ex2 = async (path, gg, it, x, y, o) => {
        if (/popup-menu\.js$/.test(path)) { opened = { items: it, o: o }; return {}; }
        return null;
    };
    const menu = [{ label: 'Layers \u25b8', click: () => { } }];

    // A press that is NOT on the name tab: registered, and nothing opens.
    await run(ex2, g2, { name: 'DNM1' }, menu, { items: null, title: 'DNM1' }, null);
    ok(registered && registered.t.name === 'DNM1', 'a press elsewhere on the track still registers it');
    ok(opened === null, 'and opens no track menu over whatever was actually clicked');
    ok(sided === null, 'and no side menu either');

    // A press ON the name tab: the centred modal.
    opened = null; sided = null; registered = null;
    await run(ex2, g2, { name: 'DNM1' }, menu, { items: null, title: 'DNM1' }, { x: 12, y: 40 });
    ok(opened && opened.o && opened.o.modal === true, 'a press on the name tab opens the modal');
    ok(opened && opened.o.title === 'DNM1', 'titled with the track');
    ok(registered, 'and registers the track as well');

    // With no selection box to fall back on, the menu is not simply unreachable.
    opened = null;
    await run(ex2, { showSideMenu: () => { } }, { name: 'X' }, menu, { items: null, title: 'X' }, null);
    ok(opened && opened.o.modal === true, 'without a selection box the menu still opens');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
