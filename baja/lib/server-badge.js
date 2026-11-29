function () {

    // WHAT THE SERVER IS DOING, OFF TO THE SIDE, WHILE YOU CARRY ON.
    //   const b = await exec('baja/lib/server-badge.js');
    //   b.update([{ name: 'Plan', t0: 1764... }]);   // [] hides it
    //   b.onStop(fn);
    //
    // This replaces a full-screen panel for the generic server wait. The panel was the
    // right answer to "a lookup that says nothing is indistinguishable from one that did
    // not start", and the wrong answer to everything else: it covered the canvas, so a
    // model call that took a minute took the editor with it, and because every .py call
    // raised and dropped one, a screen that fired several in a row FLASHED -- which reads
    // as a glitch rather than as progress.
    //
    // So: a badge in the corner, over nothing that matters, that does not come and go.
    //
    //   - IT DOES NOT INTERCEPT THE CANVAS. The wrapper is pointer-events:none and only
    //     the stop button takes them back, so every pixel of the editor under it stays
    //     live. That is the whole point of moving out of the way rather than dimming.
    //   - IT DOES NOT FLICKER. It waits before the FIRST appearance, so work that finishes
    //     quickly never shows anything; once up it stays up while anything is running and
    //     lingers briefly after the last one, so a burst of calls is one badge rather than
    //     five.
    //   - IT COUNTS. A spinner says wait; seconds say how long you have waited, which is
    //     what tells you whether to keep waiting or go and do something else.
    //
    // Not to be confused with work-spinner.js, which a caller drives with its own label for
    // its own operation. This one is driven by core.js from the .py calls in flight and is
    // the only one with a stop.
    return (async () => {
        const ID = 'baja-server-badge';
        if (window.__bajaServerBadge) return window.__bajaServerBadge;

        const esc = (t) => ('' + (t == null ? '' : t))
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

        try {
            if (!document.getElementById('baja-spin-style')) {
                const st = document.createElement('style');
                st.id = 'baja-spin-style';
                st.textContent = '@keyframes bajaSpin{to{transform:rotate(360deg)}}';
                (document.head || document.documentElement).appendChild(st);
            }
        } catch (e) { }

        let el = null, stopFn = null, items = [], clock = null, shown = false;

        const build = () => {
            if (el) return el;
            const old = document.getElementById(ID);
            if (old && old.parentNode) old.parentNode.removeChild(old);
            el = document.createElement('div');
            el.id = ID;
            el.setAttribute('role', 'status');
            // BOTTOM RIGHT. The top-left holds the layers panel and the selection box, the
            // top-centre the toolbar, the top-right the account controls. This corner is
            // the one place a badge sits over nothing.
            //
            // pointer-events:none on the wrapper, and nowhere else, is what lets the editor
            // keep working underneath: a badge that swallows clicks has taken the canvas
            // away just as surely as the panel it replaced, over a smaller rectangle.
            el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483200;'
                + 'pointer-events:none;display:flex;align-items:center;gap:10px;'
                + 'background:rgba(10,37,64,0.94);color:#e8f0fb;'
                + 'border:1px solid rgba(26,163,189,0.55);border-radius:11px;padding:8px 12px;'
                + 'box-shadow:0 10px 30px rgba(4,16,30,0.45);'
                + 'font:13px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;'
                + 'opacity:0;transition:opacity 160ms ease;';
            el.innerHTML =
                '<svg width="16" height="16" viewBox="0 0 16 16" style="flex:none;animation:bajaSpin 0.9s linear infinite;">'
                + '<circle cx="8" cy="8" r="6.5" fill="none" stroke="rgba(159,196,212,0.28)" stroke-width="2.2"></circle>'
                + '<path d="M8 1.5 a6.5 6.5 0 0 1 6.5 6.5" fill="none" stroke="#2fd0ea" stroke-width="2.2" stroke-linecap="round"></path>'
                + '</svg>'
                + '<div style="min-width:0;">'
                + '<div data-id="what" style="font-weight:600;white-space:nowrap;overflow:hidden;'
                + 'text-overflow:ellipsis;max-width:38vw;"></div>'
                + '<div data-id="clock" style="font-size:11.5px;color:#9fc4d4;margin-top:1px;"></div>'
                + '</div>';
            const stop = document.createElement('button');
            stop.type = 'button';
            stop.textContent = 'Stop waiting';
            stop.title = 'Stop waiting for the server. The server is not told to stop, so the '
                + 'work probably carries on there; this only lets the editor get on.';
            stop.style.cssText = 'pointer-events:auto;cursor:pointer;flex:none;'
                + 'border:1px solid rgba(255,255,255,0.26);background:transparent;color:#cfe4ef;'
                + 'border-radius:8px;padding:5px 10px;font:600 12px system-ui,sans-serif;';
            stop.onmouseenter = () => { stop.style.background = 'rgba(255,255,255,0.09)'; };
            stop.onmouseleave = () => { stop.style.background = 'transparent'; };
            stop.onclick = (e) => {
                try { e.stopPropagation(); } catch (e2) { }
                const f = stopFn;
                if (typeof f === 'function') { try { f(); } catch (e3) { } }
            };
            el.appendChild(stop);
            document.body.appendChild(el);
            clock = el.querySelector('[data-id="clock"]');
            // One frame later, so the transition has something to go from.
            try { requestAnimationFrame(() => { if (el) el.style.opacity = '1'; }); }
            catch (e) { el.style.opacity = '1'; }
            return el;
        };

        const paint = () => {
            if (!el || !items.length) return;
            const what = el.querySelector('[data-id="what"]');
            // The oldest is the one worth naming: it is the one the wait is actually about.
            // The others are counted rather than listed, because a stack of names in a badge
            // is unreadable and the count is the part that matters.
            const first = items[0];
            const extra = items.length - 1;
            // THE NAME ON ITS OWN LINE, and what it is doing underneath. Run together they
            // gave "Isoforms with junction running", which is a sentence nobody would write:
            // these names come from file names and read as labels, not as subjects. So they
            // are shown as labels, with the state under them.
            if (what) {
                what.textContent = (first.name || 'Model')
                    + (extra > 0 ? ('   +' + extra + ' more') : '');
            }
            if (clock) {
                const s = Math.max(0, Math.round((Date.now() - first.t0) / 1000));
                clock.textContent = 'running on the server  ·  '
                    + s + ' second' + (s === 1 ? '' : 's')
                    + (extra > 0 ? ('  ·  ' + items.length + ' in flight') : '');
            }
        };

        // SHOW LATE, HIDE LATE. The delay before the first appearance keeps quick work
        // silent; the linger after the last one keeps a run of calls from strobing. Neither
        // is a guess about speed: both are about not making the screen move more than the
        // work does.
        const SHOW_AFTER = 450, LINGER = 900;
        let showTimer = null, hideTimer = null;
        const tick = setInterval(paint, 500);

        const drop = () => {
            try { if (el && el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            el = null; clock = null; shown = false;
        };

        const api = {
            update(list) {
                items = (Array.isArray(list) ? list : []).slice();
                if (items.length) {
                    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
                    if (shown) { paint(); return; }
                    if (showTimer == null) {
                        showTimer = setTimeout(() => {
                            showTimer = null;
                            if (!items.length) return;
                            shown = true;
                            build();
                            paint();
                        }, SHOW_AFTER);
                    }
                    return;
                }
                if (showTimer != null) { clearTimeout(showTimer); showTimer = null; }
                if (!shown) return;
                if (hideTimer) return;
                hideTimer = setTimeout(() => {
                    hideTimer = null;
                    if (items.length) return;          // something started again
                    try { if (el) el.style.opacity = '0'; } catch (e) { }
                    setTimeout(() => { if (!items.length) drop(); }, 180);
                }, LINGER);
            },
            onStop(fn) { stopFn = fn; },
            visible() { return !!(shown && el); },
            destroy() {
                try { clearInterval(tick); } catch (e) { }
                if (showTimer) clearTimeout(showTimer);
                if (hideTimer) clearTimeout(hideTimer);
                items = [];
                drop();
                try { if (window.__bajaServerBadge === api) window.__bajaServerBadge = null; } catch (e) { }
            }
        };
        try { window.__bajaServerBadge = api; } catch (e) { }
        return api;
    })();
}
