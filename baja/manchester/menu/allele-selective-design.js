function (server, graph, genegraph_panel_layout, presetTrack) {
    // MENUS AT THE POINTER, NOT IN THE CORNER. This module is entered from a menubar or a
    // toolbar, so there is no canvas press behind it and showSideMenu had nothing to anchor
    // to -- every question it asks came up as the top-left side panel, in a different place
    // and a different style from every menu reached by clicking the canvas.
    // graph.openMenuAtPointer (flexigraph/gene.js) draws the same list at the pointer, and
    // defers to an open floating session when this module is instead reached from a press,
    // so the mixed-entry callers keep their place. The || keeps older graphs working.
    // Allele-selective design: oligos that hit the MUTANT allele and leave the wild-type one
    // alone. The discrimination is positional -- see py/sequence/allele-selective-design.py --
    // so everything here is about getting the mutant sequence and the variant's place in it
    // exactly right, and then putting the ranked candidates on the track.
    //
    //   1. pick the mutation (the variants already on the track),
    //   2. pick the modality (siRNA guide, or gapmer ASO) and the chemistry it ships with,
    //   3. build the window around the variant as the SENSE mRNA in transcript orientation --
    //      through baja/bio/track-strand.js, so a minus-strand track reads correctly -- and
    //      apply the alternate allele to it,
    //   4. score every oligo covering the variant by where the wild-type mismatch lands,
    //   5. place the survivors, ranked, on the track.
    // WHICH OF THESE IS ACTUALLY DRAWN.
    //
    // graph.setMessage() is the transient status line and the canvas deliberately does not
    // paint it -- only setError (orange) and setResultMessage (cyan) become toasts. Every
    // message in this file went through setMessage, so the ones that MATTER -- "click a
    // mutation", "no variants to design against", "no candidate discriminates" -- were
    // written to a surface nobody sees, and a run that refused simply ended in silence.
    //
    //   say()  in-progress chatter, may go unseen        ("Designing ...")
    //   tell() something the user has to read            (a prompt, or how a run ended)
    //   warn() the run cannot continue                   (a refusal, or a failure)
    const say = (m) => { try { graph.setMessage(' ' + m + ' '); } catch (e) { } };
    const tell = (m) => { try { graph.setResultMessage(' ' + m + ' '); } catch (e) { say(m); } };
    const warn = (m) => { try { graph.setError(' ' + m + ' '); } catch (e) { say(m); } };
    const restoreHover = () => { try { exec('baja/manchester/menu/mouse-over-highlight.js', graph, genegraph_panel_layout); } catch (e) { } };

    return (async () => {
        const Strand = await exec('baja/bio/track-strand.js');
        // presetTrack is where the menu was opened from. It no longer decides which track gets
        // designed on -- that now follows from the mutation, below -- and it is kept only as
        // the tie-break for a variant that sits on more than one loaded copy of a transcript.
        const preset = (Array.isArray(presetTrack) ? presetTrack.filter(Boolean) : (presetTrack ? [presetTrack] : []));

        // Substitutions of any length -- a single base, or a multi-base change across one codon
        // (H3F3A G34W is GGG>TGG when it lands wrong). What is EXCLUDED is an indel, which
        // shifts the coordinate frame of everything downstream of it, and a design built on a
        // guessed frame is worse than no design. Testing `type === 'snp'` alone let a
        // three-base allele through and then applied only its first base.
        const alleleOf = (s, which) => ('' + ((s[which + '0'] != null ? s[which + '0'] : s[which]) || '')).toUpperCase();

        // ---- 1. THE MUTATION, AND THE TRACK IT SITS ON --------------------------------------
        //
        // The mutation is what this design is FOR, so it is what gets asked for, and the track
        // follows from it. Opening straight into a list of every variant on one track asked the
        // user to answer in a menu a question they had already answered by looking at the
        // canvas -- and it refused outright when the mutation they had in mind was on a
        // different track, even though the design would have worked perfectly well there.
        //
        // Order of preference:
        //   a variant already SELECTED on the canvas  ->  use it, ask nothing
        //   nothing selected                          ->  say so, and let them click one
        //   repeated misses                           ->  fall back to the list, so the
        //                                                 flow can never dead-end
        // A SUBSTITUTION IS NOT THE ONLY THING WORTH DESIGNING AGAINST.
        //
        // This used to require the two alleles to be the same length, and refused everything
        // else: "an indel shifts the frame of everything downstream". True of the arithmetic
        // that built the mutant window, which walked one base of the mutant for every base of
        // the reference, and not true of the chemistry. A deletion is the EASIER target --
        // an oligo spanning the junction has no perfect match anywhere on the reference copy,
        // where a substitution gives it a single mismatch -- so refusing them turned away the
        // designs most likely to work.
        //
        // What is still required is a clean pair of alleles. Everything else is the window
        // builder's problem, and it splices now rather than counting positions.
        const isSub = (s) => {
            const r = alleleOf(s, 'reference'), a = alleleOf(s, 'alternate');
            return r.length >= 1 && r.length === a.length && /^[ACGT]+$/.test(r) && /^[ACGT]+$/.test(a);
        };
        const isDesignable = (s) => {
            const r = alleleOf(s, 'reference'), a = alleleOf(s, 'alternate');
            return r.length >= 1 && a.length >= 1 && /^[ACGT]+$/.test(r) && /^[ACGT]+$/.test(a);
        };
        // snp when the lengths match, del when the mutant is shorter, ins when it is longer:
        // baja/bio/mutant-window.js names it, and the python designer takes it per variant and
        // scores a bulge differently from a mismatch.
        const trackOf = (snp) => {
            for (const t of (graph.track || [])) {
                if (((t && t.snpindels) || []).indexOf(snp) >= 0) return t;
            }
            return null;
        };
        const designable = () => {
            const out = [];
            for (const t of (graph.track || [])) {
                for (const s of ((t && t.snpindels) || [])) {
                    if (s && s.xi != null && isDesignable(s)) out.push({ snp: s, track: t });
                }
            }
            return out;
        };

        // WHAT COUNTS AS ALREADY SELECTED. Two ways a mutation gets picked in this app and
        // both are honoured: a lasso selection (graph.__lassoSelection carries kind:'snp'
        // entries) and a click, which sets .highlight on the snp while __snpSelectionActive
        // is on -- see the spotlight block in flexigraph/snpindel.js draw().
        const preSelected = () => {
            const out = [], seen = new Set();
            const add = (snp, t) => {
                if (!snp || snp.xi == null || seen.has(snp)) return;
                if (!isDesignable(snp)) return;
                seen.add(snp);
                out.push({ snp: snp, track: t || trackOf(snp) });
            };
            try {
                for (const e of (graph.__lassoSelection || [])) {
                    if (e && e.kind === 'snp' && e.ref) add(e.ref, e.track);
                }
            } catch (e) { }
            try {
                if (graph.__snpSelectionActive) {
                    for (const t of (graph.track || [])) {
                        for (const s of ((t && t.snpindels) || [])) if (s && s.highlight) add(s, t);
                    }
                }
            } catch (e) { }
            return out.filter((e) => e.track);
        };

        const nameOf = (s) => (s.name || s.id || 'variant') + '  ' + (s.reference0 || s.reference || '?') + '>' + (s.alternate0 || s.alternate || '?') + '  @' + Math.round(s.xi);

        const listPick = (entries, title) => new Promise((resolve) => {
            (graph.openMenuAtPointer || graph.showSideMenu).call(graph, entries.slice(0, 40).map((e) => ({
                label: nameOf(e.snp) + (entries.some((o) => o.track !== e.track) ? '   [' + ((e.track && e.track.name) || 'track') + ']' : ''),
                move: () => { },
                click: () => { graph.showSideMenu(null); resolve(e); }
            })).concat([{ label: 'Cancel', move: () => { }, click: () => { graph.showSideMenu(null); resolve(null); } }]),
                null, title);
        });

        // Click one on the canvas. Uses graph.getSNPs -- the same screen-space lollipop hit
        // test the SNP right-click menu uses, which covers the head AND the stem and picks the
        // nearest head when markers stack -- rather than a coordinate guess of its own.
        const clickPick = (pool) => new Promise((resolve) => {
            let misses = 0;
            const finish = (val) => {
                try { graph.clearMouseListeners(); } catch (e) { }
                try { graph.setMouseMode('navigate'); } catch (e) { }
                resolve(val);
            };
            graph.clearMouseListeners();
            graph.setMouseMode('msg: Click the mutation to design against — then pick the modality and its chemistry');
            tell('Click a mutation on the canvas to design against. The modality and chemistry come next, then the compounds are drawn on the track.');
            graph.addMouseDownListener((x, y) => {
                let hits = [];
                try { hits = graph.getSNPs(x, y) || []; } catch (e) { hits = []; }
                // The one actually aimed at: hit regions of stacked lollipops overlap, and the
                // heads are what is separated in y.
                let hit = hits[0] || null;
                if (hits.length > 1) {
                    const sx = graph.X(x), sy = graph.Y(y);
                    let best = Infinity;
                    for (const c of hits) {
                        if (!c) continue;
                        const d = (typeof c.headDistance === 'function') ? c.headDistance(sx, sy) : Infinity;
                        if (d < best) { best = d; hit = c; }
                    }
                }
                if (!hit) {
                    misses++;
                    if (misses >= 3) { finish('list'); return; }
                    tell('That is not a mutation. Click the lollipop marker of the variant you want — or miss once more and a list of them opens.');
                    return;
                }
                if (!isDesignable(hit)) {
                    warn((hit.name || 'That variant') + ' has no clean pair of alleles to design against: '
                        + 'both the reference and the alternate have to read as bases.');
                    return;
                }
                // A variant loaded onto two copies of the same transcript is two markers stacked
                // at one locus. When the click cannot separate them, prefer the one on the track
                // the menu was opened from.
                let pickHit = hit;
                if (hits.length > 1 && preset.length) {
                    const onPreset = hits.filter((c) => c && isDesignable(c) && preset.indexOf(trackOf(c)) >= 0);
                    if (onPreset.length === 1) pickHit = onPreset[0];
                }
                const t = trackOf(pickHit);
                if (!t) { warn('That mutation is not on a track this design can read. Click another.'); return; }
                finish({ snp: pickHit, track: t });
            });
        });

        let chosen = null;
        const pool = designable();
        const pre = preSelected();
        if (pre.length === 1) {
            chosen = pre[0];
        } else if (pre.length > 1) {
            // Several selected on purpose: which one still has to be said, but only among
            // those, not among every variant on the canvas.
            chosen = await listPick(pre, 'Design against ▸');
        } else if (!pool.length) {
            // Nothing designable anywhere -- say which of the two reasons it is.
            const anyVariant = (graph.track || []).some((t) => ((t && t.snpindels) || []).some((s) => s && s.xi != null));
            warn(anyVariant
                ? 'The variants on the canvas are all insertions/deletions. Allele-selective design here covers substitutions; indel support is not in yet.'
                : 'No variants on the canvas to design against. Add one from Variants — describe it (K27M), or load ClinVar — then come back.');
            restoreHover(); return false;
        } else {
            chosen = await clickPick(pool);
            if (chosen === 'list') chosen = await listPick(pool, 'Design against ▸');
        }
        if (!chosen || !chosen.snp || !chosen.track) { restoreHover(); return false; }
        const snp = chosen.snp;
        const track = chosen.track;
        try { if (typeof track.select === 'function') track.select(); } catch (e) { }

        const all = (track.snpindels || []).filter((s) => s && s.xi != null);

        // ---- 2. the modality ----------------------------------------------------------------
        const pickModality = () => new Promise((resolve) => {
            (graph.openMenuAtPointer || graph.showSideMenu).call(graph, [
                {
                    label: 'siRNA (RISC guide)', move: () => { },
                    click: () => { graph.showSideMenu(null); resolve({ modality: 'sirna', label: 'siRNA', lengths: [21], gapmer: null }); }
                },
                {
                    label: 'Gapmer ASO (RNase H)', move: () => { },
                    click: () => { graph.showSideMenu(null); resolve({ modality: 'gapmer', label: 'Gapmer ASO', lengths: [16, 18, 20], gapmer: { wing: 5, gap: 10 } }); }
                },
                { label: 'Cancel', move: () => { }, click: () => { graph.showSideMenu(null); resolve(null); } }
            ], null, 'Allele-selective modality ▸');
        });
        const mode = await pickModality();
        if (!mode) { restoreHover(); return false; }

        // ---- 2b. the chemistry -------------------------------------------------------------
        // Asked before anything is generated, not after: the chemistry is part of what the
        // candidate IS -- a gapmer's wings decide whether RNase H ever sees the duplex, and an
        // siRNA's pattern decides whether the guide survives to be loaded -- so a design handed
        // over without one would be a sequence pretending to be a compound. Same vocabulary as
        // the siRNA and gapmer designers, so a compound from here and one from there can be
        // compared and edited the same way.
        const SIRNA_CHEM = [
            { key: 'standard', label: "2'-F / 2'-OMe (standard)" },
            { key: 'esc', label: 'ESC (Enhanced Stabilization)' },
            { key: 'esc_plus', label: 'Advanced ESC (ESC+)' },
            { key: 'galnac_esc', label: 'GalNAc-conjugated ESC' },
            { key: 'all_2ome', label: "Fully 2'-OMe" }
        ];
        // A gapmer chemistry carries its GEOMETRY, and that geometry is a rule. 5-10-5 means
        // five wing residues either side of a ten-base DNA gap -- a twenty-mer -- and the
        // design is not free to shrink the gap or the wings to fit some other length. The
        // classic configurations: MOE and 2'-OMe gapmers at 5-10-5, the higher-affinity LNA
        // and cEt at 3-10-3, which is why those are shorter.
        const GAPMER_CHEM = [
            { key: "2'-MOE", label: "2'-MOE wings (5-10-5)", wing: 5, gap: 10, length: 20 },
            { key: 'LNA', label: 'LNA wings (3-10-3)', wing: 3, gap: 10, length: 16 },
            { key: 'cEt', label: 'cEt wings (3-10-3)', wing: 3, gap: 10, length: 16 },
            { key: "2'-OMe", label: "2'-OMe wings (5-10-5)", wing: 5, gap: 10, length: 20 }
        ];
        const pickChemistry = () => new Promise((resolve) => {
            const opts = (mode.modality === 'sirna') ? SIRNA_CHEM : GAPMER_CHEM;
            (graph.openMenuAtPointer || graph.showSideMenu).call(graph, opts.map((c) => ({
                label: c.label, move: () => { },
                click: () => {
                    graph.showSideMenu(null);
                    resolve(mode.modality === 'sirna'
                        ? { template: c.key, backbone: 'PS', label: c.label }
                        : { wing: c.key, backbone: 'PS', label: c.label, geometry: { wing: c.wing, gap: c.gap, length: c.length } });
                }
            })).concat([{ label: 'Cancel', move: () => { }, click: () => { graph.showSideMenu(null); resolve(null); } }]),
                null, mode.label + ' chemistry \u25b8');
        });
        const chem = await pickChemistry();
        if (!chem) { restoreHover(); return false; }
        // The chemistry decides the geometry, so it also decides the length: a 5-10-5 gapmer is
        // a twenty-mer and nothing else. Set both here, after the choice, rather than guessing
        // a range at the modality step.
        if (mode.modality === 'gapmer' && chem.geometry) {
            mode.lengths = [chem.geometry.length];
            mode.gapmer = { wing: chem.geometry.wing, gap: chem.geometry.gap, strict: true };
        }

        // ---- 2c. HOW THE ANSWER IS CHOSEN ---------------------------------------------------
        //
        // This designer already walks every register -- one candidate per base of the oligo,
        // the variant at position 1 of the first and position L of the last -- so a walk is
        // not new here. What the strategy adds is the STEP on that walk, and the alternative
        // of a ranked shortlist:
        //
        //   Rule-based  the registers ranked by discrimination, best first. What every run did
        //               before this existed, and still the default.
        //   Tiling      one every N registers, in position order: the variant a fixed number
        //               of bases further along the oligo each time. A panel to test the
        //               position dependence with, rather than a shortlist to pick from.
        //
        // There is no end-to-end step: every candidate has to cover the variant, so the walk
        // is only ever as long as the oligo.
        const pickStrategy = (oligoLen) => new Promise((resolve) => {
            try {
                const old = document.getElementById('baja-allele-strategy');
                if (old && old.parentNode) old.parentNode.removeChild(old);
                const lbl = 'display:block;font:600 12px Arial;color:#9fb3c8;margin:14px 0 4px;';
                const inp = 'width:100%;box-sizing:border-box;background:#0a1e3a;color:#e8f0fb;'
                    + 'border:1px solid rgba(255,255,255,0.16);border-radius:8px;padding:9px 11px;font:13px Arial;';
                const panel = document.createElement('div');
                panel.id = 'baja-allele-strategy';
                panel.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:#071a30;color:#fff;'
                    + 'font-family:Arial,Helvetica,sans-serif;display:flex;flex-direction:column;overflow:hidden;';
                panel.innerHTML = ''
                    + '<div style="flex:0 0 auto;display:flex;align-items:center;gap:16px;padding:16px 22px 14px;'
                    + 'background:#0b2545;border-bottom:1px solid rgba(255,255,255,0.12);box-shadow:0 6px 20px rgba(0,0,0,0.35);">'
                    + '<div style="min-width:0;"><div style="font:700 20px Arial;">Allele-selective design</div>'
                    + '<div style="font:12.5px Arial;color:#9fb3c8;margin-top:3px;">'
                    + (mode.label || '') + ' \u00b7 ' + (chem.label || '') + ' \u00b7 against ' + ((snp && snp.name) ? snp.name : 'the selected variant')
                    + '</div></div>'
                    + '<div style="margin-left:auto;display:flex;gap:10px;">'
                    + '<button id="as-cancel" style="cursor:pointer;border-radius:8px;padding:9px 16px;font:700 12.5px Arial;border:1px solid rgba(255,255,255,0.22);background:transparent;color:#fff;">Cancel</button>'
                    + '<button id="as-run" style="cursor:pointer;border-radius:8px;padding:9px 18px;font:700 12.5px Arial;border:1px solid #22c55e;background:#22c55e;color:#04210f;">Run design</button>'
                    + '</div></div>'
                    + '<div style="flex:1 1 auto;overflow:auto;padding:24px 22px 32px;">'
                    + '<div style="width:100%;max-width:640px;margin:0 auto;">'
                    + '<label style="' + lbl + '">Design strategy</label>'
                    + '<div style="display:inline-flex;background:#0a1e3a;border:1px solid rgba(255,255,255,0.16);border-radius:999px;padding:3px;">'
                    + '<button id="as-strat-rules" style="cursor:pointer;border:0;border-radius:999px;padding:6px 16px;font:700 12px Arial;background:#22c55e;color:#04210f;">Rule-based</button>'
                    + '<button id="as-strat-tile" style="cursor:pointer;border:0;border-radius:999px;padding:6px 16px;font:700 12px Arial;background:transparent;color:#fff;">Tiling</button>'
                    + '</div>'
                    + '<div id="as-note" style="font:11.5px Arial;color:#9fb3c8;margin-top:6px;"></div>'
                    + '<div id="as-tilewrap" style="display:none;margin-top:12px;">'
                    + '<label style="font:600 11px Arial;color:#9fb3c8;">Step along the oligo</label>'
                    + '<select id="as-tilestep" style="' + inp + '">'
                    + '<option value="1" selected>Every register (the variant one base further each time)</option>'
                    + '<option value="2">Every 2 registers</option>'
                    + '<option value="3">Every 3 registers</option>'
                    + '<option value="5">Every 5 registers</option>'
                    + '<option value="custom">Custom\u2026</option>'
                    + '</select>'
                    + '<div id="as-customwrap" style="display:none;margin-top:8px;">'
                    + '<label style="font:600 11px Arial;color:#9fb3c8;">Custom step (registers)</label>'
                    + '<input id="as-custom" type="number" min="1" max="40" value="4" style="' + inp + '"/></div>'
                    + '<div id="as-est" style="font:11.5px Arial;color:#9fb3c8;margin-top:8px;"></div>'
                    + '</div>'
                    + '<label style="' + lbl + '" id="as-cap-label">Maximum candidates</label>'
                    + '<input id="as-cap" type="number" min="0" max="500" value="0" style="' + inp + '"/>'
                    + '<div style="font:11.5px Arial;color:#9fb3c8;margin:4px 0 0 2px;">0 keeps every candidate the strategy produces.</div>'
                    + '</div></div>';
                document.body.appendChild(panel);
                const q = (id) => panel.querySelector(id);
                let strategy = 'rules';
                const stepNow = () => {
                    const sel = q('#as-tilestep');
                    if (!sel) return 1;
                    if (sel.value === 'custom') {
                        const v = parseInt(q('#as-custom').value, 10);
                        return (Number.isFinite(v) && v > 0) ? Math.min(40, v) : 1;
                    }
                    return Math.max(1, parseInt(sel.value, 10) || 1);
                };
                const estimate = () => {
                    const el = q('#as-est'); if (!el) return;
                    const step = stepNow();
                    const L = Math.max(1, oligoLen || 21);
                    const n = Math.max(1, Math.floor((L - 1) / step) + 1);
                    el.innerHTML = 'About <b>' + n + '</b> candidate' + (n === 1 ? '' : 's')
                        + ' \u2014 the variant at position 1' + (step > 1 ? (', ' + (1 + step)) : ', 2')
                        + ', \u2026 of a ' + L + '-mer.';
                };
                const setStrategy = (v) => {
                    strategy = v;
                    const tiling = (v === 'tile');
                    const on = q('#as-strat-tile'), off = q('#as-strat-rules');
                    on.style.background = tiling ? '#22c55e' : 'transparent';
                    on.style.color = tiling ? '#04210f' : '#fff';
                    off.style.background = tiling ? 'transparent' : '#22c55e';
                    off.style.color = tiling ? '#fff' : '#04210f';
                    q('#as-tilewrap').style.display = tiling ? 'block' : 'none';
                    q('#as-cap-label').textContent = tiling ? 'Maximum tiles' : 'Maximum candidates';
                    q('#as-note').textContent = tiling
                        ? 'One candidate every N registers, in order along the oligo, so the variant sits a fixed number of bases further along each time. The discrimination scores come back with them, to read rather than to select on.'
                        : 'Every register is designed and scored, and they come back ranked by how well they discriminate the wild-type allele, best first.';
                    if (tiling) estimate();
                };
                setStrategy('rules');
                q('#as-strat-rules').onclick = () => setStrategy('rules');
                q('#as-strat-tile').onclick = () => setStrategy('tile');
                q('#as-tilestep').onchange = () => {
                    q('#as-customwrap').style.display = (q('#as-tilestep').value === 'custom') ? 'block' : 'none';
                    estimate();
                };
                q('#as-custom').addEventListener('input', estimate);
                const close = () => { try { if (panel.parentNode) panel.parentNode.removeChild(panel); } catch (e) { } };
                q('#as-cancel').onclick = () => { close(); resolve(null); };
                q('#as-run').onclick = () => {
                    try { if (graph && graph.showSideMenu) graph.showSideMenu(null); } catch (e) { }
                    const cap = Math.max(0, Math.min(500, parseInt(q('#as-cap').value, 10) || 0));
                    const out = (strategy === 'tile')
                        ? { design_mode: 'tile', tile_step: stepNow(), top_n: cap }
                        : { design_mode: 'rules', tile_step: 1, top_n: cap };
                    close(); resolve(out);
                };
            } catch (e) { resolve({ design_mode: 'rules', tile_step: 1, top_n: 0 }); }
        });
        const strat = await pickStrategy(Math.max.apply(null, mode.lengths));
        if (!strat) { restoreHover(); return false; }

        // ---- 3. the window, as sense mRNA in transcript orientation --------------------------
        const orient = Strand.orientation(track);
        // THE GENE'S STRAND, not track.strand. On a pre-mRNA track the stored slice is the
        // PLUS strand and track.strand is '+', while the gene sitting in it can be on the
        // MINUS strand -- track-strand.js reads that from the annotations (geneStrand). The
        // orientation and codingBaseAt below already use the gene strand; `minus` used
        // track.strand instead, so a reverse-strand gene placed by genomic coordinate was
        // designed against the wrong orientation even though its variant annotation (which
        // reads reference0>alternate0, already complemented) showed the reverse allele.
        const geneStrand = Strand.geneStrand(track);
        const minus = geneStrand < 0;
        const maxLen = Math.max.apply(null, mode.lengths);
        const pad = maxLen + 8;
        const lo = Math.max(Math.min(track.xi, track.xf), Math.round(snp.xi) - pad);
        const hi = Math.min(Math.max(track.xi, track.xf), Math.round(snp.xi) + pad);
        const xs = [];                       // window index -> track x, in TRANSCRIPT order
        if (minus) { for (let x = hi; x >= lo; x--) xs.push(x); }
        else { for (let x = lo; x <= hi; x++) xs.push(x); }
        let wt = xs.map((x) => Strand.codingBaseAt(track, x, orient)).join('');
        const vi = xs.indexOf(Math.round(snp.xi));
        if (vi < 0 || !/^[ACGT]+$/.test(wt)) {
            warn('Could not read a clean sequence window around the variant on this track.');
            restoreHover(); return false;
        }
        // THE MUTATED TARGET. Built ONCE, in the track's own frame -- ascending x, off the
        // track's own stored sequence with the alternate allele written in at the variant.
        // That is the frame Biopolymer reads (it derives the synthesised strand from it and
        // the track's strand), and the transcript-orientation copy the scoring needs is then
        // derived from it rather than mutated a second time, so the two cannot disagree.
        const storedAt = (x) => {
            const i = Math.floor(x) - Math.floor(track.xi);
            const b = (track.sequence || '')[i];
            return b ? b.toUpperCase() : 'N';
        };
        // WHICH ALLELE READS IN THE TRACK'S OWN FRAME. reference0/alternate0 are the CODING
        // strand's, which is what a 'coding'-orientation minus track stores; a track holding
        // the plus-strand slice wants the plus-strand allele instead. Base i of the allele
        // sits at track x = xi + i either way, because SnpIndel complements without
        // reversing, which is what lets a multi-base substitution be written straight across
        // the span.
        //
        // This used to choose by which field was filled in, falling back to the other pair
        // raw when the one it wanted was absent. A variant that arrived by genomic
        // coordinate carries only the plus-strand pair, so on a coding-orientation minus
        // track that fallback wrote the UNCOMPLEMENTED genomic allele into a transcript
        // window: correct flanks, one wrong base, and an oligo that matches neither the
        // mutant nor the wild type at the only position that discriminates. Nothing about
        // the sequence looks wrong, and it is the sequence that gets ordered. The track is
        // the arbiter now -- see allelesInFrame in baja/bio/track-strand.js.
        const vX = Math.round(snp.xi);
        const alleleFrame = Strand.allelesInFrame(snp, track, orient, (k) => storedAt(vX + k));
        const storedAlt = alleleFrame.alt, storedRef = alleleFrame.ref;
        if (!/^[ACGT]+$/.test(storedAlt)) { warn('That variant has no usable alternate allele.'); restoreHover(); return false; }
        // THE REFERENCE ALLELE MATTERS NOW TOO. For a substitution the two are the same
        // length and only the alternate was ever read; a length-changing variant is spliced
        // over as many reference bases as the reference allele has, so an unusable one is a
        // window that cannot be built rather than a detail.
        if (!/^[ACGT]+$/.test(storedRef)) { warn('That variant has no usable reference allele to replace.'); restoreHover(); return false; }
        // The last track x the REFERENCE allele covers -- which is what occupies those
        // positions on the track. This read storedAlt.length, the same number for a
        // substitution and wrong for everything else: for GT>C it claimed the variant covered
        // one base of the track where it covers two.
        const vEnd = vX + storedRef.length - 1;
        if (!alleleFrame.checked) {
            // Neither reading of the reference matched the track. That is a real
            // disagreement between the record and the sequence rather than a strand
            // question, and the old behaviour -- design against the track and say so -- is
            // still the right one, but it has to be said plainly.
            tell('The track reads ' + (alleleFrame.track_reads || '?') + ' where ' + (snp.name || 'the variant')
                + ' says ' + (storedRef || '?') + ', on either strand. Designing against the track; '
                + 'check the variant is on this assembly before ordering anything.');
        } else if (alleleFrame.carries === 'alt') {
            tell('This track already carries ' + (snp.name || 'the variant') + ': it reads '
                + storedAlt + ' where the reference reads ' + storedRef + '. Designing against the '
                + 'track as the mutant copy, and scoring discrimination against the reference allele.');
        } else if (/complemented/.test(alleleFrame.source)) {
            tell('That variant is recorded on the opposite strand to this track, so its alleles were '
                + 'complemented to match: ' + storedRef + '>' + storedAlt + ' as the track reads them.');
        }
        // ---- 3b. WHICH COPY IS BEING DESIGNED AGAINST ---------------------------------------
        //
        // A window around a variant in a real sample usually holds OTHER variants, and in a
        // phased file they sit on one copy or the other. That matters twice over:
        //
        //   the target   an oligo is built against the sequence of ONE chromosome. A
        //                neighbouring variant on the same copy is part of what the oligo
        //                will actually meet; leaving it out designs against a sequence that
        //                exists in no cell.
        //   the spare    discrimination is scored against the OTHER copy, and the other
        //                copy is the reference plus whatever sits on that side -- not the
        //                bare reference.
        //
        // Where every variant in the window is on one side there is nothing to ask. Where
        // they sit on BOTH, the question cannot be answered from the data and the user is
        // asked: design against copy 1 or copy 2, with what each carries spelled out.
        // STILL SUBSTITUTIONS ONLY, and for a different reason than the design itself. A
        // NEIGHBOURING variant is written into the window base by base, at its own position;
        // a length-changing one would move every base after it and there would be two
        // different shifts to reconcile. The variant being DESIGNED against may change
        // length -- it is spliced in, below -- but a second one in the same window cannot be
        // placed that way, so those are left out and the design is built on the one asked for.
        const inWindow = all.filter((v) => {
            const x = Math.round(v.xi);
            return x >= lo && x <= hi && isSub(v);
        });
        const phaseOf = (v) => ((+v.phase === 1) ? 1 : 0);
        const sideName = (ph) => (ph === 1 ? 'copy 1 (drawn above the track)' : 'copy 2 (drawn below the track)');
        const onSide = (ph) => inWindow.filter((v) => phaseOf(v) === ph);
        const bothSides = onSide(1).length > 0 && onSide(0).length > 0;
        let designPhase = phaseOf(snp);
        if (bothSides) {
            const listFor = (ph) => onSide(ph).map((v) => (v.name || 'variant') + ' '
                + ((v.reference0 || v.reference || '?') + '>' + (v.alternate0 || v.alternate || '?'))).join(', ');
            const askPhase = () => new Promise((resolve) => {
                (graph.openMenuAtPointer || graph.showSideMenu).call(graph, [
                    { label: 'Variants sit on BOTH copies here \u2014 choose the one to design against', header: true },
                    { label: (phaseOf(snp) === 1 ? '\u2713 ' : '') + 'Copy 1 (above): ' + (listFor(1) || 'nothing else'),
                        move: () => { }, click: () => { graph.showSideMenu(null); resolve(1); } },
                    { label: (phaseOf(snp) === 0 ? '\u2713 ' : '') + 'Copy 2 (below): ' + (listFor(0) || 'nothing else'),
                        move: () => { }, click: () => { graph.showSideMenu(null); resolve(0); } },
                    { label: 'Cancel', move: () => { }, click: () => { graph.showSideMenu(null); resolve(null); } },
                ], null, 'Which copy? \u25b8');
            });
            tell('Variants sit on both copies inside this window. The oligo is built against one copy and scored against the other, '
                + 'so which copy it is has to be said: the variant you picked is on ' + sideName(phaseOf(snp)) + '.');
            const picked = await askPhase();
            if (picked == null) { restoreHover(); return false; }
            designPhase = picked;
            if (designPhase !== phaseOf(snp)) {
                tell('Designing against ' + sideName(designPhase) + ', which is not the copy '
                    + (snp.name || 'that variant') + ' is on. It will be written in as well, so read the target sequence carefully.');
            }
        }
        // The substitutions that belong to each copy. The chosen variant is always written
        // in -- it is what the design is FOR -- whichever side the file put it on.
        const sameSide = inWindow.filter((v) => v !== snp && phaseOf(v) === designPhase);
        const otherSide = inWindow.filter((v) => v !== snp && phaseOf(v) !== designPhase);
        // The same question for every neighbouring phased variant, and the same answer: ask
        // the track which strand the record is written on rather than trusting a field.
        const alleleAtX = (v, x) => {
            const vx = Math.round(v.xi);
            if (!v.__frame) v.__frame = Strand.allelesInFrame(v, track, orient, (k) => storedAt(vx + k));
            const a = v.__frame.alt;
            if (!/^[ACGT]+$/.test(a)) return null;
            return (x >= vx && x <= vx + a.length - 1) ? a[x - vx] : null;
        };
        const applyList = (list, x) => {
            for (const v of list) { const b = alleleAtX(v, x); if (b) return b; }
            return null;
        };
        // ---- THE MUTANT WINDOW -------------------------------------------------------------
        //
        // Built by baja/bio/mutant-window.js, which splices the alternate allele over the
        // reference bases it covers rather than walking one mutant base per position. That
        // walk is only the same thing when the alleles are the same length: for GT>C it wrote
        // the C over the G and left the T standing, a window that is neither copy.
        //
        // It hands back the maps the placement needs, because after a length change the index
        // into the window is no longer the position on the track.
        const MW = await exec('baja/bio/mutant-window.js');
        const __win = MW.build({
            lo: lo, hi: hi, vX: vX, ref: storedRef, alt: storedAlt,
            minus: minus, orient: orient,
            baseAt: storedAt,
            // Neighbouring phased substitutions on the copy being designed against.
            neighbourAt: (x) => applyList(sameSide, x)
        });
        if (!__win) {
            warn((snp.name || 'That variant') + ' does not sit cleanly inside the sequence window '
                + 'around it, so the mutant copy could not be built. Check its position against '
                + 'the track.');
            restoreHover(); return false;
        }
        const mutTrack = __win.mutTrack, mutXs = __win.mutXs, mut = __win.mut;
        const refLen = __win.refLen, altLen = __win.altLen;

        const COMPL = { A: 'T', C: 'G', G: 'C', T: 'A', N: 'N' };
        // Complement without reversing: the two storage orientations of one minus-strand
        // window differ by exactly this, since both are laid out by ascending x.
        const COMPL_SEQ = (s) => ('' + s).split('').map((b) => COMPL[b] || 'N').join('');
        // AND THE COPY THAT MUST SURVIVE, which is the reference plus whatever sits on the
        // other side. Scoring discrimination against the bare reference would credit an
        // oligo for a mismatch at a base the other copy does not actually carry -- and, worse,
        // would miss that a second phased variant makes the two copies differ somewhere the
        // design never looked.
        if (otherSide.length) {
            let spareTrack = '';
            for (let x = lo; x <= hi; x++) spareTrack += (applyList(otherSide, x) || storedAt(x));
            wt = xs.map((x) => {
                const b = spareTrack[x - lo] || 'N';
                return (minus && orient === 'plus') ? (COMPL[b] || 'N') : b;
            }).join('');
        }

        // The change as it reads in transcript orientation, for the labels and the scoring: the
        // span the allele covers in the transcript window, which on a minus-strand track is the
        // reverse complement of the track-frame allele.
        // ---- WHEN THE TRACK IS THE MUTANT, THE WILD TYPE IS THE THING TO BUILD -------------
        //
        // Everything above assumes the track holds the reference and the alternate allele is
        // written in to make the mutant. A track built from a sample is the other way round:
        // it already reads the alt, so writing the alt in changes nothing, the two copies
        // come out identical, and every register scores as discriminating nothing. The fix
        // is the same arithmetic run the other way -- the track IS the target, and the copy
        // that must survive is the track with the reference allele put back.
        if (alleleFrame.carries === 'alt') {
            const arr = wt.split('');
            for (let k = 0; k < storedRef.length; k++) {
                const j = xs.indexOf(vX + k);
                if (j < 0) continue;
                const b = storedRef[k];
                arr[j] = (minus && orient === 'plus') ? (COMPL[b] || 'N') : b;
            }
            wt = arr.join('');
        }
        // Where the change sits in each window. TWO SPANS, NOT ONE: it covers a different
        // number of bases in the mutant than in the reference once the lengths differ, and the
        // designer takes wt_start/wt_end separately because it scores a bulge differently from
        // a mismatch.
        const viStart = __win.viStart, viEnd = __win.viEnd;
        const wviStart = __win.wviStart, wviEnd = __win.wviEnd;
        // ---- THE SEQUENCE CONTEXT THAT DECIDES HOW MANY REGISTERS CAN EXIST ---------------
        // See baja/bio/repeat-context.js: a variant in a tandem repeat is discriminated by the
        // LENGTH of the run, so most registers cannot tell the copies apart however the walk
        // is built. Shared with the register walk so the two paths say it the same way.
        let __repeat = null, __RC = null;
        try {
            __RC = await exec('baja/bio/repeat-context.js');
            __repeat = __RC.repeatAround(wt, wviStart, wviEnd);
        } catch (e) { __repeat = null; }
        const __repeatSaid = () => { try { return __RC ? __RC.sentence(snp.name, __repeat) : ''; } catch (e) { return ''; } };

        const refTx = wt.slice(wviStart, wviEnd + 1);
        const altTx = mut.slice(viStart, viEnd + 1);

        // ---- NOTHING WAS CHANGED, SO NOTHING CAN DISCRIMINATE ------------------------------
        //
        // Writing the alternate allele into the window is the whole basis of this design: the
        // oligo is built against the mutant copy and scored against the copy that must
        // survive. If the window comes out the same either way, the alternate allele is
        // already what the track reads there, and every candidate below is a verbatim slice
        // of the reference. They still tile, they still rank, and they still arrive labelled
        // allele-selective -- twenty registers that discriminate nothing, and nothing on the
        // screen says so. That is worse than a failure, because it is a failure that looks
        // like a result.
        //
        // The usual cause is that the variant's recorded position and its alleles disagree
        // with the sequence: the track already carries the variant, the record is on another
        // assembly, or the position is off by a base or two. All three are things to go and
        // check, so they are named rather than guessed at.
        if (refTx === altTx) {
            warn((snp.name || 'That variant') + ': the track already reads ' + refTx
                + ' at this position, which is the alternate allele as this track stores it ('
                + storedRef + '>' + storedAlt
                + (/complemented/.test('' + (alleleFrame.source || '')) ? ', complemented to match the track' : '')
                + '). Writing it in changes nothing, so every candidate would be a verbatim slice of '
                + 'the reference and none of them would discriminate. Nothing was designed. '
                + 'Check whether this track already carries the variant, and whether its position '
                + 'and assembly match the record.');
            restoreHover(); return false;
        }

        // Every variant on the track that falls inside the window, so an oligo can mark all of
        // them and not only the one it was designed against.
        const variantXs = all.map((v) => Math.round(v.xi)).filter((x) => x >= lo && x <= hi);
        if (sameSide.length || otherSide.length) {
            tell('Designing against ' + sideName(designPhase) + '.'
                + (sameSide.length ? ' ' + sameSide.length + ' other variant' + (sameSide.length === 1 ? '' : 's')
                    + ' on that copy ' + (sameSide.length === 1 ? 'is' : 'are') + ' written into the target.' : '')
                + (otherSide.length ? ' The copy that must survive carries ' + otherSide.length + ' variant'
                    + (otherSide.length === 1 ? '' : 's') + ', and discrimination is scored against it rather than the reference.' : ''));
        }

        // ---- 4. score -----------------------------------------------------------------------
        say('Designing allele-selective ' + mode.label + ' (' + chem.label + ') against ' + (snp.name || 'the variant') + '…');
        let em = new EngineMonitor((m) => { try { log(m); graph.setMessage(' ' + m + ' '); } catch (e) { } });
        let r = null;
        try {
            r = await exec(server + '/py/sequence/allele-selective-design.py', em, JSON.stringify({
                target_wt: wt, target_mut: mut,
                variant: { start: viStart, end: viEnd + 1, wt_start: wviStart, wt_end: wviEnd + 1,
                    type: __win.kind, ref: refTx, alt: altTx, label: snp.name || '' },
                // EVERY REGISTER, not a top-20 slice of them. One candidate per base of the
                // oligo is what covering an allele means -- a 20-mer has twenty walks across
                // it, the variant at position 1 of the first and position 20 of the last -- and
                // a flat cap of 20 also quietly lost the last register of a 21-mer siRNA.
                // 0 tells the designer to keep them all.
                modality: mode.modality, lengths: mode.lengths, gapmer: mode.gapmer || {},
                // Rule-based keeps the old behaviour exactly: 0 = every register, ranked.
                top_n: strat.top_n || 0,
                design_mode: strat.design_mode || 'rules',
                tile_step: strat.tile_step || 1,
                chemistry: chem
            }));
        } catch (e) { r = null; }
        if (!r || r.error) { warn('Design failed: ' + ((r && r.error) || 'no answer from the server') + '.'); restoreHover(); return false; }
        let cands = [];
        try { cands = JSON.parse(r.candidates || '[]'); } catch (e) { cands = []; }
        // HOW MANY REGISTERS WERE POSSIBLE, AND WHY THESE. A short answer to a design is
        // either the shape of the variant or a bug, and from the drawing alone the two are
        // indistinguishable. The designer already counts both; it was simply never asked.
        const __why = () => {
            const bits = [];
            const considered = +(r.considered || 0);
            if (considered && cands.length) bits.push(cands.length + ' of ' + considered + ' registers');
            let rej = {}; try { rej = JSON.parse(r.rejected || '{}'); } catch (e) { rej = {}; }
            const names = { no_overlap: 'did not cover the variant', edge: 'ran off the window',
                geometry: 'could not hold the named gapmer geometry',
                position: 'do not discriminate the wild-type allele',
                variant_out_of_window: 'variants fell outside the window' };
            for (const k of Object.keys(names)) {
                const n = +(rej[k] || 0);
                if (n > 0) bits.push(n + ' ' + names[k]);
            }
            return bits.length ? (' ' + bits.join('; ') + '.') : '';
        };
        if (!cands.length) {
            let rej = {}; try { rej = JSON.parse(r.rejected || '{}'); } catch (e) { }
            tell('No allele-selective ' + mode.label + ' candidate covers ' + (snp.name || 'that variant') + ' with the mismatch in a discriminating position'
                + (rej.position ? ' (' + rej.position + ' covered it but in a position that does not discriminate)' : '') + '.'
                + __why() + __repeatSaid());
            restoreHover(); return false;
        }

        // ---- 5. place -----------------------------------------------------------------------
        // Built through Biopolymer, like every other compound in the app: it fills the
        // chemistry template with the SYNTHESIS sequence, wraps it as real HELM, and returns a
        // compound whose `sequence` is the TARGET site -- here the MUTANT allele, which is what
        // an allele-selective candidate is designed against and what should be read off it.
        // Hand-rolling the compound skipped all of that, which is why the chemistry did not
        // show: `structure` carried a bare sequence where the renderer expects HELM.
        const Biopolymer = await exec('baja/chem/biopolymer.js');
        try { graph.pushOntoHistory(); } catch (e) { }
        // One row per candidate would run off the track; six rows made a legible ladder when
        // there were a handful. With a full register walk there are as many candidates as the
        // oligo is long, so the ladder is sized from what actually came back -- capped, because
        // adjustOligo pushes anything that still collides further down anyway.
        const ROW_STEP = 0.16, ROWS = Math.max(6, Math.min(12, cands.length)), FLOOR = 0.22;
        let placed = 0, first = null;
        const made = [];          // the compounds this run put on the track, for the framing + pulse below
        for (let i = 0; i < cands.length; i++) {
            const c = cands[i];
            try {
                // WHERE THIS CANDIDATE SITS ON THE TRACK. A candidate is a slice of the
                // MUTANT window, so its span is read through the index map rather than off
                // the reference positions: after a deletion an oligo covers fewer track
                // bases than it has, and after an insertion some of its bases sit at no
                // track position at all.
                const mSlice = mut.slice(c.offset, c.offset + c.length);
                if (mSlice.length !== c.length) continue;
                const spanX = mutXs.slice(c.offset, c.offset + c.length).filter((x) => x != null);
                if (!spanX.length) continue;
                const xi = Math.min.apply(null, spanX), xf = Math.max.apply(null, spanX);
                const y = FLOOR + (i % ROWS) * ROW_STEP;
                const nm = (snp.name || 'variant') + ' ' + mode.label + ' P' + c.variant_position + ' #' + c.rank;
                // The mutant target site as GENOMIC PLUS, which is the frame Biopolymer's
                // reverse-strand branch is written against: with strand < 0 it takes the
                // target sequence AS THE ASO, on the reasoning that an oligo antisense to a
                // minus-strand message reads as the plus strand. That reasoning holds only
                // if what it is handed really is the plus slice. A 'coding'-orientation
                // track (the older Ensembl loader) stores the coding bases by ascending x,
                // which is the plus strand complemented but NOT reversed, and handing that
                // over unchanged exported the complement of the intended oligo -- a
                // sequence that is not the ASO, not the message, and not obviously either.
                // So the frame is converted here rather than assumed.
                // TAKEN FROM THE CANDIDATE, NOT RE-SLICED OUT OF THE WINDOW BY COORDINATE.
                // Slicing mutTrack by track x was a third place that assumed one mutant base
                // per position, and it silently dropped a candidate whose span no longer
                // matched its length -- which, after this change, is every oligo that spans a
                // deletion junction: exactly the ones worth having.
                //
                // `mut` is the sense mRNA, so the genomic-plus frame Biopolymer wants is its
                // reverse complement on a minus-strand gene and the sequence itself on a plus
                // one. That is the same answer the old two-branch version gave for a
                // substitution, on either storage orientation, worked out once instead.
                const targetTrack = minus
                    ? mSlice.split('').reverse().map((b) => COMPL[b] || 'N').join('')
                    : mSlice;
                if (targetTrack.length !== c.length) continue;
                // Reverse genes need strand < 0 so Biopolymer makes the ASO the genomic-plus
                // target (antisense to the mRNA). Forward genes keep track.strand EXACTLY as
                // every other designer passes it -- same value and type -- so nothing that
                // reads the compound's strand downstream sees a changed forward compound.
                const bioObj = { targetSequence: targetTrack, startIndex: xi, y: y, strand: (geneStrand < 0 ? -1 : track.strand) };
                // siRNA: Biopolymer builds the sense/antisense patterns from the chemistry NAME
                // (its own siRNATemplatesFor -- alternating 2'-F/2'-OMe, ESC, fully 2'-OMe), so
                // the duplex here is the same chemistry the siRNA designer produces.
                // Gapmer: the template comes from the design, wings in the chosen chemistry
                // around a DNA gap.
                let chemObj;
                if (mode.modality === 'sirna') {
                    // Biopolymer's own siRNA patterns for this chemistry name, so the duplex is
                    // the same chemistry the siRNA designer builds. Passed explicitly (rather
                    // than left for generateCompound to look up) because its countBases() wants
                    // a template STRING on the object and throws on one that carries none.
                    const pats = Biopolymer.siRNATemplatesFor(chem.label, c.length);
                    chemObj = {
                        type: 'siRNA', name: chem.label,
                        sense: pats.sense, antisense: pats.antisense, template: pats.antisense,
                        // Overhangs are the chemistry's to declare: generateCompound reads them
                        // from here and the renderer hangs them off the guide.
                        antisenseOverhang: c.antisense_overhang || 'TT',
                        senseOverhang: c.sense_overhang || 'TT'
                    };
                } else {
                    chemObj = { type: 'gapmer', name: chem.label, template: c.helm_template };
                }
                let cmp = null;
                try { cmp = await Biopolymer.generateCompound(chemObj, bioObj); } catch (e) { cmp = null; }
                if (!cmp) continue;
                // Biopolymer sizes the compound from the template; pin it to the window span
                // this candidate actually covers on the track.
                cmp.xi = xi; cmp.xf = xf; cmp.y = y;
                // THE OLIGO AND ITS FOOTPRINT ARE DIFFERENT LENGTHS ACROSS A JUNCTION, and
                // that is a fact about the molecule rather than a bug to hide: a 20-mer
                // spanning a 1-base deletion covers 21 bases of reference, and one spanning an
                // insertion covers fewer. Recorded on the compound so anything reading it
                // later knows the bead count is not the span, instead of each consumer
                // working it out from xf - xi and getting a different answer.
                if (c.length !== (xf - xi + 1)) {
                    cmp.__spansJunction = true;
                    cmp.__footprintBases = xf - xi + 1;
                }
                cmp.targetSequence = targetTrack;   // the mutant target site, read off the compound
                cmp.targetSite = targetTrack;
                cmp.targetSiteTranscript = c.target_site;   // the same site 5'->3' on the transcript
                // WHAT TO SHOW AS THE TARGET. On a reverse-strand gene stored as the plus-strand
                // slice, targetTrack is the plus strand -- and that is exactly the strand
                // generateCompound synthesises (strand < 0), so showing it as the "target" showed
                // the synthesis sequence. The strand the oligo binds is its complement, base for
                // base -- the same correction `mut` makes above for the scoring. Indices stay in
                // ascending x, so the mismatch highlighting still lands on the right letters.
                cmp.targetDisplay = (minus && orient === 'plus')
                    ? targetTrack.split('').map((b) => COMPL[b] || 'N').join('')
                    : targetTrack;
                // The same target read 5'->3' along the transcript, for the label.
                cmp.targetRead = minus ? cmp.targetDisplay.split('').reverse().join('') : cmp.targetDisplay;
                // HIGHLIGHT THE MUTATIONS. `mismatch` is a list of indices into the drawn
                // sequence, which the renderer paints red -- so the changed base stands out on
                // the oligo instead of being one letter among twenty. Indices are measured from
                // xi in ascending x, the same frame the drawing code uses.
                try {
                    // Every base this variant changes, plus any other variant in range.
                    // READ OFF THE MAP, because for a length-changing variant the changed
                    // bases are the ALTERNATE allele's, which do not occupy vX..vEnd of the
                    // reference: counting positions there marked the wrong letters red.
                    const own = [];
                    for (let k = 0; k < c.length; k++) {
                        const mi = c.offset + k;
                        if (mi < viStart || mi > viEnd) continue;
                        const x = mutXs[mi];
                        if (x != null && x >= xi && x <= xf) own.push(x - xi);
                    }
                    const others = variantXs.filter((x) => x >= xi && x <= xf && !(x >= vX && x <= vEnd)).map((x) => x - xi);
                    cmp.mismatch = own.concat(others);
                    cmp.variantIndex = vX - xi;
                } catch (e) { }
                if (mode.modality === 'sirna') {
                    // generateCompound leaves an siRNA's `structure` empty -- the chemistry it
                    // built lives on the two strands -- so give the duplex a HELM structure of
                    // its own, or the compound reads as having no chemistry at all.
                    if (!cmp.structure && cmp.sense && cmp.antisense) {
                        cmp.structure = 'RNA1{' + cmp.sense + '}|RNA2{' + cmp.antisense + '}$$$$';
                    }
                    cmp.helm = cmp.structure;
                    cmp.senseDuplex = cmp.sense; cmp.antisenseDuplex = cmp.antisense;
                    cmp.chemistryTemplate = c.chemistry_template || chem.template;
                    cmp.conjugate = c.conjugate || null;
                } else {
                    cmp.designType = 'gapmer';
                    // Show the target the design was built against. Zoomed in, the chemistry
                    // beads spell out the synthesis strand and that is what is read; zoomed out
                    // past that, these letters are the target, with the mutation in red.
                    cmp.showTargetSequence = true;
                    // And make the target readable from the label too, for the same reason.
                    try { cmp.showLabel = true; cmp.labelAttribute = 'targetRead'; cmp.labelPrefix = 'target '; } catch (e) { }
                    cmp.wingModification = c.wing_modification || null;
                    cmp.gapSize = c.gap_size; cmp.gapStart = c.gap_start_1based; cmp.gapEnd = c.gap_end_1based;
                    cmp.leftWingSize = c.left_wing_size; cmp.rightWingSize = c.right_wing_size;
                }
                // ALLELE-SELECTIVE BY CONSTRUCTION. Everything above builds this compound
                // against the MUTANT copy and scores it against the one that must survive, so
                // the verdict is known here and does not need re-deriving from the sequences.
                // The canvas reads this flag to draw the AS badge (flexigraph/oligo.js), so a
                // design shows what it is the moment it lands rather than after a scan.
                cmp.__alleleSelective = true;
                cmp.__alleleSelectiveWhy = 'designed against the mutant copy of '
                    + (snp.name || 'the variant');
                cmp.name = nm;
                cmp.rank = c.rank;
                cmp.chemistryLayout = c.chemistry_layout || [];
                cmp.backbonePattern = c.backbone_pattern || [];
                cmp.chemistryLabel = c.chemistry_label || chem.label;
                cmp.score = c.score;
                cmp.gc_percent = c.gc_percent;
                cmp.designType = cmp.designType || 'sirna';
                // What makes it allele-selective, kept on the compound so the report and the
                // hover text can say it rather than just showing a score.
                cmp.alleleSelective = {
                    variant: snp.name || '', ref: refTx, alt: altTx,
                    position_in_antisense: c.variant_position,
                    discrimination: c.discrimination,
                    discriminates: (c.discriminates !== false),
                    selectivity: c.selectivity,
                    wild_type_site: c.wt_site || ''
                };
                const sel = (c.discriminates !== false);
                cmp.notes = (c.notes || []).concat([
                    (sel ? 'Allele-selective: wild-type mismatch at ' : 'NOT allele-selective: wild-type mismatch at ')
                    + c.discrimination]);
                cmp.comment = (sel ? 'Allele-selective ' : 'Non-discriminating ') + mode.label
                    + ' vs ' + (snp.name || 'variant')
                    + ' (' + refTx + '>' + altTx + '); wild-type mismatch at ' + c.discrimination
                    + '; chemistry ' + (c.chemistry_label || chem.label) + '.';
                cmp.color = !sel ? '#d1342f'
                    : (c.score >= 85 ? '#22c55e' : (c.score >= 70 ? '#e0a400' : '#d1342f'));
                // WHY IT IS RED, ON THE COMPOUND. The steric and gapmer designers put their
                // reason in flagReason and the renderer draws it beside a red compound at
                // every zoom (flexigraph/oligo.js, baja/bio/track-flexi.js). These were
                // colored red and left silent, so the one modality where red has TWO quite
                // different causes -- a register that cannot discriminate at all, and one
                // that simply scores badly -- was the one that did not say which.
                if (cmp.color === '#d1342f') {
                    cmp.flagReason = !sel
                        ? ('Not selective — ' + c.discrimination)
                        : ('Low score ' + (Math.round((+c.score || 0) * 10) / 10) + ' — ' + c.discrimination);
                    try {
                        cmp.setLabelAttribute('flagReason', {
                            prefix: '', offsetY: -18,
                            textColor: 'white', fillColor: '#a3402c', strokeColor: '#4a170e',
                            font: 'bold 10px Arial'
                        });
                    } catch (e) { }
                }
                // Same final step every other designer takes: adjustOligo walks the compounds
                // already on the track and pushes this one down until it sits clear of them, so
                // the coordinates must be set BEFORE it runs and left alone after.
                try { Biopolymer.adjustOligo(track, cmp); } catch (e) { }
                track.addOligo(cmp);
                placed++; if (!first) first = cmp;
                made.push(cmp);
            } catch (e) { }
        }
        if (!placed) { warn('Candidates were designed but none could be placed on the track.'); restoreHover(); return false; }
        try { if (graph.wake) graph.wake(); } catch (e) { }

        // ---- 6. SHOW WHAT LANDED ------------------------------------------------------------
        //
        // The camera used to be pinned to a fixed window around the variant -- maxLen + 25 bases
        // wide and a couple of track-heights tall. adjustOligo stacks the candidates in rows
        // until they sit clear of each other and of whatever was already on the track, so with
        // twenty candidates the lower rows finish BELOW that window and the longer ones finish
        // outside it sideways: compounds were placed, the view did not contain them, and from
        // where the user was sitting the design had produced nothing.
        //
        // So the frame is measured from the compounds that were actually made. It only moves
        // when it has to -- a view that already holds them is left where the user put it, since
        // taking the camera away from someone who is already looking at the right place is its
        // own kind of failure.
        try {
            const tg = track.tgraph;
            let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
            for (const c of made) {
                const a = Math.min(+c.xi, +c.xf), b = Math.max(+c.xi, +c.xf);
                if (isFinite(a) && isFinite(b)) { x0 = Math.min(x0, a); x1 = Math.max(x1, b); }
                const cy = +c.y;
                if (isFinite(cy)) { y0 = Math.min(y0, cy); y1 = Math.max(y1, cy); }
            }
            // The variant itself belongs in shot: it is what the design is aimed at.
            if (isFinite(+snp.xi)) { x0 = Math.min(x0, +snp.xi); x1 = Math.max(x1, +snp.xi); }
            if (isFinite(x0) && isFinite(x1) && x1 >= x0 && isFinite(y0) && isFinite(y1) && tg) {
                // Track x/y -> the world frame zoomRect works in. tgraph.X/Y are the same
                // mapping every draw() here goes through, so this frames what is drawn rather
                // than a coordinate that only looks similar.
                const wx0 = tg.X(x0), wx1 = tg.X(x1);
                const wyTop = tg.Y(y1 + 0.14), wyBot = tg.Y(y0 - 0.10);
                const already = (() => {
                    try {
                        // The CURRENT VIEW is graph.graph.grid -- the same bounds getViewport()
                        // tests tracks against in flexigraph/gene.js. Named first, because a
                        // gene may also carry a `grid` of its own that is not the viewport.
                        const g = (graph.graph && graph.graph.grid) || graph.grid;
                        if (!g || !isFinite(+g.xmin) || !isFinite(+g.xmax)) return false;
                        const inX = Math.min(wx0, wx1) >= +g.xmin && Math.max(wx0, wx1) <= +g.xmax;
                        const lo = Math.min(+g.ymin, +g.ymax), hi = Math.max(+g.ymin, +g.ymax);
                        const inY = Math.min(wyTop, wyBot) >= lo && Math.max(wyTop, wyBot) <= hi;
                        return inX && inY;
                    } catch (e) { return false; }
                })();
                if (!already && graph.zoomRect) {
                    const xpad = Math.max(Math.abs(wx1 - wx0) * 0.10, Math.abs(tg.X(maxLen) - tg.X(0)) || 0);
                    const ypad = Math.abs(wyBot - wyTop) * 0.18;
                    const a = Math.min(wx0, wx1) - xpad, b = Math.max(wx0, wx1) + xpad;
                    const yA = Math.max(wyTop, wyBot) + ypad, yB = Math.min(wyTop, wyBot) - ypad;
                    await graph.zoomRect(a, b, yA, yB, 400);
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                }
            }
        } catch (e) { }

        // THE PULSE, AFTER the camera has settled and not before. Each compound flashed as it
        // was constructed, which is during the design loop -- most of it played out while the
        // view was still somewhere else, so the one cue that says "these are the new ones" was
        // spent off-screen. Staggering it here runs the wave left to right across compounds
        // that are, by this point, known to be in shot.
        try {
            const wave = made.slice().sort((a, b) => (+a.xi) - (+b.xi));
            wave.forEach((c, k) => {
                setTimeout(() => {
                    // >= 1200 is oligo.js's LANDING highlight: the expanding burst plus the
                    // blink, rather than the brief hover glow.
                    try { c.highlight(1800, 'magenta'); if (graph.wake) graph.wake(); } catch (e) { }
                }, 120 + k * 70);
            });
        } catch (e) { }
        // The best DISCRIMINATING register, chosen here rather than assumed to be cands[0].
        // The designer does sort discriminating-first, but "the headline is whichever element
        // happens to be at index 0" is the kind of coupling that reports a red, useless
        // register as the best result the moment that ordering changes.
        const best = cands.filter((c) => c && c.discriminates !== false)
            .sort((a, b) => (+b.score || 0) - (+a.score || 0))[0] || cands[0];
        // WHICH OF THEM ARE ACTUALLY SELECTIVE. Every register across the allele is placed now,
        // and the ones whose mismatch cannot discriminate (an siRNA's P1 or 3' end, under a
        // gapmer's wing) are placed too -- ranked last, colored red, and carrying a note that
        // says why. A count that lumped them in with the rest would overstate what the run
        // produced, so the two are named separately.
        const nSel = made.filter((c) => c && c.alleleSelective && c.alleleSelective.discriminates !== false).length;
        const msg = ' Placed ' + placed + ' ' + mode.label + ' candidate' + (placed === 1 ? '' : 's')
            + ' across ' + (snp.name || 'the variant') + ' (' + refTx + '>' + altTx + '), one per register, '
            + nSel + ' of them allele-selective'
            + ((placed - nSel) > 0 ? (', ' + (placed - nSel) + ' shown in red because the mismatch lands where it cannot discriminate') : '')
            + '. ' + (best.chemistry_label || chem.label) + '. Best: ' + best.discrimination + ', score ' + best.score + '.'
            // WHY THIS MANY. A run that comes back short is either the shape of the variant or
            // a fault, and the picture cannot tell them apart. The counts and the repeat
            // context can, so they go in the same sentence as the result.
            + __why() + __repeatSaid() + ' ';
        try { graph.setResultMessage(msg); } catch (e) { say(msg); }
        restoreHover();
        return true;
    })();
}
