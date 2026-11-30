function (graph, genegraph_panel_layout, result) {

    // EVERY OLIGO THE PASTE READ, AND A WAY TO GO AND LOOK AT EACH ONE.
    //   exec('baja/data/paste-oligos-view.js', graph, layout, pasteResult)
    //
    // A quote carries a hundred and sixty-nine oligos. The side panel that reported them
    // could hold a couple of dozen rows, said "+145 more", and offered no way to reach any
    // of them: the compounds were on the track, and finding one meant knowing its
    // coordinate and driving the view there by hand. A plate is a list, and a list of this
    // length needs a page.
    //
    // FOUR OUTCOMES, EACH ONE A DIFFERENT FACT, grouped rather than mixed:
    //   placed        mapped antisense and put on a track -- the ones with somewhere to go
    //   already there the same compound was on the board already; not doubled
    //   sense         matched the transcript AS WRITTEN: a control, a sense strand or a
    //                 design error, and not an antisense compound against that track
    //   unmatched     no exact match on any open track
    // A page that showed only the placed ones would read as a complete answer to a plate
    // that was mostly unplaced, which is the failure worth avoiding here.
    //
    // THE BUTTONS GO THROUGH THE EDITOR'S OWN FRAMING. editor-capabilities.js's frameRange
    // waits out a running animation, frames a readable number of bases however short the
    // target is, and keeps the track's y range; a second implementation lands somewhere
    // subtly different, which is the kind of difference nobody reports and everybody
    // notices.

    return (async () => {
        const r = result;
        if (!r || !r.ok) return null;

        const esc = (t) => ('' + (t == null ? '' : t)).replace(/&/g, '&amp;')
            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const num = (x) => (+x || 0).toLocaleString();

        try {
            if (window.__bajaPastedOligoView && window.__bajaPastedOligoView.destroy) {
                window.__bajaPastedOligoView.destroy();
            }
        } catch (e) { }
        // A chip left from an earlier visit would offer a way back to a page that is now
        // the one on screen.
        try {
            const back = document.getElementById('baja-pasted-oligos-back');
            if (back && back.parentNode) back.parentNode.removeChild(back);
        } catch (e) { }

        // One row per oligo IN THE ORDER THE QUOTE LISTS THEM, which is the order of the
        // plate and the order of the page someone is reading beside this.
        const hitsOf = new Map();
        for (const h of (r.hits || [])) {
            if (!hitsOf.has(h.oligo)) hitsOf.set(h.oligo, []);
            hitsOf.get(h.oligo).push(h);
        }
        const placedKey = new Set();
        for (const p of (r.placed || [])) placedKey.add(p.track + ':' + p.lo + ':' + p.bases);

        const rows = (r.oligos || []).map((o, i) => {
            const hs = hitsOf.get(o) || [];
            const anti = hs.filter((h) => h.orientation === 'antisense');
            const sense = hs.filter((h) => h.orientation === 'sense');
            let state, where = '';
            if (anti.length) {
                const on = anti[0];
                // AN INEXACT PLACEMENT IS NOT AN EXACT ONE, and the row has to say which:
                // once a retry has run, "placed" on its own would cover both.
                if (on.mismatches) {
                    return { i: i + 1, o: o, state: 'placed \u00b7 ' + on.mismatches + 'mm',
                        where: on.trackName + ' ' + num(on.start) + '\u2013' + num(on.end),
                        go: on };
                }
                const key = (on.trackName) + ':' + Math.min(on.start, on.end) + ':' + ('' + o.bases).toUpperCase();
                state = placedKey.has(key) ? 'placed' : 'already there';
                where = on.trackName + ' ' + num(on.start) + '–' + num(on.end);
            } else if (sense.length) {
                state = 'sense';
                where = sense[0].trackName + ' ' + num(sense[0].start) + '–' + num(sense[0].end);
            } else {
                state = 'unmatched';
            }
            return { i: i + 1, o: o, state: state, where: where, go: anti[0] || sense[0] || null };
        });

        const count = (s) => rows.filter((x) => x.state === s).length;

        const el = document.createElement('div');
        el.id = 'baja-pasted-oligos';
        el.setAttribute('role', 'dialog');
        el.style.cssText = 'position:fixed;inset:0;z-index:2147482455;display:flex;flex-direction:column;'
            + 'background:#0a2540;padding:16px 20px 12px 20px;overflow:auto;color:#eaf6f9;'
            + 'font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px;';

        const BTN = (id, label, primary, extra) =>
            '<button type="button" data-id="' + id + '"' + (extra || '')
            + ' style="background:' + (primary ? 'rgba(26,163,189,0.22)' : 'transparent')
            + ';border:1px solid rgba(159,196,212,0.5);color:#eaf6f9;border-radius:7px;'
            + 'padding:5px 11px;cursor:pointer;font:inherit;white-space:nowrap;">' + esc(label) + '</button>';

        const CHIP = { 'placed': '#15803d', 'already there': '#475569',
            'sense': '#d97706', 'unmatched': '#6f94a8' };
        // An inexact placement reads amber, not green: it is a weaker claim than an exact
        // one and the colour should not say otherwise.
        const chipColour = (s) => CHIP[s] || (/^placed \u00b7/.test(s) ? '#d97706' : '#475569');
        const chip = (s) => '<span style="display:inline-block;padding:1px 8px;border-radius:9px;'
            + 'background:' + chipColour(s) + ';color:#fff;font-size:11px;'
            + 'font-weight:700;white-space:nowrap">' + esc(s) + '</span>';

        const th = (t) => '<th style="text-align:left;padding:0 12px 7px 0;color:#9fc4d4;'
            + 'font-weight:500;white-space:nowrap;">' + esc(t) + '</th>';
        const td = (h, style) => '<td style="padding:6px 12px 6px 0;white-space:nowrap;'
            + (style || '') + '">' + h + '</td>';

        const shape = (o) => o.gapmer
            ? (o.gapmer.pattern + ' ' + o.gapmer.wing5 + '/DNA')
            : (o.chemistry || '');

        const row = (x) => '<tr style="border-top:1px solid rgba(159,196,212,0.14)">'
            + td('<span style="color:#9fc4d4">' + x.i + '</span>')
            + td('<span style="font-family:ui-monospace,Menlo,Consolas,monospace">'
                + esc(x.o.bases) + '</span>')
            + td('<span style="color:#9fc4d4">' + esc(x.o.length + ' nt') + '</span>')
            + td('<span style="color:#9fc4d4">' + esc(shape(x.o)) + '</span>')
            + td(chip(x.state))
            + td(x.where ? esc(x.where) : '<span style="color:#9fc4d4">—</span>')
            + td(x.go ? BTN('go', 'Go to it', x.state === 'placed', ' data-row="' + (x.i - 1) + '"') : '')
            + '</tr>';

        el.innerHTML =
            '<div style="display:flex;align-items:flex-start;gap:12px;padding:2px 4px 10px 4px;">'
            + '<div style="flex:1;min-width:0;">'
            + '<div style="font-weight:700;font-size:16px;">' + num(rows.length)
            + ' oligos read from the pasted quote</div>'
            + '<div style="font-size:12px;color:#cfe9f3;margin-top:4px;">'
            + num(count('placed')) + ' placed as antisense compounds'
            + (count('already there') ? (', ' + num(count('already there')) + ' already on the board') : '')
            + (count('sense') ? (', ' + num(count('sense')) + ' matched in the sense orientation and not placed') : '')
            + (count('unmatched') ? (', ' + num(count('unmatched')) + ' matched no open track') : '')
            + '. Read unit by unit from the notation; no model transcribed a base.</div>'
            + '</div>'
            // RETRYING IS OFFERED ONLY WHERE IT COULD HELP. With nothing unmatched there is
            // nothing to loosen the search for, and a button that cannot change anything is
            // worse than no button.
            + (count('unmatched')
                ? (BTN('mm1', 'Retry the ' + num(count('unmatched')) + ' unmatched at 1 mismatch', true)
                    + BTN('mm2', 'at 2') + BTN('mm3', 'at 3'))
                : '')
            + BTN('close', 'Close') + '</div>'
            + '<div style="background:#07202f;border-radius:9px;padding:12px;">'
            + '<table style="width:100%;border-collapse:collapse;font-size:12px;"><tr>'
            + th('#') + th('sequence (5′→3′)') + th('length') + th('chemistry')
            + th('') + th('where it mapped') + th('') + '</tr>'
            + rows.map(row).join('') + '</table></div>'
            + ((r.parsed && (r.parsed.unknown || []).length)
                ? ('<div style="font-size:12px;color:#ffd9a0;padding:10px 4px 0 4px;">'
                    + 'Notation not recognised: ' + esc(r.parsed.unknown.join(', '))
                    + ' — a run stops at a token this does not know rather than skipping it, '
                    + 'so any oligo containing one is short or missing above.</div>')
                : '')
            + '<div style="font-size:11px;color:#9fc4d4;padding:10px 4px 0 4px;">'
            + 'An ASO binds as the reverse complement of its target, so antisense is the '
            + 'expected orientation; a sense hit is a control, a sense strand or a design '
            + 'error, and is not placed as an antisense compound. Only exact matches are '
            + 'placed: a 20-mer allowed a couple of mismatches lands on a transcript by chance '
            + 'often enough that the hits stop meaning anything.'
            + ((r.oligos && r.oligos[0] && r.oligos[0].backbone)
                ? (' ' + esc(r.oligos[0].backbone) + '.') : '')
            + '</div>'
            + (r.retryNote
                ? ('<div style="font-size:12px;color:#ffd9a0;padding:10px 4px 0 4px;">'
                    + esc(r.retryNote) + '</div>')
                : '')
            + '<div data-id="said" style="font-size:12px;color:#ffd9a0;padding:8px 4px 0 4px;'
            + 'min-height:16px;"></div>';

        document.body.appendChild(el);

        // THE PAGE IS PUT DOWN, NOT THROWN AWAY, WHEN YOU GO TO SOMETHING.
        //
        // Pressing Go to it has to take the page off the screen -- framing a compound behind
        // a full-screen panel is a move nobody can see -- but the list is the thing you were
        // working through, and re-pasting a quote to get back to row 40 is not a way to
        // work. So a go-to stashes the result and leaves a way back; Close, and Escape,
        // throw it away. That is the whole difference between the two.
        const stash = (res) => {
            try {
                window.__bajaPastedOligoStash = { graph: graph,
                    layout: genegraph_panel_layout, result: res };
            } catch (e) { }
        };
        const dropStash = () => {
            try { window.__bajaPastedOligoStash = null; } catch (e) { }
            try {
                const c = document.getElementById('baja-pasted-oligos-back');
                if (c && c.parentNode) c.parentNode.removeChild(c);
            } catch (e) { }
        };
        // The way back: a chip, because a canvas message cannot be pressed and a page that
        // can only be reached by re-pasting is a page you do not go back to.
        const showBack = (res) => {
            try {
                const old2 = document.getElementById('baja-pasted-oligos-back');
                if (old2 && old2.parentNode) old2.parentNode.removeChild(old2);
            } catch (e) { }
            let chip = null;
            try {
                chip = document.createElement('button');
                chip.id = 'baja-pasted-oligos-back';
                chip.type = 'button';
                chip.textContent = '\u2039 Back to the ' + num((res.oligos || []).length) + ' oligos';
                chip.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147482454;'
                    + 'background:#0a2540;border:1px solid rgba(159,196,212,0.55);color:#eaf6f9;'
                    + 'border-radius:8px;padding:8px 14px;cursor:pointer;font:inherit;'
                    + 'font-size:13px;box-shadow:0 2px 10px rgba(0,0,0,0.4);';
                chip.addEventListener('click', async (ev) => {
                    ev.stopPropagation();
                    try { if (chip.parentNode) chip.parentNode.removeChild(chip); } catch (e) { }
                    const st = window.__bajaPastedOligoStash;
                    if (!st || !st.result) return;
                    try {
                        await exec('baja/data/paste-oligos-view.js', st.graph, st.layout, st.result);
                    } catch (e) { }
                });
                for (const ev2 of ['mousedown', 'mouseup', 'wheel', 'dblclick']) {
                    chip.addEventListener(ev2, (e2) => { e2.stopPropagation(); });
                }
                document.body.appendChild(chip);
            } catch (e) { }
        };

        const pop = { el: el, destroy: null, rows: rows };
        // Closing without keeping anything: what Close and Escape do.
        function close() {
            try { document.removeEventListener('keydown', onKey, true); } catch (e) { }
            try { if (el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            if (window.__bajaPastedOligoView === pop) window.__bajaPastedOligoView = null;
            dropStash();
        }
        // Putting it down and keeping the way back: what Go to it does.
        function setAside() {
            try { document.removeEventListener('keydown', onKey, true); } catch (e) { }
            try { if (el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            if (window.__bajaPastedOligoView === pop) window.__bajaPastedOligoView = null;
            stash(r);
            showBack(r);
        }
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
        document.addEventListener('keydown', onKey, true);
        pop.destroy = close;
        try { window.__bajaPastedOligoView = pop; } catch (e) { }

        const say = (t) => { try { const n = el.querySelector('[data-id="said"]'); if (n) n.textContent = t || ''; } catch (e) { } };

        el.addEventListener('click', async (e) => {
            const b = e.target && e.target.closest ? e.target.closest('button[data-id]') : null;
            if (!b) return;
            const id = b.getAttribute('data-id');
            if (id === 'close') { close(); return; }
            // THREE IS THE WIDEST THIS OFFERS, and the ceiling is in the searcher rather
            // than here: a tolerance that climbs with the probe length stops being a search
            // and becomes a list of everything. What three costs is not hidden -- the chance
            // rate comes back with the result and lands on the page.
            const mm = /^mm([123])$/.test(id) ? +(/^mm([123])$/.exec(id)[1]) : 0;
            if (mm) {
                // THE RETRY IS FOR THE UNMATCHED ONES ONLY. Re-running everything would
                // re-place oligos that already have an exact home, at a looser tolerance,
                // and an exact placement quietly replaced by a two-mismatch one is the worst
                // thing this could do.
                const stuck = rows.filter((x) => x.state === 'unmatched').map((x) => x.o);
                if (!stuck.length) { say('nothing is unmatched'); return; }
                b.disabled = true;
                say('Searching the open tracks within ' + mm + ' substitution'
                    + (mm === 1 ? '' : 's') + '\u2026');
                let again = null;
                try {
                    again = await exec('baja/chem/map-oligos-to-tracks.js', graph, stuck,
                        { mismatches: mm });
                } catch (e2) { again = null; }
                if (!again || !again.ok) {
                    say((again && again.reason) || 'that search could not be run');
                    b.disabled = false; return;
                }
                if (!(again.hits || []).length) {
                    // A MISS AT A WIDER TOLERANCE IS A FINDING. These oligos are not against
                    // anything on this board, and saying so beats leaving the button looking
                    // like it did nothing.
                    say('None of the ' + stuck.length + ' matched within ' + mm
                        + ' substitution' + (mm === 1 ? '' : 's') + ' either, in either '
                        + 'orientation. ' + (again.note || ''));
                    b.disabled = false; return;
                }
                let put = null;
                try { put = await exec('baja/chem/place-oligo-compounds.js', graph, again.hits, {}); }
                catch (e2) { put = null; }
                const n = (put && put.placed) ? put.placed.length : 0;
                // The page is rebuilt from the new result rather than patched, so what it
                // shows is one answer and not two merged by hand.
                const merged = {
                    ok: true, oligos: r.oligos,
                    hits: (r.hits || []).concat(again.hits || []),
                    unmatched: again.unmatched || [],
                    placed: (r.placed || []).concat((put && put.placed) || []),
                    skippedExisting: r.skippedExisting, senseNotPlaced: r.senseNotPlaced,
                    parsed: r.parsed, mapped: r.mapped, retried: mm,
                    retryNote: n + ' of ' + stuck.length + ' placed at ' + mm + ' substitution'
                        + (mm === 1 ? '' : 's') + '. ' + (again.note || '')
                };
                close();
                try { await exec('baja/data/paste-oligos-view.js', graph, genegraph_panel_layout, merged); }
                catch (e2) { try { graph.setMessage(' ' + merged.retryNote + ' '); } catch (e3) { } }
                return;
            }
            if (id !== 'go') return;
            const x = rows[+b.getAttribute('data-row')];
            if (!x || !x.go) { say('that row has nowhere to go'); return; }
            const h = x.go;
            const lo = Math.min(h.start, h.end), hi = Math.max(h.start, h.end);
            if (!isFinite(lo) || !isFinite(hi)) { say('that hit has no coordinates'); return; }
            // SET ASIDE BEFORE THE MOVE, not closed. The page covers the canvas and framing
            // a compound behind it is a move nobody can see, but the list is the thing being
            // worked through: the way back stays on screen until Close takes it away.
            setAside();
            try {
                const CAP = await exec('baja/manchester/menu/editor-capabilities.js',
                    graph, genegraph_panel_layout);
                if (CAP && CAP.frameRange) {
                    await CAP.frameRange(h.track, lo, hi);
                    try { graph.selectedTrack = h.track; } catch (e2) { }
                    // THIS ONE AND NOTHING ELSE. Arriving at a compound with forty others
                    // still highlighted is arriving at a crowd: the point of being sent
                    // somewhere is that the thing you were sent to is the thing lit up.
                    // Both selection routes have to be cleared, which is why this goes
                    // through one file rather than two lines written here.
                    let sel = null;
                    try {
                        sel = await exec('baja/chem/select-one-compound.js', graph, h.track,
                            { lo: lo, hi: hi, bases: x.o.bases });
                    } catch (e2) { sel = null; }
                    try { if (graph.wake) graph.wake(); } catch (e2) { }
                    try {
                        graph.setMessage(' ' + x.o.bases + ' · ' + h.trackName + ' '
                            + num(lo) + '–' + num(hi) + ' · ' + h.orientation
                            + ((sel && sel.found) ? ' · selected'
                                : ' · nothing placed here to select') + ' ');
                    } catch (e2) { }
                    return;
                }
            } catch (e2) { }
            try { graph.setMessage(' Could not move the view to ' + num(lo) + '. '); } catch (e2) { }
        });
        for (const ev of ['mousedown', 'mouseup', 'wheel', 'dblclick']) {
            el.addEventListener(ev, (e) => { e.stopPropagation(); });
        }
        return pop;
    })();
}
