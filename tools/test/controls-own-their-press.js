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
const api = new Function(defs + '\nreturn { OWNS_PRESS, CONTROL, isOtherCanvas, onPaintedControl, onNameTab, setNameHot, onPaintedPanel };')();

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

    // ---- AND THE CARDS IN THE TOP-LEFT ------------------------------------------------------
    //
    // The selection card and the stats card are painted on the main canvas, so nothing
    // stacked above could shield them, and gene.js's own handler does act on them. But this
    // handler runs first, at the window, and was reaching straight past them to what is drawn
    // underneath -- and the cards sit over the top-left, which is exactly where the layer
    // rows, the sashimi arcs and the domain blocks are. A press meant for "Compounds (1)"
    // opened an arc's menu behind it.
    const panelGene = {
        hitSelectionPanel: (x, y) => (x >= 8 && x <= 180 && y >= 60 && y <= 140),
        hitInfoPanel: (x, y) => (x >= 8 && x <= 180 && y >= 8 && y <= 55)
    };
    ok(api.onPaintedPanel(panelGene, 100, 100) === true, 'a press on the selection card is the card\'s');
    ok(api.onPaintedPanel(panelGene, 100, 30) === true, 'and one on the stats card is the stats card\'s');
    ok(api.onPaintedPanel(panelGene, 100, 400) === false, 'a press well below them is not');
    ok(api.onPaintedPanel(panelGene, 600, 100) === false, 'nor one across the canvas from them');
    ok(api.onPaintedPanel({ graph: panelGene }, 100, 100) === true, 'found when the graph is one level in');
    ok(api.onPaintedPanel({}, 100, 100) === false, 'a graph with no cards simply has none');
    ok(api.onPaintedPanel(panelGene, NaN, 100) === false, 'a press with no coordinates is not on anything');
    ok(api.onPaintedPanel({ hitSelectionPanel: () => { throw new Error('nope'); } }, 1, 1) === false,
        'and a graph that throws is not a press on a card');

    // NOTHING IS CONSUMED: the press carries on to gene.js, whose own branches own the card.
    // This handler only stops answering first.
    const iPanel = src.indexOf("rec.control = 'panel'");
    const iArc2 = src.indexOf('A SASHIMI ARC, ASKED BEFORE ANYTHING ABOUT MENUS');
    ok(iPanel > 0 && iPanel < iArc2, 'the cards are asked before the arcs underneath them');
    ok(src.slice(iPanel, iPanel + 200).indexOf('stopImmediatePropagation') < 0,
        'and nothing is consumed, so gene.js still gets the press');

    // ---- A TRACK'S NAME TAB IS A BUTTON TOO -------------------------------------------------
    //
    // Pressing the tab opens the track's menu, and nothing stopped what is drawn UNDER it
    // from taking the same press. A tab sits over the left end of its track, which is
    // exactly where arcs, layer rows and domain blocks are, so a press aimed at the name
    // selected a feature beneath it. Same fault as the toolbar, same shape of fix.
    const tabTrack = { name: 'SPTLC2_mRNA', __nameTab: { x: 10, y: 100, w: 180, h: 22 } };
    const under = { name: 'under', __nameTab: { x: 10, y: 100, w: 180, h: 22 } };
    let gTabs = { track: [under, tabTrack] };

    ok(api.onNameTab(gTabs, 100, 110) === tabTrack,
        'a press inside the tab belongs to the tab');
    ok(api.onNameTab(gTabs, 100, 140) === null,
        'and one below it, on the track itself, does not');
    ok(api.onNameTab(gTabs, 300, 110) === null, 'nor one past its right edge');

    // TOPMOST WINS. Tracks are drawn in order, so a later one is over an earlier one and
    // owns the overlap; taking the first match would hand the press to the track underneath.
    ok(api.onNameTab(gTabs, 100, 110) !== under,
        'where two tabs overlap, the one drawn last owns the press');

    ok(api.onNameTab({ graph: gTabs }, 100, 110) === tabTrack, 'found when the graph is one level in');
    ok(api.onNameTab({ track: [] }, 100, 110) === null, 'a board with no tracks has no tab');
    ok(api.onNameTab(gTabs, NaN, 110) === null, 'a press with no coordinates is not on anything');
    ok(api.onNameTab({ track: [{ name: 'no tab yet' }] }, 100, 110) === null,
        'a track that has not drawn its tab this frame cannot catch a press');

    // ---- AND THE HOVER LIGHT GOES ON THE GRAPH THE PAINTER READS ----------------------------
    //
    // track.draw() is handed the GRAPH (gene.js: tk.draw(this.graph)), so a flag set on the
    // gene object these handlers hold is invisible to the painter. The corner grip's hover
    // light was invisible for exactly this reason before publishGripFlags mirrored it.
    const inner = { track: [tabTrack] };
    const outer = { graph: inner, track: [tabTrack], wake() { outer.woke = true; } };
    ok(api.setNameHot(outer, tabTrack) === true, 'setting the hot tab reports the change');
    ok(outer.__nameTabHot === tabTrack && inner.__nameTabHot === tabTrack,
        'and it reaches the graph one level in, which is the one the painter is given');
    ok(outer.woke === true, 'the canvas is woken, or the light would not appear until something else moved');
    outer.woke = false;
    ok(api.setNameHot(outer, tabTrack) === false && outer.woke === false,
        'the same tab again changes nothing and does not wake the canvas every frame');
    ok(api.setNameHot(outer, null) === true && outer.__nameTabHot === null,
        'and moving off clears it');

    // ---- THE PRESS PATH ASKS ABOUT THE TAB, AND BEFORE WHAT IS UNDER IT ---------------------
    // Asserted against the shipping source rather than a copy: the order is the whole fix.
    const iTool = src.indexOf("rec.control = 'toolbar'");
    const iName = src.indexOf("rec.control = 'name-tab'");
    const iArc = src.indexOf('A SASHIMI ARC, ASKED BEFORE ANYTHING ABOUT MENUS');
    ok(iName > 0, 'the press path has a name-tab branch');
    ok(iTool > 0 && iName > iTool, 'asked after the toolbar');
    ok(iArc > 0 && iName < iArc, 'and BEFORE the arcs and everything else under the tab');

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
