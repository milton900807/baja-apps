function (graph, opts) {

    // THE HITS FROM A UNIPROT BLAST, AS A TABLE YOU CAN READ.
    //   await exec('baja/bio/protein/blast-view.js', graph,
    //              { title, subtitle, rows, queryLen, job, database, note })
    //
    // Same overlay idiom as report-view.js and the libraries: it fills the screen over the
    // editor rather than mounting into mainPanel, so nothing has to be unmounted and put
    // back.
    //
    // WHAT EACH COLUMN MEANS IS WRITTEN DOWN, because the words are not standard. Different
    // BLAST front ends report identity over the aligned stretch or over the whole query,
    // with gaps counted or not, and the same protein comes out at 99% on one and 61% on the
    // other. Both denominators are shown here and the header says which is which. A
    // percentage whose denominator is unstated is not a measurement.
    return (async () => {
        const o = opts || {};
        const ID = 'baja-blast-view';
        const rows = Array.isArray(o.rows) ? o.rows : [];
        const esc = (t) => ('' + (t == null ? '' : t))
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

        // WHERE A HIT LIVES. UniProtKB accessions have an entry page; UniRef, UniParc and
        // AlphaFold have their own. A database whose link shape is not known gets no link
        // rather than a guessed one that lands on a 404.
        const linkFor = (acc, db) => {
            const a = ('' + (acc || '')).trim();
            if (!a) return '';
            const d = ('' + (db || o.database || '')).toLowerCase();
            if (/uniref/.test(d)) return 'https://www.uniprot.org/uniref/' + encodeURIComponent(a);
            if (/uniparc/.test(d)) return 'https://www.uniprot.org/uniparc/' + encodeURIComponent(a);
            if (/afdb|alphafold/.test(d)) return 'https://alphafold.ebi.ac.uk/entry/' + encodeURIComponent(a.split('-')[0]);
            if (/uniprot/.test(d)) return 'https://www.uniprot.org/uniprotkb/' + encodeURIComponent(a) + '/entry';
            return '';
        };

        const ev = (x) => {
            if (x == null || !isFinite(x)) return '--';
            if (x === 0) return '0';
            if (x < 0.001 || x >= 10000) return (+x).toExponential(1);
            return (+x).toPrecision(2);
        };
        const pct = (x) => (x == null || !isFinite(x)) ? '--' : ((+x).toFixed(1) + '%');

        // The same table as text, for pasting into anything else. Built from the same rows
        // the panel draws, so the file and the screen cannot disagree.
        const tsv = ['accession\tprotein\torganism\tidentity_%\tmatches\talign_len\t'
            + 'query_coverage_%\te_value\tbits\tquery_from\tquery_to\tsubject_len']
            .concat(rows.map((r) => [r.acc, r.desc, r.organism,
            (r.identity == null ? '' : r.identity), (r.matches || ''), (r.align_len || ''),
            (r.coverage == null ? '' : r.coverage), (r.evalue == null ? '' : r.evalue),
            (r.bits == null ? '' : r.bits), r.q_from, r.q_to, r.len]
                .map((c) => ('' + (c == null ? '' : c)).replace(/[\t\r\n]+/g, ' ')).join('\t')))
            .join('\n');

        try {
            const old = document.getElementById(ID);
            if (old && old.parentNode) old.parentNode.removeChild(old);

            const overlay = document.createElement('div');
            overlay.id = ID;
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483340;background:#071a30;'
                + 'color:#dceaf3;display:flex;flex-direction:column;'
                + 'font:14px/1.6 Arial,Helvetica,sans-serif;';

            const head = document.createElement('div');
            head.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:14px;'
                + 'padding:14px 22px;border-bottom:1px solid rgba(255,255,255,0.14);background:#08203c;';
            head.innerHTML = '<div style="min-width:0;flex:1 1 auto;">'
                + '<div style="font:700 17px Arial;color:#eaf6f9;overflow:hidden;'
                + 'text-overflow:ellipsis;white-space:nowrap;">' + esc(o.title || 'BLAST') + '</div>'
                + (o.subtitle ? ('<div style="font:12.5px Arial;color:#9fb3c8;margin-top:3px;">'
                    + esc(o.subtitle) + '</div>') : '')
                + '</div>';
            const mkBtn = (label, primary) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.textContent = label;
                b.style.cssText = 'flex:0 0 auto;cursor:pointer;border-radius:9px;padding:9px 16px;'
                    + 'font:700 13px Arial;'
                    + (primary ? 'border:0;background:#12c2e0;color:#04202c;'
                        : 'border:1px solid rgba(255,255,255,0.24);background:transparent;color:#cfe4ef;');
                return b;
            };
            const copy = mkBtn('Copy table', false);
            const close = mkBtn('Close', true);
            head.appendChild(copy); head.appendChild(close);

            const body = document.createElement('div');
            body.style.cssText = 'flex:1 1 auto;overflow:auto;padding:18px 22px 60px;';
            const inner = document.createElement('div');
            inner.style.cssText = 'max-width:1180px;margin:0 auto;';

            const th = (t, w) => '<th style="text-align:left;font:700 11.5px Arial;color:#8fb8c8;'
                + 'text-transform:uppercase;letter-spacing:0.04em;padding:0 10px 8px 0;'
                + 'border-bottom:1px solid rgba(255,255,255,0.16);white-space:nowrap;'
                + (w ? ('width:' + w + ';') : '') + '">' + t + '</th>';

            let html = '';
            if (!rows.length) {
                html += '<div style="padding:40px 0;color:#9fb3c8;">No hit passed the threshold. '
                    + 'That is an answer about this database at this E-value, not about the protein: '
                    + 'a search of the reviewed entries says nothing about the unreviewed ones.</div>';
            } else {
                html += '<table style="width:100%;border-collapse:collapse;"><thead><tr>'
                    + th('Accession', '112px') + th('Protein') + th('Organism', '190px')
                    + th('Identity', '104px') + th('Query cov.', '92px')
                    + th('E value', '86px') + th('Bits', '68px') + th('Subject', '96px')
                    + '</tr></thead><tbody>';
                rows.forEach((r, i) => {
                    const url = linkFor(r.acc, r.db);
                    const acc = url
                        ? ('<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" '
                            + 'style="color:#4fd0e6;text-decoration:none;font:600 12.5px ui-monospace,Menlo,monospace;">'
                            + esc(r.acc) + '</a>')
                        : ('<span style="font:600 12.5px ui-monospace,Menlo,monospace;">' + esc(r.acc) + '</span>');
                    // The identity cell carries its own denominator: 412/415 says what the
                    // percentage is a percentage OF, which the number alone never does.
                    const idcell = pct(r.identity)
                        + (r.align_len
                            ? ('<div style="font:11px Arial;color:#8fb8c8;">'
                                + (r.matches ? (r.matches + '/' + r.align_len + ' aligned')
                                    : (r.align_len + ' aligned'))
                                + (r.identity_from === 'server' ? ' · as reported' : '')
                                + '</div>')
                            : '');
                    html += '<tr style="border-bottom:1px solid rgba(255,255,255,0.07);'
                        + (i % 2 ? 'background:rgba(255,255,255,0.018);' : '') + '">'
                        + '<td style="padding:9px 10px 9px 0;vertical-align:top;">' + acc + '</td>'
                        + '<td style="padding:9px 10px 9px 0;vertical-align:top;color:#eaf6f9;">'
                        + esc(r.desc || '(no description)') + '</td>'
                        + '<td style="padding:9px 10px 9px 0;vertical-align:top;color:#b9cddb;font-style:italic;">'
                        + esc(r.organism || '--') + '</td>'
                        + '<td style="padding:9px 10px 9px 0;vertical-align:top;">' + idcell + '</td>'
                        + '<td style="padding:9px 10px 9px 0;vertical-align:top;">' + pct(r.coverage)
                        + (r.q_from ? ('<div style="font:11px Arial;color:#8fb8c8;">'
                            + r.q_from + '–' + r.q_to + '</div>') : '') + '</td>'
                        + '<td style="padding:9px 10px 9px 0;vertical-align:top;">' + esc(ev(r.evalue)) + '</td>'
                        + '<td style="padding:9px 10px 9px 0;vertical-align:top;color:#b9cddb;">'
                        + esc(r.bits == null ? '--' : r.bits) + '</td>'
                        + '<td style="padding:9px 10px 9px 0;vertical-align:top;color:#b9cddb;">'
                        + (r.len ? (r.len + ' aa') : '--') + '</td>'
                        + '</tr>';
                });
                html += '</tbody></table>';
            }

            // WHAT THE NUMBERS ARE. Written out rather than assumed, because the two
            // percentages have different denominators and the E value is the only one of the
            // three that is not a percentage of anything.
            html += '<div style="margin-top:22px;padding-top:14px;'
                + 'border-top:1px solid rgba(255,255,255,0.12);font:12.5px Arial;color:#9fb3c8;">'
                + '<b style="color:#cfe4ef;">Identity</b> is over the ALIGNED stretch, with the '
                + 'matched and aligned counts under it; it is counted from the aligned sequences '
                + 'here rather than taken on trust, and says &ldquo;as reported&rdquo; where '
                + 'EBI did not return them. <b style="color:#cfe4ef;">Query coverage</b> is how '
                + 'much of the ' + (o.queryLen ? (o.queryLen + ' aa ') : '') + 'query the '
                + 'alignment spans, which is the number that falls when a hit matches one domain '
                + 'well and the rest not at all. <b style="color:#cfe4ef;">E value</b> is how many '
                + 'hits this good would be expected by chance in a database this size: smaller is '
                + 'better and it depends on the database, so it is not comparable between two '
                + 'searches of different ones.'
                + (o.note ? ('<div style="margin-top:8px;">' + esc(o.note) + '</div>') : '')
                + '<div style="margin-top:8px;">Run at EMBL-EBI against '
                + esc(o.database_label || o.database || 'UniProt')
                + (o.job ? (' · job ' + esc(o.job)) : '') + '.</div>'
                + '</div>';

            inner.innerHTML = html;
            body.appendChild(inner);
            overlay.appendChild(head);
            overlay.appendChild(body);
            document.body.appendChild(overlay);

            const drop = () => { try { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); } catch (e) { } };
            close.onclick = drop;
            overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') drop(); });
            try { close.focus({ preventScroll: true }); } catch (e) { }
            copy.onclick = async () => {
                const r = await exec('baja/lib/copy-text.js', tsv, 'BLAST table');
                copy.textContent = (r && r.ok) ? 'Copied' : 'Copy failed';
                setTimeout(() => { copy.textContent = 'Copy table'; }, 1600);
            };
            return true;
        } catch (e) {
            try { graph.setMessage(' The BLAST finished but its results could not be drawn: ' + e + ' '); } catch (e2) { }
            return false;
        }
    })();
}
