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
const api = new Function(defs + '\nreturn { OWNS_PRESS, CONTROL, isOtherCanvas };')();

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
