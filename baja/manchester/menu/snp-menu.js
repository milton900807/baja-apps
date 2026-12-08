function (graph, track, snp) {

    return new Promise(async (resolve, reject) => {
        let menuList = []
        let editor;

        const genegraph_panel_layout = CurrentLayout.getStashed('mainPanel')

        r = createIonFunction((p) => {
            editor = p;
        })

        // FRAME THE VARIANT. One definition, because two menu items ask for it and a
        // second copy of the numbers is a second thing to keep in step.
        //
        // Not awaited by the caller that wants to get on with something else: the camera
        // moving and a lookup running are independent, and making the lookup wait for the
        // animation would add a second of nothing to every question asked about a variant.
        const frameSnp = () => {
            try {
                // animateTo returns immediately when `animating` is already true -- that is
                // how a second drag cancels the first. Here it means the camera silently
                // does not move, and for More information that is the whole failure: the
                // annotation callout only draws once a base is wider than 2.5 px, so an
                // answer about a variant that is still off screen renders as nothing at
                // all. A stale flag is left behind by any animation that did not reach its
                // own end, so it is cleared rather than trusted.
                try { graph.animating = false; } catch (e) { }
                // ---- HOW TALL THE WINDOW IS, FROM WHAT IS ACTUALLY STACKED HERE ----------
                //
                // This framed yi - 5 to yi + 1: five units of empty canvas below the track and
                // one above it. The compounds are stacked ABOVE the baseline, a row every 0.12,
                // so twelve of them reach 1.44 and the window cut them off at 1 -- every row
                // crushed into the top of the view, overlapping, while five sixths of the
                // height showed nothing at all.
                //
                // DERIVED, BECAUSE THE RIGHT HEIGHT IS NOT A CONSTANT. Three compounds and
                // twenty-four need different windows, and either number can be on the track.
                // The top comes from the highest row actually drawn plus the headroom its
                // labels need, and the bottom from what sits below the baseline -- the
                // sequence row and the variant's own lollipop -- rather than from five units
                // of nothing.
                let __lo = track.tgraph.yi - 5, __hi = track.tgraph.yi + 1;
                try {
                    let top = 0;
                    for (const o of (track.oligos || [])) {
                        const y = +((o && o.y) || 0);
                        if (isFinite(y) && y > top) top = y;
                    }
                    if (top > 0) {
                        // A row's own height plus the gene labels above it, in world units at
                        // the step the designer lays rows out on.
                        __hi = track.tgraph.yi + top + 0.45;
                        __lo = track.tgraph.yi - 1.2;
                    }
                } catch (e) { }
                return Promise.resolve(graph.animateTo(
                    track.tgraph.X(snp.xi) - 10, track.tgraph.X(snp.xf) + 10,
                    __lo, __hi, 1000))
                    .then(() => {
                        try { exec('baja/manchester/menu/focus-mutation.js', graph, snp, 10000); } catch (e) { }
                    })
                    .catch(() => { });
            } catch (e) { return Promise.resolve(); }
        };

        menuList = []
        menuList.push(
            {
                label: "Zoom into snp",
                click: async (scx, scy) => {
                    setTimeout(() => { frameSnp(); }, 200)
                    graph.showSideMenu(null)
                },
                move: () => {
                }
            });

        menuList.push(
            {
                label: "More information",
                click: async (scx, scy) => {
                    graph.showSprite = true;
                    // GO THERE WHILE IT LOOKS. The lookup is a round trip to the server and
                    // a model call after it -- several seconds -- and until now the canvas
                    // sat wherever it was, so the answer arrived about a variant that was
                    // not on screen.
                    //
                    // Deferred to a later tick, exactly as Zoom into snp does, and never
                    // awaited. Called inline it ran while this click was still unwinding --
                    // before the menu that launched it had finished closing -- and an
                    // animation starting inside a handler that is mid-teardown is the one
                    // ordering the working item deliberately avoids. The camera and the
                    // lookup are independent either way.
                    setTimeout(() => { try { frameSnp(); } catch (e) { } }, 200);
                    // Gene symbol (from the track description "GENE;transcript") and genomic
                    // locus for the  prompt, so the summary is specific to this variant.
                    let geneSymbol = '';
                    try { geneSymbol = ('' + (track.description || '')).split(';')[0].trim(); } catch (e) { }
                    if (!geneSymbol) geneSymbol = track.geneID || track.name || '';
                    let pos = snp.xi;
                    try {
                        if (track.isChildCDNATrack && track.isChildCDNATrack() && track.genomicAt) {
                            const g = track.genomicAt(snp.xi);
                            if (g != null) pos = g;
                        }
                    } catch (e) { }
                    let r = await exec('py/snps/snp_info_claude.py', JSON.stringify(snp), geneSymbol, ('' + (track.chr || '')), ('' + pos));
                    // If the variant datastructure carried an rs number, re-key the SnpIndel to it
                    // ("convert the snpindel using this rs number").
                    try { if (r && r.rsid) { snp.name = r.rsid; snp.id = r.rsid; } } catch (e) { }
                    // Store the clinical summary AS THE VARIANT'S ANNOTATION (rendered on-canvas as
                    // a leader-line callout by snpindel.js). Never show the phrase "corresponds to the".
                    let para = r && (r['mutation_paragraph'] || r['paragraph'] || r['summary']);
                    let ptxt = ('' + (para || '')).replace(/\bcorresponds to the\b/gi, 'is the').replace(/\s{2,}/g, ' ').trim();
                    // If the model had nothing specific but the rs lookup returned ClinVar/dbSNP
                    // clinical data, surface that raw clinical info instead.
                    if (!(ptxt && !/^no (additional|specific)/i.test(ptxt))) {
                        const cs = ((r && r.clinsig) || []).join(', ');
                        const ph = ((r && r.phenotypes) || []).join('; ');
                        const fb = [cs, ph].filter(Boolean).join(' — ');
                        if (fb) ptxt = fb;
                    }
                    // THE PANEL OPENS EITHER WAY.
                    //
                    // A variant with nothing recorded is an ANSWER -- most variants in a
                    // germline VCF have never been submitted to ClinVar -- and it used to
                    // be delivered as a status line that scrolls away. So a click that took
                    // ten seconds to look something up appeared to do nothing at all, which
                    // is indistinguishable from broken. The panel says what was searched and
                    // what came back, and it says it in the same place as a positive answer.
                    const __known = !!(ptxt && !/^no (additional|specific)/i.test(ptxt));
                    if (__known) {
                        // The callout stays: it is what marks the variant on the canvas
                        // afterwards, and it is why the camera was sent there. Only for a
                        // real finding -- annotating a marker with "nothing is known" would
                        // clutter the canvas with non-answers.
                        snp.annotation = ptxt;
                        snp.showAnnotation = true;
                        try { if (graph.wake) graph.wake(); } catch (e) { }
                    }

                    const __meta = [
                        geneSymbol,
                        (track.chr ? ('chr' + track.chr + ':' + (+pos).toLocaleString()) : ''),
                        ((snp.reference && snp.alternate) ? (snp.reference + '>' + snp.alternate) : ''),
                        (r && r.rsid) || '',
                        ((r && r.clinsig) || []).join(', '),
                    ].filter(Boolean).join('  ·  ');

                    const __sections = [];
                    if (!r || r.error) {
                        __sections.push({
                            heading: 'Lookup failed',
                            text: 'The variant could not be looked up'
                                + ((r && r.error) ? (': ' + r.error) : '.')
                                + ' The record below is what this session holds about it.',
                        });
                    } else if (__known) {
                        __sections.push({ heading: 'Clinical summary', text: ptxt });
                    } else {
                        __sections.push({
                            heading: 'Nothing recorded',
                            text: 'No clinical significance is recorded for this exact variant. '
                                + 'It was looked for by rs number and by position and alleles in '
                                + 'ClinVar, and neither found it. That is common: most variants in '
                                + 'a germline VCF have never been submitted.',
                        });
                    }
                    const __ph = ((r && r.phenotypes) || []).filter(Boolean);
                    if (__ph.length) {
                        __sections.push({ heading: 'Associated conditions', text: __ph.join('; ') });
                    }
                    __sections.push({
                        heading: 'Source',
                        text: (r && r.clinsource === 'ClinVar')
                            ? 'ClinVar, matched by position and alleles at this locus.'
                            : (r && r.clinsource === 'dbSNP')
                                ? 'dbSNP/ClinVar, matched by rs number.'
                                : 'No match in ClinVar by rs number or by position.',
                    });

                    try {
                        await exec('baja/lib/model-panel.js', {
                            id: 'baja-snp-more-info',
                            title: 'Variant information',
                            subtitle: 'assembled from public knowledge, not from a curated database',
                            cards: [{
                                title: (r && r.rsid) || snp.name || snp.id || 'This variant',
                                meta: __meta,
                                sections: __sections,
                            }],
                        });
                    } catch (e) {
                        graph.setMessage(' The information panel could not open: '
                            + (e && e.message ? e.message : e) + ' ');
                    }
                    graph.showSprite = false;
                    graph.showSideMenu(null)
                },
                move: () => {
                }
            });

        // HIDE INFO, AND ONLY WHILE THERE IS SOMETHING TO HIDE.
        //
        // More information leaves a callout pinned to the variant, which is the point of it:
        // it marks the variant on the canvas afterwards. There was no way to take it off
        // again except the bulk toggle below, which acts on every highlighted variant across
        // every track -- not what someone wants when one callout is in the way of reading the
        // sequence under it.
        //
        // The condition is read when the menu is built, which is when the user is looking at
        // the thing they want gone, so an entry offering to hide a callout that is not there
        // cannot appear. The callout draws when there is annotation text and showAnnotation
        // has not been set false, undefined included -- the same test snpindel.js draws by,
        // because a menu that disagrees with the canvas about what is on screen is worse than
        // no menu entry at all.
        const infoShowing = () => {
            try { return !!(snp && snp.annotation && snp.showAnnotation !== false); }
            catch (e) { return false; }
        };
        if (infoShowing()) {
            menuList.push(
                {
                    label: "Hide information",
                    click: async (scx, scy) => {
                        // Only this variant's callout. The text is kept, so More information
                        // does not have to look it up again to bring it back.
                        try { snp.showAnnotation = false; } catch (e) { }
                        try { if (graph.wake) graph.wake(); } catch (e) { }
                        graph.showSideMenu(null)
                    },
                    move: () => {
                    }
                });
        }

        menuList.push(
            {
                label: "Toggle annotations on selected variants",
                click: async (scx, scy) => {
                    // The "selected" variants are the highlighted ones (select() sets .highlight);
                    // gather them across every track, falling back to just this variant. If ANY are
                    // currently showing their annotation, hide them all; otherwise show them all.
                    let targets = [];
                    try {
                        for (const t of (graph.track || [])) {
                            for (const s of (t.snpindels || [])) {
                                if (s && s.highlight) targets.push(s);
                            }
                        }
                    } catch (e) { }
                    if (!targets.length && snp) targets = [snp];
                    let anyShown = false;
                    for (const s of targets) { if (s && s.annotation && s.showAnnotation !== false) { anyShown = true; break; } }
                    const show = !anyShown;
                    for (const s of targets) { if (s) s.showAnnotation = show; }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    try { graph.setMessage(' ' + (show ? 'Showing' : 'Hiding') + ' annotations on ' + targets.length + ' selected variant' + (targets.length === 1 ? '' : 's') + '. '); } catch (e) { }
                    graph.showSideMenu(null)
                },
                move: () => {
                }
            });


        menuList.push(
            {
                label: "Properties",
                click: async (scx, scy) => {

                    showModal(
                        {
                            wid: 'json',
                            data: JSON.stringify(snp)
                        }
                    )
                },
                move: () => {
                }
            });
        menuList.push(
            {
                label: "SNP/Indel Tools",
                click: async (scx, scy) => {
                    CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                    const hl = await exec('baja/manchester/menu/variant-tools-finder.js', graph)
                    CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                    CurrentLayout.setComponent('buttonMenuPanel', hl);
                },
                move: () => {
                }
            });
        menuList.push(
            {
                label: "Mutate",
                click: async (scx, scy) => {
                    CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                    const hl = await exec('baja/manchester/menu/variant-tools-finder.js', graph)
                    CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                    CurrentLayout.setComponent('buttonMenuPanel', hl);
                    const __pepBefore = track.orf && track.orf.sequence;
                    track.mutateTrackWithSingleMutation(snp)
                    // Re-translate the peptide above the track (if it has one) and say what it did.
                    await exec('baja/bio/orfs/refresh-orf-after-mutation.js', track, graph, __pepBefore);
                    infoPrompt(" Track sequence has changed. ")
                },
                move: () => {
                }
            });

        menuList.push(
            {
                label: 'Allele selective ASOs',
                click: async (x, y) => {
                    graph.showSideMenu(null);

                    // WHICH VARIANTS. A lasso selection of SNPs is a deliberate statement
                    // that all of them are wanted -- designing against one of five that
                    // were selected together answers a question nobody asked -- so the
                    // selection wins when there is one, and the clicked variant is the
                    // fallback for the ordinary case of right-clicking a single SNP.
                    const lassoed = (graph.__lassoSelection || [])
                        .filter((e) => e && e.kind === 'snp' && e.ref);
                    const targets = lassoed.length
                        ? lassoed.map((e) => ({
                            snp: e.ref, track: e.track || track,
                            label: e.label || 'variant'
                        }))
                        : (snp ? [{
                            snp: snp, track: track,
                            label: (snp.id || snp.name || 'the variant')
                        }] : []);
                    if (!targets.length) {
                        graph.setMessage(' Click closer to a variant. ');
                        return;
                    }
                    // The chemistry catalogue and the phase choice live in one place, so
                    // this menu and the selection library's SNPs / Indels shelf cannot
                    // drift apart.
                    try {
                        await exec('baja/manchester/menu/allele-selective-chemistry.js',
                            graph, targets);
                    } catch (e) {
                        graph.setMessage(' Could not open the chemistry library: '
                            + (e && e.message ? e.message : e) + ' ');
                    }
                },
                move: () => {
                },
            },
            {
                label: 'Motif impact',
                sub: 'What short linear motifs this substitution creates and destroys',
                click: async () => {
                    graph.showSideMenu(null);
                    try {
                        await exec('baja/bio/protein/motif-impact.js', graph, track, snp);
                    } catch (e) {
                        graph.setMessage(' Motif impact: '
                            + (e && e.message ? e.message : e) + ' ');
                    }
                },
                move: () => {
                },
            },
        );

        // HOW THIS VARIANT LOOKS. Shape and colour are properties of the variant, saved with
        // it (SnpIndel.markerShape / markerColor -- no leading underscore, or document JSON
        // would strip them), so a marker the user picked out comes back looking the same.
        //
        // A hand-set colour outranks the clinical one (see SnpIndel.clinsigStyle): the user
        // is marking something the colour scheme does not know about. "Automatic" gives the
        // variant back to whichever scheme would otherwise own it.
        const SI = snp && snp.constructor;
        const SHAPES = (SI && SI.SHAPES) || { circle: 'Circle' };
        const COLORS = (SI && SI.MARKER_COLORS) || [];
        // A glyph in front of each name, where one exists that actually looks like the shape.
        const GLYPH = {
            'circle': '\u25cf ', 'square': '\u25a0 ', 'diamond': '\u25c6 ',
            'triangle': '\u25b2 ', 'triangle-down': '\u25bc ', 'pentagon': '\u2b1f ',
            'pentagon-down': '\u2b20 ', 'hexagon': '\u2b22 ', 'star': '\u2605 ',
            'plus': '\u271a ', 'cross': '\u2716 ',
        };
        const openAt = (list) => {
            try { (graph.openMenuAtPointer || graph.showSideMenu).call(graph, list); } catch (e) { }
        };
        const applyLook = (what, fn, note) => {
            try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
            try { fn(); } catch (e) { }
            try { if (graph.wake) graph.wake(); } catch (e) { }
            try { graph.setMessage(' ' + (snp.name || snp.id || 'variant') + ': ' + note + ' '); } catch (e) { }
        };
        const appearanceMenu = () => {
            const cur = snp.markerShape || 'circle';
            const curCol = snp.markerColor;
            return [
                { label: 'Appearance', header: true },
                {
                    label: '  Shape \u25b8  (' + (SHAPES[cur] || cur) + ')', move: () => { },
                    click: () => openAt([{ label: 'Marker shape', header: true }].concat(
                        Object.keys(SHAPES).map((k) => ({
                            label: '  ' + (GLYPH[k] || '') + SHAPES[k] + (k === cur ? '   \u2713' : ''),
                            move: () => { },
                            click: () => applyLook('shape', () => { snp.markerShape = (k === 'circle') ? null : k; },
                                                   'shape \u2192 ' + SHAPES[k]),
                        }))))
                },
                {
                    label: '  Colour \u25b8' + (curCol ? ('  (' + curCol + ')') : '  (automatic)'), move: () => { },
                    click: () => openAt([{ label: 'Marker colour', header: true },
                        {
                            label: '  Automatic' + (curCol ? '' : '   \u2713'), move: () => { },
                            click: () => applyLook('colour', () => { snp.markerColor = null; },
                                                   'colour \u2192 automatic'),
                        }].concat(COLORS.map(([hex, nm]) => ({
                            label: '  \u25a0 ' + nm + (curCol === hex ? '   \u2713' : ''),
                            move: () => { },
                            click: () => applyLook('colour', () => { snp.markerColor = hex; }, 'colour \u2192 ' + nm),
                        }))))
                },
                {
                    label: '  \u21ba Reset both to automatic', move: () => { },
                    click: () => applyLook('both', () => { snp.markerShape = null; snp.markerColor = null; },
                                           'appearance reset'),
                },
                { label: '\u2039 Back', header: true },
            ];
        };
        menuList.push({
            label: 'Appearance (shape & colour) \u25b8',
            click: () => { openAt(appearanceMenu()); },
            move: () => { }
        });

        // ---- THE SAME CHANGE, ON THE CANVAS TWICE ------------------------------------------
        //
        // Loading ClinVar over a track that already carries it, or two overlapping sets, leaves
        // two lollipops on one base: two cards saying the same thing and every count inflated.
        // There was nothing to do about it from the marker itself -- the bulk de-duplicator in
        // the Data menu was the only way, and it acts on the whole canvas, which is a lot to
        // reach for when the duplicate is the one under the pointer.
        //
        // OFFERED ONLY WHEN THERE IS ONE. A menu item that is always there and usually does
        // nothing teaches people to ignore it, so this appears only when another variant on the
        // same track really is the same change.
        //
        // THE SAME CHANGE, NOT THE SAME PLACE. Position, kind, reference and alternate all have
        // to match -- the definition remove-duplicate-variants.js already uses, taken from it
        // rather than written again here. Two DIFFERENT changes at one base are two variants,
        // and merging them would throw one away: c.943G>A and c.943G>C both sit on the same
        // base and are not the same mutation.
        const dnaOf = (x) => ('' + (x == null ? '' : x)).toUpperCase().replace(/U/g, 'T');
        const sigOf = (sn) => [
            ('' + (sn.type || 'snp')).toLowerCase(),
            Math.floor(+sn.xi), Math.floor(+sn.xf),
            dnaOf(sn.reference), dnaOf(sn.alternate != null ? sn.alternate : sn.sequence)
        ].join('|');
        const twins = (() => {
            try {
                const mine = sigOf(snp);
                return (track.snpindels || []).filter((o) => o && o !== snp && sigOf(o) === mine);
            } catch (e) { return []; }
        })();

        if (twins.length) {
            menuList.push({
                label: 'Merge with duplicate' + (twins.length > 1 ? 's (' + twins.length + ')' : ''),
                click: async () => {
                    const n = twins.length;
                    const what = n === 1 ? 'the other copy' : ('the other ' + n + ' copies');
                    const doMerge = async () => {
                        try {
                            // The one de-duplicator, scoped to this variant's group: everything
                            // the other copies know is filled into the blanks on the copy that
                            // is kept, and nothing already set on it is overwritten.
                            const r = await exec('baja/bio/variants/remove-duplicate-variants.js',
                                graph, [track], { by: 'nucleotide', only: snp, quiet: true });
                            try { graph.showSideMenu(null); } catch (e) { }
                            try { if (graph.wake) graph.wake(); } catch (e) { }
                            try { if (graph.rescale) graph.rescale(); } catch (e) { }
                            // SAID AS IT HAPPENED, like the delete beside it: a merge that
                            // removed nothing must not report that it did.
                            const removed = (r && +r.removed) || 0;
                            const filled = (r && +r.filled) || 0;
                            if (!r || r.ok === false) {
                                graph.setMessage(' Not merged: ' + ((r && r.why) || 'it did not run')
                                    + ' ');
                            } else if (!removed) {
                                graph.setMessage(' Nothing was merged: the other copies are no '
                                    + 'longer there. ');
                            } else {
                                graph.setMessage(' Merged ' + removed + ' duplicate'
                                    + (removed === 1 ? '' : 's') + ' into this one'
                                    + (filled ? (', carrying across ' + filled + ' field'
                                        + (filled === 1 ? '' : 's')) : '')
                                    + '. Undo restores them. ');
                            }
                        } catch (e) {
                            try { graph.setMessage(' Not merged: ' + ((e && e.message) || e) + ' '); }
                            catch (e2) { }
                        }
                    };
                    try {
                        const c = await exec('baja/lib/confirm.js',
                            'Merge ' + what + ' of this change into this one? Anything they know '
                            + 'and this one does not is carried across, and they are removed.',
                            () => { doMerge(); }, 'Merge');
                        showModal(c);
                    } catch (e) {
                        // No confirmation available: do NOT merge silently, for the same reason
                        // the delete beside it does not.
                        try { graph.setMessage(' Could not open the confirmation: ' + e + ' '); }
                        catch (e2) { }
                    }
                },
                move: () => { }
            });
        }

        // Delete this variant from the track. Destructive, so it CONFIRMS first, and pushes
        // onto the history stack before touching anything so an accepted delete is undoable.
        menuList.push(
            {
                label: "Delete",
                click: async (scx, scy) => {
                    const label = ('' + (snp.name || snp.id
                        || ([snp.ref, snp.alt].filter(Boolean).join('>')) || 'this variant'));
                    const where = (track && track.name) ? (' from ' + track.name) : ' from the track';
                    // WHETHER IT WAS ACTUALLY REMOVED DECIDES WHAT IS SAID.
                    //
                    // This called track.removesnp(snp) inside a catch that swallowed everything
                    // and then reported "Deleted ... Undo restores it" unconditionally. removesnp
                    // matches by identity and used to say nothing when it found nothing, so a
                    // variant that is not the object in THIS track's array -- which is what
                    // happens when the menu was opened over one track and the variant belongs to
                    // another, as it does on an mRNA drawn beside its gene -- was never removed
                    // and the message said it had been. A delete that did nothing and one that
                    // worked looked identical.
                    //
                    // THE TRACK THAT ACTUALLY HOLDS IT. The menu is given the track under the
                    // pointer, which is not always the one carrying the variant. Still by
                    // identity, across the open tracks: two different changes at one base are two
                    // variants, and matching more loosely to find something to delete would
                    // delete the wrong one.
                    const holders = () => {
                        const out = [];
                        try {
                            for (const t of (graph.track || [])) {
                                if (t && (t.snpindels || []).indexOf(snp) >= 0) out.push(t);
                            }
                        } catch (e) { }
                        return out;
                    };
                    const doDelete = () => {
                        try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }

                        let gone = false;
                        let why = '';
                        try {
                            // The track the menu was opened on first, then any other that holds
                            // the same object -- an mRNA and its gene can both draw it.
                            const seen = {};
                            const list = [track].concat(holders()).filter((t) => {
                                if (!t || seen[t.id != null ? t.id : (t.name || '')]) return false;
                                seen[t.id != null ? t.id : (t.name || '')] = true;
                                return true;
                            });
                            for (const t of list) {
                                if (!t || typeof t.removesnp !== 'function') continue;
                                // removesnp reports whether it held it. An older track class that
                                // returns nothing is treated as having worked when the variant is
                                // no longer in its array, which is the only thing that matters.
                                const before = (t.snpindels || []).indexOf(snp);
                                const said = t.removesnp(snp);
                                const after = (t.snpindels || []).indexOf(snp);
                                if (said === true || (before >= 0 && after < 0)) gone = true;
                            }
                        } catch (e) { why = '' + ((e && e.message) || e); }

                        try { graph.showSideMenu(null); } catch (e) { }
                        try { if (graph.wake) graph.wake(); } catch (e) { }
                        try { if (graph.rescale) graph.rescale(); } catch (e) { }

                        // SAID AS IT HAPPENED. A variant still on screen after being told it was
                        // deleted is the worst of the three outcomes, because the next thing
                        // somebody does is press it again.
                        try {
                            if (gone) {
                                graph.setMessage(' Deleted ' + label + where + '. Undo restores it. ');
                            } else if (why) {
                                graph.setMessage(' Could not delete ' + label + ': ' + why + ' ');
                            } else {
                                graph.setMessage(' ' + label + ' was not removed: no open track holds '
                                    + 'it. It may be drawn from another track. ');
                            }
                        } catch (e) { }
                    };
                    try {
                        const c = await exec('baja/lib/confirm.js',
                            'Delete ' + label + where + '? This removes the variant from the track.',
                            () => { doDelete(); }, 'Delete');
                        showModal(c);
                    } catch (e) {
                        // No confirmation dialog available: do NOT delete silently.
                        try { graph.setMessage(' Could not open the confirmation: ' + e + ' '); } catch (e2) { }
                    }
                },
                move: () => {
                }
            }
        );

        resolve(menuList)
    })
}
