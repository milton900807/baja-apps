function (graph, track, range, opts) {

    // POLYADENYLATION SIGNALS IN A STRETCH OF SEQUENCE.
    //   await exec('baja/bio/polya/polya-signals.js', graph, track, range, { variants: false });
    //
    // Finds the polyadenylation signal hexamer, marks each hit as a polyA annotation on the
    // track, and leaves the track highlighting polyA so the hits are visible without a
    // second press.
    //
    // WHAT A HIT IS. AATAAA is six bases. Six bases turn up by chance, and a 3' UTR is the
    // AT-rich part of the message, which is exactly where they turn up most. So this is a
    // MOTIF SCAN, not a measurement of where the transcript is cleaved: nothing here reads
    // 3' end sequencing, PolyA_DB or any other evidence that a site is used. The report says
    // how often the scanned hexamers occur by chance AT THIS SEQUENCE'S OWN BASE
    // COMPOSITION, worked out from the bases actually scanned rather than quoted as 1/4096,
    // because that number is what separates a finding from a coincidence and an AT-rich UTR
    // makes it much worse than the textbook figure.
    //
    // WHAT RAISES A HIT ABOVE CHANCE. Two things that cost nothing to read and are not
    // guesses about the biology:
    //   - the downstream U/GU-rich element. Cleavage happens 10 to 30 nt past the hexamer
    //     and CstF binds a U/GU-rich stretch just beyond it. A hexamer with no such stretch
    //     behind it is missing half of the only sequence signal a real site has.
    //   - where it sits relative to the coding sequence. The signal of a message lies in the
    //     3' UTR. A hexamer inside the CDS is far more likely to be the six bases turning up
    //     than a site, and saying which side of the stop codon it fell on is the single most
    //     useful thing that can be said about it.
    // Neither is a verdict. Both are reported per hit and neither is used to hide a hit:
    // dropping the weak ones would be a judgement made quietly, which is worse than a list
    // that says which are weak.
    //
    // ON THE MESSAGE, NOT THE STORED STRAND. The track holds the genomic plus strand. A
    // signal is a feature of the transcript, so on a minus-strand gene the message is the
    // reverse complement and a scan of the stored strand finds signals that do not exist
    // and misses the ones that do. The sequence is turned into the message, scanned there,
    // and every hit mapped back to track coordinates for drawing.
    return (async () => {
        const O = opts || {};
        const say = (m) => { try { graph.setMessage(' ' + m + ' '); } catch (e) { } };
        const result = (m) => {
            try { (graph.setResultMessage || graph.setMessage).call(graph, ' ' + m + ' '); } catch (e) { }
        };
        if (!track) { say('No track selected.'); return 0; }

        // THE HEXAMERS, and how much of the real population each one accounts for. The two
        // canonical forms are most of it; the single-base variants are a long tail that is
        // real but is also where a scan starts returning mostly noise, so they are a choice
        // the caller makes and not the default.
        // Frequencies are the human 3' UTR survey figures (Beaudoing et al., Genome Res
        // 2000), kept here as the share of real sites each form carries, not as a score.
        const CANONICAL = [
            { h: 'AATAAA', share: 58.2 },
            { h: 'ATTAAA', share: 14.9 }
        ];
        const VARIANT = [
            { h: 'TATAAA', share: 3.2 }, { h: 'AGTAAA', share: 2.7 },
            { h: 'AATACA', share: 2.1 }, { h: 'CATAAA', share: 1.8 },
            { h: 'GATAAA', share: 1.7 }, { h: 'AATATA', share: 1.7 },
            { h: 'AATAGA', share: 1.6 }, { h: 'ACTAAA', share: 1.5 },
            { h: 'AAGAAA', share: 1.3 }, { h: 'AATGAA', share: 1.2 },
            { h: 'TTTAAA', share: 1.2 }, { h: 'AAAACA', share: 0.8 }
        ];
        const SET = O.variants ? CANONICAL.concat(VARIANT) : CANONICAL;
        const scanned = SET.map((x) => x.h);
        const shareOf = {};
        for (const x of SET) shareOf[x.h] = x.share;
        const covered = SET.reduce((s, x) => s + x.share, 0);

        const lo = range ? Math.round(Math.min(+range.start, +range.end)) : Math.round(+track.xi);
        const hi = range ? Math.round(Math.max(+range.start, +range.end)) : Math.round(+track.xf);
        if (!isFinite(lo) || !isFinite(hi) || hi <= lo) {
            say('That range has no coordinates to scan.');
            return 0;
        }

        // READ PAST THE END. The U/GU-rich element sits up to ~60 nt beyond the hexamer, so a
        // hexamer at the very end of a selection has its supporting evidence OUTSIDE the
        // selection. Reading the tail means a hit at the edge is judged the same way as one in
        // the middle; only the hexamers inside the selection are reported.
        const TAIL = 80;
        const readLo = lo, readHi = hi + TAIL;
        let plus = '';
        try { plus = ('' + (track.getSequenceRange(readLo, readHi) || '')).toUpperCase(); } catch (e) { plus = ''; }
        plus = plus.replace(/U/g, 'T').replace(/[^ACGTN]/g, '');
        if (plus.length < 6) {
            say('Select at least 6 nt: the signal is a six-base hexamer.');
            return 0;
        }

        const RC = { A: 'T', T: 'A', G: 'C', C: 'G', N: 'N' };
        const minus = (+(track.strand || 0) < 0);
        const L = plus.length;
        const mrna = minus ? plus.split('').reverse().map((b) => RC[b] || 'N').join('') : plus;
        // message [s,e) -> track [a,b). On a minus-strand gene the message runs the other way,
        // so the END of a hit is the lower track coordinate.
        const back = (s, e) => minus ? [readLo + (L - e), readLo + (L - s)] : [readLo + s, readLo + e];

        // HOW OFTEN THESE SIX BASES TURN UP ANYWAY, at the composition of the sequence in
        // front of us. The denominator people quote is 4096, which assumes every base is
        // equally likely; a 3' UTR is nothing of the sort, and at 70% AT an A/T-only hexamer
        // is several times commoner than that. N is left out of the counts rather than
        // treated as a quarter of each base, so a sequence that is mostly N reports its real
        // composition and not an invented one.
        const freq = { A: 0, C: 0, G: 0, T: 0 };
        let known = 0;
        for (const b of mrna) { if (freq[b] != null) { freq[b]++; known++; } }
        const p = {};
        for (const b of ['A', 'C', 'G', 'T']) p[b] = known ? (freq[b] / known) : 0.25;
        const pOf = (h) => h.split('').reduce((q, b) => q * (p[b] == null ? 0 : p[b]), 1);
        const pAny = scanned.reduce((s, h) => s + pOf(h), 0);
        // One in how many positions, as a round number people can hold on to.
        const oneIn = pAny > 0 ? Math.round(1 / pAny) : 0;

        // WHERE THE CODING SEQUENCE ENDS, in message coordinates, so each hit can be placed
        // on one side of the stop codon or the other. Read off the Translation annotation,
        // which is the span the track itself translates -- not re-derived here, because a
        // second answer to where the CDS ends is a second CDS.
        let cdsEndMsg = null;
        try {
            const tr = (track.annotations || []).filter((a) => a && a.type === 'Translation')[0];
            if (tr) {
                const a0 = Math.min(+tr.xi, +tr.xf), a1 = Math.max(+tr.xi, +tr.xf);
                if (isFinite(a0) && isFinite(a1)) {
                    // The 3' end of the CDS in track coordinates is the high end on a plus
                    // strand gene and the low end on a minus strand one; convert that one
                    // coordinate into the message frame the scan works in.
                    const trackEnd = minus ? a0 : a1;
                    cdsEndMsg = minus ? (L - (trackEnd - readLo)) : (trackEnd - readLo);
                }
            }
        } catch (e) { cdsEndMsg = null; }

        // THE DOWNSTREAM U/GU-RICH ELEMENT. Cleavage is 10 to 30 nt past the hexamer and the
        // element sits around and just past it, so the window is the 50 nt starting 10 nt
        // after the hexamer ends. Two readings, because they are two different things: how
        // U-rich the window is at all, and whether it carries an actual GU repeat.
        const dseAt = (s) => {
            const w0 = s + 6 + 10, w1 = Math.min(mrna.length, w0 + 50);
            if (w1 - w0 < 15) return null;                // not enough sequence to judge
            const w = mrna.slice(w0, w1);
            const t = (w.match(/T/g) || []).length / w.length;
            const gu = /(?:TG|GT){3,}|T{5,}/.test(w);
            return { u: t, gu: gu, n: w.length };
        };

        // SCAN. Overlapping hits are kept: TATAAATAAA is two hexamers and reporting one of
        // them would be choosing which, with nothing to choose on.
        const hits = [];
        const inSel = (s) => {
            const [a, b] = back(s, s + 6);
            return a >= lo && b <= hi;
        };
        for (let s = 0; s + 6 <= mrna.length; s++) {
            const h = mrna.slice(s, s + 6);
            if (shareOf[h] == null) continue;
            if (!inSel(s)) continue;                      // the tail is context, not results
            const d = dseAt(s);
            const [a, b] = back(s, s + 6);
            let where = 'position not placed against the coding sequence';
            if (cdsEndMsg != null) {
                where = (s >= cdsEndMsg) ? '3′ of the stop codon'
                    : 'inside the coding sequence';
            }
            hits.push({
                hex: h, s: s, a: a, b: b,
                share: shareOf[h],
                canonical: (h === 'AATAAA' || h === 'ATTAAA'),
                dse: d, where: where,
                utr: (cdsEndMsg != null && s >= cdsEndMsg)
            });
        }

        const span = hi - lo;
        const where0 = (track.name || 'track') + ' · ' + span.toLocaleString() + ' nt'
            + (minus ? ', minus strand (scanned on the message)' : '');
        const chance = oneIn
            ? ('At this sequence’s own base composition one of the ' + scanned.length
                + ' scanned hexamers falls about every ' + oneIn.toLocaleString() + ' nt by chance, '
                + 'so over ' + span.toLocaleString() + ' nt expect about '
                + (span / oneIn).toFixed(1) + ' with no biology involved.')
            : '';

        if (!hits.length) {
            result('No polyadenylation signal over ' + where0 + '. '
                + scanned.length + ' hexamer' + (scanned.length === 1 ? '' : 's') + ' scanned, '
                + 'covering about ' + Math.round(covered) + '% of real human sites'
                + (O.variants ? '' : ' — the variant forms were not scanned') + '. '
                + chance);
            return 0;
        }

        // MARK THEM. Real Annotation instances: the renderer calls draw() on an annotation
        // and the hit test calls inAnnotation(), so a bag of coordinates with the right field
        // names throws once per frame from the next repaint on.
        const Annotation = await exec('flexigraph/annotation.js');
        if (typeof Annotation !== 'function') {
            result(hits.length + ' polyadenylation signal' + (hits.length === 1 ? '' : 's')
                + ' found over ' + where0 + ', but the annotation class could not be loaded, '
                + 'so none of them were marked on the track.');
            return 0;
        }

        // ONE SET AT A TIME. Scanning the same stretch twice used to leave two copies of
        // every hit stacked on each other, each with its own label. The previous scan's
        // marks inside this range go first; marks outside it are somebody else's scan and
        // are left alone.
        try {
            track.annotations = (track.annotations || []).filter((a) => {
                try {
                    if (!a || a.type !== 'polyA') return true;
                    const x0 = Math.min(+a.xi, +a.xf), x1 = Math.max(+a.xi, +a.xf);
                    return !(x0 >= lo && x1 <= hi);
                } catch (e) { return true; }
            });
        } catch (e) { }

        try { graph.pushOntoHistory(); } catch (e) { }
        let drawn = 0;
        for (const h of hits) {
            try {
                const an = new Annotation('polyA', h.hex, h.a, h.b, track.strand);
                an.color = h.canonical ? '#7c3aed' : '#a78bfa';
                const d = h.dse;
                const dsay = !d ? 'the sequence after it was not long enough to look for the '
                    + 'downstream U/GU-rich element'
                    : (d.gu ? 'a GU repeat follows it'
                        : (d.u >= 0.5 ? 'the 50 nt after it are '
                            + Math.round(d.u * 100) + '% U'
                            : 'no U/GU-rich element follows it — the 50 nt after it are only '
                            + Math.round(d.u * 100) + '% U'));
                an.description = h.hex + ' polyadenylation signal, ' + h.where + '. '
                    + 'This form carries about ' + h.share + '% of real human sites, and '
                    + dsay + '. A hexamer match, not a measured cleavage site: no 3′ end '
                    + 'sequencing or site database was read.';
                an.comment = an.description;
                track.add(an);
                drawn++;
            } catch (e) { }
        }

        // LEAVE IT HIGHLIGHTED. Finding them and not showing them is half an answer, and the
        // highlight is the thing the menu entry promised.
        try { if (typeof track.highlightFeature === 'function') track.highlightFeature('annotations', 'polyA'); } catch (e) { }
        try { if (graph.wake) graph.wake(); } catch (e) { }

        // THE STRONGEST FIRST, and strongest means canonical hexamer, in the 3' UTR, with a
        // U/GU-rich element behind it. All three are sequence; none of them is evidence that
        // this site is used.
        const score = (h) => (h.canonical ? 4 : 0) + (h.utr ? 2 : 0)
            + (h.dse ? (h.dse.gu ? 2 : (h.dse.u >= 0.5 ? 1 : 0)) : 0);
        const ranked = hits.slice().sort((x, y) => (score(y) - score(x)) || (x.s - y.s));
        const best = ranked[0];
        const nCanon = hits.filter((h) => h.canonical).length;
        const nUtr = hits.filter((h) => h.utr).length;
        const nDse = hits.filter((h) => h.dse && (h.dse.gu || h.dse.u >= 0.5)).length;

        result(drawn + ' polyadenylation signal' + (drawn === 1 ? '' : 's') + ' marked on '
            + where0 + ': ' + nCanon + ' canonical (AATAAA or ATTAAA)'
            + (cdsEndMsg != null ? (', ' + nUtr + ' of them 3′ of the stop codon') : '')
            + ', ' + nDse + ' with a U/GU-rich element behind. '
            + 'Best: ' + best.hex + ' at ' + Math.min(best.a, best.b) + '. '
            + chance + ' Hexamer matches, not measured cleavage sites.');

        // The list, so the hits can be walked rather than hunted for on the canvas.
        const menu = [
            { label: 'Polyadenylation signals in ' + span.toLocaleString() + ' nt', header: true },
            {
                label: hits.length + ' hit' + (hits.length === 1 ? '' : 's') + ' · '
                    + scanned.length + ' hexamers scanned · about '
                    + Math.round(covered) + '% of real sites', header: true
            }
        ];
        for (const h of ranked) {
            const d = h.dse;
            const tag = d ? (d.gu ? 'GU repeat behind'
                : (d.u >= 0.5 ? Math.round(d.u * 100) + '% U behind' : 'no U-rich element'))
                : 'end of sequence';
            menu.push({
                label: h.hex + '   ' + Math.min(h.a, h.b) + '   ' + h.where + '  ·  ' + tag,
                move: () => { },
                click: () => {
                    try { graph.showSideMenu(null); } catch (e) { }
                    try {
                        const ax = track.grid || track.tgraph;
                        const x0 = Math.min(h.a, h.b), x1 = Math.max(h.a, h.b);
                        if (ax) graph.animateTo(ax.X(x0 - 120), ax.X(x1 + 120), ax.Y(-1.2), ax.Y(1.2));
                        if (graph.wake) graph.wake();
                    } catch (e) { }
                    result(h.hex + ' at ' + Math.min(h.a, h.b) + ', ' + h.where + '. '
                        + 'About ' + h.share + '% of real human signals take this form. ' + chance
                        + ' A hexamer match, not a measured cleavage site.');
                }
            });
        }
        menu.push({ label: 'Six bases turn up by chance, most often in the AT-rich part', header: true });
        menu.push({ label: 'of a message. Nothing here reads 3′ end sequencing.', header: true });
        try {
            if (graph.openMenuAtPointer) graph.openMenuAtPointer(menu, 'polyA');
            else graph.showSideMenu(menu);
        } catch (e) { }
        return drawn;
    })();
}
