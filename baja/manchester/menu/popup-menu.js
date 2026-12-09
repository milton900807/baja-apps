function (graph, items, screenX, screenY, opts) {
    // AN IN-PLACE MENU, in the editor's own language, for the ordinary {label, click} lists
    // the rest of the app is already written in.
    //   await exec('baja/manchester/menu/popup-menu.js', graph, items, sx, sy, { title: '...' })
    //
    // sx, sy are CANVAS pixels -- the units graph.__downScreen and the hit tests use.
    //
    // WHY NOT THE OTHER TWO. showSideMenu collapses to a chip in the top-left corner, so the
    // options for something at the bottom of the canvas appear as far from it as the window
    // allows. showWindowMenu opens the full-screen list, which is the right shape on a phone
    // and the wrong one on a desktop, where it covers the very thing the menu is about. This
    // is a small panel beside the pointer: it is where you pressed, it stays until you choose,
    // press elsewhere, hit Escape or scroll, and it takes the same items either of the others
    // would have taken.
    //
    // ON A PHONE it hands straight back to the full-screen list, which is what a thumb wants.
    //
    // An item may be { label, click, move }, { type:'separator' }, { header:true, label },
    // or carry emphasis:'danger'. A label ending in a chevron is shown as leading somewhere;
    // its click is called with the same coordinates, so a submenu opens where this one was.
    const C = { bg: '#0b2545', line: 'rgba(255,255,255,0.14)', ink: '#eaf6f9',
                dim: '#8fb8c8', hot: 'rgba(26,163,189,0.38)', danger: 'rgba(217,58,43,0.38)' };
    const o = opts || {};

    return (async () => {
        const list = (Array.isArray(items) ? items : []).filter(Boolean);
        if (!list.length) return null;

        // A thumb gets the full-screen list; it is easier to hit and it is what the rest of
        // the mobile app does.
        let phone = false;
        try { phone = (typeof isMobile === 'function') && isMobile(); } catch (e) { phone = false; }
        if (phone) {
            try { graph.showWindowMenu(list, screenX, screenY, 260); } catch (e) { }
            return null;
        }

        try { if (window.__bajaPopupMenu && window.__bajaPopupMenu.destroy) window.__bajaPopupMenu.destroy(); } catch (e) { }
        try { graph.showSideMenu(null); } catch (e) { }     // never two menus at once

        const esc = (s) => ('' + (s == null ? '' : s)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const labelOf = (it) => ('' + ((it && (it.label || it.name)) || '')).trim();
        const isSub = (it) => /[▸►>]\s*$/.test(labelOf(it));

        // ---- MODAL: THE MIDDLE OF THE SCREEN, OVER A BACKDROP ---------------------------
        //
        // A menu about a whole TRACK is not about a point on the canvas, and opening it at
        // the press put it wherever the press happened to be -- for the track's name tab,
        // the top-left corner, on top of the layers panel. Worse, the route through the
        // selection box collapsed it to a chip there, so the options for the track were two
        // presses away and in the corner either way.
        //
        // In modal mode it goes in the middle, over a backdrop that swallows the press, and
        // it is marked aria-modal so the canvas press handler stands down (see
        // layer-row-press.js, which already tests for exactly that). It does not collapse
        // into anything: it is open or it is gone.
        // A SUBMENU OF A CENTRED MENU IS CENTRED TOO.
        //
        // The track menu opens in the middle, and choosing a row calls its click with the
        // coordinates the menu was given, so "a submenu opens where this one was". For a
        // centred menu those coordinates are 0, 0: it was never placed at a point. So every
        // level under it -- Models, and whatever a model then asks -- opened at the top-left
        // corner, as far from the menu that led to it as the window allows.
        //
        // A centred menu therefore leaves a note when a row is chosen (handOnCentre below),
        // and the next menu to open picks it up and takes the middle as well. The note is
        // good for that one handoff only: it is dropped on the next press anywhere, so a
        // row that ran a tool instead of opening a menu does not centre some unrelated menu
        // opened afterwards. A caller that really wants the pointer says modal: false.
        let handed = null;
        try { handed = window.__bajaPopupCentred || null; } catch (e) { handed = null; }
        if (handed) { try { handed.cancel(); } catch (e) { } }
        const inherited = !!(handed && (Date.now() - handed.at) < 30000
            && o.modal !== false && o.center !== false);
        const modal = !!(o.modal || o.center || inherited);
        let back = null;
        if (modal) {
            back = document.createElement('div');
            back.id = 'baja-popup-backdrop';
            back.style.cssText = 'position:fixed;inset:0;z-index:2147483598;'
                + 'background:rgba(2,12,24,0.46);backdrop-filter:blur(1.5px);';
            document.body.appendChild(back);
        }

        const el = document.createElement('div');
        el.id = 'baja-popup-menu';
        if (modal) { el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); }
        el.style.cssText = 'position:fixed;z-index:2147483600;min-width:' + (o.minWidth || 232) + 'px;'
            + 'max-width:' + (o.maxWidth || (modal ? 420 : 360)) + 'px;background:' + C.bg + ';color:' + C.ink + ';'
            + 'border:1px solid ' + C.line + ';border-radius:12px;padding:6px;'
            + 'box-shadow:0 18px 44px rgba(0,0,0,0.55);font-family:system-ui,-apple-system,"Segoe UI",Arial,sans-serif;'
            + (modal ? 'max-height:78vh;overflow-y:auto;overscroll-behavior:contain;' : '');

        let html = '';
        if (o.title) {
            html += '<div style="padding:8px 10px 6px;border-bottom:1px solid ' + C.line + ';margin-bottom:4px;">'
                + '<div style="font:700 12.5px system-ui,Segoe UI,Arial;color:' + C.ink + ';">' + esc(o.title) + '</div>'
                + (o.subtitle ? '<div style="font:11.5px system-ui,Segoe UI,Arial;color:' + C.dim + ';margin-top:2px;">' + esc(o.subtitle) + '</div>' : '')
                + '</div>';
        }
        list.forEach((it, i) => {
            if (it && (it.type === 'separator' || it.separator)) {
                html += '<div style="height:1px;background:' + C.line + ';margin:5px 8px;"></div>';
                return;
            }
            const lab = labelOf(it);
            if (!lab) return;
            // A ROW WITH NOTHING BEHIND IT IS NOT A BUTTON.
            //
            // Clicking is `it.click && it.click(...)`, so an item with no click closed the
            // menu and did nothing, while looking exactly like the rows that work. Two kinds
            // of row end up like that: a caption someone wrote as a plain label without
            // marking it `header: true`, and an item whose handler was never wired. Both are
            // drawn as captions now. The first is then labelled the way it was meant to be,
            // and the second stops advertising an action it has not got -- which is the only
            // honest thing to do with it, and visible enough that it gets fixed.
            //
            // `disabled` is deliberately NOT included: a disabled row is a button that is
            // unavailable right now and says so by being greyed, which is a different
            // statement from a row that was never an action at all.
            const inert = !it.header && it.type !== 'text' && typeof it.click !== 'function' && !it.disabled;
            if (it.header || it.type === 'text' || inert) {
                html += '<div style="padding:7px 10px 3px;font:600 10.5px system-ui,Segoe UI,Arial;'
                    + 'letter-spacing:.09em;text-transform:uppercase;color:' + C.dim + ';">'
                    + esc(lab.replace(/\s*[▸►>]\s*$/, '')) + '</div>';
                return;
            }
            const danger = (it.emphasis === 'danger');
            const arrow = isSub(it);
            html += '<button data-i="' + i + '"' + (it.disabled ? ' disabled' : '')
                + ' style="display:flex;width:100%;align-items:center;gap:10px;box-sizing:border-box;'
                + 'background:transparent;border:0;border-radius:8px;padding:8px 10px;cursor:'
                + (it.disabled ? 'default' : 'pointer') + ';text-align:left;'
                + 'font:' + (danger ? '600' : '500') + ' 13px system-ui,Segoe UI,Arial;'
                + 'color:' + (it.disabled ? C.dim : (danger ? '#ffb4ab' : C.ink)) + ';opacity:' + (it.disabled ? 0.55 : 1) + ';">'
                + '<span style="flex:1 1 auto;">' + esc(lab.replace(/\s*[▸►>]\s*$/, '')) + '</span>'
                + (arrow ? '<span style="color:' + C.dim + ';font-size:12px;">▸</span>' : '')
                + '</button>';
        });
        el.innerHTML = html;
        document.body.appendChild(el);

        // ---- where it goes ---------------------------------------------------------------
        // Canvas pixels to page pixels, through the canvas's own rect and CSS scale, then
        // flipped or clamped so the whole of it is on screen.
        // THE CANVAS THE COORDINATES BELONG TO. A caller that already holds it says so --
        // the plate canvas is reached a different way from the editor's, and without this the
        // lookup below falls through to the window and the menu is placed as though the canvas
        // began at the top left of the page.
        // Centred, and it stays centred when the window is resized, which is why this is a
        // transform rather than arithmetic on the measured size.
        if (modal) {
            el.style.left = '50%';
            el.style.top = '50%';
            el.style.transform = 'translate(-50%, -50%)';
            try { const b0 = el.querySelector('button:not([disabled])'); if (b0) b0.focus({ preventScroll: true }); } catch (e) { }
        }
        // A centred menu has no canvas to be placed against, so none of this runs for one.
        let cv = null;
        if (!modal) {
            cv = (o.canvas && o.canvas.getBoundingClientRect) ? o.canvas : null;
            if (!cv) { try { const fg = graph.graph || graph; cv = fg.canvas.canvas.nativeElement; } catch (e) { cv = null; } }
            if (!cv) { try { cv = graph.canvas.getCTX().canvas; } catch (e) { cv = null; } }
            if (!cv) { try { cv = (graph.graph || graph).canvas.getCTX().canvas; } catch (e) { cv = null; } }
            const r = cv ? cv.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
            const kx = (cv && cv.width) ? r.width / cv.width : 1, ky = (cv && cv.height) ? r.height / cv.height : 1;
            const w = el.offsetWidth, h = el.offsetHeight;
            const px = r.left + (+screenX || 0) * kx, py = r.top + (+screenY || 0) * ky;
            let x = px + 8, y = py + 8;
            if (x + w > window.innerWidth - 8) x = Math.max(8, px - w - 8);
            if (y + h > window.innerHeight - 8) y = Math.max(8, window.innerHeight - h - 8);
            el.style.left = Math.max(8, x) + 'px';
            el.style.top = Math.max(8, y) + 'px';
        }

        // ---- closing ---------------------------------------------------------------------
        const pop = {};
        const onDocDown = (e) => { if (!el.contains(e.target)) close(); };
        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); close(); return; }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const bs = Array.prototype.slice.call(el.querySelectorAll('button:not([disabled])'));
                if (!bs.length) return;
                let i = bs.indexOf(document.activeElement);
                i = (e.key === 'ArrowDown') ? (i + 1) % bs.length : (i <= 0 ? bs.length - 1 : i - 1);
                bs[i].focus();
            }
        };
        const onWheel = (e) => { if (!el.contains(e.target)) close(); };
        function close() {
            try { document.removeEventListener('mousedown', onDocDown, true); } catch (e) { }
            try { document.removeEventListener('touchstart', onDocDown, true); } catch (e) { }
            try { document.removeEventListener('keydown', onKey, true); } catch (e) { }
            try { document.removeEventListener('wheel', onWheel, true); } catch (e) { }
            try { window.removeEventListener('blur', close); window.removeEventListener('resize', close); } catch (e) { }
            try { if (el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            // The backdrop goes with it. Left behind it would be an invisible sheet over the
            // whole page that eats every press, which is a far worse failure than a menu
            // that would not open.
            try { if (back && back.parentNode) back.parentNode.removeChild(back); } catch (e) { }
            if (window.__bajaPopupMenu === pop) window.__bajaPopupMenu = null;
            // Only on a real dismissal. A handoff to the next level destroys this one and
            // has already replaced window.__bajaPopupMenu, so the caller is not told the
            // chain ended when it has only moved on.
            try { if (o.onClose && !window.__bajaPopupMenu) o.onClose(); } catch (e) { }
        }
        pop.el = el; pop.destroy = close;
        window.__bajaPopupMenu = pop;
        // A tick late: the press that opened this is still on its way through the document.
        setTimeout(() => {
            if (window.__bajaPopupMenu !== pop) return;
            document.addEventListener('mousedown', onDocDown, true);
            document.addEventListener('touchstart', onDocDown, true);
            document.addEventListener('keydown', onKey, true);
            // A MODAL IS SCROLLED, NOT DISMISSED, BY A WHEEL. It can be taller than the
            // window, and closing it on the gesture that reads the rest of it would make the
            // bottom of a long menu unreachable. The backdrop still takes the wheel, so the
            // canvas behind does not pan.
            if (!modal) {
                document.addEventListener('wheel', onWheel, { capture: true, passive: true });
                window.addEventListener('resize', close);
            }
            window.addEventListener('blur', close);
        }, 0);

        // ---- handing the middle on to the next level ---------------------------------------
        //
        // Two kinds of menu can come next and both have to land in the middle. Another of
        // these reads the note. An older script that calls graph.showSideMenu is caught by
        // arming the graph's own floating session, centred, which is what turns a side menu
        // into a floating one; left alone it would collapse to a chip in the corner.
        const handOnCentre = () => {
            const note = { at: Date.now() };
            let armed = null;
            try {
                if (graph && graph.armFloatingMenu) {
                    let w = 0, h = 0;
                    try { const c0 = (graph.graph || graph).canvas.getCTX().canvas; w = c0.width; h = c0.height; } catch (e) { }
                    if (graph.armFloatingMenu(w / 2, h / 2, '', { center: true })) armed = graph.__floatAt;
                }
            } catch (e) { armed = null; }
            const onPress = () => { note.cancel(); };
            note.cancel = () => {
                try { document.removeEventListener('mousedown', onPress, true); } catch (e) { }
                try { document.removeEventListener('touchstart', onPress, true); } catch (e) { }
                // Only a session nothing has drawn in. One that is on screen belongs to its
                // own menu now, and closing it here would take that menu away mid-press.
                try { if (armed && graph.__floatAt === armed && !armed.rendered) graph.__floatAt = null; } catch (e) { }
                try { if (window.__bajaPopupCentred === note) window.__bajaPopupCentred = null; } catch (e) { }
            };
            try { window.__bajaPopupCentred = note; } catch (e) { return; }
            // A tick late, like the listeners above: the press that chose the row is still
            // on its way through the document and must not be the one that drops the note.
            setTimeout(() => {
                try { if (window.__bajaPopupCentred !== note) return; } catch (e) { return; }
                document.addEventListener('mousedown', onPress, true);
                document.addEventListener('touchstart', onPress, true);
            }, 0);
        };

        // ---- choosing --------------------------------------------------------------------
        el.addEventListener('click', (e) => {
            const b = e.target && e.target.closest ? e.target.closest('button[data-i]') : null;
            if (!b || b.disabled) return;
            e.stopPropagation();
            const it = list[+b.getAttribute('data-i')];
            close();
            if (modal) handOnCentre();
            // The SAME coordinates go to the handler, so a submenu opens where this one was
            // rather than back at the corner.
            try { const rr = it && it.click && it.click(screenX, screenY); if (rr && rr.catch) rr.catch(() => { }); }
            catch (err) { console.warn('[popup menu]', err); }
        });
        el.addEventListener('mouseover', (e) => {
            const b = e.target && e.target.closest ? e.target.closest('button[data-i]') : null;
            for (const x2 of el.querySelectorAll('button[data-i]')) {
                const it = list[+x2.getAttribute('data-i')];
                x2.style.background = (x2 === b && !x2.disabled)
                    ? ((it && it.emphasis === 'danger') ? C.danger : C.hot) : 'transparent';
            }
        });
        el.addEventListener('mouseleave', () => {
            for (const x2 of el.querySelectorAll('button[data-i]')) x2.style.background = 'transparent';
        });
        // The canvas must not see presses on the menu, or choosing an item would also pan it.
        for (const ev of ['mousedown', 'mouseup', 'contextmenu', 'dblclick']) {
            el.addEventListener(ev, (e) => { e.stopPropagation(); if (ev === 'contextmenu') e.preventDefault(); });
        }
        if (back) {
            // Pressing the backdrop dismisses, the way every other modal in the app does.
            // Everything else it simply eats: that is what makes it modal rather than a
            // panel that happens to be in the middle.
            back.addEventListener('mousedown', (e) => { e.stopPropagation(); close(); });
            for (const ev of ['mouseup', 'click', 'contextmenu', 'dblclick', 'wheel', 'touchstart']) {
                back.addEventListener(ev, (e) => {
                    e.stopPropagation();
                    if (ev === 'contextmenu') e.preventDefault();
                });
            }
        }
        return pop;
    })();
}
