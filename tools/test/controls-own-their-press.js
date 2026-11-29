// A CONTROL OVER THE CANVAS OWNS ITS OWN PRESS.
//
//     node tools/test/controls-own-their-press.js          (needs jsdom)
//
// Pressing the zoom button zoomed AND opened a menu for whatever was painted under it,
// which with a track scrolled up beneath the toolbar is a CDD bar.
//
// The cause is one line that was right when it was written: a press counts as a canvas
// press when the topmost element at that point is the canvas, OR anything inside the
// canvas's own container. The second half exists for the wrappers the shell puts over the
// canvas, and the toolbar lives in that same container, so the controls counted as canvas.
//
// Two kinds of thing have to be excluded and only one of them is obvious. The ordinary
// controls are <button> and friends. The zoom and pan controls are not: they are their own
// canvas widget layered over the main one, so to elementFromPoint they are a <canvas> --
// which is exactly what we were testing for being.
const fs = require('fs');
const { JSDOM } = require('jsdom');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const dom = new JSDOM(`<!doctype html><html><body>
  <div id="box">
    <canvas id="main" width="1000" height="800"></canvas>
    <div id="overlay-label">a decorative overlay</div>
    <canvas id="toolbar" width="400" height="40"></canvas>
    <button id="zoom">+</button>
    <ion-button id="ionzoom"><ion-icon id="ionicon"></ion-icon></ion-button>
  </div>
  <div role="dialog" id="modal">a dialog</div>
</body></html>`);
global.window = dom.window; global.document = dom.window.document;
const $ = (id) => document.getElementById(id);

// The two tests, lifted from layer-row-press.js so this is the arithmetic that ships.
const src = fs.readFileSync('baja/manchester/menu/layer-row-press.js', 'utf8');
const defs = src.slice(src.indexOf("const OWNS_PRESS = "),
    src.indexOf('const describe = (el) =>'));
const api = new Function(defs + '\nreturn { OWNS_PRESS, CONTROL, isOtherCanvas, onPaintedControl };')();

// The decision the press handler makes, in the order it makes it.
const el = $('main'), box = el.parentElement;
const belongsToCanvas = (top) => {
    if (!(top === el || (box && top && box.contains(top) && !top.closest(api.OWNS_PRESS)))) return false;
    if (top && top !== el && (top.closest(api.CONTROL) || api.isOtherCanvas(top, el))) return false;
    return true;
};

