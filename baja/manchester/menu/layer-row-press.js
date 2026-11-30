function (graph, genegraph_panel_layout) {
    // A PRESS ON A LAYER'S LABEL ROW OPENS ITS MENU, whatever else the graph is doing; a press on a
    // layer label's round "?" (TrackLayer.__drawDecor) opens its explanation.
    //   exec('baja/manchester/menu/layer-row-press.js', graph, genegraph_panel_layout)
    //
    // The rows under a track's name (baja/bio/track.js, kept as rectangles on track.__layerTabs) used
    // to be hit-tested from a mouse-down LISTENER that mouse-over-highlight.js registers on the graph.
    // That chain only runs when no side menu is open, no centre menu is up, the graph's listeners have
    // not been cleared by a mode change, and nothing earlier in the press swallowed it. After a paste
    // the Tour's side menu and a run of mode changes are exactly what is going on, and the row would
    // react to the pointer (it highlights) while the press did nothing.
    //
    // So the press is caught here instead, at the WINDOW, in the capture phase -- before the canvas, the
    // graph or the app's own handlers see it -- and not on the canvas element alone:
    //   * an element stacked over the canvas is then no obstacle: the press is tested against where
    //     the canvas IS, and the topmost element there only has to be the canvas or something in the
    //     same container (a menu, a modal or a popup over it is left to handle its own press);
    //   * both pointerdown and mousedown are listened for. If the app takes pointerdown and calls
    //     preventDefault, the browser never sends the mousedown at all, so a mousedown-only handler
    //     would never fire; one press is only ever acted on once.
    // If the press lands on a row it is consumed -- the canvas neither starts a pan nor deselects from
    // it -- and the row's menu opens. Anywhere else the event goes on untouched.
    //
    // Installed once per page; calling this again (mouse-over-highlight.js re-runs whenever the hover
    // is restored) only refreshes which graph it talks to.
    //
    // FOR DEBUGGING: window.__bajaLayerRowInfo() says where the canvas is, which rows exist, and what the
    // last press did (whether it was seen, where, what was under it, whether it hit a row).
    return (async () => {
        let cv = null;
        try { const fg = graph.graph || graph; cv = fg.canvas.canvas.nativeElement; } catch (e) { cv = null; }
        if (!cv) { try { const fg = graph.graph || graph; cv = fg.canvas.getCTX().canvas; } catch (e) { cv = null; } }
        if (!cv || !cv.addEventListener) return false;

        const S = window.__bajaLayerRow = window.__bajaLayerRow || { installed: false, last: null, presses: 0 };
        S.cv = cv;                                   // the CURRENT canvas: a new editor page has a new one
        S.graph = graph; S.layout = genegraph_panel_layout;
        if (S.installed) return true;
        S.installed = true;

        const toCanvas = (e, el) => {
            const r = el.getBoundingClientRect();
            return {
                x: (e.clientX - r.left) * (r.width ? el.width / r.width : 1),
                y: (e.clientY - r.top) * (r.height ? el.height / r.height : 1)
            };
        };
        const rowAt = (g, p) => {
            for (const t of ((g && g.track) || [])) {
                for (const r of ((t && t.__layerTabs) || [])) {
                    if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return { track: t, row: r };
                }
            }
            return null;
        };
        // A layer label's round "?" (TrackLayer.__drawDecor stamps its position and time on the layer
        // each frame). Only stamps from the latest frame count, so a label that has scrolled away or
        // been hidden cannot catch the press.
        const helpAt = (g, p) => {
            const last = window.__decorHelpLastDraw || 0;
            for (const t of ((g && g.track) || [])) {
                for (const L of ((t && t.track_layers) || [])) {
                    const hr = L && L.__helpRect;
                    if (!hr || hr.t < last - 300) continue;
                    const dx = p.x - hr.x, dy = p.y - hr.y;
                    if (dx * dx + dy * dy <= (hr.r + 3) * (hr.r + 3)) return L;
                }
            }
            return null;
        };
        // A SASHIMI ARC. Stamped by TrackLayer.drawSashimi as it strokes each curve --
        // centre, radius and the two angles, in the same canvas pixels this press is
        // converted to.
        //
        // THIS IS THE THIRD HOME FOR THIS TEST AND THE REASON IS THE ONE WRITTEN AT THE TOP
        // OF THIS FILE. It began inside `graph.getTrack(x, y) >= 0` over in
        // mouse-over-highlight.js, which asks whose ROW the pointer is in while an arc is
        // drawn above its track. Moved to that file's mouse-up, it ran after
        // showContextMenu and was skipped whenever a menu was already on screen. Moved to
        // that file's mouse-down, it still went through the graph's own listener chain and
        // through pressPx -- and the canvas is scaled: its backing store is not its CSS
        // size, which is why toCanvas above multiplies by el.width / r.width. A press
        // measured without that factor lands somewhere else entirely on a scaled display,
        // and every arc reads as fifty pixels away from a pointer that is on it.
        //
        // Everything painted on this canvas and pressed by where it was painted belongs
        // here, for the same reasons the layer rows and the "?" are here.
        // WHICH OBJECT THE ARCS WERE STAMPED ON.
        //
        // There are two graphs here and this file is handed the outer one. A layer is
        // drawn by gene.js as plot.draw(this.graph), so TrackLayer.drawSashimi stamps the
        // INNER graph, while everything in this handler is given the object that WRAPS it
        // -- the one whose canvas is reached as (graph.graph || graph) thirty lines up.
        // Reading the stamps off the outer object found undefined every time, which is a
        // hit test that can only ever say no, however right the geometry is.
        //
        // This exact mistake was made once already in this editor, with the track-link
        // painters: redraw() put them on one object and the press looked for them on the
        // other. The fix there was the fix here -- ask both, and take the one that has
        // them.
        const arcHome = (g) => {
            for (const o of [g, g && g.graph, g && g.graph && g.graph.graph]) {
                try { if (o && o.__arcHits_transient_ && o.__arcHits_transient_.length) return o; }
                catch (e) { }
            }
            return null;
        };
        const arcAt = (g0, p) => {
            const g = arcHome(g0);
            const arcs = g && g.__arcHits_transient_;
            if (!arcs || !arcs.length) return null;
            // A STAMP IS STALE AGAINST THE LAST DRAW, NEVER AGAINST THE CLOCK.
            //
            // THIS is why pressing an arc did nothing in any of the three places this test
            // has lived, and the geometry was never the problem. The check used to be "was
            // this stamped within 400 ms of now", and a canvas does not redraw while nobody
            // is touching it: it draws on wake and then sits there. Read a sentence, move
            // the pointer, press -- the arcs were stamped seconds ago, nothing has moved,
            // every stamp is exactly right, and all of them were thrown away for being old.
            // The rarer the press, the surer the failure, which is why it looked like the
            // feature simply did not work.
            //
            // What makes a stamp stale is a NEWER draw that did not restamp it: a layer
            // hidden, removed or scrolled out leaves its last stamps behind while the rest
            // refresh. So the comparison is against the most recent draw pass, however long
            // ago that was. helpAt above has always done it this way, against
            // __decorHelpLastDraw, which is why the round "?" buttons work on an idle
            // canvas and the arcs did not.
            const lastDraw = g.__arcHitsAt_transient_ || 0;
            let hit = null, best = 10;          // pixels: an arc is a thin line
            for (const e2 of arcs) {
                if (!e2) continue;
                if ((e2.t || 0) < lastDraw - 300) continue;
                const dx = p.x - e2.cx, dy = p.y - e2.cy;
                const d = Math.abs(Math.sqrt(dx * dx + dy * dy) - e2.r);
                if (d > best) continue;
                // On the drawn part of the circle only: an arc is a sixth of one and the
                // other five sixths run under the track and off the screen.
                const ang = Math.atan2(dy, dx);
                const a0 = Math.min(e2.a0, e2.a1), a1 = Math.max(e2.a0, e2.a1);
                if (ang < a0 - 0.03 || ang > a1 + 0.03) continue;
                best = d; hit = e2;
            }
            return hit;
        };
        // WHY A PRESS ON AN ARC DID NOTHING, without a deploy to find out. Three states look
        // identical from the chair: nothing stamped (the layer never reached the sashimi
        // renderer), stamped but the press was elsewhere, and near one but outside the drawn
        // span. Recorded on every press into the same place __bajaLayerRowInfo() reads.
        const arcMiss = (g0, p) => {
            try {
                const g = arcHome(g0) || g0;
                const arcs = (g && g.__arcHits_transient_) || [];
                let near = null, which = null;
                for (const e2 of arcs) {
                    if (!e2) continue;
                    const dx = p.x - e2.cx, dy = p.y - e2.cy;
                    const d = Math.abs(Math.sqrt(dx * dx + dy * dy) - e2.r);
                    if (near === null || d < near) { near = d; which = e2; }
                }
                const lastDraw = (g && g.__arcHitsAt_transient_) || 0;
                const fresh = arcs.filter((e2) => e2 && (e2.t || 0) >= lastDraw - 300).length;
                let span = null;
                if (which) {
                    const ang = Math.atan2(p.y - which.cy, p.x - which.cx);
                    span = (ang >= Math.min(which.a0, which.a1) && ang <= Math.max(which.a0, which.a1));
                }
                return { stamped: arcs.length, fromLastDraw: fresh,
                    on: arcHome(g0) === g0 ? 'outer' : (arcHome(g0) ? 'inner' : 'nowhere'),
                    nearestPx: near === null ? null : Math.round(near), onDrawnSpan: span };
            } catch (err) { return null; }
        };

        // A menu DRAWN ON THE CANVAS owns the press. The side menu (the track's Layers menu, the
        // model menus...) and the centre menu are painted onto this same canvas, so the element
        // test below sees only the canvas; a menu item lying over a layer row or a label's "?"
        // was taken here first and never acted. (HTML menus are left alone by that test already.)
        // A MENU THAT IS NOT ON SCREEN DOES NOT OWN PRESSES. The side menu is faded in and
        // out by rewriting the alpha of its own background (gene.js _applySideMenuBgAlpha),
        // and a menu faded to nothing is still an object with full bounds: it kept every
        // press over the top-left of the canvas, which is exactly where the layer rows under
        // the first track's name are drawn. Nothing was visible and nothing happened.
        const menuShowing = (m) => {
            try {
                const mm = ('' + (m.bg || '')).match(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)/);
                if (mm && +mm[1] < 0.12) return false;
            } catch (e) { }
            return true;
        };
        // A CONSERVED DOMAIN OR A FUNCTIONAL SITE, by the rectangle it was painted as.
        // cdd-domain-layer.js records every bar it draws on graph.__cddIntervals, and
        // TrackLayer records each bar's painted rectangle on the interval itself, because
        // a layer draws through its OWN tgraph whose y range is not the track's: mapping
        // the interval's y through the track's put the band where the bar is not.
        //
        // A SITE WINS A TIE WITH THE DOMAIN IT SITS INSIDE. Sites are drawn in their own
        // row and are three bases wide; a domain is reachable anywhere along its hundred
        // residues and the site only here, so a press within range of both was aimed at
        // the small one.
        const cddHome = (g) => {
            for (const o of [g, g && g.graph, g && g.graph && g.graph.graph]) {
                try { if (o && o.__cddIntervals && o.__cddIntervals.length) return o; } catch (e) { }
            }
            return null;
        };
        const cddAt = (g0, p) => {
            const g = cddHome(g0);
            const reg = g && g.__cddIntervals;
            if (!reg || !reg.length) return null;
            let hit = null, best = Infinity, bestKind = '';
            for (const e of reg) {
                const px = e && e.iv && e.iv.__px;
                if (!px || !(px.h >= 0)) continue;
                if (p.x < px.x || p.x > px.x + px.w) continue;
                const d = (p.y < px.y) ? (px.y - p.y)
                    : ((p.y > px.y + px.h) ? (p.y - px.y - px.h) : 0);
                if (d > 3) continue;
                const beatsIt = (d < best)
                    || (e.kind === 'site' && bestKind !== 'site' && d <= best + 6);
                if (beatsIt) { best = d; bestKind = e.kind; hit = e; }
            }
            return hit;
        };

        // ANYTHING ELSE DRAWN AS AN INTERVAL, by the rectangle it was painted as.
        //
        // The arcs and the CDD bars each have a registry behind them saying what a press
        // landed on. An RBP binding site, a motif lane, an element somebody drew has none,
        // and a press on one did nothing at all.
        //
        // No registry is needed. TrackLayer records the rectangle it painted on every
        // interval it draws, so the thing under the pointer is found by looking at what is
        // ON THE SCREEN rather than at whatever bookkeeping the layer that drew it happened
        // to keep. That covers layers written since this, and layers nobody had thought of
        // when it was written.
        //
        // THE SMALLEST ONE WINS. Lanes nest: a site sits inside a domain, a motif inside a
        // region. The big one is reachable along its whole length and the small one only
        // here, so a press inside both was aimed at the small one.
        const ivAt = (g0, p) => {
            const g = (g0 && Array.isArray(g0.track) && g0.track.length) ? g0
                : ((g0 && g0.graph && Array.isArray(g0.graph.track)) ? g0.graph : g0);
            let hit = null, bestArea = Infinity;
            try {
                for (const t of ((g && g.track) || [])) {
                    for (const L of ((t && t.track_layers) || [])) {
                        if (!L || L.hidden || L.hide) continue;
                        for (const iv of ((L && L.intervals) || [])) {
                            const px = iv && iv.__px;
                            if (!px || !(px.w >= 0) || !(px.h >= 0)) continue;
                            if (p.x < px.x - 1 || p.x > px.x + px.w + 1) continue;
                            if (p.y < px.y - 2 || p.y > px.y + px.h + 2) continue;
                            const area = Math.max(1, px.w) * Math.max(1, px.h);
                            if (area < bestArea) { bestArea = area; hit = { track: t, layer: L, iv: iv }; }
                        }
                    }
                }
            } catch (e) { hit = null; }
            return hit;
        };

        // WHERE a canvas-painted menu is, as opposed to WHETHER one is open anywhere.
        // overCanvasMenu below starts with "is any menu visible", which is the right
        // question for a press that might be ON one and the wrong question for a press
        // that is plainly somewhere else.
        const insideCanvasMenu = (g, p) => {
            try {
                const m = g.side_menu;
                if (m && !menuShowing(m)) return false;
                if (m && m.__bounds) {
                    const b = m.__bounds(g.graph || g);
                    const x = p.x + (m.xoffset || 0), y = p.y + (m.yoffset || 0);
                    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return true;
                }
            } catch (e) { }
            return false;
        };
        const overCanvasMenu = (g, p) => {
            try { if (g.menuVisible && g.menuVisible()) return true; } catch (e) { }
            try {
                const m = g.side_menu;
                if (m && !menuShowing(m)) return false;
                if (m && m.__bounds) {
                    const b = m.__bounds(g.graph || g);
                    const x = p.x + (m.xoffset || 0), y = p.y + (m.yoffset || 0);
                    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return true;
                }
            } catch (e) { }
            return false;
        };
        // ---- A MODAL TAKES THE WHOLE CANVAS, NOT PART OF IT -------------------------
        //
        // The confirm panel ("Delete the layer ... ?") is a CENTER MENU drawn on the graph
        // canvas, not a DOM modal, so elementFromPoint sees the canvas and every test
        // below happily answered: pressing behind the confirm opened an arc menu over the
        // top of it, with the question still unanswered underneath.
        //
        // This is the gate that used to sit in front of everything and was removed for
        // being too broad -- it also blocked presses whenever an ordinary side menu was
        // open anywhere on screen, which is what kept the arcs dead for a morning. The
        // distinction it was missing: a CENTER menu is modal and owns the whole canvas
        // until it is answered; a SIDE menu is not, and owns only the pixels it covers
        // (insideCanvasMenu, below). So both rules are here, each doing its own job.
        const modalOpen = (g) => {
            try { if (g && g.menuVisible && g.menuVisible()) return true; } catch (e) { }
            try {
                // And anything the shell puts up as a real modal, by what it IS rather
                // than by a class name: a dialog that is open, or an element that says it
                // is modal, is one whoever wrote it intends to be answered first.
                if (document.querySelector('dialog[open],[aria-modal="true"],'
                    + '[role="alertdialog"],ion-modal,ion-alert,ion-action-sheet,ion-loading')) {
                    return true;
                }
            } catch (e) { }
            return false;
        };

        // What, stacked over the canvas, owns a press instead of it.
        const OWNS_PRESS = '[role="menu"],[role="dialog"],#baja-layer-popup';
        // And what is a CONTROL rather than scenery: the toolbar buttons, and anything
        // else interactive the shell puts over the canvas. Listed by what they ARE rather
        // than by a class name the toolbar happens to use today, because the next control
        // added over the canvas should not have to find this file.
        const CONTROL = 'button,a[href],input,select,textarea,summary,label,'
            + '[role="button"],[role="link"],[role="tab"],[role="switch"],[role="slider"],'
            + '[contenteditable="true"],[tabindex]:not([tabindex="-1"]),'
            + 'ion-button,ion-icon,ion-fab-button,ion-segment-button';
        // AND ANOTHER CANVAS IS NOT THIS ONE. The zoom and pan controls are their own
        // canvas widget (navigation-panel.js, wid 'button-canvas') layered over the main
        // one inside the same container, so they are not <button> elements and the rule
        // above cannot see them: to elementFromPoint they are a <canvas>, which is exactly
        // what we were testing for being. Whatever is painted on a canvas that is not ours
        // belongs to whoever draws it.
        const isOtherCanvas = (node, mine) => {
            try {
                if (!node || node === mine) return false;
                if (node.tagName === 'CANVAS') return true;
                const c = node.closest('canvas');
                return !!(c && c !== mine);
            } catch (e) { return false; }
        };

        // AND A CONTROL PAINTED ON THIS VERY CANVAS IS STILL A CONTROL.
        //
        // The two tests above find a control that is a DOM element, and one that lives on
        // ANOTHER canvas. The toolbar across the top -- zoom in, zoom out, expand
        // vertically -- is neither: it is painted on the MAIN canvas and hit-tested in
        // screen pixels by the graph itself. To elementFromPoint it is the canvas we are
        // standing on, so both tests say no and this handler went ahead and opened the menu
        // for whatever was drawn underneath the button.
        //
        // The graph already knows where those buttons are; hitControlButton is the one
        // definition of it and this asks that rather than keeping a second copy of the
        // geometry, which would be a second answer to go stale. The graph object handed
        // round here is sometimes the wrapper and sometimes the one inside it, so both are
        // asked -- the same reason the arc stamps are looked for on both.
        const onPaintedControl = (g, x, y) => {
            if (!isFinite(x) || !isFinite(y)) return false;
            for (const o of [g, (g && g.graph), (g && g.graph && g.graph.graph), (g && g.__gene)]) {
                try {
                    if (o && typeof o.hitControlButton === 'function' && o.hitControlButton(x, y)) return true;
                } catch (e) { }
            }
            return false;
        };

        // THE PANELS IN THE TOP-LEFT OWN THEIR PIXELS TOO.
        //
        // The selection card and the stats card are PAINTED on the main canvas, which is why
        // nothing stacked above could ever shield them, and gene.js's own mousedown handler
        // does act on them. But this handler runs first -- at the window, in the capture
        // phase -- and it was reaching straight past them to whatever is drawn underneath:
        // the cards sit over the top-left of the canvas, which is exactly where the layer
        // rows, the sashimi arcs and the domain blocks are. A press meant for "Compounds (1)"
        // opened an arc's menu behind it.
        //
        // Asked here and then left alone: this handler stops, and the press carries on to
        // gene.js, whose hitSelectionPanel/hitInfoPanel branches own it. Nothing is consumed,
        // so the card still works exactly as it did -- the only change is that what is
        // beneath it no longer answers first. Same shape as the toolbar test above.
        const onPaintedPanel = (g, x, y) => {
            if (!isFinite(x) || !isFinite(y)) return false;
            for (const o of [g, (g && g.graph), (g && g.graph && g.graph.graph), (g && g.__gene)]) {
                try {
                    if (!o) continue;
                    if (typeof o.hitSelectionPanel === 'function' && o.hitSelectionPanel(x, y)) return true;
                    if (typeof o.hitInfoPanel === 'function' && o.hitInfoPanel(x, y)) return true;
                } catch (e) { }
            }
            return false;
        };

        // A TRACK'S NAME TAB IS A BUTTON TOO, and it owns its own pixels. Pressing it opens
        // the track's menu (mouse-over-highlight.js remembers the press and builds the menu
        // on the release), but nothing stopped whatever is drawn underneath from taking the
        // same press: a tab sits over the left end of the track, which is where arcs, layer
        // rows and domain blocks also are, so a press aimed at the name could select a
        // feature under it instead. The toolbar had exactly this fault and is fixed exactly
        // this way, a few lines up.
        //
        // The rectangle is stamped by track.js each frame (this.__nameTab), so a tab that
        // has scrolled away or belongs to a hidden track cannot catch anything.
        const onNameTab = (g, x, y) => {
            if (!isFinite(x) || !isFinite(y)) return null;
            for (const o of [g, (g && g.graph), (g && g.graph && g.graph.graph), (g && g.__gene)]) {
                const ts = (o && o.track) || [];
                // Topmost first: tracks are drawn in order, so a later one is over an
                // earlier one and owns the overlap.
                for (let i = ts.length - 1; i >= 0; i--) {
                    const t = ts[i], r = t && t.__nameTab;
                    if (!r) continue;
                    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return t;
                }
                if (ts.length) break;
            }
            return null;
        };

        // The hover light for that tab. Set on the GRAPH the renderer is handed, not on the
        // gene object these handlers hold: track.draw() is given the graph (gene.js:
        // tk.draw(this.graph)), so a flag set here on the gene is invisible to the painter --
        // the trap the corner grip's hover light fell into first time round.
        const setNameHot = (g, t) => {
            let changed = false;
            for (const o of [g, (g && g.graph), (g && g.graph && g.graph.graph), (g && g.__gene)]) {
                try {
                    if (!o) continue;
                    if (o.__nameTabHot !== t) { o.__nameTabHot = t; changed = true; }
                } catch (e) { }
            }
            if (changed) { try { if (g && g.wake) g.wake(); } catch (e) { } }
            return changed;
        };

        const describe = (el) => el ? ((el.nodeName || '') + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '')) : null;
        let lastHandledAt = 0;

        const onPress = async (e) => {
            const rec = { type: e.type, button: e.button, at: Date.now(), seen: true, inCanvas: false, hit: false, opened: null };
            S.last = rec;
            try {
                if (e.button !== 0) return;
                const el = S.cv, g = S.graph;
                if (!el || !g || !el.isConnected) return;
                const r = el.getBoundingClientRect();
                if (!(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)) return;
                rec.inCanvas = true;
                // Answered first, and nothing underneath it is pressable meanwhile.
                if (modalOpen(g)) { rec.modal = true; return; }
                // What is on top of the canvas at that point. The canvas, or anything in its own container,
                // is part of the canvas as far as a press goes; anything else (a menu, a dialog, our own
                // popup) owns the press.
                const top = document.elementFromPoint(e.clientX, e.clientY);
                rec.top = describe(top);
                const box = el.parentElement;
                if (!(top === el || (box && top && box.contains(top) && !top.closest(OWNS_PRESS)))) return;
                // A BUTTON OVER THE CANVAS OWNS ITS OWN PRESS. The zoom and pan controls sit
                // in the canvas's own container, so "inside the container" counted them as
                // part of the canvas: pressing the zoom button zoomed AND opened the menu
                // for whatever happened to be painted under it, which with a track scrolled
                // up under the toolbar is a CDD bar. A control is the one thing on this
                // page that is unambiguously not the canvas.
                if (top && top !== el && (top.closest(CONTROL) || isOtherCanvas(top, el))) {
                    rec.control = describe(top.closest(CONTROL) || top);
                    return;
                }
                const p = toCanvas(e, el);
                rec.at_canvas_px = { x: Math.round(p.x), y: Math.round(p.y) };
                // THE TOOLBAR FIRST, BEFORE ANY OF THE THINGS UNDER IT. The buttons are
                // painted on this canvas, so nothing above could see them; they are asked
                // for here, where the press is finally in the pixel space they are
                // hit-tested in.
                if (onPaintedControl(g, p.x, p.y)) {
                    rec.control = 'toolbar';
                    return;
                }
                // The selection and stats cards, for the same reason and in the same place.
                if (onPaintedPanel(g, p.x, p.y)) {
                    rec.control = 'panel';
                    return;
                }
                // THE NAME TAB, FOR THE SAME REASON AND IN THE SAME PLACE. The press is left
                // for mouse-over-highlight.js to remember and act on at the release -- this
                // handler only stops anything UNDER the tab from taking it first, which is
                // what it was doing.
                const __nameT = onNameTab(g, p.x, p.y);
                if (__nameT) {
                    rec.control = 'name-tab';
                    rec.track = __nameT.name || '(unnamed)';
                    return;
                }
                // A SASHIMI ARC, ASKED BEFORE ANYTHING ABOUT MENUS.
                //
                // This is the second half of why pressing an arc did nothing. The gate
                // below opens with "is any menu visible anywhere", with no bounds on it, so
                // while the track's layer list is on screen -- and it is on screen in every
                // screenshot of this editor -- EVERY press that was not on a layer row
                // returned here, before the arc was ever looked at. The same gate is why
                // the two attempts over in mouse-over-highlight.js failed: that handler
                // runs inside `if (!graph.menuVisible())`.
                //
                // An arc is a precise target metres from any menu, and this file already
                // says, about the layer rows, that a menu nobody reached for does not
                // outrank a thing they did reach for. So the arc is asked first, and gives
                // way only to a menu the pointer is actually INSIDE.
                if (!insideCanvasMenu(g, p)) {
                    const arc = arcAt(g, p);
                    rec.arcs = arcMiss(g, p);
                    if (arc) {
                        rec.hit = true; rec.arc = (arc.track && arc.track.name) || 'track';
                        const dupA = (rec.at - lastHandledAt) < 250;
                        e.stopImmediatePropagation();
                        e.preventDefault();
                        if (dupA) return;
                        lastHandledAt = rec.at;
                        g.__downMenuHandled = true;
                        try {
                            // The consequence for the protein is the first question about a
                            // splicing event and not the only one: the others are taking it
                            // off the plot and getting to either of its ends, which on a
                            // junction spanning tens of kilobases are never on screen
                            // together. So the press opens the menu, at the arc.
                            await exec('baja/bio/splicing/junction-menu.js', g, arc.track,
                                arc.j, arc.layer, { x: p.x, y: p.y });
                            rec.opened = 'junction-menu';
                        } catch (err) {
                            rec.error = '' + ((err && err.message) || err);
                            console.warn('[arc press] failed', err);
                        }
                        return;
                    }
                }

                if (overCanvasMenu(g, p)) {
                    // A MENU NOBODY REACHED FOR DOES NOT OUTRANK A ROW THEY DID. A side menu
                    // opened by a click stays expanded until the pointer visits it, which is
                    // right for someone heading towards it and wrong for someone heading past
                    // it to a layer row underneath: the panel sits over the top-left of the
                    // canvas, where those rows are. Pressing the row is as plain a statement
                    // that the menu is not wanted as moving away from it, so the menu goes
                    // and the row is served.
                    try {
                        const m = g.side_menu;
                        const over = rowAt(g, p);
                        if (over && m && m.__openOnArrival && !m.__touched && !m.collapsed) {
                            m.collapsed = true;
                            m.__openOnArrival = false;
                            m.highlight = -1;
                            try { if (g.wake) g.wake(); } catch (e2) { }
                            rec.menuDismissed = true;
                        } else if (over) {
                            rec.menu = true;
                        } else { rec.menu = true; return; }
                    } catch (err) { rec.menu = true; return; }
                    if (rec.menu) {
                    // A PRESS SWALLOWED IN SILENCE IS WHAT A BROKEN BUTTON LOOKS LIKE. A menu
                    // painted on the canvas owns presses inside its own bounds, which is
                    // right, but when one of those presses was aimed at a layer row the user
                    // sees a row that highlights, a chevron that says there is a menu here,
                    // and nothing happening. Say which menu is in the way.
                        try {
                            const over2 = rowAt(g, p);
                            if (over2) {
                                rec.row = (over2.row.layer && (over2.row.layer.name || over2.row.layer.data_type)) || '(more)';
                                g.setMessage(' A menu is open over that layer row \u2014 close it, or move the'
                                    + ' pointer away from it, and press the row again. ');
                            }
                        } catch (err) { }
                        return;
                    }
                }
                // A domain or a site: the same four questions an arc gets.
                if (!insideCanvasMenu(g, p)) {
                    const dom = cddAt(g, p);
                    if (dom) {
                        rec.hit = true; rec.domain = (dom.rec && (dom.rec.name || dom.rec.title)) || dom.kind;
                        const dupD = (rec.at - lastHandledAt) < 250;
                        e.stopImmediatePropagation();
                        e.preventDefault();
                        if (dupD) return;
                        lastHandledAt = rec.at;
                        g.__downMenuHandled = true;
                        try {
                            await exec('baja/bio/protein/domain-menu.js', g, dom.track, dom,
                                { x: p.x, y: p.y });
                            rec.opened = 'domain-menu';
                        } catch (err) {
                            rec.error = '' + ((err && err.message) || err);
                            console.warn('[domain press] failed', err);
                        }
                        return;
                    }
                }

                // Anything else drawn as an interval: the item, and the layer it is on.
                if (!insideCanvasMenu(g, p)) {
                    const iv = ivAt(g, p);
                    if (iv) {
                        rec.hit = true;
                        rec.interval = (iv.layer && (iv.layer.name || iv.layer.data_type)) || 'layer';
                        const dupI = (rec.at - lastHandledAt) < 250;
                        e.stopImmediatePropagation();
                        e.preventDefault();
                        if (dupI) return;
                        lastHandledAt = rec.at;
                        g.__downMenuHandled = true;
                        try {
                            await exec('baja/bio/layers/interval-menu.js', g, iv.track, iv.layer,
                                iv.iv, { x: p.x, y: p.y });
                            rec.opened = 'interval-menu';
                        } catch (err) {
                            rec.error = '' + ((err && err.message) || err);
                            console.warn('[interval press] failed', err);
                        }
                        return;
                    }
                }

                // The "?" after a layer's label: its explanation (baja/bio/decor-help.js).
                const helpLayer = helpAt(g, p);
                if (helpLayer) {
                    rec.hit = true; rec.help = helpLayer.name || helpLayer.data_type;
                    const dupH = (rec.at - lastHandledAt) < 250;
                    e.stopImmediatePropagation();
                    e.preventDefault();
                    if (dupH) return;
                    lastHandledAt = rec.at;
                    g.__downMenuHandled = true;
                    try { await exec('baja/bio/decor-help.js', helpLayer, g, p.x, p.y); rec.opened = 'help'; }
                    catch (err) { rec.error = '' + (err && err.message || err); console.warn('[layer help] failed', err); }
                    return;
                }
                const hit = rowAt(g, p);
                if (!hit) return;
                rec.hit = true;
                rec.row = (hit.row.layer && (hit.row.layer.name || hit.row.layer.data_type)) || '(more)';
                // The other event for this same physical press (pointerdown, then the mousedown the
                // browser sends after it) is consumed but not acted on twice.
                const dup = (rec.at - lastHandledAt) < 250;
                e.stopImmediatePropagation();
                e.preventDefault();
                if (dup) return;
                lastHandledAt = rec.at;
                S.presses++;
                g.__downMenuHandled = true;
                try { g.setMessage(' ' + (rec.row === '(more)' ? 'Track layers' : 'Layer: ' + rec.row) + ' '); } catch (err) { }
                let opened = false;
                if (hit.row.layer) {
                    try {
                        await exec('baja/manchester/menu/track-layer-popup.js', hit.track, hit.row.layer, g, S.layout, p.x, p.y);
                        opened = true; rec.opened = 'popup';
                    } catch (err) { rec.error = '' + (err && err.message || err); console.warn('[layer row] popup failed', err); }
                }
                // The "+N more" row has no layer of its own: it lists them all.
                if (!opened) {
                    await exec('baja/manchester/menu/track-layers-side-menu.js', hit.track, S.layout, g, hit.row.layer || null);
                    rec.opened = 'side-menu';
                }
            } catch (err) { rec.error = '' + (err && err.message || err); console.warn('[layer row] press', err); }
        };
        // NOT PASSIVE, AND REGISTERED PAST ZONE.JS SO IT STAYS THAT WAY.
        //
        // Two separate things had to be right here and the first one hid the second. The
        // third argument to addEventListener is useCapture, which leaves `passive` to the
        // browser; writing { capture: true, passive: false } fixes that and changed
        // nothing, because zone.js patches addEventListener for Angular's change detection
        // and does not pass the options object through faithfully. The listener went in as
        // a plain capture listener, the browser applied its own default, and preventDefault
        // kept doing nothing but warn, once per press -- with the warning pointing at the
        // call site, where by then there was nothing wrong.
        //
        // raw-listener.js asks zone.js for the original method, which is the supported way
        // to get it, and the options survive. It also means Angular does not run change
        // detection for these events, which for a canvas handler that repaints itself is
        // what you want anyway.
        const RAW = await exec('baja/lib/raw-listener.js');
        RAW.add(window, 'pointerdown', onPress, { capture: true, passive: false });
        RAW.add(window, 'mousedown', onPress, { capture: true, passive: false });

        // WHERE THE POINTER LAST WAS OVER THE CANVAS. Recorded here because this handler
        // already has the canvas and the client->canvas conversion; it stores two numbers and
        // does nothing else. graph.openMenuAtPointer (flexigraph/gene.js) reads it so a menu
        // opened by a tool launched from the shelf -- which has no press of its own to hang on
        // -- still appears where the user is looking, in the same style as every menu reached
        // by clicking the canvas, instead of as the top-left side panel.
        const onMove = (e) => {
            try {
                const el = S.cv, g = S.graph;
                if (!el || !g || !el.isConnected) return;
                const r = el.getBoundingClientRect();
                if (!(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)) return;
                // And nothing is hoverable behind a modal either: a glow tracking the
                // pointer behind the confirm panel invites a press that will not land.
                if (modalOpen(g)) {
                    try {
                        for (const o of [g, g && g.graph]) {
                            if (!o) continue;
                            if (o.__arcHover_transient_ || o.__cddHover_transient_) {
                                o.__arcHover_transient_ = null;
                                o.__cddHover_transient_ = null;
                                if (g.wake) g.wake();
                            }
                        }
                        el.style.cursor = '';
                    } catch (e2) { }
                    return;
                }

                // Under a control, nothing on the canvas is hoverable: a glow following
                // the pointer across the toolbar says those bars can be pressed there, and
                // they cannot.
                try {
                    const over = document.elementFromPoint(e.clientX, e.clientY);
                    if (over && over !== el && (over.closest(CONTROL) || isOtherCanvas(over, el))) {
                        for (const o of [g, g && g.graph]) {
                            try {
                                if (!o) continue;
                                if (o.__arcHover_transient_ || o.__cddHover_transient_) {
                                    o.__arcHover_transient_ = null;
                                    o.__cddHover_transient_ = null;
                                    if (g.wake) g.wake();
                                }
                            } catch (e3) { }
                        }
                        try { el.style.cursor = ''; } catch (e3) { }
                        return;
                    }
                } catch (e2) { }

                const p = toCanvas(e, el);
                g.__pointerXY = { x: p.x, y: p.y, at: Date.now() };

                // AND NOTHING LIGHTS UP UNDER THE TOOLBAR. The glow is this handler's
                // promise that a press will land, so letting an arc light up beneath a
                // button would be a promise it cannot keep: the press belongs to the
                // button. Same reason, same test, as the press path above.
                // THE NAME TAB LIGHTS UP, AND NOTHING UNDER IT DOES. The glow is this
                // handler's promise that a press will land; an arc glowing beneath the tab
                // is a promise it cannot keep, because the press above belongs to the tab.
                // Same reason, same shape, as the toolbar test that follows.
                // AND NOTHING UNDER A PANEL LIGHTS UP EITHER. The glow is this handler's
                // promise that a press will land; an arc glowing under the selection card is
                // a promise it cannot keep, because the press belongs to the card.
                if (onPaintedPanel(g, p.x, p.y)) {
                    for (const o of [g, g && g.graph]) {
                        try {
                            if (!o) continue;
                            if (o.__arcHover_transient_ || o.__cddHover_transient_) {
                                o.__arcHover_transient_ = null;
                                o.__cddHover_transient_ = null;
                                if (g.wake) g.wake();
                            }
                        } catch (e) { }
                    }
                    return;
                }
                const __hotTab = onNameTab(g, p.x, p.y);
                setNameHot(g, __hotTab);
                if (__hotTab) {
                    for (const o of [g, g && g.graph]) {
                        try {
                            if (!o) continue;
                            if (o.__arcHover_transient_ || o.__cddHover_transient_) {
                                o.__arcHover_transient_ = null;
                                o.__cddHover_transient_ = null;
                                if (g.wake) g.wake();
                            }
                        } catch (e) { }
                    }
                    return;
                }
                if (onPaintedControl(g, p.x, p.y)) {
                    for (const o of [g, g && g.graph]) {
                        try {
                            if (!o) continue;
                            if (o.__arcHover_transient_ || o.__cddHover_transient_) {
                                o.__arcHover_transient_ = null;
                                o.__cddHover_transient_ = null;
                                if (g.wake) g.wake();
                            }
                        } catch (e3) { }
                    }
                    try { el.style.cursor = ''; } catch (e3) { }
                    return;
                }

                // AN ARC UNDER THE POINTER LIGHTS UP. Until now nothing on screen said an
                // arc could be pressed at all: it is a line among forty other lines, and
                // the only way to find out was to click one and watch nothing happen. The
                // glow is also the honest readout of this hit test -- if the highlight
                // follows the pointer the press will land, and if it never appears the
                // press was never going to, which is a question answered by moving the
                // mouse instead of by a deploy.
                // A domain, a site, or anything else drawn as an interval lights up the
                // same way and for the same reason. One hover key for all of them, because
                // one of them is under the pointer at a time and the renderer asks a single
                // question: is this the interval that is hovered.
                const dhome = cddHome(g) || g;
                if (dhome) {
                    const overD = insideCanvasMenu(g, p) ? null : cddAt(g, p);
                    const overI = (!overD && !insideCanvasMenu(g, p)) ? ivAt(g, p) : null;
                    const wasD = dhome.__cddHover_transient_;
                    const nowD = overD ? overD.iv : (overI ? overI.iv : null);
                    if (wasD !== nowD) {
                        dhome.__cddHover_transient_ = nowD;
                        try { if (g.wake) g.wake(); else if (dhome.wake) dhome.wake(); } catch (e2) { }
                        // The cursor is set once, below, from BOTH: two blocks each
                        // writing it meant whichever ran second cleared the other's.
                    }
                }

                const home = arcHome(g);
                if (home) {
                    const over = insideCanvasMenu(g, p) ? null : arcAt(g, p);
                    const was = home.__arcHover_transient_;
                    const now = over ? over.j : null;
                    if (was !== now) {
                        home.__arcHover_transient_ = now;
                        // Only the hovered arc is drawn differently, so a repaint is the
                        // whole of the update.
                        try { if (g.wake) g.wake(); else if (home.wake) home.wake(); } catch (e2) { }
                    }
                }
                try {
                    const h1 = home && home.__arcHover_transient_;
                    const h2 = dhome && dhome.__cddHover_transient_;
                    el.style.cursor = (h1 || h2) ? 'pointer' : '';
                } catch (e2) { }
            } catch (err) { }
        };
        // The hover handler never calls preventDefault, so passive is not the question for
        // it; it goes through the same door to stay out of change detection, since it runs
        // on every mouse move across the canvas.
        RAW.add(window, 'pointermove', onMove, { capture: true, passive: true });
        RAW.add(window, 'mousemove', onMove, { capture: true, passive: true });

        window.__bajaLayerRowInfo = () => {
            const el = S.cv, g = S.graph;
            let rect = null; try { const r = el.getBoundingClientRect(); rect = { left: r.left, top: r.top, w: r.width, h: r.height, canvasW: el.width, canvasH: el.height }; } catch (e) { }
            const rows = [];
            try { for (const t of ((g && g.track) || [])) for (const r of ((t && t.__layerTabs) || [])) rows.push({ track: t.name, layer: (r.layer && (r.layer.name || r.layer.data_type)) || '(more)', x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }); } catch (e) { }
            return { installed: S.installed, connected: !!(el && el.isConnected), canvas: rect, tracks: ((g && g.track) || []).length, rows: rows, presses: S.presses, last: S.last };
        };
        return true;
    })();
}
