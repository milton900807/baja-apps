// ONE BOOKMARK PANEL, AND IT CAN SAVE.
//
//     node tools/test/bookmark-panel.js
//
// Bookmarks had three faces and none of them was the whole thing: a corner list that said
// in its own comment it was read-only, a management shelf two menus deep in Navigate, and a
// raw JSON editor that nothing linked to and that took the whole store with it on a bad
// brace. The panel you were looking at was not the thing that could save.
//
// What this pins down is the merge: the panel lists the views AND saves, renames and
// deletes them; it hosts in the corner or docked in the bottom panel from ONE
// implementation; the old faces delegate rather than reimplement; and a request typed in the
// box reaches it. The save and delete reports are checked against the STORE, not against
// the call returning -- reporting a change the store does not show is the failure shape this
// editor has had in four separate places.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// ---- A DOM BIG ENOUGH TO CLICK ----------------------------------------------------------
const mkEl = (tag) => {
    const el = {
        tagName: ('' + tag).toUpperCase(), children: [], parentNode: null, attrs: {},
        style: { cssText: '' }, _html: '', textContent: '', title: '', hidden: false,
        get innerHTML() { return this._html; },
        set innerHTML(v) { this._html = '' + v; if (!v) this.children = []; },
        get isConnected() {
            let n = this;
            while (n) { if (n === DOC.body) return true; n = n.parentNode; }
            return false;
        },
        appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
        removeChild(c) {
            const i = this.children.indexOf(c);
            if (i >= 0) { this.children.splice(i, 1); c.parentNode = null; }
            return c;
        },
        setAttribute(k, v) { this.attrs[k] = '' + v; if (k === 'id') this.id = '' + v; },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
        // The header buttons come from an HTML string, so there is nothing to find. The
        // panel guards every one of those lookups, which is what this returns null to prove.
        querySelector() { return null; }
    };
    return el;
};
const walk = (el, fn) => { fn(el); el.children.forEach((c) => walk(c, fn)); };
const DOC = {
    body: mkEl('body'),
    createElement: mkEl,
    getElementById(id) {
        let hit = null;
        walk(DOC.body, (e) => { if (!hit && e.id === id) hit = e; });
        return hit;
    }
};
global.document = DOC;
let docked = null;
global.window = {
    env: { apiUrl: '' },
    addEventListener() { }, removeEventListener() { }
};
global.location = { pathname: '/app/cpd/editor' };
global.sessionStorage = {
    _d: {}, getItem(k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
    setItem(k, v) { this._d[k] = '' + v; }
};
// baja/lib/bookmarks.js keeps ITS bookmarks here, which is the whole reason the two stores
// behave differently: localStorage survives a reload and does not travel with the file.
global.localStorage = {
    _d: {}, getItem(k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
    setItem(k, v) { this._d[k] = '' + v; },
    removeItem(k) { delete this._d[k]; }
};
const LS_KEY = 'baja.bookmarks.v1';
const putBrowserBookmark = (name) => {
    const all = JSON.parse(global.localStorage.getItem(LS_KEY) || '[]');
    all.push({
        id: 'bm-' + name, name: name, at: Date.now(),
        cam: { x0: 100, x1: 400, y0: 10, y1: 90 }, track: 'SPTLC2', pos: 250, gpos: 77511339
    });
    global.localStorage.setItem(LS_KEY, JSON.stringify(all));
};
global.HTMLElement = function () { };
const timers = [];
global.setInterval = (fn) => { timers.push(fn); return timers.length; };
global.clearInterval = () => { };

// ---- THE GRAPH, WITH THE METHODS THE EDITOR ACTUALLY HAS --------------------------------
const said = [];
const errs = [];
let built = 0;
const graph = {
    bookmarks: {},
    canvas: { nativeElement: null },
    grid: { xmin: 100, xmax: 400 },
    graph: { grid: { xmin: 100, xmax: 400 } },
    setMessage: (m) => said.push('' + m),
    setError: (m) => errs.push('' + m),
    // setBookmark names the CURRENT view, which is the whole reason the panel can save.
    setBookmark(nm) { this.bookmarks[nm] = { xmin: 100, xmax: 400, getxmin: () => 100, getxmax: () => 400 }; },
    goToBookmark(b) { this.went = b; },
    buildBookmark() { built++; }
};
global.CurrentLayout = { getStashed: () => graph };

const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;

// What the panel asks of other modules, answered so the test drives it rather than the user.
let nextName = null;        // what prompt-name.js hands back
let confirmRan = false;     // whether confirm.js said yes
const load = async (p, ...a) => {
    if (/prompt-name\.js$/.test(p)) return nextName;
    if (/confirm\.js$/.test(p)) { if (confirmRan && typeof a[1] === 'function') await a[1](); return null; }
    if (/download-hub\.js$/.test(p)) return null;
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
let windowed = null;
// The widget layer renders the card and the empty div inside it. Standing one up here is what
// lets the test check that the SAME panel element ends up inside the window and the dock,
// rather than only that the card was asked for.
const renderCard = (o) => {
    const id = (JSON.stringify(o).match(/baja-bookmark-dock/) ? 'baja-bookmark-dock' : null);
    if (!id || DOC.getElementById(id)) return;
    const host = mkEl('div');
    host.setAttribute('id', id);
    DOC.body.appendChild(host);
};
global.lion_engine = {
    exec: (p, ...a) => load(p, ...a),
    showWidget: (o) => { docked = o; renderCard(o); return null; },
    showModal: (o) => { windowed = o; renderCard(o); return null; }
};

const PANEL = 'baja/manchester/menu/bookmark-panel.js';
const open = (opts) => load(PANEL, graph, {}, opts);
const panelEl = () => DOC.getElementById('baja-bookmark-panel');
// The rows are real elements, so the buttons on them are real handlers.
const rows = () => {
    const p = panelEl();
    if (!p) return [];
    const out = [];
    // A browser bookmark row carries ONE action (delete) and a design row carries two
    // (rename and delete), so the count of actions is not what identifies a row.
    walk(p, (e) => {
        if (e.children.length !== 2) return;
        if (!/border-radius:8px/.test(e.style.cssText || '')) return;
        if (e.children[0].tagName !== 'BUTTON') return;
        const acts = e.children[1].children.length;
        if (acts === 1 || acts === 2) out.push(e);
    });
    return out;
};
const rowNamed = (nm) => rows().find((r) => (r.children[0].innerHTML || '').indexOf('>' + nm + '<') >= 0);
const last = (a) => a[a.length - 1] || '';

(async () => {
    // ---- IT OPENS, AND IT OFFERS TO SAVE ------------------------------------------------
    let r = await open({ where: 'float' });
    ok(r && r.shown === true && r.where === 'float', 'the floating panel opens: ' + JSON.stringify(r));
    let p = panelEl();
    ok(!!p, 'and is in the document');
    ok(p.getAttribute('data-where') === 'float', 'marked with the host it is in, which is how it moves between them');
    const saveBtn = (() => { let hit = null; walk(p, (e) => { if (!hit && /Save the view I am looking at/.test(e.innerHTML || '')) hit = e; }); return hit; })();
    ok(!!saveBtn && typeof saveBtn.onclick === 'function',
       'the panel itself offers to save, which is the whole point of the merge');

    // ---- SAVING -------------------------------------------------------------------------
    said.length = 0; errs.length = 0;
    nextName = 'Exon 3 close-up';
    await saveBtn.onclick();
    ok(Object.keys(graph.bookmarks).indexOf('Exon 3 close-up') >= 0,
       'saving from the panel puts the view in graph.bookmarks, the one store');
    ok(/saved with the design/.test(last(said)), 'and says it travels with the file: ' + last(said));
    ok(rows().length === 1, 'the list redraws from the store rather than from what it expected: ' + rows().length);

    // A save the store does not show is REPORTED AS A FAILURE, not as a success. This is the
    // shape that bit removesnp, the session signing key and two deploy markers.
    const realSet = graph.setBookmark;
    graph.setBookmark = function () { };          // takes the call, stores nothing
    said.length = 0; errs.length = 0;
    nextName = 'Nowhere';
    await saveBtn.onclick();
    ok(!Object.prototype.hasOwnProperty.call(graph.bookmarks, 'Nowhere'), 'nothing was stored');
    ok(/was not saved/.test(last(errs)) && !/saved with the design/.test(said.join(' ')),
       'and the panel says so instead of reporting a save: ' + (last(errs) || last(said)));
    graph.setBookmark = realSet;

    // Cancelling the name prompt saves nothing and says nothing.
    said.length = 0; errs.length = 0;
    nextName = null;
    await saveBtn.onclick();
    ok(Object.keys(graph.bookmarks).length === 1 && !said.length && !errs.length,
       'cancelling the name adds no bookmark and no message');

    // Saving over a name that is already there is a MOVE, not a second bookmark.
    nextName = 'Exon 3 close-up';
    said.length = 0;
    await saveBtn.onclick();
    ok(Object.keys(graph.bookmarks).length === 1, 'saving under an existing name keeps one bookmark');
    ok(/now points at this view/.test(last(said)), 'and says it was moved rather than added: ' + last(said));

    // ---- GOING THERE ----------------------------------------------------------------------
    nextName = 'Promoter'; await saveBtn.onclick();
    let row = rowNamed('Exon 3 close-up');
    ok(!!row, 'each saved view gets a row');
    graph.went = null;
    row.children[0].onclick();
    ok(graph.went === graph.bookmarks['Exon 3 close-up'],
       'clicking the name flies the camera there through goToBookmark');

    // A row for a bookmark that has since gone says so rather than flying nowhere.
    const stale = rowNamed('Promoter');
    delete graph.bookmarks['Promoter'];
    errs.length = 0;
    stale.children[0].onclick();
    ok(/no longer on this design/.test(last(errs)), 'a stale row is honest: ' + last(errs));

    // ---- RENAMING ---------------------------------------------------------------------------
    nextName = 'Exon 3'; built = 0; said.length = 0;
    row = rowNamed('Exon 3 close-up');
    await row.children[1].children[0].onclick({ stopPropagation() { } });
    ok(Object.prototype.hasOwnProperty.call(graph.bookmarks, 'Exon 3')
       && !Object.prototype.hasOwnProperty.call(graph.bookmarks, 'Exon 3 close-up'),
       'rename moves the view to the new name and leaves nothing under the old one');
    ok(built >= 1, 'and rebuilds the bookmarks so the design is serialized with the new name');

    // ---- DELETING ----------------------------------------------------------------------------
    // It asks first, and nothing goes while the question is unanswered.
    confirmRan = false; said.length = 0;
    row = rowNamed('Exon 3');
    await row.children[1].children[1].onclick({ stopPropagation() { } });
    ok(Object.prototype.hasOwnProperty.call(graph.bookmarks, 'Exon 3'),
       'delete asks first: saying nothing keeps the bookmark');
    confirmRan = true;
    await row.children[1].children[1].onclick({ stopPropagation() { } });
    ok(!Object.prototype.hasOwnProperty.call(graph.bookmarks, 'Exon 3'), 'and on yes it goes');
    ok(/deleted/.test(last(said)), 'said plainly: ' + last(said));

    // ---- THE TWO HOSTS, ONE IMPLEMENTATION -----------------------------------------------------
    // A second call for the same host takes it down. That is what the top-row button does.
    r = await open({ where: 'float' });
    ok(r && r.shown === false, 'a second call for the host it is in toggles it off');
    ok(!panelEl(), 'and it leaves the document');

    // Asking for the other host MOVES it rather than leaving two panels listing one design.
    await open({ where: 'float' });
    docked = null;
    r = await open({ where: 'bottom' });
    ok(r && r.shown === true && r.where === 'bottom', 'asking for the bottom panel opens it there');
    ok(docked && docked.componentRef === 'bottomPanel' && docked.wid === 'card',
       'through the bottom-panel widget the rest of the editor uses: ' + JSON.stringify(docked && docked.componentRef));
    const html = JSON.stringify(docked);
    ok(/baja-bookmark-dock/.test(html),
       'which carries an empty div for the panel, so the SAME element and handlers are used in both hosts');
    const dockHost = DOC.getElementById('baja-bookmark-dock');
    ok(!!dockHost && dockHost.children.indexOf(panelEl()) >= 0,
       'and once the widget layer renders that div, the panel is put INSIDE it rather than left on the body');

    // ---- THE SECOND STORE, WHICH IS WHY THE PANEL LOOKED EMPTY --------------------------------
    // "bookmark this site dua" reported Bookmarked "dua" at SPTLC2 while the panel underneath
    // said "No bookmarks yet". Not a rendering bug: there are TWO stores, and the panel showed
    // one of them. graph.bookmarks travels with the design; baja/lib/bookmarks.js keeps a
    // camera rectangle in localStorage, which is where bookmark_site writes and go_to_bookmark
    // reads. A bookmark must not be invisible in the one place a person goes to look for it.
    // toggle: false re-opens in the same host instead of closing, which is what the
    // capability passes and what a redraw needs here.
    const reopen = () => open({ where: 'float', toggle: false });
    graph.bookmarks = {};
    putBrowserBookmark('dua');
    await reopen();
    let shown = [];
    walk(panelEl(), (e) => { if (/font-weight:700/.test(e.innerHTML || '')) shown.push(e.innerHTML); });
    ok(shown.join(' ').indexOf('dua') >= 0,
       'a bookmark saved by bookmark_site shows in the panel: ' + JSON.stringify(shown.join(' ').slice(0, 80)));
    ok(!/No bookmarks yet/.test(panelEl().children.map((c) => c.innerHTML).join(' ')
        + rows().map((r) => r.innerHTML).join(' ')),
       'and the panel does not say there are none while listing one');

    // With only one store in use there are no headings, because then they are noise.
    let heads = [];
    walk(panelEl(), (e) => { if (/text-transform:uppercase/.test(e.style.cssText || '')) heads.push(e.textContent); });
    ok(heads.length === 0, 'one store in use, no headings: ' + JSON.stringify(heads));

    // With BOTH in use they are headed by where they live, which is the thing a person needs
    // to know: one travels with the file and the other stays in this browser.
    graph.bookmarks = { 'Exon 3': { xmin: 100, xmax: 400, getxmin: () => 100, getxmax: () => 400 } };
    await reopen();
    heads = [];
    walk(panelEl(), (e) => { if (/text-transform:uppercase/.test(e.style.cssText || '')) heads.push(e.textContent); });
    ok(heads.length === 2 && /design/i.test(heads[0]) && /browser/i.test(heads[1]),
       'both stores, both headed: ' + JSON.stringify(heads));
    shown = [];
    walk(panelEl(), (e) => { if (/font-weight:700/.test(e.innerHTML || '')) shown.push(e.innerHTML); });
    ok(shown.join(' ').indexOf('Exon 3') >= 0 && shown.join(' ').indexOf('dua') >= 0,
       'and both are listed together rather than one hiding the other');

    // A browser bookmark offers no rename, because that store has no rename: faking one out of
    // a delete and a re-save would move the view to wherever the camera happens to be.
    const duaRow = rows().find((r) => (r.children[0].innerHTML || '').indexOf('dua') >= 0);
    ok(!!duaRow, 'the browser bookmark has a row');
    ok(duaRow.children[1].children.length === 1,
       'with delete only, and no rename it cannot honour: ' + duaRow.children[1].children.length);
    const designRow = rows().find((r) => (r.children[0].innerHTML || '').indexOf('Exon 3') >= 0);
    ok(designRow && designRow.children[1].children.length === 2,
       'while a design bookmark keeps both rename and delete');

    // Deleting one asks first and is checked against the store.
    confirmRan = false;
    await duaRow.children[1].children[0].onclick({ stopPropagation() { } });
    ok(JSON.parse(global.localStorage.getItem(LS_KEY)).length === 1, 'delete asks first');
    confirmRan = true;
    await duaRow.children[1].children[0].onclick({ stopPropagation() { } });
    ok(JSON.parse(global.localStorage.getItem(LS_KEY)).length === 0, 'and on yes it leaves localStorage');
    graph.bookmarks = {};

    // ---- AND A MAIN WINDOW, WHICH WAS ASKED FOR ALONGSIDE THE DOCK ----------------------------
    // "as a control panel on the bottom panel AS WELL AS a main window" is two hosts, and the
    // first version read it as one: the old window was retired into the dock, so nothing
    // showed in a window at all. The window is the same card with NO componentRef, through
    // showModal -- the shape every other main window in the editor uses.
    await open({ where: 'float' });
    windowed = null; docked = null;
    r = await open({ where: 'window' });
    ok(r && r.shown === true && r.where === 'window', 'it opens as a window: ' + JSON.stringify(r));
    ok(!!windowed && windowed.wid === 'card', 'through showModal, as a card');
    ok(!windowed.componentRef,
       'with NO componentRef, which is what makes it a main window rather than a bottom panel');
    ok(docked === null, 'and it does not also open the bottom panel');
    ok(/baja-bookmark-dock/.test(JSON.stringify(windowed)),
       'carrying the same empty div, so the window runs the same panel and the same handlers');

    // All three hosts are one implementation, and each offers the two it is not in, so
    // whichever one is reached first leads to the others.
    p = panelEl();
    ok(p.getAttribute('data-where') === 'window', 'the panel knows which host it is in');
    ok(/bk-dock/.test(p.children[0].innerHTML) && /bk-float/.test(p.children[0].innerHTML),
       'the window offers dock and corner');
    ok(!/bk-window/.test(p.children[0].innerHTML), 'and not itself');
    await open({ where: 'float' });
    const corner = panelEl().children[0].innerHTML;
    ok(/bk-window/.test(corner) && /bk-dock/.test(corner), 'the corner offers window and dock');
    ok(!/bk-float/.test(corner), 'and not itself');

    // An unknown host is the corner rather than nothing: a typo must not leave the panel with
    // nowhere to be.
    await open({ where: 'float' });
    r = await open({ where: 'sideways' });
    ok(r && r.shown === true && r.where === 'float', 'an unknown host falls back to the corner: ' + r.where);

    // ---- THE OLD FACES DELEGATE --------------------------------------------------------------
    const nav = fs.readFileSync('baja/manchester/menu/bookmark-nav.js', 'utf8');
    ok(/bookmark-panel\.js/.test(nav) && nav.length < 1600,
       'bookmark-nav.js is a face of the panel, not a second implementation: ' + nav.length + ' bytes');
    ok(!/read-only|read only/i.test(nav), 'and no longer calls itself read-only, because it is not');
    const modal = fs.readFileSync('baja/manchester/modal/show-bookmarks.js', 'utf8');
    ok(/bookmark-panel\.js/.test(modal), 'the old window opens the panel');
    ok(/where: 'window'/.test(modal),
       'as a WINDOW, which is what it was: retiring it into the dock left nothing in a window at all');
    ok(!/wid: 'json'/.test(modal) && !/JSON\.parse/.test(modal),
       'and the raw JSON editor of the whole store is gone, with it the bad brace that took every bookmark');

    // ---- AND IT IS REACHABLE FROM THE BOX -------------------------------------------------------
    const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    ok(/name: 'bookmarks'/.test(cap), 'typing bookmarks in the box reaches it');
    ok(/'corner', 'bottom', 'window'/.test(cap), 'and can be asked for in any of the three hosts');
    // A PLAIN "bookmarks" MEANS THE CORNER. This defaulted to the bottom panel, on the reading
    // that the control panel was what "show the panel" meant. The panel IS the thing in the
    // corner: it needs nothing else to open first and it leaves the canvas visible behind it.
    ok(/default: 'corner'/.test(cap), 'and a plain request means the corner');
    ok(/where: \(a && a\.where === 'bottom'\) \? 'bottom'/.test(cap)
       && /: 'float'/.test(cap),
       'so no argument falls through to the floating corner panel rather than to the dock');
    ok(/toggle: false/.test(cap),
       'and a request to SHOW the panel cannot be answered by hiding the one that is up');
    ok(/bookmark-panel\.js/.test(cap), 'through the one panel');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
