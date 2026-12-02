function (graph, layout, options) {

    // THE ONE BOOKMARK PANEL. Camera bookmarks used to have three faces and none of them
    // was the whole thing:
    //
    //   - modal/show-bookmarks.js put the raw map in a JSON editor, so the only way to
    //     rename a view was to edit the serialized grid around it by hand and the only way
    //     to lose every bookmark was one bad brace. Nothing linked to it any more.
    //   - menu/bookmark-nav.js listed the names in the corner and flew to one on click,
    //     and said so itself: read-only, saving and renaming live somewhere else.
    //   - menu/bookmarks.js held the management, two menus deep in Navigate.
    //
    // So the list you could see could not save, and the thing that could save was not the
    // thing you were looking at. This file is the merge: ONE panel that lists the views AND
    // saves, renames and deletes them, in any of THREE HOSTS -- floating in the lower-left
    // corner, docked in the bottom panel as a control panel, or open as a main window. All
    // three are the same element and the same handlers, so a fix reaches every one of them,
    // and each offers the two it is not in so whichever is reached first leads to the others.
    //
    //     exec(path, graph, layout)                        -- floating, toggles
    //     exec(path, graph, layout, { where: 'bottom' })   -- docked in the bottom panel
    //     exec(path, graph, layout, { where: 'window' })   -- a main window of its own
    //
    // AND IT LISTS BOTH STORES, because there are two and that is not this panel's doing.
    // graph.bookmarks ({ name -> grid snapshot }) is serialized with the design by getState,
    // so those travel with the file and a share of it; baja/lib/bookmarks.js keeps a camera
    // rectangle plus a track position in localStorage, so those survive a reload and stay in
    // one browser. Saving a view writes the design store through graph.setBookmark /
    // goToBookmark / buildBookmark, the methods the rest of the editor uses. See the longer
    // note at the second store below for why neither is migrated into the other.

    return (async () => {
        const o = options || {};
        // THREE HOSTS, ONE PANEL. The bottom panel and the main window are BOTH asked for
        // -- a control panel docked under the canvas for working alongside, and a window for
        // looking at the list on its own -- and the corner is where the share auto-open and
        // the top-row button have always put it.
        const HOSTS = ['float', 'bottom', 'window'];
        const where = (HOSTS.indexOf(o.where) >= 0) ? o.where : 'float';
        const ID = 'baja-bookmark-panel';
        const DOCK_ID = 'baja-bookmark-dock';

        // THE LIVE DESIGN, NOT THE ONE HANDED OVER. Opening a design does not refill the
        // graph this panel was given: the editor builds a new one and stashes it in the old
        // one place. Every use asks for the graph that is on the screen now.
        const liveGraph = () => {
            try {
                const g = CurrentLayout.getStashed('graph');
                if (g && (g.bookmarks || g.canvas)) return g;
            } catch (e) { }
            return graph;
        };
        const bookmarksOf = (g) => {
            if (!g) return {};
            if (!g.bookmarks || typeof g.bookmarks !== 'object') g.bookmarks = {};
            return g.bookmarks;
        };
        const esc = (s) => ('' + (s == null ? '' : s))
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const say = (m) => { try { liveGraph().setMessage(' ' + m + ' '); } catch (e) { } };
        const moan = (m) => { try { liveGraph().setError(m, 8); } catch (e) { } };

        // TOGGLE, AND MOVE BETWEEN HOSTS. A second call for the host it is already in takes
        // it down, which is what the top-row button does. A call for the OTHER host moves it
        // rather than leaving two panels listing the same views.
        try {
            const up = document.getElementById(ID);
            if (up) {
                const sameHost = (up.getAttribute('data-where') === where);
                try { if (up.__bajaBookmarkClose) up.__bajaBookmarkClose(); } catch (e) { }
                try { if (up.parentNode) up.parentNode.removeChild(up); } catch (e) { }
                if (sameHost && o.toggle !== false) return { shown: false, where: where };
            }
        } catch (e) { }

        const gridCoord = (b, which) => {
            try { if (b && typeof b['get' + which] === 'function') return b['get' + which](); } catch (e) { }
            return b ? b[which] : undefined;
        };
        const fmt = (n) => {
            const a = Math.abs(+n);
            if (!isFinite(a)) return '' + n;
            if (a >= 1e6) return (+n / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M';
            if (a >= 1e3) return (+n / 1e3).toFixed(1).replace(/\.?0+$/, '') + 'k';
            return '' + Math.round(+n);
        };
        // What a saved view actually is, so two bookmarks are told apart by more than order.
        const describe = (b) => {
            const xi = gridCoord(b, 'xmin'), xf = gridCoord(b, 'xmax');
            return (xi != null && xf != null) ? ('x ' + fmt(xi) + '–' + fmt(xf)) : 'A saved view';
        };

        // Docked and windowed both sit INSIDE a card the widget layer draws, so neither wants
        // the fixed positioning and the drop shadow that the corner needs.
        const dock = (where === 'bottom' || where === 'window');

        const panel = document.createElement('div');
        panel.id = ID;
        panel.setAttribute('data-where', where);
        panel.style.cssText = dock
            ? ('width:100%;box-sizing:border-box;display:flex;flex-direction:column;gap:0;'
                + 'background:#0b2545;color:#e8f0fb;border:1px solid rgba(255,255,255,0.16);'
                + 'border-radius:12px;font-family:Arial,Helvetica,sans-serif;overflow:hidden;')
            : ('position:fixed;left:14px;bottom:14px;z-index:2147482000;'
                + 'width:238px;max-height:52vh;display:flex;flex-direction:column;background:#0b2545;color:#e8f0fb;'
                + 'border:1px solid rgba(255,255,255,0.16);border-radius:12px;box-shadow:0 10px 34px rgba(0,0,0,0.45);'
                + 'font-family:Arial,Helvetica,sans-serif;overflow:hidden;');

        const header = document.createElement('div');
        header.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:10px 12px;'
            + 'background:#0a1e3a;border-bottom:1px solid rgba(255,255,255,0.12);';
        header.innerHTML = ''
            + '<span style="font-size:16px;line-height:1;">📷</span>'
            + '<span style="font:700 13px Arial;flex:1;">Bookmarks</span>'
            + (where === 'window' ? '' : '<button id="bk-window" title="Open it as a window" style="cursor:pointer;border:none;background:transparent;color:#9fb3c8;font:700 12px Arial;line-height:1;padding:2px 6px;">window</button>')
            + (where === 'bottom' ? '' : '<button id="bk-dock" title="Dock it in the bottom panel" style="cursor:pointer;border:none;background:transparent;color:#9fb3c8;font:700 12px Arial;line-height:1;padding:2px 6px;">dock</button>')
            + (where === 'float' ? '' : '<button id="bk-float" title="Put it in the corner" style="cursor:pointer;border:none;background:transparent;color:#9fb3c8;font:700 12px Arial;line-height:1;padding:2px 6px;">corner</button>')
            + (dock ? '' : '<button id="bk-min" title="Collapse" style="cursor:pointer;border:none;background:transparent;color:#9fb3c8;font:700 15px Arial;line-height:1;padding:2px 6px;">–</button>')
            + '<button id="bk-x" title="Hide" style="cursor:pointer;border:none;background:transparent;color:#9fb3c8;font:700 14px Arial;line-height:1;padding:2px 6px;">✕</button>';

        const body = document.createElement('div');
        body.style.cssText = dock
            ? 'flex:1 1 auto;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:8px;max-height:300px;'
            : 'flex:1 1 auto;overflow:auto;padding:8px;display:flex;flex-direction:column;gap:6px;';

        // SAVE IS IN THE PANEL, which is the whole point of the merge: the list you are
        // looking at is the thing that saves.
        const saveRow = document.createElement('button');
        saveRow.style.cssText = 'flex:0 0 auto;cursor:pointer;border:1px dashed rgba(255,255,255,0.28);'
            + 'background:transparent;color:#cfe0f5;border-radius:8px;padding:8px 10px;font:700 12px Arial;text-align:left;';
        saveRow.innerHTML = '+ Save the view I am looking at';
        saveRow.onmouseenter = () => { saveRow.style.background = '#123a63'; };
        saveRow.onmouseleave = () => { saveRow.style.background = 'transparent'; };

        const list = document.createElement('div');
        list.style.cssText = dock
            ? 'display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start;'
            : 'display:flex;flex-direction:column;gap:6px;';

        // ---- THE ACTIONS ------------------------------------------------------------------
        // Each one asks the LIVE graph for the store, writes through the graph methods, and
        // redraws from what is actually there rather than from what it expected to be there.

        const saveCurrent = async () => {
            const g = liveGraph();
            let name = '';
            try {
                name = await exec('baja/lib/prompt-name.js', {
                    title: 'Save this view',
                    message: 'The current zoom and position, kept with the design.',
                    label: 'Bookmark name',
                    placeholder: 'e.g. Exon 3 close-up',
                    confirmLabel: 'Save',
                    validate: (v) => (('' + v).trim().length ? '' : 'Give the bookmark a name.')
                });
            } catch (e) { name = null; }
            name = name && ('' + name).trim();
            if (!name) return;
            const had = Object.prototype.hasOwnProperty.call(bookmarksOf(g), name);
            try { g.setBookmark(name); }
            catch (e) {
                try { g.addBookmark(name, g.graph.grid); }
                catch (e2) { moan('Could not save that view: ' + e2); return; }
            }
            // SAID ONLY IF IT IS THERE. Reporting a save the store does not show is the
            // failure this editor has had four times over in one shape or another.
            if (!Object.prototype.hasOwnProperty.call(bookmarksOf(g), name)) {
                moan('The view was not saved: the design did not take the bookmark.');
            } else {
                say(had ? ('Bookmark "' + name + '" now points at this view.')
                        : ('Bookmark "' + name + '" saved with the design.'));
            }
            render(true);
        };

        const goTo = (nm) => {
            const g = liveGraph();
            const b = bookmarksOf(g)[nm];
            if (!b) { moan('That bookmark is no longer on this design.'); render(true); return; }
            try { g.goToBookmark(b); } catch (e) { moan('Could not move the camera there: ' + e); }
        };

        const rename = async (nm) => {
            const g = liveGraph();
            const bm = bookmarksOf(g);
            if (!Object.prototype.hasOwnProperty.call(bm, nm)) { render(true); return; }
            let nn = '';
            try {
                nn = await exec('baja/lib/prompt-name.js', {
                    title: 'Rename bookmark', label: 'Bookmark name', value: nm,
                    confirmLabel: 'Rename',
                    validate: (v) => {
                        const t = ('' + v).trim();
                        if (!t.length) return 'Give the bookmark a name.';
                        if (t !== nm && Object.prototype.hasOwnProperty.call(bookmarksOf(liveGraph()), t)) {
                            return 'There is already a bookmark called that.';
                        }
                        return '';
                    }
                });
            } catch (e) { nn = null; }
            nn = nn && ('' + nn).trim();
            if (!nn || nn === nm) return;
            bm[nn] = bm[nm];
            delete bm[nm];
            try { g.buildBookmark(); } catch (e) { }
            say('Renamed to "' + nn + '".');
            render(true);
        };

        const drop = (nm) => {
            const g = liveGraph();
            const bm = bookmarksOf(g);
            if (!Object.prototype.hasOwnProperty.call(bm, nm)) { render(true); return; }
            // confirm.js draws on the graph canvas, so it is visible over either host.
            try {
                exec('baja/lib/confirm.js', 'Delete the bookmark "' + nm + '"?', () => {
                    const store = bookmarksOf(liveGraph());
                    delete store[nm];
                    try { liveGraph().buildBookmark(); } catch (e) { }
                    // Honest report: say it went only if it went.
                    if (Object.prototype.hasOwnProperty.call(store, nm)) moan('The bookmark is still there.');
                    else say('Bookmark "' + nm + '" deleted.');
                    render(true);
                }, 'Delete');
            } catch (e) {
                delete bm[nm];
                try { g.buildBookmark(); } catch (e2) { }
                render(true);
            }
        };

        // ---- THE LIST ---------------------------------------------------------------------
        // Rebuilt when the set of names changes, so opening another design re-fills the panel
        // with ITS bookmarks instead of leaving the last one names in the corner naming views
        // that no longer exist. force skips the signature check after our own write.
        // ---- THE SECOND STORE -----------------------------------------------------------
        //
        // THERE ARE TWO BOOKMARK STORES, and the panel showed one of them. Typing "bookmark
        // this site dua" reported Bookmarked "dua" at SPTLC2 and the panel underneath said
        // "No bookmarks yet", because the two are not the same store:
        //
        //   graph.bookmarks           MGrid snapshots, serialized with the design by
        //                             getState, so they travel with the file and a share of
        //                             it -- and are gone if the file is not saved.
        //   baja/lib/bookmarks.js     a camera rectangle plus a track position, kept in
        //                             localStorage per browser, so it survives a reload and
        //                             does NOT travel with the file. bookmark_site writes
        //                             here and go_to_bookmark reads here.
        //
        // Both properties are wanted and the two comments each defend their own, so nothing
        // is migrated or deleted here: the panel LISTS BOTH, headed by where they live, so a
        // bookmark cannot be invisible in the one place a person goes to look for it.
        let BM = null;
        try { BM = await exec('baja/lib/bookmarks.js', graph, layout); } catch (e) { BM = null; }
        const browserBookmarks = () => {
            try { return (BM && typeof BM.list === 'function') ? (BM.list() || []) : []; } catch (e) { return []; }
        };
        const browserDetail = (b) => {
            try {
                const w = (BM && typeof BM.where === 'function') ? BM.where(b) : '';
                return w || 'A saved place';
            } catch (e) { return 'A saved place'; }
        };
        const goToBrowser = (b) => {
            if (!BM || typeof BM.go !== 'function') { moan('Could not read the browser bookmarks.'); return; }
            try { Promise.resolve(BM.go(b)).catch(() => { }); }
            catch (e) { moan('Could not move the camera there: ' + e); }
        };
        const dropBrowser = (b) => {
            if (!BM || typeof BM.remove !== 'function') return;
            try {
                exec('baja/lib/confirm.js', 'Delete the bookmark \u201c' + b.name + '\u201d?', () => {
                    let gone = false;
                    try { gone = BM.remove(b.id) !== false; } catch (e) { gone = false; }
                    // Checked against the store, not against the call returning.
                    const still = browserBookmarks().some((x) => x && x.id === b.id);
                    if (still || !gone) moan('The bookmark is still there.');
                    else say('Bookmark \u201c' + b.name + '\u201d deleted from this browser.');
                    render(true);
                }, 'Delete');
            } catch (e) { }
        };

        let shownFor = null;
        const render = (force) => {
            const g = liveGraph();
            const bm = bookmarksOf(g);
            const names = Object.keys(bm);
            const mine = browserBookmarks();
            // The signature covers BOTH stores, so a bookmark saved into either one redraws
            // the list rather than being held out by a check that only watched the other.
            const sig = names.join('\u0000') + '\u0001' + mine.map((b) => b.id + ':' + b.name).join('\u0000');
            if (!force && sig === shownFor) return false;
            shownFor = sig;

            list.innerHTML = '';
            if (!names.length && !mine.length) {
                const hint = document.createElement('div');
                hint.style.cssText = 'font:12px Arial;color:#9fb3c8;padding:6px 4px;line-height:1.5;';
                hint.innerHTML = 'No bookmarks yet. Save the view you are looking at and it is kept with the design.';
                list.appendChild(hint);
            }

            const smallBtn = (glyph, title, bad) => {
                const b = document.createElement('button');
                b.title = title;
                b.style.cssText = 'cursor:pointer;border:none;background:transparent;padding:4px 5px;'
                    + 'font:700 12px Arial;line-height:1;color:' + (bad ? '#f2a0a0' : '#9fb3c8') + ';';
                b.textContent = glyph;
                b.onmouseenter = () => { b.style.color = bad ? '#ff6b6b' : '#e8f0fb'; };
                b.onmouseleave = () => { b.style.color = bad ? '#f2a0a0' : '#9fb3c8'; };
                return b;
            };
            // A heading per store, shown only when BOTH have something in them: with one store
            // in use the headings are noise, and with two they are the whole point.
            const heading = (text) => {
                if (!names.length || !mine.length) return;
                const h = document.createElement('div');
                h.style.cssText = 'font:700 10.5px Arial;letter-spacing:0.06em;text-transform:uppercase;'
                    + 'color:#6b8299;padding:4px 2px 0;' + (dock ? 'flex:1 0 100%;' : '');
                h.textContent = text;
                list.appendChild(h);
            };
            const addRow = (title, detail, onGo, onRename, onDrop) => {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex;align-items:stretch;gap:0;border:1px solid rgba(255,255,255,0.12);'
                    + 'background:#0a1e3a;border-radius:8px;overflow:hidden;'
                    + (dock ? 'flex:0 0 auto;max-width:260px;' : 'flex:0 0 auto;');

                const go = document.createElement('button');
                go.style.cssText = 'flex:1 1 auto;min-width:0;text-align:left;cursor:pointer;border:none;'
                    + 'background:transparent;color:#e8f0fb;padding:8px 10px;font:13px Arial;';
                go.title = 'Move the camera to this view';
                go.innerHTML = '<div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'
                    + esc(title) + '</div>'
                    + '<div style="font:11px Arial;color:#9fb3c8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'
                    + esc(detail) + '</div>';
                go.onmouseenter = () => { row.style.background = '#123a63'; };
                go.onmouseleave = () => { row.style.background = '#0a1e3a'; };
                go.onclick = () => onGo();

                const acts = document.createElement('div');
                acts.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:2px;padding-right:4px;';
                if (onRename) {
                    const ren = smallBtn('\u270e', 'Rename this bookmark', false);
                    ren.onclick = (ev) => { try { ev.stopPropagation(); } catch (e) { } onRename(); };
                    acts.appendChild(ren);
                }
                if (onDrop) {
                    const del = smallBtn('\u2715', 'Delete this bookmark', true);
                    del.onclick = (ev) => { try { ev.stopPropagation(); } catch (e) { } onDrop(); };
                    acts.appendChild(del);
                }

                row.appendChild(go);
                row.appendChild(acts);
                list.appendChild(row);
            };

            heading('With this design');
            names.forEach((nm) => {
                addRow(nm, describe(bm[nm]), () => goTo(nm), () => rename(nm), () => drop(nm));
            });

            // THE OTHER STORE. baja/lib/bookmarks.js keeps its bookmarks in localStorage and
            // holds a camera rectangle plus a track position, which is what "bookmark this
            // site" writes and what "go to dua" reads. It has no rename, so none is offered
            // rather than one being faked out of a delete and a re-save at a different view.
            heading('In this browser');
            mine.forEach((b) => {
                addRow(b.name, browserDetail(b), () => goToBrowser(b), null, () => dropBrowser(b));
            });

            applyFooter();
            return true;
        };

        // ---- DOWNLOAD ---------------------------------------------------------------------
        // The same action as the green Download button in the toolbar. Handy for a share
        // recipient, who reaches the design through this panel.
        const footer = document.createElement('div');
        footer.style.cssText = 'flex:0 0 auto;padding:8px;border-top:1px solid rgba(255,255,255,0.12);';
        const dl = document.createElement('button');
        dl.title = 'Download';
        dl.style.cssText = 'width:100%;box-sizing:border-box;cursor:pointer;border:none;border-radius:8px;'
            + 'padding:9px 12px;font:700 13px Arial;background:#16a34a;color:#eafff2;'
            + 'display:flex;align-items:center;justify-content:center;gap:8px;';
        dl.innerHTML = '<span class="material-icons" style="font-size:18px;line-height:1;">file_download</span><span>Download</span>';
        dl.onclick = () => {
            const g = liveGraph();
            try { exec('manchester/io/download-hub.js', g, layout); }
            catch (e) { moan('Could not open Download: ' + e); }
        };
        footer.appendChild(dl);

        let collapsed = false;
        if (!dock) { try { collapsed = sessionStorage.getItem('baja.bookmarkNav.collapsed') === '1'; } catch (e) { } }
        const applyFooter = () => {
            try { footer.hidden = collapsed || !Object.keys(bookmarksOf(liveGraph())).length; } catch (e) { }
        };
        const applyCollapsed = () => {
            body.hidden = collapsed;
            applyFooter();
            try { header.querySelector('#bk-min').textContent = collapsed ? '+' : '–'; } catch (e) { }
            try { sessionStorage.setItem('baja.bookmarkNav.collapsed', collapsed ? '1' : '0'); } catch (e) { }
        };

        body.appendChild(saveRow);
        body.appendChild(list);
        panel.appendChild(header);
        panel.appendChild(body);
        panel.appendChild(footer);
        render(true);

        saveRow.onclick = () => saveCurrent();

        // ---- WHERE IT LIVES ---------------------------------------------------------------
        // The floating host hangs off <body>. The docked host opens the bottom panel with an
        // empty div and puts the SAME element inside it, so the handlers above are the ones
        // running in both places -- the alternative, re-rendering the list as an HTML string
        // for the widget layer, would have meant a second copy of every action.
        let watchTimer = 0, goneTicks = 0, dockTimer = 0;
        const stopWatch = () => {
            if (watchTimer) { clearInterval(watchTimer); watchTimer = 0; }
            if (dockTimer) { clearInterval(dockTimer); dockTimer = 0; }
            try {
                window.removeEventListener('popstate', routeCheck);
                window.removeEventListener('hashchange', routeCheck);
            } catch (e) { }
        };
        const close = () => {
            stopWatch();
            try { if (panel.parentNode) panel.parentNode.removeChild(panel); } catch (e) { }
        };
        panel.__bajaBookmarkClose = stopWatch;

        const hostEl = () => {
            try {
                const g = liveGraph();
                const c = g && g.canvas;
                if (!c) return null;
                if (c.canvas && c.canvas.nativeElement) return c.canvas.nativeElement;
                if (c.nativeElement) return c.nativeElement;
                if (typeof HTMLElement !== 'undefined' && c instanceof HTMLElement) return c;
            } catch (e) { }
            return null;
        };
        const home = (() => { try { return location.pathname; } catch (e) { return ''; } })();
        // Opening a design can lengthen the address, which is still the editor; going to the
        // viewer or the home menu is not. So the route counts as the same screen while either
        // path is a prefix of the other.
        const sameScreen = () => {
            try {
                const now = location.pathname;
                if (!home || !now) return true;
                return now.indexOf(home) === 0 || home.indexOf(now) === 0;
            } catch (e) { return true; }
        };
        const routeCheck = () => { try { if (!sameScreen()) close(); } catch (e) { } };

        if (dock) {
            let mount = null;
            const card = {
                wid: 'card',
                data: {
                    height: (where === 'window') ? '520px' : '380px',
                    cards: [[
                        {
                            title: '', width: '100%',
                            component: { wid: 'html', data: '<div id="' + DOCK_ID + '"></div>' }
                        }
                    ]]
                }
            };
            try {
                if (where === 'window') {
                    // A MAIN WINDOW, which is what the old bookmark window was: the same card
                    // shape with NO componentRef, through showModal with a size. It was asked
                    // for alongside the docked control panel rather than instead of it, and
                    // retiring it left nothing showing in a window at all.
                    showModal(card, 520, 560);
                } else {
                    card.componentRef = 'bottomPanel';
                    showWidget(card);
                }
            } catch (e) {
                moan('Could not open the ' + (where === 'window' ? 'window' : 'bottom panel') + ': ' + e);
            }
            // The widget layer fills in on its own schedule, so wait for the div rather than
            // assuming it. If it never arrives the panel still appears, in the corner, which
            // is a worse place but not no place.
            const settle = (() => {
                let waited = 0;
                return () => {
                    let el = null;
                    try { el = document.getElementById(DOCK_ID); } catch (e) { }
                    if (el) {
                        if (dockTimer) { clearInterval(dockTimer); dockTimer = 0; }
                        mount = el;
                        try { el.appendChild(panel); } catch (e) { }
                        // THE BOTTOM PANEL REBUILDS ITSELF. If the mount is replaced, the
                        // panel goes with it unless it is put back.
                        watchTimer = setInterval(() => {
                            if (!panel.isConnected) {
                                let again = null;
                                try { again = document.getElementById(DOCK_ID); } catch (e) { }
                                if (again) { try { again.appendChild(panel); } catch (e) { } }
                                else if (!sameScreen()) { close(); return; }
                                return;
                            }
                            try { render(false); } catch (e) { }
                        }, 800);
                        return;
                    }
                    waited += 120;
                    if (waited >= 3600) {
                        if (dockTimer) { clearInterval(dockTimer); dockTimer = 0; }
                        panel.setAttribute('data-where', 'float');
                        panel.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147482000;'
                            + 'width:238px;max-height:52vh;display:flex;flex-direction:column;background:#0b2545;'
                            + 'color:#e8f0fb;border:1px solid rgba(255,255,255,0.16);border-radius:12px;'
                            + 'box-shadow:0 10px 34px rgba(0,0,0,0.45);font-family:Arial,Helvetica,sans-serif;overflow:hidden;';
                        try { document.body.appendChild(panel); } catch (e) { }
                        moan('The ' + (where === 'window' ? 'window' : 'bottom panel')
                            + ' did not open, so the bookmarks are in the corner instead.');
                    }
                };
            })();
            settle();
            if (!panel.isConnected) { try { dockTimer = setInterval(settle, 120); } catch (e) { } }
        } else {
            try { document.body.appendChild(panel); } catch (e) { }
            applyCollapsed();
            // LEAVE WITH THE EDITOR, AND ONLY WITH IT. The panel is fixed to the viewport and
            // hung off <body>, so it outlived the screen it belongs to. It goes when the
            // editor is really gone: the route changed, or the canvas has been OUT OF THE
            // DOCUMENT for two consecutive ticks -- a gap wide enough to sit out the editor
            // rebuilding its own canvas. Being covered up or hidden is not leaving.
            const check = () => {
                if (!panel.isConnected) { stopWatch(); return; }
                if (!sameScreen()) { close(); return; }
                try { render(false); } catch (e) { }
                const h = hostEl();
                if (!h) { goneTicks = 0; return; }
                if (h.isConnected) { goneTicks = 0; return; }
                if (++goneTicks >= 2) close();
            };
            try {
                watchTimer = setInterval(check, 800);
                window.addEventListener('popstate', routeCheck);
                window.addEventListener('hashchange', routeCheck);
            } catch (e) { }
        }

        try {
            const min = header.querySelector('#bk-min');
            if (min) min.onclick = () => { collapsed = !collapsed; applyCollapsed(); };
            // Moving host is the same call that opened it, with another where. It takes the
            // existing panel down first (the toggle above), so there is never a second panel
            // listing the same design.
            const moveTo = (host, sel) => {
                const b = header.querySelector(sel);
                if (!b) return;
                b.onclick = () => {
                    try { exec('baja/manchester/menu/bookmark-panel.js', graph, layout, { where: host }); }
                    catch (e) { moan('Could not move the panel: ' + e); }
                };
            };
            moveTo('bottom', '#bk-dock');
            moveTo('float', '#bk-float');
            moveTo('window', '#bk-window');
            header.querySelector('#bk-x').onclick = () => close();
        } catch (e) { }

        return { shown: true, where: where, count: Object.keys(bookmarksOf(liveGraph())).length };
    })();
}
