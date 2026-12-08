function (graph, genegraph_panel_layout, opts) {

    // THE DESIGN RULES, WHAT EACH ONE IS FOR, AND WHAT IT WOULD DO TO THESE COMPOUNDS.
    //   exec('baja/chem/chemistry-rules-panel.js', graph, genegraph_panel_layout)
    //
    // A filter that removes compounds and says only "fails chemistry" is a filter nobody can
    // argue with. Every number in here is somebody's published position, so each rule is shown
    // with the reason it exists and the chapter it comes from, next to how many compounds on
    // this canvas pass it, break it, and cannot be judged on it at all.
    //
    // THE THIRD COLUMN IS THE ONE THAT MATTERS. "Could not be judged" is not a rounding error:
    // a Tm rule with no chemistry-aware Tm, or a gap rule on a compound with no chemistry
    // string, has no verdict, and folding those in with the passes is how a panel comes to say
    // a design is clean when half of it was never checked. They are counted on their own and
    // the reason is named.
    return (async () => {
        const RULES = await exec('baja/chem/chemistry-rules.js');
        const CHEM = await exec('baja/chem/chemistry-of.js');
        const o = opts || {};

        const esc = (s) => ('' + (s == null ? '' : s)).replace(/&/g, '&amp;')
            .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

        // Which compounds. The selection when there is one, because a person who selected
        // first is asking about those; everything otherwise.
        const sel = new Set();
        for (const e of ((graph && graph.__lassoSelection) || [])) {
            if (e && e.kind === 'oligo' && e.ref) sel.add(e.ref);
        }
        for (const e of ((graph && graph.selectedCompounds) || [])) { if (e && e.o) sel.add(e.o); }
        const rows = [];
        for (const t of ((graph && graph.track) || [])) {
            for (const c of ((t && t.oligos) || [])) {
                if (!c) continue;
                if (o.scope !== 'all' && sel.size && !sel.has(c)) continue;
                rows.push(c);
            }
        }

        // One pass over the compounds; every rule's tally comes off the same verdicts, so the
        // column totals and the per-rule rows cannot disagree.
        const tally = {};
        for (const r of RULES.RULES) tally[r.key] = { pass: 0, broke: 0, unknown: 0 };
        const byModality = {};
        let unreadable = 0;
        for (const c of rows) {
            const chem = CHEM.of(c);
            if (!chem.read) unreadable++;
            const v = RULES.check(c, chem);
            byModality[v.modality] = (byModality[v.modality] || 0) + 1;
            for (const k of v.passed) tally[k].pass++;
            for (const k of v.broken) tally[k].broke++;
            for (const k of v.unknown) tally[k].unknown++;
        }

        const bar = (t) => {
            const n = t.pass + t.broke + t.unknown;
            if (!n) return '<span style="color:#8fb8c8;">not applicable to these</span>';
            const w = (x) => Math.round(100 * x / n);
            return '<span style="display:inline-flex;height:9px;width:120px;border-radius:5px;overflow:hidden;'
                + 'border:1px solid rgba(143,184,200,0.5);vertical-align:middle;">'
                + '<span style="width:' + w(t.pass) + '%;background:#2f9e68;"></span>'
                + '<span style="width:' + w(t.broke) + '%;background:#d4553f;"></span>'
                + '<span style="width:' + w(t.unknown) + '%;background:#6b7d87;"></span></span>';
        };

        const MOD = { gapmer: 'gapmers', sirna: 'siRNAs', steric: 'steric blockers', any: 'any compound' };
        const ruleRow = (r) => {
            const t = tally[r.key];
            return ''
                + '<tr style="border-top:1px solid rgba(143,184,200,0.25);">'
                + '<td style="padding:9px 12px 9px 0;vertical-align:top;">'
                + '<div style="font-weight:700;color:#fff;">' + esc(r.label) + '</div>'
                + '<div style="font:11px monospace;color:#8fb8c8;margin-top:2px;">' + esc(r.key) + '</div>'
                + '<div style="font-size:0.78rem;color:#8fb8c8;margin-top:3px;">applies to '
                + esc(MOD[r.modality] || r.modality) + '</div>'
                + '</td>'
                + '<td style="padding:9px 12px 9px 0;vertical-align:top;max-width:430px;">'
                + '<div style="font-size:0.86rem;color:#dbe9f0;line-height:1.45;">' + esc(r.why) + '</div>'
                + '<div style="font-size:0.76rem;color:#4fd0e6;margin-top:4px;">'
                + esc(r.source) + ' · The Chemistry of RNA Therapeutics</div>'
                + '</td>'
                + '<td style="padding:9px 0;vertical-align:top;white-space:nowrap;">'
                + bar(t)
                + '<div style="font-size:0.8rem;margin-top:5px;">'
                + '<span style="color:#2f9e68;">' + t.pass + ' pass</span> · '
                + '<span style="color:#d4553f;">' + t.broke + ' break</span> · '
                + '<span style="color:#9fb4bf;">' + t.unknown + ' not judged</span>'
                + '</div>'
                + (t.broke
                    ? ('<button class="chem-rule-pick" data-rule="' + esc(r.key) + '" '
                        + 'style="margin-top:7px;cursor:pointer;border-radius:6px;padding:4px 10px;'
                        + 'font:700 11px Arial;border:1px solid #d4553f;background:transparent;color:#d4553f;">'
                        + 'Select the ' + t.broke + ' that break it</button>')
                    : '')
                + '</td></tr>';
        };

        const modLine = Object.keys(byModality).sort().map((k) =>
            byModality[k] + ' ' + (MOD[k] || k)).join(' · ');

        const body = ''
            + '<div style="padding:12px 14px;">'
            + '<div style="font:800 21px/1.2 system-ui,Segoe UI,Arial;color:#fff;">Chemistry design rules</div>'
            + '<div style="font-size:0.84rem;color:#8fb8c8;margin:5px 0 10px;">'
            + rows.length + ' compound' + (rows.length === 1 ? '' : 's')
            + (sel.size && o.scope !== 'all' ? ' (the selection)' : '')
            + (modLine ? (' · ' + esc(modLine)) : '')
            + (unreadable ? (' · ' + unreadable + ' with no chemistry this can read') : '')
            + '</div>'
            // THE NUMBERS ARE NOT A VERDICT ON THE DESIGN, and saying so is part of showing
            // them. Each rule is a published default; a programme with a reason to sit outside
            // one is not a programme with a bug.
            + '<div style="font-size:0.82rem;color:#dbe9f0;background:rgba(79,208,230,0.09);'
            + 'border:1px solid rgba(79,208,230,0.35);border-radius:7px;padding:8px 10px;margin-bottom:12px;">'
            + 'Each of these is a published default with a reason beside it, not a verdict. A rule '
            + 'that could not be judged is counted on its own rather than as a pass, because a '
            + 'design that was never checked should not read as a design that passed.'
            + '</div>'
            + '<table style="border-collapse:collapse;width:100%;font:13px system-ui,Segoe UI,Arial;">'
            + '<thead><tr style="text-align:left;color:#8fb8c8;font-size:0.78rem;letter-spacing:.06em;">'
            + '<th style="padding:0 12px 6px 0;text-transform:uppercase;">Rule</th>'
            + '<th style="padding:0 12px 6px 0;text-transform:uppercase;">Why it is there</th>'
            + '<th style="padding:0 0 6px;text-transform:uppercase;">These compounds</th>'
            + '</tr></thead><tbody>'
            + RULES.RULES.map(ruleRow).join('')
            + '</tbody></table>'
            + '<div style="font-size:0.78rem;color:#8fb8c8;margin-top:12px;line-height:1.5;">'
            + 'To act on one of these in the prompt, name its key: '
            + '<span style="font-family:monospace;color:#dbe9f0;">select the compounds that break '
            + 'no_long_g_run</span>, or <span style="font-family:monospace;color:#dbe9f0;">remove '
            + 'the compounds that break any design rule</span>.'
            + '</div>'
            + '</div>';

        CurrentLayout.clearComponent('buttonMenuPanel|labelPanel');
        CurrentLayout.setComponent('buttonMenuPanel', { wid: 'html', data: body });

        // The buttons select, through the one selector every other path uses, so a selection
        // made here behaves exactly like a selection made anywhere else.
        setTimeout(() => {
            try {
                for (const b of document.querySelectorAll('.chem-rule-pick')) {
                    b.onclick = async () => {
                        const key = b.getAttribute('data-rule');
                        const hit = [];
                        for (const t of ((graph && graph.track) || [])) {
                            for (const c of ((t && t.oligos) || [])) {
                                if (!c) continue;
                                if (o.scope !== 'all' && sel.size && !sel.has(c)) continue;
                                const v = RULES.check(c, CHEM.of(c));
                                if (v.broken.indexOf(key) >= 0) hit.push({ o: c, t: t });
                            }
                        }
                        try {
                            await exec('baja/chem/select-compounds-set.js', graph, hit, { add: false });
                        } catch (e) { }
                        const r = RULES.byKey(key);
                        try {
                            const say = graph.setResultMessage || graph.setMessage;
                            say.call(graph, hit.length + ' compound' + (hit.length === 1 ? '' : 's')
                                + ' selected, breaking “' + ((r && r.label) || key) + '”. '
                                + ((r && r.why) || ''));
                        } catch (e) { }
                    };
                }
            } catch (e) { }
        }, 0);

        return { compounds: rows.length, tally: tally, modalities: byModality, unreadable: unreadable };
    })();
}
