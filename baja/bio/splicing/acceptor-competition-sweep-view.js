function (graph, track, sweep) {

    // WHICH EXON IS THE CONTESTED ONE, as a list you can open.
    //   exec('baja/bio/splicing/acceptor-competition-sweep-view.js', graph, track, sweep)
    //
    // The single-exon picture answers "is this acceptor contested". Over a whole transcript
    // the first question is which exon to look at, and that is a ranked list rather than a
    // drawing: twenty windows side by side would be twenty pictures too small to read.
    //
    // EVERY ROW OPENS ITS OWN PICTURE, which is the only reason a list like this is worth
    // making. The per-exon result is already in hand from the sweep, so opening one costs
    // nothing and shows exactly the numbers the row was ranked on.
    //
    // WHAT COULD NOT BE MEASURED IS ON THE SCREEN. Fifteen rows for an eighteen-exon
    // transcript reads as a complete answer, and the three missing ones are usually missing
    // for a reason worth knowing -- the first exon has no acceptor at all.

    return (async () => {
        if (!sweep || !sweep.ok) return null;
        const esc = (t) => ('' + (t == null ? '' : t)).replace(/&/g, '&amp;')
            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const num = (x) => (+x || 0).toLocaleString();
        const sgn = (v) => (v > 0 ? '+' : '') + num(v);

        try {
            if (window.__bajaAcceptorSweepView && window.__bajaAcceptorSweepView.destroy) {
                window.__bajaAcceptorSweepView.destroy();
            }
        } catch (e) { }

        const el = document.createElement('div');
        el.id = 'baja-acceptor-sweep';
        el.setAttribute('role', 'dialog');
        el.style.cssText = 'position:fixed;inset:0;z-index:2147482455;display:flex;flex-direction:column;'
            + 'background:#0a2540;padding:16px 20px 12px 20px;overflow:auto;color:#eaf6f9;'
            + 'font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px;';

        const BTN = (id, label, primary, extra) =>
            '<button type="button" data-id="' + id + '"' + (extra || '')
            + ' style="background:' + (primary ? 'rgba(26,163,189,0.22)' : 'transparent')
            + ';border:1px solid rgba(159,196,212,0.5);color:#eaf6f9;border-radius:7px;'
            + 'padding:5px 11px;cursor:pointer;font:inherit;white-space:nowrap;">' + esc(label) + '</button>';

        // A BAR PER ROW, so the ranking is visible without reading two columns of decimals:
        // the acceptor's own strength, with the rival drawn against it on the same scale.
        // ONE MEANING PER COLOUR, THE SAME ONE THE DRAWING USES. Orange is "this reaches the
        // acceptor" on the per-exon picture, and here it was painted on every rival bar
        // whatever it scored: a 0.05 rival drew the same orange as a 0.9993 one, so the
        // colour contradicted both the contested chip beside it and the picture the row
        // opens. A rival that does not compete is grey-blue, as it is everywhere else.
        const CC = { self: '#36d1c4', hot: '#e8743b', cold: '#6f94a8' };
        const pair = (mine, rival, contested) => {
            const w = 150, h = 9;
            const bar = (v, colour, y) => (v == null) ? '' :
                ('<rect x="0" y="' + y + '" width="' + Math.max(1, w * Math.max(0, Math.min(1, v)))
                    + '" height="' + h + '" fill="' + colour + '" rx="2"/>');
            return '<svg width="' + w + '" height="' + (h * 2 + 4) + '" style="display:block">'
                + '<rect x="0" y="0" width="' + w + '" height="' + (h * 2 + 4) + '" fill="rgba(159,196,212,0.07)" rx="2"/>'
                + bar(mine, CC.self, 0) + bar(rival, contested ? CC.hot : CC.cold, h + 4) + '</svg>';
        };

        // Written out rather than left to be inferred: a short orange bar and a short
        // grey-blue bar are the same height and opposite findings.
        const legend = () => {
            const sw = (colour, label) => '<span style="display:inline-flex;align-items:center;gap:6px;">'
                + '<span style="width:11px;height:11px;border-radius:2px;background:' + colour
                + ';"></span>' + esc(label) + '</span>';
            return '<div style="display:flex;gap:18px;flex-wrap:wrap;font-size:11.5px;color:#9fc4d4;'
                + 'padding:10px 4px 0 4px;">'
                + sw(CC.self, 'the exon\u2019s own acceptor (upper bar)')
                + sw(CC.hot, 'its strongest rival, where that rival competes (lower bar)')
                + sw(CC.cold, 'its strongest rival, where it does not reach the acceptor')
                + '</div>';
        };

        const th = (t) => '<th style="text-align:left;padding:0 12px 7px 0;color:#9fc4d4;'
            + 'font-weight:500;white-space:nowrap;">' + esc(t) + '</th>';
        const td = (h, style) => '<td style="padding:7px 12px 7px 0;white-space:nowrap;'
            + (style || '') + '">' + h + '</td>';

        const row = (x, i) => '<tr style="border-top:1px solid rgba(159,196,212,0.14)">'
            + td(esc(x.exon), x.contested ? 'font-weight:700;' : '')
            + td(x.contested
                ? '<span style="display:inline-block;padding:1px 8px;border-radius:9px;'
                    + 'background:#d97706;color:#fff;font-size:11px;font-weight:700">contested</span>'
                : '<span style="color:#9fc4d4;font-size:11px;">clear</span>')
            + td(pair(x.acceptor, x.rival, x.contested))
            + td(x.acceptor == null ? '<span style="color:#9fc4d4">not scored</span>' : esc(x.acceptor))
            + td(x.rival == null ? '<span style="color:#9fc4d4">—</span>'
                : (esc(x.rival) + ' <span style="color:#9fc4d4">'
                    + esc(num(Math.abs(x.rival_distance)) + ' nt '
                        + (x.rival_distance < 0 ? 'up' : 'down')) + '</span>'))
            // FOUR DECIMALS WHEN THE MARGIN IS TINY. toLocaleString rounds to three, which
            // turned the 0.0005 between two saturated sites into "+0.001" -- the same false
            // precision the single-exon verdict was changed to stop claiming.
            + td(x.margin == null ? '<span style="color:#9fc4d4">—</span>'
                : esc((x.margin > 0 ? '+' : '')
                    + (Math.abs(x.margin) < 0.01 ? (+x.margin).toFixed(4) : num(x.margin))))
            + td(x.rival_shift == null ? '<span style="color:#9fc4d4">—</span>'
                : esc(sgn(x.rival_shift) + ' nt · ' + (x.rival_in_frame ? 'in frame' : 'frameshift')))
            + td(BTN('open', 'Draw it', x.contested, ' data-row="' + i + '"'))
            + '</tr>';

        el.innerHTML =
            '<div style="display:flex;align-items:flex-start;gap:12px;padding:2px 4px 10px 4px;">'
            + '<div style="flex:1;min-width:0;">'
            + '<div style="font-weight:700;font-size:16px;">Acceptor competition across '
            + num(sweep.measured) + ' exon' + (sweep.measured === 1 ? '' : 's')
            + (sweep.track ? (' · ' + esc(sweep.track)) : '') + '</div>'
            + '<div style="font-size:12px;color:#cfe9f3;margin-top:4px;">' + esc(sweep.headline)
            + ' ' + esc(sweep.scale) + '.</div>'
            + '</div>' + BTN('close', 'Close') + '</div>'
            + '<div style="background:#07202f;border-radius:9px;padding:12px;">'
            + '<table style="width:100%;border-collapse:collapse;font-size:12px;"><tr>'
            + th('exon') + th('') + th('acceptor vs rival') + th('acceptor') + th('strongest rival')
            + th('margin') + th('5′ end would move') + th('') + '</tr>'
            + sweep.rows.map(row).join('') + '</table>' + legend() + '</div>'
            + (sweep.skipped && sweep.skipped.length
                ? ('<div style="font-size:12px;color:#ffd9a0;padding:10px 4px 0 4px;">'
                    + 'Not measured: ' + sweep.skipped.map((s) => esc(s.exon) + ' — '
                        + esc(s.reason)).join('; ') + '</div>')
                : '')
            + '<div style="font-size:11px;color:#9fc4d4;padding:10px 4px 0 4px;">' + esc(sweep.note) + '</div>'
            + '<div data-id="said" style="font-size:12px;color:#ffd9a0;padding:8px 4px 0 4px;min-height:16px;"></div>';

        document.body.appendChild(el);

        const pop = { el: el, destroy: null, sweep: sweep };
        function close() {
            try { document.removeEventListener('keydown', onKey, true); } catch (e) { }
            try { if (el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            if (window.__bajaAcceptorSweepView === pop) window.__bajaAcceptorSweepView = null;
        }
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
        document.addEventListener('keydown', onKey, true);
        pop.destroy = close;
        try { window.__bajaAcceptorSweepView = pop; } catch (e) { }

        const say = (t) => { try { const n = el.querySelector('[data-id="said"]'); if (n) n.textContent = t || ''; } catch (e) { } };

        el.addEventListener('click', async (e) => {
            const b = e.target && e.target.closest ? e.target.closest('button[data-id]') : null;
            if (!b) return;
            const id = b.getAttribute('data-id');
            if (id === 'close') { close(); return; }
            if (id !== 'open') return;
            const i = +b.getAttribute('data-row');
            const x = sweep.rows[i];
            if (!x || !x.result) { say('that row has no measurement to draw'); return; }
            // LEFT OPEN UNDERNEATH. The picture is one exon out of the ranking, and closing
            // the ranking to show it would take away the thing being navigated; Escape comes
            // back to this list.
            try {
                await exec('baja/bio/splicing/acceptor-competition-view.js', graph, track,
                    x.annotation, x.result);
            } catch (e2) { say('that exon could not be drawn: ' + (e2 && e2.message ? e2.message : e2)); }
        });
        for (const ev of ['mousedown', 'mouseup', 'wheel', 'dblclick']) {
            el.addEventListener(ev, (e) => { e.stopPropagation(); });
        }
        return pop;
    })();
}
