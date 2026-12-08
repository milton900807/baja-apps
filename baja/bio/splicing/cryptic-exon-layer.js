function (graph, genegraph_panel_layout, presetTrack, opts) {
    // THE CRYPTIC EXON CANDIDATES, DRAWN ON THE TRACK THEY WERE FOUND IN.
    //   exec('baja/bio/splicing/cryptic-exon-layer.js', graph, genegraph_panel_layout [, track] [, opts])
    //
    // The finding is baja/bio/splicing/cryptic-exon-candidates.js and stays there: an
    // acceptor and a donor scored by the same BajaSplice model the sashimi arcs come from,
    // in the same intron, the right way round, far enough apart to be an exon. This module
    // only draws them, so there is one answer to where the candidates are and this cannot
    // drift from the one exon-plan-search.js already builds on.
    //
    // WHY A LAYER AND NOT A TABLE. A candidate's whole meaning is where it sits: which
    // intron, how far into it, what is around it. py/splicing/cryptic-exon-finder.py, the
    // older conservation-model finder, answers into a JSON modal, and a reader then has to
    // hold coordinates in their head to see that two candidates are in the same intron.
    //
    // FRAME IS ON THE LABEL because it is the one NMD-relevant fact available without
    // another model run. Length not a multiple of three and the included and skipped forms
    // cannot read in the same frame, so one of them carries a premature stop: that is what
    // makes a pseudo-exon worth an oligo. Which form carries it depends on the frame of the
    // transcript upstream and where the stop falls relative to the last junction, so the
    // label says the length class and not which form is broken.
    //
    // Nothing here says the spliceosome WILL use a candidate. It says the sequence supports
    // it, which is where an ASO design starts, not where it ends.
    return new Promise(async (resolve, reject) => {
        if (Array.isArray(presetTrack)) presetTrack = presetTrack.filter(Boolean)[0] || null;
        const o = opts || {};

        // Scored high enough to be worth a colour, rather than a gradient nobody can read
        // off a track. The cut is on the WEAKER end, which is what the finder scores by.
        const STRONG = (o.strong != null) ? +o.strong : 0.5;
        const COLOUR = { strong: '#d94f8a', weak: '#7a5c86' };

        const load = async (track) => {
            if (!track) return null;
            if (!track.sequence || !track.sequence.length) {
                graph.setError(' ' + (track.name || 'That track') + ' has no sequence, so there'
                    + ' is nothing to score for splice sites. ');
                return null;
            }

            graph.setMessage(' Scoring splice sites and pairing them… ');
            let cands = null;
            try {
                cands = await exec('baja/bio/splicing/cryptic-exon-candidates.js', track, {
                    // A profile already in hand is passed straight through rather than the
                    // model being asked again: the finder supports it, a caller that has just
                    // drawn the sashimi arcs has it, and it is what lets this be tested on a
                    // known profile instead of on whatever the model says today.
                    profile: o.profile || null,
                    min_site: o.min_site, min_len: o.min_len, max_len: o.max_len,
                    per_intron: o.per_intron, max_total: o.max_total
                });
            } catch (e) {
                graph.setError(' Could not score ' + (track.name || 'the track') + ': '
                    + (e && e.message ? e.message : e) + ' ');
                return null;
            }
            cands = Array.isArray(cands) ? cands : [];

            // NOTHING FOUND HAS MORE THAN ONE CAUSE and a bare "no candidates" sends
            // somebody to the model when the track has one exon and therefore no intron to
            // look in. The finder needs two annotated exons before an intron exists at all.
            if (!cands.length) {
                // exonsOfTrack is a global, and CALLED rather than tested for, which is the
                // idiom cryptic-exon-candidates.js itself uses: a track where the method
                // exists and returns nothing must reach the same answer as one without it.
                let exonCount = 0;
                try { exonCount = (exonsOfTrack(track) || []).length; } catch (e) { exonCount = 0; }
                if (exonCount < 2) {
                    graph.setMessage(' ' + (track.name || 'That track') + ' has '
                        + (exonCount ? 'one annotated exon' : 'no annotated exons')
                        + ', so it has no intron to look in. Load the transcript structure first. ');
                } else {
                    graph.setMessage(' No candidate cryptic exons in ' + (track.name || 'the track')
                        + ': its ' + (exonCount - 1) + ' intron(s) hold no acceptor and donor pair'
                        + ' that scores high enough and is the right distance apart. ');
                }
                // RESOLVED HERE TOO. Returning a non-null result without resolving left the
                // promise pending for ever, so a caller awaiting the layer on a track with no
                // intron simply never came back: the menu looked like it had done nothing and
                // the capability never printed its line. Every branch that ends the work
                // resolves, and the no-candidates branch is a result, not a failure.
                const none = { candidates: [], drawn: 0, strong: 0, track: track.name || null };
                resolve(none);
                return none;
            }

            // Annotation is not a global, and `new Annotation(...)` outside a try is how
            // repeat-track.js once drew nothing at all: the first one threw and the loop died.
            const Annotation = await exec('flexigraph/annotation.js');
            let drawn = 0, strong = 0;
            for (const c of cands) {
                const lo = Math.min(+c.xi, +c.xf), hi = Math.max(+c.xi, +c.xf);
                if (!isFinite(lo) || !isFinite(hi)) continue;
                const isStrong = +c.score >= STRONG;
                if (isStrong) strong++;
                const label = 'cryptic candidate ' + c.len + ' nt'
                    + (c.frame === 0 ? ', in frame' : ', frame-shifting (' + c.len + ' % 3 = ' + c.frame + ')')
                    + ' · intron ' + c.intron
                    + ' · acceptor ' + (+c.acceptorScore).toFixed(2)
                    + ', donor ' + (+c.donorScore).toFixed(2);
                const a = new Annotation('cryptic-exon', label, lo, hi);
                a.color = isStrong ? COLOUR.strong : COLOUR.weak;
                a.crypticScore = +c.score;
                a.crypticFrame = c.frame;
                a.crypticIntron = c.intron;
                try { track.add(a); drawn++; } catch (e) { }
            }

            try { graph.refresh ? graph.refresh() : graph.draw(); } catch (e) { }

            // The counts, because "12 candidates" and "12 candidates of which 2 score above
            // a half" are different findings and only the second one tells you where to look.
            graph.setMessage(' ' + drawn + ' candidate cryptic exon(s) on '
                + (track.name || 'the track') + ', ' + strong + ' scoring '
                + STRONG + ' or better on the weaker end'
                + (drawn - strong ? ', the rest below it' : '')
                + '. The model says the ends look like sites; it does not say the exon is spliced. ');

            resolve({ candidates: cands, drawn: drawn, strong: strong, track: track.name || null });
            return { candidates: cands, drawn: drawn };
        };

        if (presetTrack) {
            if ((await load(presetTrack)) == null) resolve(null);
            return;
        }

        // No track named: ask for one, the same way the repeat layer does.
        let selectedTrack = null;
        graph.clearMouseListeners('baja/manchester/menu/mouse-over-highlight.js');
        graph.setMouseMode('select-track');
        graph.selectOff();
        graph.setMessage(' Select a track to find cryptic exon candidates in… ');
        const menuList = [
            { label: 'Cryptic exon candidates', header: true },
            {
                label: 'Find them on this track',
                click: async () => { if ((await load(selectedTrack)) == null) resolve(null); }
            },
            {
                label: 'Cancel',
                click: () => {
                    try { graph.clearMouseListeners(); graph.setMouseMode('navigate'); } catch (e) { }
                    graph.setMessage(' ');
                    resolve(null);
                }
            }
        ];
        graph.addMouseMoveListener((x, y) => {
            const i = graph.getTrack(x, y);
            if (i >= 0) { graph.deselectAllTracks(); if (graph.track[i]) graph.track[i].showResizeBar = true; }
        });
        graph.addMouseDownListener(async (x, y) => {
            const i = graph.getTrack(x, y);
            if (i >= 0) selectedTrack = graph.track[i];
            if (selectedTrack) graph.showMenu(menuList, x, y);
        });
    });
}
