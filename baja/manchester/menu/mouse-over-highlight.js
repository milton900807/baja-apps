function (graph, genegraph_panel_layout) {

    // Expose a re-arm hook so code that clears mouse listeners (e.g. an animated zoom in
    // gene.js, which has no panel-layout reference) can restore the hover highlight.
    try {
        graph.__hoverRearm = () => {
            try { exec('baja/manchester/menu/mouse-over-highlight.js', graph, genegraph_panel_layout); } catch (e) { }
        };
    } catch (e) { }
    // A press on a layer's label row under a track name opens that layer's menu. Caught on the
    // canvas element itself (capture phase), so it works whatever menu or mode the graph is in --
    // this file's own mouse-down listener, further down, only sees the press when nothing has
    // swallowed it first. Installs once per canvas; calling it again just refreshes the graph.
    try { Promise.resolve(exec('baja/manchester/menu/layer-row-press.js', graph, genegraph_panel_layout)).catch(() => { }); } catch (e) { }

    // Ask the folding host whether it is up, now, in the background. The Fold item is only
    // drawn when it is, and finding that out costs a round trip -- done here, once, the answer
    // is already cached by the time anyone opens a track menu, so no menu ever waits on it.
    try { Promise.resolve(exec('baja/manchester/menu/alphafold-available.js', graph)).catch(() => { }); } catch (e) { }

    // Paste-an-image → tracks is now an EXPLICIT action ("Parse mutations from image" in the
    // paste panel, manchester/controls/paste-panel.js) rather than an automatic global paste
    // listener, so the one-time listener installer is intentionally not wired up here.
    // try { exec('baja/manchester/menu/paste-image-extract.js', graph, genegraph_panel_layout); } catch (e) { }

    return new Promise(async (resolve, reject) => {
        let move = null;
        let md = false;

        // THE TRACK'S OWN FURNITURE: its name tab and its corner grip.
        //
        // Both rectangles are drawn and published by the track every frame (baja/bio/track.js,
        // __nameTab / __resizeGrip, in CANVAS PIXELS). Neither is part of the track's body, so
        // graph.getTrack() does not see them and nothing below would ever have fired on one.
        // THE DRAG LIVES ON THE GRAPH, not in this closure. This module is exec'd more than
        // once against the same graph (__hoverRearm re-arms it after an animated zoom), so
        // every press is seen by several copies of these handlers; a drag held in the closure
        // would be armed and disarmed independently in each of them and they would disagree
        // about whether one is in progress.
        let tabMenuAt = null;       // canvas px of a press that landed on a name tab, else null
        // Ends a corner drag from wherever the release is noticed. Returns true when a drag
        // that actually MOVED has just ended, which is the release the context menu must not
        // act on. The stamp is read by every copy of the handler, not just the one that
        // happened to end it.
        // WHERE THE RENDERER LOOKS. A track's draw() is handed the GRAPH (gene.js: tk.draw(
        // this.graph)), not the gene object these handlers are given, so a flag set on the
        // gene is invisible to the thing that paints the handle -- which is why the first
        // version of the hover light never appeared however reliably the hover was detected.
        // State stays on the gene, where the handlers agree about it; the two display flags
        // are mirrored onto the graph, which is all the renderer needs.
        const publishGripFlags = () => {
            try {
                const gx = graph.graph || graph;
                gx.__gripHotTrack = graph.__gripHotTrack || null;
                gx.__gripLiveTrack = (graph.__trackGrip && graph.__trackGrip.track) || null;
            } catch (e) { }
        };
        const endTrackGrip = () => {
            const gr = graph.__trackGrip;
            if (!gr) { publishGripFlags(); return false; }
            graph.__trackGrip = null;
            publishGripFlags();
            try { if (graph.graph) graph.graph.mode = 'navigate'; } catch (e) { }
            try { if (graph.wake) graph.wake(); } catch (e) { }
            if (gr.moved) {
                graph.__trackGripUntil = Date.now() + 400;
                try { graph.setResultMessage(' ' + (gr.track && gr.track.name || 'Track') + ' resized. '); } catch (e) { }
                return true;
            }
            return false;
        };
        // THE CANVAS MOUSE-UP DOES NOT ALWAYS REACH THIS MODULE. flexigraph/graph.js offers the
        // release to its mouse delegate first and stops there when the delegate claims priority
        // -- which it does while the mode is 'move', the mode the drag itself sets. A release
        // this file never sees leaves the drag armed, and the track then goes on resizing under
        // plain mouse movement with no button held. The window hears every release.
        try {
            if (!graph.__trackGripUpInstalled) {
                graph.__trackGripUpInstalled = true;
                window.addEventListener('mouseup', () => { try { endTrackGrip(); } catch (e) { } }, true);
                window.addEventListener('blur', () => { try { endTrackGrip(); } catch (e) { } }, true);
            }
        } catch (e) { }
        const inRect = (r, sx, sy) => !!r && sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h;
        // THE PRESS IN CANVAS PIXELS. flexigraph/graph.js stashes it as __downScreen on the
        // GRAPH, not on the gene object this file is handed -- graph.__downScreen is always
        // undefined here, which is why the layer-row and off-target-badge blocks below never
        // fire and had to be re-done as a separate canvas listener (layer-row-press.js).
        // Converting the world coordinates the listener is already given is independent of
        // where anyone chose to hang that property.
        const pressPx = (x, y) => {
            const ds = graph.__downScreen || (graph.graph && graph.graph.__downScreen);
            if (ds && isFinite(ds.x) && isFinite(ds.y)) return ds;
            try { return { x: graph.X(x), y: graph.Y(y) }; } catch (e) { return null; }
        };
        // Topmost first: tracks are drawn in array order, so the last one drawn is the one
        // whose furniture is on top where two overlap.
        const trackFurnitureAt = (key, sx, sy) => {
            const ts = graph.track || [];
            for (let i = ts.length - 1; i >= 0; i--) {
                if (ts[i] && inRect(ts[i][key], sx, sy)) return { track: ts[i], index: i };
            }
            return null;
        };

        xi = 0;
        yi = 0
        let diffx = 0
        let diffy = 0
        let MenuFactory = await exec('baja/manchester/menu/menu-factory.js')
        let panel;

        // Any submenu opened from a menu-item click is deferred ~1s so it does not
        // collide with the in-progress canvas mouse interaction that triggered the
        // click. Closing a menu (null) still happens immediately.
        const MENU_OPEN_DELAY_MS = 100;
        // Consistent menu ordering: items that open a SUBMENU (label carries the ▸ marker) are
        // grouped FIRST, then leaf actions, with navigation (‹ Back / Cancel / Close / Done) last.
        // Header rows stay pinned at the very top. Applied to every menu this file shows.
        const orderMenu = (list) => {
            try {
                if (!Array.isArray(list) || list.length < 2) return list;
                const lab = (it) => ('' + (it && (it.label || it.name || ''))).trim();
                const isHeader = (it) => !!(it && it.header);
                const isNav = (it) => { const l = lab(it); return /^(‹|«|<|←|✓|↩)/.test(l) || /(^|\s)(Back|Cancel|Close|Done)\b/i.test(l) || /Back$/i.test(l) || l === 'more...' || l === 'Refresh menu' || l === 'Close menu'; };
                const isSub = (it) => /[▸►]/.test(lab(it));
                const headers = [], subs = [], leaves = [], navs = [];
                for (const it of list) {
                    if (!it) { leaves.push(it); continue; }
                    if (isHeader(it)) headers.push(it);
                    else if (isNav(it)) navs.push(it);
                    else if (isSub(it)) subs.push(it);
                    else leaves.push(it);
                }
                return headers.concat(subs, leaves, navs);
            } catch (e) { return list; }
        };
        // `label` names the menu in the panel header. Forwarded rather than dropped: every
        // caller routed through here would otherwise lose the context it already has.
        // WHERE A MENU OPENS, for every menu this file builds -- a track's, a compound's, an
        // annotation's, and every submenu of them.
        //
        // The side menu collapses to a chip in the top-left corner, so the options for
        // something you pressed at the bottom of the canvas arrived as far from it as the
        // window allows, behind a second click. On a desktop they now open AT THE PRESS, as a
        // small panel in the same navy (baja/manchester/menu/popup-menu.js). On a phone
        // nothing changes: the side menu is what a thumb can work with, and popup-menu hands
        // a phone back anyway.
        //
        // Coordinates: whatever the caller passed, else the press that opened this -- which is
        // what makes a submenu appear where its parent was rather than back at the corner,
        // since the submenu handlers here call this with none.
        const __menuPoint = (x, y) => {
            if (Number.isFinite(x) && Number.isFinite(y)) return { x: x, y: y };
            try {
                const ds = graph.__downScreen || (graph.graph && graph.graph.__downScreen);
                if (ds && Number.isFinite(ds.x) && Number.isFinite(ds.y)) return { x: ds.x, y: ds.y };
            } catch (e) { }
            return null;
        };
        const __popupMenu = (menu, x, y, label) => {
            const at = __menuPoint(x, y);
            if (!at) return false;                       // nothing pressed yet: not our case
            try {
                let phone = false;
                try { phone = (typeof isMobile === 'function') && isMobile(); } catch (e) { phone = false; }
                if (phone) return false;                 // the side menu is the mobile answer
                Promise.resolve(exec('baja/manchester/menu/popup-menu.js', graph, orderMenu(menu), at.x, at.y,
                    { title: label || '' }))
                    .catch(() => { try { graph.showSideMenu(orderMenu(menu), x, y, label); } catch (e) { } });
                return true;
            } catch (e) { return false; }
        };
        const showSideMenuDelayed = (menu, x, y, label) => {
            if (menu == null) {
                if (graph && graph.showSideMenu) graph.showSideMenu(null);
                try { if (window.__bajaPopupMenu && window.__bajaPopupMenu.destroy) window.__bajaPopupMenu.destroy(); } catch (e) { }
                return;
            }
            setTimeout(() => {
                if (__popupMenu(menu, x, y, label)) return;
                if (graph && graph.showSideMenu) graph.showSideMenu(orderMenu(menu), x, y, label);
            }, MENU_OPEN_DELAY_MS);
        };
        // On mobile the full-screen feature menu is blocking, so a quick tap only SELECTS —
        // the menu opens on a LONG-PRESS (~500ms held still), armed as graph.graph.__longPressReady
        // by flexigraph/graph.js. Desktop is unaffected.
        const __menuAllowedOnTap = () => { try { return (typeof isMobile !== 'function') || !isMobile() || !!(graph && graph.graph && graph.graph.__longPressReady); } catch (e) { return true; } };
        // The compound menus came through here, to the FULL-SCREEN list at 10,10 -- the right
        // shape for a thumb and the wrong one for a pointer, where it covers the compound the
        // menu is about. Same treatment: a panel at the press on a desktop, the full-screen
        // list on a phone.
        const showWindowMenuDelayed = (menu, a, b, c) => {
            setTimeout(() => {
                if (__popupMenu(menu, undefined, undefined, (c && typeof c === 'string') ? c : '')) return;
                if (graph && graph.showWindowMenu) graph.showWindowMenu(menu, a, b, c);
            }, MENU_OPEN_DELAY_MS);
        };

        // Show a set of DESIGN strategies as a library (baja/lib/shelf.js) rather than a side
        // menu. Every design entry point goes through this now: a strategy is a choice worth
        // describing -- what tiling on secondary structure does that tiling across a selection
        // does not -- and a one-word row in a popup has nowhere to say it.
        //
        // Deliberately an ADAPTER over the existing menu items: it takes the same
        // {label, click} objects the strategies are already written as, and an `about` table
        // supplying the badge and description per label. The handlers below are untouched, so
        // this changes the navigation and nothing about what any designer does. An item may
        // instead carry `books` for a nested level, which the shelf walks into with its own
        // breadcrumb and Back.
        const showDesignLibrary = async (title, subtitle, items, about) => {
            const isNav = (l) => /^(‹|«|<|←|✓|↩)/.test(l) || /^(Back|Cancel|Close|Done)\b/i.test(l);
            const books = (items || []).filter(Boolean).map((it) => {
                const lbl = ('' + (it.label || it['label'] || '')).trim();
                if (isNav(lbl)) return null;       // the shelf owns Back and Close
                const a = (about && about[lbl]) || {};
                const book = {
                    title: a.title || lbl,
                    badge: a.badge || 'Strategy',
                    blurb: a.blurb || '',
                    subtitle: a.subtitle
                };
                if (it.books) book.books = it.books;
                else book.open = () => it.click();
                return book;
            }).filter(Boolean);
            await exec('baja/lib/shelf.js', {
                id: 'baja-design-strategies',
                title: title,
                subtitle: subtitle,
                books: books,
                graph: graph,
                onClose: () => {
                    try { graph.clearMouseListeners(); } catch (e) { }
                    try { graph.setMouseMode('navigate'); } catch (e) { }
                    try { exec('baja/manchester/menu/mouse-over-highlight.js', graph, genegraph_panel_layout); } catch (e) { }
                }
            });
        };
        const DESIGN_ABOUT = {
            'Primer-probes': {
                badge: 'qPCR', subtitle: 'Pick a primer designer',
                blurb: 'Primer / probe sets over the selected sequence, placed on the track as amplicons.'
            },
            'primer3': {
                badge: 'Standard',
                blurb: 'The reference designer — melting temperature, product size and '
                    + 'self-complementarity constraints.'
            },
            'djPrimer (assay success)': {
                badge: 'Scored',
                blurb: 'primer3 design ranked by the assay-success model, so the sets come back in '
                    + 'the order most likely to work.'
            },
            'Exon-exon Primer-probes': {
                badge: 'Junction',
                blurb: 'Probes spanning an exon-exon junction, so genomic DNA cannot amplify. '
                    + 'Results open as JSON rather than on the track.'
            },
            'Tile across selected sequence...': {
                badge: 'Systematic',
                blurb: 'Walk the selected sequence with the current chemistry, laying a compound at '
                    + 'every position. The exhaustive starting point before any scoring.'
            },
            'Tile on secondary structure': {
                badge: 'Structure-aware',
                blurb: 'Tile only where the predicted fold leaves the target accessible, above an '
                    + 'openness threshold you set — far fewer compounds, biased towards ones that '
                    + 'can actually bind.'
            }
        };

        // If a SNP was selected on mouse-down, fold its menu into the context menu that
        // mouse-up is about to show -- ITS ITEMS, not a row that opens them. What was
        // clicked was the variant, so "More information", "Zoom into snp" and the rest are
        // what the menu is for; putting them one level down behind the variant's name made
        // every one of them cost an extra click to reach.
        //
        // The two halves are ordered SEPARATELY and then joined, so the variant's actions
        // stay together at the top and the track's stay together below the rule. Ordering
        // the joined list instead would interleave them -- orderMenu groups by kind across
        // whatever it is given, and a separator has no label to group by.
        const mergePendingSnp = (items) => {
            if (graph.__pendingSnp && Array.isArray(items)) {
                const pend = graph.__pendingSnp;
                const snpItems = (Array.isArray(pend.snpMenu) ? pend.snpMenu : []).filter(Boolean);
                if (!snpItems.length) return items;
                items = [
                    { label: pend.label || 'Variant', header: true },
                    ...orderMenu(snpItems),
                    { type: 'separator' },
                    ...orderMenu(items)
                ];
            }
            return items;
        };
        const getAmpliconMenuItems = (selectedTrack, graph) => {
            let t = [
                {
                    label: 'Amplicons',
                    click: () => {
                        const selTrack = selectedTrack;

                        const _ml = [];

                        _ml.push({
                            label: selTrack.showAmplicons ? 'Hide Amplicons' : 'Show Amplicons',
                            click: async () => {
                                selTrack.showAmplicons = !selTrack.showAmplicons;
                            }
                        });

                        const gwcxs = graph.Xwc(0);
                        if (gwcxs == null) return;
                        const gwcxf = graph.Xwc(graph.grid?.width ?? 0);
                        if (gwcxf == null) return;

                        const tg = selTrack?.tgraph;
                        if (!tg) return;

                        const twcxs = tg.Xwc(gwcxs - 2 * tg.xi);
                        const twcxf = tg.Xwc(gwcxf - 2 * tg.xi);
                        if (twcxs == null || twcxf == null) return;

                        const rawHits =
                            selTrack.ampliconResults ||
                            selTrack.primerAmpliconResults ||
                            selTrack.ctModelAmplicons ||
                            selTrack.primer3Hits ||
                            selTrack.amplicon_hits;

                        const fallbackNormalizeAmpliconHits = (input) => {
                            if (!input) return [];
                            if (Array.isArray(input)) return input;
                            if (typeof input === "string") {
                                try { return fallbackNormalizeAmpliconHits(JSON.parse(input)); }
                                catch { return []; }
                            }
                            if (typeof input === "object") {
                                if (Number.isFinite(input.length)) {
                                    const out = [];
                                    for (let i = 0; i < input.length; i++) if (i in input) out.push(input[i]);
                                    return out;
                                }
                                const keys = Object.keys(input)
                                    .filter(k => String(+k) === k)
                                    .sort((a, b) => +a - +b);
                                if (keys.length) return keys.map(k => input[k]);
                            }
                            return [];
                        };

                        const hits =
                            (typeof normalizeAmpliconHits === "function")
                                ? normalizeAmpliconHits(rawHits)
                                : fallbackNormalizeAmpliconHits(rawHits);

                        const vx0 = Math.min(twcxs, twcxf);
                        const vx1 = Math.max(twcxs, twcxf);
                        const hitsv = (hits || []).filter(h => {
                            const a0 = +h?.amp_start;
                            const a1 = +h?.amp_end;
                            if (!Number.isFinite(a0) || !Number.isFinite(a1) || a1 <= a0) return false;
                            return !(a1 < vx0 || a0 > vx1);
                        });

                        if (hitsv.length > 0) {
                            _ml.push({
                                label: `Remove (visible) amplicons (${hitsv.length})`,
                                click: async () => {
                                    setTimeout(async () => {
                                        graph.pushOntoHistory();
                                        if (Array.isArray(selTrack.ampliconResults)) {
                                            const visSet = new Set(hitsv);
                                            selTrack.ampliconResults = selTrack.ampliconResults.filter(h => !visSet.has(h));
                                        } else {
                                            selTrack.ampliconResults = [];
                                        }
                                    });
                                }
                            });
                        }

                        function showAmpliconFilterSideMenu(graph, selectedTrack, distinctLimit = 20) {
                            const menuItems = [];
                            const amps = selectedTrack?.ampliconResults?.hits
                            const toStr = (v) => (v === null || v === undefined ? "" : String(v));
                            const isNonEmpty = (s) => s.trim().length > 0;

                            const toNum = (v) => {
                                if (v === null || v === undefined) return null;
                                const n = Number(v);
                                return Number.isFinite(n) ? n : null;
                            };

                            const getStore = () => (Array.isArray(selectedTrack.ampliconResults) ? selectedTrack.ampliconResults : amps);

                            const removeWhere = (predicate) => {
                                const store = getStore();
                                const filtered = store.filter((a) => !predicate(a));
                                if (store === selectedTrack.ampliconResults) selectedTrack.ampliconResults = filtered;
                                else { store.length = 0; store.push(...filtered); }
                            };

                            const keepWhere = (predicate) => {
                                const store = getStore();
                                const filtered = store.filter((a) => predicate(a));
                                if (store === selectedTrack.ampliconResults) selectedTrack.ampliconResults = filtered;
                                else { store.length = 0; store.push(...filtered); }
                            };

                            const parseEnteredToSet = (entered) => {
                                const s = (entered ?? "").toString().trim();
                                if (!s) return new Set();
                                return new Set(s.split(/[,\s]+/g).map((x) => x.trim()).filter(Boolean));
                            };

                            function distinctCounts(fieldAccessor) {
                                const counts = new Map();
                                for (const a of amps) {
                                    const vs = toStr(fieldAccessor(a)).trim();
                                    if (!isNonEmpty(vs)) continue;
                                    counts.set(vs, (counts.get(vs) ?? 0) + 1);
                                }
                                return [...counts.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
                            }

                            function makeDistinctValuesFilterMenu(attrLabel, fieldAccessor) {
                                const values = distinctCounts(fieldAccessor);
                                if (values.length === 0 || values.length >= distinctLimit) return null;

                                const submenu = values.map(([valueStr, count]) => ({
                                    label: `${valueStr} (${count})`,
                                    click: async () => {
                                        const ssubmenu = [
                                            {
                                                label: `Keep only`,
                                                click: () => {
                                                    keepWhere((a) => toStr(fieldAccessor(a)).trim() === valueStr);
                                                    graph.showSideMenu(null);
                                                }
                                            },
                                            {
                                                label: `Remove`,
                                                click: () => {
                                                    removeWhere((a) => toStr(fieldAccessor(a)).trim() === valueStr);
                                                    graph.showSideMenu(null);
                                                }
                                            }
                                        ];
                                        showSideMenuDelayed(ssubmenu);
                                    }
                                }));

                                return { label: `Filter ${attrLabel}`, click: () => showSideMenuDelayed(submenu) };
                            }

                            function makePromptFilterItem(attrLabel, promptTitle, promptFieldLabel, fieldAccessor) {
                                const first = amps[0] ?? {};
                                const defaultValue = fieldAccessor(first);

                                return {
                                    label: `Filter ${attrLabel}…`,
                                    click: async () => {
                                        const res = await prompt(
                                            promptTitle,
                                            [promptFieldLabel],
                                            { [promptFieldLabel]: toStr(defaultValue) },
                                            600,
                                            300
                                        );
                                        const entered = res?.[promptFieldLabel];
                                        const enteredSet = parseEnteredToSet(entered);
                                        if (enteredSet.size === 0) return;

                                        removeWhere((a) => {
                                            const vs = toStr(fieldAccessor(a)).trim();
                                            if (!isNonEmpty(vs)) return false;
                                            return enteredSet.has(vs);
                                        });
                                    }
                                };
                            }

                            function addAttribute(attrLabel, promptTitle, promptFieldLabel, fieldAccessor) {
                                const distinctMenu = makeDistinctValuesFilterMenu(attrLabel, fieldAccessor);
                                if (distinctMenu) menuItems.push(distinctMenu);
                                else menuItems.push(makePromptFilterItem(attrLabel, promptTitle, promptFieldLabel, fieldAccessor));
                            }

                            function addNumericComparator(attrLabel, fieldAccessor, promptTitle = `${attrLabel} filter`) {
                                const first = amps[0] ?? {};
                                const defaultValue = toNum(fieldAccessor(first));

                                const askNumber = async (title, fieldLabel, defVal) => {
                                    const res = await prompt(
                                        title,
                                        [fieldLabel],
                                        { [fieldLabel]: defVal === null ? "" : String(defVal) },
                                        600,
                                        300
                                    );
                                    return toNum(res?.[fieldLabel]);
                                };

                                menuItems.push({
                                    label: `Filter ${attrLabel}`,
                                    click: () => {
                                        const submenu = [
                                            {
                                                label: `${attrLabel} < …`,
                                                click: async () => {
                                                    const n = await askNumber(promptTitle, "Value", defaultValue);
                                                    if (n === null) return;
                                                    keepWhere((a) => {
                                                        const v = toNum(fieldAccessor(a));
                                                        return v !== null && v < n;
                                                    });
                                                    graph.showSideMenu(null);
                                                }
                                            },
                                            {
                                                label: `${attrLabel} > …`,
                                                click: async () => {
                                                    const n = await askNumber(promptTitle, "Value", defaultValue);
                                                    if (n === null) return;
                                                    keepWhere((a) => {
                                                        const v = toNum(fieldAccessor(a));
                                                        return v !== null && v > n;
                                                    });
                                                    graph.showSideMenu(null);
                                                }
                                            },
                                            { type: "separator" },
                                            {
                                                label: `${attrLabel} between …`,
                                                click: async () => {
                                                    const lo = await askNumber(promptTitle, "Min", defaultValue);
                                                    if (lo === null) return;
                                                    const hi = await askNumber(promptTitle, "Max", defaultValue);
                                                    if (hi === null) return;

                                                    const min = Math.min(lo, hi);
                                                    const max = Math.max(lo, hi);

                                                    keepWhere((a) => {
                                                        const v = toNum(fieldAccessor(a));
                                                        return v !== null && v >= min && v <= max;
                                                    });
                                                    graph.showSideMenu(null);
                                                }
                                            }
                                        ];
                                        showSideMenuDelayed(submenu);
                                    }
                                });
                            }

                            if (amps.length > 0) {
                                menuItems.push({
                                    label: `Export sequences`, click: async () => {

                                        const headers = Object.keys(amps[0]);

                                        const escapeValue = (value) => {
                                            if (value === null || value === undefined) return "";
                                            const str = String(value);
                                            if (str.includes('"') || str.includes(',') || str.includes('\n')) {
                                                return `"${str.replace(/"/g, '""')}"`;
                                            }
                                            return str;
                                        };

                                        const csvRows = [];

                                        csvRows.push(headers.join(","));

                                        for (const row of amps) {
                                            const values = headers.map(h => escapeValue(row[h]));
                                            csvRows.push(values.join(","));
                                        }

                                        let v = csvRows.join("\n");
                                        downloadAsCsv(amps, 'amplicsons')

                                        showModal({
                                            wid: 'text-editor',
                                            data: {
                                                height: "500px",
                                                showButton: false,
                                                text: v,
                                                editorOptions: {
                                                    value: v,
                                                    language: 'text', automaticLayout: true, fontSize: 14, lineNumbers: "on",
                                                    suggestOnTriggerCharacters: false,
                                                    quickSuggestions: false,
                                                    parameterHints: { enabled: false },
                                                    minimap: { enabled: false },
                                                    fontFamily: "Courier New, monospace",
                                                    placeholder: "Enter a paragraph that describes the timeline you want to create.  For example:  I want to create a timeline that describes important milestones about Vasco De Gamma around the Cape of Good Hope",
                                                    cursorStyle: "block"
                                                },
                                                onDidFocusEditorWidget: createIon(() => {
                                                    if (initalText)
                                                        sequenceTextEditor.setContent("")
                                                    initalText = false;
                                                }),
                                                keybinding: {
                                                    'Ctrl+Enter': createIonFunction((content, lineNumber, col) => {
                                                    })
                                                },
                                            }
                                        })

                                    }
                                });

                            }

                            addNumericComparator("Score", (a) => a.prob_good_ct_lt_threshold, "Score");

                            menuItems.push({
                                label: 'Remove all',
                                click: async () => {
                                    let confirm = await exec('baja/lib/confirm.js', 'Are you sure you want to delete this?', async () => {
                                        try { graph.pushOntoHistory(); } catch (e) { }   // Ctrl+Z restores
                                        selectedTrack.ampliconResults = [];
                                    });
                                    showModal(confirm);
                                }
                            });

                            if (__menuAllowedOnTap()) showSideMenuDelayed(menuItems);
                        }

                        showAmpliconFilterSideMenu(graph, selTrack, 20);
                    }
                }
            ];
            return t;
        };

        // Edit-amplicon mode: click a primer/probe of THIS amplicon and drag it left/
        // right along the track. Exact inverse of tgraph.X() maps screen->world so the
        // grabbed part follows the cursor; click empty space (miss all parts) to finish.
        function editAmpliconX(graph, track, amp) {
            if (!track || !track.tgraph || !amp) return;
            const tg = track.tgraph;
            const worldX = (mx) => (mx - tg.xinset - tg.xi) / (tg.xscale || 1) - tg.xshift;
            const parts = () => [amp.left, amp.right, amp.mid].filter(Boolean);

            graph.clearMouseListeners();
            try { graph.deselectAllTracks && graph.deselectAllTracks(); } catch (e) { }
            graph.setMouseMode('msg: Edit amplicon — click a primer and drag left/right. Click empty space to finish.');

            let grab = null;
            graph.addMouseDownListener((mx, my) => {
                const wx = worldX(mx);
                let hit = null;
                for (const p of parts()) {
                    const lo = Math.min(+p.xi, +p.xf), hi = Math.max(+p.xi, +p.xf);
                    const tol = Math.max(1, (hi - lo) * 0.15);
                    if (wx >= lo - tol && wx <= hi + tol) { hit = p; break; }
                }
                if (!hit) {                       // missed every part → leave edit mode
                    graph.clearMouseListeners();
                    graph.setMouseMode('navigate');
                    if (graph.wake) graph.wake();
                    return;
                }
                try { graph.pushOntoHistory(); } catch (e) { }
                grab = { part: hit, startXi: +hit.xi, startXf: +hit.xf, down: wx };
            });
            graph.addMouseMoveListener((mx, my) => {
                if (!grab) return;
                const d = Math.round(worldX(mx) - grab.down);
                grab.part.xi = grab.startXi + d;
                grab.part.xf = grab.startXf + d;
                // Re-read the track sequence under the primer at its new position so
                // Tm/GC (recomputed in Amplicon.draw from part.sequence) update as it
                // moves. GC% and Tm are invariant under reverse-complement, so the
                // sense-strand range is correct for both forward and reverse primers.
                try {
                    const lo = Math.min(grab.part.xi, grab.part.xf);
                    const hi = Math.max(grab.part.xi, grab.part.xf);
                    const seq = track.getSequenceRange(lo, hi);
                    if (seq && seq.length) grab.part.sequence = seq;
                } catch (e) { }
                // keep the amplicon span in sync for rendering / hit-tests
                if (amp.left && amp.right) {
                    amp.xi = Math.min(+amp.left.xi, +amp.right.xi);
                    amp.xf = Math.max(+amp.left.xf, +amp.right.xf);
                }
                if (graph.wake) graph.wake();
            });
            graph.addMouseUpListener((mx, my) => {
                grab = null;
                if (graph.wake) graph.wake();
            });
        }

        function showOneAmpliconMenu(graph, selectedTrack, amp, immediate) {
            const toNum = (v) => {
                const n = Number(v);
                return Number.isFinite(n) ? n : null;
            };

            const getStore = () =>
                Array.isArray(selectedTrack.ampliconResults) ? selectedTrack.ampliconResults : (hits || []);

            // Amplicon objects created by the primer-probe design live in t.oligos
            // (type==='amplicon'), NOT in ampliconResults — support both stores so
            // "keep/remove this amplicon" works regardless of where it lives.
            const inOligos = Array.isArray(selectedTrack.oligos) && selectedTrack.oligos.indexOf(amp) >= 0;
            const removeThisAmp = () => {
                try { graph.pushOntoHistory(); } catch (e) { }
                if (inOligos) {
                    const i = selectedTrack.oligos.indexOf(amp);
                    if (i >= 0) selectedTrack.oligos.splice(i, 1);
                } else { removeWhere((a) => a === amp); }
            };
            const keepOnlyThisAmp = () => {
                try { graph.pushOntoHistory(); } catch (e) { }
                if (inOligos) {
                    // Drop the other amplicon-type oligos; leave true oligos alone.
                    selectedTrack.oligos = selectedTrack.oligos.filter((o) => o.type !== 'amplicon' || o === amp);
                } else { keepWhere((a) => a === amp); }
            };

            const keepWhere = (pred) => {
                const store = getStore();
                const filtered = store.filter(pred);
                if (store === selectedTrack.ampliconResults) selectedTrack.ampliconResults = filtered;
                else { store.length = 0; store.push(...filtered); }
            };

            const removeWhere = (pred) => {
                const store = getStore();
                const filtered = store.filter((a) => !pred(a));
                if (store === selectedTrack.ampliconResults) selectedTrack.ampliconResults = filtered;
                else { store.length = 0; store.push(...filtered); }
            };

            const score = toNum(amp?.prob_good_ct_lt_threshold);

            const submenu = [
                {
                    label: "Keep only this amplicon",
                    click: () => {
                        keepOnlyThisAmp();
                        graph.showSideMenu(null);
                        if (graph.wake) graph.wake();
                    }
                },
                {
                    label: "Remove this amplicon",
                    click: () => {
                        removeThisAmp();
                        graph.showSideMenu(null);
                        if (graph.wake) graph.wake();
                    }
                },
                {
                    label: "Edit amplicon (drag primers)",
                    click: () => {
                        graph.showSideMenu(null);
                        try { graph.side_menu = null; } catch (e) { }   // else the engine skips move listeners
                        editAmpliconX(graph, selectedTrack, amp);
                    }
                },
                { type: "separator" },

                {
                    label: score === null ? "Keep amplicons with Score < (unavailable)" : `Keep Score < ${score}`,
                    enabled: score !== null,
                    click: () => {
                        keepWhere((a) => toNum(a?.prob_good_ct_lt_threshold) !== null && toNum(a.prob_good_ct_lt_threshold) < toNum(score));
                        graph.showSideMenu(null);
                    }
                },
                {
                    label: score === null ? "Keep amplicons with Score > (unavailable)" : `Keep Score > ${score}`,
                    enabled: score !== null,
                    click: () => {
                        keepWhere((a) => toNum(a?.prob_good_ct_lt_threshold) !== null && toNum(a.prob_good_ct_lt_threshold) > toNum(score));
                        graph.showSideMenu(null);
                    }
                },
                {
                    label: score === null ? "Keep amplicons with Score = (unavailable)" : `Keep Score = ${score}`,
                    enabled: score !== null,
                    click: () => {
                        keepWhere((a) => toNum(a?.prob_good_ct_lt_threshold) === toNum(score));
                        graph.showSideMenu(null);
                    }
                },
                {
                    label: score === null ? "Remove amplicons with Score = (unavailable)" : `Remove Score = ${score}`,
                    enabled: score !== null,
                    click: () => {
                        removeWhere((a) => toNum(a?.prob_good_ct_lt_threshold) === toNum(score));
                        graph.showSideMenu(null);
                    }
                },

                { type: "separator" },
                {
                    label: "Copy amp coordinates",
                    click: async () => {
                        const a0 = amp?.amp_start ?? amp?.xi ?? "";
                        const a1 = amp?.amp_end ?? amp?.xf ?? "";
                        const s = `${a0}-${a1}`;
                        try { await navigator.clipboard.writeText(s); } catch { }
                        graph.showSideMenu(null);
                    }
                }
            ];

            // From the selection window we want the menu NOW; from hover we keep the
            // small delay that avoids colliding with the in-progress mouse gesture.
            if (immediate) graph.showSideMenu(submenu, null, 'Amplicon ▸');
            else showSideMenuDelayed(submenu, undefined, undefined, 'Amplicon ▸');
        }

        // Off-target statistics popup (navy demo look-and-feel), opened by clicking a count badge.
        // When the count is < 20, every individual hit (gene symbol + locus + edit distance) is listed.
        const showOffTargetStats = (o) => {
            try {
                const old = document.getElementById('baja-ot-stats'); if (old && old.parentNode) old.parentNode.removeChild(old);
                const hits = Array.isArray(o.offtarget) ? o.offtarget : [];
                const isStr = (typeof o.offtarget === 'string');
                const count = isStr ? (parseInt(o.offtarget, 10) || 0) : hits.length;
                let genes = [];
                if (Array.isArray(o.offtargetsymbols) && o.offtargetsymbols.length) genes = o.offtargetsymbols.slice();
                else genes = Array.from(new Set(hits.map((h) => h && h.symbol).filter(Boolean)));
                const distinct = (o.offtargetGeneCount != null) ? o.offtargetGeneCount : new Set(genes.map((g) => ('' + g).trim())).size;
                const nm = o.name || o.id || 'oligo';
                const esc = (s) => ('' + s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                const row = (k, v) => '<tr><td style="padding:4px 18px 4px 0;color:#8fb8c8;white-space:nowrap;">' + k + '</td><td style="padding:4px 0;font-weight:600;color:#fff;">' + v + '</td></tr>';
                let body = '<table style="border-collapse:collapse;font-size:13px;">'
                    + row('Off-target hits', count.toLocaleString())
                    + row('Distinct genes', (distinct || 0).toLocaleString())
                    + '</table>';
                if (count < 20) {
                    let listHtml = '';
                    if (hits.length) {
                        listHtml = hits.map((h) => {
                            const sym = (h && h.symbol) ? esc(h.symbol) : '—';
                            const loc = (h && h.chr != null) ? esc(h.chr + (h.start != null ? (':' + h.start) : '') + (h.end != null ? ('-' + h.end) : '')) : '';
                            const ed = (h && h.editdistance != null) ? ('edit ' + h.editdistance) : '';
                            return '<div style="display:flex;justify-content:space-between;gap:12px;padding:3px 0;border-top:1px solid rgba(255,255,255,0.08);font-size:12px;"><span style="color:#eaf6f9;">' + sym + '</span><span style="color:#8fb8c8;font-family:monospace;">' + loc + ' ' + ed + '</span></div>';
                        }).join('');
                    } else if (genes.length) {
                        listHtml = '<div style="color:#eaf6f9;font-size:12px;line-height:1.6;">' + genes.map(esc).join(', ') + '</div>';
                    }
                    if (listHtml) body += '<div style="margin-top:12px;font:700 12px Arial;color:#4fd0e6;">All hits</div><div style="max-height:280px;overflow:auto;margin-top:4px;">' + listHtml + '</div>';
                } else {
                    body += '<div style="margin-top:12px;color:#8fb8c8;font-size:12px;">' + count.toLocaleString() + ' hits — too many to list individually. Genes: <span style="color:#eaf6f9;">' + genes.slice(0, 10).map(esc).join(', ') + (genes.length > 10 ? ', …' : '') + '</span></div>';
                }
                const panel = document.createElement('div');
                panel.id = 'baja-ot-stats';
                panel.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:2147483000;width:min(560px,94vw);max-height:82vh;overflow:auto;background:#0b2545;color:#fff;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,0.45);border:1px solid rgba(255,255,255,0.14);font-family:Arial,Helvetica,sans-serif;padding:18px;';
                panel.innerHTML = '<div style="font:700 16px Arial;margin-bottom:8px;">Off-target statistics — ' + esc(nm) + '</div>' + body
                    + '<div style="display:flex;justify-content:flex-end;margin-top:16px;"><button id="ot-close" style="cursor:pointer;border-radius:8px;padding:9px 18px;font:700 13px Arial;border:1px solid #22c55e;background:#22c55e;color:#04210f;">Close</button></div>';
                document.body.appendChild(panel);
                const cb = panel.querySelector('#ot-close');
                if (cb) cb.onclick = () => { try { if (panel.parentNode) panel.parentNode.removeChild(panel); } catch (e) { } };
            } catch (e) { }
        };

        const getOligoMenuItems = (selectedTrack, graph) => {
            let t = [
                {
                    label: 'Oligos',
                    click: () => {
                        const selTrack = selectedTrack;

                        const _ml = [];
                        _ml.push({
                            label: selTrack.showOligos ? 'Hide Oligos' : 'Show Oligos',
                            click: async () => {
                                selTrack.showOligos = !selTrack.showOligos;
                            }
                        });

                        const gwcxs = graph.Xwc(0);
                        if (gwcxs == null) return;
                        const gwcxf = graph.Xwc(graph.grid?.width ?? 0);
                        if (gwcxf == null) return;

                        const tg = selTrack?.tgraph;
                        if (!tg) return;

                        const twcxs = tg.Xwc(gwcxs - 2 * tg.xi);
                        const twcxf = tg.Xwc(gwcxf - 2 * tg.xi);
                        if (twcxs == null || twcxf == null) return;

                        const vx0 = Math.min(twcxs, twcxf);
                        const vx1 = Math.max(twcxs, twcxf);

                        const oligos = selTrack?.oligos ?? [];
                        const oligosv = oligos.filter(o => {
                            const xi = Number.isFinite(o?.xi) ? o.xi : (Number.isFinite(o?.x) ? o.x : NaN);
                            const xf = Number.isFinite(o?.xf) ? o.xf : (Number.isFinite(o?.x) ? o.x : NaN);
                            if (!Number.isFinite(xi) || !Number.isFinite(xf)) return false;
                            const a0 = Math.min(xi, xf);
                            const a1 = Math.max(xi, xf);
                            return !(a1 < vx0 || a0 > vx1);
                        });

                        if (oligosv.length > 0) {
                            _ml.push({
                                label: `Remove (visible) oligos (${oligosv.length})`,
                                click: async () => {
                                    setTimeout(async () => {
                                        graph.pushOntoHistory();
                                        const visSet = new Set(oligosv);
                                        selTrack.oligos = (selTrack.oligos ?? []).filter(o => !visSet.has(o));
                                    });
                                }
                            });
                        }

                        // Oligos that overlap an amplicon on this track (drawn magenta with
                        // a warning label). Amplicons live in oligos as Amplicon objects
                        // (type 'amplicon' / left+right primers), so they share the coord
                        // space and overlap is a direct interval test.
                        const __isAmp = (o) => !!(o && (o.type === 'amplicon' || (o.left && o.right)));
                        const __ampSpans = [];
                        for (const a of oligos) {
                            if (!__isAmp(a)) continue;
                            const s = Number.isFinite(a.xi) ? a.xi : (a.left && a.left.xi);
                            const e = (a.right && Number.isFinite(a.right.xf)) ? a.right.xf : a.xf;
                            if (Number.isFinite(s) && Number.isFinite(e) && e > s) __ampSpans.push([Math.min(s, e), Math.max(s, e)]);
                        }
                        const __blocking = __ampSpans.length ? oligos.filter(o => {
                            if (!o || __isAmp(o)) return false;
                            if (!Number.isFinite(o.xi) || !Number.isFinite(o.xf)) return false;
                            const oi = Math.min(o.xi, o.xf), of = Math.max(o.xi, o.xf);
                            return __ampSpans.some(sp => oi < sp[1] && of > sp[0]);
                        }) : [];
                        if (__blocking.length > 0) {
                            _ml.push({
                                label: `Remove amplicon-blocking oligos (${__blocking.length})`,
                                click: async () => {
                                    setTimeout(async () => {
                                        graph.pushOntoHistory();
                                        const rm = new Set(__blocking);
                                        selTrack.oligos = (selTrack.oligos ?? []).filter(o => !rm.has(o));
                                        if (graph.wake) graph.wake();
                                    });
                                }
                            });
                        }

                        function showOligoFilterSideMenu(graph, selectedTrack, distinctLimit = 20) {
                            const menuItems = [];
                            const ols = selectedTrack?.oligos ?? [];

                            const toStr = (v) => (v === null || v === undefined ? "" : String(v));
                            const isNonEmpty = (s) => s.trim().length > 0;

                            const removeWhere = (predicate) => {
                                selectedTrack.oligos = selectedTrack.oligos.filter((o) => !predicate(o));
                            };
                            const keepWhere = (predicate) => {
                                selectedTrack.oligos = selectedTrack.oligos.filter((o) => predicate(o));
                            };

                            const parseEnteredToSet = (entered) => {
                                const s = (entered ?? "").toString().trim();
                                if (!s) return new Set();
                                return new Set(
                                    s.split(/[,\s]+/g).map((x) => x.trim()).filter(Boolean)
                                );
                            };

                            function distinctCounts(fieldAccessor) {
                                const counts = new Map();
                                for (const o of ols) {
                                    const vs = toStr(fieldAccessor(o)).trim();
                                    if (!isNonEmpty(vs)) continue;
                                    counts.set(vs, (counts.get(vs) ?? 0) + 1);
                                }
                                return [...counts.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
                            }

                            function makeDistinctValuesFilterMenu(attrLabel, fieldAccessor) {
                                const values = distinctCounts(fieldAccessor);
                                if (values.length === 0 || values.length >= distinctLimit) return null;

                                const submenu = values.map(([valueStr, count]) => ({
                                    label: `${valueStr} (${count})`,
                                    click: async () => {
                                        const ssubmenu = [
                                            {
                                                label: `Keep only`,
                                                click: () => {
                                                    keepWhere((o) => toStr(fieldAccessor(o)).trim() === valueStr);
                                                    graph.showSideMenu(null);
                                                }
                                            },
                                            {
                                                label: `Remove`,
                                                click: () => {
                                                    removeWhere((o) => toStr(fieldAccessor(o)).trim() === valueStr);
                                                    graph.showSideMenu(null);
                                                }
                                            }
                                        ];
                                        showSideMenuDelayed(ssubmenu);
                                    }
                                }));

                                return {
                                    label: `Filter ${attrLabel}`,
                                    click: () => showSideMenuDelayed(submenu)
                                };
                            }

                            function makePromptFilterItem(attrLabel, promptTitle, promptFieldLabel, fieldAccessor) {
                                const first = ols[0] ?? {};
                                const defaultValue = fieldAccessor(first);

                                return {
                                    label: `Filter ${attrLabel}…`,
                                    click: async () => {
                                        const res = await prompt(
                                            promptTitle,
                                            [promptFieldLabel],
                                            { [promptFieldLabel]: toStr(defaultValue) },
                                            600,
                                            300
                                        );
                                        const entered = res?.[promptFieldLabel];
                                        const enteredSet = parseEnteredToSet(entered);
                                        if (enteredSet.size === 0) return;

                                        removeWhere((o) => {
                                            const vs = toStr(fieldAccessor(o)).trim();
                                            if (!isNonEmpty(vs)) return false;
                                            return enteredSet.has(vs);
                                        });
                                    }
                                };
                            }

                            function addAttribute(attrLabel, promptTitle, promptFieldLabel, fieldAccessor) {
                                const distinctMenu = makeDistinctValuesFilterMenu(attrLabel, fieldAccessor);
                                if (distinctMenu) menuItems.push(distinctMenu);
                                else menuItems.push(makePromptFilterItem(attrLabel, promptTitle, promptFieldLabel, fieldAccessor));
                            }

                            // --- export helpers ---
                            const isSirna = (o) => o?.type === 'sirna';

                            const exportRows = (label, accessor) => ({
                                label,
                                click: async () => {
                                    const rows = ols
                                        .map((o, i) => ({
                                            index: i + 1,
                                            name: toStr(o?.name),
                                            id: toStr(o?.id),
                                            type: toStr(o?.type),
                                            value: toStr(accessor(o)).trim()
                                        }))
                                        .filter((r) => isNonEmpty(r.value));

                                    if (rows.length === 0) return;

                                    const text = rows
                                        .map((r) => [r.name, r.id, r.type, r.value].join('\t'))
                                        .join('\n');

                                    // Prefer your app's copy/download utility if you have one.
                                    if (navigator?.clipboard?.writeText) {
                                        await navigator.clipboard.writeText(text);
                                    } else {
                                        console.log(text);
                                    }
                                }
                            });

                            const hasSirna = ols.some(isSirna);

                            menuItems.push({ type: "separator" });

                            addAttribute("name", "Name", "Name", (o) => o.name);
                            addAttribute("id", "ID", "ID", (o) => o.id);
                            addAttribute("type", "Type", "Type", (o) => o.type);
                            addAttribute("strand", "Strand", "Strand", (o) => o.strand);
                            addAttribute("sequence", "Sequence", "Sequence", (o) => o.sequence);

                            menuItems.push({
                                label: 'Export',
                                click: async () => {
                                    const submenu = [];

                                    // THE ORDERING STRAND, NOT THE FIELD. synthesisSequence is
                                    // written by a dozen paths that have not agreed on what
                                    // goes in it: some the antisense, some the target, and at
                                    // least one a target and its antisense pasted into the one
                                    // cell. baja/bio/compound-sequences.js is the single place
                                    // that works out which strand would actually be ordered,
                                    // so a column headed "Synthesis sequence" is filled from
                                    // there and is empty when there is no answer.
                                    let __S = null;
                                    try { __S = await exec('baja/bio/compound-sequences.js'); }
                                    catch (e) { __S = null; }
                                    const synthOf = (o) => {
                                        if (!__S) return '';
                                        try { return __S.of(o, selectedTrack).synthesis || ''; }
                                        catch (e) { return ''; }
                                    };

                                    const hasAny = (accessor) =>
                                        ols.some(o => isNonEmpty(toStr(accessor(o)).trim()));

                                    const maybeAdd = (label, accessor) => {
                                        if (!hasAny(accessor)) return;

                                        submenu.push({
                                            label,
                                            click: async () => {
                                                const rows = ols
                                                    .map(o => {
                                                        const value = toStr(accessor(o)).trim();
                                                        if (!isNonEmpty(value)) return null;

                                                        return {
                                                            name: toStr(o.name).trim(),
                                                            id: toStr(o.id).trim(),
                                                            value
                                                        };
                                                    })
                                                    .filter(Boolean);

                                                if (rows.length === 0) return;

                                                // Copy to clipboard as tab-delimited text
                                                const text = rows
                                                    .map(r => [r.name, r.id, r.value].join('\t'))
                                                    .join('\n');

                                                if (navigator?.clipboard?.writeText) {
                                                    try {
                                                        await navigator.clipboard.writeText(text);
                                                    } catch (err) {
                                                        console.warn('Clipboard copy failed:', err);
                                                    }
                                                } else {
                                                    console.log(text);
                                                }

                                                // Download as CSV
                                                const escapeCsv = (value) => {
                                                    const s = toStr(value);
                                                    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
                                                };

                                                const csvLines = [
                                                    ['name', 'id', label].map(escapeCsv).join(','),
                                                    ...rows.map(r => [r.name, r.id, r.value].map(escapeCsv).join(','))
                                                ];

                                                const blob = new Blob([csvLines.join('\n')], {
                                                    type: 'text/csv;charset=utf-8;'
                                                });
                                                const url = URL.createObjectURL(blob);

                                                const a = document.createElement('a');
                                                a.href = url;
                                                a.download = `${label.toLowerCase().replace(/\s+/g, '_')}.csv`;
                                                document.body.appendChild(a);
                                                a.click();
                                                document.body.removeChild(a);

                                                URL.revokeObjectURL(url);
                                            }
                                        });
                                    };

                                    maybeAdd('Sequence', (o) => o.sequence);
                                    maybeAdd('Synthesis sequence', (o) => synthOf(o));
                                    maybeAdd('Sense', (o) => o.sense);
                                    maybeAdd('Antisense', (o) => o.antisense);
                                    maybeAdd('Sense duplex', (o) => o.senseDuplex);
                                    maybeAdd('Antisense duplex', (o) => o.antisenseDuplex);
                                    maybeAdd('Sense overhang', (o) => o.senseOverhang);
                                    maybeAdd('Antisense overhang', (o) => o.antisenseOverhang);
                                    maybeAdd('Target site', (o) => o.target_site || o.targetSiteRna);
                                    maybeAdd('Sense core RNA', (o) => o.senseCoreRna);
                                    maybeAdd('Antisense core RNA', (o) => o.antisenseCoreRna);

                                    maybeAdd('Seed', (o) => {
                                        const src = toStr(o.seed || o.antisenseCoreRna || o.antisense || '').trim();
                                        return src.length >= 8 ? src.slice(1, 8) : '';
                                    });

                                    if (submenu.length === 0) return;

                                    showSideMenuDelayed(submenu);
                                }
                            });

                            menuItems.push({
                                label: 'Remove all',
                                click: async () => {
                                    let confirm = await exec('baja/lib/confirm.js', 'Are you sure you want to delete this?', async () => {
                                        try { graph.pushOntoHistory(); } catch (e) { }   // Ctrl+Z restores
                                        selectedTrack.oligos = [];
                                    });
                                    showModal(confirm);
                                }
                            });

                            if (__menuAllowedOnTap()) showSideMenuDelayed(menuItems);
                        }

                        showOligoFilterSideMenu(graph, selTrack, 20);
                    }
                }
            ];
            return t;
        };

        // Expose the object-specific menu builders so the selection window (gene.js)
        // can attach these exact items under each object-type section, instead of
        // popping the menu up from hover.
        try {
            graph.__getAmpliconMenuItems = getAmpliconMenuItems;
            graph.__getOligoMenuItems = getOligoMenuItems;
            graph.__showOneAmpliconMenu = showOneAmpliconMenu;
        } catch (e) { }

        const getSNPMenuItems = (selectedTrack, graph) => {
            let t = [
                {
                    label: 'SNPs',
                    click: () => {
                        const _ml = []
                        const selTrack = selectedTrack
                        _ml.push({
                            label: selTrack.showSnpIndels ? 'Hide SNPs' : 'Show SNPs',
                            click: async () => {
                                selTrack.showSnpIndels = !selTrack.showSnpIndels
                            }
                        })
                        const gwcxs = graph.Xwc(0);
                        if (gwcxs == null) return;
                        const gwcxf = graph.Xwc(graph.grid?.width ?? 0);
                        if (gwcxf == null) return;
                        const tg = selectedTrack?.tgraph;
                        const twcxs = tg.Xwc(gwcxs - 2 * tg.xi);
                        const twcxf = tg.Xwc(gwcxf - 2 * tg.xi);
                        if (twcxs == null || twcxf == null) return;
                        const snpsv = selectedTrack.getVisibleSNPs(twcxs, twcxf);
                        if (snpsv && snpsv.length > 0) {
                            ml.push({
                                label: 'Mutate (visible) snps',
                                click: async () => {

                                    graph.pushOntoHistory();


                                    setTimeout(async () => {
                                        graph.pushOntoHistory()
                                        const __pepBefore = selectedTrack.orf && selectedTrack.orf.sequence;
                                        for (let snp of snpsv) {
                                            selectedTrack.resolveSNP(snp)
                                        }
                                        await exec('baja/bio/orfs/refresh-orf-after-mutation.js', selectedTrack, graph, __pepBefore);
                                    })
                                }
                            },
                                {
                                    label: '',
                                    click: async () => {
                                        setTimeout(async () => {
                                            graph.pushOntoHistory()
                                            const __pepBefore = selectedTrack.orf && selectedTrack.orf.sequence;
                                            for (let snp of snpsv) {
                                                selectedTrack.resolveSNP(snp)
                                            }
                                            await exec('baja/bio/orfs/refresh-orf-after-mutation.js', selectedTrack, graph, __pepBefore);
                                        })
                                    }
                                })
                        }

                        function showSnpIndelFilterSideMenu(graph, selectedTrack, distinctLimit = 20) {
                            const menuItems = [];
                            const snps = selectedTrack?.snpindels ?? [];

                            const toStr = (v) => (v === null || v === undefined ? "" : String(v));
                            const isNonEmpty = (s) => s.trim().length > 0;

                            const removeWhere = (predicate) => {
                                selectedTrack.snpindels = selectedTrack.snpindels.filter((s) => !predicate(s));
                            };
                            const keepWhere = (predicate) => {
                                selectedTrack.snpindels = selectedTrack.snpindels.filter((s) => predicate(s));
                            };

                            const parseEnteredToSet = (entered) => {
                                const s = (entered ?? "").toString().trim();
                                if (!s) return new Set();
                                return new Set(
                                    s
                                        .split(/[,\s]+/g)
                                        .map((x) => x.trim())
                                        .filter(Boolean)
                                );
                            };

                            function distinctCounts(fieldAccessor) {
                                const counts = new Map();
                                for (const s of snps) {
                                    const vs = toStr(fieldAccessor(s)).trim();
                                    if (!isNonEmpty(vs)) continue;
                                    counts.set(vs, (counts.get(vs) ?? 0) + 1);
                                }

                                return [...counts.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
                            }

                            function makeDistinctValuesFilterMenu(attrLabel, fieldAccessor) {
                                const values = distinctCounts(fieldAccessor);

                                if (values.length === 0 || values.length >= distinctLimit) return null;
                                const submenu = values.map(([valueStr, count]) => ({
                                    label: `${valueStr} (${count})`,
                                    click: async () => {
                                        const ssubmenu = [
                                            {
                                                label: `Keep only`,
                                                click: () => {
                                                    keepWhere((s) => toStr(fieldAccessor(s)).trim() === valueStr);
                                                    graph.showSideMenu(null)

                                                },
                                            },
                                            {
                                                label: `Remove`,
                                                click: () => {
                                                    removeWhere((s) => toStr(fieldAccessor(s)).trim() === valueStr);
                                                    graph.showSideMenu(null)

                                                },
                                            },
                                        ]
                                        showSideMenuDelayed(ssubmenu)
                                    }
                                }));

                                return {
                                    label: `Filter ${attrLabel}`,
                                    click: () => {
                                        showSideMenuDelayed(submenu)
                                    }
                                };
                            }

                            function makePromptFilterItem(attrLabel, promptTitle, promptFieldLabel, fieldAccessor) {
                                const first = snps[0] ?? {};
                                const defaultValue = fieldAccessor(first);

                                return {
                                    label: `Filter ${attrLabel}…`,
                                    click: async () => {
                                        const res = await prompt(
                                            promptTitle,
                                            [promptFieldLabel],
                                            { [promptFieldLabel]: toStr(defaultValue) },
                                            600,
                                            300
                                        );

                                        const entered = res?.[promptFieldLabel];
                                        const enteredSet = parseEnteredToSet(entered);
                                        if (enteredSet.size === 0) return;

                                        removeWhere((s) => {
                                            const vs = toStr(fieldAccessor(s)).trim();
                                            if (!isNonEmpty(vs)) return false;
                                            return enteredSet.has(vs);
                                        });
                                    },
                                };
                            }

                            function addAttribute(attrLabel, promptTitle, promptFieldLabel, fieldAccessor) {
                                const distinctMenu = makeDistinctValuesFilterMenu(attrLabel, fieldAccessor);
                                if (distinctMenu) menuItems.push(distinctMenu);
                                else menuItems.push(makePromptFilterItem(attrLabel, promptTitle, promptFieldLabel, fieldAccessor));
                            }

                            menuItems.push({ type: "separator" });

                            addAttribute("phaseset", "Phaseset ID", "Phaseset ID", (s) => s.phaseset);
                            addAttribute("type", "Variant type", "Type", (s) => s.type);
                            addAttribute("strand", "Strand", "Strand", (s) => s.strand);
                            addAttribute("transcriptStrand", "Transcript strand", "Transcript strand", (s) => s.transcriptStrand);
                            addAttribute("phase", "Phase", "Phase", (s) => s.phase);

                            addAttribute("clinsig", "Clinical significance", "ClinSig", (s) => s.clinsig);
                            addAttribute("clindn", "ClinDN", "ClinDN", (s) => s.clindn);

                            addAttribute("reference", "Reference allele", "Reference", (s) => s.reference);
                            addAttribute("alternate", "Alternate allele", "Alternate", (s) => s.alternate);
                            addAttribute("reference0", "Reference0 allele", "Reference0", (s) => s.reference0);
                            addAttribute("alternate0", "Alternate0 allele", "Alternate0", (s) => s.alternate0);

                            addAttribute("color", "Color", "Color", (s) => s.color);
                            addAttribute("highlight", "Highlight (true/false)", "Highlight", (s) => s.highlight);

                            addAttribute("name", "Variant name", "Name", (s) => s.name);
                            addAttribute("id", "Variant ID", "ID", (s) => s.id);
                            addAttribute("quality", "Quality", "Quality", (s) => s.quality);
                            addAttribute("structure", "Structure", "Structure", (s) => s.structure);

                            menuItems.push(
                                {
                                    label: 'Remove all',
                                    click: async () => {
                                        let confirm = await exec('baja/lib/confirm.js', 'Are you sure you want to delete this?', async () => {
                                            try { graph.pushOntoHistory(); } catch (e) { }   // Ctrl+Z restores
                                            selectedTrack.snpindels = []
                                        })
                                        showModal(confirm)
                                    }
                                })


                            if (__menuAllowedOnTap()) showSideMenuDelayed(menuItems);
                        }

                        showSnpIndelFilterSideMenu(graph, selectedTrack, 20);

                    }

                }
            ]
            return t;
        }

        let resize = (plot) => {
            plot.highlight();

            graph.selectOff();
            let resize_it = false;
            xi = 0;
            yi = 0
            let origWidth = 0;
            let diffx = 0
            graph.addMouseDownListener(async (x, y) => {
                xi = x;
                yi = y;
                origWidth = graph.screenWidth(plot.w);

                if (plot.inside(graph, graph.X(x), graph.Y(y))) {
                    plot.highlight();
                }

                if (plot.inResize(graph.X(x), graph.Y(y))) {
                    plot.highlight();
                    resize_it = true;

                } else {
                    plot.unhighlight();
                }
            })
            graph.addMouseMoveListener((x, y) => {
                if (resize_it) {

                    diffx = yi - y
                    let h = graph.worldHeight(origWidth) + (diffx)
                    plot.h = h;
                }
            });
            graph.addMouseUpListener((x, y) => {
                resize_it = false;
                plot.unhighlight();
                graph.setMouseMode('navigate')

            })
        }
        let currentWorkbench = null;

        let smenu;

        let dragnavigate = async () => {
            mouse_down = false;
            draw = null;
            menuManager = null;
            smenu = null;
            mouseUpListener = (x, y) => {
                px = 0;
                py = 0;
                md = false;
            }

            mouseDownListener = (x, y) => {
                md = true;

            }
            mouseMoveListener = (scx, scy) => {
                md = mouse_down;

                if (md) {
                    if (px === 0) {
                        px = graph.pt.grid.Xwc(scx);
                        py = graph.pt.grid.Ywc(scy);
                    }
                    else {
                        let xd = px - graph.pt.grid.Xwc(scx);
                        let yd = py - graph.pt.grid.Ywc(scy);

                        graph.pt.grid.setxmin(graph.pt.grid.getxmin() + xd);
                        graph.pt.grid.setymin(graph.pt.grid.getymin() + yd);
                        graph.pt.grid.setxmax(graph.pt.grid.getxmax() + xd);
                        graph.pt.grid.setymax(graph.pt.grid.getymax() + yd);
                        graph.pt.grid.rescale();
                    }
                }
            }
        }
        let wb = (wbset) => {
            if (!wbset) {

                if (currentWorkbench != null && currentWorkbench.close) {
                    currentWorkbench.close();
                }

                currentWorkbench = null;
                smenu = null;
                mouseMoveListener = null;
                mouseUpListener = null;
                mouseDownListener = null;
                draw = null;
                menuManager = null;
                keydown = null;
                dragnavigate();
                return;
            } else {
                if (currentWorkbench && currentWorkbench.id && currentWorkbench.id === wbset.id) {
                    return;

                } else {
                    if (currentWorkbench != null && currentWorkbench.close) {
                        currentWorkbench.close();
                    }
                    currentWorkbench = wbset;
                }
                if (wbset.buttons) {
                    panel.setButtons(wbset.buttons)
                }
                if (wbset.msg) {
                    message = wbset.msg;
                    setTimeout(() => {
                        message = null;

                    }, 5000)
                }
                smenu = wbset.smenu;
                mouseMoveListener = wbset.mouseMoveListener;
                mouseUpListener = wbset.mouseUpListener;
                mouseDownListener = wbset.mouseDownListener;
                draw = wbset.draw;
                menuManager = wbset.menuManager;
            }
        }

        if (graph.pt) {
            graph.pt.setWorkbench(wb);
        }

        dragnavigate();

        let default_keydownListener = async (event) => {
            if (event.key === 'ArrowLeft') {
                console.log('Left arrow pressed');
            } else if (event.key === 'ArrowRight') {
                console.log('Right arrow pressed');
            } else if (event.key === 'Enter') {
                console.log('Enter key pressed');
            }
            if (currentWorkbench && currentWorkbench.keydown) {
                return currentWorkbench.keydown(event)
            }
        }
        let getObject = (mmx, mmy) => {
            let p = graph.pt.getPlate(mmx, mmy);
            let scx = graph.pt.grid.X(mmx);
            let scy = graph.pt.grid.Y(mmy)
            if (p != null) {
                return p;
            }
            for (let connection of graph.pt.connections) {
                if (connection.isOnCircle((scx), (scy), graph.pt.grid)) {
                    if (connection != null) {
                        return connection;
                    }
                } if (connection.isOnTriangle(scx, scy, graph.pt.grid)) {
                    if (connection != null) {
                        return connection;
                    }
                }
            }
            let l = graph.pt.getPlot(mmx, mmy)
            if (l != null) {
                return l;

            }
            return null;
        }

        // How close, in screen pixels above or below an annotation's bar (an exon's is centred on its
        // y and 14 px tall), the pointer has to be for the hover to light it and a click to open its
        // menu. One value for both, so what is lit is what a click acts on.
        const ANN_HIT_Y_PX = 10;
        // AN EXON IS DRAWN ON THE TRACK'S BASELINE, graph.Y(track.tgraph.Y(0)), not at its own y, so
        // it is hit-tested there, and tighter: within EXON_HIT_Y_PX screen pixels of that line. Testing
        // against an.y put the hit band away from the bar that is actually drawn.
        const EXON_HIT_Y_PX = 12;
        // BOTH SIDES IN SCREEN PIXELS. `y` is the pointer, and the pointer arrives from the
        // mouse listeners already in screen coordinates -- which is why the callers convert it
        // the other way, with Ywc(), when they want world. graph.Y() maps world TO screen, so
        // graph.Y(y) transformed a screen coordinate as though it were a world one. The
        // comparison that came out of it was not a distance at all: the band landed mirrored
        // about the graph's origin, so the pointer lit an exon, and opened its menu, from
        // somewhere well above the bar while a click on the bar itself could miss.
        //
        // The annotation's side is a composition on purpose: tgraph.Y() takes the track's own
        // world y into the graph's world, and graph.Y() takes that to the screen. That is the
        // same idiom the drawing uses, so this measures to the pixels the exon is drawn on.
        // ySc IS A SCREEN y, and callers must hand one over: the move listener is given
        // screen coordinates already (scx, scy), but the up and down listeners are given
        // WORLD ones and convert with graph.Y() -- as they do for every other hit test in
        // them. One function called from both spaces is how this went wrong before: the
        // hover compared world to world while the click compared screen to world.
        // THE SAME LOGIC THE PEPTIDE TEST USES, which works: the pointer is converted with
        // graph.Y() and compared against graph.Y(tgraph.Y(0)), the track's baseline in screen
        // pixels. The peptide block does exactly this a few hundred lines down
        //     const basePx = graph.Y(tg.Y(0));  const yPx = graph.Y(y);
        // and hits its row reliably, so the conversion is not the thing that was wrong.
        // Callers pass their handler's raw y; the one conversion lives here.
        // AND NEVER FROM ABOVE THE BAR. Screen y grows downward, so (yi - yPx) is how far the
        // pointer is ABOVE the exon's line: past this, the press is on the DNA row, the peptide
        // letters or empty space, and must not open the exon's menu however close the absolute
        // distance looks. Below the bar stays governed by EXON_HIT_Y_PX alone, so the effective
        // window is yi-10 .. yi+12.
        const EXON_ABOVE_MAX_PX = 10;
        // THIS ONE IS ABSOLUTE. An exon already lit -- by the hover, or still selected from the
        // last click -- is let past annHit by the `hovered` escape below, which is how the menu
        // kept opening from above the bar on every click after the first. Being lit is a reason
        // to forgive a few pixels on release, never a reason to open from the peptide row, so
        // this is checked before that escape and overrides it.
        const annTooFarAbove = (track, an, yRaw) => {
            if (('' + (an && an.type)).toLowerCase() !== 'exon') return false;
            return (graph.Y(track.tgraph.Y(0)) - graph.Y(yRaw)) > EXON_ABOVE_MAX_PX;
        };
        const annHit = (track, an, yRaw) => {
            const isExon = ('' + (an && an.type)).toLowerCase() === 'exon';
            const yPx = graph.Y(yRaw);
            const yi = isExon ? graph.Y(track.tgraph.Y(0)) : graph.Y(track.tgraph.Y(an.y));
            if (isExon && (yi - yPx) > EXON_ABOVE_MAX_PX) return false;
            return Math.abs(yi - yPx) <= (isExon ? EXON_HIT_Y_PX : ANN_HIT_Y_PX);
        };

        let current = null;
        graph.addMouseMoveListener(async (scx, scy) => {
            let x = scx;
            let y = scy;
            graph.mousex = scx;
            graph.mousey = scy;
            // A CORNER DRAG IN PROGRESS. The grip is the track's bottom-right corner, so the
            // pointer's world position IS the new corner: width and height are the distance
            // from the track's own origin to it. Floors stop a track being dragged inside out
            // or down to nothing, from which there is no grip left to drag back.
            if (graph.__trackGrip) {
                const gr = graph.__trackGrip;
                try {
                    const tg = gr.track.tgraph;
                    if (!gr.pushed) { try { graph.pushOntoHistory(); } catch (e) { } gr.pushed = true; }
                    // ABSOLUTE, not incremental: the pointer IS the corner. Several copies of
                    // this handler run per move (see above) and an incremental step would be
                    // applied once per copy; setting the corner to where the pointer is gives
                    // the same answer however many times it runs.
                    const w = (scx - gr.dx) - tg.xi;
                    const h = (scy - gr.dy) - tg.yi;       // negative: the editor's y runs downward
                    if (isFinite(w) && w > gr.minW) tg.width = w;
                    if (isFinite(h) && h < -gr.minH) tg.height = h;
                    tg.rescale();
                    gr.moved = true;
                    if (graph.graph) graph.graph.mode = 'move';   // keep the canvas from panning under it
                    if (graph.wake) graph.wake();
                } catch (e) { }
                return;
            }
            // Vertical oligo drag: while an oligo is being dragged (started on a
            // mouse-down over it), move it in Y only, keep the pan suppressed, and
            // skip hover handling. X is never changed, so it only moves vertically.
            if (graph.__oligoDrag) {
                const d = graph.__oligoDrag;
                try {
                    const tg = d.track.tgraph;
                    if (!d.pushed) { try { graph.pushOntoHistory(); } catch (e) { } d.pushed = true; }
                    let ny = d.startY + (tg.Ywc(scy) - tg.Ywc(d.downY));
                    // Clamp within the track's vertical extent so the oligo never
                    // leaves the top of the track or drops past its bottom.
                    const lo = (typeof tg.ymin === 'number') ? tg.ymin : 0;
                    const hi = (typeof tg.ymax === 'number') ? tg.ymax : 1;
                    const m = Math.min(0.02, (hi - lo) * 0.05);   // small edge margin
                    d.o.y = Math.max(lo + m, Math.min(hi - m, ny));
                    d.moved = true;
                    if (graph.graph) graph.graph.mode = 'move';   // keep the canvas from panning
                    if (graph.wake) graph.wake();
                } catch (e) { }
                return;
            }
            // THE CORNER GRIP LIGHTS UNDER THE POINTER. Kept on the graph, like the drag
            // itself, because several copies of this handler run per move and the track reads
            // one answer when it draws. Repaint only on a CHANGE: the hover state is the only
            // thing this affects, and waking the canvas on every mouse move to redraw an
            // unchanged handle would repaint the whole board for nothing.
            try {
                const __hot = trackFurnitureAt('__resizeGrip', graph.X(scx), graph.Y(scy));
                const __hotTrack = __hot ? __hot.track : null;
                if (graph.__gripHotTrack !== __hotTrack) {
                    graph.__gripHotTrack = __hotTrack;
                    publishGripFlags();
                    if (graph.wake) graph.wake();
                }
            } catch (e) { }

            // While a menu is open, freeze hover behavior — don't let it select or
            // deselect tracks / annotations under the cursor, so the user's current
            // selection stays put while they interact with the menu.
            if (graph.side_menu || (graph.menuVisible && graph.menuVisible())) return;
            // While the lasso, rectangle-select or box-zoom tool is active, suppress hover
            // highlighting entirely — the drag is drawing a selection/zoom box, not hovering
            // items. Rectangle select is the same gesture as the lasso and belongs in the list.
            if (graph.graph && (graph.graph.mode === 'lasso' || graph.graph.mode === 'rectselect'
                || graph.graph.mode === 'bpx')) return;
            if (currentWorkbench && currentWorkbench.priority && currentWorkbench.mouseMoveListener) {
                return currentWorkbench.mouseMoveListener(scx, scy)
            }
            if (!md) {
                if (smenu) {
                    smenu.mouseMove(graph.pt.grid, mmx, mmy)
                    return;
                }
            }

            if (move) {
                move.x = x + diffx;
                move.y = y + diffy
            }
            for (let pl of graph.plots) {
                if (pl.inside(graph, x, y)) {
                    move = pl;
                }
            }
            if (!graph.highlight_features)
                for (let t of graph.track) {
                    for (let o of t.oligos) {
                        o.highlight__ = false
                    }
                }

            graph.highlightTrackCoords(x, y);
            let oligos = graph.getStructure(x, y);
            if (oligos && oligos.length) {
                for (let oligo of oligos) {
                    if (oligo && oligo.length > 0) {
                        for (let o of oligo) {
                            if (o.highlight != null && o.structure != null) {
                                try {
                                    current = o;
                                    o.highlight(1000, 'purple')
                                    if (o.id)
                                        graph.setMessage(o.id)
                                    if (graph.highlight)
                                        graph.highlight(o.id, -1, 'gray')
                                } catch (ecx) {

                                }
                            }
                        }

                    }
                }
            }

            for (let plot of graph.plots) {
                if (plot.grid && isPointInRectangle(graph.X(x), graph.Y(y), plot.grid.xi, plot.grid.yi, plot.grid.width, plot.grid.height)) {
                    plot.highlight();
                } else {
                    plot.unhighlight();
                }
            }

            let selectedtrackIndex = graph.getTrack(Math.floor(x), y);
            graph.mouse_message = null;      // cleared each move; re-set below when over a track
            graph.__hoverCoordStr = null;    // info-panel coord row: only shown when over a track
            if (graph.wake) graph.wake();    // force a redraw so the coord/tooltip update live

            // SNP hover/selection — run ALWAYS, not only when the cursor is over a track: a
            // lollipop stem/head can overhang past the top/bottom/end of its track, and
            // getSNPs() hit-tests each SNP's screen region (which spans the whole lollipop),
            // so the overhang stays selectable. Clear prior SNP highlights, then hit-test.
            try {
                for (let t of graph.track) { for (let s of (t.snpindels || [])) if (s) s.highlight = false; }
                let hoverSnps = graph.getSNPs(x, y);
                if (hoverSnps && hoverSnps.length) {
                    // Hover marks the SAME marker a press would select -- the one whose head
                    // is nearest -- for the same reason the press does. Highlighting every
                    // overlapping region instead lit up a column of markers and pointed at
                    // none of them, and it disagreed with what the click then did.
                    if (hoverSnps.length > 1) {
                        const __hx = graph.X(x), __hy = graph.Y(y);
                        let best = Infinity, pick = hoverSnps[0];
                        for (const cand of hoverSnps) {
                            if (!cand) continue;
                            const d = (typeof cand.headDistance === 'function')
                                ? cand.headDistance(__hx, __hy) : Infinity;
                            if (d < best) { best = d; pick = cand; }
                        }
                        hoverSnps = [pick];
                    }
                    let smsg = '';
                    for (let snp of hoverSnps) {
                        if (!snp) continue;
                        snp.highlight = true;
                        if (snp.clinsig) smsg += '[ ' + snp.id + ' ' + snp.type + '=' + snp.clinsig + (snp.clindn ? ' ' + snp.clindn : '') + ' ]  ';
                        else if (snp.clindn) smsg += '[ ' + snp.id + ' ' + snp.type + '=' + snp.clindn + ' ]  ';
                    }
                    if (smsg) graph.setMessage(smsg);
                }
            } catch (e) { }

            if (selectedtrackIndex != null && selectedtrackIndex >= 0) {
                let selectedTrack = graph.track[selectedtrackIndex]
                selectedTrack.select();
                let screencell = Math.abs(graph.screenWidth(selectedTrack.tgraph.screenWidth(1)))
                if (screencell > 5) {

                    if (selectedTrack.strand === 1) {
                        graph.setBaseIndex(Math.round(selectedTrack.tgraph.Xwc(x)) + 1)
                    } else {
                        let wc = selectedTrack.tgraph.Xwc(x)
                        graph.setBaseIndex(Math.round(selectedTrack.tgraph.xmax - wc) + 1)
                    }
                    // Sequence coordinate tooltip on the mouse: cDNA (c.) + genomic (g.).
                    try {
                        let idx = Math.round(selectedTrack.tgraph.Xwc(x));
                        if (selectedTrack.sequence) idx = Math.max(0, Math.min(idx, selectedTrack.sequence.length - 1));
                        let cmsg = 'c.' + (idx + 1);
                        if (selectedTrack.genomicAt) {
                            let gpos = selectedTrack.genomicAt(idx);
                            if (gpos != null) cmsg += '   g.' + gpos;
                        }
                        graph.mouse_message = cmsg;
                        graph.__hoverCoordStr = cmsg;   // shown in the info panel below Chem
                    } catch (e) { }
                    // (SNP hover/selection is handled unconditionally above, so it also works
                    // when the lollipop overhangs off the track.)
                }

                let annotations = selectedTrack.annotations;
                if (annotations) {
                    for (let a of annotations) {
                        if (a.inAnnotation(selectedTrack.tgraph.X(x))) {
                            if (a.description)
                                graph.setMessage(a.description)
                            else {
                                graph.setMessage(a.name)
                            }

                        }
                    }
                }

            }

            for (let track of graph.track) {
                let xw = track.tgraph.Xwc(x - track.tgraph.xi * 2);
                let yw = (track.tgraph.Ywc(y - track.tgraph.yi * 2))
                let annotations = track.getAnnotationsInRange(xw - 1, xw + 1);
                for (let str of track.annotations) {
                    str.deselect();
                }
                for (let an of annotations) {
                    // Within ANN_HIT_Y_PX screen pixels of the annotation's bar, the same test the
                    // click uses. The old test (0.05 in track units) scaled with the track height, so
                    // on a tall track an exon lit -- and its menu opened -- from well above or below it.
                    if (annHit(track, an, y))
                        an.select();
                }
            }
            for (let track of graph.track) {
                let selected_list = track.getStructure(x, y)
                if (selected_list && selected_list.length > 0) {
                    for (let selected of selected_list) {
                        if (selected.tgraph && selected.tgraph.xi) {
                            let xxww = x - selected.tgraph.xi * 2;
                            let xw = selected.tgraph.Xwc(xxww);
                            let yw = selected.tgraph.Ywc(y - 2 * selected.tgraph?.yi) + 10
                            selected.select(xw, yw)
                        }
                    }
                }
            }
        })
        function isPointInRectangle(px, py, rx, ry, width, height) {
            const withinXBounds = px >= rx && px <= (rx + width);
            const withinYBounds = py >= ry && py <= (ry + height);
            return withinXBounds && withinYBounds;
        }

        graph.addMouseUpListener(async (x, y) => {

            // Finish a vertical oligo drag: restore navigate (panning). If the oligo
            // actually moved, consume this release so no context menu opens; a plain
            // click (no movement) falls through to the normal select/menu behavior.
            if (graph.__oligoDrag) {
                const moved = graph.__oligoDrag.moved;
                graph.__oligoDrag = null;
                if (graph.graph) graph.graph.mode = 'navigate';
                if (graph.wake) graph.wake();
                if (moved) { move = null; return; }
            }

            move = null;

            // Finish a corner drag, and let the release that ended one go no further -- the
            // stamp, not a local flag, because the release may have been noticed by the window
            // listener or by another copy of this handler rather than by this one.
            if (endTrackGrip()) return;
            if (graph.__trackGripUntil && Date.now() < graph.__trackGripUntil) return;

            // The press landed in a menu (flag set on mouse-down), or a menu is
            // still open now — don't deselect anything or open a menu over it.
            if (graph.__downInMenu || graph.side_menu || (graph.menuVisible && graph.menuVisible())) {
                graph.__downInMenu = false;
                return;
            }

            // Box-zoom owns the interaction — no context menu / deselect on its release.
            if (graph.graph && graph.graph.mode === 'bpx') return;

            // Mouse-down already opened a menu (e.g. the SNP menu) for this
            // press — don't let mouse-up override it with a track/context menu.
            if (graph.__downMenuHandled) {
                graph.__downMenuHandled = false;
                return;
            }

            // A VARIANT WAS PRESSED (mouse-down selected it and built its menu). That menu used to be folded
            // into the track's context menu as one item to open -- one level down from the thing that was
            // clicked. It now opens where the click was, in the same floating style as the layer menu, and
            // the track's own menu is not opened over it. If the floating menu cannot open (mobile, an
            // empty list) the old route below is untouched.
            if (graph.__pendingSnp && graph.openFloatingMenu) {
                const pend = graph.__pendingSnp;
                const ds = graph.__downScreen || { x: graph.X(x), y: graph.Y(y) };
                let floated = false;
                try { floated = graph.openFloatingMenu(pend.snpMenu, ds.x, ds.y, pend.label); } catch (e) { floated = false; }
                if (floated) { graph.__pendingSnp = null; return; }
            }

            await showContextMenu(x, y);
            if (!graph.menuVisible()) {
                let t = graph.getTrack(x, y);
                if (t >= 0) {
                    let track = graph.track[t];
                    if (track) {
                        let xw = track.tgraph.Xwc(x - track.tgraph.xi * 2);
                        let yw = (track.tgraph.Ywc(y - track.tgraph.yi * 2))
                        let annotations = track.getAnnotationsInRange(xw - 1, xw + 1);
                        // WHAT THE HOVER LIT IS WHAT THE CLICK ACTS ON. Both use the same
                        // ANN_HIT_Y_PX band now; the hover's answer is still read (before the
                        // deselect below wipes it) so a release a pixel off a lit exon still counts.
                        const hovered = new Set((track.annotations || []).filter((a) => a && (a.highlighted || (a.isSelected && a.isSelected()))));
                        for (let str of track.annotations) {
                            str.deselect();
                        }
                        const HIT_Y_PX = ANN_HIT_Y_PX;
                        const mergedMenu = { title: "Annotations", items: [] };
                        const annHits = [];
                        for (let an of annotations) {
                            if (!an) continue;
                            if (annTooFarAbove(track, an, y)) continue;
                            if (!annHit(track, an, y) && !hovered.has(an)) continue;
                            an.select();
                            // Build the annotation's type-specific menu (e.g. an exon menu).
                            // It goes to the selection box, as before, AND opens where the click
                            // was (below), the way a variant's and an oligo's menus do: stashing
                            // it in the selection box alone meant a click on an exon showed
                            // nothing at all.
                            let annMenu = [];
                            try {
                                const mfToken = MenuFactory?.[an.type];
                                if (mfToken) {
                                    const mf = getIon(mfToken);
                                    if (mf) {
                                        const menu = mf(an, track, graph, genegraph_panel_layout, x);
                                        if (Array.isArray(menu)) annMenu = menu;
                                    }
                                }
                            } catch (e) { }
                            try { if (graph.addAnnotationToSelection) graph.addAnnotationToSelection(an, track, annMenu); } catch (e) { }
                            if (annMenu.length) annHits.push({ an: an, items: annMenu.filter(Boolean) });
                        }
                        // A CLICK ON THE PEPTIDE. Zoomed in far enough to draw the amino-acid letters, a
                        // click on one opens the menu of the exon it sits in (the letters are well
                        // above the exon bar, outside its 10 px band) with "Update ORF" at the top,
                        // which re-translates the track from its current sequence. The row's height
                        // above the baseline is recorded by track.js each frame it draws the letters
                        // (tgraph.__pepMidUpPx); when the letters are not drawn there is nothing to hit.
                        // A CLICK ON A LINEAR MOTIF. slim-motif-layer registers every
                        // interval it draws on graph.__slimIntervals with the record behind
                        // it. Guarded entirely on that registry, so nothing here can reach
                        // exon, SNP, lasso or zoom.
                        //
                        // THE TEST IS AGAINST THE RECTANGLE THAT WAS PAINTED. It used to map
                        // the interval's world y through the TRACK's tgraph, and a layer draws
                        // through its OWN -- the track's y range is -1.5..1.5 and the layer's
                        // is 0..1, so the same number came out somewhere else entirely. With
                        // dozens of motif lanes the wrongly-placed bands covered a tall stripe
                        // ABOVE the track: clicking up there in the right x range opened
                        // motifs, and clicking on the bars themselves did not. It also treated
                        // the drawn y as the bar's centre when the renderer treats it as an
                        // edge. Neither can happen against a rectangle the renderer recorded
                        // as it drew it.
                        //
                        // The fallback is the old arithmetic, now through the LAYER's tgraph:
                        // it is what a bar that has not been painted yet this frame has, and
                        // it is at least the right grid.

                        let __slimHit = null;
                        try {
                            const reg = graph.__slimIntervals;
                            if (reg && reg.length) {
                                const xPx = graph.X(track.tgraph.X(xw));
                                const yPx = graph.Y(y);
                                let best = Infinity;
                                for (const e of reg) {
                                    if (e.track !== track) continue;
                                    const px = e.iv && e.iv.__px;
                                    let d;
                                    if (px && px.h >= 0) {
                                        if (xPx < px.x || xPx > px.x + px.w) continue;
                                        // Inside the bar is distance 0; just outside it is how
                                        // far outside, so the nearest of two stacked lanes wins
                                        // rather than whichever was registered first.
                                        d = (yPx < px.y) ? (px.y - yPx)
                                            : ((yPx > px.y + px.h) ? (yPx - px.y - px.h) : 0);
                                        if (d > 3) continue;
                                    } else {
                                        if (xw < Math.min(e.x1, e.x2) || xw > Math.max(e.x1, e.x2)) continue;
                                        const ltg = (e.layer && e.layer.tgraph) || track.tgraph;
                                        d = Math.abs(graph.Y(ltg.Y(e.y)) - yPx);
                                        if (d > ((e.barPx / 2) + 3)) continue;
                                    }
                                    if (d < best) { best = d; __slimHit = e.rec; }
                                }
                            }
                        } catch (e) { __slimHit = null; }
                        if (__slimHit) {
                            try { exec('baja/bio/protein/slim-motif-panel.js', __slimHit); } catch (e) { }
                        }

                        // A CLICK ON A CONSERVED DOMAIN OR A FUNCTIONAL SITE. Same shape as the
                        // motif test above and same registry idea: cdd-domain-layer.js records
                        // every bar it draws on graph.__cddIntervals with the CDD row behind it.
                        // Both sides in SCREEN pixels, graph.Y(tg.Y(iv.y)) against graph.Y(y).
                        //
                        // A SITE WINS A TIE WITH THE DOMAIN IT SITS INSIDE. Sites are drawn in
                        // their own row below the domains and are three bases wide, so a press
                        // that is within range of both is a press aimed at the small thing: the
                        // domain is reachable anywhere along its hundred residues, the site only
                        // here. Without this the domain answers every click on its own sites.
                        //
                        // AGAINST THE PAINTED RECTANGLE, for the same reason as the motifs
                        // above: a layer has its own tgraph and its own y range, so mapping
                        // the interval's y through the TRACK's put the band somewhere the bar
                        // is not.
                        let __cddHit = null;
                        try {
                            const reg = graph.__cddIntervals;
                            if (reg && reg.length) {
                                const xPx = graph.X(track.tgraph.X(xw));
                                const yPx = graph.Y(y);
                                let best = Infinity, bestKind = '';
                                for (const e of reg) {
                                    if (e.track !== track) continue;
                                    const px = e.iv && e.iv.__px;
                                    let d;
                                    if (px && px.h >= 0) {
                                        if (xPx < px.x || xPx > px.x + px.w) continue;
                                        d = (yPx < px.y) ? (px.y - yPx)
                                            : ((yPx > px.y + px.h) ? (yPx - px.y - px.h) : 0);
                                        if (d > 3) continue;
                                    } else {
                                        if (xw < Math.min(e.x1, e.x2) || xw > Math.max(e.x1, e.x2)) continue;
                                        const ltg = (e.layer && e.layer.tgraph) || track.tgraph;
                                        d = Math.abs(graph.Y(ltg.Y(e.y)) - yPx);
                                        if (d > ((e.barPx / 2) + 3)) continue;
                                    }
                                    const beatsIt = (d < best)
                                        || (e.kind === 'site' && bestKind !== 'site' && d <= best + 6);
                                    if (beatsIt) { best = d; bestKind = e.kind; __cddHit = e.rec; }
                                }
                            }
                        } catch (e) { __cddHit = null; }
                        if (__cddHit) {
                            try { exec('baja/bio/protein/cdd-domain-panel.js', __cddHit); } catch (e) { }
                        }

                        let __pepHit = null;
                        try {
                            const tg = track.tgraph;
                            const cdsi = (track.orf && Array.isArray(track.orf.cdsi)) ? track.orf.cdsi : null;
                            // letters are only drawn once a base is several pixels wide
                            const cellPx = Math.abs(graph.X(tg.X(1)) - graph.X(tg.X(0)));
                            const basePx = graph.Y(tg.Y(0));
                            const pepPx = (typeof tg.__pepMidUpPx === 'number' && tg.__pepMidUpPx > 0) ? basePx - tg.__pepMidUpPx
                                : (typeof tg.__pepMidPx === 'number' ? tg.__pepMidPx : null);
                            if (cdsi && cdsi.length && cellPx >= 5 && pepPx != null) {
                                const topPx = (typeof tg.__pepIndexTopUpPx === 'number') ? basePx - tg.__pepIndexTopUpPx : pepPx - 18;
                                const yPx = graph.Y(y);
                                if (yPx >= topPx - 4 && yPx <= pepPx + 10) {
                                    const xi = Math.round(xw);
                                    const c = cdsi.find((e) => e && e.index === xi) || cdsi.find((e) => e && Math.abs(e.index - xw) < 1);
                                    if (c) __pepHit = c;
                                }
                            }
                        } catch (e) { __pepHit = null; }
                        // A CLICK ON A PEPTIDE LETTER DOES NOT OPEN THE EXON'S MENU. The letters
                        // are drawn well above the exon bar, outside annHit's band, and opening
                        // the exon menu from up there is the exact behaviour annHit exists to
                        // stop: it came back through this path, which annHit never sees, and it
                        // unshifted itself to the FRONT so it also became the menu's title. The
                        // residue's own menu (its header and Update ORF) is built further down
                        // from __pepHit and does not need the exon.
                        // The clicked annotations' menus, each under its own name when more than
                        // one sits under the pointer (an exon and a CDS overlapping, say).
                        const annName = (a) => '' + (a.name || a.type || 'Annotation');
                        if (annHits.length === 1) {
                            mergedMenu.items = annHits[0].items;
                        } else if (annHits.length > 1) {
                            for (const h of annHits) {
                                if (mergedMenu.items.length) mergedMenu.items.push({ type: 'separator' });
                                mergedMenu.items.push({ label: annName(h.an), header: true }, ...h.items);
                            }
                        }
                        if (__pepHit) {
                            const __aaName = { A: 'Ala', R: 'Arg', N: 'Asn', D: 'Asp', C: 'Cys', E: 'Glu', Q: 'Gln', G: 'Gly', H: 'His', I: 'Ile', L: 'Leu', K: 'Lys', M: 'Met', F: 'Phe', P: 'Pro', S: 'Ser', T: 'Thr', W: 'Trp', Y: 'Tyr', V: 'Val' };
                            const __res = (__aaName[__pepHit.aa] || __pepHit.aa || '?') + ((+__pepHit.codon_index || 0) + 1)
                                + (__pepHit.codon ? ' (' + __pepHit.codon + ')' : '');
                            // HOW LONG THE PROTEIN IS, so the row that copies it can say so
                            // before it is pressed rather than after. Read off the ORF the
                            // canvas draws from, which is the same walk the copy itself makes.
                            let __pepLen = 0;
                            try {
                                const __p0 = await exec('baja/bio/orfs/track-peptide.js', track);
                                __pepLen = (__p0 && __p0.n) || 0;
                            } catch (e) { __pepLen = 0; }
                            mergedMenu.items = [
                                { label: __res, header: true },
                                {
                                    label: 'Update ORF',
                                    click: async () => {
                                        const __before = track.orf && track.orf.sequence;
                                        try { graph.pushOntoHistory(); } catch (e) { }
                                        await exec('baja/bio/orfs/refresh-orf-after-mutation.js', track, graph, __before);
                                    }
                                },
                                // THE WHOLE PROTEIN, not the residue that was clicked. Clicking
                                // a letter is how you get to the peptide, and what you want from
                                // there is almost always the sequence to paste somewhere else.
                                // The count is in the label because it is the one thing worth
                                // checking against before pasting into a fold or a search.
                                {
                                    label: 'Copy peptide sequence'
                                        + (__pepLen ? ('  \u00b7  ' + __pepLen.toLocaleString() + ' aa') : ''),
                                    click: async () => {
                                        const say = (m) => { try { (graph.setResultMessage || graph.setMessage).call(graph, ' ' + m + ' '); } catch (e) { } };
                                        let p = null;
                                        try { p = await exec('baja/bio/orfs/track-peptide.js', track); } catch (e) { p = null; }
                                        if (!p || !p.seq) {
                                            // Named refusal. A copy that silently puts nothing
                                            // on the clipboard is found out at the paste, by
                                            // which point the reason is somewhere else.
                                            say('Nothing was copied: ' + ((p && p.why) || 'the peptide could not be read')
                                                + '.');
                                            return;
                                        }
                                        const r = await exec('baja/lib/copy-text.js', p.seq, 'peptide');
                                        if (!r || !r.ok) {
                                            say('The ' + p.n.toLocaleString() + ' aa ' + (track.name || 'track')
                                                + ' peptide could not be copied: ' + ((r && r.why) || 'the browser refused it')
                                                + '. ' + (p.note || ''));
                                            return;
                                        }
                                        say('Copied the ' + p.n.toLocaleString() + ' aa '
                                            + (track.name || 'track') + ' peptide. ' + (p.note || ''));
                                    }
                                },
                                // AND THE QUESTION THAT USUALLY FOLLOWS THE COPY. Copying the
                                // peptide is rarely the end of it: it gets pasted into UniProt
                                // to find out what the protein is and what else looks like it.
                                // That search runs at EMBL-EBI, which is where the UniProt
                                // site's own BLAST button sends it, so this is the same search
                                // without the round trip through the clipboard.
                                ...(__pepLen >= 11 ? [{
                                    label: 'BLAST against UniProt\u2026',
                                    click: async () => {
                                        try {
                                            await exec('baja/bio/protein/blast-uniprot.js', graph, track, { ask: true });
                                        } catch (e) {
                                            try { (graph.setResultMessage || graph.setMessage).call(graph,
                                                ' The BLAST could not be started: ' + (e && e.message ? e.message : e) + ' '); } catch (e2) { }
                                        }
                                    }
                                }] : []),
                                ...(mergedMenu.items.length ? [{ type: 'separator' }] : []),
                                ...mergedMenu.items
                            ];
                        }
                        const xWorld = Math.round(
                            track.tgraph.Xwc(graph.mousex - track.tgraph.xi * 2)
                        );
                        const yScreen = graph.Y(y)
                        const snp = track.getClosestSnpindel2D({
                            xWorld,
                            yScreen,
                            graph,
                            selectedTrack: track,
                            maxDistPx: 12,
                            mode: "both"
                        });
                        if (snp) {
                            snp.select();
                            // The selection window hears about it, like every other route.
                            try { if (graph.addSnpToSelection) graph.addSnpToSelection(snp, track); } catch (e) { }
                            // THE VARIANT'S OWN ITEMS, AT THE TOP LEVEL. This used to add one
                            // row carrying the variant's name that opened the snp menu, so
                            // everything about the thing that was actually clicked sat one
                            // level down.
                            const m = await exec('baja/manchester/menu/snp-menu', graph, track, snp);
                            const snpItems = (Array.isArray(m) ? m : []).filter(Boolean);
                            if (snpItems.length) {
                                mergedMenu.items = [
                                    { label: '' + (snp.name || 'Variant'), header: true },
                                    ...orderMenu(snpItems),
                                    ...(mergedMenu.items.length ? [{ type: 'separator' }] : []),
                                    // as built: re-ordering would lift every annotation's
                                    // header above all of their items
                                    ...mergedMenu.items
                                ];
                            }
                        }


                        if (mergedMenu && mergedMenu.items && mergedMenu.items.length) {
                            const __title = (snp && snp.name) ? ('' + snp.name)
                                : (__pepHit ? ('Residue ' + ((+__pepHit.codon_index || 0) + 1))
                                    : (annHits.length === 1 ? annName(annHits[0].an) : (snp ? 'Variant' : 'Annotations')));
                            // At the pointer, like the variant and oligo menus; the side panel
                            // only where a floating menu cannot open (mobile).
                            const ds = graph.__downScreen || { x: graph.X(x), y: graph.Y(y) };
                            let floated = false;
                            try { floated = !!(graph.openFloatingMenu && graph.openFloatingMenu(mergedMenu.items, ds.x, ds.y, __title)); } catch (e) { floated = false; }
                            if (!floated) graph.showSideMenu(mergedMenu.items, x, y, __title + ' ▸');
                        }
                    }
                }
            }

        })

        // Builds and displays the context menu. This used to live in the
        // mouse-down listener; it now runs on mouse-up so a press+drag no
        // longer pops a menu. Drag/resize initiation stays in mouse-down below.
        let showContextMenu = async (x, y) => {

            // Pressing on a plot handle/tab is handled on mouse-down (resize/move).
            // Here we only need to suppress the context menu in those cases.
            for (let pl of graph.plots) {
                const activeTab = pl.inside(graph, x, y);
                if (pl.inResize(graph.X(x), graph.Y(y))) {
                    return;
                } else
                    if (activeTab) {
                        return;
                    }
            }
            move = null;
            if (current && current.highlight__) {

            }
            let oligos = graph.getStructure(x, y);
            if (oligos && oligos.length) {
                for (let oligo of oligos) {
                    if (oligo && oligo.length > 0) {
                        for (let o of oligo) {
                            if (o.highlight != null && o.structure != null) {
                                try {
                                    current = o;
                                    o.highlight(1000, 'magenta')
                                    // Oligo menu moved to the selection window — add the
                                    // oligo to the selection box instead of popping its
                                    // per-oligo (ASO) menu here.
                                    try {
                                        const otrack = (graph.track || []).find(t => t.oligos && t.oligos.indexOf(o) >= 0);
                                        if (graph.addOligoToSelection) graph.addOligoToSelection(o, otrack);
                                    } catch (e) { }
                                    // ...and ITS menu (the per-oligo / amplicon one, still reachable from the selection
                                    // window) opens where the click was, floating. The script builds its list and
                                    // calls showSideMenu, which an armed floating session (gene.js) turns into this
                                    // menu -- so the script needs no change, and neither do its submenus. Not awaited:
                                    // it does a server check before it has a menu to show.
                                    try {
                                        const __ds = graph.__downScreen;
                                        if (__ds && graph.armFloatingMenu && graph.armFloatingMenu(__ds.x, __ds.y, '' + (o.name || o.id || (o.type === 'amplicon' ? 'Amplicon' : 'Oligo')))) {
                                            Promise.resolve(exec('baja/manchester/menu/menu-for-single-aso.js', graph, o, genegraph_panel_layout))
                                                .catch((e) => { try { graph.__floatAt = null; } catch (e2) { } console.warn('[oligo menu]', e); });
                                        }
                                    } catch (e) { }
                                    md = false;
                                    return;

                                } catch (ecx) {
                                }
                            }
                        }

                    }
                }
            }

            // --- Shapes (free drawings held in graph.shapes) ---
            // getStructure(x, y) already hit-tests graph.shapes via sh.isIn and
            // returns matching shapes alongside oligos (oligos come back as arrays,
            // shapes as individual objects). Open a context menu for any shape under
            // the cursor. This is an initial context menu, so it opens immediately;
            // its own sub-menus use the deferred helper like everywhere else.
            {
                const hitShapes = (graph.getStructure(x, y) || [])
                    .filter(g => g && !Array.isArray(g) && typeof g.isIn === 'function');

                if (hitShapes.length > 0) {
                    const COLORS = ['red', 'blue', 'green', 'orange', 'purple', 'black', 'gray', 'white'];
                    const shapeMenu = [];

                    for (const sh of hitShapes) {
                        const title = sh.name || sh.type || 'Shape';

                        shapeMenu.push({
                            label: (hitShapes.length > 1 ? `Edit text: ${title}` : 'Edit text'),
                            click: async () => {
                                graph.currentShape = sh;
                                const res = await prompt('Comment', ['Comment'], { Comment: sh.comment || '' }, 500, 300);
                                if (res && res.Comment != null) sh.comment = res.Comment;
                                graph.showSideMenu(null);
                            }
                        });

                        shapeMenu.push({
                            label: (hitShapes.length > 1 ? `Color: ${title}` : 'Color'),
                            click: () => {
                                const colorSub = COLORS.map(c => ({
                                    label: c,
                                    click: () => {
                                        if (typeof sh.setColor === 'function') sh.setColor(c);
                                        else sh.color = c;
                                        graph.showSideMenu(null);
                                    }
                                }));
                                showSideMenuDelayed(colorSub);
                            }
                        });

                        shapeMenu.push({
                            label: (hitShapes.length > 1 ? `Delete: ${title}` : 'Delete'),
                            click: async () => {
                                let confirm = await exec('baja/lib/confirm.js', 'Delete this shape?', async () => {
                                    graph.currentShape = null;
                                    graph.removeShape(sh);
                                    graph.showSideMenu(null);
                                });
                                showModal(confirm);
                            }
                        });

                        if (hitShapes.length > 1) shapeMenu.push({ type: 'separator' });
                    }

                    // THE ITEMS, WHERE THE SHAPE IS. showSideMenu collapses to an orange
                    // chip in the top-left corner, so pressing a label down on the canvas
                    // put its menu as far from it as the window allows, behind a second
                    // click on a pill that does not say what it is for. The variant menu
                    // and the selected-sequence menu both moved to the floating menu for
                    // this reason; this was the last one still going to the corner.
                    const __sm = orderMenu(shapeMenu);
                    const __title = (hitShapes.length === 1
                        ? (hitShapes[0].name || (hitShapes[0].type === 'RectangleText'
                            ? 'Text label' : hitShapes[0].type) || 'Shape')
                        : (hitShapes.length + ' shapes'));
                    let __floated = false;
                    try {
                        if (graph.openFloatingMenu) {
                            const ds = graph.__downScreen || { x: graph.X(x), y: graph.Y(y) };
                            __floated = graph.openFloatingMenu(__sm, ds.x, ds.y, __title);
                        }
                    } catch (e) { __floated = false; }
                    // The corner is still the fallback: on a phone the full-screen list is
                    // where a thumb wants it, and a floating menu that could not open is
                    // worse than one in the wrong place.
                    if (!__floated) graph.showSideMenu(__sm, x, y, __title + ' \u25b8');
                    return;
                }
            }

            let t = graph.getTrack(x, y);
            if (t >= 0) {
                let track = graph.track[t];
                if (track) {

                    // Preserve the sequence the user just highlighted on THIS
                    // track. deselectAllTracks() clears markstart/markend on every
                    // track (to -1), which would drop the drag selection on mouse
                    // up before the code below can use it. Snapshot and restore.
                    const _preMarkStart = track.markstart;
                    const _preMarkEnd = track.markend;

                    // if (!graph.currentShape)
                    //     graph.deselectAllTracks();

                    track.markstart = _preMarkStart;
                    track.markend = _preMarkEnd;


                    if (track.getHighlightedSequence && track.getHighlightedSequence() != null && track.getHighlightedSequence().length > 0) {




                        let xw = track.tgraph.Xwc(x - track.tgraph.xi * 2);
                        const selectedTrack = track;

                        if (xw >= track.markstart && xw <= track.markend) {
                            md = false;

                            let ml = [
                                {
                                    'label': 'Edit sequence', click: (async () => {
                                        setTimeout(async () => {
                                            graph.setMouseMode('none')
                                            for (let selectedTrack of graph.track) {
                                                if (selectedTrack && selectedTrack.markend > selectedTrack.markstart) {
                                                    exec('baja/manchester/menu/edit-track-sequence-panel.js', selectedTrack, graph, genegraph_panel_layout)
                                                } si
                                            }
                                        }, 100)

                                    })
                                },
                                {
                                    'label': 'Deselect', click: (async () => {
                                        setTimeout(async () => {
                                            graph.setMouseMode('none')
                                            for (let selectedTrack of graph.track) {
                                                selectedTrack.deselect();
                                            }
                                        }, 100)

                                    })
                                },
                                {
                                    'label': 'Sequence Details', click: (async () => {
                                        setTimeout(async () => {
                                            graph.setMouseMode('none')
                                            for (let selectedTrack of graph.track) {
                                                if (selectedTrack && selectedTrack.markend > selectedTrack.markstart) {
                                                    exec('baja/manchester/menu/show-selected-sequence-details.js', selectedTrack, graph, genegraph_panel_layout)
                                                }
                                            }
                                        }, 100)

                                    })
                                },

                                {
                                    'label': 'Run Models', click: (async () => {
                                        setTimeout(async () => {
                                            graph.setMouseMode('none')
                                            const models = [
                                                {
                                                    label: 'Phylon',
                                                    click: async (xwc, ywc) => {
                                                        if (!selectedTrack) {
                                                            graph.setMessage(" No track selected ");
                                                            return;
                                                        }
                                                        graph.showSideMenu(null)
                                                        graph.setMessage(" Running Phylon ")
                                                        graph.setMouseMode("msg: Running Phylon on selected... ")
                                                        for (let selectedTrack of graph.track) {
                                                            if (selectedTrack && selectedTrack.markend > selectedTrack.markstart) {
                                                                graph.setMessageCenter(`Running  ${selectedTrack.markstart} - ${selectedTrack.markend} `)
                                                                let r = await exec('py/splicing/cryptic-exon-finder.py', selectedTrack.getSequenceRange(selectedTrack.markstart, selectedTrack.markend),
                                                                    selectedTrack.chr, selectedTrack.markstart, selectedTrack.markend, selectedTrack.strand)
                                                                if (r && r.status === "file_downloading") {
                                                                    infoPrompt("Model building; this only needs to happen once but may take several minutes")
                                                                    return;
                                                                }
                                                                let cryptic_exons = await exec('baja/bio/splicing/cryptic-exons')
                                                                let g = cryptic_exons.generateCrypticExons(r, { xiAnchor: selectedTrack.markstart })
                                                                for (let cry of g) {
                                                                    selectedTrack.add(cry)
                                                                }
                                                                if (g) {
                                                                    graph.setMessage('Phylon complete. Hits: ' + g.length)
                                                                    graph.setMessage('Phylon complete. Hits: ' + g.length)
                                                                }
                                                            }
                                                        }
                                                        graph.setMouseMode("none")

                                                    }
                                                    ,
                                                    move: () => {
                                                        log('')
                                                    }
                                                },
                                                {
                                                    label: 'Secondary structure',
                                                    click: async (xwc, ywc) => {
                                                        if (!selectedTrack) {
                                                            infoPrompt(" No track selected ");
                                                            return;
                                                        }

                                                        if (selectedTrack != null) {
                                                            let sequence = selectedTrack.getHighlightedSequence();
                                                            if (sequence.length > 7000) {
                                                                infoPrompt(" Sequence is too long for the prediction tool (>7kb)")
                                                                return;
                                                            }

                                                            let lb = null;
                                                            let engineMonitor = new EngineMonitor((msg) => {
                                                                lb.setHTML(msg)
                                                            });
                                                            CurrentLayout.setComponent('buttonMenuPanel', {
                                                                wid: 'html',
                                                                refCallback: createIon((p) => {
                                                                    lb = p
                                                                }),
                                                                data: '<font color="blue"> Generating secondary structure.... </font>'
                                                            });

                                                            let t = await selectedTrack.createSecondaryStructure(selectedTrack.markstart, selectedTrack.getHighlightedSequence(), selectedTrack.name, engineMonitor)
                                                            t.anchorX = selectedTrack.markstart;
                                                            t.xindex_start = selectedTrack.markstart;
                                                            t.tgraph.yi = selectedTrack.tgraph.yi
                                                            t.anchorY = selectedTrack.tgraph.yi;
                                                            setTimeout(async () => {

                                                                graph.setCenterMessage(" Secondary structure is complete ")

                                                            }, 10000)
                                                        } else {
                                                            infoPrompt(" You need to highlight a sequence on a track first.")

                                                        }

                                                    }
                                                    ,
                                                    move: () => {
                                                        log('')
                                                    }
                                                },

                                            ]
                                            showSideMenuDelayed(models)

                                        }, 100)

                                    })
                                }

                                ,
                                {
                                    'label': 'Design by rules (tile & score)', click: (async () => {
                                        // Tile + score oligos by the selected chemistry's rules across the CURRENT
                                        // selection (tile-oligos-design.js requires and restricts to the marked region).
                                        const __runDesignRules = () => { exec('baja/manchester/menu/tile-oligos-design.js', graph, genegraph_panel_layout); };
                                        if (!graph.props.selected_chemistry) {
                                            graph.setMessage('Select a chemistry to design with...');
                                            exec('manchester/choose-chemistry.js', graph, genegraph_panel_layout, () => { __runDesignRules(); });
                                            return;
                                        }
                                        __runDesignRules();
                                    }),
                                    move: () => { log('') }
                                },
                                {
                                    'label': 'Design Assay', click: (async () => {
                                        // The two primer methods:
                                        //  - primer3: the primer3 python package (generate-ppsets.py),
                                        //    designed primers placed on the track (apply-primer3.js).
                                        //  - djPrimer: primer3 design ranked by the assay-success model.
                                        // Hoisted out of the Primer-probes item so that item can be a
                                        // nested LIBRARY level rather than a click that opens a menu.
                                        const runPrimer3 = async () => {
                                            graph.pushOntoHistory();
                                            graph.clearMouseListeners();
                                            for (let selectedTrack of graph.track) {
                                                if (selectedTrack && selectedTrack.markend > selectedTrack.markstart) {
                                                    let sequence = selectedTrack.getSequenceRange(selectedTrack.markstart, selectedTrack.markend);
                                                    graph.setMessage(' Generating primers (primer3)... ');
                                                    let em = new EngineMonitor((msg) => { try { graph.setMessage(msg); } catch (e) { } });
                                                    let r = await exec('/py/ppsets/generate-ppsets.py', em, '' + sequence, '', 1);
                                                    await exec('baja/manchester/ppsets/apply-primer3.js', r, selectedTrack.markstart - selectedTrack.xi, selectedTrack, graph);
                                                    if (graph.wake) graph.wake();
                                                }
                                            }
                                            // Primers placed — return to mouse-over-highlight + navigate mode.
                                            graph.setMouseMode('navigate');
                                            try { graph.clearMouseListeners(); exec('baja/manchester/menu/mouse-over-highlight.js', graph, genegraph_panel_layout); } catch (e) { }
                                        };
                                        const runDjprimer = async () => {
                                            graph.pushOntoHistory();
                                            graph.clearMouseListeners();
                                            for (let selectedTrack of graph.track) {
                                                if (selectedTrack && selectedTrack.markend > selectedTrack.markstart) {
                                                    let sequence = selectedTrack.getSequenceRange(selectedTrack.markstart, selectedTrack.markend);
                                                    const gene = selectedTrack.geneID || selectedTrack.name || '';
                                                    const opts = JSON.stringify({ scorer: 'djprimer', gene: '' + gene });
                                                    // Live progress: the python reports its way through hundreds of
                                                    // primer3 windows, and without an EngineMonitor none of it was
                                                    // collected -- the badge never changed and the run looked hung.
                                                    // The trailing ellipsis is what keeps the shell's spinner up.
                                                    const __em = new EngineMonitor((m) => {
                                                        try {
                                                            const b = ('' + (m == null ? '' : m)).replace(/[.\u2026\s]+$/, '');
                                                            graph.setMessage(' Primer-probe design · ' + ((selectedTrack && selectedTrack.name) || 'track')
                                                                + (b ? ' · ' + b : '') + '… ');
                                                        } catch (e) { }
                                                    });
                                                    graph.setMessage(' Primer-probe design · ' + ((selectedTrack && selectedTrack.name) || 'track') + ' · starting… ');
                                                    let r = await exec('py/ppsets/models/find-primer-amplicons.py', __em, '' + sequence, '', '', opts);
                                                    selectedTrack.ampliconResults = r;
                                                    await exec('baja/manchester/ppsets/apply-djprimer.js', r, selectedTrack.markstart - selectedTrack.xi, selectedTrack, graph);
                                                    if (graph.wake) graph.wake();
                                                }
                                            }
                                            // Primers placed — return to mouse-over-highlight + navigate mode.
                                            graph.setMouseMode('navigate');
                                            try { graph.clearMouseListeners(); exec('baja/manchester/menu/mouse-over-highlight.js', graph, genegraph_panel_layout); } catch (e) { }
                                        };
                                        const lll = [
                                            {
                                                'label': 'Primer-probes',
                                                books: () => [
                                                    { label: 'primer3', click: () => runPrimer3() },
                                                    { label: 'djPrimer (assay success)', click: () => runDjprimer() }
                                                ].map((it) => {
                                                    const a = DESIGN_ABOUT[it.label] || {};
                                                    return { title: it.label, badge: a.badge || 'Strategy', blurb: a.blurb || '', open: it.click };
                                                })
                                            }, {
                                                'label': 'Exon-exon Primer-probes', click: (async () => {
                                                    graph.pushOntoHistory();
                                                    graph.clearMouseListeners();
                                                    for (let selectedTrack of graph.track) {
                                                        if (selectedTrack && selectedTrack.markend > selectedTrack.markstart) {
                                                            const p = 'py/ppsets/models/find-primer-amplicons-exon-exon.py'
                                                            let r = await exec(p, selectedTrack)
                                                            selectedTrack.ampliconResults = r;
                                                            showModal({
                                                                wid: 'json',
                                                                data: JSON.stringify(r)
                                                            })

                                                        }
                                                    }
                                                })
                                            }]
                                        await showDesignLibrary('Design Assay',
                                            'Primer and probe design over the selected sequence', lll, DESIGN_ABOUT);
                                    })
                                },
                                {
                                    'label': 'Design Tx', click: (async () => {
                                        const lll = [
                                            {

                                                'label': 'Tile across selected sequence...', click: (async () => {
                                                    if (!graph.props.selected_chemistry) {
                                                        infoPrompt(" Please select a chemistry.")
                                                        return;
                                                    }
                                                    graph.pushOntoHistory()
                                                    setTimeout(async () => {

                                                        // If no sequence is selected yet, enter sequence-selection mode.
                                                        if (!graph.track.some((t) => t.markend > t.markstart)) {
                                                            exec('baja/manchester/menu/sequence.js', graph, genegraph_panel_layout, true)
                                                            return;
                                                        }
                                                        // A sequence is already selected: prompt with the compound menu
                                                        // options for each selected sequence.
                                                        for (let track of graph.track) {
                                                            if (track.markend > track.markstart) {
                                                                let currentSequence = track.getHighlightedSequence();
                                                                if (graph.props.selected_chemistry === undefined) {
                                                                    graph.setMessage(" No chemistry selected ")
                                                                    return;
                                                                }
                                                                if (currentSequence != null && currentSequence.length > 0) {

                                                                    let menuList = await exec('baja/manchester/menu/compound-menu-list.js', track, graph, genegraph_panel_layout)
                                                                    await showWindowMenuDelayed(menuList, 10, 10, 200);
                                                                }
                                                            }
                                                        }
                                                        // Reset the mouse to normal hover behavior.
                                                        try { graph.clearMouseListeners(); exec('baja/manchester/menu/mouse-over-highlight.js', graph, genegraph_panel_layout); } catch (e) { }

                                                    }, 100)
                                                })

                                            },
                                            {

                                                'label': 'Tile on secondary structure', click: (async () => {

                                                    if (!graph.props.selected_chemistry) {
                                                        infoPrompt(" Please select a chemistry... [Tools][Chemistry]")
                                                        return;
                                                    }
                                                    graph.pushOntoHistory()
                                                    graph.clearMouseListeners();

                                                    graph.addMouseUpListener(async (x, y) => {

                                                        let trackIndex = graph.getTrack(x, y);
                                                        if (trackIndex >= 0) {
                                                            selectedTrack = graph.track[trackIndex]
                                                            if (selectedTrack) {
                                                                selectedTrack.select();

                                                                selectedTrack.markstart = selectedTrack.tgraph.xmin;
                                                                selectedTrack.markend = selectedTrack.tgraph.xmax;
                                                            }
                                                        }
                                                        if (!graph.props.selected_chemistry) {
                                                            infoPrompt(" Please select a chemistry... [Tools][Chemistry]")
                                                            return;
                                                        }
                                                        let Biopolymer = await exec('baja/chem/biopolymer.js')
                                                        let progressBar;
                                                        let w = {
                                                            wid: 'progress',
                                                            componentRef: 'progressBar',
                                                            data: {
                                                                'progress': 10,
                                                                'progressBar': createIonFunction((progessBar) => {
                                                                    progressBar = progessBar;
                                                                })
                                                            }
                                                        }
                                                        let selseq = []
                                                        for (let selectedTrack of graph.track) {
                                                            let selected_sequence = selectedTrack.getHighlightedSequence();
                                                            if (selected_sequence != null && selected_sequence.length > 0) {
                                                                selseq.push(selected_sequence);
                                                            }
                                                        }
                                                        if (selseq.length <= 0) {
                                                            console.log('debubg');
                                                            graph.setMessage(" Select a sequence on a track first.")
                                                            await exec('baja/manchester/menu/sequence.js', graph, genegraph_panel_layout, false)
                                                            infoPrompt("Please select a sequence on a track first")
                                                            return;
                                                        }

                                                        let threshold = 0.70
                                                        let va = await prompt("Threshold", ["Threshold"], { "Threshold": threshold }, 300, 300)
                                                        let m = va['Threshold']
                                                        if (m === null) {
                                                            threshold = 0.75
                                                        } else {
                                                            threshold = parseFloat(m);
                                                        }

                                                        for (let selectedTrack of graph.track) {

                                                            let sequence = selectedTrack.getHighlightedSequence();
                                                            let xi = selectedTrack.markstart - selectedTrack.tgraph.xi

                                                            let seqLength = selectedTrack.sequence.length;
                                                            let seq = selectedTrack.getHighlightedSequence();
                                                            let seqName = selectedTrack.name;
                                                            let selectedTrackstrand = selectedTrack.strand;
                                                            let tgraph = selectedTrack.tgraph;
                                                            if (sequence != null && sequence.length > 0) {

                                                                let engineMonitor = new EngineMonitor((msg) => {

                                                                })
                                                                let t = await selectedTrack.createSecondaryStructure(xi, sequence, selectedTrack.name, engineMonitor)
                                                                t.anchorX = selectedTrack.markstart;
                                                                t.xindex_start = selectedTrack.markstart;
                                                                t.tgraph.yi = selectedTrack.tgraph.yi
                                                                t.anchorY = selectedTrack.tgraph.yi;

                                                                setTimeout(async () => {
                                                                    let chemistryObject = graph.props.selected_chemistry;
                                                                    let base_count = Biopolymer.countBases(chemistryObject);
                                                                    CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                                                                    CurrentLayout.setComponent('buttonMenuPanel', w);
                                                                    let engineMonitor = new EngineMonitor((msg) => {
                                                                    });
                                                                    engineMonitor.addProgressListener(async (v) => {
                                                                        progressBar(v);
                                                                    })

                                                                    function pause(milliseconds) {
                                                                        return new Promise(resolve => setTimeout(resolve, milliseconds));
                                                                    }

                                                                    let r = await exec('py/baja/secondary-structure/energy-window.py', engineMonitor, seq, base_count, threshold);

                                                                    for (let oligo of r['results']) {
                                                                        let bioObject = {
                                                                            'targetSequence': oligo.seq,
                                                                            'trackName': seqName,
                                                                            'startIndex': (selectedTrack.markstart + oligo.pos),
                                                                            'y': (tgraph.ymin),
                                                                            'endIndex': selectedTrack.markstart + oligo.pos + oligo.seq.length,
                                                                            'strand': selectedTrackstrand,
                                                                        }
                                                                        let anno = await Biopolymer.generateCompound(chemistryObject, bioObject)
                                                                        selectedTrack.addOligo(anno)
                                                                        await pause(50);

                                                                    }

                                                                    let w2 = {
                                                                        wid: 'html',
                                                                        data: ` <b> secondary structure opt complete </b>`
                                                                    }

                                                                    CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                                                                    CurrentLayout.setComponent('buttonMenuPanel', w2);
                                                                    setTimeout(() => {

                                                                        exec('baja/manchester/menu/compound-editor.js', graph, genegraph_panel_layout)

                                                                    }, 1000)

                                                                }, 1000)
                                                            }
                                                        }
                                                    })
                                                })
                                            }]
                                        await showDesignLibrary('Design Tx',
                                            'Pick a tiling strategy for the selected sequence', lll, DESIGN_ABOUT);

                                    })
                                }

                            ]

                            // Oligo and amplicon options are no longer shown from hover —
                            // they are attached, grouped by object type, in the selection
                            // window (selection box → Oligos / Amplicons).

                            let annotations_menu = [{
                                'label': 'Annotations', click: (async () => {
                                    setTimeout(async () => {
                                        graph.setMouseMode('none')
                                        let ml = [
                                            {
                                                label: 'Add...',
                                                click: async (scx, scy) => {

                                                    const golist = [
                                                        {
                                                            label: 'Exon',
                                                            click: async (scx, scy) => {
                                                            },
                                                        },
                                                        {
                                                            label: 'Pseudoexon',
                                                            click: async (scx, scy) => {

                                                                setTimeout(async () => {

                                                                    let userInput = await prompt(
                                                                        "Range",
                                                                        ["Range", "Name"],
                                                                        { "Range": "" },
                                                                        600,
                                                                        400
                                                                    );

                                                                    function parseRange(raw) {
                                                                        if (raw == null) throw new Error("Range is required.");
                                                                        let s = String(raw).trim();
                                                                        if (!s) throw new Error("Range is empty.");

                                                                        s = s
                                                                            .replace(/\u2012|\u2013|\u2014|\u2015/g, "-")
                                                                            .replace(/→|⟶|➝|➔|➡/g, "->");

                                                                        if (s.includes(":")) s = s.split(":").pop().trim();

                                                                        s = s.replace(/,/g, "");

                                                                        const delimRegex = /\s*(?:\.\.|-+|:|~|->|=>|→|\bto\b|\bthrough\b|\bthru\b)\s*/i;

                                                                        const parts = s.split(delimRegex).map(x => x.trim()).filter(Boolean);

                                                                        if (parts.length !== 2) {
                                                                            throw new Error(
                                                                                `Could not parse range "${raw}". Examples: "12-34", "12..34", "12 to 34", "chr1:12-34".`
                                                                            );
                                                                        }

                                                                        const start = Number(parts[0]);
                                                                        const end = Number(parts[1]);

                                                                        if (!Number.isFinite(start) || !Number.isFinite(end)) {
                                                                            throw new Error(`Range must contain two numbers. Got: "${parts[0]}", "${parts[1]}".`);
                                                                        }

                                                                        const startIndex = Math.min(start, end);
                                                                        const endIndex = Math.max(start, end);

                                                                        return { startIndex, endIndex };
                                                                    }

                                                                    const { startIndex, endIndex } = parseRange(userInput["Range"]);

                                                                    selectedTrack.add(new Annotation("Exon", "Pseudoexon", startIndex, endIndex));

                                                                }, 1000)

                                                            },
                                                        },

                                                    ]
                                                    showSideMenuDelayed(golist);

                                                },
                                            },
                                            {
                                                label: 'Edit',
                                                click: async (scx, scy) => {

                                                    let annotations = selectedTrack.getAnnotationsInRange(
                                                        selectedTrack.markstart,
                                                        selectedTrack.markend
                                                    )

                                                    const mml = await exec('baja/manchester/menu/annotations-type-menu', graph, genegraph_panel_layout, annotations, selectedTrack)
                                                    showSideMenuDelayed(mml)

                                                },
                                            }

                                        ]

                                        if (selectedTrack.snpindels && selectedTrack.snpindels.length > 0)
                                            ml = ml.concat(getSNPMenuItems(selectedTrack, graph))

                                        let selectedtrackIndex = graph.getTrack(Math.floor(x), y);
                                        if (selectedtrackIndex != null && selectedtrackIndex >= 0) {
                                            let selectedTrack = graph.track[selectedtrackIndex]
                                            if (!selectedTrack.markstart || !selectedTrack.markend || selectedTrack.markstart < 0 || selectedTrack.markend < 0) {
                                                selectedTrack.markstart = selectedTrack.tgraph.xmin;
                                                selectedTrack.markend = selectedTrack.tgraph.xmax;
                                            }

                                            if (selectedTrack && selectedTrack.markend > selectedTrack.markstart) {
                                                for (let selectedTrack of graph.track) {
                                                    let annotations = selectedTrack.getAnnotationsInRange(
                                                        selectedTrack.markstart,
                                                        selectedTrack.markend
                                                    )
                                                    if (annotations && annotations.length > 0) {
                                                        let mml = [
                                                            {
                                                                label: 'Edit type',
                                                                click: () => {

                                                                    let ch = []

                                                                    for (let type of types) {
                                                                        ch.push({
                                                                            label: type,
                                                                            click: () => {

                                                                                const annotationsOfType = annotations.filter(a => a?.type === type)

                                                                                showSideMenuDelayed([
                                                                                    {
                                                                                        label: 'View',
                                                                                        click: () => {
                                                                                            if (selectedTrack.setSelectedAnnotations) {
                                                                                                selectedTrack.setSelectedAnnotations(annotationsOfType)
                                                                                            }
                                                                                        }
                                                                                    },
                                                                                    {
                                                                                        label: 'Copy',
                                                                                        click: async () => {
                                                                                            const json = JSON.stringify(annotationsOfType, null, 2)
                                                                                            if (navigator.clipboard?.writeText) {
                                                                                                await navigator.clipboard.writeText(json)
                                                                                            }
                                                                                        }
                                                                                    },
                                                                                    {
                                                                                        label: 'Remove',
                                                                                        click: () => {
                                                                                            if (selectedTrack.removeAnnotations) {
                                                                                                selectedTrack.removeAnnotations(annotationsOfType)
                                                                                            } else if (selectedTrack.removeAnnotation) {
                                                                                                for (const a of annotationsOfType) {
                                                                                                    selectedTrack.removeAnnotation(a)
                                                                                                }
                                                                                            }
                                                                                            graph.render?.()
                                                                                        }
                                                                                    }
                                                                                ])
                                                                            }
                                                                        })
                                                                    }
                                                                    showSideMenuDelayed(ch)

                                                                }
                                                            },
                                                        ]
                                                        showSideMenuDelayed(mml)

                                                        if (graph.track && graph.track.length === 1) {

                                                            const mml = []
                                                            const selTrack = graph.track[0]
                                                            mml.push({
                                                                label: selTrack.showLayers ? 'Hide Data Layers' : 'Show Data Layers',
                                                                click: async () => {
                                                                    selTrack.showLayers = !selTrack.showLayers
                                                                }
                                                            })

                                                            for (let dl of selTrack.track_layers) {
                                                                mml.push({
                                                                    label: dl.name,
                                                                    click: async () => {
                                                                        let mmml = []
                                                                        mmml.push({
                                                                            label: 'Edit',
                                                                            click: async () => {

                                                                            }
                                                                        })
                                                                        mmml.push({
                                                                            label: 'Delete',
                                                                            click: async () => {

                                                                                const idx = selTrack.track_layers.indexOf(dl)
                                                                                if (idx !== -1) {
                                                                                    selTrack.track_layers.splice(idx, 1)
                                                                                }
                                                                                graph.showSideMenu(null)

                                                                            }
                                                                        })
                                                                        showSideMenuDelayed(mmml)
                                                                    }
                                                                })
                                                            }

                                                            ml.push({
                                                                label: 'Data Layers',
                                                                click: () => {
                                                                    showSideMenuDelayed(mml)
                                                                }
                                                            })
                                                        }

                                                    }
                                                }
                                                showSideMenuDelayed(ml)

                                            }
                                        }
                                    }, 100)

                                })
                            }]

                            // Annotation options moved to the selection window as their
                            // own object type (selection box → Annotations).
                            graph.showSideMenu(mergePendingSnp(ml), x, y, ((selectedTrack && selectedTrack.name) || 'Track') + ' ▸')
                            return;
                        }
                    } else {
                        let selected = track.getStructure(x, y)

                    }
                }
            } else {
            }
            // SNP selection + snp-menu was moved to the mouse-down listener.

            for (let plot of graph.plots) {
                if (plot.grid && isPointInRectangle(graph.X(x), graph.Y(y), plot.grid.xi, plot.grid.yi, plot.grid.width, plot.grid.height) && plot._highlight && plot.inResize(graph.X(x), graph.Y(y))) {
                    let menuList = [];
                    menuList.push(
                        {
                            label: 'Resize',
                            click: async (scx, scy) => {
                                resize(plot);
                            },
                            move: () => {
                            }
                        });
                    menuList.push(
                        {
                            label: 'Move',
                            click: async (scx, scy) => {
                                graph.setMouseMode("menu")
                                moveit(plot)
                            },
                            move: () => {
                            }
                        });
                    menuList.push(
                        {
                            label: 'Color selected',
                            click: async (scx, scy) => {

                                let selectedPoints = plot.getSelected()

                            },
                            move: () => {
                            }
                        });

                    menuList.push(
                        {
                            label: 'Label',
                            click: async (scx, scy) => {

                                exec('baja/manchester/menu/label-plot-points-by-regular-expression.js', plot)

                            },
                            move: () => {
                            }
                        });

                    menuList.push(
                        {
                            label: 'Hide unhighlighted pts',
                            click: async (scx, scy) => {

                                plot.hideUnhighlighted();
                                graph.setMouseMode('navigate')

                            },
                            move: () => {
                            }
                        });

                    menuList.push(
                        {
                            label: 'Show all pts',
                            click: async (scx, scy) => {

                                plot.showUnhighlighted();
                                graph.setMouseMode('navigate')

                            },
                            move: () => {
                            }
                        });
                    menuList.push(
                        {
                            label: 'Add track layer',
                            click: async (scx, scy) => {
                                graph.setMouseMode('menu')

                                let menuList = [

                                ]
                                for (let t of graph.track) {
                                    menuList.push({
                                        label: `${t.name}`,
                                        click: async () => {

                                            await exec('baja/manchester/menu/cluster-objects-on-tracklayers-plot-panel.js', graph, graph.genegraph_panel_layout, plot, t)
                                        }
                                    })

                                }
                                showWindowMenuDelayed(menuList, 10, 10, 200);
                            },
                            move: () => {
                            }
                        });
                    menuList.push(
                        {
                            label: 'Lasso pts',
                            click: async (scx, scy) => {
                                graph.setMouseMode('menu')
                                await exec('baja/bio/annotation-layer-plot-lasso.js', plot, graph, genegraph_panel_layout)
                            },
                            move: () => {
                            }
                        });

                    menuList.push(
                        {
                            label: 'Delete',
                            click: async (scx, scy) => {
                                graph.setMessage(" Are you sure you want to remove this? ")

                                let confirm = await exec('baja/lib/confirm.js', 'Are you sure you want to delete this?', async () => {
                                    console.log('debubg');

                                    const index = graph.plots.indexOf(plot);
                                    if (index !== -1) {
                                        graph.plots.splice(index, 1);
                                    }

                                    graph.setMouseMode('navigate')

                                })
                                showModal(confirm)

                            },
                            move: () => {
                            }
                        });

                    graph.showMenu(menuList, x, y)

                }

            }
            let selectedtrackIndex = graph.getTrack(Math.floor(x), y);
            // THE NAME TAB IS THE TRACK. It is drawn above the track's box, so getTrack()
            // -- which tests the box -- returns nothing for a press on it, and the whole
            // menu below was unreachable from the one piece of the track that is labelled
            // with its name. tabMenuAt was set on the press and also tells the end of this
            // block to open the menu in place rather than park it in the selection box.
            if ((selectedtrackIndex == null || selectedtrackIndex < 0) && tabMenuAt) {
                const __tab = trackFurnitureAt('__nameTab', tabMenuAt.x, tabMenuAt.y);
                if (__tab) selectedtrackIndex = __tab.index; else tabMenuAt = null;
            } else if (selectedtrackIndex != null && selectedtrackIndex >= 0 && tabMenuAt) {
                // The press was on a tab that overlaps its own track's box; still a tab press.
                const __tab = trackFurnitureAt('__nameTab', tabMenuAt.x, tabMenuAt.y);
                if (!__tab || __tab.index !== selectedtrackIndex) tabMenuAt = null;
            }
            if (selectedtrackIndex != null && selectedtrackIndex >= 0) {
                let selectedTrack = graph.track[selectedtrackIndex]
                selectedTrack.select();
                md = false;

                let annotations_menu = [{
                    'label': 'Annotations', click: (async () => {
                        setTimeout(async () => {
                            graph.setMouseMode('none')
                            let ml = [
                                {
                                    label: 'Add...',
                                    click: async (scx, scy) => {

                                        const golist = [
                                            {
                                                label: 'Exon',
                                                click: async (scx, scy) => {
                                                },
                                            },
                                            {
                                                label: 'Pseudoexon',
                                                click: async (scx, scy) => {

                                                    setTimeout(async () => {

                                                        let userInput = await prompt(
                                                            "Range",
                                                            ["Range", "Name"],
                                                            { "Range": "" },
                                                            600,
                                                            400
                                                        );

                                                        function parseRange(raw) {
                                                            if (raw == null) throw new Error("Range is required.");
                                                            let s = String(raw).trim();
                                                            if (!s) throw new Error("Range is empty.");

                                                            s = s
                                                                .replace(/\u2012|\u2013|\u2014|\u2015/g, "-")
                                                                .replace(/→|⟶|➝|➔|➡/g, "->");

                                                            if (s.includes(":")) s = s.split(":").pop().trim();

                                                            s = s.replace(/,/g, "");

                                                            const delimRegex = /\s*(?:\.\.|-+|:|~|->|=>|→|\bto\b|\bthrough\b|\bthru\b)\s*/i;

                                                            const parts = s.split(delimRegex).map(x => x.trim()).filter(Boolean);

                                                            if (parts.length !== 2) {
                                                                throw new Error(
                                                                    `Could not parse range "${raw}". Examples: "12-34", "12..34", "12 to 34", "chr1:12-34".`
                                                                );
                                                            }

                                                            const start = Number(parts[0]);
                                                            const end = Number(parts[1]);

                                                            if (!Number.isFinite(start) || !Number.isFinite(end)) {
                                                                throw new Error(`Range must contain two numbers. Got: "${parts[0]}", "${parts[1]}".`);
                                                            }

                                                            const startIndex = Math.min(start, end);
                                                            const endIndex = Math.max(start, end);

                                                            return { startIndex, endIndex };
                                                        }

                                                        const { startIndex, endIndex } = parseRange(userInput["Range"]);

                                                        selectedTrack.add(new Annotation("Exon", "Pseudoexon", startIndex, endIndex));

                                                    }, 1000)

                                                },
                                            },

                                        ]
                                        showSideMenuDelayed(golist);

                                    },
                                },
                                {
                                    label: 'Edit',
                                    click: async (scx, scy) => {

                                        let annotations = selectedTrack.getAnnotationsInRange(
                                            selectedTrack.markstart,
                                            selectedTrack.markend
                                        )

                                        const mml = await exec('baja/manchester/menu/annotations-type-menu', graph, genegraph_panel_layout, annotations, selectedTrack)
                                        showSideMenuDelayed(mml)

                                    },
                                }

                            ]

                            if (selectedTrack.snpindels && selectedTrack.snpindels.length > 0)
                                ml = ml.concat(getSNPMenuItems(selectedTrack, graph))

                            let selectedtrackIndex = graph.getTrack(Math.floor(x), y);
                            if (selectedtrackIndex != null && selectedtrackIndex >= 0) {
                                let selectedTrack = graph.track[selectedtrackIndex]
                                if (!selectedTrack.markstart || !selectedTrack.markend || selectedTrack.markstart < 0 || selectedTrack.markend < 0) {
                                    selectedTrack.markstart = selectedTrack.tgraph.xmin;
                                    selectedTrack.markend = selectedTrack.tgraph.xmax;
                                }

                                if (selectedTrack && selectedTrack.markend > selectedTrack.markstart) {
                                    for (let selectedTrack of graph.track) {
                                        let annotations = selectedTrack.getAnnotationsInRange(
                                            selectedTrack.markstart,
                                            selectedTrack.markend
                                        )
                                        if (annotations && annotations.length > 0) {
                                            let mml = [
                                                {
                                                    label: 'Edit type',
                                                    click: () => {

                                                        let ch = []

                                                        for (let type of types) {
                                                            ch.push({
                                                                label: type,
                                                                click: () => {

                                                                    const annotationsOfType = annotations.filter(a => a?.type === type)

                                                                    showSideMenuDelayed([
                                                                        {
                                                                            label: 'View',
                                                                            click: () => {
                                                                                if (selectedTrack.setSelectedAnnotations) {
                                                                                    selectedTrack.setSelectedAnnotations(annotationsOfType)
                                                                                }
                                                                            }
                                                                        },
                                                                        {
                                                                            label: 'Copy',
                                                                            click: async () => {
                                                                                const json = JSON.stringify(annotationsOfType, null, 2)
                                                                                if (navigator.clipboard?.writeText) {
                                                                                    await navigator.clipboard.writeText(json)
                                                                                }
                                                                            }
                                                                        },
                                                                        {
                                                                            label: 'Remove',
                                                                            click: () => {
                                                                                if (selectedTrack.removeAnnotations) {
                                                                                    selectedTrack.removeAnnotations(annotationsOfType)
                                                                                } else if (selectedTrack.removeAnnotation) {
                                                                                    for (const a of annotationsOfType) {
                                                                                        selectedTrack.removeAnnotation(a)
                                                                                    }
                                                                                }
                                                                                graph.render?.()
                                                                            }
                                                                        }
                                                                    ])
                                                                }
                                                            })
                                                        }
                                                        showSideMenuDelayed(ch)

                                                    }
                                                },
                                            ]
                                            showSideMenuDelayed(mml)

                                            if (graph.track && graph.track.length === 1) {

                                                const mml = []
                                                const selTrack = graph.track[0]
                                                mml.push({
                                                    label: selTrack.showLayers ? 'Hide Data Layers' : 'Show Data Layers',
                                                    click: async () => {
                                                        selTrack.showLayers = !selTrack.showLayers
                                                    }
                                                })

                                                for (let dl of selTrack.track_layers) {
                                                    mml.push({
                                                        label: dl.name,
                                                        click: async () => {
                                                            let mmml = []
                                                            mmml.push({
                                                                label: 'Edit',
                                                                click: async () => {

                                                                }
                                                            })
                                                            mmml.push({
                                                                label: 'Delete',
                                                                click: async () => {

                                                                    const idx = selTrack.track_layers.indexOf(dl)
                                                                    if (idx !== -1) {
                                                                        selTrack.track_layers.splice(idx, 1)
                                                                    }
                                                                    graph.showSideMenu(null)

                                                                }
                                                            })
                                                            showSideMenuDelayed(mmml)
                                                        }
                                                    })
                                                }

                                                ml.push({
                                                    label: 'Data Layers',
                                                    click: () => {
                                                        showSideMenuDelayed(mml)
                                                    }
                                                })
                                            }

                                        }
                                    }
                                    showSideMenuDelayed(ml)

                                }
                            }
                        }, 100)

                    })
                }]


                // --- promoted from the former "Edit track" submenu ---
                const golist = [
                    {
                        label: 'Properties',
                        click: async (scx, scy) => {
                            graph.setMessage("Click on a track to see available edit options. ")
                            await exec('baja/manchester/menu/edit-current-track.js', graph, genegraph_panel_layout, selectedTrack)
                        },
                    },

                    {
                        label: 'Highlight sequence motif',
                        click: async () => {

                            CurrentLayout.clearComponent('mainPanel')
                            CurrentLayout.setComponent('mainPanel', genegraph_panel_layout);

                            setTimeout(async () => {

                                let Annotation = await exec('flexigraph/annotation.js')

                                const buildLPSArray = (pattern) => {
                                    let length = 0;
                                    let lps = [0];
                                    let i = 1;

                                    while (i < pattern.length) {
                                        if (pattern[i] === pattern[length]) {
                                            length++;
                                            lps[i] = length;
                                            i++;
                                        } else {
                                            if (length !== 0) {
                                                length = lps[length - 1];
                                            } else {
                                                lps[i] = 0;
                                                i++;
                                            }
                                        }
                                    }

                                    return lps;
                                }

                                const KMPsearch = (text, pattern) => {
                                    let m = pattern.length;
                                    let n = text.length;
                                    let lps = buildLPSArray(pattern);
                                    let i = 0;
                                    let j = 0;
                                    let results = [];

                                    while (i < n) {
                                        if (pattern[j] === text[i]) {
                                            j++;
                                            i++;
                                        }

                                        if (j === m) {
                                            results.push(i - j);
                                            j = lps[j - 1];
                                        } else if (i < n && pattern[j] !== text[i]) {
                                            if (j !== 0) {
                                                j = lps[j - 1];
                                            } else {
                                                i = i + 1;
                                            }
                                        }
                                    }

                                    return results;
                                }

                                let panel = null;
                                let descHook = createIonFunction((_panel) => {
                                    panel = _panel;
                                })

                                let color = 'magenta'

                                let list = [
                                    {
                                        label: 'Find motif...', click: () => {

                                            let sequence_input = {
                                                wid: 'card',
                                                "height": "500px",
                                                data: {
                                                    "style.padding-top": '1px',
                                                    "style.border": '1px',
                                                    "style.height": "500px",
                                                    cards: [
                                                        [
                                                            {
                                                                'width': '100%',
                                                                'component': {
                                                                    wid: 'html',
                                                                    data: ' Enter a sequence motif'
                                                                }
                                                            },
                                                            {

                                                                'width': '100%',
                                                                'component': {
                                                                    wid: 'card',
                                                                    data: {
                                                                        cards: [
                                                                            [

                                                                                {
                                                                                    'width': '100%',
                                                                                    'height': "100px",
                                                                                    "style.padding-top": '4px',
                                                                                    "style.border": '1px',
                                                                                    'component':
                                                                                    {
                                                                                        'wid': 'color-chooser',
                                                                                        'width': '100%',

                                                                                        "data": {
                                                                                            "selectionListener": createIonFunction((_color) => {
                                                                                                color = _color;
                                                                                            })
                                                                                        }
                                                                                    }
                                                                                },
                                                                            ]
                                                                        ]
                                                                    }
                                                                }

                                                            },

                                                            {
                                                                'width': '100%',
                                                                'component': {
                                                                    wid: 'text-editor',
                                                                    refCallback: descHook,
                                                                    data: {
                                                                        height: "250px",
                                                                        showButton: false,
                                                                        editorOptions: { language: 'text', automaticLayout: true },
                                                                        keybinding: {
                                                                            'Ctrl+Enter': createIonFunction((content, lineNumber, col) => {
                                                                            })
                                                                        },
                                                                    }
                                                                }
                                                            },
                                                            {
                                                                'component': {
                                                                    wid: 'mt-button', data: {
                                                                        buttons: [
                                                                            {
                                                                                label: 'Cancel', ionFunction: createIonFunction(async () => {
                                                                                    CurrentLayout.reset('mainPanel')
                                                                                })
                                                                            },
                                                                            {
                                                                                label: 'Search all tracks', ionFunction: createIonFunction(async () => {
                                                                                    let motif = panel.getActiveTabContent();
                                                                                    for (let t of graph.track) {
                                                                                        let seq = t.sequence;
                                                                                        let result = KMPsearch(seq, motif)
                                                                                        for (let r of result) {
                                                                                            let annotation = new Annotation("UserAnnotation", '' + r, t.xi + r, t.xi + r + motif.length);
                                                                                            annotation.color = color;
                                                                                            t.add(annotation)
                                                                                        }
                                                                                    }
                                                                                    CurrentLayout.reset('mainPanel');
                                                                                })
                                                                            },
                                                                        ]
                                                                    }
                                                                }
                                                            }
                                                        ]]
                                                }
                                            }

                                            CurrentLayout.clearComponent('mainPanel')
                                            CurrentLayout.setComponent('mainPanel', sequence_input);

                                        }
                                    },
                                    {
                                        label: 'Find triplet repeats', click: () => {

                                        }
                                    },
                                    {
                                        label: 'Find quad repeats', click: () => {

                                        }
                                    },
                                ]
                                let names = list.map(obj => obj.label);
                                let t = {
                                    wid: 'selection-list',
                                    data: {
                                        single_selection: true,
                                        show_button: false,
                                        singleSelect: true,
                                        listItems: names,
                                        button_function: createIonFunction(async (items) => {

                                            let name = items[0]
                                            for (let l of list) {
                                                if (l.label === name) {
                                                    l.click()
                                                }
                                            }

                                        })
                                    }
                                }

                                let design_params_panel_layout = {
                                    wid: 'card',
                                    data: {
                                        cards: [
                                            [
                                                {
                                                    'width': '100%',
                                                    'component': t
                                                },
                                                {
                                                    'title': '',
                                                    'width': '100%',
                                                    'component': {
                                                        wid: 'mt-button', data: {
                                                            buttons: [
                                                                {
                                                                    label: 'Close', ionFunction: createIonFunction(() => {
                                                                        CurrentLayout.reset('mainPanel')
                                                                    })
                                                                }
                                                            ]
                                                        }
                                                    }
                                                }

                                            ]
                                        ]
                                    }
                                }
                                CurrentLayout.clearComponent('mainPanel')
                                CurrentLayout.setComponent('mainPanel', design_params_panel_layout);

                            }, 1000);

                        }
                    },
                    // {
                    //     label: 'Protein',
                    //     click: async () => {
                    //         graph.showSideMenu(null)
                    //         let orf = null;
                    //         try { selectedTrack.generateORF(); orf = selectedTrack.getProteinSequence(); } catch (e) { console.warn('protein', e); }
                    //         if (!orf) { graph.setCenterMessage(" This does not appear to create a protein "); return; }
                    //         {
                    //             const protein_list = [
                    //                 {
                    //                     label: 'Peptide sequence',
                    //                     click: async (scx, scy) => {
                    //                         showModal({
                    //                             wid: 'text-editor',
                    //                             data: {
                    //                                 'code': orf
                    //                             }
                    //                         })


                    //                     },
                    //                 },
                    //                 {
                    //                     label: 'Peptide properties',
                    //                     click: async (scx, scy) => {
                    //                         graph.showSideMenu(null)

                    //                         let engineMonitor = new EngineMonitor((msg) => {
                    //                         });
                    //                         let pepseq = await exec('py/bio/protein/properties.py', engineMonitor, orf)
                    //                         showModal({
                    //                             wid: 'text-editor',
                    //                             data: { 'code': (jsonToNameValue(pepseq)) }
                    //                         }, 600, 400)


                    //                     },
                    //                 }
                    //             ]
                    //             showSideMenuDelayed(protein_list)
                    //         }
                    //     }
                    // },
                    // {
                    //     label: 'Layers',
                    //     click: async () => {
                    //         graph.showSideMenu(null)

                    //         const golist = [
                    //         ];

                    //         golist.push({
                    //             label: selectedTrack.showLayers ? 'Hide' : 'Show',
                    //             click: () => {
                    //                 selectedTrack.showLayers = !selectedTrack.showLayers;
                    //                 graph.rescale();
                    //             }
                    //         });

                    //         // Data / Models live HERE — this is the Layers menu that actually
                    //         // renders (it reaches track_list via ...golist). The other 'Layers'
                    //         // entry further down is shadowed by this one.
                    //         golist.push({
                    //             // Data opens the Data Resources Library directly rather than
                    //             // expanding a short list of shortcuts into it. The library is the
                    //             // catalogue; a submenu naming three of its shelves was a second,
                    //             // narrower index of the same thing. '...' not '▸': it opens a
                    //             // panel, it is not a submenu.
                    //             label: 'Data...',
                    //             move: () => { },
                    //             click: async () => {
                    //                 graph.showSideMenu(null);
                    //                 await exec('baja/data/data-resources-library.js', graph, genegraph_panel_layout, selectedTrack ? [selectedTrack] : []);
                    //             }
                    //         });

                    //         golist.push({
                    //             // Models opens the ML Models Library rather than listing model
                    //             // names: the library carries what each one predicts and what it
                    //             // cannot, which is the part worth reading before running it. The
                    //             // runners fall back to the SELECTED track when not handed one,
                    //             // so launching from the library still acts on this track.
                    //             label: 'Models...',
                    //             move: () => { },
                    //             click: async () => {
                    //                 graph.showSideMenu(null);
                    //                 // From a TRACK menu: this track is the target, so it is passed in rather than
                    //                 // left to be guessed from the selection.
                    //                 await exec('baja/ml/models-library.js', graph, genegraph_panel_layout, selectedTrack ? [selectedTrack] : []);
                    //             }
                    //         });

                    //         graph.showSideMenu(golist, null, "Layers");
                    //     }
                    // },
                    {
                        // Sequence-specific operations for THIS track. Everything here acts on
                        // the current selection (markstart/markend) when there is one and on the
                        // whole track otherwise, so the same item does the obvious thing either
                        // way. Lives on golist because that is the list that actually renders.
                        label: 'Sequence ▸',
                        move: () => { },
                        click: async (scx, scy) => {
                            const t = selectedTrack;
                            const hasSel = !!(t && t.markstart >= 0 && t.markend > t.markstart);
                            const spanLabel = hasSel ? 'selection' : 'whole track';
                            const dna = (x) => ('' + (x || '')).toUpperCase().replace(/U/g, 'T').replace(/[^ACGTN]/g, '');
                            const seqOf = () => {
                                try {
                                    if (hasSel && t.getSequenceRange) return dna(t.getSequenceRange(t.markstart, t.markend));
                                    return dna(t.sequence);
                                } catch (e) { return ''; }
                            };
                            const copy = async (txt, what) => {
                                try {
                                    if (navigator.clipboard) await navigator.clipboard.writeText(txt);
                                    graph.setMessage(' Copied ' + what + ' (' + txt.length + ' nt). ');
                                } catch (e) { try { graph.setMessage(' Could not copy: ' + e + ' '); } catch (e2) { } }
                            };
                            const revComp = (x) => x.split('').reverse().map((b) => ({ A: 'T', T: 'A', G: 'C', C: 'G' }[b] || 'N')).join('');
                            const go = (label, fn) => ({ label: label, move: () => { }, click: async () => { graph.showSideMenu(null); try { await fn(); } catch (e) { try { graph.setMessage(' ' + label + ' failed: ' + (e && e.message ? e.message : e) + ' '); } catch (e2) { } } } });

                            showSideMenuDelayed([
                                go('Details (' + spanLabel + ')...', async () => exec('baja/manchester/menu/show-selected-sequence-details.js', selectedTrack, graph, genegraph_panel_layout)),
                                go('Select sequence range...', async () => exec('baja/manchester/menu/select-sequence.js', graph, genegraph_panel_layout, true)),
                                go('Selected-sequence tools...', async () => exec('baja/manchester/menu/selected-sequence-tools.js', graph, genegraph_panel_layout, selectedTrack)),
                                go('Find motif...', async () => exec('baja/manchester/menu/motif-tools.js', graph)),
                                go('Translate / ORF...', async () => exec('baja/manchester/menu/translate-track.js', graph)),
                                // THE FRAME IS DERIVED AND THE TRACK COMPUTES IT ONCE.
                                // Everything that edits an exon or the sequence leaves a
                                // protein on screen that was worked out before the edit,
                                // and nothing marks it stale because nothing knows it is.
                                go('Recalculate ORF / peptide', async () =>
                                    exec('baja/bio/orfs/recalculate-orf.js', graph, selectedTrack, {})),
                                go('Edit sequence...', async () => exec('baja/manchester/menu/edit-track-sequence.js', graph, genegraph_panel_layout)),
                                go('Mutate from sequence...', async () => exec('baja/manchester/menu/mutation-from-track-sequence.js', graph, genegraph_panel_layout, true)),
                                go('Match exons', async () => exec('baja/manchester/menu/sequence-exons-match.js', graph)),
                                go('Match introns', async () => exec('baja/manchester/menu/sequence-introns-match.js', graph)),
                                go('Copy sequence (' + spanLabel + ')', async () => copy(seqOf(), spanLabel + ' sequence')),
                                go('Copy reverse complement', async () => copy(revComp(seqOf()), 'reverse complement')),
                                go('Composition (GC%)', async () => {
                                    const q = seqOf();
                                    if (!q.length) { graph.setMessage(' No sequence on this track. '); return; }
                                    const gc = (q.match(/[GC]/g) || []).length;
                                    const n = (q.match(/N/g) || []).length;
                                    graph.setMessage(' ' + spanLabel + ': ' + q.length + ' nt — GC ' + ((gc / q.length) * 100).toFixed(1) + '%'
                                        + (n ? (' — ' + n + ' N') : '') + '. ');
                                })
                            ], scx, scy);
                        }
                    }


                ]

                // Compound actions, only when there ARE compounds -- three dead entries on an
                // empty track is worse than none. With a sequence selected (markstart..markend)
                // "the compounds" means the ones in that window, so a window with none shows no
                // compound items at all (Synthesis cost and Draw > Highlight Compounds included,
                // below); with no selection it means every compound on the track. The
                // per-compound actions live under Compounds ▸.
                const __selRange = (() => {
                    try {
                        const a = +selectedTrack.markstart, b = +selectedTrack.markend;
                        if (isFinite(a) && isFinite(b) && a >= 0 && b > a) return { lo: Math.min(a, b), hi: Math.max(a, b) };
                    } catch (e) { }
                    return null;
                })();
                const __scopeCs = (() => {
                    try {
                        const all = (selectedTrack && Array.isArray(selectedTrack.oligos)) ? selectedTrack.oligos.filter(Boolean) : [];
                        if (!__selRange) return all;
                        return all.filter((o) => {
                            const a = +o.xi, b = (o.xf != null ? +o.xf : +o.xi);
                            if (!isFinite(a)) return false;
                            const lo = Math.min(a, isFinite(b) ? b : a), hi = Math.max(a, isFinite(b) ? b : a);
                            return hi >= __selRange.lo && lo <= __selRange.hi;
                        });
                    } catch (e) { return []; }
                })();
                try {
                    const __cs = __scopeCs;
                    if (__cs.length) {
                        golist.push({
                            label: 'Highlight compounds (' + __cs.length + ')',
                            move: () => { },
                            click: () => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                // o.highlight__ is not a boolean: the renderer passes it straight
                                // to drawVerticalLineScreen as the COLOR. Toggling it is the
                                // twinkle -- a static highlight is easy to miss on a busy track.
                                const MAGENTA = '#ff2fd6';
                                const prev = __cs.map((o) => o.highlight__);
                                let on = false, ticks = 0;
                                const timer = setInterval(() => {
                                    on = !on;
                                    for (const o of __cs) { try { o.highlight__ = on ? MAGENTA : false; } catch (e) { } }
                                    try { if (graph.wake) graph.wake(); } catch (e) { }
                                    if (++ticks >= 12) {
                                        try { clearInterval(timer); } catch (e) { }
                                        // Restore whatever each one had, so this cannot clobber a
                                        // highlight something else set (an off-target run marks
                                        // its hits the same way).
                                        __cs.forEach((o, i) => { try { o.highlight__ = prev[i]; } catch (e) { } });
                                        try { if (graph.wake) graph.wake(); } catch (e) { }
                                    }
                                }, 450);
                                try { graph.setMessage(' Highlighting ' + __cs.length + ' compound' + (__cs.length === 1 ? '' : 's') + '. '); } catch (e) { }
                            }
                        });
                        golist.push({
                            label: 'Zoom compounds',
                            move: () => { },
                            click: () => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                try {
                                    // The union of their spans, so the answer to "where are they"
                                    // is one view rather than a tour.
                                    let lo = Infinity, hi = -Infinity;
                                    for (const o of __cs) {
                                        const a = +o.xi, b = (o.xf != null ? +o.xf : +o.xi);
                                        if (!isFinite(a)) continue;
                                        lo = Math.min(lo, a, isFinite(b) ? b : a);
                                        hi = Math.max(hi, a, isFinite(b) ? b : a);
                                    }
                                    const g = selectedTrack.grid || selectedTrack.tgraph;
                                    if (!g || !isFinite(lo) || !isFinite(hi)) { graph.setMessage(' Those compounds have no coordinates to zoom to. '); return; }
                                    const pad = Math.max(20, (hi - lo) * 0.15);
                                    graph.animateTo(g.X(lo - pad), g.X(hi + pad), g.Y(-1.2), g.Y(1.2));
                                    if (graph.wake) graph.wake();
                                    graph.setMessage(' ' + __cs.length + ' compound' + (__cs.length === 1 ? '' : 's')
                                        + ' — ' + Math.round(lo) + '–' + Math.round(hi) + ' on ' + (selectedTrack.name || 'track') + '. ');
                                } catch (e) { try { graph.setMessage(' Could not navigate: ' + e + ' '); } catch (e2) { } }
                            }
                        });
                        // THE RED ONES ON THEIR OWN. The score colour is the first thing read
                        // off a finished design, and "which ones are bad" is the first question
                        // asked of it -- but acting on that answer meant picking them out of the
                        // set by hand, one click at a time, against a drawing where the reason
                        // they are red is hidden at any zoom wide enough to see them all.
                        //
                        // Judged by the colour the drawing actually uses, not by re-deriving a
                        // threshold here: scoreToColor is the one place that decides what red
                        // means, and a second copy of "score < 10" in this menu would be a
                        // second answer to the same question. flagReason stands in for a
                        // compound carrying a warning with its colour set some other way.
                        const __red = __cs.filter((o) => o && (o.color === 'red' || o.flagReason));
                        if (__red.length && __red.length < __cs.length) {
                            golist.push({
                                label: 'Select the warnings only (' + __red.length + ' red of ' + __cs.length + ')',
                                move: () => { },
                                click: () => {
                                    try { graph.showSideMenu(null); } catch (e) { }
                                    let n = 0;
                                    for (const o of __red) { try { graph.addOligoToSelection(o, selectedTrack); n++; } catch (e) { } }
                                    try { if (graph.wake) graph.wake(); } catch (e) { }
                                    try {
                                        graph.setMessage(' Selected ' + n + ' flagged compound' + (n === 1 ? '' : 's')
                                            + ' of ' + __cs.length + ' \u2014 see the selection window. ');
                                    } catch (e) { }
                                }
                            });
                        }
                        golist.push({
                            // Scoped to this track, since that is the set the menu is about.
                            label: 'Select by criteria\u2026',
                            move: () => { },
                            click: () => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                try { exec('baja/manchester/menu/select-compounds-by.js', graph, selectedTrack); } catch (e) { }
                            }
                        });
                        golist.push({
                            label: 'Select all compounds (' + __cs.length + ')',
                            move: () => { },
                            click: () => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                let n = 0;
                                for (const o of __cs) { try { graph.addOligoToSelection(o, selectedTrack); n++; } catch (e) { } }
                                try { if (graph.wake) graph.wake(); } catch (e) { }
                                // They land in the selection window, where the packaged
                                // "Compounds (N)" row opens the actions for the whole set.
                                try { graph.setMessage(' Selected ' + n + ' compound' + (n === 1 ? '' : 's') + ' — see the selection window. '); } catch (e) { }
                            }
                        });
                    }
                } catch (e) { }

                if (selectedTrack.containsIntrons()) {
                } else {

                }


                let track_list = [
                    {
                        // How this track is DRAWN. The themes live on the Track class
                        // (baja/bio/track-flexi.js, static THEMES) so the renderer and this
                        // menu cannot disagree about what exists, and the choice is written to
                        // track.theme -- which travels through the standard toJSON/fromJSON
                        // route, so a themed board comes back themed.
                        // What the track SHOWS, beside the theme that decides how it looks.
                        // Each row states the state it is in, so the menu answers "is it on?"
                        // without the user having to look at the canvas and infer it.
                        label: 'Track display ▸',
                        move: () => { },
                        click: () => {
                            const t = selectedTrack;
                            if (!t) { try { graph.setResultMessage(' No track selected. '); } catch (e) { } return; }
                            // Default ON: a flag nobody has set yet means "shown", so an
                            // untouched track looks exactly as it always did.
                            const on = (k) => t[k] !== false;
                            const toggle = (k, label) => ({
                                label: (on(k) ? '☑ ' : '☐ ') + label,
                                move: () => { },
                                click: () => {
                                    graph.showSideMenu(null);
                                    try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
                                    t[k] = !on(k);
                                    try { if (graph.wake) graph.wake(); } catch (e) { }
                                    try { graph.setResultMessage(' ' + label + (t[k] ? ' shown. ' : ' hidden. ')); } catch (e) { }
                                }
                            });
                            const items = [
                                toggle('showExonNumbers', 'Exon numbers'),
                                toggle('showGenomicCoords', 'Genomic coordinates (g.)'),
                                toggle('showCdnaCoords', 'cDNA coordinates (c.)'),
                                toggle('showDomains', 'Protein domains (CDD)'),
                                toggle('showTssStop', 'TSS and stop codon'),
                                {
                                    // Not a visibility toggle: it REPLACES the compounds with a
                                    // glow whose brightness follows how many fall in each column.
                                    // With hundreds on a track the individual marks overlap into
                                    // a solid band, and where they concentrate is the question
                                    // that actually gets asked.
                                    label: (t.compoundDensity ? '☑ ' : '☐ ') + 'Compounds as density glow',
                                    move: () => { },
                                    click: () => {
                                        graph.showSideMenu(null);
                                        try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
                                        t.compoundDensity = !t.compoundDensity;
                                        try { if (graph.wake) graph.wake(); } catch (e) { }
                                        try {
                                            graph.setResultMessage(t.compoundDensity
                                                ? ' Compounds shown as a density glow. '
                                                : ' Compounds shown individually. ');
                                        } catch (e) { }
                                    }
                                },
                                { label: '‹ Back', move: () => { }, click: () => { showSideMenuDelayed(track_list, undefined, undefined, 'Track ▸'); } }
                            ];
                            graph.showSideMenu(items, null, 'Track display ▸');
                        }
                    },
                    // Track theme was here. It offered a per-track palette out of
                    // Track.THEMES, which is decoration: the track menu is where real work
                    // is started, and a row that only repaints one track cost a reading of
                    // every other row. The themes themselves are untouched in
                    // baja/bio/track.js, so a theme already set on a track still draws.
                    {
                        // Rename the track. The name is not decoration: the layer menus, the
                        // export filenames, the selection window and the mRNA suffix all
                        // address a track by it, and until now it was whatever the loader
                        // happened to call it.
                        label: 'Change track name',
                        click: async () => {
                            const t = selectedTrack;
                            if (!t) { graph.setMessage(' No track to rename.'); return; }
                            graph.showSideMenu(null);

                            let panel;
                            const __nameHook = createIonFunction((editor) => { panel = editor; });
                            const current = '' + (t.name || '');

                            const apply = () => {
                                let next = '';
                                try { next = ('' + (panel && panel.get('Name') || '')).trim(); } catch (e) { next = ''; }
                                if (!next) { try { graph.setResultMessage(' A track needs a name. '); } catch (e) { } return; }
                                if (next === current) { try { hideAllModal(); } catch (e) { } return; }
                                try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
                                t.name = next;
                                // Settle any clash the same way every other path does, so two
                                // tracks cannot end up sharing a name by way of the rename box.
                                try { if (graph.ensureUniqueTrackName) graph.ensureUniqueTrackName(t); } catch (e) { }
                                try { hideAllModal(); } catch (e) { }
                                try { if (graph.wake) graph.wake(); } catch (e) { }
                                try {
                                    graph.setResultMessage(t.name === next
                                        ? (' Renamed to "' + t.name + '". ')
                                        : (' Renamed to "' + t.name + '" — "' + next + '" was taken. '));
                                } catch (e) { }
                                // This file IS the hover module, so there is nothing to re-exec:
                                // handing the mouse back to navigate is the whole restore.
                                try { graph.setMouseMode('navigate'); } catch (e) { }
                            };

                            showModal({
                                wid: 'card',
                                componentRef: 'bottomPanel',
                                data: {
                                    height: '260px',
                                    cards: [[
                                        {
                                            'title': ' ',
                                            'width': '100%',
                                            'component': {
                                                wid: 'html',
                                                data: '<div style="font:13px Arial;color:#0b2545;padding:2px 0;">'
                                                    + 'Rename <b>' + (current || 'this track') + '</b></div>'
                                            }
                                        },
                                        {
                                            'title': ' ',
                                            'width': '90%',
                                            'component': {
                                                wid: 'input-param-items',
                                                refCallback: __nameHook,
                                                data: { 'input_labels': ['Name'], 'Name': current }
                                            }
                                        },
                                        {
                                            'title': '',
                                            'width': '100%',
                                            'component': {
                                                wid: 'mt-button', data: {
                                                    buttons: [
                                                        { label: 'Rename', ionFunction: createIonFunction(() => { apply(); }) },
                                                        { label: 'Cancel', ionFunction: createIonFunction(() => { try { hideAllModal(); } catch (e) { } try { graph.setMouseMode('navigate'); } catch (e) { } }) }
                                                    ]
                                                }
                                            }
                                        }
                                    ]]
                                }
                            });
                        },
                        move: () => { }
                    },
                    {
                        // DUPLICATE, WHERE A HAND REACHES FOR IT. Copying a track was two
                        // steps in: Edit track, then "Copy to new track". It is one of the
                        // things done most often -- keep the original whole and cut the copy
                        // down -- so it sits at the top level.
                        //
                        // baja/bio/copy-track.js does it, the same module the ask box uses,
                        // and Track.copyTrack underneath rebuilds every collection rather
                        // than sharing it. That matters here and is invisible until it bites:
                        // a shallow copy shares the annotation and variant arrays, so cutting
                        // the copy down cuts the original down with it, which is the one
                        // thing duplicating a track is for.
                        label: 'Duplicate',
                        move: () => { },
                        click: async () => {
                            const t = selectedTrack
                                || ((typeof getSelectedTracks === 'function' && (getSelectedTracks() || [])[0]) || null);
                            if (!t) { graph.setMessage(' No track to duplicate. '); return; }
                            try { graph.showSideMenu(null); } catch (e) { }
                            try { graph.pushOntoHistory(); } catch (e) { }
                            let r = null;
                            try {
                                r = await exec('baja/bio/copy-track.js', graph, t, '', genegraph_panel_layout);
                            } catch (e) {
                                graph.setMessage(' Could not duplicate ' + (t.name || 'the track')
                                    + ': ' + ((e && (e.message || e)) || 'it failed') + ' ');
                                return;
                            }
                            if (r && r.error) { graph.setMessage(' ' + r.error + ' '); return; }
                            try { if (graph.wake) graph.wake(); } catch (e) { }
                        }
                    },
                    {
                        // MOVE, WITH AN AXIS. Moving a track was free on both axes, and the
                        // usual reason to move one is to line it up with another -- which
                        // means changing ONE of the two and holding the other still. Doing
                        // that by hand on a trackpad is the fiddly part, so the axis is the
                        // menu choice and the drag then cannot drift off it.
                        //
                        // One drag, parameterised. Three copies of this would have been three
                        // places for the undo push, the mode freeze and the listener teardown
                        // to drift apart, and the first two are what make it recoverable.
                        label: 'Move \u25b8',
                        move: () => { },
                        click: async (scx, scy) => {
                            // The axis rule and the names of the three choices live in one
                            // module, so the drag and the menu cannot disagree about what
                            // "vertically" means.
                            const MV = await exec('baja/manchester/menu/move-axis.js');
                            const startMove = (axis, how) => {
                                const moveTrack = selectedTrack;
                                if (!moveTrack || !moveTrack.tgraph) { graph.setMessage(' No track to move.'); return; }
                                graph.showSideMenu(null);
                                graph.clearMouseListeners();
                                // NOTE: do NOT call graph.selectOff() here -- that would
                                // deselect the track/annotations the user picked. Keep the
                                // current selection intact while moving.
                                graph.setMessage(' Move mode, ' + how + ' -- click and drag to reposition "'
                                    + (moveTrack.name || 'track') + '".');
                                // Freeze canvas panning while in move mode. FlexiGraph only
                                // pans when graph.graph.mode === 'navigate', so take it off
                                // navigate; each drag repositions the track, not the view.
                                if (graph.graph) graph.graph.mode = 'move';
                                // `armed` becomes true only on a real canvas mouse-DOWN that
                                // happens AFTER these listeners exist. The menu-item click's
                                // own mouse-up fires before any such press, so it is ignored
                                // and the user still gets to drag.
                                let dragging = false, armed = false, pushed = false, downx = 0, downy = 0, startXi = 0, startYi = 0;
                                graph.addMouseDownListener((xwc, ywc) => {
                                    // Re-assert non-navigate BEFORE FlexiGraph's own mousedown
                                    // pan-anchor check runs, so this drag never pans the canvas.
                                    if (graph.graph) graph.graph.mode = 'move';
                                    dragging = true;
                                    armed = true;
                                    pushed = false;   // snapshot for undo on the first real move
                                    downx = xwc; downy = ywc;
                                    startXi = moveTrack.tgraph.xi;
                                    startYi = moveTrack.tgraph.yi;
                                    moveTrack.showResizeBar = true;
                                });
                                graph.addMouseMoveListener((xwc, ywc) => {
                                    if (!dragging) return;
                                    // Push the pre-move state onto the graph history exactly
                                    // once per drag (before the position changes) so Ctrl+Z
                                    // restores where the track was.
                                    if (!pushed) {
                                        try { graph.pushOntoHistory(); } catch (e) { }
                                        pushed = true;
                                    }
                                    const at = MV.applyAxis(axis, { xi: startXi, yi: startYi },
                                        { dx: xwc - downx, dy: ywc - downy });
                                    moveTrack.tgraph.xi = at.xi;
                                    moveTrack.tgraph.yi = at.yi;
                                    try { moveTrack.tgraph.rescale(); } catch (e) { }
                                });
                                graph.addMouseUpListener((xwc, ywc) => {
                                    // Ignore the mouse-up from the menu click itself.
                                    if (!armed) return;
                                    dragging = false;
                                    moveTrack.showResizeBar = false;
                                    // Drop complete: leave move mode and restore normal
                                    // navigate (panning) + the mouse-over hover menu.
                                    if (graph.graph) graph.graph.mode = 'navigate';
                                    graph.clearMouseListeners();
                                    exec('baja/manchester/menu/mouse-over-highlight.js', graph, genegraph_panel_layout);
                                });
                            };
                            const items = (MV.AXES || []).map((a) => ({
                                label: a.label, move: () => { }, click: () => startMove(a.key, a.how)
                            }));
                            try {
                                Promise.resolve(exec('baja/manchester/menu/popup-menu.js', graph, items, scx || 0, scy || 0,
                                    { modal: true, title: 'Move' }))
                                    .catch(() => { try { graph.showSideMenu(items, null, 'Move \u25b8'); } catch (e) { } });
                            } catch (e) {
                                try { graph.showSideMenu(items, null, 'Move \u25b8'); } catch (e2) { }
                            }
                        }
                    },
                    {
                        // Single top-level "Variants" entry (SNPs merged in): pick a source, plus
                        // Show/Hide, Filter and Remove. Clicking ClinVar opens the clinical-
                        // significance choice (pathogenic / likely-pathogenic / benign / …).
                        label: 'Variants ▸',
                        move: () => { },
                        click: async (scx, scy) => {
                            const tr = selectedTrack;
                            if (!tr) { graph.setMessage(' No track selected.'); return; }
                            const server = (window['env'] && window['env']['apiUrl']) || window.location.origin;
                            const selRange = () => {
                                try {
                                    if (tr.markstart != null && tr.markend != null && tr.markend > tr.markstart) {
                                        return { lo: Math.min(tr.markstart, tr.markend), hi: Math.max(tr.markstart, tr.markend) };
                                    }
                                } catch (e) { }
                                return null;
                            };
                            // ClinVar → clinical significance → load via points-of-interest.js.
                            const loadSig = async (sigKey) => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                try { await exec('baja/manchester/menu/points-of-interest.js', graph, genegraph_panel_layout, tr, sigKey); }
                                catch (e) { try { graph.setMessage(' Variant load failed: ' + (e && e.message ? e.message : e)); } catch (e2) { } }
                            };
                            let openMain;
                            const openClinVar = () => {
                                const sigList = [
                                    { label: 'Pathogenic / likely-pathogenic', key: 'pathogenic' },
                                    { label: 'Likely pathogenic', key: 'likely_pathogenic' },
                                    { label: 'Benign / likely-benign', key: 'benign' },
                                    { label: 'Likely benign', key: 'likely_benign' },
                                    { label: 'Uncertain / conflicting', key: 'uncertain' },
                                    { label: 'All', key: 'all' },
                                ];
                                const items = sigList.map((s) => ({ label: s.label, move: () => { }, click: () => { loadSig(s.key); } }));
                                items.push({ label: '‹ Back', move: () => { }, click: () => { openMain(); } });
                                try { graph.showSideMenu(orderMenu(items), null, 'Signatures ▸'); } catch (e) { }
                            };
                            const loadFrom = (db, label) => { graph.showSideMenu(null); exec('baja/data/load-variants.js', server, graph, genegraph_panel_layout, db, label); };
                            // Tour the track's mutations: select + zoom each, with Prev/Next/Done.
                            const runTour = () => {
                                const tsnps = (tr.snpindels || []).slice().sort((p, q) => (p.xi || 0) - (q.xi || 0));
                                if (!tsnps.length) { graph.setMessage(' No mutations to tour on this track. '); return; }
                                const zoomSnp = async (s) => {
                                    try { await exec('baja/manchester/menu/focus-mutation.js', graph, s, 10000); } catch (e) { }
                                    try {
                                        const tg = tr.tgraph, TARGET_PXPB = 6;
                                        let gridW = 800; try { gridW = (graph.grid && graph.grid.width) || (graph.canvas && graph.canvas.width) || 800; } catch (e) { }
                                        const wpb = Math.abs((tg.X((s.xi || 0) + 1) - tg.X(s.xi || 0)) || 1) || 1;
                                        const half = (wpb * gridW) / (2 * TARGET_PXPB);
                                        const cw = tg.X(s.xi || 0);
                                        const yA = tg.yi, yB = tg.yi + (tg.height || 0), cy = (yA + yB) / 2, span = Math.abs(yB - yA) || 0.1;
                                        graph.animating = false;
                                        if (graph.zoomRect) graph.zoomRect(cw - half, cw + half, cy + span * 3.6, cy - span * 2.2, 300);
                                    } catch (e) { }
                                    try { if (graph.wake) graph.wake(); } catch (e) { }
                                };
                                let i = 0, cancelled = false, timer = null;
                                const clearT = () => { if (timer) { clearTimeout(timer); timer = null; } };
                                const finish = () => { cancelled = true; clearT(); try { graph.showSideMenu(null); } catch (e) { } };
                                const go = async () => {
                                    clearT();
                                    if (cancelled) return;
                                    if (i < 0) i = 0;
                                    if (i >= tsnps.length) { finish(); return; }
                                    const s = tsnps[i];
                                    await zoomSnp(s);
                                    if (cancelled) return;
                                    const nm = (s.name || s.id || ('Variant ' + (i + 1)));
                                    try {
                                        (graph.showTourMenu || graph.showSideMenu).call(graph, [
                                            { label: 'Tour  ' + (i + 1) + ' / ' + tsnps.length + ':  ' + nm, move: () => { }, click: () => { clearT(); go(); } },
                                            { label: '‹ Previous', move: () => { }, click: () => { clearT(); i = Math.max(0, i - 1); go(); } },
                                            { label: 'Next ›', move: () => { }, click: () => { clearT(); i++; go(); } },
                                            { label: '✓ Done', move: () => { }, click: () => { finish(); } },
                                        ], null, 'Variant tour ▸');
                                    } catch (e) { }
                                    timer = setTimeout(() => { i++; go(); }, 10000);
                                };
                                go();
                            };
                            openMain = () => {
                                try {
                                    const __items = [
                                        { label: (tr.showSnpIndels === false ? 'Show variants' : 'Hide variants'), move: () => { }, click: () => { tr.showSnpIndels = (tr.showSnpIndels === false); if (graph.wake) graph.wake(); graph.showSideMenu(null); } },
                                    ];
                                    // Only offer Tour / annotation controls when the track actually has variants.
                                    if ((tr.snpindels || []).length) {
                                        __items.push({ label: '▶ Tour mutations', move: () => { }, click: () => { runTour(); } });
                                        // Hide (or re-show) the annotation callout windows of every variant on the track.
                                        __items.push({
                                            label: ((tr.snpindels || []).some((s) => s && s.showAnnotation) ? 'Hide annotations' : 'Show annotations'),
                                            move: () => { },
                                            click: () => {
                                                const anyOn = (tr.snpindels || []).some((s) => s && s.showAnnotation);
                                                for (const s of (tr.snpindels || [])) { if (s) s.showAnnotation = !anyOn; }
                                                if (graph.wake) graph.wake();
                                                graph.showSideMenu(null);
                                                try { graph.setMessage(anyOn ? ' Annotations hidden. ' : ' Annotations shown. '); } catch (e) { }
                                            }
                                        });
                                    }
                                    // WHICH OF THEM DESTROY THE MESSAGE. One peak per variant
                                    // that puts a stop where decay is predicted, on a layer
                                    // of the track: baja/bio/variants/nmd-variant-layer.js.
                                    if ((tr.snpindels || []).length) {
                                        __items.push({
                                            label: 'Variant consequence analysis (NMD peaks)', move: () => { },
                                            click: async () => {
                                                graph.showSideMenu(null);
                                                try {
                                                    const r = await exec('baja/bio/variants/nmd-variant-layer.js', graph, tr, {});
                                                    graph.setMessage(' ' + ((r && r.ok) ? r.answer : ('NMD not drawn: ' + ((r && r.why) || 'it did not run'))) + ' ');
                                                } catch (e) { try { graph.setMessage(' NMD not drawn: ' + (e && e.message ? e.message : e) + ' '); } catch (e2) { } }
                                            }
                                        });
                                    }
                                    // WHICH SAMPLE HAS WHICH CHANGE. Variants that arrived
                                    // from a multi-sample VCF carry their genotypes; the
                                    // strip under the track lays them out sample by sample.
                                    if ((tr.snpindels || []).some((s) => s && (s.samples || (s.annotations || []).some((a) => ('' + a).indexOf('SAMPLES=') === 0)))) {
                                        __items.push({
                                            label: (tr.__sampleStrip ? '\u2713 ' : '') + 'Samples ▸', move: () => { },
                                            click: () => { exec('baja/manchester/menu/sample-compare.js', graph, tr); }
                                        });
                                    }
                                    __items.push(
                                        { label: 'ClinVar ▸', move: () => { }, click: () => { openClinVar(); } },
                                        { label: 'dbSNP', move: () => { }, click: () => { loadFrom('dbsnp', 'dbSNP'); } },
                                        { label: 'gnomAD', move: () => { }, click: () => { loadFrom('gnomad', 'gnomAD'); } },
                                        { label: 'COSMIC', move: () => { }, click: () => { loadFrom('cosmic', 'COSMIC'); } },
                                        {
                                            // A described change (K27M, c.83A>T) placed on THIS track: the model
                                            // reads the description, the track's own coding sequence decides the
                                            // base. baja/data/variant-from-prompt.js.
                                            label: 'Describe a variant…', move: () => { },
                                            click: () => { graph.showSideMenu(null); exec('baja/data/variant-from-prompt.js', server, graph, genegraph_panel_layout, tr); }
                                        },
                                        { label: 'Filter', move: () => { }, click: () => { graph.showSideMenu(null); exec('baja/manchester/menu/edit-snps-filter-menu.js', graph, genegraph_panel_layout, tr, selRange()); } },
                                        {
                                            label: 'Remove all', move: () => { }, click: () => {
                                                const count = (tr.snpindels || []).length;
                                                if (!count) { graph.showSideMenu(null); graph.setMessage(' No variants on this track. '); return; }
                                                graph.showSideMenu([
                                                    {
                                                        label: 'Yes, remove ' + count + ' variant' + (count === 1 ? '' : 's'), move: () => { }, click: () => {
                                                            try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
                                                            tr.snpindels = [];
                                                            try { if (tr.clearDescendantSnps) tr.clearDescendantSnps(graph); } catch (e) { }
                                                            if (graph.wake) graph.wake();
                                                            graph.showSideMenu(null);
                                                            graph.setMessage(' Removed ' + count + ' variant' + (count === 1 ? '' : 's') + '. ');
                                                        }
                                                    },
                                                    { label: 'Cancel', move: () => { }, click: () => { openMain(); } }
                                                ], null, 'Remove all variants ▸');
                                            }
                                        }
                                    );
                                    graph.showSideMenu(__items, null, 'Variants ▸');
                                } catch (e) { }
                            };
                            openMain();
                        },
                    },
                    {
                        label: 'Go to...',
                        click: async (scx, scy) => {
                            const golist = [
                                {
                                    label: 'Genomic loc',
                                    click: async (scx, scy) => {

                                        md = false;

                                        function parseTrackCoordinateInput(input) {
                                            if (input == null) return null;

                                            let raw = String(input).trim();
                                            if (!raw) return null;
                                            raw = raw
                                                .toLowerCase()
                                                .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, "-")
                                                .replace(/\s+/g, " ")
                                                .trim();

                                            raw = raw
                                                .replace(/\b(\d{1,3})(,\d{3})+\b/g, (m) => m.replace(/,/g, ""))
                                                .replace(/(\d),(\d{1,2})\b/g, "$1.$2");

                                            const matches = raw.match(/-?\d+(?:\.\d+)?/g);
                                            if (!matches || matches.length === 0) return null;

                                            const nums = matches
                                                .map(n => Math.floor(Number(n)))
                                                .filter(n => Number.isFinite(n));

                                            if (nums.length === 0) return null;

                                            if (nums.length === 1) {
                                                return { start: nums[0], end: -1 };
                                            }

                                            let start = nums[0];
                                            let end = nums[1];

                                            if (end < start) [start, end] = [end, start];

                                            return { start, end };
                                        }

                                        let coordinates = null;
                                        try {
                                            const arg = (graph && graph.graph) ? graph : { graph };
                                            const res = selectedTrack.gitVisibleTrackRange(arg);
                                            if (res && typeof res === "object") coordinates = res;
                                        } catch (e) {
                                            console.warn("Unable to get visible track range:", e);
                                        }

                                        if (!coordinates || coordinates.start == null || coordinates.end == null || coordinates === -1) {
                                            coordinates = selectedTrack.getTrackCoordinates
                                                ? selectedTrack.getTrackCoordinates()
                                                : { start: 0, end: -1 };
                                        }

                                        const start0 = Math.floor(Number(coordinates.start) || 0);
                                        const end0 = Math.floor(Number(coordinates.end));

                                        let windowWidth = (Number.isFinite(end0) && end0 >= 0) ? Math.max(1, end0 - start0) : 100;

                                        const centerposition = start0 + Math.floor(windowWidth / 2);

                                        let stringRepresentation = String(centerposition);

                                        setTimeout(async () => {
                                            let userInput = await prompt(
                                                "Position",
                                                ["Position"],
                                                { "Position": stringRepresentation },
                                                600,
                                                300
                                            );
                                            const positionStr =
                                                typeof userInput === "string"
                                                    ? userInput
                                                    : userInput?.Position;
                                            const parsed = parseTrackCoordinateInput(positionStr);
                                            if (parsed) {

                                                const targetCenter =
                                                    parsed.end < 0
                                                        ? parsed.start
                                                        : Math.floor((parsed.start + parsed.end) / 2);

                                                const newStart = Math.floor(targetCenter - windowWidth / 2);
                                                const newEnd = newStart + windowWidth;

                                                selectedTrack.setTrackCoordinatesAnimated(graph, newStart, newEnd, 3000);
                                            } else {
                                                console.warn("Invalid position input:", positionStr);
                                            }
                                        }, 1000);

                                    },
                                },
                                {
                                    label: 'Genomic Range',
                                    click: async (scx, scy) => {

                                        md = false;

                                        function parseTrackCoordinateInput(input) {
                                            if (input == null) return null;

                                            let raw = String(input).trim();
                                            if (!raw) return null;

                                            raw = raw
                                                .toLowerCase()
                                                .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, "-")
                                                .replace(/\s+/g, " ")
                                                .trim();

                                            raw = raw

                                                .replace(/\b(\d{1,3})(,\d{3})+\b/g, (m) => m.replace(/,/g, ""))

                                                .replace(/(\d),(\d{1,2})\b/g, "$1.$2");

                                            const matches = raw.match(/-?\d+(?:\.\d+)?/g);
                                            if (!matches || matches.length === 0) return null;

                                            const nums = matches
                                                .map(n => Math.floor(Number(n)))
                                                .filter(n => Number.isFinite(n));

                                            if (nums.length === 0) return null;

                                            if (nums.length === 1) {
                                                return { start: nums[0], end: -1 };
                                            }

                                            let start = nums[0];
                                            let end = nums[1];

                                            if (end < start) [start, end] = [end, start];

                                            return { start, end };
                                        }

                                        let coordinates = null;
                                        try {

                                            const arg = (graph && graph.graph) ? graph : { graph };

                                            const res = selectedTrack.gitVisibleTrackRange(arg);
                                            if (res && typeof res === "object") {
                                                coordinates = res;
                                            }
                                        } catch (e) {
                                            console.warn("Unable to get visible track range:", e);
                                        }

                                        if (!coordinates || coordinates.start == null || coordinates.end == null) {

                                            coordinates = selectedTrack.getTrackCoordinates
                                                ? selectedTrack.getTrackCoordinates()
                                                : { start: 0, end: -1 };
                                        }

                                        const start0 = Math.floor(Number(coordinates.start) || 0);
                                        const end0 = Math.floor(Number(coordinates.end));

                                        let stringRepresentation =
                                            Number.isFinite(end0) && end0 >= 0
                                                ? `${start0}:${end0}`
                                                : `${start0}`;

                                        setTimeout(async () => {
                                            let userInput = await prompt(
                                                "Ranage",
                                                ["Range"],
                                                { "Ranage": stringRepresentation },
                                                600,
                                                300
                                            );

                                            const thresholdStr =
                                                typeof userInput === "string"
                                                    ? userInput
                                                    : userInput?.Threshold;

                                            const parsed = parseTrackCoordinateInput(thresholdStr);

                                            if (parsed) {
                                                selectedTrack.setTrackCoordinatesAnimated(graph, parsed.start, parsed.end, 3000);
                                            } else {
                                                console.warn("Invalid track coordinate input:", thresholdStr);
                                            }

                                        }, 1000)

                                    },
                                },
                                {
                                    label: 'Next annotation',
                                    click: async (scx, scy) => {
                                        {

                                            function jumpCenterToAnnotation(graph, selectedTrack, ann) {
                                                if (!ann) return;

                                                const { start, end } = selectedTrack.gitVisibleTrackRange(graph);
                                                const span = (end >= 0) ? Math.max(1, end - start) : 0;

                                                const annXi = Number(ann.xi);
                                                const annXf = Number(ann.xf);
                                                const annMid = (Number.isFinite(annXi) && Number.isFinite(annXf))
                                                    ? (annXi + annXf) / 2
                                                    : (Number.isFinite(annXi) ? annXi : 0);

                                                let newStart, newEnd;
                                                if (end >= 0) {
                                                    newStart = Math.floor(annMid - span / 2);
                                                    newEnd = Math.floor(newStart + span);
                                                } else {
                                                    newStart = Math.floor(annMid);
                                                    newEnd = -1;
                                                }

                                                graph.setCenterMessage(ann.name || ann.label || ann.id || 'Annotation');

                                                selectedTrack.setTrackCoordinatesAnimated(graph, newStart, newEnd, 3000);
                                            }

                                            function openNearestAnnotationsMenu(graph, selectedTrack) {
                                                const { start, end } = selectedTrack.gitVisibleTrackRange(graph);
                                                const span = (end >= 0) ? Math.max(1, end - start) : 0;
                                                const centerX = (end >= 0) ? (start + span / 2) : start;

                                                const topTen = selectedTrack.getNearestAnnotations(null, centerX, 10) || [];

                                                if (!topTen.length) {
                                                    console.warn("No annotations available.");
                                                    showSideMenuDelayed([{ label: 'No annotations found', click: () => { } }]);
                                                    return;
                                                }

                                                const menuList = topTen.map((ann, idx) => {
                                                    const title =
                                                        ann.name ??
                                                        ann.label ??
                                                        ann.id ??
                                                        ann.type ??
                                                        `Annotation ${idx + 1}`;

                                                    const coords =
                                                        (ann.xi != null && ann.xf != null) ? ` [${ann.xi}-${ann.xf}]` : '';

                                                    return {
                                                        label: `${title}${coords}`,
                                                        click: () => jumpCenterToAnnotation(graph, selectedTrack, ann),
                                                    };
                                                });

                                                menuList.unshift({
                                                    label: `Nearest annotations to center (${Math.floor(centerX)})`,
                                                    click: () => { },
                                                });

                                                menuList.push({
                                                    label: 'Refresh menu',
                                                    click: () => openNearestAnnotationsMenu(graph, selectedTrack),
                                                });

                                                showSideMenuDelayed(menuList);
                                            }

                                            setTimeout(() => {
                                                openNearestAnnotationsMenu(graph, selectedTrack);
                                            }, 1000);
                                        }

                                    },
                                },
                                {
                                    label: "Nearest  motif",
                                    click: async (scx, scy) => {

                                        setTimeout(async () => {

                                            const user_entered_motif = await prompt(
                                                "Sequence (>4)",
                                                ["Sequence"],
                                                { "Sequence": "" },
                                                600,
                                                400
                                            );

                                            const seqs = selectedTrack.sequence;
                                            const startIndex = selectedTrack.tgraph.getxmin();

                                            function findMotifHits(sequence, motif, startIndex, { caseInsensitive = true, maxHits = 100 } = {}) {
                                                if (sequence == null) throw new Error("Track sequence is missing.");
                                                if (motif == null) throw new Error("Motif is required.");

                                                let seq = String(sequence);
                                                let m = String(motif).trim().replace(/\s+/g, "");

                                                if (!m) throw new Error("Motif is empty.");
                                                if (m.length <= 4) throw new Error("Motif must be longer than 4 characters.");

                                                if (caseInsensitive) {
                                                    seq = seq.toUpperCase();
                                                    m = m.toUpperCase();
                                                }

                                                const hits = [];
                                                let i = 0;

                                                while (hits.length < maxHits) {
                                                    const idx = seq.indexOf(m, i);
                                                    if (idx === -1) break;

                                                    const hitStart = startIndex + idx;
                                                    const hitEndInclusive = hitStart + m.length - 1;

                                                    hits.push({
                                                        xi: hitStart,
                                                        xf: hitEndInclusive,
                                                        offsetStart: idx,
                                                        offsetEndInclusive: idx + m.length - 1,
                                                        name: m,
                                                        label: `Motif ${m}`
                                                    });

                                                    i = idx + 1;
                                                }

                                                return { hits, truncated: hits.length === maxHits };
                                            }

                                            function nearestHits(hits, cursorCoord, n = 10) {
                                                const cursor = Number(cursorCoord);
                                                return hits
                                                    .slice()
                                                    .sort((a, b) => {
                                                        const am = (Number(a.xi) + Number(a.xf)) / 2;
                                                        const bm = (Number(b.xi) + Number(b.xf)) / 2;
                                                        const da = Math.abs(am - cursor);
                                                        const db = Math.abs(bm - cursor);
                                                        return da !== db ? da - db : (Number(a.xi) - Number(b.xi));
                                                    })
                                                    .slice(0, Math.min(n, hits.length));
                                            }

                                            function jumpCenterToRange(graph, selectedTrack, rangeLike) {
                                                if (!rangeLike) return;

                                                const { start, end } = selectedTrack.gitVisibleTrackRange(graph);
                                                const span = (end >= 0) ? Math.max(1, end - start) : 0;

                                                const annXi = Number(rangeLike.xi);
                                                const annXf = Number(rangeLike.xf);
                                                const annMid =
                                                    (Number.isFinite(annXi) && Number.isFinite(annXf))
                                                        ? (annXi + annXf) / 2
                                                        : (Number.isFinite(annXi) ? annXi : 0);

                                                let newStart, newEnd;
                                                if (end >= 0) {
                                                    newStart = Math.floor(annMid - span / 2);
                                                    newEnd = Math.floor(newStart + span);
                                                } else {
                                                    newStart = Math.floor(annMid);
                                                    newEnd = -1;
                                                }

                                                graph.setCenterMessage(rangeLike.name || rangeLike.label || rangeLike.id || "Motif");
                                                selectedTrack.setTrackCoordinatesAnimated(graph, newStart, newEnd, 3000);
                                            }

                                            const cursorCoord = (typeof scx === "number") ? scx : startIndex;

                                            const motif = user_entered_motif["Sequence"];
                                            const { hits, truncated } = findMotifHits(seqs, motif, startIndex, {
                                                caseInsensitive: true,
                                                maxHits: 100
                                            });

                                            if (!hits.length) {
                                                console.log(`No hits found for motif "${motif}"`);
                                                return;
                                            }

                                            const nearest10 = nearestHits(hits, cursorCoord, 10);

                                            const menuItems = nearest10.map((h, idx) => {
                                                const mid = (Number(h.xi) + Number(h.xf)) / 2;
                                                const dist = Math.abs(mid - cursorCoord);

                                                return {
                                                    label: `#${idx + 1}${h.xi}–${h.xf} (Δ${Math.floor(dist)})`,
                                                    click: () => jumpCenterToRange(graph, selectedTrack, h)
                                                };
                                            });

                                            if (truncated) {
                                                menuItems.push({
                                                    label: "Note: total hits capped at 100",
                                                    click: () => { }
                                                });
                                            }
                                            if (__menuAllowedOnTap()) showSideMenuDelayed(menuItems);

                                        }, 1300)

                                    }

                                }
                                ,
                                {
                                    label: 'Next snp|indel',
                                    click: async (scx, scy) => {
                                        {
                                            function jumpCenterToSnp(graph, selectedTrack, snp) {
                                                if (!snp) return;

                                                const { start, end } = selectedTrack.gitVisibleTrackRange(graph);
                                                const span = (end >= 0) ? Math.max(1, end - start) : 0;

                                                const xi = Number(snp.xi);
                                                const xf = Number(snp.xf);

                                                const mid = (Number.isFinite(xi) && Number.isFinite(xf))
                                                    ? (xi + xf) / 2
                                                    : (Number.isFinite(xi) ? xi : (Number.isFinite(xf) ? xf : 0));

                                                let newStart, newEnd;
                                                if (end >= 0) {
                                                    newStart = Math.floor(mid - span / 2);
                                                    newEnd = Math.floor(newStart + span);
                                                } else {
                                                    newStart = Math.floor(mid);
                                                    newEnd = -1;
                                                }

                                                const title =
                                                    snp.name ??
                                                    snp.label ??
                                                    snp.id ??
                                                    snp.rsid ??
                                                    snp.type ??
                                                    'SNP';

                                                graph.setCenterMessage(title);

                                                selectedTrack.setTrackCoordinatesAnimated(graph, newStart, newEnd, 3000);
                                            }

                                            function openNearestSnpsMenu(graph, selectedTrack) {
                                                const { start, end } = selectedTrack.gitVisibleTrackRange(graph);
                                                const span = (end >= 0) ? Math.max(1, end - start) : 0;
                                                const centerX = (end >= 0) ? (start + span / 2) : start;

                                                const topTen = selectedTrack.getNearestSnpindels(centerX, graph, 10) || [];

                                                if (!topTen.length) {
                                                    console.warn("No SNPs available.");
                                                    showSideMenuDelayed([{ label: 'No SNPs found', click: () => { } }]);
                                                    return;
                                                }

                                                const menuList = topTen.map((snp, idx) => {
                                                    const title =
                                                        snp.name ??
                                                        snp.label ??
                                                        snp.id ??
                                                        snp.rsid ??
                                                        snp.type ??
                                                        `SNP ${idx + 1}`;

                                                    const coords =
                                                        (snp.xi != null && snp.xf != null) ? ` ` :
                                                            (snp.xi != null) ? ` [${snp.xi}]` :
                                                                '';

                                                    const extra =
                                                        (snp.ref != null && snp.alt != null) ? ` ${snp.ref}>${snp.alt}` : '';

                                                    return {
                                                        label: `${title}${coords}${extra}`,
                                                        click: () => jumpCenterToSnp(graph, selectedTrack, snp),
                                                    };
                                                });

                                                menuList.push({
                                                    label: 'Refresh menu',
                                                    click: () => openNearestSnpsMenu(graph, selectedTrack),
                                                });

                                                menuList.push({
                                                    label: 'Close menu',
                                                    click: () => {
                                                        graph.showSideMenu(null)
                                                    },
                                                });
                                                showSideMenuDelayed(menuList);
                                            }
                                            setTimeout(() => {
                                                openNearestSnpsMenu(graph, selectedTrack);
                                            }, 1000);
                                        }
                                    },
                                }

                            ]
                            showSideMenuDelayed(golist);
                        },

                    },
                    {
                        label: "Draw",
                        click: async (scx, scy) => {
                            const ssubmenu = [
                                {
                                    label: `Draw text`,
                                    click: async () => {
                                        setTimeout(async () => {
                                            await exec('baja/manchester/menu/text-box-action.js', graph)
                                            graph.showSideMenu(null);
                                        }, 400)
                                    }
                                },
                                {
                                    label: `Rectangle`,
                                    click: async () => {
                                        setTimeout(async () => {

                                            await exec('baja/manchester/menu/draw-rect-action.js', graph)
                                            graph.showSideMenu(null);
                                        }, 400)

                                    }
                                }, {
                                    label: `Oval`,
                                    click: async () => {
                                        setTimeout(async () => {

                                            await exec('baja/manchester/menu/draw-oval-action.js', graph)
                                            graph.showSideMenu(null);
                                        }, 400)

                                    }
                                },
                                {
                                    label: `Arrow`,
                                    click: async () => {
                                        setTimeout(async () => {
                                            await exec('baja/manchester/menu/draw-line-action.js', graph)
                                            graph.showSideMenu(null);
                                        }, 400)

                                    }
                                },
                                // only when there are compounds (in the selected window, if any)
                                ...(__scopeCs.length ? [{
                                    label: `Highlight Compounds`,
                                    click: async () => {
                                        graph.setMessage(" Highlight compounds ")
                                        for (let t of graph.track) {
                                            t.quickHighlightOligos();
                                        }
                                        graph.showSideMenu(null);
                                    }
                                }] : [])

                            ];

                            showSideMenuDelayed(ssubmenu);

                        }
                    },
                    {
                        label: "Chemistry",
                        click: async (scx, scy) => {
                            graph.setMessage("Loading chemistry database...");
                            const selected = async (v) => {
                                graph.props.selected_chemistry = v;
                                setTimeout(async () => {
                                    await exec('baja/manchester/menu/compound-editor.js', graph, genegraph_panel_layout);
                                    graph.setMessage(" Chemistry selected : " + graph.props.selected_chemistry.name);
                                }, 1000);
                            };
                            let submenus = []
                            let ChemistryTemplateDB = await exec('baja/chem/chem-template-repo.js');
                            let cdb = await new ChemistryTemplateDB();
                            let l = await cdb.load();
                            let designs = [];
                            let content = {};
                            for (let li of l) {
                                if (li && li.name != null) {
                                    designs.push(li.name);
                                    content[li.name] = li.description || '';
                                    submenus.push({
                                        label: li.name,
                                        click: async (scx, scy) => {
                                            selected(li)
                                            graph.showSideMenu(null)
                                        }
                                    })
                                }
                            }
                            showSideMenuDelayed(submenus)
                        }
                    }, {
                        label: "Design ▸",
                        click: async (scx, scy) => {
                            // Design menu extracted to a standalone module so the info-panel
                            // Tracks child menu (gene.js openTracks) opens the identical designer.
                            try { await exec('baja/manchester/menu/track-design-menu.js', graph, selectedTrack, genegraph_panel_layout); } catch (e) { }
                        }
                    },
                    // annotations_menu removed — annotations are now their own type in
                    // the selection window.
                    ...golist,
                    {
                        label: 'Export',
                        click: async () => {
                            // Side menu to export track features: BED, oligos
                            // (FASTA / HELM / IDT), primers (CSV for Excel).
                            await exec('baja/manchester/menu/track-export-menu.js', graph, genegraph_panel_layout, selectedTrack);
                        },
                        move: () => { }
                    },
                    // Only when there are compounds to price (in the selected window, if any).
                    ...(__scopeCs.length ? [{
                        label: 'Synthesis cost',
                        click: async () => {
                            // What the compounds on this track cost to make, priced per
                            // 78-well plate at 250 nmol.
                            await exec('baja/manchester/menu/synthesis-cost.js', graph, selectedTrack, genegraph_panel_layout);
                        },
                        move: () => { }
                    }] : []),
                    {
                        label: 'Layers ▸',
                        click: async (scx, scy) => {

                            // The three actions below EDIT layers that already exist. Offering
                            // them on a track with none is a menu describing work that cannot be
                            // done: each one opened, checked, and closed again with "that track
                            // has no layers" -- an answer the menu had before it was clicked and
                            // could have given by not being there.
                            //
                            // Counted once, here, because the menu is rebuilt each time it opens,
                            // so this is as current as anything the items could read for
                            // themselves. The guards inside them stay: a layer can be removed by
                            // something else while the menu sits open, and the last one deleted
                            // must not leave a live Delete behind it.
                            //
                            // The loaders below are untouched -- Data, Models and New ADD layers,
                            // which is exactly what a track with none needs offered.
                            const __layerCount = ((selectedTrack && selectedTrack.track_layers) || []).length;
                            const golist = [
                                ...(__layerCount ? [
                                {
                                    // Edit the layers this track ALREADY has: show/hide, remove,
                                    // interaction, background, per layer and in bulk.
                                    //
                                    // Through track-layers-side-menu.js rather than the full-panel
                                    // editor: that one mounts its panel with
                                    // clearComponent('mainPanel') + setComponent, and the editor
                                    // stashes its own layout there, so it blanked the canvas behind
                                    // the menu -- the same fault just fixed in patents.js. The side
                                    // menu leaves the canvas alone.
                                    label: 'Edit...',
                                    move: () => { },
                                    click: async () => {
                                        graph.showSideMenu(null);
                                        if (!selectedTrack) {
                                            try { graph.setResultMessage(' No track to edit layers on. '); } catch (e) { }
                                            return;
                                        }
                                        const n = ((selectedTrack.track_layers || []).length);
                                        if (!n) {
                                            try { graph.setResultMessage(' ' + (selectedTrack.name || 'That track') + ' has no layers yet. '); } catch (e) { }
                                            return;
                                        }
                                        await exec('baja/manchester/menu/track-layers-side-menu.js',
                                            selectedTrack, genegraph_panel_layout, graph);
                                    }
                                },
                                {
                                    // GREYING FROM THE TRACK MENU, which is where somebody is
                                    // standing when a track has four layers drawn over each
                                    // other and they want to read what is underneath. It was
                                    // only inside Edit..., which is a menu about editing
                                    // layers one at a time; this is about the track as a
                                    // whole, so it sits beside the other whole-track actions.
                                    //
                                    // THIS track only, and the same row takes it back. Nothing
                                    // is hidden or removed: the layers stay drawn, in grey at
                                    // low opacity, so what was covering the track is still
                                    // there to be read against.
                                    label: (((selectedTrack && selectedTrack.track_layers) || [])
                                        .some((l) => l && l.muted))
                                        ? 'Layers back to colour'
                                        : 'Grey out all layers on this track',
                                    move: () => { },
                                    click: async () => {
                                        graph.showSideMenu(null);
                                        if (!selectedTrack) {
                                            try { graph.setResultMessage(' No track to grey layers on. '); } catch (e) { }
                                            return;
                                        }
                                        const greyed = ((selectedTrack.track_layers || [])
                                            .some((l) => l && l.muted));
                                        await exec('baja/bio/layers/focus-layer.js', graph, null,
                                            greyed ? { track: selectedTrack }
                                                : { all: true, track: selectedTrack });
                                    }
                                },
                                {
                                    // Pick a layer by NAME and remove it. The layers on a track
                                    // are what the data and model runs left behind, and until now
                                    // the only way to take one off was the layer editor.
                                    label: 'Delete layer ▸',
                                    move: () => { },
                                    click: () => {
                                        const layers = (selectedTrack && selectedTrack.track_layers) || [];
                                        if (!layers.length) {
                                            graph.showSideMenu(null);
                                            try { graph.setResultMessage(' ' + ((selectedTrack && selectedTrack.name) || 'That track') + ' has no layers. '); } catch (e) { }
                                            return;
                                        }
                                        const nameOf = (l, i) => ('' + ((l && (l.name || l.data_type || l.attribution_type)) || ('layer ' + (i + 1))));
                                        const items = layers.map((l, i) => ({
                                            label: nameOf(l, i),
                                            move: () => { },
                                            click: () => {
                                                graph.showSideMenu(null);
                                                // History first: removing a layer discards whatever
                                                // the run that produced it computed, and re-running
                                                // it can be a minute of python.
                                                try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
                                                try {
                                                    selectedTrack.track_layers = (selectedTrack.track_layers || []).filter((x) => x !== l);
                                                } catch (e) { }
                                                try { if (graph.wake) graph.wake(); } catch (e) { }
                                                try { graph.setResultMessage(' Removed layer "' + nameOf(l, i) + '". '); } catch (e) { }
                                            }
                                        }));
                                        items.push({ label: '‹ Back', move: () => { }, click: () => { showSideMenuDelayed(golist, undefined, undefined, 'Layers ▸'); } });
                                        graph.showSideMenu(items, null, 'Delete layer ▸');
                                    }
                                },
                                {
                                    // All of them, behind a confirmation. This is the one action
                                    // here that cannot be undone by repeating a menu click.
                                    label: 'Delete all layers on this track',
                                    move: () => { },
                                    click: () => {
                                        const layers = (selectedTrack && selectedTrack.track_layers) || [];
                                        const n = layers.length;
                                        if (!n) {
                                            graph.showSideMenu(null);
                                            try { graph.setResultMessage(' ' + ((selectedTrack && selectedTrack.name) || 'That track') + ' has no layers. '); } catch (e) { }
                                            return;
                                        }
                                        graph.showSideMenu([
                                            {
                                                label: 'Yes, remove ' + n + ' layer' + (n === 1 ? '' : 's'),
                                                move: () => { },
                                                click: () => {
                                                    graph.showSideMenu(null);
                                                    try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
                                                    try { selectedTrack.track_layers = []; } catch (e) { }
                                                    try { if (graph.wake) graph.wake(); } catch (e) { }
                                                    try { graph.setResultMessage(' Removed ' + n + ' layer' + (n === 1 ? '' : 's') + ' from ' + ((selectedTrack && selectedTrack.name) || 'the track') + '. '); } catch (e) { }
                                                }
                                            },
                                            { label: 'Cancel', move: () => { }, click: () => { showSideMenuDelayed(golist, undefined, undefined, 'Layers ▸'); } }
                                        ], null, 'Remove all layers ▸');
                                    }
                                }
                                ] : []),
                                {
                                    // The library of data classes that can become layers —
                                    // RNASeq opens the RNASeq Library, which loads a chosen
                                    // dataset onto every track on the board.
                                    label: 'Data Resources...',
                                    move: () => { },
                                    click: async () => {
                                        graph.showSideMenu(null);
                                        await exec('baja/data/data-resources-library.js', graph, genegraph_panel_layout, selectedTrack ? [selectedTrack] : []);
                                    }
                                },
                                {
                                    // Classes of data that become track layers. RNASeq descends
                                    // species -> tissue -> dataset; the library view lists every
                                    // dataset with a description.
                                    // Same as the Layers ▸ Data node above: straight to the
                                    // Data Resources Library.
                                    label: 'Data...',
                                    move: () => { },
                                    click: async () => {
                                        graph.showSideMenu(null);
                                        await exec('baja/data/data-resources-library.js', graph, genegraph_panel_layout, selectedTrack ? [selectedTrack] : []);
                                    }
                                },
                                {
                                    // Predictive models that write their output onto tracks as
                                    // layers. Same entry points as the Predictive-models toolbar
                                    // (baja/ml/predictive-models-toolbar.js).
                                    // Same as the Layers ▸ Models node above: straight to the
                                    // ML Models Library.
                                    label: 'Models...',
                                    move: () => { },
                                    click: async () => {
                                        graph.showSideMenu(null);
                                        // From a TRACK menu: this track is the target, so it is passed in rather than
                                        // left to be guessed from the selection.
                                        await exec('baja/ml/models-library.js', graph, genegraph_panel_layout, selectedTrack ? [selectedTrack] : []);
                                    }
                                },
                                {
                                    // One click to the secretion model, which is the layer most
                                    // often wanted straight off a selection. The card in the ML
                                    // Models Library is the same run with the documentation
                                    // attached; this skips the catalogue.
                                    label: 'Secretion profile',
                                    move: () => { },
                                    click: async () => {
                                        // Captured BEFORE the menu closes: selectedTrack is the
                                        // hover target and dismissing the menu can clear it, which
                                        // left the runner with no track and waiting for a click
                                        // that the re-armed hover handler swallowed.
                                        let __t = selectedTrack;
                                        if (!__t) {
                                            try {
                                                const sel = (graph.track || []).filter((k) => k && k.showResizeBar);
                                                if (sel.length === 1) __t = sel[0];
                                            } catch (e) { }
                                        }
                                        graph.showSideMenu(null);
                                        try {
                                            await exec('baja/bio/protein/secretion-profile.js', graph,
                                                genegraph_panel_layout,
                                                __t ? [__t] : [], null, 'light_hm');
                                        } catch (e) {
                                            // A module that fails to load used to reject into
                                            // nothing, so the item looked inert.
                                            try { graph.setMessage(' Secretion profile failed to load: ' + e + ' '); } catch (e2) { }
                                        }
                                    }
                                },
                                {
                                    label: 'New...',
                                    click: () => {
                                        let data_menu = []
                                        let data_items = window['env']['data']

                                        // These load straight onto THE TRACK THIS MENU BELONGS TO.
                                        // The track is passed as a one-element list, which is the
                                        // contract every loader now takes, so there is no click to
                                        // pick a track: the user already picked it by opening this
                                        // menu. Each loader clips to markstart..markend on its own,
                                        // so a track with a selected sequence gets the layer over
                                        // that sequence only.
                                        const __only = () => (selectedTrack ? [selectedTrack] : []);
                                        const __runData = async (fn) => {
                                            graph.clearMouseListeners();
                                            graph.setMouseMode('navigate');
                                            graph.showSideMenu(null);
                                            try { await fn(); } catch (e) {
                                                try { graph.setResultMessage(' Could not load: ' + e + ' '); } catch (e2) { }
                                            }
                                        };
                                        for (const __m of [
                                            { label: 'Validated miRNA sites (strong evidence)', key: 'mirtarbase10_strong' },
                                            { label: 'All reported miRNA sites (incl. CLIP)', key: 'mirtarbase10_all' }
                                        ]) {
                                            data_menu.push({
                                                'label': __m.label, click: () => __runData(async () => {
                                                    const SETS = await exec('baja/data/layer-sets.js');
                                                    await exec('baja/data/bed-hits.js', graph, genegraph_panel_layout,
                                                        SETS[__m.key], __only());
                                                })
                                            });
                                        }
                                        data_menu.push({
                                            'label': 'Variants ▸', click: () => {
                                                // The sources, then the load. Same four databases the
                                                // Data library offers, pointed at THIS track.
                                                const host = (window['env'] && window['env']['apiUrl']) || window.location.origin;
                                                const SRC = [
                                                    { db: 'clinvar', label: 'ClinVar' },
                                                    { db: 'dbsnp', label: 'dbSNP' },
                                                    { db: 'gnomad', label: 'gnomAD' },
                                                    { db: 'cosmic', label: 'COSMIC' }
                                                ];
                                                graph.showSideMenu(SRC.map((v) => ({
                                                    label: v.label, move: () => { },
                                                    click: () => __runData(async () => {
                                                        await exec('baja/data/load-variants.js', host, graph,
                                                            genegraph_panel_layout, v.db, v.label, true, __only());
                                                    })
                                                })).concat([
                                                    {
                                                        label: 'Describe a variant…', move: () => { },
                                                        click: () => __runData(async () => {
                                                            await exec('baja/data/variant-from-prompt.js', host, graph, genegraph_panel_layout, __only());
                                                        })
                                                    },
                                                    { label: '‹ Back', move: () => { }, click: () => { try { graph.showSideMenu(null); } catch (e) { } } }
                                                ]),
                                                    null, 'Variant sources ▸');
                                            }
                                        });
                                        data_menu.push({
                                            'label': 'Patents', click: () => __runData(async () => {
                                                await exec('baja/data/patents.js', graph, genegraph_panel_layout, __only());
                                            })
                                        });
                                        data_menu.push({
                                            'label': 'RNASeq…', click: () => __runData(async () => {
                                                await exec('baja/data/rnaseq-library.js', graph, genegraph_panel_layout, __only());
                                            })
                                        });
                                        // Conservation is off until the phyloP / phastCons bigwigs are in
                                        // BIG_DATA -- there are none on this deployment, so the loader
                                        // could only ever open an empty browser. Say so instead of
                                        // opening it; the exec line stays one edit away.
                                        data_menu.push({
                                            'label': 'Conservation (coming soon)', click: () => {
                                                try { graph.showSideMenu(null); } catch (e) { }
                                                try { graph.setResultMessage(' Conservation data is coming soon. '); } catch (e) { }
                                            }
                                        });
                                        data_menu.push({
                                            'label': 'Data Library…', click: () => __runData(async () => {
                                                await exec('baja/data/data-resources-library.js', graph, genegraph_panel_layout, __only());
                                            })
                                        });

                                        data_menu.push({
                                            'label': 'My data', click: async (scx, scy) => {
                                                graph.clearMouseListeners();
                                                graph.setMouseMode('navigate')
                                                await exec('baja/data/my-data.js', graph, genegraph_panel_layout)
                                                graph.showSideMenu(null);

                                            }
                                        })
                                        if (data_items) {
                                            for (let d of data_items) {
                                                data_menu.push({
                                                    'label': d.label, click: async (scx, scy) => {
                                                        graph.clearMouseListeners();
                                                        graph.setMouseMode('navigate')
                                                        await exec(d.script, d.data, d.server, graph, genegraph_panel_layout)
                                                        graph.showSideMenu(null);

                                                    }
                                                })
                                            }
                                        }
                                        showSideMenuDelayed(data_menu);
                                    }
                                },
                            ]
                            golist.push({
                                label: selectedTrack.showLayers ? 'Hide' : 'Show',
                                click: () => {
                                    selectedTrack.showLayers = !selectedTrack.showLayers;
                                    graph.rescale();
                                }
                            });

                            setTimeout(() => {
                                showSideMenuDelayed(golist);

                            }, 100)

                        },
                    },
                ]
                let gfs = graph.getStructure(x, y);
                for (let g of gfs) {
                    let gm_ = {
                        label: ' Remove obj: ' + g.name, click: () => {
                            graph.showSideMenu(null)
                            let zoom_to = {
                                wid: 'card',
                                componentRef: 'bottomPanel',
                                height: '200px',
                                data: {
                                    height: '200px',
                                    cards: [
                                        [
                                            {
                                                'title': ' ', 'body': ``
                                                ,
                                                'width': '90%',
                                                'component':
                                                {
                                                    wid: 'html',
                                                    data: '<font color=red> Remove this drawing object? </font>'
                                                }
                                            },
                                            {
                                                'title': '',
                                                'width': '100%',
                                                'component': {
                                                    wid: 'mt-button', data: {
                                                        buttons: [
                                                            {
                                                                label: 'Yes', ionFunction: createIonFunction(() => {
                                                                    graph.currentShape = null;
                                                                    graph.removeShape(g);
                                                                    hideAllModal();
                                                                    graph.showSideMenu(null)
                                                                })
                                                            },
                                                            {
                                                                label: 'Cancel', ionFunction: createIonFunction(() => {
                                                                    hideAllModal();
                                                                    graph.showSideMenu(null)

                                                                })
                                                            }
                                                        ]
                                                    }
                                                }
                                            }
                                        ]]
                                }
                            }
                            showModal(zoom_to)
                        }
                    }
                    let gm_2 = {
                        label: ' Edit obj: ' + g.name, click: () => {
                            graph.showSideMenu(null)
                            let zoom_to = {
                                wid: 'card',
                                componentRef: 'bottomPanel',
                                height: '200px',
                                data: {
                                    height: '200px',
                                    cards: [
                                        [
                                            {
                                                'title': ' ', 'body': ``
                                                ,
                                                'width': '90%',
                                                'component':
                                                {
                                                    wid: 'html',
                                                    data: '<font color=red> Edit object </font>'
                                                }
                                            },
                                            {
                                                'title': '',
                                                'width': '100%',
                                                'component': {
                                                    wid: 'mt-button', data: {
                                                        buttons: [
                                                            {
                                                                label: 'Yes', ionFunction: createIonFunction(() => {
                                                                    graph.currentShape = null;
                                                                    graph.removeShape(g);
                                                                    hideAllModal();
                                                                    graph.showSideMenu(null)
                                                                })
                                                            },
                                                            {
                                                                label: 'Cancel', ionFunction: createIonFunction(() => {
                                                                    hideAllModal();
                                                                    graph.showSideMenu(null)

                                                                })
                                                            }
                                                        ]
                                                    }
                                                }
                                            }
                                        ]]
                                }
                            }
                            showModal(zoom_to)
                        }
                    }

                    track_list.push(gm_)
                    track_list.push(gm_2)

                }
                track_list.push({
                    label: 'Delete track',
                    click: async () => {
                        // THE MENU IS CLOSED FIRST, THEN THE QUESTION IS ASKED. This waited a
                        // flat second before doing anything, so pressing Delete looked like
                        // pressing nothing, and the confirmation then arrived after the hand
                        // had moved on. The wait was standing in for closing the menu, which
                        // is what it should have done; a deferral to the next tick is all the
                        // modal needs to land above a menu that is already going away.
                        try { graph.showSideMenu(null); } catch (e) { }
                        const name = (selectedTrack && selectedTrack.name) || 'this track';
                        setTimeout(async () => {
                            graph.pushOntoHistory()
                            // NAMED, because the track menu can be opened from the selection
                            // box as well as from the track, and "this" is then whichever
                            // track the box had, which is not always the one being looked at.
                            let confirm = await exec('baja/lib/confirm.js',
                                'Delete ' + name + '? Undo puts it back.', async () => {
                                    graph.removeTrack(selectedTrack)
                                    graph.setMouseMode('navigate')
                                })
                            showModal(confirm)
                        }, 0)
                    }
                })
                // Oligo and amplicon options are no longer shown from hover — they are
                // attached, grouped by object type, in the selection window instead.
                // MODIFY THE WHOLE TRACK, described in words -- the same tool the selected
                // sequence menu offers for a span, given no range at all. One implementation
                // for both, so the checks on what comes back, the confirmation of what will
                // change and the single Undo are the same wherever it is asked for.
                //
                // Offered only when there is a sequence to change. A long track is not
                // refused here: the tool says what the limit is and what to do instead, which
                // is better than a menu item that is missing for a reason nobody can see.
                try {
                    if (selectedTrack && typeof selectedTrack.sequence === 'string' && selectedTrack.sequence.length) {
                        track_list.push({
                            label: 'Modify\u2026',
                            move: () => { },
                            click: async () => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                try {
                                    await exec('baja/manchester/menu/modify-sequence-tool.js', graph, selectedTrack, null);
                                } catch (e) {
                                    try { graph.setMessage(' The modification could not be made: ' + (e && e.message ? e.message : e) + ' '); } catch (e2) { }
                                }
                            }
                        });
                    }
                } catch (e) { }

                // Track-related items float to the top (stable within each group);
                // compound/chemistry/drawing items follow below.
                // If the track has introns, offer to build a spliced mRNA track — but
                // not for a track that is already an mRNA (track_type === 'CDNA').
                try {
                    if (selectedTrack && selectedTrack.track_type !== 'CDNA' && selectedTrack.containsIntrons && selectedTrack.containsIntrons()) {
                        track_list.push({
                            label: 'Convert to mRNA',
                            click: async () => {
                                graph.showSideMenu(null);
                                const st = selectedTrack;
                                if (!st) return;
                                if (!st.sequence) { try { graph.setResultMessage(' No sequence to splice into mRNA. '); } catch (e) { graph.setMessage(' No sequence to splice into mRNA.'); } return; }
                                let track;
                                try { track = st.createTrackFromAnnotation('CDNA'); } catch (e) { try { graph.setResultMessage(' Could not build mRNA: ' + e + ' '); } catch (e2) { graph.setMessage(' Could not build mRNA: ' + e); } return; }
                                if (!track) { try { graph.setResultMessage(' Could not build the mRNA track. '); } catch (e) { graph.setMessage(' Could not build mRNA track.'); } return; }
                                try { if (st.snpindels && st.snpindels.length > 0) { track.liftSnpindels(); track.targetPhase = st.targetPhase; } } catch (e) { }
                                try { if (st.oligos && st.oligos.length > 0) track.liftCompounds(); } catch (e) { }
                                try { if (st.plots && st.plots.length > 0) track.liftPlots(); } catch (e) { }
                                graph.track.push(graph.ensureUniqueTrackName ? graph.ensureUniqueTrackName(track) : track);
                                graph.clearMouseListeners('baja/manchester/menu/mouse-over-highlight.js');
                                graph.deselectAllTracks();
                                try { track.select(); } catch (e) { }
                                // grid || tgraph. The Track that createTrackFromAnnotation builds
                                // carries a GRID (baja/bio/track-flexi.js), so reading .tgraph
                                // threw straight into this catch and the camera never moved to
                                // the new track. It was being created every time -- off screen,
                                // with the only word about it going to setMessage, which the
                                // canvas does not draw. Nothing appeared to happen.
                                try {
                                    const ax = track.grid || track.tgraph;
                                    if (ax) graph.animateTo(ax.xi - 100, ax.xi + ax.width + 100, ax.Y(-3), ax.Y(3));
                                } catch (e) { }
                                const __done = ' Created ' + (track.name || 'an mRNA track') + ' from ' + (st.name || 'track') + '. ';
                                try { graph.setResultMessage(__done); } catch (e) { graph.setMessage(__done); }
                            },
                            move: () => { }
                        });
                    }
                } catch (e) { }

                // PROTEIN DOMAINS (CDD), AS A LAYER. Offered only on a track that has a
                // protein, and worded so the two scopes are not a guess: this track, or every
                // coding track on the board -- which is what "make sure they are all mapped"
                // means and is otherwise a click per track.
                //
                // A LAYER rather than annotations (which is what protein-domains.js adds):
                // a layer toggles, reorders and deletes in one go through the layer menu,
                // where domains mixed into the track's own annotations cannot be hidden
                // without hiding real ones, and are saved as though someone drew them.
                try {
                    const __hasPeptide = (t) => {
                        try {
                            if (!t) return false;
                            if (t.orf && t.orf.cdsi && t.orf.cdsi.length) return true;
                            return ('' + (t.getProteinSequence ? t.getProteinSequence() : '')).length >= 3;
                        } catch (e) { return false; }
                    };
                    if (__hasPeptide(selectedTrack)) {
                        const __coding = ((graph && graph.track) || []).filter(__hasPeptide);
                        track_list.push({
                            label: 'Protein domains (CDD) \u25b8',
                            __sortAs: 'Protein domains (CDD) \u25b8',
                            move: () => { },
                            click: async (scx, scy) => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                const st = selectedTrack;
                                const run = async (list, redo) => {
                                    try {
                                        await exec('baja/bio/protein/cdd-domain-layer.js', graph,
                                            genegraph_panel_layout, list, { redo: !!redo });
                                    } catch (e) {
                                        try { graph.setResultMessage(' Domain search failed: ' + (e && e.message ? e.message : e) + ' '); } catch (e2) { }
                                    }
                                };
                                const items = [
                                    { label: 'On this track', move: () => { }, click: async () => run([st], false) }
                                ];
                                if (__coding.length > 1) {
                                    items.push({
                                        label: 'On all coding tracks (' + __coding.length + ')',
                                        move: () => { }, click: async () => run(__coding, false)
                                    });
                                }
                                items.push({ type: 'separator' });
                                items.push({
                                    label: 'Search again on this track',
                                    move: () => { }, click: async () => run([st], true)
                                });
                                try {
                                    await exec('baja/manchester/menu/popup-menu.js', graph, items, scx, scy,
                                        { title: 'Protein domains \u00b7 ' + ((st && st.name) || 'Track') });
                                } catch (e) { }
                            }
                        });
                    }
                } catch (e) { }

                // LINEAR MOTIFS (ELM), the sibling of the domains entry above and placed
                // beside it because the question is the same shape: "what is annotated on this
                // peptide". What it adds is the variant arm.
                //
                // A domain search is one answer. A motif search is a RANKED answer with a
                // threshold, because a protein of any size matches hundreds of motif patterns
                // by chance. So the entries say what they will draw: "scoring 0.5 and above"
                // rather than "motifs", and the layer's own callout repeats the count it hid.
                //
                // "With a variant" is the entry that does something the domain layer cannot:
                // it scans the mutated sequence too and paints what the variant CREATES and
                // DESTROYS in their own layers. Variants already on the track are picked up
                // without asking, but only where they carry a protein consequence; this
                // prompt is for trying one that is not on the track yet.
                try {
                    const __hasPep = (t) => {
                        try {
                            if (!t) return false;
                            if (t.orf && t.orf.cdsi && t.orf.cdsi.length) return true;
                            return ('' + (t.getProteinSequence ? t.getProteinSequence() : '')).length >= 3;
                        } catch (e) { return false; }
                    };
                    if (__hasPep(selectedTrack)) {
                        const __coding2 = ((graph && graph.track) || []).filter(__hasPep);
                        track_list.push({
                            label: 'Linear motifs (ELM) \u25b8',
                            __sortAs: 'Linear motifs (ELM) \u25b8',
                            move: () => { },
                            click: async (scx, scy) => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                const st = selectedTrack;
                                const run = async (list, opts) => {
                                    try {
                                        await exec('baja/bio/protein/slim-motif-layer.js', graph,
                                            genegraph_panel_layout, list, opts || {});
                                    } catch (e) {
                                        try { graph.setResultMessage(' Motif scan failed: ' + (e && e.message ? e.message : e) + ' '); } catch (e2) { }
                                    }
                                };
                                const items = [
                                    { label: 'On this track (scoring 0.5 and above)', move: () => { },
                                      click: async () => run([st], { redo: true }) },
                                    { label: 'On this track, everything found', move: () => { },
                                      click: async () => run([st], { redo: true, minScore: 0 }) }
                                ];
                                if (__coding2.length > 1) {
                                    items.push({
                                        label: 'On all coding tracks (' + __coding2.length + ')',
                                        move: () => { }, click: async () => run(__coding2, {})
                                    });
                                }
                                items.push({ type: 'separator' });
                                // THE ONE ANNOTATION THAT CAME FROM NOWHERE ELSE: the one
                                // in your head. Everything else on a track arrived from a
                                // file, a database or a scan.
                                items.push({
                                    label: 'Draw an annotation you describe\u2026',
                                    move: () => { },
                                    click: async () => {
                                        try {
                                            await exec('baja/bio/annotate/annotation-from-prompt.js',
                                                graph, st, {});
                                        } catch (e) {
                                            try {
                                                graph.setResultMessage(' That could not be drawn: '
                                                    + (e && e.message ? e.message : e) + ' ');
                                            } catch (e2) { }
                                        }
                                    }
                                });
                                items.push({ type: 'separator' });
                                // THE REPORT, not a layer. The layers answer "where on this
                                // protein"; a reader asking what a set of variants does needs
                                // the rows themselves: sortable, searchable, and leaving the
                                // screen as a file rather than as a screenshot.
                                items.push({
                                    label: 'Motif impact report\u2026',
                                    move: () => { },
                                    click: async () => {
                                        try {
                                            await exec('baja/bio/protein/motif-impact-view.js',
                                                graph, st, {});
                                        } catch (e) {
                                            try {
                                                graph.setResultMessage(' The motif impact report failed: '
                                                    + (e && e.message ? e.message : e) + ' ');
                                            } catch (e2) { }
                                        }
                                    }
                                });
                                items.push({ type: 'separator' });
                                items.push({
                                    label: 'With a variant\u2026',
                                    move: () => { },
                                    click: async () => {
                                        let v = null;
                                        try {
                                            v = await exec('baja/lib/prompt-text.js', {
                                                title: 'Linear motifs \u00b7 variant',
                                                message: 'Protein-space substitutions, comma separated, against this '
                                                    + 'track\'s own translation. The scan paints what each one creates '
                                                    + 'and destroys. A variant whose wild-type residue does not match '
                                                    + 'the sequence is reported, not drawn.',
                                                placeholder: 'R578C, S577A',
                                                action: 'Scan',
                                                historyKey: 'slim-motif-variants'
                                            });
                                        } catch (e) { v = null; }
                                        if (v == null) return;
                                        const vars = ('' + v).split(/[,;\s]+/).filter(Boolean);
                                        if (!vars.length) return;
                                        await run([st], { redo: true, variants: vars, minScore: 0.5 });
                                    }
                                });
                                items.push({
                                    label: 'Scan again on this track',
                                    move: () => { }, click: async () => run([st], { redo: true })
                                });
                                try {
                                    await exec('baja/manchester/menu/popup-menu.js', graph, items, scx, scy,
                                        { title: 'Linear motifs \u00b7 ' + ((st && st.name) || 'Track') });
                                } catch (e) { }
                            }
                        });
                    }
                } catch (e) { }

                // MACHINE LEARNING MODELS, listed rather than catalogued. Every model that can
                // be run on a track, one click from the track's own menu, with the splicing
                // models behind their own submenu and BajaCLIP's RNA-binding proteins behind
                // theirs. The list comes from the same catalogue the library shelf reads
                // (baja/ml/models-catalogue.js), so the menu cannot offer a model the library
                // does not have, or miss one it gained.
                //
                // The shelf is still there, last in the list: it is the reading room, which is
                // the right shape the first time and the wrong one the fifth.
                try {
                    if (selectedTrack) {
                        track_list.push({
                            label: 'Machine Learning Models \u25b8',
                            move: () => { },
                            click: async (scx, scy) => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                const st = selectedTrack;
                                try {
                                    await exec('baja/ml/models-menu.js', graph, genegraph_panel_layout, st, scx, scy);
                                } catch (e) {
                                    try { graph.setMessage(' The models menu could not be opened: ' + (e && e.message ? e.message : e) + ' '); } catch (e2) { }
                                }
                            }
                        });
                    }
                } catch (e) { }

                // FOLD THIS PROTEIN. Only when there IS one -- a track with no ORF has nothing
                // to fold, and an item that answers "no coding sequence" is a worse answer
                // than not being there. The label says WHICH residues it will take, because a
                // selection and the whole ORF give very different structures and a selection
                // made ten minutes ago is easy to forget.
                try {
                    // IS THE SERVICE UP. Asked from the cache the probe above filled; waits at
                    // most a moment, and only on the very first menu after the editor loads.
                    // Unknown counts as down -- an item that might not work is the thing this
                    // is here to avoid.
                    let __afUp = false;
                    try {
                        const __af = await exec('baja/manchester/menu/alphafold-available.js', graph, { waitMs: 1200 });
                        __afUp = !!(__af && __af.up === true);
                    } catch (e) { __afUp = false; }
                    const __foldPep = !__afUp ? null : (() => {
                        try {
                            const t = selectedTrack;
                            if (!t) return null;
                            if (!(t.orf && t.orf.cdsi && t.orf.cdsi.length)) return null;
                            const r = (typeof t.selectedRange === 'function') ? t.selectedRange() : null;
                            if (r) {
                                const p = ('' + (t.getPeptideFromORF(r.start, r.end) || '')).trim();
                                // A selection that holds no coding bases is not a peptide; the
                                // whole-ORF label would then be a lie, so nothing is offered.
                                return p ? { n: p.length, selected: true } : null;
                            }
                            const w = ('' + (t.getProteinSequence() || '')).trim();
                            return w ? { n: w.length, selected: false } : null;
                        } catch (e) { return null; }
                    })();
                    if (__foldPep) {
                        track_list.push({
                            label: (__foldPep.selected ? 'Fold selected peptide' : 'Fold protein')
                                + ' (AlphaFold, ' + __foldPep.n + ' aa)\u2026',
                            __sortAs: 'Fold protein',
                            move: () => { },
                            click: async () => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                const st = selectedTrack;
                                try {
                                    await exec('baja/manchester/menu/alphafold-track.js', graph, genegraph_panel_layout, st);
                                } catch (e) {
                                    try { graph.setMessage(' Folding could not be started: ' + (e && e.message ? e.message : e) + ' '); } catch (e2) { }
                                }
                            }
                        });
                    }
                } catch (e) { }

                // BLAST THE PROTEIN AGAINST UNIPROT, which is the question that used to mean
                // copying the peptide out, finding the UniProt site and pasting it in. Same
                // search: it runs at EMBL-EBI, which is what the UniProt BLAST button submits
                // to, against the same databases. Offered only when the track HAS a protein,
                // for the same reason Fold is: a row whose only answer is "there is no ORF" is
                // a worse answer than no row.
                try {
                    const __blastPep = (() => {
                        try {
                            const t = selectedTrack;
                            if (!(t && t.orf && t.orf.cdsi && t.orf.cdsi.length)) return 0;
                            const r = (typeof t.selectedRange === 'function') ? t.selectedRange() : null;
                            const p = r ? ('' + (t.getPeptideFromORF(r.start, r.end) || '')).trim()
                                : ('' + (t.getProteinSequence() || '')).trim();
                            return p.length;
                        } catch (e) { return 0; }
                    })();
                    if (__blastPep >= 11) {
                        track_list.push({
                            label: 'BLAST against UniProt (' + __blastPep + ' aa)\u2026',
                            __sortAs: 'BLAST against UniProt',
                            move: () => { },
                            click: async () => {
                                try { graph.showSideMenu(null); } catch (e) { }
                                const st = selectedTrack;
                                try {
                                    await exec('baja/bio/protein/blast-uniprot.js', graph, st, { ask: true });
                                } catch (e) {
                                    try { graph.setMessage(' The BLAST could not be started: ' + (e && e.message ? e.message : e) + ' '); } catch (e2) { }
                                }
                            }
                        });
                    }
                } catch (e) { }

                // CONVERT TO PROTEIN: the coding sequence on its own, spliced from the CDS
                // segments, with the amino-acid row over it. Offered when the track HAS a
                // coding sequence and is not already just that -- and "already just that" is
                // measured rather than flagged, because every track this builds carries
                // track_type 'CDNA' whichever annotation it was spliced on, so the type says
                // nothing about which one. A track whose sequence is already the length of
                // its own CDS segments is the protein track, and is not offered it again.
                try {
                    const __cdsAnn = (selectedTrack && Array.isArray(selectedTrack.annotations))
                        ? selectedTrack.annotations.filter((a) => a && a.type === 'CDS') : [];
                    const __cdsLen = __cdsAnn.reduce(
                        (n, a) => n + Math.max(0, Math.floor(Math.abs(a.xf - a.xi)) + 1), 0);
                    const __seqLen = (selectedTrack && selectedTrack.sequence || '').length;
                    // Within a codon of the CDS length: the stop is counted in one place and
                    // not the other depending on where the annotation came from.
                    const __isAlreadyCds = __cdsLen > 0 && Math.abs(__seqLen - __cdsLen) <= 3;
                    if (__cdsAnn.length && __seqLen && !__isAlreadyCds) {
                        track_list.push({
                            label: 'Convert to protein',
                            click: async () => {
                                graph.showSideMenu(null);
                                const st = selectedTrack;
                                if (!st) return;
                                let track;
                                // PROTEIN and CDS both splice on the CDS segments (baja/bio/track.js);
                                // the tag chosen here is what names the track.
                                try { track = st.createTrackFromAnnotation('PROTEIN'); }
                                catch (e) { try { graph.setResultMessage(' Could not build the protein track: ' + e + ' '); } catch (e2) { graph.setMessage(' Could not build the protein track: ' + e); } return; }
                                if (!track || !(track.sequence || '').length) {
                                    const __no = ' No coding sequence to build a protein track from. ';
                                    try { graph.setResultMessage(__no); } catch (e) { graph.setMessage(__no); }
                                    return;
                                }
                                try { if (st.snpindels && st.snpindels.length > 0) { track.liftSnpindels(); track.targetPhase = st.targetPhase; } } catch (e) { }
                                try { if (st.oligos && st.oligos.length > 0) track.liftCompounds(); } catch (e) { }
                                try { if (st.plots && st.plots.length > 0) track.liftPlots(); } catch (e) { }
                                graph.track.push(graph.ensureUniqueTrackName ? graph.ensureUniqueTrackName(track) : track);
                                graph.clearMouseListeners('baja/manchester/menu/mouse-over-highlight.js');
                                graph.deselectAllTracks();
                                try { track.select(); } catch (e) { }
                                try {
                                    const ax = track.grid || track.tgraph;   // see Convert to mRNA above
                                    if (ax) graph.animateTo(ax.xi - 100, ax.xi + ax.width + 100, ax.Y(-3), ax.Y(3));
                                } catch (e) { }
                                // The residue count is the one number that says whether it worked,
                                // and it is the reason for building the track at all.
                                let __aa = 0;
                                try { __aa = ('' + (track.orf && track.orf.sequence || '')).length; } catch (e) { }
                                const __done = ' Created ' + (track.name || 'a protein track') + ' from ' + (st.name || 'track')
                                    + ' — ' + (track.sequence || '').length + ' nt'
                                    + (__aa ? (', ' + __aa + ' residues') : '') + '. ';
                                try { graph.setResultMessage(__done); } catch (e) { graph.setMessage(__done); }
                            },
                            move: () => { }
                        });
                    }
                } catch (e) { }

                // Compounds ▸ — only when the track carries compounds. One compound opens its menu
                // directly; several are listed to pick from (each opens the single-compound menu).
                try {
                    const __compounds = (selectedTrack && Array.isArray(selectedTrack.oligos)) ? selectedTrack.oligos.filter(Boolean) : [];
                    if (__compounds.length) {
                        track_list.push({
                            label: 'Compounds ▸',
                            move: () => { },
                            click: () => {
                                const cs = (selectedTrack.oligos || []).filter(Boolean);
                                if (!cs.length) { graph.setMessage(' No compounds on this track. '); return; }

                                const nameOf = (o, i) => ('' + (o.name || o.id || o.synthesisSequence || o.sequence || ('Compound ' + (i + 1))));
                                const openOne = (o) => {
                                    try { graph.showSideMenu(null); } catch (e) { }
                                    exec('baja/manchester/menu/menu-for-single-aso.js', graph, o, genegraph_panel_layout);
                                };

                                // Picking ONE compound. Past a handful, a side menu is the wrong
                                // shape: it is bounded by the canvas height and has no search, so
                                // finding "ASO-42" among a hundred means paging blindly. The
                                // maximised picker scrolls and filters as you type.
                                const pickOne = () => {
                                    if (cs.length === 1) { openOne(cs[0]); return; }
                                    try { graph.showSideMenu(null); } catch (e) { }
                                    exec('baja/lib/pick-list.js', {
                                        title: 'Compounds on ' + (selectedTrack.name || 'track'),
                                        subtitle: cs.length + ' compounds — type to filter',
                                        items: cs.map((o, i) => ({
                                            label: nameOf(o, i),
                                            sub: ('' + ((o.type || o.modality || '') || '')).trim(),
                                            ref: o
                                        })),
                                        onPick: (it) => { openOne(it.ref); }
                                    });
                                };

                                // One compound: skip the chooser entirely and show the actions
                                // for it, since there is nothing to choose between.
                                const items = [];
                                items.push({
                                    label: cs.length === 1 ? ('Open ' + nameOf(cs[0], 0)) : ('Choose a compound (' + cs.length + ')…'),
                                    move: () => { },
                                    click: () => { pickOne(); }
                                });
                                // WHERE ARE THEY ALL. A minute of magenta twinkling, which is long
                                // enough to pan and zoom around the track while they blink; the
                                // five-second version on the Design library answers "did that
                                // land" instead. Running it again, or Escape, stops it early.
                                items.push({
                                    label: (graph.__compoundPulse ? 'Stop highlighting' : ('Highlight compounds (' + cs.length + ')')),
                                    move: () => { },
                                    click: () => {
                                        try { graph.showSideMenu(null); } catch (e) { }
                                        Promise.resolve(exec('baja/manchester/menu/highlight-compounds-pulse.js',
                                            graph, selectedTrack, { ms: 60000 })).catch(() => { });
                                    }
                                });
                                items.push({
                                    label: 'Run off-targets…', move: () => { },
                                    click: () => {
                                        try { graph.showSideMenu(null); } catch (e) { }
                                        try { window.current = cs[0]; } catch (e) { }
                                        Promise.resolve(exec('baja/manchester/menu/run-off-targets.js',
                                            graph, genegraph_panel_layout, cs)).catch(() => { });
                                    }
                                });
                                items.push({
                                    label: 'Modify Chemistry…', move: () => { },
                                    click: () => {
                                        try { graph.showSideMenu(null); } catch (e) { }
                                        Promise.resolve(exec('baja/manchester/menu/annotation/modify-chemistry.js',
                                            graph, genegraph_panel_layout, cs, selectedTrack)).catch(() => { });
                                    }
                                });
                                items.push({
                                    label: 'Filter…', move: () => { },
                                    click: () => {
                                        try { graph.showSideMenu(null); } catch (e) { }
                                        Promise.resolve(exec('baja/manchester/menu/filter-oligos-by-offtargets.js',
                                            graph, genegraph_panel_layout, selectedTrack)).catch(() => { });
                                    }
                                });
                                items.push({
                                    label: 'Find cross-species', move: () => { },
                                    click: () => {
                                        try { graph.showSideMenu(null); } catch (e) { }
                                        Promise.resolve(exec('baja/manchester/menu/compound-cross-species.js',
                                            graph, genegraph_panel_layout, cs)).catch(() => { });
                                    }
                                });
                                items.push({ label: '‹ Back', move: () => { }, click: () => { try { graph.showSideMenu(null); } catch (e) { } } });
                                graph.showSideMenu(orderMenu(items), null, 'Compounds');
                            }
                        });
                    }
                } catch (e) { }

                // Selected-track menu order: group related actions together — structure/edit,
                // then layers, then analysis/navigation (SNPs, points of interest, Go to), then
                // Properties, with Delete last. Items not listed keep their original order after.
                // Mark the top-level items that open a SUBMENU with ▸ (Compounds ▸ / Variants ▸
                // already carry it) so every submenu reads consistently; orderMenu then groups them
                // first. (Leaf actions like Move track / Properties / Delete are left unmarked.)
                const __trackSubmenus = { 'Layers': 1, 'Data Layers': 1, 'Sequence': 1, 'Go to...': 1, 'Go to': 1, 'Machine Learning Models': 1, 'Move': 1 };
                for (const it of track_list) { try { const l = ('' + (it && it.label || '')).trim(); if (__trackSubmenus[l] && !/[▸►]/.test(l)) it.label = l.replace(/\.\.\.$/, '') + ' ▸'; } catch (e) { } }
                const __trackItemLabels = ['Duplicate', 'Move \u25b8', 'Change track name', 'Track display ▸', 'Modify\u2026', 'Machine Learning Models \u25b8', 'Protein domains (CDD) \u25b8', 'Fold protein', 'BLAST against UniProt', 'Convert to mRNA', 'Convert to protein', 'Copy to new track', 'Edit track',
                    'Layers ▸', 'Data Layers ▸', 'Compounds ▸', 'Variants ▸', 'Sequence ▸', 'Go to ▸', 'Synthesis cost',
                    'Highlight sequence motif', 'Protein', 'Properties', 'Delete track'];
                // An item whose LABEL is computed -- "Fold protein (AlphaFold, 110 aa)..." --
                // can never match a fixed table, so it sorted to the bottom with the items that
                // are not track items at all. __sortAs is what it is ordered BY when it carries
                // one; the label stays free to say whatever the track makes it say.
                const __key = (m) => ('' + ((m && m.__sortAs) || (m && m.label) || '')).trim();
                const __isTrackItem = (m) => m && __trackItemLabels.indexOf(__key(m)) >= 0;
                const __ti = (m) => { const k = __trackItemLabels.indexOf(__key(m)); return k < 0 ? 999 : k; };
                track_list = track_list.filter(__isTrackItem).sort((a, b) => __ti(a) - __ti(b))
                    .concat(track_list.filter((m) => !__isTrackItem(m)));

                // ---- TWENTY ROWS IS A LIST, NOT A MENU ---------------------------------
                //
                // Everything a track can do had been added to one flat list, in the order
                // it was written, and it had grown past the height of the screen: the last
                // few items were below the fold and the only way to find anything was to
                // read all of it. Sorting it (above) put related things next to each other,
                // which helps and does not fix it.
                //
                // So the ones that are REACHED FOR are left at the top level -- the layers,
                // the variants, the sequence, going somewhere -- and the rest fold into
                // groups by what they are for. The test for the top level is how often a
                // hand goes to it, not how important the action is: Delete track matters a
                // great deal and is wanted about once a month, which is exactly the kind of
                // thing that belongs one step in.
                //
                // A group that would hold fewer than two items is not made: a submenu with
                // one row in it is a worse version of the row.
                // THE TRACK MENU IS A MODAL, AND SO ARE ITS DRAWERS. A group opened with
                // showSideMenuDelayed came back as a side menu, which collapses to a chip in
                // the top-left corner -- so pressing Analysis on a centred menu moved the
                // options for the track into the corner and put a pill between you and them.
                // One opener for the whole tree, with a Back that returns to the level above
                // rather than leaving it as the only way out.
                const __top = { items: null, title: (selectedTrack && selectedTrack.name) || 'Track' };
                const __trackModal = (items, title, parent) => {
                    const list = (parent && parent.items)
                        ? [{ label: '\u2039 Back', move: () => { }, click: () => __trackModal(parent.items, parent.title, null) }]
                            .concat(items)
                        : items;
                    try {
                        Promise.resolve(exec('baja/manchester/menu/popup-menu.js', graph, list, 0, 0,
                            { modal: true, title: title }))
                            .catch(() => { try { showSideMenuDelayed(items, null, null, title); } catch (e) { } });
                        return true;
                    } catch (e) {
                        try { showSideMenuDelayed(items, null, null, title); } catch (e2) { }
                        return false;
                    }
                };
                try {
                    const __groups = [
                        // Duplicate and Move are NOT listed here: they are top-level now, and
                        // a label named in a group is pulled into it.
                        // Duplicate, Move and Delete track are NOT listed here: they are
                        // top-level now, and a label named in a group is pulled into it.
                        // Delete track sits last on the menu rather than beside them, because
                        // it is the one that cannot be taken back by looking away.
                        ['Edit track', ['Change track name', 'Modify\u2026',
                            'Copy to new track', 'Edit track', 'Track display \u25b8',
                            'Properties']],
                        ['Convert', ['Convert to mRNA', 'Convert to protein']],
                        ['Analysis', ['Machine Learning Models \u25b8',
                            'Protein domains (CDD) \u25b8', 'Linear motifs (ELM) \u25b8',
                            'Fold protein', 'BLAST against UniProt', 'Protein',
                            'Synthesis cost']],
                        ['Drawing', ['Draw', 'Chemistry', 'Design \u25b8']]
                    ];
                    const __taken = new Set();
                    const __made = [];
                    for (const [__title, __labels] of __groups) {
                        const __in = track_list.filter((m) => !__taken.has(m)
                            && __labels.indexOf(__key(m)) >= 0);
                        if (__in.length < 2) continue;
                        __in.sort((a, b) => __labels.indexOf(__key(a)) - __labels.indexOf(__key(b)));
                        for (const m of __in) __taken.add(m);
                        __made.push({
                            label: __title + ' \u25b8',
                            __group: __title,
                            click: () => __trackModal(__in, __title, __top)
                        });
                    }
                    if (__made.length) {
                        // The groups sit after whatever stayed at the top level, in the
                        // order they are declared above, so the menu reads: the things you
                        // came for, then the drawers.
                        track_list = track_list.filter((m) => !__taken.has(m)).concat(__made);
                    }
                } catch (e) { }

                // ---- AND THE ONES THAT TAKE SOMETHING AWAY ARE RED ------------------------
                // floating-menu.js and popup-menu.js both draw emphasis:'danger' red and
                // both treat a label starting with "Delete" as one. The canvas menu drew
                // every row the same colour, so the row that deletes a track looked exactly
                // like the row that renames it.
                try {
                    for (const it of track_list) {
                        const l = ('' + ((it && it.label) || '')).trim();
                        if (/^(delete|remove)\b/i.test(l)) it.emphasis = 'danger';
                    }
                } catch (e) { }
                const __trackMenu = mergePendingSnp(track_list);
                // Render with narrow columns + the track name as a chip outside the menu.
                try { __trackMenu.__compactCols = true; __trackMenu.__menuTitle = (selectedTrack && selectedTrack.name) || 'Track'; } catch (e) { }
                // The track menu is no longer popped up on click. Instead the track is
                // added to the selection box as its own object type; the menu is shown
                // only when the user opens it there (selection box → Tracks → track).
                //
                // PRESSED ON THE NAME TAB -> the same items, in place, beside the tab. The
                // selection-box pill is two steps away from the thing clicked (open the box,
                // find the track, open it), and the label bar is exactly where someone
                // reaches for a window's menu. A press anywhere else on the track is
                // unchanged: it still goes to the selection box.
                const __items = Array.isArray(__trackMenu) ? __trackMenu : (__trackMenu.items || []);
                try { __top.items = __items; } catch (e) { }
                // THE TRACK IS STILL REGISTERED IN THE SELECTION BOX. That is selection
                // bookkeeping -- it is what puts the track in the list beside the
                // annotations and the variants -- and it is separate from where its menu
                // appears. It keeps the menu too, so opening the track from the box later
                // reaches the same items.
                try { if (graph.addTrackToSelection) graph.addTrackToSelection(selectedTrack, __trackMenu); } catch (e) { }
                const __at = tabMenuAt;
                tabMenuAt = null;
                // ONLY THE NAME TAB OPENS THE TRACK MENU.
                //
                // A press anywhere else on the track belongs to whatever is drawn there --
                // an exon, a variant, a residue -- and that thing opens its own menu. The
                // track is registered in the selection box and nothing else happens, which
                // is what the box is for: it is the way back to the track when you did not
                // press its name.
                //
                // This gate was lost when the menu became a modal: it opened on EVERY press
                // that reached here, so clicking an exon put the exon's menu and the whole
                // track menu on screen at once, with the track menu on top of the thing that
                // had been clicked.
                if (!__at && graph.addTrackToSelection) return;
                // CENTRED, WHICHEVER WAY IT WAS OPENED. The name tab sits at the top-left of
                // the track, so a menu placed at the press landed in the corner on top of
                // the layers panel; the route through the selection box collapsed it to a
                // chip in that same corner. A menu about a whole track is not about a point
                // on the canvas, so it is not placed at one.
                //
                // A RESOLVED CALL HAS SHOWN A MENU, whatever it returns: on a phone
                // popup-menu.js hands straight to the full-screen list and returns null, so
                // treating null as "did not open" would show that list as well. Only a throw
                // falls through.
                try {
                    await exec('baja/manchester/menu/popup-menu.js', graph, __items, 0, 0,
                        { modal: true, title: __top.title });
                    return;
                } catch (e) { console.warn('[track menu]', e); }
                // Same value as __menuTitle above, so the panel label and the chip agree.
                graph.showSideMenu(__trackMenu, null, __top.title);
            }

        };

        // Mouse-down only initiates drags/resizes and sets state. It never
        // opens a menu — menus are opened from mouse-up (showContextMenu).
        graph.addMouseDownListener(async (x, y) => {
            md = true;
            graph.__downMenuHandled = false;
            graph.__pendingSnp = null;
            // A floating menu session (see gene.js openFloatingMenu) that is armed but has no menu on screen
            // is over: this press is a new gesture, and a side menu opened by it must be a side menu.
            try { if (graph.__floatAt && !window.__bajaFloatingMenu) graph.__floatAt = null; } catch (e) { }

            // A menu is open — the click is landing on the menu. Record it so the
            // matching mouse-up also skips (the engine may clear side_menu before
            // the up fires), and don't deselect anything here.
            graph.__downInMenu = !!(graph.side_menu || (graph.menuVisible && graph.menuVisible()));
            if (graph.__downInMenu) return;

            // Every press starts with no tab claim; the test below re-makes it. And any drag
            // still armed is over: a new press cannot belong to the previous one.
            tabMenuAt = null;
            try { endTrackGrip(); } catch (e) { }
            try {
                const dsf = pressPx(x, y);
                if (dsf) {
                    // THE CORNER GRIP owns the press outright: it is a drag, not a click, and
                    // nothing else on the canvas should see it. The flag stops mouse-up
                    // opening a menu over the track that was just resized.
                    const grip = trackFurnitureAt('__resizeGrip', dsf.x, dsf.y);
                    if (grip) {
                        const tg = grip.track.tgraph;
                        // WHERE ON THE HANDLE IT WAS GRABBED. The handle sits outside the
                        // corner, so the pointer is never on the corner itself; without this
                        // the corner would jump to the pointer the instant it was pressed.
                        // Measured once, in world units, and held for the whole drag.
                        const __gdx = x - (tg.xi + tg.width);
                        const __gdy = y - (tg.yi + tg.height);
                        graph.__trackGrip = {
                            track: grip.track, w0: tg.width, h0: tg.height,
                            dx: (isFinite(__gdx) ? __gdx : 0), dy: (isFinite(__gdy) ? __gdy : 0),
                            // A track narrower than a few bases or shorter than a hairline has
                            // no grip left to grab, so it could not be undone by dragging.
                            minW: Math.max(1, Math.abs(tg.width) * 0.02),
                            minH: Math.max(0.2, Math.abs(tg.height) * 0.05),
                            pushed: false, moved: false
                        };
                        publishGripFlags();
                        graph.__downMenuHandled = true;
                        if (graph.graph) graph.graph.mode = 'move';
                        try { graph.setMessage(' Drag to resize ' + (grip.track.name || 'the track') + '. '); } catch (e) { }
                        return;
                    }
                    // THE NAME TAB is only remembered here. The menu is built on mouse-up by
                    // showContextMenu, which is where every other menu in this file is built;
                    // opening it on the press would fight the release that follows.
                    const tab = trackFurnitureAt('__nameTab', dsf.x, dsf.y);
                    if (tab) tabMenuAt = { x: dsf.x, y: dsf.y };
                }
            } catch (e) { }

            // Click on an off-target COUNT badge → show its statistics popup.
            try {
                const ds = graph.__downScreen;
                if (ds) {
                    for (const t of (graph.track || [])) {
                        for (const o of (t.oligos || [])) {
                            const b = o && o.__otBadge;
                            if (b && ds.x >= b.x && ds.x <= b.x + b.w && ds.y >= b.y && ds.y <= b.y + b.h) {
                                showOffTargetStats(o);
                                return;
                            }
                        }
                    }
                }
            } catch (e) { }

            // Press on a LAYER ROW under a track name → its floating menu. Same rectangles
            // the track draws, kept on the track each frame. Handled here, like the
            // off-target badge above, and flagged so the matching mouse-up does not also
            // open the track context menu over the top of the side menu.
            try {
                const ds2 = graph.__downScreen;
                if (ds2) {
                    for (const t2 of (graph.track || [])) {
                        for (const r of (t2.__layerTabs || [])) {
                            if (ds2.x >= r.x && ds2.x <= r.x + r.w && ds2.y >= r.y && ds2.y <= r.y + r.h) {
                                graph.__downMenuHandled = true;
                                // A row for ONE layer opens a small floating menu right where it was
                                // pressed (draw order, hide/show, rename, delete). The "+N more…" row
                                // has no layer of its own and lists them all in the side menu, which is
                                // also where the popup's "More options…" goes.
                                let __opened = false;
                                if (r.layer) {
                                    try {
                                        await exec('baja/manchester/menu/track-layer-popup.js',
                                            t2, r.layer, graph, genegraph_panel_layout, ds2.x, ds2.y);
                                        __opened = true;
                                    } catch (e) { console.warn('[layer popup]', e); }
                                }
                                if (!__opened) {
                                    await exec('baja/manchester/menu/track-layers-side-menu.js',
                                        t2, genegraph_panel_layout, graph, r.layer || null);
                                }
                                return;
                            }
                        }
                    }
                }
            } catch (e) { }

            // Box-zoom owns the interaction — don't let hover select/deselect or
            // clear the selection while the user is dragging a zoom rectangle.
            if (graph.graph && graph.graph.mode === 'bpx') return;

            if (move) {
                move.x = x + diffx;
                move.y = y + diffy;
            }

            if (graph && graph.setCenterParagraph)
                graph.setCenterParagraph(null);

            // Start a resize or a tab-move if the press landed on a plot handle/tab
            for (let pl of graph.plots) {
                const activeTab = pl.inside(graph, x, y);
                if (pl.inResize(graph.X(x), graph.Y(y))) {
                    resize(pl);
                    return;
                } else if (activeTab) {
                    move = pl;
                    return;
                }
            }
            move = null;

            // Start dragging a plot body if the press landed inside it
            for (let plot of graph.plots) {
                if (plot.grid && plot.inside(graph, graph.X(x), graph.Y(y))) {
                    xi = x;
                    yi = y;
                    plot.x = x + (plot.x - x);
                    diffx = (plot.x - x);
                    diffy = (plot.y - y);
                    plot.highlight();
                    move = plot;
                }
            }
            if (move) return;

            // The sashimi arcs are hit-tested in layer-row-press.js, with the layer rows
            // and the "?" buttons: everything painted on the canvas and pressed by where it
            // was painted is tested there, in canvas pixels, at the window in the capture
            // phase. Two tries in this handler failed for the reasons that file was written
            // to solve, and a second copy here would be a second answer to one question.

            // SNP menu on press (moved from mouse-up). Match by proximity across
            // ALL tracks — do NOT gate on getTrack(x, y), otherwise a press that
            // isn't exactly on a track row never runs the SNP hit-test.
            graph.dehighlightAllSnps();
            for (let t of graph.track) {
                for (let s of (t.snpindels || [])) {
                    if (s && s.deselect) s.deselect();
                }
            }
            // No mutation selected yet on this press → clear the "selected mutations pop out" mode
            // (turned back on below if the press lands on a mutation). See snpindel.js draw().
            const __wasSel = graph.__snpSelectionActive;
            graph.__snpSelectionActive = false;
            if (__wasSel) { try { if (graph.wake) graph.wake(); } catch (e) { } }   // ungray on deselect
            // Prefer the screen-space lollipop hit region (getSNPs -> over() -> _hitScreen),
            // which spans the WHOLE lollipop and works even when the stem/head overhangs off
            // the track (zoomed in). Fall back to the proximity model for the zoomed-out view.
            let clickSnp = null, clickTrack = null;
            try {
                const gs = graph.getSNPs(x, y);
                if (gs && gs.length) {
                    // THE ONE UNDER THE POINTER, not the first one enumerated.
                    //
                    // A hit region covers the whole lollipop, head and stem, so that the stem
                    // is clickable too. The consequence is that markers stacked in different
                    // lanes over the same base have overlapping regions -- a taller one's
                    // region contains a shorter one's entirely -- and several match one
                    // press. Taking gs[0] selected whichever the track happened to list
                    // first, which is how a click on one head selected a different variant.
                    //
                    // Ranking by distance to the HEAD picks the lollipop actually aimed at:
                    // the heads are what is separated in y, the stems are what overlap.
                    const __sx = graph.X(x), __sy = graph.Y(y);
                    clickSnp = gs[0];
                    if (gs.length > 1) {
                        let best = Infinity;
                        for (const cand of gs) {
                            if (!cand) continue;
                            const d = (typeof cand.headDistance === 'function')
                                ? cand.headDistance(__sx, __sy) : Infinity;
                            if (d < best) { best = d; clickSnp = cand; }
                        }
                    }
                    for (let t of graph.track) { if ((t.snpindels || []).indexOf(clickSnp) >= 0) { clickTrack = t; break; } }
                }
            } catch (e) { }
            if (!clickSnp) {
                for (let t of graph.track) {
                    const xWorld = Math.round(t.tgraph.Xwc(graph.mousex - t.tgraph.xi * 2));
                    const yScreen = graph.Y(y);
                    const snp = t.getClosestSnpindel2D({
                        xWorld, yScreen, graph, selectedTrack: t, maxDistPx: 12, mode: "both"
                    });
                    if (snp) { clickSnp = snp; clickTrack = t; break; }
                }
            }
            if (clickSnp && clickTrack) {
                // CLICKS ACCUMULATE.
                //
                // A click used to drop every variant already chosen and keep the new one, so
                // the selection was whatever was pressed last and choosing several meant
                // drawing a lasso around them -- which is not possible when they are far
                // apart, on different tracks, or mixed in among ones that are not wanted.
                // Now each click adds, and clicking a variant that is already in takes it
                // back out, which is the only way to undo one click without clearing all of
                // them. The lasso is unchanged.
                const __cur = Array.isArray(graph.__lassoSelection) ? graph.__lassoSelection.slice() : [];
                const __at = __cur.findIndex((e) => e && e.kind === 'snp' && e.ref === clickSnp);
                if (__at >= 0) {
                    __cur.splice(__at, 1);
                    try { clickSnp.highlight = false; if (clickSnp.deselect) clickSnp.deselect(); } catch (e) { }
                } else {
                    clickSnp.select();
                    __cur.push({
                        kind: 'snp',
                        // The same label the lasso builds -- the change, what kind of change
                        // it is, and its clinical call -- rather than the raw id. A clicked
                        // variant and a lassoed one are the same object and should not read
                        // differently in the same list.
                        label: (typeof graph.snpSelLabel === 'function')
                            ? graph.snpSelLabel(clickSnp)
                            : ('' + (clickSnp.name || clickSnp.id || ('snp@' + clickSnp.xi)) + (clickSnp.clinsig ? ' · ' + clickSnp.clinsig : '')),
                        track: clickTrack, chr: clickTrack.chr, xi: clickSnp.xi, xf: (clickSnp.xf != null ? clickSnp.xf : clickSnp.xi),
                        ref: clickSnp, clinsig: clickSnp.clinsig
                    });
                }
                try { graph.__lassoSelection = __cur; } catch (e) { }
                // THE PRESS CLEARED EVERY VARIANT'S OWN STATE before the hit test, so the
                // ones still in the selection are re-selected here. The list is the record;
                // the objects are what the frame draws from.
                for (const e of __cur) {
                    if (!e || e.kind !== 'snp' || !e.ref || e.ref === clickSnp) continue;
                    try { e.ref.highlight = true; if (e.ref.select) e.ref.select(); } catch (er) { }
                }
                // Selected mutations POP OUT -- gray every other mutation (snpindel.js
                // draw()) -- while any of them is selected, and not once the last is out.
                graph.__snpSelectionActive = __cur.some((e) => e && e.kind === 'snp');
                try { graph.showDisplay = graph.__lassoSelection.length > 0; } catch (e) { }
                try {
                    const __n = __cur.filter((e) => e && e.kind === 'snp').length;
                    if (graph.setMessage) graph.setMessage(' ' + (__at >= 0 ? 'Deselected' : 'Selected') + ' '
                        + ((typeof graph.snpSelLabel === 'function') ? graph.snpSelLabel(clickSnp) : 'that variant')
                        + ' — ' + __n + ' variant' + (__n === 1 ? '' : 's') + ' selected. ');
                } catch (e) { }
                try { if (graph.wake) graph.wake(); } catch (e) { }
                // Stash the snp menu; mouse-up folds it into the context menu.
                const snpMenu = await exec('baja/manchester/menu/snp-menu', graph, clickTrack, clickSnp);
                graph.__pendingSnp = { label: '' + (clickSnp.name || clickSnp.id || 'SNP'), snpMenu };
            }

            // Select other features of the track pressed (SNP, if any, is merged
            // into the context menu on mouse-up via mergePendingSnp).
            let __selTrackIndex = graph.getTrack(x, y);
            if (__selTrackIndex != null && __selTrackIndex >= 0) {
                let selectedTrack = graph.track[__selTrackIndex];
                if (selectedTrack) {
                    if (!graph.currentShape) {
                        // Preserve the highlighted SEQUENCE selection (markstart/markend) across the
                        // deselect — a plain click on a track must NOT drop the selection the user made.
                        const __savedMarks = (graph.track || []).map((t) => ({ t: t, ms: t.markstart, me: t.markend }));
                        // AND THE VARIANT THIS VERY PRESS JUST SELECTED.
                        //
                        // A lollipop sits over a track row, so a press that lands on one lands
                        // on the track too, and this branch runs immediately after the SNP
                        // branch above. deselectAllTracks() drops every kind:'snp' entry from
                        // the selection window and calls deselect() on every variant -- so a
                        // clicked variant was selected and then unselected inside one press,
                        // and never appeared in the Selection library at all. It is saved and
                        // put back, the same way the sequence marks are on the line above.
                        const __savedSnpSel = Array.isArray(graph.__lassoSelection)
                            ? graph.__lassoSelection.filter((e) => e && e.kind === 'snp') : [];
                        const __savedSnpActive = graph.__snpSelectionActive;
                        graph.deselectAllTracks();
                        for (const m of __savedMarks) { try { m.t.markstart = m.ms; m.t.markend = m.me; } catch (e) { } }
                        if (__savedSnpSel.length) {
                            try {
                                const __cur = Array.isArray(graph.__lassoSelection) ? graph.__lassoSelection : [];
                                graph.__lassoSelection = __cur.concat(
                                    __savedSnpSel.filter((e) => !__cur.some((x) => x && x.ref === e.ref)));
                            } catch (e) { }
                            graph.__snpSelectionActive = __savedSnpActive;
                            // The variant's own state goes back too: the per-frame redraw reads
                            // the object, not the list.
                            for (const e of __savedSnpSel) {
                                try { if (e.ref) { e.ref.highlight = true; if (e.ref.select) e.ref.select(); } } catch (er) { }
                            }
                            try { graph.showDisplay = true; } catch (e) { }
                        }
                    }
                    selectedTrack.select();

                    // Oligos / structures under the cursor
                    let selected_list = selectedTrack.getStructure(x, y);
                    if (selected_list && selected_list.length > 0) {
                        for (let selected of selected_list) {
                            if (selected && selected.select) {
                                if (selected.tgraph && selected.tgraph.xi) {
                                    let xw = selected.tgraph.Xwc(x - selected.tgraph.xi * 2);
                                    let yw = selected.tgraph.Ywc(y - 2 * selected.tgraph?.yi) + 10;
                                    selected.select(xw, yw);
                                } else {
                                    selected.select();
                                }
                            }
                        }
                    }

                    // Clicking an oligo/amplicon adds it to the selection list (same
                    // shape the lasso builds) and opens the selection window. Oligos
                    // and Amplicon objects live in t.oligos, so hit-test that directly
                    // in screen space (getStructure only covers t.structures). Amplicon
                    // span is [left.xi, right.xf] — o.xf is a garbage value for those.
                    try {
                        const cx = graph.X(x), cy = graph.Y(y);
                        for (const o of (selectedTrack.oligos || [])) {
                            const isAmp = (o.type === 'amplicon' && o.left && o.right);
                            const gxi = isAmp ? +o.left.xi : +o.xi;
                            const gxf = isAmp ? +o.right.xf : +o.xf;
                            if (!isFinite(gxi) || !isFinite(gxf)) continue;
                            const sx0 = graph.X(selectedTrack.tgraph.X(gxi));
                            const sx1 = graph.X(selectedTrack.tgraph.X(gxf));
                            const sy = graph.Y(selectedTrack.tgraph.Y(o.y != null ? o.y : 0.1));
                            const lo = Math.min(sx0, sx1) - 4, hi = Math.max(sx0, sx1) + 4;
                            if (cx < lo || cx > hi || Math.abs(cy - sy) > 12) continue;
                            // Pressing on an oligo OR amplicon starts a VERTICAL drag:
                            // select it, stop the pan, and let the move-listener drag it
                            // in Y. A press without movement just selects (below).
                            // (Amplicons draw at this.y and sync left/right.y, so setting
                            // o.y in the move-listener moves the whole amplicon.)
                            if (!graph.__oligoDrag) {
                                graph.__oligoDrag = { o, track: selectedTrack, startY: (o.y != null ? o.y : 0.1), downY: y, moved: false, pushed: false };
                                if (graph.graph) graph.graph.mode = 'move';
                            }
                            if (!graph.__lassoSelection) graph.__lassoSelection = [];
                            if (graph.__lassoSelection.some((e) => e.ref === o)) continue;
                            const origHi = o.highlight__;
                            o.highlight__ = isAmp ? 'cyan' : '#ff8c42';   // tropical orange
                            graph.__lassoSelection.push({
                                kind: isAmp ? 'amplicon' : 'oligo',
                                label: (o.name || o.id || (isAmp ? 'amplicon' : 'oligo')),
                                track: selectedTrack, chr: selectedTrack.chr,
                                xi: gxi, xf: gxf, ref: o,
                                origHighlight: origHi, inOligos: true
                            });
                            graph.showDisplay = true;
                        }
                    } catch (e) { }

                    // Annotations in range under the cursor
                    if (selectedTrack.getAnnotationsInRange) {
                        let xw = selectedTrack.tgraph.Xwc(x - selectedTrack.tgraph.xi * 2);
                        let anns = selectedTrack.getAnnotationsInRange(xw - 1, xw + 1);
                        // getAnnotationsInRange ANSWERS ON X ALONE, so this selected -- and put in
                        // the selection window -- every annotation in the pointer's column however
                        // far above or below it the press landed. A press on the peptide row, or on
                        // empty space over a gene, lit the exon under it, and because a.select()
                        // sets the state the mouse-up reads back as `hovered`, that press also
                        // waved the exon past annHit and opened its menu. So the same vertical test
                        // annHit uses is applied here: screen pixels on both sides, an exon measured
                        // to the baseline it is drawn on rather than to its own y.
                        const __annNearPress = (a) => {
                            try {
                                const isExon = ('' + (a && a.type)).toLowerCase() === 'exon';
                                const yi = isExon ? graph.Y(selectedTrack.tgraph.Y(0))
                                    : graph.Y(selectedTrack.tgraph.Y(a.y));
                                const yPx = graph.Y(y);
                                // never from above the bar: see EXON_ABOVE_MAX_PX
                                if (isExon && (yi - yPx) > 10) return false;
                                return Math.abs(yi - yPx) <= (isExon ? 12 : 10);
                            } catch (e) { return false; }
                        };
                        if (anns) for (let a of anns) {
                            if (!__annNearPress(a)) continue;
                            if (a && a.select) a.select();
                            // Add the clicked annotation to the selection box (same shape
                            // the lasso builds), so its options appear under the
                            // Annotations type in the selection window.
                            try {
                                if (a) {
                                    if (!graph.__lassoSelection) graph.__lassoSelection = [];
                                    if (!graph.__lassoSelection.some((e) => e.ref === a)) {
                                        graph.__lassoSelection.push({
                                            kind: 'ann',
                                            label: (a.name || a.type || 'annotation'),
                                            track: selectedTrack, chr: selectedTrack.chr,
                                            xi: a.xi, xf: a.xf, ref: a
                                        });
                                        graph.showDisplay = true;
                                    }
                                }
                            } catch (e) { }
                        }
                    }
                }
            } else {
                // Empty-canvas click — the press landed on no track/item. Clear the
                // lasso selection so the items in the selection window are deselected.
                // Deferred to the next tick so it runs AFTER every mousedown handler
                // (incl. gene.js's control-button / selection-panel handling) has set
                // its flags — otherwise we'd wipe a selection the user just clicked on.
                setTimeout(() => {
                    // 'rectselect' belongs in this list for the same reason as 'lasso': the
                    // gesture ends with a mouse-up on empty canvas, and without the guard this
                    // handler would clear the selection the drag had just made.
                    const __m = graph.graph && graph.graph.mode;
                    if (__m === 'lasso' || __m === 'rectselect' || __m === 'bpx') return;   // these manage their own
                    if (graph.side_menu || graph.__downMenuHandled || graph.__pendingSnp) return;
                    if (!graph.__lassoSelection || !graph.__lassoSelection.length) return;
                    try { if (graph.clearSelectionVisuals) graph.clearSelectionVisuals(); } catch (e) { }
                    graph.__lassoSelection = [];
                    if (graph.wake) graph.wake();
                }, 0);
            }
        });

        return resolve();

    })

}
