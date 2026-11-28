// A MODAL TAKES THE WHOLE CANVAS, NOT PART OF IT.
//
//     node tools/test/modal-blocks-the-canvas.js          (needs jsdom)
//
// The confirm panel ("Delete the layer ... ?") is a CENTER MENU drawn on the graph canvas,
// not a DOM modal, so elementFromPoint sees the canvas and every hit test happily
// answered: a press behind the confirm opened an arc menu over the top of it with the
// question still unanswered underneath.
//
// This gate used to sit in front of everything and was removed for being too broad: it
// also blocked presses whenever an ordinary side menu was open anywhere on screen, which
// is what kept the arcs dead for a morning. The distinction it was missing is the whole
// point of having it back. A CENTER menu is modal and owns the entire canvas until it is
// answered. A SIDE menu is not modal and owns only the pixels it covers.
const fs = require('fs');
const { JSDOM } = require('jsdom');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.window = dom.window; global.document = dom.window.document;

const src = fs.readFileSync('baja/manchester/menu/layer-row-press.js', 'utf8');
const block = src.slice(src.indexOf('const modalOpen = (g) => {'),
    src.indexOf('// What, stacked over the canvas, owns a press instead of it.'));
const modalOpen = new Function('document', block + '\nreturn modalOpen;')(document);

(() => {
    // ---- THE CENTER MENU IS MODAL ---------------------------------------------------------
    ok(modalOpen({ menuVisible: () => true }) === true,
       'a center menu open means nothing on the canvas is pressable');
    ok(modalOpen({ menuVisible: () => false }) === false,
       'and with none open the canvas answers as usual');

    // ---- A SIDE MENU IS NOT -----------------------------------------------------------------
    // This is the half that was wrong in both directions before: blocking on it killed the
    // arcs, and not blocking on the center menu let a press through the confirm.
    ok(modalOpen({ menuVisible: () => false, side_menu: { bg: 'rgba(0,0,0,0.9)' } }) === false,
       'a side menu does not make the canvas dead: it owns only the pixels it covers, '
       + 'which insideCanvasMenu decides');
    ok(/insideCanvasMenu/.test(src) && /overCanvasMenu/.test(src),
       'and both rules are still in the file, each doing its own job');

    // ---- AND A REAL DOM MODAL FROM THE SHELL --------------------------------------------------
    const add = (html) => { document.body.insertAdjacentHTML('beforeend', html); };
    const clear = () => { document.body.innerHTML = ''; };
    const g = { menuVisible: () => false };
    for (const [html, what] of [
        ['<dialog open>hi</dialog>', 'an open dialog'],
        ['<div aria-modal="true">hi</div>', 'anything that says it is modal'],
        ['<div role="alertdialog">hi</div>', 'an alert dialog'],
        ['<ion-alert></ion-alert>', 'an ion alert'],
        ['<ion-loading></ion-loading>', 'a loading overlay']
    ]) {
        clear(); add(html);
        ok(modalOpen(g) === true, what + ' blocks the canvas');
    }
    // A dialog that is NOT open is markup, not a modal: plenty of shells keep one in the
    // DOM all the time.
    clear(); add('<dialog>hi</dialog>');
    ok(modalOpen(g) === false, 'a closed dialog does not');
    clear();
    ok(modalOpen(g) === false, 'and an empty page does not');

    // A graph that cannot answer must not take the canvas down with it.
    ok(modalOpen({ menuVisible: () => { throw new Error('no'); } }) === false,
       'a graph whose menuVisible throws is treated as having no modal, not as blocked '
       + 'forever');
    ok(modalOpen(null) === false, 'and no graph at all is survivable');

    // ---- IT IS ASKED ON THE PRESS AND ON THE HOVER ----------------------------------------------
    ok(/if \(modalOpen\(g\)\) \{ rec\.modal = true; return; \}/.test(src),
       'the press asks it before any hit test');
    ok(src.indexOf('rec.modal = true') < src.indexOf('const arc = arcAt(g, p)'),
       'before the arcs, the domains and everything else');
    const move = src.slice(src.indexOf('const onMove = (e) =>'));
    ok(/if \(modalOpen\(g\)\)/.test(move),
       'and the hover does too: a glow tracking the pointer behind a confirm invites a '
       + 'press that will not land');
    ok(/__arcHover_transient_ = null/.test(move.slice(move.indexOf('if (modalOpen(g))'))),
       'clearing whatever was lit when the modal goes up');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
