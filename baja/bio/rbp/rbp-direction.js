function (graph, genegraph_panel_layout, track, annotation) {
    // WHICH PROTEINS HOLD THIS EXON IN, AND WHICH PUSH IT OUT. rbp-competition.js answers
    // "what binds this stretch"; this answers a question about one exon: of the proteins
    // whose knockdown moves exons in a MEASURED direction, which are predicted to sit on
    // this exon in the place where they act.
    //
    //   exec('baja/bio/rbp/rbp-direction.js', graph, genegraph_panel_layout, track, annotation)
    //
    // TWO DIFFERENT KINDS OF FACT, KEPT APART ON THE SCREEN. The direction is measured:
    // ENCODE knocked each protein down in two cell lines, and the table records whether
    // exons it is predicted to occupy in a region are the ones lost without it (it holds
    // them in) or gained (it keeps them out). The binding is predicted, by BajaCLIP, for
    // the exon in front of you. So a row reads "predicted to bind upstream, where it
    // destabilizes exons". It does not read "this exon will be skipped", and the menu
    // says so in a caption, because no binding model -- measured eCLIP peaks included --
    // picks out the exons that move in a knockdown much better than chance. The tool is
    // a list of candidates worth an experiment, and it should look like one.
    //
    // AND THE LIST IS ORGANIZED BY WHAT YOU WOULD DO, NOT BY WHAT THE PROTEIN DOES. An
    // oligo sitting on a protein's site keeps the protein off it, so the exon loses
    // whatever that protein was doing. That makes the useful grouping the goal: to push
    // this exon out, block something that holds it in; to hold it in, block something that
    // pushes it out (nusinersen over ISS-N1 is the second kind). Each row opens the two
    // things worth doing next, profiling the protein across what was read or walking an
    // oligo footprint over the site, and carries the span that oligo would cover.
    //
    // THE TWO LISTS ARE NOT THE SAME LENGTH AND THE MENU SAYS SO. 23 of the table's 24
    // called directions are proteins that push exons out, so the hold-it-in list is long
    // and the push-it-out list is three or four rows, mostly a lean rather than a call.
    // Writing one heading per goal and letting the short list pass for a finding would
    // misread the table, so a caption says which side is thin and why.
    //
    // AND AN EMPTY LIST IS TWO DIFFERENT ANSWERS, SO IT IS NEVER PRINTED AS ONE. A protein
    // is missing from the lists above for either of two reasons: it is not predicted to be
    // here, or nobody measured a direction for it in this region. For deciding where to put
    // an oligo those are opposites, and the table has far more of the second than a reader
    // would guess: HNRNPA1 is called in the two upstream regions and nowhere else, so the
    // silencer nusinersen sits on, HNRNPA1 in the 300 nt downstream of SMN2 exon 7, is an
    // uncalled row and this menu used to answer that exon with "none predicted here". Every
    // protein is now scored in every region, and the ones predicted to be here with no
    // measured direction get their own heading, their auroc, and no direction, because none
    // was measured. They are not candidates and are not drawn as any.
    //
    // WHICH SIDE IS UPSTREAM is the gene's strand, not the track's, and a minus-strand
    // track stores its string one of two ways. Both come from baja/bio/track-strand.js,
    // which reads them off the annotations and the exon boundaries; this file decides
    // neither, and tools/test/rbp-direction.py plants a site on a known side to check
    // that the server puts it there.
    return (async () => {
        const say = (m) => { try { graph.setMessage(' ' + m + ' '); } catch (e) { } };
        const t = track;
        if (!t) { say('No track selected.'); return graph; }
        const a = annotation || {};
        if (!isFinite(+a.xi) || !isFinite(+a.xf)) {
            say('Point at an exon first: this reads the sequence around one exon.');
            return graph;
        }
        const lo = Math.round(Math.min(+a.xi, +a.xf));
        const hi = Math.round(Math.max(+a.xi, +a.xf));

        let Strand = null;
        try { Strand = await exec('baja/bio/track-strand.js'); } catch (e) { Strand = null; }
        const gstrand = Strand ? Strand.geneStrand(t) : ((+t.strand < 0) ? -1 : 1);
        const orient = Strand ? Strand.orientation(t) : 'plus';
        const plus = gstrand >= 0;

        // HOW FAR EACH REGION MAY RUN: to the neighbouring exon, and no further. The
        // directions were measured on intronic sequence, so a short intron shortens the
        // region instead of letting it read the next exon and call that "upstream". With
        // no neighbour on a side the limit is left blank and the sequence end decides.
        let leftGap = '', rightGap = '';
        try {
            let prevHi = null, nextLo = null;
            for (const e of exonsOfTrack(t)) {
                const elo = Math.min(+e.xi, +e.xf), ehi = Math.max(+e.xi, +e.xf);
                if (!isFinite(elo) || !isFinite(ehi)) continue;
                if (ehi < lo && (prevHi === null || ehi > prevHi)) prevHi = ehi;
                if (elo > hi && (nextLo === null || elo < nextLo)) nextLo = elo;
            }
            if (prevHi !== null) leftGap = '' + Math.max(0, Math.round(lo - prevHi - 1));
            if (nextLo !== null) rightGap = '' + Math.max(0, Math.round(nextLo - hi - 1));
        } catch (e) { }
        const upLimit = plus ? leftGap : rightGap;
        const downLimit = plus ? rightGap : leftGap;

        // 1000 nt either side is as far as any region reaches; more would be traffic.
        const REACH = 1000;
        const tlo = Math.min(+t.xi, +t.xf), thi = Math.max(+t.xi, +t.xf);
        const start = Math.max(Math.floor(tlo), lo - REACH);
        const end = Math.min(Math.ceil(thi), hi + REACH);
        // getSequenceRange is END-EXCLUSIVE and an exon's xf is its last base, so the
        // request runs one past `end`. Asking for (start, end) drops the final base, and
        // when the exon is the last thing on the track that base is the exon's own.
        let seq = '';
        try {
            seq = ('' + ((t.getSequenceRange ? t.getSequenceRange(start, end + 1) : '') || ''))
                .toUpperCase().replace(/U/g, 'T').replace(/[^ACGTN]/g, 'N');
        } catch (e) { seq = ''; }
        if (!seq.length) {
            say((t.name || 'That track') + ' has no sequence around this exon to read.');
            return graph;
        }
        // THE SEQUENCE HAS TO ACTUALLY CONTAIN THE EXON. A track that hands back a
        // shorter string than was asked for would otherwise be scored as though the
        // missing end were there, and the positions that come back would be off by it.
        if (start + seq.length - 1 < hi) {
            say((t.name || 'That track') + ' only has sequence up to ' + (start + seq.length - 1)
                + ', short of this exon\'s end at ' + hi + '.');
            return graph;
        }

        const exonLabel = 'exon' + (a.index != null ? (' ' + a.index) : '')
            + ' (' + (hi - lo + 1).toLocaleString() + ' nt)';
        const where = (t.name || 'track') + ' · ' + exonLabel;
        const status = (phase) => {
            try {
                exec('baja/lib/work-status.js',
                    'BajaCLIP · what holds this exon in or out → ' + where + (phase ? ('  ·  ' + phase) : ''));
            } catch (e) { }
        };
        status('scoring');
        say('Reading the proteins around ' + exonLabel + '…');

        let data = null;
        try {
            const em = new EngineMonitor((m) => { try { log(m); say('' + m); status('' + m); } catch (e) { } });
            data = await exec(window['env']['apiUrl'] + '/py/bio/rbp/rbp-direction.py',
                em, seq, '' + start, '' + gstrand, orient, '' + lo, '' + hi, upLimit, downLimit);
        } catch (e) {
            say('RBP direction failed: ' + (e && e.message ? e.message : e));
            try { exec('baja/lib/work-status.js', ''); } catch (e2) { }
            return graph;
        }
        try { exec('baja/lib/work-status.js', ''); } catch (e) { }

        if (!data) { say('RBP direction: the server sent nothing back.'); return graph; }
        if (data.error) { say('RBP direction: ' + data.error); return graph; }
        let rows = [], regions = {};
        try { rows = JSON.parse(data.rows || '[]'); } catch (e) { rows = []; }
        try { regions = JSON.parse(data.regions || '{}'); } catch (e) { regions = {}; }
        if (!rows.length) {
            say('No protein with a measured direction could be scored here.');
            return graph;
        }

        const REGION = {
            up_distal: '300 to 1,000 nt upstream', up_prox: 'the 300 nt upstream',
            exon: 'in the exon', down_prox: 'the 300 nt downstream',
            down_distal: '300 to 1,000 nt downstream'
        };
        const TIER = { replicated: 'both cell lines', single: 'one cell line', leans: 'leans only' };
        const MARK = { replicated: '●', single: '○', leans: '·', uncalled: '?' };
        const pct = (x) => Math.round(100 * (+x || 0)) + '%';
        // A row with no measured direction is not a candidate and is counted nowhere a
        // candidate is counted. The headline keeps meaning what it meant: of the pairs that
        // HAVE a direction, how many were scored and how many came back bound.
        const called = rows.filter((r) => r.tier !== 'uncalled');
        const bound = called.filter((r) => r.bound);
        const act = (goal) => bound.filter((r) => r.blockable && r.block_gives === goal);
        const toSkip = act('skip');          // block something that HOLDS the exon in
        const toKeep = act('keep');          // block something that PUSHES the exon out
        const notBlockable = bound.filter((r) => !r.blockable);
        const tested = called.filter((r) => r.tested).length;
        const noDirection = rows.filter((r) => r.tier === 'uncalled' && r.bound);
        let noHead = [];
        try { noHead = JSON.parse(data.no_head || '[]'); } catch (e) { noHead = []; }

        const headline = bound.length
            ? ('Blocking a site around ' + exonLabel + ': ' + toSkip.length + ' candidate'
                + (toSkip.length === 1 ? '' : 's') + ' to push it out, ' + toKeep.length
                + ' to hold it in, of ' + tested + ' measured protein and region pairs scored.')
            : ('None of the ' + tested + ' measured protein and region pairs is predicted to bind '
                + exonLabel + '. That is an answer about these proteins, not about the exon: '
                + 'only proteins with a knockdown and a clear direction are in the table.');
        // Said in the headline and not only in the menu, because an empty headline is what
        // a reader acts on, and "none predicted here" with proteins sitting on the exon
        // under an uncalled row is the one wrong impression this screen can leave.
        const alsoHere = noDirection.length
            ? (' ' + noDirection.length + ' other protein'
                + (noDirection.length === 1 ? ' is' : 's are') + ' predicted to bind here with '
                + 'no measured direction in that region, listed below.')
            : '';
        say(headline + alsoHere);
        try { (graph.setResultMessage || graph.setMessage).call(graph, ' ' + headline + alsoHere + ' '); } catch (e) { }

        const profile = async (r) => {
            try { graph.showSideMenu(null); } catch (e) { }
            try {
                await exec('baja/bio/rbp/rbp-profile.js', graph, genegraph_panel_layout,
                    t, { start: start, end: end }, r.rbp);
            } catch (e) { say('Could not profile ' + r.rbp + ': ' + (e && e.message ? e.message : e)); }
        };
        // THE WALK NEEDS THE EXON INSIDE ITS RANGE, not just the site: aso-walk.js refuses a
        // range with no exon in it, and it scores THIS exon's donor, which is what makes its
        // answer readable at all. So the range sent is the site and the exon together, and a
        // caption says which way to read the result for which goal.
        // Number.isFinite, not isFinite: a row whose window position came back null would
        // pass isFinite(+null), because +null is 0, and the walk would be sent a range
        // around the start of the chromosome.
        const hasSite = (r) => Number.isFinite(r.site_lo) && Number.isFinite(r.site_hi);
        const walk = async (r) => {
            if (!hasSite(r)) {
                say('No window position came back for ' + r.rbp + ', so there is nothing to walk.');
                return;
            }
            try { graph.showSideMenu(null); } catch (e) { }
            const pad = 40;
            const rlo = Math.max(start, Math.min(+r.site_lo - pad, lo));
            const rhi = Math.min(start + seq.length - 1, Math.max(+r.site_hi + pad, hi));
            try {
                await exec('baja/bio/splicing/aso-walk.js', graph, genegraph_panel_layout,
                    [t], { start: rlo, end: rhi }, 18);
            } catch (e) { say('Could not walk an oligo there: ' + (e && e.message ? e.message : e)); }
        };
        // Each row leads somewhere, and two different things are worth doing with a
        // candidate site: look at the protein's own profile across what was read, or walk
        // an oligo footprint over the site itself.
        const rowFor = (r) => ({
            label: (MARK[r.tier] || '·') + ' ' + r.rbp + (r.core ? ' *' : '')
                + '   ' + (REGION[r.region] || r.region)
                + ' · ' + (TIER[r.tier] || r.tier)
                + (r.eclip === 'agrees' ? ' · eCLIP agrees' : '')
                + ' · beats ' + pct(r.specificity) + ' of proteins',
            move: () => { },
            click: () => {
                const span = hasSite(r)
                    ? (r.site_lo.toLocaleString() + ' to ' + r.site_hi.toLocaleString())
                    : 'not reported';
                const sub = [
                    {
                        label: r.rbp + ' · ' + (REGION[r.region] || r.region) + ' · ' + r.direction
                            + ' exons · site ' + span, header: true
                    },
                    { label: 'Profile ' + r.rbp + ' across what was read', click: () => profile(r), move: () => { } },
                    { label: 'Walk an 18 nt oligo across this site', click: () => walk(r), move: () => { } },
                    {
                        label: 'The walk scores this exon\u2019s own donor, so a position worth blocking '
                            + 'to push the exon out is one where the walk WEAKENS it.', header: true
                    }
                ];
                if (graph.openMenuAtPointer) graph.openMenuAtPointer(sub, r.rbp);
                else graph.showSideMenu(sub);
            }
        });

        // WHAT THE TABLE HAD TO SAY ABOUT A ROW IT DID NOT CALL, written out rather than
        // summarized, because the whole point of the row is that a reader can see how close
        // the measurement came and decide for themselves.
        const auroc = (r) => ((+r.auroc || 0) ? (+r.auroc).toFixed(2) : '?');
        const leanText = (r) => (r.lean === 'stabilizes'
            ? 'the knockdown leans to holding exons in'
            : (r.lean === 'destabilizes'
                ? 'the knockdown leans to pushing exons out'
                : 'the knockdown separated almost nothing'));
        const noDirRowFor = (r) => ({
            label: (MARK.uncalled) + ' ' + r.rbp + (r.core ? ' *' : '')
                + '   ' + (REGION[r.region] || r.region)
                + ' · no measured direction · ' + leanText(r) + ' (auroc ' + auroc(r) + ')'
                + ' · beats ' + pct(r.specificity) + ' of proteins',
            move: () => { },
            click: () => {
                const span = hasSite(r)
                    ? (r.site_lo.toLocaleString() + ' to ' + r.site_hi.toLocaleString())
                    : 'not reported';
                const sub = [
                    {
                        label: r.rbp + ' · ' + (REGION[r.region] || r.region)
                            + ' · NO DIRECTION WAS MEASURED HERE · site ' + span, header: true
                    },
                    { label: 'Profile ' + r.rbp + ' across what was read', click: () => profile(r), move: () => { } },
                    { label: 'Walk an 18 nt oligo across this site', click: () => walk(r), move: () => { } },
                    {
                        label: 'The knockdown separated this protein\u2019s predicted targets at auroc '
                            + auroc(r) + ', which is not the 2.5 standard deviations a call needs, and '
                            + 'the measured eCLIP peaks did not back it either. So this is a site with '
                            + 'no measured consequence to blocking it: BajaCLIP puts the protein here, '
                            + 'and nothing says which way the exon would move without it.', header: true
                    }
                ];
                if (graph.openMenuAtPointer) graph.openMenuAtPointer(sub, r.rbp);
                else graph.showSideMenu(sub);
            }
        });

        // Captions are {label, header: true} with NO click. An empty click would draw a
        // button that does nothing when pressed.
        const menu = [{ label: 'Block a site to move ' + exonLabel, header: true }];
        menu.push({
            label: 'To PUSH IT OUT, block one of these (each holds exons in)'
                + (toSkip.length ? '' : ': none predicted here'), header: true
        });
        toSkip.forEach((r) => menu.push(rowFor(r)));
        menu.push({
            label: 'To HOLD IT IN, block one of these (each pushes exons out)'
                + (toKeep.length ? '' : ': none predicted here'), header: true
        });
        toKeep.forEach((r) => menu.push(rowFor(r)));
        if (!bound.length) menu.push({ label: headline, header: true });
        // THE THIRD LIST, AND THE REASON IT IS A LIST AND NOT A FOOTNOTE. Everything above
        // is a protein whose direction somebody measured. These are predicted to be here
        // just as strongly and have no direction at all, so neither heading above can hold
        // them and leaving them out turns "nothing was measured here" into "nothing is
        // here". They sit under their own heading, with no goal attached, because blocking
        // one of them has no measured consequence to predict.
        if (noDirection.length) {
            menu.push({
                label: 'Predicted here, but NO MEASURED DIRECTION (' + noDirection.length + ')'
                    + ' · not candidates, and not counted above', header: true
            });
            noDirection.forEach((r) => menu.push(noDirRowFor(r)));
            menu.push({
                label: 'The knockdown scan called a direction for 24 of the 502 protein and region '
                    + 'pairs it tested, so most of the table is this. A protein can be called '
                    + 'in one region and uncalled in another: HNRNPA1 is called upstream only, '
                    + 'which is why the ISS-N1 silencer that nusinersen covers, HNRNPA1 downstream '
                    + 'of SMN2 exon 7, appears here and not above.'
                    + (+data.n_uncalled_scored
                        ? (' ' + (+data.n_uncalled_scored).toLocaleString() + ' uncalled pairs were '
                            + 'scored here; the rest had nothing predicted on them.')
                        : ''), header: true
            });
        }
        if (notBlockable.length) {
            menu.push({
                label: '* Also predicted to bind, but not a site to block: '
                    + notBlockable.map((r) => r.rbp).join(', ')
                    + '. General splicing machinery: "destabilizes" there means exons with strong '
                    + 'sites for it survive its knockdown, and an oligo cannot take those sites '
                    + 'selectively.', header: true
            });
        }
        menu.push({
            label: 'The two lists are not the same length because the table is not: 23 of its 24 '
                + 'called directions are proteins that push exons out, so the push-it-out list '
                + 'rests on a handful of rows, mostly leans.', header: true
        });
        // A region the neighbouring exon squeezed to nothing was not scored, and that is
        // different from being scored and found empty.
        const none = Object.keys(REGION).filter((k) => regions[k] != null && +regions[k] < 20);
        if (none.length) {
            menu.push({
                label: 'Not read (too little intron before the next exon): '
                    + none.map((k) => REGION[k]).join('; ') + '.', header: true
            });
        }
        // A protein the running model has no head for was not scored, which is a third
        // thing again, and it is worth naming when the model is not the one the table was
        // measured on.
        if (noHead.length) {
            const shown = noHead.slice(0, 12).join(', ')
                + (noHead.length > 12 ? (', and ' + (noHead.length - 12) + ' more') : '');
            menu.push({
                label: 'Not scored at all: ' + (data.model || 'the running model')
                    + ' has no head for ' + shown + '.', header: true
            });
        }
        if (data.model_note) menu.push({ label: '' + data.model_note, header: true });
        menu.push({
            label: '● held in both cell lines   ○ one cell line   · no call, but the raw direction '
                + 'and the measured eCLIP peaks lean the same way   ? predicted here with no '
                + 'measured direction at all. Directions are measured (ENCODE '
                + 'knockdowns, K562 and HepG2); binding is predicted. A row is a candidate for an '
                + 'experiment, not a forecast that this exon moves.', header: true
        });
        if (graph.openMenuAtPointer) graph.openMenuAtPointer(menu, 'BajaCLIP');
        else graph.showSideMenu(menu);
        return graph;
    })();
}
