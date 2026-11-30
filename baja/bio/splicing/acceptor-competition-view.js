function (graph, track, exon, result) {

    // THE COMPETITION, FULL SCREEN AND DRAWN.
    //   exec('baja/bio/splicing/acceptor-competition-view.js', graph, track, exon, r)
    //
    // The side panel could say "rank 1 of 4" and "level with a competing site" in the same
    // breath and leave a reader working out which site it meant. Competition is a picture:
    // where the other acceptors are, how far from this one, how tall, and which side of the
    // exon boundary they sit on. All of that is spatial and none of it reads well as a list.
    //
    // THE LINE ACROSS THE TOP IS THE WHOLE POINT. A dashed rule at the annotated acceptor's
    // own score runs the width of the window, so a site that reaches it is visible at a
    // glance and no one has to compare decimals. That is the comparison the numbers were
    // making and failing to show.
    //
    // SCORES CROWD AGAINST 1.0, so the bars of two strong sites are the same height and
    // look like a drawing fault. They are not: that IS the finding. When two or more sites
    // sit above 0.9 the picture adds a strip that stretches the 0.9-1.0 band across the
    // full height, where the real shape of the top of the range is, with the gap between
    // them written on it -- and says when that gap is too small for the model to resolve.
    //
    // UPSTREAM AND DOWNSTREAM ARE DRAWN AS WHAT THEY DO. The exon lane under the axis shows
    // the exon as it is, and the ghost under each strong rival shows where its 5' end would
    // land: longer to the left, shorter to the right, with the frame named. A competing
    // acceptor is not a number, it is a different exon.
    //
    // IT IS SITE STRENGTH, NOT PSI, on the picture as well as in the panel.

    return (async () => {
        const r = result;
        if (!r || !r.ok) return null;

        const esc = (t) => ('' + (t == null ? '' : t)).replace(/&/g, '&amp;')
            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const num = (x) => (+x || 0).toLocaleString();
        const sgn = (v) => (v > 0 ? '+' : '') + num(v);

        try {
            if (window.__bajaAcceptorCompetitionView && window.__bajaAcceptorCompetitionView.destroy) {
                window.__bajaAcceptorCompetitionView.destroy();
            }
        } catch (e) { }

        const C = {
            self: '#36d1c4',        // the annotated acceptor
            rivalHot: '#e8743b',    // a rival that reaches it
            rival: '#6f94a8',       // everything else
            exon: 'rgba(54,209,196,0.13)',
            intron: 'rgba(159,196,212,0.06)',
            rule: 'rgba(232,116,59,0.85)',
            axis: 'rgba(159,196,212,0.45)',
            text: '#eaf6f9', dim: '#9fc4d4'
        };

        const el = document.createElement('div');
        el.id = 'baja-acceptor-competition';
        el.setAttribute('role', 'dialog');
        el.style.cssText = 'position:fixed;inset:0;z-index:2147482460;display:flex;flex-direction:column;'
            + 'background:#0a2540;padding:16px 20px 12px 20px;overflow:auto;color:#eaf6f9;'
            + 'font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px;';

        const BTN = (id, label, primary) =>
            '<button type="button" data-id="' + id + '" style="background:'
            + (primary ? 'rgba(26,163,189,0.22)' : 'transparent')
            + ';border:1px solid rgba(159,196,212,0.5);color:#eaf6f9;border-radius:7px;'
            + 'padding:6px 13px;cursor:pointer;font:inherit;white-space:nowrap;">' + esc(label) + '</button>';

        // ---- the picture ------------------------------------------------------------------
        const build = (res) => {
            const W = 1180, PAD = 56;
            const PLOT_H = 300, LANE_H = 112, ZOOM_H = 132;
            const win = +res.window;
            const rows = (res.rows || []).slice();
            const mine = rows.find((x) => x.isAuthentic) || null;
            const top = rows.filter((x) => !x.near).slice(0, 1)[0] || null;
            const strong = rows.filter((x) => x.score >= 0.9);
            const showZoom = strong.length >= 2;

            const innerW = W - PAD * 2;
            // Transcript order left to right: upstream negative, downstream positive, the
            // acceptor dead centre. Not genomic order, which would mirror on a minus-strand
            // gene and put "upstream" on the right for half of all genes.
            const X = (d) => PAD + innerW * ((d + win) / (2 * win));
            // ROOM ABOVE THE PLOT FOR THE TWO SIDE LABELS. They have now collided with both
            // ends: at the top they ran through the rule and the tallest bar's own number,
            // and moved down to the axis they ran through the SHORT bars instead. There is
            // no empty row inside a plot whose bars can be any height, so they get a band of
            // their own outside it.
            const topY = 54, baseY = topY + PLOT_H;
            const Y = (s) => baseY - Math.max(0, Math.min(1, s)) * PLOT_H;

            const exonLen = Math.max(1, (+res.exon.hi - +res.exon.lo + 1));
            const exonRight = Math.min(win, exonLen);     // the exon runs rightward from 0

            let s = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="'
                + (baseY + LANE_H + (showZoom ? ZOOM_H : 0) + 30) + '" '
                + 'style="display:block;width:100%;height:auto;font-family:inherit">';

            // intron / exon ground
            s += '<rect x="' + PAD + '" y="' + topY + '" width="' + (X(0) - PAD) + '" height="' + PLOT_H
                + '" fill="' + C.intron + '"/>';
            s += '<rect x="' + X(0) + '" y="' + topY + '" width="' + (X(exonRight) - X(0)) + '" height="'
                + PLOT_H + '" fill="' + C.exon + '"/>';
            if (exonRight < win) {
                s += '<rect x="' + X(exonRight) + '" y="' + topY + '" width="' + (X(win) - X(exonRight))
                    + '" height="' + PLOT_H + '" fill="' + C.intron + '"/>';
            }
            s += '<text x="' + (PAD + 8) + '" y="' + (topY - 34) + '" fill="' + C.dim
                + '" font-size="11">upstream · intron · a site here LENGTHENS the exon</text>';
            s += '<text x="' + (X(0) + 8) + '" y="' + (topY - 34) + '" fill="' + C.dim
                + '" font-size="11">downstream · into the exon · a site here SHORTENS it</text>';

            // score grid
            for (const g of [0, 0.25, 0.5, 0.75, 1]) {
                s += '<line x1="' + PAD + '" y1="' + Y(g) + '" x2="' + (W - PAD) + '" y2="' + Y(g)
                    + '" stroke="' + C.axis + '" stroke-width="0.6" stroke-dasharray="2 5"/>';
                s += '<text x="' + (PAD - 8) + '" y="' + (Y(g) + 4) + '" fill="' + C.dim
                    + '" font-size="10" text-anchor="end">' + g.toFixed(2) + '</text>';
            }

            // THE RULE AT THE ACCEPTOR'S OWN SCORE: the comparison, drawn.
            if (mine) {
                s += '<line x1="' + PAD + '" y1="' + Y(mine.score) + '" x2="' + (W - PAD) + '" y2="'
                    + Y(mine.score) + '" stroke="' + C.rule + '" stroke-width="1.4" stroke-dasharray="7 5"/>';
                s += '<text x="' + (W - PAD) + '" y="' + (Y(mine.score) - 7) + '" fill="' + C.rule
                    + '" font-size="11" text-anchor="end">this acceptor: ' + mine.score
                    + ' — anything reaching this line competes</text>';
            }

            // bars
            for (const row of rows) {
                const x = X(row.distance), h = baseY - Y(row.score);
                const hot = !row.near && mine && row.score >= mine.score - 0.05;
                const col = row.isAuthentic ? C.self : (hot ? C.rivalHot : C.rival);
                const bw = row.isAuthentic ? 9 : 7;
                s += '<rect x="' + (x - bw / 2) + '" y="' + Y(row.score) + '" width="' + bw
                    + '" height="' + Math.max(1, h) + '" fill="' + col + '" rx="1.5"/>';
                if (row.isAuthentic || hot || row.score >= 0.3) {
                    s += '<text x="' + x + '" y="' + (Y(row.score) - 6) + '" fill="' + col
                        + '" font-size="11" font-weight="' + (row.isAuthentic ? 700 : 500)
                        + '" text-anchor="middle">' + row.score + '</text>';
                }
            }

            // axis
            s += '<line x1="' + PAD + '" y1="' + baseY + '" x2="' + (W - PAD) + '" y2="' + baseY
                + '" stroke="' + C.axis + '" stroke-width="1"/>';
            const ticks = [-win, -Math.round(win / 2), 0, Math.round(win / 2), win];
            for (const d of ticks) {
                s += '<line x1="' + X(d) + '" y1="' + baseY + '" x2="' + X(d) + '" y2="' + (baseY + 5)
                    + '" stroke="' + C.axis + '" stroke-width="1"/>';
                s += '<text x="' + X(d) + '" y="' + (baseY + 18) + '" fill="' + C.dim
                    + '" font-size="10" text-anchor="middle">'
                    + (d === 0 ? 'acceptor' : (sgn(d) + ' nt')) + '</text>';
            }

            // ---- the exon lane: what each strong site would make the exon ------------------
            const laneY = baseY + 40;
            s += '<text x="' + PAD + '" y="' + (laneY - 8) + '" fill="' + C.dim + '" font-size="11">'
                + 'the exon, and where each competing site would put its 5′ end</text>';
            s += '<rect x="' + X(0) + '" y="' + laneY + '" width="' + (X(exonRight) - X(0))
                + '" height="16" fill="' + C.self + '" rx="3"/>';
            s += '<text x="' + (X(0) + 6) + '" y="' + (laneY + 12) + '" fill="#07202f" font-size="10" '
                + 'font-weight="700">' + esc((res.exon.name || 'this exon')) + '</text>';
            let gy = laneY + 24;
            for (const row of rows) {
                if (row.near || row.score < 0.3) continue;
                const from = Math.min(row.distance, exonRight), to = exonRight;
                s += '<rect x="' + X(from) + '" y="' + gy + '" width="' + Math.max(2, X(to) - X(from))
                    + '" height="11" fill="none" stroke="' + (mine && row.score >= mine.score - 0.05
                        ? C.rivalHot : C.rival) + '" stroke-width="1.2" stroke-dasharray="4 3" rx="2"/>';
                s += '<text x="' + (X(Math.min(from, 0)) - 8) + '" y="' + (gy + 10) + '" fill="' + C.dim
                    + '" font-size="10" text-anchor="end">' + sgn(row.shift) + ' nt · '
                    + (row.inFrame ? 'in frame' : 'frameshift') + '</text>';
                gy += 18;
                if (gy > laneY + LANE_H - 14) break;
            }

            // ---- the top of the range, stretched ------------------------------------------
            if (showZoom) {
                const zy = baseY + LANE_H + 26, zh = ZOOM_H - 46;
                const lo = Math.min.apply(null, strong.map((x) => x.score));
                const hi = Math.max.apply(null, strong.map((x) => x.score));
                // THE STRIP HAS A FLOOR. Stretching the real gap to the full height made
                // 0.0005 look like a chasm: the picture shouted a difference while the
                // caption under it said the model cannot resolve one. A minimum span of
                // 0.01 means a gap too small to matter draws as a gap too small to see,
                // and only a real separation opens up.
                const span = Math.max(0.01, hi - lo);
                const mid = (hi + lo) / 2;
                const ZY = (v) => zy + zh / 2 - ((v - mid) / span) * zh;
                s += '<text x="' + PAD + '" y="' + (zy - 8) + '" fill="' + C.dim + '" font-size="11">'
                    + 'the top of the range, stretched: ' + strong.length
                    + ' sites score above 0.90 and their bars above are the same height</text>';
                s += '<rect x="' + PAD + '" y="' + zy + '" width="' + innerW + '" height="' + zh
                    + '" fill="rgba(159,196,212,0.05)" rx="4"/>';
                for (const row of strong) {
                    const x = X(row.distance);
                    const col = row.isAuthentic ? C.self : C.rivalHot;
                    s += '<circle cx="' + x + '" cy="' + ZY(row.score) + '" r="5" fill="' + col + '"/>';
                    s += '<text x="' + (x + 9) + '" y="' + (ZY(row.score) + 4) + '" fill="' + col
                        + '" font-size="11">' + row.score + (row.isAuthentic ? ' (this acceptor)' : '')
                        + '</text>';
                }
                const gap = +(hi - lo).toFixed(4);
                s += '<text x="' + (W - PAD) + '" y="' + (zy + zh + 16) + '" fill="' + C.dim
                    + '" font-size="11" text-anchor="end">' + (gap < 0.01
                        ? ('they are ' + gap + ' apart, which is not a gap this model resolves: '
                            + 'treat them as equally strong')
                        : ('they are ' + gap + ' apart')) + '</text>';
            }

            s += '</svg>';
            return s;
        };

        const header = (res) => {
            const chip = (text, colour) => '<span style="display:inline-block;padding:2px 10px;'
                + 'border-radius:10px;background:' + colour + ';color:#fff;font-size:11.5px;'
                + 'font-weight:700">' + esc(text) + '</span>';
            const colour = /OUTSCORED/.test(res.verdict) ? '#c0392b'
                : (/top of the model|too close/.test(res.verdict) ? '#d97706'
                    : (/not scored/.test(res.verdict) ? '#475569' : '#15803d'));
            return '<div style="display:flex;align-items:flex-start;gap:12px;padding:2px 4px 10px 4px;">'
                + '<div style="flex:1;min-width:0;">'
                + '<div style="font-weight:700;font-size:16px;">Acceptor competition · '
                + esc((res.exon && res.exon.name) || (exon && exon.name) || 'this exon')
                + ' · ' + esc(track && track.name ? track.name : '') + '</div>'
                + '<div style="margin-top:6px;">' + chip(res.verdict, colour) + '</div>'
                + '<div style="font-size:12px;color:#cfe9f3;margin-top:6px;">' + esc(res.headline)
                + ' ' + esc(res.scale) + '.</div>'
                + '</div>'
                + BTN('layer', 'Draw on the track', true)
                + BTN('w100', '±100 nt') + BTN('w300', '±300 nt') + BTN('w1000', '±1,000 nt')
                + BTN('svg', 'SVG') + BTN('close', 'Close')
                + '</div>';
        };

        const rowsTable = (res) => {
            const th = (t) => '<th style="text-align:left;padding:0 12px 6px 0;color:#9fc4d4;'
                + 'font-weight:500;white-space:nowrap;">' + esc(t) + '</th>';
            const td = (t, b) => '<td style="padding:4px 12px 4px 0;white-space:nowrap;'
                + (b ? 'font-weight:700;' : '') + '">' + esc(t) + '</td>';
            return '<table style="width:100%;border-collapse:collapse;font-size:12px;">'
                + '<tr>' + th('score') + th('where') + th('rank in window') + th('on this track')
                + th('5′ end moves') + th('frame') + '</tr>'
                + (res.rows || []).map((x) => '<tr style="border-top:1px solid rgba(159,196,212,0.14)">'
                    + td(x.score, x.isAuthentic)
                    + td(x.isAuthentic ? 'this exon’s acceptor'
                        : (x.side + ' ' + num(Math.abs(x.distance)) + ' nt, ' + x.where), x.isAuthentic)
                    + td(x.rank + ' of ' + x.outOf)
                    + td('above ' + x.percentile_track + '%')
                    + td(x.isAuthentic ? '—' : (sgn(x.shift) + ' nt'))
                    + td(x.isAuthentic ? '—' : (x.inFrame ? 'in frame' : 'frameshift'))
                    + '</tr>').join('')
                + '</table>';
        };

        // THE COLOURS SAY WHAT THEY MEAN, ON THE SCREEN. Teal, orange and grey-blue each
        // carry one fact here, and a reader who has to infer which is which from context
        // will get it wrong in the case that matters: a short orange bar and a short
        // grey-blue bar are the same height and opposite findings. The threshold is written
        // out rather than described, because "reaches it" is a number and hiding the number
        // is how a legend becomes decoration.
        const legend = (res) => {
            const mine = (res.rows || []).find((x) => x.isAuthentic);
            const at = mine ? (' \u2014 at or above ' + (+(mine.score - 0.05)).toFixed(4)) : '';
            const sw = (colour, label) => '<span style="display:inline-flex;align-items:center;gap:6px;">'
                + '<span style="width:11px;height:11px;border-radius:2px;background:' + colour
                + ';"></span>' + esc(label) + '</span>';
            return '<div style="display:flex;gap:18px;flex-wrap:wrap;font-size:11.5px;'
                + 'color:#9fc4d4;padding:9px 4px 0 4px;">'
                + sw(C.self, 'this exon\u2019s own acceptor')
                + sw(C.rivalHot, 'competes with it: within 0.05 of its score, or above' + at)
                + sw(C.rival, 'scored here, but does not reach it')
                + '<span style="display:inline-flex;align-items:center;gap:6px;">'
                + '<span style="width:16px;border-top:2px dashed ' + C.rule + ';"></span>'
                + 'the acceptor\u2019s own score: the line a bar must reach to be a rival</span>'
                + '<span>background: <span style="color:' + C.self + '">exon side</span>'
                + ' \u00b7 <span style="color:' + C.rival + '">intron side</span></span>'
                + '</div>';
        };

        const paint = (res) => {
            el.innerHTML = header(res)
                + '<div data-id="picture" style="background:#07202f;border-radius:9px;padding:10px 0;">'
                + build(res) + '</div>'
                + legend(res)
                + '<div style="background:#07202f;border-radius:9px;padding:12px;margin-top:10px;">'
                + rowsTable(res) + '</div>'
                + '<ul style="margin:10px 0 0 18px;padding:0;font-size:12px;color:#cfe9f3;">'
                + (res.lines || []).map((l) => '<li style="margin:3px 0">' + esc(l) + '</li>').join('')
                + '</ul>'
                + '<div style="font-size:11px;color:#9fc4d4;padding:9px 4px 0 4px;">' + esc(res.note) + '</div>'
                + '<div data-id="said" style="font-size:12px;color:#ffd9a0;padding:8px 4px 0 4px;'
                + 'min-height:16px;"></div>';
        };

        paint(r);
        document.body.appendChild(el);

        const pop = { el: el, destroy: null, result: r };
        function close() {
            try { document.removeEventListener('keydown', onKey, true); } catch (e) { }
            try { if (el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            if (window.__bajaAcceptorCompetitionView === pop) window.__bajaAcceptorCompetitionView = null;
        }
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
        document.addEventListener('keydown', onKey, true);
        pop.destroy = close;
        try { window.__bajaAcceptorCompetitionView = pop; } catch (e) { }

        const say = (t) => { try { const n = el.querySelector('[data-id="said"]'); if (n) n.textContent = t || ''; } catch (e) { } };

        el.addEventListener('click', async (e) => {
            const b = e.target && e.target.closest ? e.target.closest('button[data-id]') : null;
            if (!b) return;
            const id = b.getAttribute('data-id');
            if (id === 'close') { close(); return; }
            if (id === 'layer') {
                // ONTO THE TRACK, AND THEN OUT OF THE WAY. The layer is the lasting form of
                // this answer and the canvas is where it belongs, so the panel closes behind
                // it: leaving a full-screen overlay on top of the thing just drawn is the
                // one outcome nobody wants from a button called Draw on the track.
                b.disabled = true;
                say('Drawing it on ' + ((track && track.name) || 'the track') + '…');
                let made = null;
                try {
                    made = await exec('baja/bio/splicing/acceptor-competition-layer.js',
                        graph, track, exon, pop.result);
                } catch (e2) {
                    say('it could not be drawn: ' + (e2 && e2.message ? e2.message : e2));
                    b.disabled = false; return;
                }
                if (!made) {
                    // The layer module says why through setMessage, which is behind this
                    // panel; re-enabling the button without a word would read as a press
                    // that did nothing at all.
                    say('it could not be drawn on the track — the reason is in the message '
                        + 'bar behind this panel, and everything here stays.');
                    b.disabled = false;
                    return;
                }
                close();
                return;
            }
            if (id === 'svg') {
                // The picture as a file, because this is the kind of thing that ends up in a
                // slide and a screenshot of a dark panel does not.
                try {
                    const blob = new Blob([build(pop.result)], { type: 'image/svg+xml' });
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(blob);
                    a.download = ((track && track.name) || 'track') + '-acceptor-competition.svg';
                    document.body.appendChild(a); a.click();
                    setTimeout(() => { try { URL.revokeObjectURL(a.href); a.remove(); } catch (e2) { } }, 0);
                } catch (e2) { say('the SVG could not be saved: ' + (e2 && e2.message ? e2.message : e2)); }
                return;
            }
            const m = /^w(\d+)$/.exec(id || '');
            if (!m) return;
            // RE-SCORED, NOT RE-DRAWN. A wider window is a different question asked of the
            // model, not a zoom on this answer: there may be sites out there that are not in
            // this result at all.
            say('Scoring over ±' + num(+m[1]) + ' nt…');
            let next = null;
            try {
                next = await exec('baja/bio/splicing/acceptor-competition.js', track, exon,
                    { window: +m[1], top: 24 });
            } catch (e2) { next = { ok: false, reason: ('' + (e2 && e2.message ? e2.message : e2)) }; }
            if (!next || !next.ok) { say((next && next.reason) || 'that window could not be scored'); return; }
            pop.result = next;
            paint(next);
        });
        for (const ev of ['mousedown', 'mouseup', 'wheel', 'dblclick']) {
            el.addEventListener(ev, (e) => { e.stopPropagation(); });
        }
        return pop;
    })();
}