(() => {
    ok(belongsToCanvas(el) === true, 'a press on the canvas itself is the canvas');
    ok(belongsToCanvas($('overlay-label')) === true,
       'and so is one on a decorative overlay in the same container, which is what the '
       + 'container rule was written for');

    // ---- THE ONE THAT WAS BITING ------------------------------------------------------------
    ok(belongsToCanvas($('toolbar')) === false,
       'another canvas over the canvas is NOT the canvas: the zoom and pan controls are '
       + 'their own canvas widget, so they are not buttons and the obvious rule misses them');

    // ---- AND THE ORDINARY CONTROLS ------------------------------------------------------------
    ok(belongsToCanvas($('zoom')) === false, 'a button over the canvas owns its press');
    ok(belongsToCanvas($('ionzoom')) === false, 'an ion-button does');
    ok(belongsToCanvas($('ionicon')) === false,
       'and so does the icon INSIDE one, which is what elementFromPoint actually returns');
    ok(belongsToCanvas($('modal')) === false, 'a dialog still owns its own press');

    // ---- AND THE ONE NEITHER RULE ABOVE CAN SEE ---------------------------------------------
    //
    // The toolbar across the top -- zoom in, zoom out, expand vertically -- is painted on
    // the MAIN canvas and hit-tested in screen pixels by the graph itself. To
    // elementFromPoint it is the canvas we are standing on, so belongsToCanvas says yes to
    // every one of those buttons and the handler went on to open a menu for whatever was
    // drawn underneath. Both rules above are about something being IN FRONT of the canvas;
    // this one is not in front of anything.
    const hits = [{ id: 'zoom_in', x0: 100, y0: 0, x1: 140, y1: 36 }];
    const geneLike = { hitControlButton: (x, y) => (hits.find((d) => x >= d.x0 && x <= d.x1 && y >= d.y0 && y <= d.y1) || {}).id || null };

    ok(api.onPaintedControl(geneLike, 120, 18) === true,
       'a press on a button painted on the canvas is the button\'s');
    ok(api.onPaintedControl(geneLike, 120, 400) === false,
       'and one well below it is not');
    ok(api.onPaintedControl(geneLike, 300, 18) === false,
       'nor one beside it on the same row');

    // THE GEOMETRY IS NOT COPIED. The graph already knows where its buttons are, and a
    // second copy here would be a second answer to go stale. Asked on the wrapper and on
    // the one inside it, because the object handed round is sometimes either.
    ok(api.onPaintedControl({ graph: geneLike }, 120, 18) === true,
       'found when the graph is one level in');
    ok(api.onPaintedControl({ graph: { graph: geneLike } }, 120, 18) === true, 'or two');
    ok(api.onPaintedControl({}, 120, 18) === false,
       'and a graph with no buttons to ask about simply has none');
    ok(api.onPaintedControl(geneLike, NaN, 18) === false, 'a press with no coordinates is not on anything');
    ok(api.onPaintedControl({ hitControlButton: () => { throw new Error('nope'); } }, 1, 1) === false,
       'and a graph that throws is not a press on a button');

    // ---- THE RELEASE GOES WITH THE PRESS ----------------------------------------------------
    //
    // Even with the press handled, the mouse UP went on to open a context menu: every other
    // early return in that handler sets __downMenuHandled and the toolbar branch did not.
    // The button worked, which is why it read as the canvas being too eager rather than as
    // this being missed.
    //
    // Read off gene.js. Driving mouseDownListener would mean standing up most of the
    // editor, and the thing worth pinning is small and exact: that this branch sets the
    // flag before it returns.
    const gene = fs.readFileSync('flexigraph/gene.js', 'utf8');
    const i = gene.indexOf('const hitBtn = this.hitControlButton(xs, ys);');
    ok(i > 0, 'the toolbar branch is in the press handler');
    const branch = gene.slice(i, i + 260);
    ok(/__downMenuHandled = true/.test(branch),
       'and it marks the press handled, so the release does not open a menu underneath');
    ok(branch.indexOf('__downMenuHandled = true') < branch.indexOf('handleControlButton'),
       'before running the button, so an await in there cannot let the up through first');
    ok(/if \(this\.__downMenuHandled\) \{ this\.__downMenuHandled = false; return; \}/.test(gene),
       'and the release is what reads that flag');

    // Listed by what they ARE, not by a class the toolbar happens to use today.
    for (const tag of ['a href="#"', 'input', 'select', 'textarea']) {
        const d = document.createElement('div');
        d.innerHTML = '<' + tag + '></' + tag.split(' ')[0] + '>';
        box.appendChild(d.firstChild);
    }
    ok(belongsToCanvas(box.querySelector('input')) === false, 'an input does too');
    ok(belongsToCanvas(box.querySelector('select')) === false, 'and a select');

    // A tabindex of -1 is "focusable by script", not "a control": plenty of scroll
    // containers carry it, and treating those as controls would make the canvas dead.
    const scroller = document.createElement('div');
    scroller.setAttribute('tabindex', '-1');
    box.appendChild(scroller);
    ok(belongsToCanvas(scroller) === true, 'a tabindex of -1 is not a control');

    // ---- IT IS ASKED ON HOVER TOO ----------------------------------------------------------------
    // A glow following the pointer across the toolbar says those bars can be pressed
    // there, and they cannot.
    const move = src.slice(src.indexOf('const onMove = (e) =>'));
    ok(/isOtherCanvas\(over, el\)/.test(move), 'the hover asks the same question');
    ok(/__arcHover_transient_ = null/.test(move) && /__cddHover_transient_ = null/.test(move),
       'and clears whatever was lit when the pointer moves onto a control');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
