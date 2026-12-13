function (graph, genegraph_panel_layout) {

    // WHAT THE EDITOR CAN BE ASKED TO DO, DECLARED.
    //   const CAP = await exec('baja/manchester/menu/editor-capabilities.js', graph, layout);
    //   CAP.list        -> the catalogue, as plain JSON, for a model to choose from
    //   CAP.byName(n)   -> one entry, or null
    //   CAP.validate(step) -> { ok, capability, args, problem }
    //   CAP.preview(step)  -> one line saying what that step would actually do here
    //
    // This is the vocabulary the Ask box translates into, and the reason it is a HAND-WRITTEN
    // CATALOGUE rather than a reflection over the modules on disk. Every file under baja/ is
    // exec-able by path with arbitrary arguments; a model that could name a path and its
    // arguments would be a remote shell on someone's unsaved work, and no amount of checking
    // the sentence that produced it would change that. So the set of reachable operations is
    // enumerated here, each with the arguments it takes and the values those arguments may
    // hold, and anything outside this file is not reachable from the box at all.
    //
    // Each entry carries:
    //   name        the identifier a model returns
    //   summary     what it does, in the words someone would use asking for it
    //   params      { <arg>: { type, values?, required?, default?, about } }
    //               type is one of: enum, enum[], string, string[], number, boolean
    //   needs       what must be on the canvas: 'track' | 'selection' | 'variants' | 'compounds'
    //   destructive true when it deletes work. These never run without their own click.
    //   confirm     true when it is not destructive but should still be shown before it
    //               runs: a long wait, a paid call, something that replaces the view. A
    //               one-step plan with neither flag runs as soon as it is understood.
    //   opens       true when it opens a dialog rather than finishing by itself, so the
    //               preview can say so instead of implying the work is done
    //   run         (args) => the actual call. Arguments arrive already validated.
    //
    // ARGUMENTS ARE VALIDATED AGAINST params, NOT TRUSTED. validate() drops unknown keys,
    // checks every enum against its own list, coerces numbers, and refuses a step whose
    // required argument is missing rather than substituting a plausible one. The same specs
    // are sent to the model, so the thing it is told it may say and the thing that is
    // enforced here cannot drift apart.

    return (async () => {
        const server = () => { try { return window['env']['apiUrl']; } catch (e) { return ''; } };
        // ONE DESCRIPTION OF WHICH LAYERS A REQUEST MEANS, loaded once so the card that
        // previews a removal and the removal itself cannot answer differently. Previews are
        // synchronous, which is why it is awaited here rather than where it is used.
        let LM = null;
        try { LM = await exec('baja/bio/layer-match.js'); } catch (e) { LM = null; }

        // THE GENE A TRACK IS OF. A track is named for its gene and then for what was made
        // from it -- SPAG9, SPAG9_mRNA, SPAG9_mRNA_copy, MAPK8IP3** -- and Ensembl wants the
        // symbol alone. The suffixes this strips are the ones the editor itself adds; a name
        // it does not recognise is passed through untouched rather than guessed at, since a
        // wrong symbol looks up somebody else's gene and says nothing about this track.
        const geneOfTrack = (t) => {
            let n = ('' + ((t && t.name) || '')).trim();
            if (!n) return '';
            n = n.replace(/\*+$/, '');
            n = n.replace(/[_\-\s]*(copy|pathogenic)\d*$/i, '');
            n = n.replace(/[_\-\s]*(mrna|pre_?mrna|cds|exons?|transcript|protein|gene)$/i, '');
            // NOT a trailing number: the digits in SPAG9, MAPK8IP3 and NDUFA4 are part of
            // the symbol, and stripping them asked Ensembl about a gene called SPAG.
            // A copy's number is already gone with the word "copy" above it.
            return n.trim();
        };
        // THE TRACK THE MAP STARTS FROM, and where its exons fall in PROTEIN residues.
        //
        // The map is a protein map: Ensembl's homology alignments are protein alignments,
        // so a column is a residue and not a base. That is worth saying on the picture
        // rather than leaving someone to work out why a 6 kb transcript is 1,321 columns
        // wide. The exon boundaries still belong on it, because the question that follows
        // "where is this conserved" is almost always "which exon is that".
        //
        // RESIDUE k IS CODON k, so an exon that covers a run of codons covers a run of
        // residues. The walk is the one the editor draws the ORF from, so a boundary lands
        // where the user can see it rather than on an index into a string.
        const sourceOf = (t) => {
            if (!t) return null;
            const out = { track: '' + (t.name || 'the track') };
            try { if (t.transcriptID) out.transcript = '' + t.transcriptID; } catch (e) { }
            const pos = [], seen = {};
            try {
                const cdsi = (t.orf && Array.isArray(t.orf.cdsi)) ? t.orf.cdsi : [];
                for (const c of cdsi) {
                    if (!c || c.ci !== 0 || seen[c.codon_index]) continue;
                    const aa = '' + (c.aa || '');
                    if (!aa || /^stop$/i.test(aa)) break;
                    seen[c.codon_index] = 1;
                    pos.push(+c.index);
                }
            } catch (e) { }
            out.residues = pos.length || undefined;
            if (!pos.length) return out;

            let exons = [];
            try {
                const R = regionsNow(t);
                exons = (R && R.exons) ? (R.exons() || []) : [];
            } catch (e) { exons = []; }
            if (!exons.length) return out;

            // Which exon each codon sits in, then the runs of residues per exon. A codon
            // that straddles a junction belongs to the exon its FIRST base is in, which is
            // the one a reader would point at.
            const spans = exons.map((e, i) => ({
                n: i + 1, lo: Math.min(+e.xi, +e.xf), hi: Math.max(+e.xi, +e.xf)
            }));
            const runs = [];
            for (let r = 0; r < pos.length; r++) {
                const x = pos[r];
                let which = 0;
                for (const sp of spans) { if (x >= sp.lo && x <= sp.hi) { which = sp.n; break; } }
                if (!which) continue;
                const last = runs[runs.length - 1];
                if (last && last.n === which && last.end === r) last.end = r + 1;
                else runs.push({ n: which, start: r, end: r + 1 });
            }
            // 1-based and inclusive, to match everything else the map prints.
            out.exons = runs.map((x) => ({ n: x.n, start: x.start + 1, end: x.end }));

            // THE VARIANTS ON THE TRACK, CARRIED ONTO THE PROTEIN. A missense variant is a
            // statement about a residue, and the conservation map is drawn in residues, so
            // the two belong on the same picture: a variant that lands in a column where
            // every species agrees is a different proposition from one in a column where
            // none of them do, and that comparison is the whole reason to look.
            //
            // Only missense. A synonymous change alters no residue, a nonsense one ends
            // the protein rather than changing a residue in it, and an indel shifts
            // everything after it; drawing any of those as a point on a residue would say
            // something untrue about that residue. They are counted and named in the note
            // rather than dropped in silence.
            const AA = {
                TTT: 'F', TTC: 'F', TTA: 'L', TTG: 'L', CTT: 'L', CTC: 'L', CTA: 'L', CTG: 'L',
                ATT: 'I', ATC: 'I', ATA: 'I', ATG: 'M', GTT: 'V', GTC: 'V', GTA: 'V', GTG: 'V',
                TCT: 'S', TCC: 'S', TCA: 'S', TCG: 'S', CCT: 'P', CCC: 'P', CCA: 'P', CCG: 'P',
                ACT: 'T', ACC: 'T', ACA: 'T', ACG: 'T', GCT: 'A', GCC: 'A', GCA: 'A', GCG: 'A',
                TAT: 'Y', TAC: 'Y', TAA: '*', TAG: '*', CAT: 'H', CAC: 'H', CAA: 'Q', CAG: 'Q',
                AAT: 'N', AAC: 'N', AAA: 'K', AAG: 'K', GAT: 'D', GAC: 'D', GAA: 'E', GAG: 'E',
                TGT: 'C', TGC: 'C', TGA: '*', TGG: 'W', CGT: 'R', CGC: 'R', CGA: 'R', CGG: 'R',
                AGT: 'S', AGC: 'S', AGA: 'R', AGG: 'R', GGT: 'G', GGC: 'G', GGA: 'G', GGG: 'G'
            };
            try {
                const vs = (t.snpindels || []).filter(Boolean);
                const cdsi = (t.orf && Array.isArray(t.orf.cdsi)) ? t.orf.cdsi : [];
                const byIndex = {};
                for (const c of cdsi) { if (c) byIndex[Math.round(+c.index)] = c; }
                const hits = [], skipped = { synonymous: 0, nonsense: 0, outside: 0, indel: 0 };
                for (const v of vs) {
                    const ref = ('' + (v.reference || v.ref || '')).toUpperCase();
                    const alt = ('' + (v.alternate || v.alt || '')).toUpperCase();
                    if (ref.length !== 1 || alt.length !== 1) { skipped.indel++; continue; }
                    const c = byIndex[Math.round(+v.xi)];
                    if (!c) { skipped.outside++; continue; }
                    const ci = +c.ci, codon = ('' + (c.codon || '')).toUpperCase();
                    if (codon.length !== 3 || !(ci >= 0 && ci <= 2)) { skipped.outside++; continue; }
                    const wt = AA[codon], mu = AA[codon.slice(0, ci) + alt + codon.slice(ci + 1)];
                    if (!wt || !mu) { skipped.outside++; continue; }
                    if (wt === mu) { skipped.synonymous++; continue; }
                    if (mu === '*') { skipped.nonsense++; continue; }
                    hits.push({ residue: (+c.codon_index || 0) + 1, from: wt, to: mu,
                        label: wt + ((+c.codon_index || 0) + 1) + mu,
                        id: '' + (v.id || '') });
                }
                hits.sort((x, y) => x.residue - y.residue);
                if (hits.length) out.variants = hits;
                out.variants_skipped = skipped;
            } catch (e) { }
            return out;
        };

        // LOOKED UP ONCE PER GENE, by baja/bio/conservation-for.js. The homology call takes
        // the better part of a minute because Ensembl aligns each species when it is asked,
        // and three things want that same answer: the full-screen map, the trace on the
        // track, and one exon measured against the rest of the protein. The cache that
        // makes that one call used to live here, where only this file could reach it.
        const conservationFor = async (sym, species, kind, w) =>
            await exec('baja/bio/conservation-for.js', sym, species, kind, w);

        const paralogGene = (a) => {
            const said = ('' + ((a && a.gene) || '')).trim();
            // A PARAMETER'S DEFAULT ARRIVES AS ITS OWN PROSE. An optional param left unset
            // comes through as the sentence describing the default -- "taken from the
            // track's own name" -- and taking that as a symbol asked Ensembl for a gene by
            // that name. A symbol has no spaces, which is the cheap and reliable test.
            if (said && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(said)) return said;
            const t = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
            return t ? geneOfTrack(t) : '';
        };

        // WHICH TRACKS A REMOVAL ACTS ON: the one named, else the one that is selected or
        // the only one open, else EVERY open track that actually carries a matching layer.
        // Refusing with "say which track" when the editor can see exactly which tracks have
        // one is work handed back to the user for nothing.
        const removalTracks = (a) => {
            const m = '' + ((a && a.match) || '');
            if (a && a.track) { const t = matchTrack(a.track); return t ? [t] : []; }
            const one = oneTrack();
            if (one) return [one];
            if (!LM) return [];
            return tracks().filter((t) => Array.isArray(t.track_layers)
                && t.track_layers.length && LM.match(t.track_layers, m).length);
        };
        const tracks = () => (graph.track || []).filter(Boolean);
        const hasSel = (t) => {
            try { return t && t.markstart != null && t.markend != null && t.markend > t.markstart && t.markstart >= 0; }
            catch (e) { return false; }
        };
        const selTracks = () => tracks().filter(hasSel);
        const rangeOf = (t) => ({ start: Math.floor(t.markstart), end: Math.ceil(t.markend) });

        // WHICH EXONS A SWEEP MEANS. "visible", "all", "selected", or one named.
        const exonPick = (said) => {
            const w = ('' + (said == null ? '' : said)).toLowerCase().trim();
            if (!w) return 'visible';
            // A PARAMETER'S DEFAULT ARRIVES AS ITS OWN PROSE: an optional param left unset
            // comes through as the sentence describing the default, so "the exons visible on
            // the canvas" has to read as visible rather than as an exon called that.
            if (/\ball\b|every|whole|entire/.test(w)) return 'all';
            if (/\bselect/.test(w)) return 'selected';
            if (/visible|on screen|onscreen|in view|showing|canvas/.test(w)) return 'visible';
            return 'named';
        };

        const exonsOfTrack = (t) => {
            let ex = [];
            // An empty getExons() is not the same as a missing one, and branching on which
            // METHOD exists rather than on what it RETURNED is what made a five-exon track
            // report that it had none (acceptor-candidates.js hit this on STMN2).
            try { ex = (t.getExons && t.getExons()) || []; } catch (e) { ex = []; }
            if (!ex.length) {
                try {
                    ex = (t.annotations || []).filter((a) => a
                        && /^exon$/i.test('' + (a.type || '')));
                } catch (e) { ex = []; }
            }
            return ex.filter((a) => a && isFinite(+a.xi) && isFinite(+a.xf));
        };

        // VISIBLE MEANS ON THE CANVAS RIGHT NOW, tested rather than assumed. A track draws
        // base b at graph.X(t.tgraph.X(b)), so an exon is visible when that pixel span
        // overlaps the canvas. Taking the track's whole extent instead -- "it is open,
        // therefore it is visible" -- would sweep eighteen exons when two are on screen,
        // which is a minute of model time and the wrong answer to the question asked.
        const visibleExons = (t) => {
            const all = exonsOfTrack(t);
            let cw = 0;
            try { cw = (graph.canvas && graph.canvas.width) || 0; } catch (e) { cw = 0; }
            const g = t && t.tgraph;
            if (!cw || !g || typeof g.X !== 'function' || typeof graph.X !== 'function') return null;
            const px = (b) => { try { return graph.X(g.X(b)); } catch (e) { return NaN; } };
            const out = [];
            for (const a of all) {
                const p1 = px(Math.min(+a.xi, +a.xf)), p2 = px(Math.max(+a.xi, +a.xf));
                if (!isFinite(p1) || !isFinite(p2)) continue;
                if (Math.max(p1, p2) >= 0 && Math.min(p1, p2) <= cw) out.push(a);
            }
            return out;
        };

        // The exons a sweep runs over, and -- when there are none -- a sentence saying why
        // that names the choice the caller made rather than reporting an empty list.
        const exonsForSweep = (t, pick, said) => {
            const all = exonsOfTrack(t);
            const who = (t && t.name) || 'that track';
            if (!all.length) {
                return { list: [], why: who + ' has no exon annotations, so there is no acceptor to score.' };
            }
            if (pick === 'all') return { list: all, why: '' };
            if (pick === 'named') {
                const w = ('' + (said || '')).toLowerCase().trim();
                const byName = all.filter((a) => ('' + (a.name || '')).toLowerCase().indexOf(w) >= 0);
                if (byName.length) return { list: byName, why: '' };
                // "exon 16" means the sixteenth in transcript order, which is how the editor
                // numbers them everywhere else.
                const n = /(\d+)/.exec(w);
                if (n) {
                    const plus = +(t.strand != null ? t.strand : 1) >= 0;
                    const ordered = all.slice().sort((x, y) => plus
                        ? (Math.min(+x.xi, +x.xf) - Math.min(+y.xi, +y.xf))
                        : (Math.max(+y.xi, +y.xf) - Math.max(+x.xi, +x.xf)));
                    const one = ordered[+n[1] - 1];
                    if (one) return { list: [one], why: '' };
                    return { list: [], why: who + ' has ' + all.length + ' exons, so there is no exon ' + n[1] + '.' };
                }
                return { list: [], why: 'no exon of ' + who + ' matches \u201c' + said + '\u201d.' };
            }
            if (pick === 'selected') {
                if (!hasSel(t)) {
                    return { list: [], why: 'nothing is selected on ' + who
                        + ', so there are no selected exons to score. Select a stretch, or ask '
                        + 'for the visible exons.' };
                }
                const r = rangeOf(t);
                const lo = Math.min(r.start, r.end), hi = Math.max(r.start, r.end);
                const inSel = all.filter((a) => Math.max(+a.xi, +a.xf) >= lo && Math.min(+a.xi, +a.xf) <= hi);
                if (!inSel.length) {
                    return { list: [], why: 'the selection on ' + who + ' holds no exon.' };
                }
                return { list: inSel, why: '' };
            }
            const vis = visibleExons(t);
            if (vis === null) {
                // THE CANVAS COULD NOT BE ASKED, which is not the same as nothing being
                // visible. Falling through to every exon and saying so beats refusing a
                // question the user can see the answer to on their own screen.
                return { list: all, why: '' };
            }
            if (!vis.length) {
                return { list: [], why: 'no exon of ' + who + ' is on screen. Zoom out, or ask '
                    + 'for all of its exons.' };
            }
            return { list: vis, why: '' };
        };
        // The track a single-track operation runs on: the one carrying a selection, else the
        // one the user last selected, else the only one there is. Null when that is genuinely
        // ambiguous, which the preview then says rather than picking for them.
        const oneTrack = () => {
            const s = selTracks();
            if (s.length === 1) return s[0];
            if (s.length > 1) return null;
            if (graph.selectedTrack && tracks().indexOf(graph.selectedTrack) >= 0) return graph.selectedTrack;
            const all = tracks();
            return (all.length === 1) ? all[0] : null;
        };
        // THE TRACKS AN OPERATION ACROSS TRACKS ACTS ON. Named in the request, else the
        // selected ones, else every open track when there are exactly two -- which is the
        // case where "both tracks" can only mean one thing.
        // THE mRNA TRACKS, WITHOUT BEING NAMED ONE BY ONE. "the mRNA tracks" is how someone
        // refers to a group they can see, and naming five of them in a request is work the
        // editor should be doing. A track counts when it SAYS it is one -- a name ending in
        // _mRNA, or mRNA in the name -- or when it HAS NO INTRONS, which is what an mRNA is:
        // a spliced transcript. Either alone is enough, because a built transcript may carry
        // neither a tidy name nor annotations, and a name is evidence the user supplied
        // themselves.
        const mrnaTracks = () => {
            const out = [];
            for (const t of tracks()) {
                if (!t) continue;
                const nm = '' + (t.name || '');
                if (/(^|[_\-\s])m[\-_]?rna\b/i.test(nm) || /_mrna$/i.test(nm)) { out.push(t); continue; }
                const R = regionsNow(t);
                // Only when the regions are known: a track whose introns have not been
                // worked out is left out rather than guessed in, since including the wrong
                // track silently changes the answer.
                if (R && typeof R.introns === 'number' && R.introns === 0 && R.exons > 0) out.push(t);
            }
            return out;
        };
        const comparands = (a) => {
            const which = ('' + ((a && a.which) || '')).trim().toLowerCase();
            // "on all tracks" said outright, which is worth having as a value rather than
            // leaving to the fallback: it makes the request's own words visible on the card.
            if (which === 'all' || which === 'all_tracks') return tracks().slice();
            if (which === 'mrna' || which === 'mrna_tracks') {
                const m = mrnaTracks();
                if (m.length >= 2) return m;
                return m;        // one or none: the blocker says so rather than silently widening
            }
            const named = ('' + ((a && a.tracks) || '')).split(',').map((x) => x.trim()).filter(Boolean);
            if (named.length) {
                const out = [];
                for (const n of named) { const t = matchTrack(n); if (t && out.indexOf(t) < 0) out.push(t); }
                if (out.length >= 2) return out;
            }
            const sel = selTracks();
            if (sel.length >= 2) return sel;
            const all = tracks();
            if (all.length === 2) return all.slice();
            try { if (graph.selectedTracks && graph.selectedTracks.length >= 2) return graph.selectedTracks.slice(); } catch (e) { }
            // THREE OPEN TRACKS ARE NOT FEWER THAN TWO. This ended here, so "compare exon 6
            // on all tracks" with three open was refused for having no tracks to compare --
            // every one of them was sitting on screen. Two open was handled and more than
            // two was not, which is a rule nobody could have guessed from the outside.
            //
            // Widening is only silent if nobody is told: the card previews the comparison by
            // name ("compare exon 6 of DNM1, DNM3 and DNM3-208") before there is anything to
            // press, so what it will do is on screen, and a request that meant two of them
            // can say which two.
            if (all.length >= 2) return all.slice();
            return all.length === 1 ? all.slice() : [];
        };
        // WHICH IS BEING COPIED AND WHICH IS BEING EDITED. The two are not interchangeable
        // here, unlike a comparison: editing the wrong one of a pair produces a plan for a
        // transcript nobody asked about, which looks like an answer.
        const rescuePair = (a) => {
            // A pair chosen from the card's own buttons, which is how a request that named
            // neither gets answered without guessing.
            if (a && a.__pair && a.__pair.source && a.__pair.into) return a.__pair;
            const src = (a && a.source) ? matchTrack('' + a.source) : null;
            const into = (a && a.into) ? matchTrack('' + a.into) : null;
            if (src && into && src !== into) return { source: src, into: into };
            const rest = tracks().filter((t) => t !== src && t !== into);
            if (src && !into && rest.length === 1) return { source: src, into: rest[0] };
            if (into && !src && rest.length === 1) return { source: rest[0], into: into };
            const sel = selTracks();
            if (!src && !into && sel.length === 2) return { source: sel[0], into: sel[1] };
            const all = tracks();
            if (!src && !into && all.length === 2) return { source: all[0], into: all[1] };
            return null;
        };
        const oneSelTrack = () => {
            const s = selTracks();
            return (s.length === 1) ? s[0] : null;
        };

        // One track from a name the user typed. Exact first, then a unique prefix, then a
        // unique substring: "DNM3" should find DNM3-201 without also claiming DNM3OS-201,
        // and two matches is not a match, because framing the wrong track looks like the
        // editor ignoring the request.
        // A TRACK IS ALSO WHERE IT IS ON THE CANVAS. "compare peptides between track 1 and
        // 3" is how someone with four transcripts open says which two they mean: the names
        // are long, similar, and often differ by a suffix nobody wants to type. By name
        // alone that request matched nothing, fell through to "all the open tracks", and
        // compared four.
        //
        // Position is tried only when the whole string IS a position, so a track named
        // "T7" or "1" is still found by its name: an exact name match is taken first, and a
        // string like "DNM1" never counts as a position.
        const ORDINALS = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5,
            sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
        const trackAtPosition = (want) => {
            const all = tracks();
            if (!all.length) return null;
            const w = ('' + want).trim().toLowerCase()
                .replace(/^the\s+/, '').replace(/\s+(track|one)$/, '').trim();
            let n = null;
            const digits = w.match(/^(?:track|trk|t)?\s*#?\s*(\d{1,2})(?:st|nd|rd|th)?$/);
            if (digits) n = +digits[1];
            else if (ORDINALS[w]) n = ORDINALS[w];
            else if (w === 'last') n = all.length;
            // Out of range is NOT the nearest track: "track 5" with three open is a request
            // about a track that is not there, and answering it with the third one would be
            // the editor quietly doing something else.
            if (!n || n < 1 || n > all.length) return null;
            return all[n - 1];
        };
        const matchTrack = (name) => {
            const want = ('' + (name || '')).trim().toLowerCase();
            if (!want) return null;
            const all = tracks();
            const nm = (t) => ('' + (t.name || '')).toLowerCase();
            const exact = all.filter((t) => nm(t) === want);
            if (exact.length === 1) return exact[0];
            const byPos = trackAtPosition(want);
            if (byPos) return byPos;
            const pre = all.filter((t) => nm(t).indexOf(want) === 0);
            if (pre.length === 1) return pre[0];
            const sub = all.filter((t) => nm(t).indexOf(want) >= 0);
            return (sub.length === 1) ? sub[0] : null;
        };

        // The named regions of a transcript (UTRs, CDS, exons, introns), cached per track
        // because resolving them walks the annotation list.
        const __regions = new Map();
        const regionsOf = async (t) => {
            if (!t) return null;
            if (__regions.has(t)) return __regions.get(t);
            let R = null;
            try { R = await exec('baja/bio/track-regions.js', t); } catch (e) { R = null; }
            __regions.set(t, R);
            return R;
        };
        // Resolved synchronously once the module has been loaded for that track, so preview()
        // and argBlocker() can use it without becoming async.
        const regionsNow = (t) => (t ? (__regions.get(t) || null) : null);

        // ONE GO PER TRACK, NOT A REFUSAL. An operation that runs on one track and was given
        // no track name used to stop at "more than one track is open: name the one you mean".
        // Now it can offer the tracks it actually fits instead: choices(a) returns one entry per
        // such track, each carrying the track OBJECT in __track (two tracks can share a name),
        // and the Ask card shows a Go button for each. __track never comes from the model --
        // validate() drops any key that is not a declared parameter -- only from a choice.
        const pickTrack = (a) => (a && a.__track) || (a && a.track ? matchTrack(a.track) : oneTrack());

        // THE POSITION MAY BE A TRACK. "goto dnm3_3utr" names a track, and the planner read
        // it as a track plus a region -- the 3' UTR of DNM3_3utr -- which is a thing that
        // track cannot have: it IS the 3' UTR, cut out as its own track, so it carries no
        // coding region and therefore no UTRs. The answer came back as "cannot run", which
        // is true of the reading and useless as an answer to the sentence.
        //
        // Matching ignores case and punctuation, because a name is typed the way it is
        // said: dnm3 3utr, DNM3_3UTR and dnm3-3utr are one track. An exact name wins
        // outright; a partial one only counts when it fits exactly one track, since going
        // to the wrong track is worse than asking which.
        const __norm = (x) => ('' + (x == null ? '' : x)).toLowerCase().replace(/[^a-z0-9]+/g, '');
        const trackNamed = (text) => {
            const q = __norm(text);
            if (q.length < 3) return null;
            const all = tracks();
            const exact = all.filter((t) => __norm(t && t.name) === q);
            if (exact.length === 1) return exact[0];
            if (exact.length > 1) return null;
            const part = all.filter((t) => __norm(t && t.name).indexOf(q) >= 0);
            return (part.length === 1) ? part[0] : null;
        };

        // A TRACK THAT IS ALREADY THE REGION BEING ASKED FOR. DNM3_3utr has no annotated
        // CDS, so resolving "the 3' UTR" on it fails -- but its name says that is what the
        // whole track is, which is a better answer than a refusal.
        const trackIsRegion = (t, region) => {
            const n = __norm(t && t.name);
            if (!n) return false;
            if (region === 'three_prime_utr') return /3utr|threeprimeutr/.test(n);
            if (region === 'five_prime_utr') return /5utr|fiveprimeutr/.test(n);
            if (region === 'cds') return /(^|[^a-z])cds$/.test(n) || /_cds/.test(n);
            return false;
        };
        // SEVERAL TRACKS BY NAME, for an operation asked of more than one at once ("cut the
        // 3' UTR from DNM3 and DNM1"). A name that matches nothing is left out rather than
        // failing the whole step: the run reports it, and cutting one of two tracks is a
        // better outcome than cutting neither.
        const __regionTracks = (a) => {
            const want = (a && Array.isArray(a.tracks)) ? a.tracks : [];
            if (want.length) {
                const out = [];
                for (const nm of want) {
                    const t = matchTrack(nm);
                    if (t && out.indexOf(t) < 0) out.push(t);
                }
                return out;
            }
            const one = (a && a.__track) || oneSelTrack() || oneTrack();
            return one ? [one] : [];
        };
        // The track a MODEL runs on: the one chosen or named, else the selected one, else the
        // only one open. Same rule as pickTrack with the selection preferred, which is what a
        // model wants -- you select a transcript and run a model on it.
        const pickModelTrack = (a) => (a && a.__track)
            || (a && a.track ? matchTrack(a.track) : (oneSelTrack() || oneTrack()));
        // THE SHELF OF MODELS, as the answer when one of them cannot be placed. A request
        // that named a model and could not be run is still a request for that model: the
        // shelf lists every model with the track to run it on, which is a way forward where
        // "say which track" is a dead end with a Cancel button.
        const openModelShelf = () => {
            try { graph.showSideMenu(null); } catch (e) { }
            return exec('baja/ml/models-library.js', graph, genegraph_panel_layout, scopeTracks());
        };
        const MODEL_SHELF = { label: 'Open the models', run: () => openModelShelf() };

        // AN UNSET OPTIONAL PARAM ARRIVES AS THE PROSE OF ITS DEFAULT, not as the value: a
        // tour with no time given hands this the whole sentence the default was written in.
        // So both of these read what they need out of whatever they are given and fall back
        // to the sensible thing, rather than trusting the argument to be a number or a word.
        // A plain "intron" wins; anything naming BOTH is the default's own prose describing
        // the choice ('what to step through: "exons" or "introns"'), which is not a choice.
        const tourKind = (a) => {
            const v = ('' + ((a && a.region) || '')).toLowerCase();
            return (/intron/.test(v) && !/exon/.test(v)) ? 'intron' : 'exon';
        };
        const tourSeconds = (a) => {
            const m = ('' + ((a && a.seconds) != null ? a.seconds : '')).match(/\d+(?:\.\d+)?/);
            const n = m ? parseFloat(m[0]) : NaN;
            // A tour that flickers past is not a tour, and one that holds for a minute an
            // exon is a hang with a progress bar.
            return (isFinite(n) && n > 0) ? Math.min(60, Math.max(0.2, n)) : 3;
        };
        // The track a compound operation runs on: the one named or chosen, else the selected
        // one IF it carries compounds, else the first that does. A report on -- or a screen of
        // -- an empty track is not what was asked for, even when that track is the selected one.
        // ALREADY SCREENED -- AND THAT DEPENDS ON WHICH SCREEN. A full-strand run records
        // offtarget / _offtarget; a SEED run records mi_targets_transient_. Counting the
        // full-strand field for a seed screen calls every compound unscreened and offers to
        // rerun all of them, so the predicate follows the method. The two run tools apply the
        // same split when they filter, so the count here and the work there agree.
        const otScreened = (o, method) => (method === 'seed')
            ? !!(o && o.mi_targets_transient_ != null)
            : !!(o && (o.offtargetsRun || o.offtarget != null || o._offtarget != null));
        // WHICH COMPOUNDS THE REPORT COVERS. The selection when there is one, across the
        // canvas, because a selection is rarely confined to one track; otherwise the track's
        // own compounds. compound-editor.js offers the same two, so the box and the menu
        // report on the same sets.
        const reportSet = (a) => {
            const want = (a && a.scope) || '';
            const sel = Array.from(selectedCompoundSet());
            if (want === 'selected' || (!want && sel.length)) {
                return { list: sel, where: ' (the selection)' };
            }
            const t = compoundTrack(a);
            const list = t ? (t.oligos || []).filter(Boolean) : [];
            return { list: list, where: t ? (' on ' + (t.name || 'the track')) : '' };
        };

        const screenPool = (a) => {
            const t = compoundTrack(a);
            if (!t) return { t: null, list: [] };
            let list = (t.oligos || []).filter(Boolean);
            const sc = (a && a.scope) || 'all';
            const method = (a && a.method) || 'full';
            if (sc === 'selected') list = list.filter((o) => o.selected || o.highlight__);
            else if (sc === 'unscreened') list = list.filter((o) => !otScreened(o, method));
            return { t: t, list: list };
        };

        const compoundTrack = (a) => (a && a.__track)
            || (a && a.track ? matchTrack(a.track) : null)
            || ((oneTrack() && (oneTrack().oligos || []).length) ? oneTrack() : null)
            || tracks().find((x) => (x.oligos || []).length) || null;
        const choicesOver = (a, fits) => {
            if (!a || a.__track || a.track) return [];
            return tracks().map((t) => {
                let r = null;
                try { r = fits(t); } catch (e) { r = null; }
                return (r && !r.error) ? { track: t, label: (t.name || '(unnamed track)'), detail: r.detail || '',
                    args: Object.assign({}, a, { __track: t }) } : null;
            }).filter(Boolean);
        };

        // FRAME ONE BASE CLOSE ENOUGH TO READ THE SEQUENCE. The track draws its letters only
        // above ~30 screen px per base (screencell in track-flexi.js), so the window is sized
        // from the canvas width to land well above that, centred on the base, with the track
        // about 100 px tall. Same arithmetic as load-clinical-compound.js, which was tuned on
        // the real canvas. zoomRect() returns immediately while another animation runs, so wait
        // for the graph to go idle first.
        const frameBase = (t, pos) => frameRange(t, pos, pos + 1);
        // A stretch [lo, hi): shown whole, but never wider than it has to be -- anything shorter
        // than a screenful of readable bases is framed at letter resolution, centred.
        const frameRange = async (t, lo, hi) => {
            const g = t && t.tgraph;
            if (!g || typeof g.X !== 'function' || !graph.zoomRect) return;
            const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
            for (let i = 0; graph.animating && i < 60; i++) await sleep(60);
            let cw = 1200, ch = 800;
            try { cw = (graph.canvas && graph.canvas.width) || cw; ch = (graph.canvas && graph.canvas.height) || ch; } catch (e) { }
            const PX_PER_BASE = 44;
            const L = Math.max(1, Math.abs(hi - lo));
            const half = Math.max(Math.max(6, Math.floor(cw / PX_PER_BASE)), L * 1.15) / 2;
            const mid = (Math.min(lo, hi) + Math.max(lo, hi)) / 2;
            const x0 = g.X(mid - half), x1 = g.X(mid + half);
            let ymin, ymax;
            try {
                const top = g.Y(typeof g.getymax === 'function' ? g.getymax() : (g.yi + (g.height || 0)));
                const bot = g.Y(typeof g.getymin === 'function' ? g.getymin() : g.yi);
                if (isFinite(top) && isFinite(bot) && Math.abs(top - bot) > 0) {
                    const cy = (top + bot) / 2;
                    const ySpan = Math.max(1.0001, Math.abs(top - bot) * (ch / 100));
                    ymin = cy - ySpan / 2; ymax = cy + ySpan / 2;
                }
            } catch (e) { }
            if (ymin == null) { const yb = g.yi + (g.height || 0); ymin = yb - 0.51; ymax = yb + 0.51; }
            if (isFinite(x0) && isFinite(x1)) await graph.zoomRect(Math.min(x0, x1), Math.max(x0, x1), ymin, ymax, 400);
        };

        // Resolved up front for every open track. preview() and argBlocker() are synchronous
        // -- they run while a plan is being drawn -- so a cache filled only by run() would
        // mean the first plan never checks the region and "exon 14 of 11" is discovered after
        // the button rather than before it.
        for (const t of tracks()) { try { await regionsOf(t); } catch (e) { } }

        // The tracks a shelf should load onto: the ones carrying a selection when any do,
        // otherwise every open track. A shelf opened with no tracks asks the user to click
        // one, which is the right behaviour and not worth pre-empting.
        const scopeTracks = () => (selTracks().length ? selTracks() : tracks());

        // WHAT THE USER MEANS BY "SELECTED" -- and there are two stores, which is why this
        // exists rather than reading one of them.
        //
        //   graph.__lassoSelection   what the selection window holds, and what the toolbar's
        //                            Selection badge counts: a lasso, a shift-click, a pick
        //                            off a track. Entries are {kind, ref, track}.
        //   graph.selectedCompounds  what setSelectedCompounds holds, which is what the
        //                            compound filters here write to.
        //
        // The two are separate in the editor and neither is wrong, so a request to act on
        // "the selected compounds" takes the union: whatever the person is looking at as
        // selected, by either route, is what they mean.
        const lassoOf = (kind) => (graph.__lassoSelection || []).filter((s) => s && s.kind === kind && s.ref);
        const selectedCompoundSet = () => {
            const out = new Set();
            for (const s of lassoOf('oligo')) out.add(s.ref);
            for (const s of (graph.selectedCompounds || [])) { if (s && s.o) out.add(s.o); }
            return out;
        };
        const SEL_KINDS = {
            compounds: { kind: 'oligo', noun: 'compound', arr: 'oligos' },
            variants: { kind: 'snp', noun: 'variant', arr: 'snpindels' },
            annotations: { kind: 'ann', noun: 'annotation', arr: 'annotations' },
            primers: { kind: 'amplicon', noun: 'primer or probe', arr: null }
        };
        const selCountOf = (what) => {
            if (what === 'compounds') return selectedCompoundSet().size;
            const k = SEL_KINDS[what];
            return k ? lassoOf(k.kind).length : 0;
        };

        const LAYER_SETS = await (async () => { try { return await exec('baja/data/layer-sets.js'); } catch (e) { return {}; } })();
        const LAYER_KEYS = Object.keys(LAYER_SETS || {});

        // The two engines the selection verbs are built on, loaded once.
        const VS = await exec('baja/data/variant-search.js', graph, { engineOnly: true });
        const F = await exec('baja/bio/compound-filter.js');
        // THE EXPORT SCOPE, resolved by the same module the exporter itself uses, so the
        // count previewed in the box and the rows written to the file cannot disagree.
        const XS = await exec('baja/bio/compound-export-scope.js');
        const __exportScope = (a) => XS.resolve(graph, a || {});
        const __exportRows = (a) => __exportScope(a).rows;
        const __exportTracks = (a) => __exportScope(a).tracks || [];
        const __exportUsesSelection = (a) => __exportScope(a).usesSelection;
        // Named places on the canvas, saved in localStorage. Created once; list() re-reads the
        // store on every call, so preview() and choices() see bookmarks made since.
        const BM = await exec('baja/lib/bookmarks.js', graph, genegraph_panel_layout);

        const vrows = () => {
            const out = [];
            for (const t of tracks()) for (const v of (t.snpindels || [])) out.push({ t: t, v: v, rec: VS.recordOf(v) });
            return out;
        };
        const crows = () => {
            const out = [];
            for (const t of tracks()) for (const o of (t.oligos || [])) out.push({ t: t, o: o });
            return out;
        };
        // THE COPIES OF A NAMED CHANGE THAT ARE ALREADY ON A TRACK.
        //
        // Scoped to the track the request names, when it names one: "is R237W already on DNM1"
        // is a question about DNM1, and answering it with a copy on another track would send
        // somebody somewhere they did not ask about. With no track named, every open track is
        // searched, because that is the question "is this already here" means with none.
        //
        // The matching is VS.findPlaced, which sees through notation -- R237W and p.Arg237Trp are
        // one change -- because what is on the track was written by whatever put it there and
        // almost never in the words somebody now types.
        const placedAlready = (a) => {
            const desc = ('' + ((a && a.description) || '')).trim();
            if (!desc) return [];
            const t = pickTrack(a);
            const list = t ? [t] : tracks();
            try { return VS.findPlaced(list, desc); } catch (e) { return []; }
        };

        // EVERY OBJECT ON THE CANVAS AS ONE LIST of { kind, track, lo, hi, label, detail, hay, ref }
        // for zoom_to_objects. Variants are searched through VS.recordOf, the same record the
        // variant search reads, so "pathogenic" finds them by clinical significance rather
        // than only by name. Every word of the query must appear somewhere in hay.
        const objectHits = (a) => {
            const words = ('' + ((a && a.query) || '')).toLowerCase().split(/\s+/).filter(Boolean);
            if (!words.length) return [];
            const kind = (a && a.kind) || 'any';
            const want = (k) => kind === 'any' || kind === k;
            const num = (x) => (Number.isFinite(+x) ? +x : null);
            // Collected first, matched after: WHOLE WORDS when that finds anything, so
            // "pathogenic" is not also "conflicting interpretations of pathogenicity";
            // substrings only when whole words find nothing, so "patho" still works.
            const all = [];
            const add = (o) => { if (o.lo != null && o.hi != null) all.push(o); };
            for (const t of tracks()) {
                const tn = t.name || 'track';
                if (want('tracks')) add({ kind: 'track', track: t, lo: num(t.xi), hi: num(t.xf), label: tn,
                    detail: 'the whole track', hay: [tn, t.geneID, t.description, t.track_type].filter(Boolean).join(' ') });
                if (want('variants')) for (const v of (t.snpindels || [])) {
                    if (!v) continue;
                    let rec = null; try { rec = VS.recordOf(v); } catch (e) { rec = null; }
                    const x = num(v.xi); if (x == null) continue;
                    const len = Math.max(1, ('' + (v.reference || '')).length);
                    const sig = rec && rec.clinsig ? rec.clinsig.replace(/_/g, ' ') : '';
                    add({ kind: 'variant', ref: v, track: t, lo: x, hi: x + len,
                        label: 'Variant ' + ((rec && rec.name) || v.name || v.id || ((v.reference || '') + '>' + (v.alternate || ''))),
                        detail: [tn, rec && rec.change, sig, rec && rec.condition].filter(Boolean).join(' \u00b7 '),
                        hay: ['variant snp', rec ? rec.all : (v.name || ''), tn].join(' ') });
                }
                if (want('compounds')) for (const o of (t.oligos || [])) {
                    if (!o) continue;
                    add({ kind: 'compound', ref: o, track: t, lo: num(o.xi), hi: num(o.xf != null ? o.xf : o.xi),
                        label: (o.type ? ('' + o.type).toUpperCase() + ' ' : 'Compound ') + (o.name || o.id || ''),
                        detail: tn + (o.synthesisSequence ? ' \u00b7 ' + o.synthesisSequence : ''),
                        hay: ['compound oligo', o.name, o.id, o.type, o.synthesisSequence, tn].filter(Boolean).join(' ') });
                }
                if (want('annotations')) for (const n of (t.annotations || [])) {
                    if (!n) continue;
                    const lo = num(Math.min(n.xi, n.xf != null ? n.xf : n.xi)), hi = num(Math.max(n.xi, n.xf != null ? n.xf : n.xi));
                    add({ kind: 'annotation', ref: n, track: t, lo: lo, hi: hi,
                        label: (n.type ? n.type + ' ' : '') + (n.name || ''),
                        detail: tn + (n.description ? ' \u00b7 ' + n.description : ''),
                        hay: ['annotation', n.name, n.type, n.description, tn].filter(Boolean).join(' ') });
                }
            }
            const toks = (o) => o.__toks || (o.__toks = new Set(o.hay.toLowerCase().split(/[^a-z0-9.*>+-]+/).filter(Boolean)));
            let out = all.filter((o) => words.every((w) => toks(o).has(w)));
            if (!out.length) out = all.filter((o) => { const h = o.hay.toLowerCase(); return words.every((w) => h.indexOf(w) >= 0); });
            return out;
        };
        const selectVariants = (rows) => {
            const all = vrows();
            for (const r of all) { try { r.v.deselect(); } catch (e) { } }
            for (const r of (rows || [])) { try { r.v.select(); } catch (e) { } }
            try { if (graph.wake) graph.wake(); } catch (e) { }
        };
        const vhits = (query) => {
            const all = vrows();
            const q = VS.compileQuery(query);
            return q ? all.filter((r) => q(r.rec)) : all;     // no terms means all of them
        };
        const chits = (spec) => F.match(crows(), spec || {});
        // An off-target filter cannot judge a compound the screen was never run on, so it
        // leaves those out of BOTH sides of the answer. Said here, because "0 matches" and
        // "0 matches, and 38 of the 52 have never been screened" look identical on screen
        // and mean completely different things.
        const USES_OFFTARGET = ['offtarget_min', 'offtarget_max', 'offtarget_genes_min', 'offtarget_genes_max'];
        const offtargetNote = (a) => {
            if (!USES_OFFTARGET.some((k) => a && a[k] != null)) return '';
            const n = F.unscreened(crows());
            return n ? (' (' + n + ' never screened, so not counted either way)') : '';
        };
        const result = (m) => { try { (graph.setResultMessage || graph.setMessage).call(graph, ' ' + m + ' '); } catch (e) { } };

        // Significance words as ClinVar writes them, which is what load-variants.js matches
        // against. "likely_pathogenic" is deliberately absent: ClinVar's own string for it
        // CONTAINS "pathogenic", so `any: ['pathogenic']` already covers both, and offering
        // the narrower word would imply a distinction this filter cannot make.
        const CLINSIG = ['pathogenic', 'benign', 'uncertain', 'conflicting'];

        const LIST = [
            // ---------------------------------------------------------------- loading ------
            {
                name: 'load_variants',
                summary: 'Fetch a SET of variants from a variant database (ClinVar, dbSNP, gnomAD '
                    + 'or COSMIC) and put them on the track. Runs over the selected sequence on '
                    + 'each track that has one, and over the whole track where there is no '
                    + 'selection. Filters narrow what actually lands: variant class, ClinVar '
                    + 'significance, and disease name. IT CANNOT FETCH ONE NAMED VARIANT: a '
                    + 'request naming a single variant goes to add_variant_from_description, '
                    + 'which resolves it and places it on the loaded tracks.',
                needs: 'track',
                params: {
                    db: {
                        type: 'enum', values: ['clinvar', 'dbsnp', 'gnomad', 'cosmic'], required: true,
                        about: 'which database. clinvar for clinical significance, dbsnp for reference '
                            + 'rsIDs, gnomad for population frequency, cosmic for somatic cancer mutations'
                    },
                    types: {
                        type: 'enum[]', values: ['snp', 'ins', 'del'],
                        about: 'variant classes to keep. snp is a single-base substitution; ins and del '
                            + 'are the indels. Omit for every class. "snps and indels" is all three'
                    },
                    clinsig_any: {
                        type: 'enum[]', values: CLINSIG,
                        about: 'keep only variants whose ClinVar significance contains one of these. '
                            + 'ClinVar only; the other databases carry no clinical assertion'
                    },
                    clinsig_not: {
                        type: 'enum[]', values: CLINSIG,
                        about: 'and exclude any containing one of these. For "pathogenic" use '
                            + 'clinsig_any ["pathogenic"] with clinsig_not ["conflicting"], because '
                            + "ClinVar's conflicting-interpretation string contains the word pathogenic"
                    },
                    conditions: {
                        type: 'string[]',
                        about: 'keep only variants filed against a disease whose name matches one of '
                            + 'these, e.g. ["Rett syndrome"]. ClinVar only'
                    }
                },
                run: (a) => {
                    const f = {};
                    if (a.types && a.types.length) f.types = a.types;
                    if ((a.clinsig_any && a.clinsig_any.length) || (a.clinsig_not && a.clinsig_not.length)) {
                        f.clinsig = {};
                        if (a.clinsig_any && a.clinsig_any.length) f.clinsig.any = a.clinsig_any;
                        if (a.clinsig_not && a.clinsig_not.length) f.clinsig.not = a.clinsig_not;
                    }
                    if (a.conditions && a.conditions.length) f.conditions = a.conditions;
                    const bits = [];
                    if (f.types) bits.push(f.types.join('/'));
                    if (f.clinsig && f.clinsig.any) bits.push(f.clinsig.any.join('/'));
                    if (f.conditions) bits.push(f.conditions.join(', '));
                    if (bits.length) f.label = bits.join(' ');
                    const DBL = { clinvar: 'ClinVar', dbsnp: 'dbSNP', gnomad: 'gnomAD', cosmic: 'COSMIC' };
                    // The tracks with a selection when there are any, else every track: the
                    // same scope the Data menu uses, and load-variants honors each track's own
                    // selected range within it.
                    const list = selTracks().length ? selTracks() : tracks();
                    return exec('baja/data/load-variants.js', server(), graph, genegraph_panel_layout,
                        a.db, DBL[a.db] || a.db, true, list, Object.keys(f).length ? f : null);
                },
                preview: (a) => {
                    const list = selTracks().length ? selTracks() : tracks();
                    const where = selTracks().length
                        ? ('the selected sequence on ' + list.map((t) => t.name || 'a track').join(', '))
                        : ('the whole of ' + list.map((t) => t.name || 'a track').join(', '));
                    return 'load ' + (a.db || '?') + ' variants over ' + where;
                }
            },
            {
                name: 'load_layer_set',
                summary: 'Put a prepared interval layer on the track: published miRNA target sites, '
                    + 'known ASO and siRNA sequences, or oligo patent claim sets. Covers the whole '
                    + 'transcript, not just the selection.',
                needs: 'track',
                params: {
                    set: {
                        type: 'enum', values: LAYER_KEYS, required: true,
                        about: 'which prepared set: ' + LAYER_KEYS.join(', ')
                    }
                },
                run: async (a) => {
                    const t = oneTrack();
                    if (!t) { result('Which track? Click one first.'); return; }
                    const cfg = (LAYER_SETS || {})[a.set];
                    if (!cfg) { result('No such layer set: ' + a.set); return; }
                    return exec('baja/data/bed-hits.js', graph, genegraph_panel_layout, cfg, t);
                },
                preview: (a) => {
                    const t = oneTrack();
                    return 'put the ' + a.set + ' layer on ' + (t ? (t.name || 'the track') : 'a track you pick');
                }
            },

            {
                name: 'load_by_name',
                summary: 'Put a GENE or a SAVED FILE on the canvas by name. Use this whenever the '
                    + 'request is "load X", "open X", "pull up X" or "bring in X" and X is a gene '
                    + 'symbol, an Ensembl id, or a file the person has saved. A bare name is '
                    + 'ambiguous, and the editor asks which it is rather than guessing, so passing '
                    + 'the name alone is the normal thing to do.',
                opens: true,
                params: {
                    name: {
                        type: 'string', required: true,
                        about: 'the gene symbol, Ensembl id or file name, exactly as the person '
                            + 'wrote it. Do not expand it, correct its spelling or add a species'
                    },
                    kind: {
                        type: 'enum', values: ['gene', 'file'],
                        about: 'only when the request SAYS which it is ("load the gene DNM1", '
                            + '"open my file DNM3-design"). Omit it otherwise and the editor asks'
                    }
                },
                run: (a) => exec('baja/manchester/menu/load-by-name.js', graph, genegraph_panel_layout, a),
                preview: (a) => {
                    if (a.kind === 'gene') return 'look up the gene ' + a.name + ' and pick a transcript';
                    if (a.kind === 'file') return 'find a saved file called “' + a.name + '”';
                    return 'load “' + a.name + '” — asks whether that is a gene or a file';
                }
            },

            {
                // THE ANSWER FOR THIS REGION, WHERE THE REGION IS. The full-screen map
                // answers "where is this gene conserved" for the whole protein; with a
                // stretch selected the question is narrower, and so is the useful answer:
                // how conserved is THIS, against the rest of the same protein, drawn on the
                // bases rather than in a window with its own axis to line up by eye.
                name: 'draw_conservation',
                summary: 'DRAW CONSERVATION ON THE TRACK ITSELF, as a trace along the coding '
                    + 'sequence: one bar per codon, full height where every species has the '
                    + 'same residue. WHEN A STRETCH OF SEQUENCE IS SELECTED it also reports '
                    + 'how conserved that stretch is against the rest of the same protein, '
                    + 'which is the only way a percentage means anything. This is the answer '
                    + 'to "show the conservation of this region", "how conserved is this '
                    + 'bit", "draw conservation on the track", "is this stretch conserved". '
                    + 'Use conservation_map instead for the full-screen picture of every '
                    + 'species side by side; this one puts the numbers on the canvas.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'the track to draw on, by name as canvas_now gives it. Omit it '
                            + 'when there is only one track or one is selected'
                    },
                    gene: {
                        type: 'string', default: 'taken from the track\u2019s own name',
                        about: 'the gene symbol, only when the track is named for something else'
                    },
                    across: {
                        type: 'enum', values: ['species', 'paralogs'], default: 'species',
                        about: 'species for orthologs, which is what conservation nearly always '
                            + 'means; paralogs to compare the gene against its own family'
                    },
                    species: {
                        type: 'string', default: 'human',
                        about: 'the species the TRACK is in, only if the request says one'
                    }
                },
                run: async (a) => {
                    const t = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const sym = paralogGene(a) || ('' + (t.name || ''));
                    if (!sym) { result('Which gene? Name it, or select a track.'); return; }
                    const species = ('' + ((a && a.species) || 'human')).trim() || 'human';
                    const kind = (('' + ((a && a.across) || 'species')).indexOf('paralog') >= 0)
                        ? 'paralogues' : 'orthologues';
                    let w = null;
                    try {
                        w = await exec('baja/lib/working.js', 'Conservation of ' + sym,
                            'Asking Ensembl for the ' + (kind === 'paralogues' ? 'paralogs' : 'orthologs')
                            + ' and their alignments.');
                    } catch (e) { w = null; }
                    const r = await conservationFor(sym, species, kind, w);
                    if (!r || r.status !== 'OK' || !(r.species_rows || []).length) {
                        const why = (r && r.error) || (r && r.note)
                            || 'the conservation could not be worked out';
                        try { if (w) w.fail(why); } catch (e) { }
                        result(why);
                        return r;
                    }
                    try { if (w) w.step('Drawing it on ' + (t.name || 'the track') + ' \u2026'); } catch (e) { }
                    // The selection if there is one, else the whole coding sequence.
                    const rg = hasSel(t) ? rangeOf(t) : null;
                    const out = await exec('baja/bio/conservation-layer.js', graph, t, r, rg);
                    try { if (w) w.done(); } catch (e) { }
                    if (out && out.error) result(out.error);
                    else if (out) result(out.answer);
                    return out;
                },
                preview: (a) => {
                    const t = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    const sym = paralogGene(a) || (t ? ('' + (t.name || '')) : '');
                    const where = t ? (t.name || 'the track') : 'the track';
                    return (t && hasSel(t))
                        ? ('draw conservation of ' + sym + ' on ' + where + ' and measure the '
                            + 'selected stretch against the rest of the protein')
                        : ('draw conservation of ' + sym + ' along ' + where
                            + ' \u00b7 select a stretch first to have it measured on its own');
                },
                argBlocker: (a) => {
                    const t = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) {
                        return (a && a.track)
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to draw on: there is more than one open';
                    }
                    // Said before the button: a gene track with no ORF has no residues, and
                    // the request can be pointed at the mRNA instead.
                    try {
                        const has = t.orf && Array.isArray(t.orf.cdsi) && t.orf.cdsi.length;
                        if (!has) {
                            return (t.name || 'that track') + ' has no reading frame on it, so '
                                + 'there is no codon to put a residue on';
                        }
                    } catch (e) { }
                    return '';
                }
            },

            {
                // ONE TRACK, MANY SPECIES. "show spag9 conservation map" was read as
                // draw_similarity_map and refused for naming only one track: that operation
                // compares two tracks that are both open, and this question names one track
                // and no second because the others are not on the canvas at all -- they are
                // in Ensembl. The map was reachable only from the homolog list, which is a
                // long way round from a sentence that says exactly what it wants.
                name: 'conservation_map',
                summary: 'SHOW WHERE A GENE IS CONSERVED ACROSS SPECIES, as a full-screen map: '
                    + 'one row per species, one column per residue of this gene, coloured by '
                    + 'whether each species has the same residue, a conservative substitution, '
                    + 'a different one or nothing aligned there, with a band counting how many '
                    + 'agree and a list of the runs where they all do. This is the answer to '
                    + '"show the conservation map", "plot the conserved regions across '
                    + 'species", "where is this conserved", "which parts are conserved in '
                    + 'mouse and fly", "show sequence identity across species". It needs ONE '
                    + 'track and finds the species itself: do NOT use draw_similarity_map, '
                    + 'which needs two tracks already on the canvas, and do NOT ask for '
                    + 'list_homologs first.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'the track whose gene to map, by name as canvas_now gives it. '
                            + 'Omit it when there is only one track or one is selected'
                    },
                    gene: {
                        type: 'string', default: 'taken from the track\u2019s own name',
                        about: 'the gene symbol, only when the request names a gene rather '
                            + 'than pointing at a track'
                    },
                    across: {
                        type: 'enum', values: ['species', 'paralogs'], default: 'species',
                        about: 'species for orthologs, which is what conservation nearly always '
                            + 'means; paralogs to compare the gene against its own family'
                    },
                    species: {
                        type: 'string', default: 'human',
                        about: 'the species the TRACK is in, only if the request says one'
                    }
                },
                opens: true,
                run: async (a) => {
                    const sym = paralogGene(a);
                    if (!sym) { result('Which gene? Name it, or select a track.'); return; }
                    const species = ('' + ((a && a.species) || 'human')).trim() || 'human';
                    const kind = (('' + ((a && a.across) || 'species')).indexOf('paralog') >= 0)
                        ? 'paralogues' : 'orthologues';
                    // A FORTY-SECOND WAIT NEEDS A PANEL, NOT A CORNER MESSAGE. setMessage
                    // puts one line at the edge of the screen, on a timer, and says nothing
                    // more while the wait goes on -- which reads as nothing having happened,
                    // and invites a second press that starts the whole thing again.
                    let w = null;
                    try {
                        w = await exec('baja/lib/working.js', 'Conservation map for ' + sym,
                            'Asking Ensembl for the ' + (kind === 'paralogues' ? 'paralogs' : 'orthologs')
                            + ' and their alignments. Ensembl aligns each species when it is '
                            + 'asked, so this usually takes half a minute.');
                    } catch (e) { w = null; }
                    const r = await conservationFor(sym, species, kind, w);
                    if (!r || r.status !== 'OK') {
                        const why = (r && r.error) || 'the conservation map could not be built';
                        try { if (w) w.fail(why); } catch (e) { }
                        result(why);
                        return r;
                    }
                    if (!(r.species_rows || []).length) {
                        // Nothing to stack is an answer about the gene, not a failure.
                        const why = r.note || ('Ensembl has no aligned '
                            + (kind === 'paralogues' ? 'paralog' : 'ortholog') + ' of ' + sym
                            + ' to build a map from.');
                        try { if (w) w.fail(why); } catch (e) { }
                        result(why);
                        return r;
                    }
                    try { if (w) w.step('Stacking ' + (r.species_rows || []).length
                        + ' species across ' + r.length + ' residues \u2026'); } catch (e) { }
                    // The track this started from, named on the picture, with its exons: a
                    // map with no starting point on it is a map of nothing in particular.
                    try {
                        const st = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                        r.source = sourceOf(st);
                    } catch (e) { }
                    await exec('baja/bio/conservation-map.js', graph, r);
                    try { if (w) w.done(); } catch (e) { }
                    result(r.note || ((r.species_rows || []).length + ' species mapped across '
                        + r.length + ' residues of ' + sym + '.'));
                    return r;
                },
                preview: (a) => {
                    const sym = paralogGene(a);
                    const across = (('' + ((a && a.across) || 'species')).indexOf('paralog') >= 0)
                        ? 'its paralogs' : 'the species Ensembl has it in';
                    return sym
                        ? ('map where ' + sym + ' is conserved across ' + across
                            + ', residue by residue \u00b7 takes a few seconds')
                        : 'show the conservation map \u2014 say which track or gene';
                },
                argBlocker: (a) => {
                    if (paralogGene(a)) return '';
                    if (a && a.track) {
                        return 'no single track matches \u201c' + a.track + '\u201d: open tracks are '
                            + tracks().map((x) => x.name || '(unnamed)').join(', ');
                    }
                    return 'say which track or gene: open tracks are '
                        + tracks().map((x) => x.name || '(unnamed)').join(', ');
                }
            },

            {
                // PARALOGS AND ORTHOLOGS ARE ONE OPERATION. Both are Ensembl homology with
                // one parameter changed, both are ranked the same way and both want the same
                // screen; splitting them would have been two of everything for the sake of a
                // word, and a user who says "homolog" would have had to be routed to one of
                // them anyway.
                //
                // NOTHING IN THE EDITOR KNEW WHAT A PARALOG WAS. "list the closest paralog to
                // this track" came back as "not something the editor can do: this requires
                // external database queries for homology relationships" -- a true sentence
                // about the catalogue and a useless one to the user, since the editor already
                // talks to Ensembl for every gene it loads and homology is one more endpoint.
                //
                // AND LISTING IS HALF THE JOB. What a paralog is asked for is the next thing:
                // put it beside this one and compare them. So the answer is a screen whose
                // every row loads, through the same path as any other gene, which makes a
                // paralog loaded here a track the comparison and the exon matching work on
                // straight away.
                name: 'list_homologs',
                summary: 'FIND THE HOMOLOGS OF A TRACK\u2019S GENE AND OFFER THEM AS TRACKS TO '
                    + 'LOAD: its PARALOGS (duplicated genes in the same species) or its '
                    + 'ORTHOLOGS (the same gene in mouse, rat, dog, fly and the rest). Ensembl '
                    + 'is asked, they are ranked by percent identity over the aligned protein '
                    + '(closest first, shown both ways round since a short one inside a long '
                    + 'one scores high one way only), and a full screen lists them with what '
                    + 'each is, which species it is in and where it sits, each row loading that '
                    + 'gene as a track. This is the answer to "list the closest paralog to this '
                    + 'track", "what are the paralogs of X", "find the mouse ortholog", "load '
                    + 'the homologs of this gene", "is this conserved in rat", "what is the fly '
                    + 'version of this". Set `kind` from the request\u2019s own word. For how two '
                    + 'tracks ALREADY on the canvas compare, use compare_sequences or '
                    + 'match_regions_across_tracks instead.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'the track whose gene to look up, by name as canvas_now gives it. '
                            + 'Omit it when there is only one track or one is selected'
                    },
                    gene: {
                        type: 'string', default: 'taken from the track\u2019s own name',
                        about: 'the gene symbol, only when the request names a gene rather than '
                            + 'pointing at a track ("paralogs of SPAG9")'
                    },
                    kind: {
                        type: 'enum', values: ['paralogs', 'orthologs', 'both'],
                        default: 'paralogs',
                        about: 'paralogs for duplicated genes in the SAME species, which is '
                            + 'what "paralog", "closest relative" and "family member" ask for; '
                            + 'orthologs for the same gene in ANOTHER species, which is what '
                            + '"ortholog", "the mouse version", "conserved in rat" and a named '
                            + 'species ask for; both when the request says "homolog" without '
                            + 'saying which'
                    },
                    species: {
                        type: 'string', default: 'human',
                        about: 'the species the TRACK is in, only if the request says one. Not '
                            + 'the species being looked for: that is what kind=orthologs does'
                    },
                    top: {
                        type: 'number', default: 25,
                        about: 'how many to list, closest first'
                    }
                },
                opens: true,
                run: async (a) => {
                    const sym = paralogGene(a);
                    if (!sym) { result('Which gene? Name it, or select a track.'); return; }
                    const species = ('' + ((a && a.species) || 'human')).trim() || 'human';
                    const kind = ('' + ((a && a.kind) || 'paralogs')).trim().toLowerCase();
                    const word = (kind.indexOf('ortholog') === 0) ? 'orthologs'
                        : (kind === 'both' ? 'homologs' : 'paralogs');
                    // ORTHOLOGS TAKE A MOMENT. Ensembl aligns each pair when it is asked, so
                    // the wait is real; saying what is being waited for beats a still canvas.
                    let w = null;
                    try {
                        w = await exec('baja/lib/working.js', 'Homologs of ' + sym,
                            'Asking Ensembl for the ' + word + '.'
                            + (kind.indexOf('ortholog') === 0
                                ? ' Each species is aligned when it is asked for, so this takes '
                                  + 'a few seconds.' : ''));
                    } catch (e) { w = null; }
                    let r = null;
                    try {
                        r = await exec('py/bio/homologs.py', sym, species, (a && a.top) || 25, kind);
                    } catch (e) { r = { status: 'ERROR', error: ('' + (e && e.message ? e.message : e)) }; }
                    if (!r || r.status !== 'OK') {
                        const why = (r && r.error) || ('the ' + word + ' could not be looked up');
                        try { if (w) w.fail(why); } catch (e) { }
                        result(why);
                        return r;
                    }
                    const got = (r.homologs || r.paralogs || []);
                    try { if (w) w.done(); } catch (e) { }
                    await exec('baja/bio/homologs-screen.js', graph, genegraph_panel_layout, r);
                    const openable = got.filter((x) => x && x.loadable !== false).length;
                    result(got.length
                        ? (got.length + ' ' + (got.length === 1 ? word.replace(/s$/, '') : word)
                            + ' of ' + sym + ', closest first. '
                            + (openable === got.length
                                ? 'Load any of them as a track from the list.'
                                : (openable + ' of them can be opened here; load those from the list.')))
                        : ('Ensembl lists no ' + word + ' for ' + sym + ' in ' + species + '.'));
                    return r;
                },
                preview: (a) => {
                    const sym = paralogGene(a);
                    const kind = ('' + ((a && a.kind) || 'paralogs')).trim().toLowerCase();
                    const word = (kind.indexOf('ortholog') === 0)
                        ? 'orthologs (the same gene in mouse, rat, dog and the rest)'
                        : (kind === 'both' ? 'paralogs and orthologs' : 'paralogs');
                    return sym
                        ? ('ask Ensembl for the ' + word + ' of ' + sym + ', closest first, and '
                            + 'list them to load as tracks')
                        : 'list the homologs \u2014 say which track or gene';
                },
                argBlocker: (a) => {
                    if (paralogGene(a)) return '';
                    if (a && a.track) {
                        return 'no single track matches \u201c' + a.track + '\u201d: open tracks are '
                            + tracks().map((x) => x.name || '(unnamed)').join(', ');
                    }
                    return 'say which track or gene: open tracks are '
                        + tracks().map((x) => x.name || '(unnamed)').join(', ');
                }
            },

            // ---------------------------------------------------------------- models -------
            {
                name: 'rbp_competition',
                summary: 'Run BajaCLIP over the selected sequence and say which RNA binding protein '
                    + 'wins it, ranked by how specifically each one calls it against the others.',
                needs: 'selection', params: {},
                run: () => { const t = oneSelTrack(); return exec('baja/bio/rbp/rbp-competition.js', graph, genegraph_panel_layout, t, rangeOf(t)); }
            },
            {
                // THE SITES ARE NOT THE STRUCTURE. splice_site_strength draws how strong
                // each position is; this pairs those positions into exons and says which
                // of the edges the gene model already carries. Asked for by name because
                // "predict the exon structure here" came back as the site layer, which
                // answers a question next to the one asked.
                name: 'predict_exon_structure',
                summary: 'PREDICT THE EXON STRUCTURE OF THE SELECTED REGION: the site model '
                    + 'is run over the selection, its donors and acceptors are paired in '
                    + 'transcript order into exons, and every edge is laid beside the gene '
                    + 'model as already annotated or new. This is the answer to "predict '
                    + 'the exon structure here", "what exons are in this region", "find '
                    + 'the donor and acceptor sites in the selection", "where are the '
                    + 'splice sites in this stretch", "is there a cryptic exon here". It '
                    + 'reports the dinucleotide actually at each site (GT and AG, or AC '
                    + 'and CT on a minus-strand track) beside the score, and will draw the '
                    + 'exons it proposes on the track when asked. NOTHING IT RETURNS IS A '
                    + 'MEASUREMENT: no reads say any of these exons is used, and the only '
                    + 'part checked against something observed is the agreement with the '
                    + 'annotation. For how strong one site is, splice_site_strength; for '
                    + 'what a sashimi arc would do to the protein, the arc itself.',
                needs: 'selection',
                params: {
                    min_site: {
                        type: 'number', default: 0.10,
                        about: 'the score a donor or acceptor must reach to be paired, 0 to 1'
                    },
                    min_len: {
                        type: 'number', default: 25,
                        about: 'the shortest exon to propose, in bases'
                    },
                    max_len: {
                        type: 'number', default: 1000,
                        about: 'the longest exon to propose, in bases'
                    }
                },
                run: (a) => {
                    const t = oneSelTrack();
                    if (!t) { result('Select a stretch of sequence on a track first.'); return; }
                    return exec('baja/bio/splicing/region-exon-structure.js', graph, t,
                        rangeOf(t), { min_site: a.min_site, min_len: a.min_len,
                            max_len: a.max_len });
                },
                preview: () => {
                    const t = oneSelTrack();
                    const r = t ? rangeOf(t) : null;
                    const n = (r && isFinite(+r.start) && isFinite(+r.end))
                        ? (Math.abs(Math.floor(+r.end) - Math.floor(+r.start)) + 1) : 0;
                    return 'Score the splice sites in the ' + (n ? n.toLocaleString() + ' nt ' : '')
                        + 'selection on ' + ((t && t.name) || 'the selected track')
                        + ' and pair them into exons';
                }
            },
            {
                // A SELECTION IS A SCOPE, NOT A PRECONDITION. "add rna binding proteins to the
                // spag9_mrna" names the track it wants and selects nothing, and this refused
                // it for want of a selection -- while the module behind it has run on a whole
                // track all along. The same shape as load_protein_motifs: a selection narrows
                // it, and without one it does the whole track.
                name: 'rbp_profile',
                summary: 'ADD THE RNA BINDING PROTEIN PROFILE TO A TRACK: BajaCLIP is run over '
                    + 'the track\u2019s sequence and the per-position binding score is drawn as '
                    + 'a layer, for every RNA binding protein rather than picking a winner. '
                    + 'This is the answer to "add rna binding proteins to X", "show the RBP '
                    + 'binding on this track", "where do RNA binding proteins bind", "add '
                    + 'bajaclip", "draw the binding profile". WHEN A STRETCH OF SEQUENCE IS '
                    + 'SELECTED it runs on the selection, because that is what someone who '
                    + 'made a selection first is asking about; with nothing selected it does '
                    + 'the whole track. For which single protein wins a site, use '
                    + 'rbp_competition instead.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    }
                },
                run: (a) => {
                    const t = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    // The selection if there is one on THAT track, else the whole of it: the
                    // module takes null for the whole track.
                    const r = hasSel(t) ? rangeOf(t) : null;
                    return exec('baja/bio/rbp/rbp-profile.js', graph, genegraph_panel_layout, t, r, null);
                },
                preview: (a) => {
                    const t = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    const where = t ? (t.name || 'the track') : 'the track';
                    return 'run BajaCLIP over ' + (t && hasSel(t) ? ('the selected stretch of ' + where)
                        : ('the whole of ' + where)) + ' and draw the RNA binding protein profile on it';
                },
                argBlocker: (a) => {
                    const t = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) {
                        return (a && a.track)
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to run it on: there is more than one open';
                    }
                    return '';
                }
            },
            {
                // SAME FAULT AS rbp_profile HAD, and the same fix. These asked for a
                // selection and refused without one -- "run bajasplice on dnm3" came back
                // "cannot run: no sequence is selected: drag across a track first" -- while
                // splicing-profile.js has run on a whole track all along. Worse for PSI,
                // which ignores the range outright: it needs the track's exon structure,
                // not a stretch of sequence, so demanding a drag asked for something the
                // model never used. A selection narrows the sites mode; without one, both
                // do the whole track.
                name: 'splice_site_strength',
                summary: 'RUN SPLICENET (BajaSplice) ON A TRACK: donor and acceptor site '
                    + 'strength is predicted along the sequence and drawn as a sashimi layer. '
                    + 'This is the answer to "run bajasplice on X", "splice site strength", '
                    + '"how strong are the splice sites", "score the donors and acceptors", '
                    + '"run splicenet". WHEN A STRETCH IS SELECTED it runs on the selection; '
                    + 'with nothing selected it does the whole track. For predicted exon '
                    + 'inclusion rather than site strength, use exon_inclusion_psi.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    }
                },
                run: (a) => {
                    const t = pickModelTrack(a);
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const r = hasSel(t) ? rangeOf(t) : null;
                    return exec('baja/bio/splicing/splicing-profile.js', graph, genegraph_panel_layout, t, r, 'sites');
                },
                preview: (a) => {
                    const t = pickModelTrack(a);
                    const where = t ? (t.name || 'the track') : 'the track';
                    return 'run SpliceNet over ' + (t && hasSel(t) ? ('the selected stretch of ' + where)
                        : ('the whole of ' + where)) + ' and draw donor and acceptor site strength';
                },
                // A MODEL WITH SEVERAL TRACKS OPEN IS A CHOICE, NOT A REFUSAL. "run bajasplice"
                // with two transcripts open stopped at "say which track to run it on", which
                // is a dead end with a Cancel button under it. Every open track gets its own
                // Go instead, which is what the operation already does for going somewhere.
                choices: (a) => choicesOver(a, (x) => ({
                    detail: (hasSel(x) ? 'the selected stretch' : 'the whole track')
                        + ' \u00b7 ' + (x.sequence ? x.sequence.length.toLocaleString() + ' nt' : 'no sequence')
                })),
                choiceTitle: () => 'Run SpliceNet on which track?',
                whenStuck: MODEL_SHELF,
                argBlocker: (a) => {
                    const t = pickModelTrack(a);
                    if (!t) {
                        if (!a.track && choicesOver(a, () => ({})).length) return '';
                        return (a && a.track)
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to run it on: there is more than one open';
                    }
                    return '';
                }
            },
            {
                // THE REPORT ACROSS THE WHOLE CANVAS. exon_inclusion_psi answers "which
                // exon on THIS transcript"; the question in front of someone choosing an
                // ASO target is "which exon anywhere on the canvas", and until now that
                // meant running PSI on each track and reading five panels side by side.
                //
                // It runs PSI where it is missing, unlike the ranking panel, which
                // deliberately refuses to: ranking is a second look at a run you asked
                // for, while a report over the canvas IS the request, and an empty table
                // noting that nothing was scored would answer a different one.
                name: 'exon_stability_report',
                summary: 'THE EXON STABILITY REPORT: every exon on every track, ranked by '
                    + 'how unreliably it splices, in one table. Folds in conservation and '
                    + 'annotated functional sites, exons whose PSI cannot be trusted '
                    + 'because they sit in duplicated sequence, published measurements '
                    + 'where they exist, and what each variant on the track does to '
                    + 'inclusion. This is the answer to "exon stability report", "which '
                    + 'exons are unstable across the canvas", "rank every exon", "report '
                    + 'on exon stability". Runs PSINet on any track that has not been '
                    + 'scored yet, so it works on a canvas where nothing has been run.',
                needs: 'track',
                params: {},
                // frameRange is this module's, tuned on the real canvas, so it is handed
                // over rather than reimplemented: a second copy of that arithmetic would
                // drift and the report would frame exons differently from everything else.
                run: () => exec('baja/bio/splicing/exon-stability-report.js',
                                graph, genegraph_panel_layout, null,
                                (t, lo, hi) => frameRange(t, lo, hi)),
                preview: () => {
                    const ts = tracks().filter((t) => {
                        try {
                            return (t.annotations || []).some(
                                (a) => a && ('' + a.type).toLowerCase() === 'exon');
                        } catch (e) { return false; }
                    });
                    const done = ts.filter((t) => {
                        try {
                            return (t.track_layers || []).some((x) => x && x.magnitudeMode === 'psi'
                                && Array.isArray(x.exonStability) && x.exonStability.length);
                        } catch (e) { return false; }
                    }).length;
                    const todo = ts.length - done;
                    return 'rank every exon on ' + ts.length + ' track'
                        + (ts.length === 1 ? '' : 's') + ' by how unreliably it splices'
                        + (todo > 0 ? (', running PSINet first on ' + todo + ' not yet scored') : '');
                },
                argBlocker: () => {
                    const ts = tracks().filter((t) => {
                        try {
                            return (t.annotations || []).some(
                                (a) => a && ('' + a.type).toLowerCase() === 'exon');
                        } catch (e) { return false; }
                    });
                    return ts.length ? ''
                        : 'no track on the canvas has annotated exons: the report is per exon, '
                          + 'so a track without them has nothing to report';
                },
                whenStuck: MODEL_SHELF
            },
            {
                name: 'exon_inclusion_psi',
                summary: 'RUN PSINET (BajaSplice) ON A TRACK: predicted exon inclusion (PSI) '
                    + 'is drawn as a sashimi layer, with each exon tagged by how reliably it '
                    + 'is spliced in. This is the answer to "run psinet on X", "exon '
                    + 'inclusion", "what is the PSI", "which exons are skipped", "how '
                    + 'reliably does this exon splice". It uses the track\u2019s ANNOTATED '
                    + 'EXON STRUCTURE, not a stretch of sequence, so it always does the whole '
                    + 'track and a selection does not narrow it.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    }
                },
                run: (a) => {
                    const t = pickModelTrack(a);
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    // null, not rangeOf(t): PSI mode ignores the range, and passing one
                    // would only suggest in the preview that it had narrowed the run.
                    return exec('baja/bio/splicing/splicing-profile.js', graph, genegraph_panel_layout, t, null, 'psi');
                },
                preview: (a) => {
                    const t = pickModelTrack(a);
                    return 'run PSINet over the whole of ' + (t ? (t.name || 'the track') : 'the track')
                        + ' and draw predicted exon inclusion, each exon tagged by how reliably it splices';
                },
                // One Go per open track, as above. PSI reads the ANNOTATED EXONS, so the
                // count of them is what tells the two tracks apart here.
                choices: (a) => choicesOver(a, (x) => {
                    const n = (x.annotations || []).filter((an) => ('' + (an && an.type)).toLowerCase() === 'exon').length;
                    return { detail: n ? (n + ' annotated exon' + (n === 1 ? '' : 's')) : 'no annotated exons' };
                }),
                choiceTitle: () => 'Run PSINet on which track?',
                whenStuck: MODEL_SHELF,
                argBlocker: (a) => {
                    const t = pickModelTrack(a);
                    if (!t) {
                        if (!a.track && choicesOver(a, () => ({})).length) return '';
                        return (a && a.track)
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to run it on: there is more than one open';
                    }
                    return '';
                }
            },
            {
                // GREYING IS THE MIDDLE OPTION BETWEEN SHOWING AND REMOVING. Reading one of
                // four layers on a track meant hiding or deleting the other three, which
                // throws away the thing that made the layer worth reading: how it looks
                // against the rest. remove_layers sits right below this for a reason -- it
                // is what people reached for when they wanted this.
                name: 'focus_layer',
                summary: 'GREY LAYERS OUT so something can be read over them, without hiding '
                    + 'or removing anything. Three things, chosen with action:\n'
                    + '  action="focus" with match=<layer>: that layer stays in colour and '
                    + 'every other one is greyed. "grey out the other layers", "just show me '
                    + 'the PSI layer", "fade everything except the acceptor sites", "highlight '
                    + 'this layer over the others", "focus on the domains layer".\n'
                    + '  action="grey_all": EVERY layer is greyed and none is in colour, so '
                    + 'the track underneath can be read on its own. "grey out all layers", '
                    + '"grey out all the layers on all tracks", "mute every layer", "fade all '
                    + 'the layers".\n'
                    + '  action="restore": every layer back in colour. "show all layers in '
                    + 'colour again", "un-grey the layers", "put the colours back", "stop '
                    + 'greying".\n'
                    + 'A greyed layer is still drawn, in grey at low opacity: nothing is '
                    + 'hidden, removed or recomputed. Note that "all" means EVERY layer and '
                    + 'never means restore: a request to grey all layers is grey_all, not '
                    + 'restore. To take layers OFF a track that is remove_layers; to stop one '
                    + 'being drawn at all, that is hiding it.',
                needs: 'track',
                params: {
                    action: {
                        type: 'enum', values: ['focus', 'grey_all', 'restore'], default: 'focus',
                        about: 'focus greys everything except the layer named in match; '
                            + 'grey_all greys every layer with none in colour; restore puts '
                            + 'them all back. A request to grey ALL layers is grey_all'
                    },
                    match: {
                        type: 'string',
                        about: 'with action=focus: the layer to keep in colour. PREFER THE '
                            + 'LAYER\u2019S OWN NAME as canvas_now lists it under the track, or '
                            + 'its kind (RNASeq, SLIM, CDD, SEQSIM). Not used by the other two '
                            + 'actions'
                    },
                    scope: {
                        type: 'enum', values: ['canvas', 'track'], default: 'canvas',
                        about: 'canvas greys the other layers on every track, which is what a '
                            + 'comparison between tracks needs; track greys only the other '
                            + 'layers on the one the chosen layer is on'
                    },
                    track: {
                        type: 'string',
                        about: 'which track the layer is on, by name. Omit unless the same '
                            + 'layer name is on more than one'
                    }
                },
                run: async (a) => {
                    const act = ('' + (a.action || '')).trim().toLowerCase();
                    if (act === 'grey_all' || act === 'grey') {
                        return exec('baja/bio/layers/focus-layer.js', graph, null, { all: true });
                    }
                    if (act === 'restore') {
                        return exec('baja/bio/layers/focus-layer.js', graph, null);
                    }
                    const want = ('' + (a.match || '')).trim();
                    // NO LAYER NAMED AND NO ACTION IS A REQUEST TO PUT THINGS BACK, which is
                    // what "none" and "nothing" mean too. "all" is deliberately NOT in this
                    // list: "grey out all layers" is a request to grey every one of them,
                    // and reading it as restore did the opposite of what was asked.
                    if (!want || /^(none|nothing)$/i.test(want)) {
                        return exec('baja/bio/layers/focus-layer.js', graph, null);
                    }
                    if (/^(all|everything|every layer|all layers)$/i.test(want)) {
                        return exec('baja/bio/layers/focus-layer.js', graph, null, { all: true });
                    }
                    if (!LM) { result('Cannot work out which layer you mean: baja/bio/layer-match.js did not load.'); return; }
                    const ts = a.track ? [matchTrack(a.track)].filter(Boolean) : tracks();
                    const hits = [];
                    for (const t of ts) {
                        if (!Array.isArray(t.track_layers)) continue;
                        for (const h of LM.match(t.track_layers, want)) hits.push({ track: t, layer: h.layer });
                    }
                    if (!hits.length) {
                        // What there IS, because "no layer matches" with nothing after it
                        // leaves the user guessing at a name they have not got in front of
                        // them.
                        const have = [];
                        for (const t of ts) for (const l of ((t.track_layers) || [])) {
                            const n = LM.nameOf(l); if (n && have.indexOf(n) < 0) have.push(n);
                        }
                        result('No layer matches \u201c' + want + '\u201d'
                            + (have.length ? ('. On the canvas: ' + have.slice(0, 12).join(', ')) : '.'));
                        return;
                    }
                    // Several matches is not a reason to refuse: greying everything except a
                    // set of layers is the same request, and the first one names it.
                    const keep = hits[0].layer;
                    const r = await exec('baja/bio/layers/focus-layer.js', graph, keep,
                        { scope: a.scope || 'canvas' });
                    if (hits.length > 1) {
                        result('\u201c' + want + '\u201d matched ' + hits.length + ' layers; kept '
                            + LM.nameOf(keep) + ' in colour and greyed the rest.');
                    }
                    return r;
                },
                preview: (a) => {
                    const act = ('' + (a.action || '')).trim().toLowerCase();
                    const want = ('' + (a.match || '')).trim();
                    if (act === 'restore' || (!act && !want) || /^(none|nothing)$/i.test(want)) {
                        return 'put every layer back in colour';
                    }
                    if (act === 'grey_all' || act === 'grey' || /^(all|everything|every layer|all layers)$/i.test(want)) {
                        return 'grey out every layer on every track, none left in colour';
                    }
                    return 'grey out every layer except \u201c' + want + '\u201d'
                        + ((a.scope === 'track') ? ' on its own track' : ' across the canvas');
                },
                argBlocker: (a) => {
                    const act = ('' + (a.action || '')).trim().toLowerCase();
                    const want = ('' + (a.match || '')).trim();
                    let any = 0;
                    for (const t of tracks()) any += ((t && t.track_layers) || []).length;
                    if (act === 'restore' || (!act && !want) || /^(none|nothing)$/i.test(want)) return '';
                    if (!any) return 'there are no layers on the canvas to grey';
                    if ((act === 'focus' || !act) && !want
                        && !/^(all|everything|every layer|all layers)$/i.test(want)) {
                        return 'which layer should stay in colour? name it, or ask for all of '
                            + 'them to be greyed';
                    }
                    return '';
                }
            },

            {
                // UNLOADING HAD NO OPERATION WHILE LOADING HAD ONE. "remove the rna seq
                // layers from mapk8ip3_mrna" was answered by opening the shelf of data that
                // can be loaded onto a track, which is the opposite of what was asked.
                name: 'remove_layers',
                summary: 'TAKE DATA LAYERS OFF A TRACK: the layers matching what the request '
                    + 'names are removed from it. This is the answer to "remove the rna seq '
                    + 'layers from X", "take the motifs off this track", "delete the '
                    + 'similarity map", "clear the layers", "get rid of the conservation '
                    + 'track". It removes LAYERS, not tracks and not sequence, and it names '
                    + 'every layer it takes so the user can see what went. Nothing else is '
                    + 'touched. Prefer naming what to remove; removing everything is only for '
                    + 'a request that says so. A GRAPH LAYER IS NOT ONE OF THESE: that is the '
                    + 'name the editor gives a set of lines drawn between two tracks, and '
                    + '"remove the graph layer" or "remove all graph layers" is '
                    + 'remove_track_links, not this. Reading it as this one deletes work that '
                    + 'took a scan to produce and was not asked about.',
                needs: 'track',
                params: {
                    match: {
                        type: 'string',
                        about: 'what to remove. PREFER THE LAYER\u2019S OWN NAME as canvas_now '
                            + 'lists it under the track\u2019s layers, or its kind (RNASeq, '
                            + 'SLIM, CDD, SEQSIM): the layer a user calls "the rna seq layer" '
                            + 'is often named something else entirely, and canvas_now is where '
                            + 'to find out what. A kind matches every layer of that kind. '
                            + 'Failing both, the request\u2019s own words. A request for RNA-seq, '
                            + 'coverage, expression or peaks ALSO takes unlabelled layers that are '
                            + 'drawn as a filled trace with peaks, which is what a bigwig loads as, '
                            + 'and the user is asked before those go. Use "all" ONLY when the '
                            + 'request asks for every layer to go; "layers" or "tracklayers" on '
                            + 'their own mean the same thing'
                    },
                    track: {
                        type: 'string',
                        about: 'which track to take them off, by name. Omit for the selected '
                            + 'one, or when only one is open'
                    }
                },
                run: async (a) => {
                    // ACROSS EVERY TRACK THAT HAS ONE when none is named. "remove rnaseq
                    // layers" with three tracks open used to refuse, saying to name a track,
                    // which is work the editor can do: it can see which tracks carry a layer
                    // that matches and take it off those. A named track still wins.
                    const ts = removalTracks(a);
                    if (!ts.length) { result('Which track? Name it, or click one first.'); return; }
                    const t = ts[0];
                    const r = await exec('baja/bio/remove-layers.js', graph, ts, { match: a.match || '' });
                    if (r && r.error) result(r.error);
                    else if (r && r.pending) {
                        // The question is on the canvas; the removal happens when it is
                        // answered. Saying "removed" here would be a report of something
                        // that has not happened yet.
                        result('Asked before removing ' + r.asked + ' layer' + (r.asked === 1 ? '' : 's')
                            + ' from ' + ts.map((x) => x.name || 'a track').join(' and ') + ': '
                            + r.candidates.map((x) => x.name).join(', ')
                            + (r.guessed ? ('. ' + r.guessed + ' of them matched by being drawn as a '
                                + 'trace with peaks rather than by name.') : '.'));
                    }
                    else if (r && r.removed) {
                        result('Removed ' + r.count + ' layer' + (r.count === 1 ? '' : 's')
                            + ' from ' + ts.map((x) => x.name || 'a track').join(' and ') + ': '
                            + r.removed.map((x) => x.name).join(', ') + '.');
                    }
                    return r;
                },
                preview: (a) => {
                    const ts = removalTracks(a);
                    const where = ' from ' + (ts.length
                        ? ts.map((x) => x.name || 'a track').join(' and ') : 'the track');
                    const m = ('' + (a.match || '')).trim();
                    // WHICH LAYERS, BY NAME, BEFORE THE BUTTON. A card that says "remove the
                    // rna seq layers" and takes four of them is a card that was not read.
                    let names = [];
                    let guessed = 0;
                    // Said rather than shown as "nothing matches", which is the symptom this
                    // matcher exists to remove and would hide its own absence.
                    if (!LM) return 'cannot work out which layers you mean: '
                        + 'baja/bio/layer-match.js did not load';
                    try {
                        for (const t of ts) {
                            if (!Array.isArray(t.track_layers)) continue;
                            const hits = LM.match(t.track_layers, m);
                            guessed += hits.filter((h) => h.why === 'shape' || h.why === 'polygon').length;
                            for (const h of hits) {
                                names.push(LM.nameOf(h.layer)
                                    // The three strongest reasons: the full list belongs on
                                    // the chooser, where there is room to read it.
                                    + ((h.why === 'shape' || h.why === 'polygon')
                                        ? (' (' + LM.evidence(h.layer).slice(0, 3).join(', ') + ')') : '')
                                    + (ts.length > 1 ? (' on ' + (t.name || 'a track')) : ''));
                            }
                        }
                    } catch (e) { names = []; }
                    if (!names.length) return 'remove ' + (m ? ('the ' + m + ' layers') : 'the layers') + where
                        + ': nothing there matches';
                    return 'remove ' + names.length + ' layer' + (names.length === 1 ? '' : 's')
                        + where + ': ' + names.join(', ')
                        // SAID ON THE CARD, not only in the confirmation: a layer matched by
                        // how it is drawn is a guess, and the user should see that before
                        // pressing GO, not only after.
                        + (guessed ? ('. ' + guessed + ' matched by being drawn as a trace with '
                            + 'peaks rather than by name, so you will be asked which of them to '
                            + 'take, one at a time') : '');
                },
                argBlocker: (a) => {
                    const ts = removalTracks(a);
                    if (!ts.length) {
                        if (a.track) {
                            return 'no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', ');
                        }
                        // Not "which track?": with nothing matching anywhere, naming one
                        // would not help, and saying what IS there is what a retry needs.
                        const any = tracks().filter((x) => Array.isArray(x.track_layers) && x.track_layers.length);
                        if (!any.length) return 'none of the open tracks has any layers on it';
                        return 'nothing matching \u201c' + (a.match || 'that') + '\u201d is on any open track. '
                            + any.map((x) => (x.name || 'a track') + ': '
                                + x.track_layers.map((l) => (LM ? LM.describe(l) : (l && l.name) || '?')).join(', ')).join(' \u00b7 ');
                    }
                    // Resolved to a track that carries nothing at all: said before the button
                    // rather than after it.
                    if (!ts.some((x) => Array.isArray(x.track_layers) && x.track_layers.length)) {
                        return ts.map((x) => x.name || 'that track').join(' and ')
                            + ' has no layers on it';
                    }
                    return '';
                }
            },

            {
                // A MAP IS DRAWN, NOT REPORTED. "draw a map that compares the regions of high
                // sequence similarity between two tracks" asks for something on the canvas:
                // a layer on each track, one bar per block, matching colours, so the pairs
                // line up by eye when the tracks are laid one above the other.
                name: 'draw_similarity_map',
                summary: 'DRAW A MAP OF WHERE TWO TRACKS ON THE CANVAS ARE SIMILAR: the blocks '
                    + 'of sequence similarity between them are found and DRAWN as a layer on '
                    + 'each track, one coloured bar per block, the same colour and number on '
                    + 'both so the pairs can be read off. It needs TWO tracks that are both '
                    + 'open; for conservation ACROSS SPECIES from one track, which names no '
                    + 'second track, use conservation_map instead. This is the answer to "draw '
                    + 'a map comparing the regions of similarity between X and Y", '
                    + '"show me where these two are the same", "dot plot these", "where do '
                    + 'these two line up". Unlike compare_sequences, which reports one '
                    + 'identity in a panel, this puts the regions on the canvas. Blocks that '
                    + 'are inverted between the two are marked as such. Pair it with '
                    + 'put_tracks_together when the tracks are not already side by side.',
                needs: 'track',
                params: {
                    tracks: {
                        type: 'string',
                        about: 'the two tracks to map, by name, comma separated. Omit for the '
                            + 'selected tracks or when exactly two are open'
                    },
                    which: {
                        type: 'enum', values: ['mrna'],
                        about: 'set to mrna for a request about the mRNA tracks as a group'
                    },
                    max_blocks: {
                        type: 'number', default: 10,
                        about: 'how many blocks to draw, best first. Raise it only if the '
                            + 'request asks for more detail'
                    }
                },
                run: async (a) => {
                    const ts = comparands(a);
                    if (ts.length < 2) { result('Two tracks are needed to map. Name them, or open two.'); return; }
                    const r = await exec('baja/bio/similarity-map.js', graph, ts[0], ts[1],
                        { max_blocks: a.max_blocks || 10 });
                    if (r && r.error) result(r.error);
                    return r;
                },
                preview: (a) => {
                    const ts = comparands(a);
                    const names = ts.map((t) => t.name || 'a track');
                    return 'draw a map of the similar regions between '
                        + (names.length ? names.slice(0, 2).join(' and ') : 'the tracks')
                        + ', on both tracks';
                },
                argBlocker: (a) => {
                    const ts = comparands(a);
                    if (ts.length < 2) {
                        return ts.length
                            ? 'two tracks are needed to map: only ' + (ts[0].name || 'one') + ' could be identified'
                            : 'name the two tracks to map';
                    }
                    return '';
                }
            },

            {
                // ITERATING IS AN OPERATION, NOT A REASON TO REFUSE. "iterate over all exons
                // in A and find the closest sequence block that matches it on B" was answered
                // with "the editor cannot loop through exons automatically; you would need to
                // search each exon individually" -- which is to say, do the editor's work by
                // hand thirty times. The loop is the easy part.
                name: 'match_regions_across_tracks',
                summary: 'EVERY REGION OF ONE KIND ON ONE TRACK, MATCHED TO ITS CLOSEST BLOCK '
                    + 'ON ANOTHER, AND DRAWN. Each exon -- or intron, or either UTR, or the '
                    + 'CDS -- of the first track is searched against the whole of the second, '
                    + 'on both strands, and the best hit for each is kept, reported with its '
                    + 'identity, position, score and how much of the region it covers, and '
                    + 'drawn as a picture of the two tracks side by side with every pair '
                    + 'joined, as well as on the tracks themselves. This is the answer to '
                    + '"iterate over all exons in A and find the closest sequence block that '
                    + 'matches it on B", "compare the introns of A and B", "match the exons of '
                    + 'A against B", "does the 3\u2032 UTR of A match anything on B", "where '
                    + 'does each exon of A land on B". Use it, NOT search_region_in_track, '
                    + 'when the request is about ALL the regions of a kind rather than one '
                    + 'named one; and NOT compare_sequences, which aligns the two transcripts '
                    + 'as wholes and so cannot say where an individual exon or intron went.',
                needs: 'track',
                params: {
                    features: {
                        type: 'enum',
                        values: ['exons', 'introns', 'five_prime_utr', 'three_prime_utr', 'cds', 'transcript'],
                        default: 'exons',
                        about: 'which regions of the first track to iterate over. Take it from '
                            + 'the request\u2019s own word: "exons", "introns", "3\u2032 UTR", '
                            + '"5\u2032 UTR", "coding sequence". The UTRs, the CDS and the '
                            + 'whole transcript are single regions, so the run is one search'
                    },
                    query_track: {
                        type: 'string',
                        about: 'the track whose EXONS are iterated over: the one named first, '
                            + 'as in "all exons in spag9_mrna"'
                    },
                    target_track: {
                        type: 'string',
                        about: 'the track each exon is searched against: the one named second, '
                            + 'as in "matches it on mapk8ip3_mrna"'
                    },
                    max_regions: {
                        type: 'number', default: 60,
                        about: 'how many regions to do, from the first. Raise it only if the '
                            + 'request asks for more than 60'
                    },
                    strands: {
                        type: 'enum', values: ['both', 'plus'], default: 'both',
                        about: 'both strands unless the request says otherwise: two transcripts '
                            + 'can carry the same element reversed'
                    }
                },
                run: async (a) => {
                    const qt = a.query_track ? matchTrack(a.query_track) : null;
                    const tt = a.target_track ? matchTrack(a.target_track) : null;
                    if (!qt) { result('Which track\u2019s regions? Name it.'); return; }
                    if (!tt) { result('Which track should each one be searched against? Name it.'); return; }
                    const out = await exec('baja/bio/match-regions.js', graph, qt, tt,
                        { features: a.features || 'exons', max_regions: a.max_regions || 60,
                          strands: a.strands || 'both',
                          // RUN WHAT THE PICTURE NEEDS RATHER THAN ASKING FOR IT. The
                          // stability row was left empty with a note saying to go and run
                          // PSI, which is the editor asking the user to do something it can
                          // do itself, on tracks it is already holding.
                          layout: genegraph_panel_layout, runPsi: true });
                    if (out && out.error) result(out.error);
                    else if (out && out.count != null) {
                        result(out.count + ' of ' + out.of + ' ' + (out.plural || 'regions') + ' of '
                            + (qt.name || 'the first track') + ' matched a block on '
                            + (tt.name || 'the other track') + ', drawn and linked.');
                    }
                    return out;
                },
                preview: (a) => {
                    const qt = a.query_track ? matchTrack(a.query_track) : null;
                    const tt = a.target_track ? matchTrack(a.target_track) : null;
                    const q = qt ? (qt.name || 'a track') : 'a track';
                    const t = tt ? (tt.name || 'the other track') : 'the other track';
                    const WORD = { exons: ['exon', 'exons'], introns: ['intron', 'introns'],
                        five_prime_utr: ['5\u2032 UTR', '5\u2032 UTR'],
                        three_prime_utr: ['3\u2032 UTR', '3\u2032 UTR'],
                        cds: ['coding sequence', 'coding sequence'],
                        transcript: ['transcript', 'transcript'] };
                    const kind = WORD[a.features || 'exons'] ? (a.features || 'exons') : 'exons';
                    let n = null;
                    try {
                        const R = regionsNow(qt);
                        if (R) {
                            if (kind === 'exons') n = R.exons().length;
                            else if (kind === 'introns') n = R.introns().length;
                            else n = 1;
                        }
                    } catch (e) { n = null; }
                    // HOW MANY SEARCHES, BEFORE THE BUTTON. This is one backend search per
                    // region, so a thirty-exon transcript is thirty of them: worth knowing
                    // before pressing GO rather than while waiting.
                    const what = (n != null && n !== 1)
                        ? (n + ' ' + WORD[kind][1])
                        : (n === 1 ? ('the ' + WORD[kind][0]) : ('every ' + WORD[kind][0]));
                    return 'match ' + what + ' of ' + q + ' against ' + t
                        + ', keep the closest block for each, and draw them joined'
                        + (n != null ? (' \u00b7 ' + n + ' search' + (n === 1 ? '' : 'es')) : '');
                },
                argBlocker: (a) => {
                    const qt = a.query_track ? matchTrack(a.query_track) : null;
                    const tt = a.target_track ? matchTrack(a.target_track) : null;
                    if (!qt) {
                        return 'say which track\u2019s regions to iterate over: open tracks are '
                            + tracks().map((x) => x.name || '(unnamed)').join(', ');
                    }
                    if (!tt) {
                        return 'say which track to search each one against: open tracks are '
                            + tracks().map((x) => x.name || '(unnamed)').join(', ');
                    }
                    if (qt === tt) return 'those are the same track';
                    // The track not having the region asked for is known here, and is worth
                    // saying before the button: a non-coding transcript has no UTRs, and a
                    // single-exon one has no introns.
                    try {
                        const R = regionsNow(qt);
                        const kind = a.features || 'exons';
                        const nm = qt.name || 'that track';
                        if (R) {
                            if (kind === 'exons' && !R.exons().length) return nm + ' has no annotated exons';
                            if (kind === 'introns' && !R.introns().length) {
                                return nm + ' has no introns: it is a single-exon transcript';
                            }
                            if (kind === 'five_prime_utr' && !R.utr5()) return nm + ' has no 5\u2032 UTR';
                            if (kind === 'three_prime_utr' && !R.utr3()) return nm + ' has no 3\u2032 UTR';
                            if (kind === 'cds' && !R.cds()) return nm + ' has no annotated coding region';
                        }
                    } catch (e) { }
                    return '';
                }
            },

            {
                // SEARCHING IS NOT COMPARING, AND THE REFUSAL WAS RIGHT ABOUT THAT. "compare
                // exon 16 of one transcript with any other part of another and rank the
                // results" was turned down because compare_sequences aligns two things and
                // says how similar they are; this asks where in one track a region turns up,
                // and how good each place is. Different question, so a different operation
                // rather than a looser version of that one.
                name: 'search_region_in_track',
                summary: 'TAKE ONE REGION AND FIND WHERE ELSE IT TURNS UP, ranked best first '
                    + 'AND DRAWN: a named region of one track is searched against the whole of '
                    + 'another track; every place it matches is reported with its score, its '
                    + 'identity, where it sits and how much of the region it accounts for, and '
                    + 'the matches are drawn on the track that was searched with the region '
                    + 'itself marked on its own track. It also ANSWERS a yes-or-no question '
                    + 'outright before listing the evidence. This is the answer to "compare '
                    + 'exon 16 of A with any other part of B and rank the results", "does exon '
                    + '16 of A match sequence space on B", "where else does this exon appear", '
                    + '"find this region in that track", "search this sequence against that '
                    + 'one", "is there anything like this elsewhere". Use it, NOT '
                    + 'compare_sequences, whenever the request is about finding, ranking or '
                    + 'asking WHETHER something matches, rather than about how similar two '
                    + 'whole things are. Both strands are searched.',
                needs: 'track',
                params: {
                    region: {
                        type: 'enum',
                        values: ['five_prime_utr', 'three_prime_utr', 'cds', 'transcript', 'exon', 'intron', 'coordinates'],
                        about: 'the region to search WITH, on the query track ("exon 16 of X")'
                    },
                    index: { type: 'number', about: 'which exon or intron, counting from 1 along the transcript' },
                    start: { type: 'number', about: 'with region=coordinates: the first base' },
                    end: { type: 'number', about: 'with region=coordinates: the last base' },
                    query_track: {
                        type: 'string',
                        about: 'the track the REGION belongs to: the one named first, as in '
                            + '"exon 16 of mapk8ip3_mrna". Omit when only one track is open'
                    },
                    target_track: {
                        type: 'string',
                        about: 'the track to SEARCH: the one named second, as in "any other '
                            + 'part of spag9_mrna"'
                    },
                    max_hits: {
                        type: 'number', default: 8,
                        about: 'how many places to report, best first. Raise it only if the '
                            + 'request asks for more'
                    }
                },
                run: async (a) => {
                    const qt = a.query_track ? matchTrack(a.query_track) : oneTrack();
                    const tt = a.target_track ? matchTrack(a.target_track) : null;
                    if (!qt) { result('Which track is the region on? Name it.'); return; }
                    if (!tt) { result('Which track should be searched? Name it.'); return; }
                    const R = await regionsOf(qt);
                    const r = R ? R.resolve(a) : { error: 'the regions of that track could not be read' };
                    if (r.error) { result(r.error); return; }
                    const out = await exec('baja/bio/search-region.js', graph,
                        { track: qt, start: r.start, end: r.end, label: r.label }, tt,
                        { max_hits: a.max_hits || 8 });
                    if (out && out.error) result(out.error);
                    return out;
                },
                preview: (a) => {
                    const qt = a.query_track ? matchTrack(a.query_track) : oneTrack();
                    const tt = a.target_track ? matchTrack(a.target_track) : null;
                    const what = a.region
                        ? (('' + a.region).replace(/_/g, ' ') + ((a.index != null) ? (' ' + a.index) : ''))
                        : 'that region';
                    return 'search ' + what + ' of ' + (qt ? (qt.name || 'the track') : 'the track')
                        + ' against all of ' + (tt ? (tt.name || 'the other track') : 'the other track')
                        + ' and rank what it finds';
                },
                argBlocker: (a) => {
                    const qt = a.query_track ? matchTrack(a.query_track) : oneTrack();
                    const tt = a.target_track ? matchTrack(a.target_track) : null;
                    const open = () => tracks().map((x) => x.name || '(unnamed)').join(', ');
                    if (!qt) return 'no single track matches \u201c' + (a.query_track || '') + '\u201d: open tracks are ' + open();
                    if (!tt) return a.target_track
                        ? ('no single track matches \u201c' + a.target_track + '\u201d: open tracks are ' + open())
                        : 'name the track to search against';
                    if (qt === tt) return 'the region and the track to search are the same track: name a different one';
                    return '';
                }
            },

            {
                // MOVING TRACKS IS NOT MERGING THEM. "put spag9_mRNA and MAPK8IP3_mRNA
                // together" was answered with the across-tracks library and a note that
                // combining tracks into one is not something the editor does. Nobody asked
                // to combine them.
                name: 'put_tracks_together',
                summary: 'MOVE TRACKS NEXT TO EACH OTHER AND LINE THEM UP: the named tracks are '
                    + 'placed one under the other with nothing in between, and given the same '
                    + 'left edge and the same scale, so the same base offset in each sits at '
                    + 'the same place across and the eye can run straight down. This is the '
                    + 'answer to "put X and Y together", "move these next to each other", '
                    + '"stack these two", "line these up", "show these side by side", '
                    + '"arrange the tracks so I can compare them". It MOVES tracks and nothing '
                    + 'else: it does not merge or combine them into one track, it does not '
                    + 'change any sequence, and nothing is deleted. The other tracks keep '
                    + 'their order and are moved down to make room.',
                needs: 'track',
                params: {
                    tracks: {
                        type: 'string',
                        about: 'the tracks to put together, by name, comma separated, in the '
                            + 'order the request names them ("spag9_mRNA, MAPK8IP3_mRNA"). Omit '
                            + 'for the selected tracks'
                    },
                    which: {
                        type: 'enum', values: ['mrna'],
                        about: 'set to mrna for a request about THE mRNA TRACKS as a group '
                            + '("compare the proteins between the mRNA tracks", "the mRNA '
                            + 'tracks"), instead of naming them one by one. A track counts as '
                            + 'mRNA when its name says so or when it has no introns'
                    }
                },
                run: async (a) => {
                    const ts = comparands(a);
                    if (ts.length < 2) {
                        result('Name two or more tracks to put together.');
                        return;
                    }
                    const r = await exec('baja/bio/put-tracks-together.js', graph, ts, {});
                    if (r && r.error) result(r.error);
                    return r;
                },
                preview: (a) => {
                    const ts = comparands(a);
                    const names = ts.map((t) => t.name || 'a track');
                    return 'put ' + (names.length ? names.join(' and ') : 'the tracks')
                        + ' next to each other, lined up from the same origin';
                },
                argBlocker: (a) => {
                    const ts = comparands(a);
                    if (ts.length < 2) {
                        return ts.length
                            ? 'two tracks are needed: only ' + (ts[0].name || 'one') + ' could be identified'
                            : 'name the tracks to put together: none could be identified';
                    }
                    return '';
                }
            },

            {
                // "left justify all" was turned down with "the editor does not have an
                // operation to align track left edges", which was true. put_tracks_together
                // does align left edges, but it also STACKS the tracks it is given, so it is
                // the answer to "put these next to each other" and not to this: the vertical
                // order is something the user arranged.
                name: 'align_tracks',
                summary: 'LINE THE TRACKS UP DOWN THE LEFT: every track is given the same '
                    + 'left edge, so they all start at the same place across. This is the '
                    + 'answer to "left justify all", "left justify the tracks", "align the '
                    + 'tracks", "line up the left edges", "line them all up", "start them all '
                    + 'at the same place", "align the tracks horizontally", and to "right '
                    + 'justify" with edge set to right. It MOVES tracks horizontally and '
                    + 'nothing else: nothing is stacked or reordered, no vertical position '
                    + 'changes, no sequence changes and nothing is deleted. Use '
                    + 'put_tracks_together instead when the request is to bring NAMED tracks '
                    + 'next to each other for comparison, which moves them vertically too.',
                needs: null,
                params: {
                    tracks: {
                        type: 'string',
                        about: 'the tracks to line up, by name, comma separated. Omit for ALL '
                            + 'tracks, which is what "left justify all" asks for'
                    },
                    same_scale: {
                        type: 'boolean',
                        about: 'also draw them at one scale, so the same offset in each sits '
                            + 'at the same place across. Set this when the request says to '
                            + 'line them up to compare or to read across them; leave it off '
                            + 'for a plain "left justify", which is about the left edge only'
                    }
                },
                run: async (a) => {
                    const named = ('' + ((a && a.tracks) || '')).trim();
                    const ts = named ? comparands(a) : null;
                    const r = await exec('baja/bio/align-tracks.js', graph,
                        (ts && ts.length) ? ts : null, { sameScale: !!(a && a.same_scale) });
                    if (r && r.error) { result(r.error); return r; }
                    if (r && r.text) result(r.text);
                    return r;
                },
                preview: (a) => {
                    const named = ('' + ((a && a.tracks) || '')).trim();
                    const ts = named ? comparands(a) : null;
                    const what = (ts && ts.length)
                        ? ts.map((t) => t.name || 'a track').join(' and ')
                        : 'every track';
                    return 'give ' + what + ' the same left edge'
                        + ((a && a.same_scale) ? ' and the same scale' : '')
                        + ', without moving anything up or down';
                }
            },

            {
                // COMPARING IS NOT SELECTING. "compare the sequences between exon 16 on both
                // tracks" was read as two selections, because selecting was the only thing in
                // the catalogue that mentioned a region on a track. The comparison existed all
                // along, on the Selection > Tracks > Compare menu, and could not be asked for.
                name: 'compare_sequences',
                summary: 'ALIGN THE SEQUENCES OR PROTEINS OF TWO OR MORE TRACKS AND REPORT THEIR IDENTITY: '
                    + 'a local alignment per pair, the percent identical, how much of each '
                    + 'sequence the alignment covers, and the alignment itself to read. This is '
                    + 'the answer to "compare these tracks", "compare the sequences", "how '
                    + 'similar are these two", "align these", "what is the identity between '
                    + 'them", "what is different between them", "compare the proteins between '
                    + 'the mRNA tracks". PEPTIDES, PROTEINS, ORFs AND TRANSLATIONS ARE THE '
                    + 'SAME QUESTION HERE, with mode=protein: "compare peptides between '
                    + 'track 1 and 3", "compare the ORFs of these two", "how alike are '
                    + 'their peptides", "do they translate to the same protein", "compare '
                    + 'the translations". It does NOT select anything: a '
                    + 'request to COMPARE is this operation, not a pair of selections. Name a '
                    + 'region (exon 16, the 3\u2019 UTR) to compare just that stretch of each '
                    + 'track, which is what a request mentioning one means.',
                needs: 'track',
                // NOT marked `answers`: that flag routes the card into the variant-question
                // path, which is a different thing entirely. This runs and opens its report.
                params: {
                    region: {
                        type: 'enum',
                        values: ['five_prime_utr', 'three_prime_utr', 'cds', 'transcript', 'exon', 'intron', 'coordinates'],
                        about: 'the stretch of each track to compare, when the request names '
                            + 'one ("exon 16 on both tracks"). Omit to compare whole sequences'
                    },
                    index: { type: 'number', about: 'which exon or intron, counting from 1 along the transcript' },
                    start: { type: 'number', about: 'with region=coordinates: the first base' },
                    end: { type: 'number', about: 'with region=coordinates: the last base' },
                    mode: {
                        type: 'enum', values: ['protein', 'nucleotide', 'coding'], default: 'protein',
                        about: 'protein compares the translated ORFs, and is what a request '
                            + 'about peptides, proteins, ORFs or translations means. It is the right default '
                            + 'for two genes. nucleotide compares the coding sequence, or the '
                            + 'track\u2019s own bases when it has no ORF. coding compares both '
                            + 'over the same residues and counts silent against replacing '
                            + 'changes. A named region is always compared as nucleotides'
                    },
                    tracks: {
                        type: 'string',
                        about: 'the tracks to compare, comma separated. Either by name, or by '
                            + 'where they sit on the canvas when the request says so: "track '
                            + '1, track 3" for "between track 1 and 3", and "first", '
                            + '"second", "third", "last" likewise. Omit for the selected '
                            + 'tracks, or when exactly two are open'
                    },
                    which: {
                        type: 'enum', values: ['mrna', 'all'],
                        about: 'set to mrna for a request about THE mRNA TRACKS as a group '
                            + '("compare the proteins between the mRNA tracks", "the mRNA '
                            + 'tracks"), instead of naming them one by one. A track counts as '
                            + 'mRNA when its name says so or when it has no introns. Set to '
                            + 'all for "on all tracks", "across all the tracks", "on every '
                            + 'track", which compares every track that is open'
                    }
                },
                run: async (a) => {
                    const ts = comparands(a);
                    if (ts.length < 2) {
                        result('Two tracks are needed to compare. Name them, or open two.');
                        return;
                    }
                    // SAYS THAT IT IS RUNNING. Comparing three tracks is three alignments on
                    // the server, each of a whole protein, and this said nothing at all until
                    // the report opened: a long silence is indistinguishable from a dead
                    // click, and the honest answer to "is it working" was only available once
                    // it had finished working. Every other long operation in the catalogue
                    // puts the panel up; this one did not.
                    let W = null;
                    try {
                        W = await exec('baja/lib/working.js',
                            'Comparing ' + ts.map((x) => x.name || 'a track').join(', '),
                            a.region
                                ? ('Over ' + ('' + a.region).replace(/_/g, ' ')
                                    + ((a.index != null) ? (' ' + a.index) : '') + ' of each.')
                                : 'One alignment per pair.');
                    } catch (e) { W = null; }
                    const step = (m) => { try { if (W) W.step(m); } catch (e) { } };
                    const stop = () => { try { if (W) W.done(); } catch (e) { } };
                    const giveUp = (m) => { try { if (W) W.fail(m); } catch (e) { } };
                    // One region per track, resolved on each track's own coordinates: exon 16
                    // of one transcript is not at the same place as exon 16 of another, and
                    // comparing one track's exon against the other's whole sequence would
                    // report a believable number for the wrong question.
                    let ranges = [];
                    const missing = [];
                    if (a.region) {
                        for (const t of ts) {
                            step('Reading ' + ('' + a.region).replace(/_/g, ' ')
                                + ((a.index != null) ? (' ' + a.index) : '')
                                + ' on ' + (t.name || 'a track'));
                            const R = await regionsOf(t);
                            const r = R ? R.resolve(a) : { error: 'no regions' };
                            if (r.error) { missing.push((t.name || 'a track') + ': ' + r.error); ranges.push(null); }
                            else ranges.push({ start: r.start, end: r.end, label: r.label });
                        }
                        if (missing.length) {
                            giveUp('Cannot compare that region: ' + missing.join('; '));
                            result('Cannot compare that region: ' + missing.join('; '));
                            return;
                        }
                    }
                    // PROTEINS GO TO THE BACKEND ALIGNER. The in-browser one is a plain
                    // Smith-Waterman; the Python one is Biopython with BLOSUM62 and the
                    // blastp gap costs, so its numbers are comparable with what the user
                    // reads anywhere else. Whole proteins only: a named region is a stretch
                    // of DNA and has no peptide of its own.
                    const wantsProtein = ((a.mode || 'protein') === 'protein') && !a.region;
                    if (wantsProtein) {
                        const r = await exec('baja/bio/protein/compare-proteins.js', graph, ts,
                            { onStep: step });
                        // A backend that cannot be reached is a reason to fall back, not to
                        // fail: the browser can still answer the question, and the panel says
                        // which aligner ran.
                        if (r && !r.unavailable) {
                            stop();
                            if (r.error) result(r.error);
                            return r;
                        }
                        // The fallback is a different wait, and a panel that still reads
                        // "aligning on the server" while the browser does it is lying.
                        step('The server did not answer \u00b7 aligning here instead');
                    }
                    step('Aligning ' + ts.length + ' track' + (ts.length === 1 ? '' : 's') + ' here');
                    try {
                        const out = await exec('baja/manchester/menu/compare-track-sequences.js', graph, ts,
                            { mode: (a.mode || 'protein'), ranges: ranges });
                        stop();
                        return out;
                    } catch (e) {
                        giveUp('The comparison failed: ' + (e && e.message ? e.message : e));
                        throw e;
                    }
                },
                preview: (a) => {
                    const ts = comparands(a);
                    const names = ts.map((t) => t.name || 'a track');
                    const what = a.region
                        ? (('' + a.region).replace(/_/g, ' ') + ((a.index != null) ? (' ' + a.index) : ''))
                        : ({ protein: 'the translated ORFs', coding: 'the coding sequences' }[a.mode] || 'the sequences');
                    // "DNM1, DNM3 and DNM3-208", not "DNM1 and DNM3 and DNM3-208": this card
                    // is the only place the user sees which tracks are about to be compared,
                    // so it has to read like a list of them.
                    const listed = names.length < 2 ? (names[0] || 'the tracks')
                        : (names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]);
                    return 'compare ' + what + ' of ' + (names.length ? listed : 'the tracks')
                        + ' and report the identity between them';
                },
                argBlocker: (a) => {
                    const ts = comparands(a);
                    if (ts.length < 2) {
                        // Say what IS open: "none could be identified" with three tracks on
                        // screen reads as the editor having lost them.
                        const open = tracks();
                        return ts.length
                            ? 'two tracks are needed to compare: only ' + (ts[0].name || 'one') + ' is here'
                            : (open.length
                                ? ('two tracks are needed to compare, and none of these matched: '
                                    + open.map((x) => x.name || '(unnamed)').join(', '))
                                : 'two tracks are needed to compare, and none are open');
                    }
                    return '';
                }
            },

            {
                // WHAT IS PUBLISHED TO BE IN THIS STRETCH. Everything else in the catalogue
                // computes from the sequence on screen. This one asks the literature, which
                // means its answers can be wrong in a way a model cannot be: so each claim
                // has to arrive with the publication's own sequence for the feature, that
                // sequence is searched for in the selection, and only what is found is
                // drawn. The rest is reported as unplaceable rather than quietly omitted.
                name: 'knowledge_layer',
                summary: 'ASK WHAT THE LITERATURE SAYS IS INSIDE THE SELECTED STRETCH AND DRAW '
                    + 'WHAT CAN BE VERIFIED AGAINST THE SEQUENCE. This is the answer to "what '
                    + 'is known about this intron", "what is published in this region", '
                    + '"annotate this selection from the literature", "find the cryptic exon '
                    + 'sites described in papers here", "build a knowledge layer", "what have '
                    + 'people found in this stretch". It searches publications, and every '
                    + 'feature it returns is placed by finding that publication\u2019s own '
                    + 'sequence in the selected stretch: claims whose sequence is not there are '
                    + 'reported, never drawn at a stated coordinate. It is NOT a prediction '
                    + 'from the sequence, which is what the splicing and cryptic exon models '
                    + 'are for, and it changes nothing on the track: the result is a removable '
                    + 'layer of published claims.',
                needs: 'selection',
                params: {
                    features: {
                        type: 'number', default: 12,
                        about: 'how many features to ask for at most, 1 to 25'
                    }
                },
                run: async (a) => {
                    const t = oneTrack();
                    if (!t || !hasSel(t)) { result('Select a stretch of sequence first.'); return; }
                    const r2 = rangeOf(t);
                    return await exec('baja/bio/knowledge/region-knowledge.js', graph, t,
                        { xi: r2.start, xf: r2.end }, { max_features: a.features });
                },
                preview: (a) => {
                    const t = oneTrack();
                    const n = (t && hasSel(t)) ? (rangeOf(t).end - rangeOf(t).start + 1) : 0;
                    return 'ask what the literature says is inside the selected '
                        + (n ? (n + ' nt of ' + (t.name || 'the track')) : 'stretch')
                        + ', and draw the claims whose sequence is actually there';
                },
                argBlocker: () => {
                    const t = oneTrack();
                    if (!t) return 'no track is selected';
                    if (!hasSel(t)) return 'nothing is selected: this asks about a stretch of '
                        + 'sequence, so select one first';
                    return '';
                }
            },

            {
                // WHERE COULD A CRYPTIC EXON START, ASKED OF ONE GENE AND NOTHING ELSE.
                // "cryptic exons" went to plan_peptide_rescue, which owns the phrase for a
                // good reason -- inducing one is how it rescues a peptide -- but that needs
                // TWO tracks, so a person with one gene open and a plain question got a
                // refusal about a missing second track. The question they asked has an
                // answer, and this is it: the intronic acceptor positions of this gene,
                // ranked against each other.
                name: 'rank_acceptor_candidates',
                summary: 'RANK THE INTRONIC ACCEPTOR POSITIONS OF ONE GENE BY SPLICE STRENGTH, '
                    + 'as a shortlist of where a cryptic exon could begin. This is the answer to '
                    + '"find the cryptic exons in STMN2", "where could a cryptic exon start", '
                    + '"cryptic exons", "candidate cryptic acceptors", "what are the possible '
                    + 'cryptic splice sites here", "score the intronic acceptors", asked of a '
                    + 'SINGLE track with nothing to compare it to. It ranks and does not '
                    + 'threshold, because the model\u2019s score cannot carry a cutoff: the true '
                    + 'cryptic acceptor is in the top 25 for about half of genes and the top 10 '
                    + 'for about 29%. It does NOT identify cryptic exons, confirm one, or say '
                    + 'the spliceosome uses a site: it says which positions the sequence best '
                    + 'supports. It does not pair an acceptor with a donor to propose a whole '
                    + 'exon, and it cannot see a site sitting on an annotated exon edge. When '
                    + 'the request is instead to make one track\u2019s protein match ANOTHER '
                    + 'track\u2019s, that is plan_peptide_rescue and it needs both tracks open.',
                needs: 'track',
                params: {
                    top: {
                        type: 'number',
                        about: 'how many candidates to return, best first; 25 by default'
                    }
                },
                run: async (a) => {
                    const t = oneTrack();
                    if (!t) { result('Which track? Click one first.'); return; }
                    return exec('baja/bio/splicing/acceptor-candidates-view.js',
                        graph, genegraph_panel_layout, t, { top: (a && a.top) ? +a.top : 25 });
                },
                preview: (a) => {
                    const t = oneTrack();
                    return 'rank the intronic acceptor positions of '
                        + (t ? (t.name || 'the track') : 'a track you pick')
                        + ' by splice strength, best ' + ((a && a.top) ? +a.top : 25) + ' first';
                }
            },

            {
                // THE SECOND HALF OF A RANKED ACCEPTOR. rank_acceptor_candidates says where an
                // exon could begin; the question straight after it, every time, is what that
                // would do to the protein. That answer existed only one site at a time, by
                // clicking an arc, so a person looking at ten candidates had to click ten
                // times and hold the answers in their head.
                name: 'show_potential_exons',
                summary: 'DRAW THE EXONS THE CANDIDATE ACCEPTORS WOULD MAKE, ON THE TRACK, '
                    + 'COLOURED BY WHAT EACH WOULD DO TO THE MESSAGE. This is the answer to '
                    + '"show me the potential exons", "what would these acceptor sites '
                    + 'actually make", "add a layer with the possible cryptic exons", "what is '
                    + 'the impact of these acceptor sites", "which of these candidates are in '
                    + 'frame". Each candidate acceptor is closed with the best-scoring donor '
                    + 'the site model puts within cassette-exon distance after it, translated, '
                    + 'and drawn as a band: green in frame, amber in frame with a stop NMD '
                    + 'would find, red a frameshift. It reuses the candidate layer already on '
                    + 'the track when there is one, and ranks the acceptors itself when there '
                    + 'is not. It does NOT say any exon is used: no reads are involved and '
                    + 'every band is a proposal.',
                needs: 'track',
                params: {
                    top: {
                        type: 'number',
                        about: 'how many of the top candidates to close into exons; 10 by default'
                    }
                },
                run: async (a) => {
                    const t = oneTrack();
                    if (!t) { result('Which track? Click one first.'); return; }
                    return exec('baja/bio/splicing/potential-exons-layer.js',
                        graph, genegraph_panel_layout, t, { top: (a && a.top) ? +a.top : 10 });
                },
                preview: (a) => {
                    const t = oneTrack();
                    return 'draw the exons the top ' + ((a && a.top) ? +a.top : 10)
                        + ' candidate acceptors of '
                        + (t ? (t.name || 'the track') : 'a track you pick')
                        + ' would make, coloured by frame and NMD';
                }
            },

            {
                // THE QUESTION AFTER "HOW ALIKE ARE THEY". Two paralogues on the canvas and
                // a comparison between them raises the next question immediately: what
                // would have to change for this one to make that one's protein. Every
                // answer is a splicing edit, which is a thing an ASO can be made to do, so
                // it is a design question rather than an observation, and it had no
                // operation at all.
                name: 'plan_peptide_rescue',
                summary: 'WORK OUT WHICH EXONS OF ONE TRACK TO LOSE OR KEEP, AND WHICH CRYPTIC '
                    + 'EXONS TO INDUCE IN ITS INTRONS, SO THAT WHAT IT TRANSLATES BEST MATCHES '
                    + 'ANOTHER TRACK\u2019S PROTEIN. This is the answer to "how do I make DNM3 '
                    + 'translate like DNM1", "which exons should I skip to match the other '
                    + 'protein", "what would have to change for these to make the same '
                    + 'peptide", "maximize the peptide similarity between these two", "which '
                    + 'cryptic exons could I induce", "plan an exon-skipping strategy against '
                    + 'this paralogue". It searches skipping an exon, inducing a cryptic exon '
                    + 'from intronic sequence, shifting an acceptor and retaining an intron, '
                    + 'keeps only transcripts that stay in frame with no premature stop, and '
                    + 'ranks the plans. It does NOT compare the two as they stand, which is '
                    + 'compare_sequences, and it changes nothing: the plans are proposals.',
                needs: 'track',
                params: {
                    source: {
                        type: 'string',
                        about: 'the track whose protein is the TARGET TO COPY, by name or by '
                            + 'position ("track 1", "the first track")'
                    },
                    into: {
                        type: 'string',
                        about: 'the track to be EDITED, whose exons are what the plan changes, '
                            + 'by name or by position. "make DNM3 translate like DNM1" has '
                            + 'source=DNM1 and into=DNM3'
                    },
                    max_edits: {
                        type: 'number', default: 4,
                        about: 'how many edits one plan may stack, 1 to 8. Fewer is a simpler '
                            + 'strategy to build'
                    }
                },
                run: async (a) => {
                    const pair = rescuePair(a);
                    if (!pair) { result('Two tracks are needed: one to copy, one to edit.'); return; }
                    let W = null;
                    try {
                        W = await exec('baja/lib/working.js',
                            'Planning ' + (pair.into.name || 'the target') + ' against '
                                + (pair.source.name || 'the source'),
                            'Translating every edit and ranking what it makes.');
                    } catch (e) { W = null; }
                    const step = (mm) => { try { if (W) W.step(mm); } catch (e) { } };
                    try {
                        const r = await exec('baja/bio/splicing/exon-plan-search.js',
                            pair.source, pair.into,
                            { onStep: step, max_edits: a.max_edits });
                        if (!r || !r.ok) {
                            const why = (r && r.reason) || 'the search did not run';
                            try { if (W) W.fail(why); } catch (e) { }
                            result(why);
                            return r;
                        }
                        if (!r.plans.length) {
                            try { if (W) W.done(); } catch (e) { }
                            // NOTHING BETTER IS AN ANSWER. It says the target cannot be
                            // brought closer by splicing alone, which is worth knowing and
                            // is not a failure of the search.
                            result('No splicing edit improves the fit: ' + (pair.into.name || 'the target')
                                + ' is already as close to ' + (pair.source.name || 'the source')
                                + ' as skipping, inducing, shifting or retaining can bring it ('
                                + (100 * r.baseline.fit).toFixed(1) + '%).');
                            return r;
                        }
                        step('Drawing ' + r.plans.length + ' plans');
                        try { await exec('baja/bio/splicing/exon-plan-view.js', r); } catch (e) { }
                        try { if (W) W.done(); } catch (e) { }
                        result((pair.into.name || 'the target') + ': ' + r.plans.length + ' plan'
                            + (r.plans.length === 1 ? '' : 's') + ', best '
                            + (100 * r.plans[0].fit).toFixed(1) + '% fit from '
                            + (100 * r.baseline.fit).toFixed(1) + '%.');
                        return r;
                    } catch (e) {
                        try { if (W) W.fail('The plan search failed: ' + ((e && e.message) || e)); } catch (e2) { }
                        throw e;
                    }
                },
                preview: (a) => {
                    const pair = rescuePair(a);
                    if (!pair) return 'work out which exons to lose or induce to match the other '
                        + 'protein, once you say which track is which';
                    return 'work out which exons of ' + (pair.into.name || 'the target')
                        + ' to lose or keep, and which cryptic exons to induce in its introns, so it '
                        + 'translates as close as possible to ' + (pair.source.name || 'the source');
                },
                // THREE TRACKS OPEN IS NOT TOO LITTLE INFORMATION, it is too much to assume
                // from. The request that names neither used to end at "these did not resolve
                // to two: DNM3, DNM3_mRNA, DNM1" -- a refusal listing the very tracks it
                // could have offered. Every ordered pair is a question this operation can
                // answer, and which way round matters, so both directions are offered and
                // each says plainly which track it would edit.
                choices: (a) => {
                    if (a && a.__pair) return [];
                    if (rescuePair(a)) return [];
                    const open = tracks();
                    if (open.length < 2) return [];
                    const named = (a && a.source) ? matchTrack('' + a.source) : null;
                    const namedInto = (a && a.into) ? matchTrack('' + a.into) : null;
                    const out = [];
                    for (const src of open) {
                        for (const into of open) {
                            if (src === into) continue;
                            if (named && src !== named) continue;
                            if (namedInto && into !== namedInto) continue;
                            out.push({
                                label: 'copy ' + (src.name || 'a track') + ' \u2192 edit ' + (into.name || 'a track'),
                                detail: (into.name || 'the second') + ' is the one whose exons the plan changes',
                                args: Object.assign({}, a, { __pair: { source: src, into: into } })
                            });
                        }
                    }
                    return out.slice(0, 12);
                },
                choiceTitle: () => 'Which protein is being copied, and which track is edited?',
                argBlocker: (a) => {
                    const pair = rescuePair(a);
                    if (pair) return '';
                    // With tracks open there are choices to offer, and a blocker would hide
                    // them: the card shows one or the other, never both.
                    if (tracks().length >= 2) return '';
                    return 'two tracks are needed, one to copy and one to edit, and '
                        + (tracks().length ? 'only one is open' : 'none are open');
                }
            },

            {
                // THE LOG IS ASKED FOR IN THE SAME BOX IT RECORDS, which is the only
                // place someone trying to remember a sentence is already looking. The
                // link under the input opens the same window.
                name: 'prompt_log',
                summary: 'SHOW WHAT HAS BEEN ASKED OF THE EDITOR: every request typed into '
                    + 'this box on this machine, when it was asked, what it was read as, '
                    + 'and how much of it ran, with a Run again button on each and the whole '
                    + 'list downloadable. The answer to "what have I asked for", "show the '
                    + 'prompt log", "show my history", "what did I run earlier", "repeat '
                    + 'that last command", "run that again". RUNNING ONE AGAIN RE-READS the '
                    + 'sentence against the canvas as it is now rather than replaying the '
                    + 'old steps, so a repeat cannot quietly act on tracks or a selection '
                    + 'that have since changed. The log is a record of REQUESTS, not of what '
                    + 'they did to the data: it is not an undo history.',
                run: async () => {
                    const L = await exec('baja/lib/prompt-log.js');
                    return L.open(graph, genegraph_panel_layout);
                },
                preview: () => 'Show the log of what you have asked for'
            },

            {
                // TYPING "BOOKMARKS" SHOWS THE PANEL. Asking the box for them used to come
                // back as not-something-we-do while three different bookmark surfaces were
                // sitting in the editor, because none of them was promptable. toggle: false
                // on purpose: a request to SHOW the panel must never be answered by hiding
                // the one that happens to be up.
                name: 'bookmarks',
                summary: 'SHOW THE BOOKMARK PANEL: the saved camera views of this design, a '
                    + 'click to fly to one, and the means to save the view you are looking '
                    + 'at, rename a view, or delete one. The answer to "bookmarks", "show '
                    + 'the bookmarks", "show my saved views", "save this view", "where are '
                    + 'my bookmarks", "dock the bookmarks", "bookmark panel". Bookmarks are '
                    + 'CAMERA POSITIONS kept with the design, so they travel with the file '
                    + 'and with a share of it. This is not the browser bookmarks, and not a '
                    + 'saved set of tracks, layers or variants: it is where the camera was '
                    + 'looking and how far in.',
                params: {
                    where: {
                        type: 'enum', values: ['corner', 'bottom', 'window'], default: 'corner',
                        about: 'corner floats it in the lower-left over the canvas, which is '
                            + 'what a plain "bookmarks" means: it is the panel itself, it needs '
                            + 'nothing else to open first, and it leaves the canvas visible '
                            + 'behind it. bottom docks it in the bottom panel as a control '
                            + 'panel, for "dock the bookmarks"; window opens it as a main '
                            + 'window on its own, for "open the bookmarks window"'
                    }
                },
                // THE CORNER IS WHAT A PLAIN REQUEST MEANS. This defaulted to the bottom
                // panel, on the reading that "show the panel" meant the control panel docked
                // under the canvas. It does not: the panel IS the thing in the corner, and
                // that is what typing bookmarks should put on the screen. The dock and the
                // window are still a word away, and the panel header moves between all three.
                run: async (a) => exec('baja/manchester/menu/bookmark-panel.js', graph,
                    genegraph_panel_layout,
                    {
                        where: (a && a.where === 'bottom') ? 'bottom'
                            : ((a && a.where === 'window') ? 'window' : 'float'),
                        toggle: false
                    }),
                preview: (a) => 'Show the bookmarks'
                    + ((a && a.where === 'bottom') ? ' in the bottom panel'
                        : ((a && a.where === 'window') ? ' as a window' : ' in the corner'))
            },

            {
                // THE PLAIN THINGS YOU DO TO A LAYER. Greying one was promptable and
                // hiding one was not, which left "hide the RBP layers" answered with
                // "nothing in the editor does that" while the layer menu has had a Hide
                // row all along. Three distinct things live here and the summary keeps
                // them apart, because a user who asks to hide a layer and gets it removed
                // has lost a computation.
                name: 'layer_visibility',
                summary: 'HIDE OR SHOW LAYERS: stop drawing them, or draw them again. This '
                    + 'is the answer to "hide the RBP layers", "turn off the conservation '
                    + 'layer", "show that layer again", "hide every layer on DNM3", "bring '
                    + 'the layers back". A hidden layer stays on the track and stays in the '
                    + 'list; nothing is recomputed when it comes back. THIS IS NOT GREYING '
                    + '(focus_layer keeps a layer drawn but faint so something can be read '
                    + 'over it) AND NOT REMOVING (remove_layers takes it off the track and '
                    + 'it has to be computed again). A request to fade, mute or grey is '
                    + 'focus_layer; a request to delete or get rid of is remove_layers.',
                needs: 'track',
                params: {
                    action: {
                        type: 'enum', values: ['hide', 'show', 'hide_all', 'show_all'],
                        default: 'hide',
                        about: 'hide or show the layers named in match; hide_all or show_all '
                            + 'for every layer in scope, which is what "hide all the layers" '
                            + 'means'
                    },
                    match: {
                        type: 'string',
                        about: 'the layer, by name or part of one, as canvas_now lists it. '
                            + 'Not needed for hide_all or show_all'
                    },
                    track: {
                        type: 'string',
                        about: 'limit it to one track, by name. Omit for every open track'
                    }
                },
                run: async (a) => exec('baja/bio/layers/layer-ops.js', graph, {
                    action: a.action || 'hide', match: a.match, track: a.track
                }),
                preview: (a) => ((a.action === 'show' || a.action === 'show_all') ? 'Show ' : 'Hide ')
                    + (a.match ? ('layers matching ' + a.match) : 'every layer')
                    + (a.track ? (' on ' + a.track) : '')
            },

            {
                // A LAYER'S COLOUR IS HOW IT IS TOLD APART, and with a dozen on a track the
                // palette runs out. Promptable because the alternative is a menu press per
                // layer, and the request is usually about several at once ("make all the
                // RBP layers grey-blue").
                name: 'color_layer',
                summary: 'RECOLOUR LAYERS. The answer to "make the PSI layer orange", '
                    + '"colour the RBP layers blue", "change that layer\u2019s colour", '
                    + '"make the similarity layer red". Takes a CSS colour: a name (orange, '
                    + 'teal) or #rrggbb. Every layer whose name matches is recoloured, so a '
                    + 'partial name is how several are done at once.',
                needs: 'track',
                params: {
                    match: { type: 'string', about: 'the layer, by name or part of one' },
                    color: { type: 'string', about: 'the colour, as a CSS name or #rrggbb' },
                    track: { type: 'string', about: 'limit it to one track, by name' }
                },
                run: async (a) => exec('baja/bio/layers/layer-ops.js', graph, {
                    action: 'color', match: a.match, color: a.color, track: a.track
                }),
                preview: (a) => 'Colour ' + (a.match || 'layers') + ' ' + (a.color || '')
            },

            {
                // THE NAME IS THE HANDLE. Every other layer command matches on it, and the
                // generated ones (DNM3_3utr_SIM70_W12_60_vs_DNM1_3utr) say what they are
                // but are not what anyone would call them.
                name: 'rename_layer',
                summary: 'RENAME A LAYER. The answer to "call that layer the FUS sites", '
                    + '"rename the similarity layer", "give this layer a better name". One '
                    + 'layer at a time: two layers sharing a name make a list nobody can '
                    + 'read and every later command ambiguous, so a match that hits several '
                    + 'is refused and says which ones it hit.',
                needs: 'track',
                params: {
                    match: { type: 'string', about: 'the layer to rename, by name or part of one' },
                    name: { type: 'string', about: 'what it should be called' },
                    track: { type: 'string', about: 'limit it to one track, by name' }
                },
                run: async (a) => exec('baja/bio/layers/layer-ops.js', graph, {
                    action: 'rename', match: a.match, name: a.name, track: a.track
                }),
                preview: (a) => 'Rename ' + (a.match || 'a layer') + ' to ' + (a.name || '?')
            },

            {
                // DRAW ORDER DECIDES WHAT IS READABLE when layers overlap, and on a busy
                // track that is most of them.
                name: 'layer_draw_order',
                summary: 'MOVE A LAYER IN THE DRAW ORDER, so it is drawn over or under the '
                    + 'others. The answer to "bring the sites layer to the front", "put that '
                    + 'layer behind the others", "move the domains layer forward", "send the '
                    + 'conservation layer to the back". The front layer is drawn last and is '
                    + 'the one on top; the rows under a track name list the front one first.',
                needs: 'track',
                params: {
                    match: { type: 'string', about: 'the layer, by name or part of one' },
                    action: {
                        type: 'enum', values: ['front', 'back', 'forward', 'backward'],
                        default: 'front',
                        about: 'front and back go all the way; forward and backward move it '
                            + 'one place'
                    },
                    track: { type: 'string', about: 'limit it to one track, by name' }
                },
                run: async (a) => exec('baja/bio/layers/layer-ops.js', graph, {
                    action: a.action || 'front', match: a.match, track: a.track
                }),
                preview: (a) => 'Move ' + (a.match || 'a layer') + ' ' + (a.action || 'front')
            },

            {
                // WHAT IS ACTUALLY ON THIS TRACK. Every other layer command matches by
                // name, so a user who cannot see the names cannot use any of them, and the
                // rows under a track name are truncated on a busy track.
                name: 'list_layers',
                summary: 'LIST THE LAYERS on a track or on every track, in draw order, '
                    + 'saying which are hidden and which are greyed. The answer to "what '
                    + 'layers are on this track", "which layers do I have", "list the '
                    + 'layers", "what is on DNM3". Useful before any other layer command, '
                    + 'because those match on the name.',
                needs: 'track',
                params: {
                    track: { type: 'string', about: 'one track by name; omit for all of them' }
                },
                run: async (a) => exec('baja/bio/layers/layer-ops.js', graph, {
                    action: 'list', track: a.track
                }),
                preview: (a) => 'List the layers on ' + (a.track || 'every track')
            },

            {
                // WHERE ELSE DOES THIS STRETCH OCCUR. The comparison has been on the
                // selection menu for a while and was not promptable, so the typed form of
                // the same question came back as nothing in the editor doing it.
                name: 'compare_selection_across_track',
                summary: 'TAKE THE SELECTED STRETCH AND FIND WHERE ELSE IT OCCURS, base '
                    + 'against base, on this track or on another one, drawing the matches '
                    + 'as a layer and joining each to where it came from with a line. The '
                    + 'answer to "where else does this sequence occur", "find this stretch '
                    + 'on DNM3", "compare this selection across the track", "is this '
                    + 'repeated anywhere", "does DNM3 carry this sequence". NEEDS A '
                    + 'SELECTION: it compares what is selected, not a named region. The '
                    + 'comparison is UNGAPPED, so a copy carrying an insertion or deletion '
                    + 'reads as two shorter matches. IN A WINDOW (window=<nt>) a stretch of '
                    + 'that size is slid along the selection instead of laying the whole of '
                    + 'it down at once, which is what finds a short conserved patch inside '
                    + 'a long selection: as one block it is averaged away and comes back as '
                    + 'no match at all. Different from compare_sequences, which aligns two '
                    + 'whole tracks and reports one identity.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'the track the SELECTION is on. Omit for the selected one'
                    },
                    against: {
                        type: 'string',
                        about: 'the track to scan, by name. Omit to scan the same track the '
                            + 'selection is on'
                    },
                    min_identity: {
                        type: 'number', default: 0.5,
                        about: 'the lowest identity to keep, 0 to 1. 0.7 for "70% or better"'
                    },
                    window: {
                        type: 'number',
                        about: 'compare in a window of this many bases slid along the '
                            + 'selection, rather than the whole selection at once. Only when '
                            + 'the request asks for it ("in 60 nt windows", "find short '
                            + 'conserved patches")'
                    }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) { result('Which track is the selection on? Name it, or click one first.'); return; }
                    let range = null;
                    try { range = hasSel(t) ? rangeOf(t) : null; } catch (e) { range = null; }
                    if (!range) {
                        result('Nothing is selected on ' + ((t && t.name) || 'that track') + '. '
                            + 'This compares the SELECTED stretch, so select one first.');
                        return;
                    }
                    const other = a.against ? matchTrack(a.against) : null;
                    if (a.against && !other) {
                        result('No track here is called ' + a.against + '.');
                        return;
                    }
                    return exec('baja/bio/compare/selection-similarity.js', graph, t, range, {
                        min: (a.min_identity == null ? 0.5 : a.min_identity),
                        against: other || undefined,
                        window: (a.window == null ? null : a.window)
                    });
                },
                preview: (a) => 'Find the selected stretch'
                    + (a.against ? (' on ' + a.against) : ' elsewhere on the same track')
                    + (a.window ? (', in ' + a.window + ' nt windows') : '')
            },

            {
                // THE LINES ARE NOT A LAYER and nothing in the layer list reaches them, so
                // without this the only way to be rid of a set of them is to press one and
                // use its own menu.
                name: 'remove_track_links',
                summary: 'TAKE THE LINES BETWEEN TRACKS OFF THE CANVAS: the curves joining a '
                    + 'match on one track to where it came from on another. The answer to '
                    + '"remove the lines", "clear the connections between the tracks", "get '
                    + 'rid of the links", "take the comparison lines off" AND to "remove the '
                    + 'graph layer" or "remove all graph layers", which is what the menu on '
                    + 'each line calls them: a GRAPH LAYER IS A SET OF THESE LINES, drawn on '
                    + 'the graph rather than on a track. It is NOT a track layer and this is '
                    + 'NOT remove_layers: a request naming graph layers must never be read as '
                    + 'the layers on the tracks, which are different work and are not coming '
                    + 'back. The layers the lines were drawn for are left alone; removing '
                    + 'those is remove_layers.',
                needs: 'track',
                run: async () => {
                    let n = 0;
                    for (const owner of [graph, graph && graph.graph]) {
                        try {
                            const lp = owner && owner.__linkPainters;
                            if (lp && lp.length) { n += lp.length; owner.__linkPainters = []; }
                        } catch (e) { }
                        // AND OUT OF THE DOCUMENT. The lines are kept twice -- live painters
                        // and a plain record that is what gets saved -- so clearing only the
                        // painters takes them off the screen and brings them all back the
                        // next time the file is opened.
                        try { if (owner && owner.__linkSets) owner.__linkSets = []; } catch (e) { }
                    }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    result(n ? ('Removed ' + n + ' set' + (n === 1 ? '' : 's') + ' of lines between '
                        + 'tracks. The layers they were drawn for are still there.')
                        : 'There are no lines between tracks on the canvas.');
                    return { ok: true, removed: n };
                },
                preview: () => 'Remove the lines drawn between tracks'
            },

            {
                // THE THING YOU ALREADY KNOW, PUT ON THE TRACK. Every shape in this editor
                // came from a file, a database or a scan, so "draw an annotation on DNM3"
                // was answered, correctly, with "not something the editor can do". What was
                // missing is the commonest annotation of all: the one in the user's head.
                name: 'draw_annotation',
                summary: 'DRAW A FEATURE YOU DESCRIBE IN WORDS onto a track. The answer to '
                    + '"draw an annotation on DNM3", "mark the poison exon", "put the '
                    + 'alternative 5\u2032 splice site on this transcript", "annotate the PUM1 '
                    + 'site in the 3\u2032 UTR", "show me where the NMD-inducing exon is". '
                    + 'WITH NO DESCRIPTION GIVEN it asks for one in a box, which is the usual '
                    + 'way in: the sentence is the input. WHAT IT DRAWS IS A READING, NOT A '
                    + 'MEASUREMENT: a language model reads the sentence against this '
                    + 'transcript and names the exon, intron, UTR or annotation the feature '
                    + 'sits in, and the editor turns that into a position. It is not allowed '
                    + 'to pick coordinates itself. Each band carries how sure the model is, '
                    + 'filled for documented and outlined for inferred, with its reason in '
                    + 'the layer help. Nothing is scanned, scored or checked against a '
                    + 'database, so this is not how to FIND a motif or a splice site: that is '
                    + 'load_protein_motifs, rbp_profile or the splicing scans.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    },
                    description: {
                        type: 'string',
                        about: 'what is there, in the user\u2019s own words, when the request '
                            + 'already says it ("the poison exon", "a regulated alternative '
                            + '5\u2032 splice site that routes the transcript to NMD"). Omit '
                            + 'to be asked for it in a box'
                    }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    return exec('baja/bio/annotate/annotation-from-prompt.js', graph, t,
                        { text: a.description || '' });
                },
                preview: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    return 'Draw ' + (a.description ? ('\u201c' + a.description + '\u201d')
                        : 'something you describe') + ' on ' + ((t && t.name) || 'the selected track');
                }
            },

            {
                // THE OTHER HALF OF THE SAME QUESTION. A variant in a UTR has no protein
                // motifs to change, and UTR variants are most of what gets loaded here, so
                // a motif question answered only in protein space is answered for a
                // minority of the variants on screen.
                name: 'nucleotide_motif_impact',
                summary: 'WHAT THE VARIANTS DO TO THE SEQUENCE ELEMENTS IN THE MESSAGE: a '
                    + 'polyadenylation signal, an AU-rich element, a Pumilio site, a CPE, a '
                    + 'cryptic splice donor, a Kozak context, each compared before and after '
                    + 'the substitution and reported as gained, lost or already there. The '
                    + 'answer to "what nucleotide motifs do these variants create", "does '
                    + 'this variant make a new polyA signal", "what RNA elements does this '
                    + 'change", "does it break the AU-rich element". THIS IS THE NUCLEOTIDE '
                    + 'HALF; motif_impact_report is the protein half (ELM motifs of the '
                    + 'translation). A variant in a UTR or an intron has only this one. '
                    + 'These are PATTERN MATCHES from a small named catalogue and nothing '
                    + 'here is scored, which the report says on every row.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    },
                    window: {
                        type: 'number', default: 30,
                        about: 'how many bases either side of each variant to compare, 8 to 200'
                    }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const r = await exec('baja/bio/rna/nucleotide-motif-impact.js', graph, t,
                        { window: a.window });
                    if (!r || !r.ok) return r;
                    return exec('baja/bio/protein/motif-impact-view.js', graph, t, {
                        result: r, units: 'nt',
                        title: 'Sequence element impact \u00b7 ' + ((t && t.name) || 'track')
                    });
                },
                preview: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    let n = 0;
                    try { n = ((t && t.snpindels) || []).length; } catch (e) { n = 0; }
                    return 'Compare the sequence around ' + (n || 'the') + ' variant'
                        + (n === 1 ? '' : 's') + ' on ' + ((t && t.name) || 'the selected track')
                        + ', before and after';
                }
            },

            {
                // DECAY, PER VARIANT, DRAWN WHERE THE VARIANTS ARE. BajaNMD answers for an
                // exon; this answers for each change on the track, and the answer is a
                // height, so it is a layer of peaks rather than a window of rows.
                // ON THE MODEL SHELF IT IS CALLED VARIANT CONSEQUENCE ANALYSIS, so a request
                // by that name has to land here as well.
                name: 'variant_nmd_layer',
                // SCORED BY A MODEL TRAINED ON EXPERIMENTS, BajaNMD-variant, not by the rule tree.
                summary: 'PREDICTED NONSENSE-MEDIATED DECAY FOR THE VARIANTS ON A TRACK, drawn '
                    + 'as a layer of peaks: one peak over each SNP or indel that puts a stop '
                    + 'codon where the transcript is predicted to be degraded, its height the '
                    + 'NMD efficiency as a fraction of full decay, 0 to 1, from BajaNMD-variant, '
                    + 'a model trained on reporter experiments (start-proximal, penultimate-exon '
                    + 'and long-exon escape). '
                    + 'This is the answer to "variant consequence analysis", "which of these '
                    + 'variants trigger NMD", "NMD track for the variants", "predict NMD for '
                    + 'the SNPs", "which truncating variants escape decay". Missense and other '
                    + 'changes that leave the stop in place score 0 and draw nothing; '
                    + 'splice-site changes are listed as not read. For an EXON being skipped or '
                    + 'included, use BajaNMD instead.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const r = await exec('baja/bio/variants/nmd-variant-layer.js', graph, t, {});
                    if (!r || !r.ok) result((r && r.why) || 'the variants could not be read');
                    else result(r.answer);
                    return r;
                },
                preview: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    let n = 0;
                    try { n = ((t && t.snpindels) || []).length; } catch (e) { n = 0; }
                    return 'Predict NMD for ' + (n || 'the') + ' variant' + (n === 1 ? '' : 's')
                        + ' on ' + ((t && t.name) || 'the selected track') + ' and draw the peaks';
                }
            },

            {
                // THE REPORT IS NOT THE LAYER. The layer answers "where on this protein";
                // a request about a SET of variants wants the rows themselves, ordered,
                // searched and taken away as a file. Asked for by name here so that
                // "motif impact report for the pathogenic variants" does not come back as
                // the motif layer with everything on it.
                name: 'motif_impact_report',
                summary: 'A MOTIF IMPACT REPORT for the variants on a track: a window of '
                    + 'rows saying which short linear motifs each substitution CREATES, '
                    + 'which it DESTROYS, and which the protein already carries, with the '
                    + 'whole set downloadable as CSV or JSON. This is the answer to "motif '
                    + 'impact report", "what motifs do these mutations create", "which '
                    + 'variants make a new motif", "report on the motifs these variants '
                    + 'change". WITH NO VARIANTS NAMED it asks which of the track’s '
                    + 'coding variants to test rather than running all of them. A gained '
                    + 'motif is a regex match on a sequence that does not occur in nature '
                    + 'and its score is an upper bound, which the report says on every row '
                    + 'that carries one.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    },
                    variants: {
                        type: 'string',
                        about: 'protein-space substitutions to test, comma separated '
                            + '("A315T,M337V"), as the request writes them. Omit to be asked '
                            + 'which of the track’s own variants to use'
                    },
                    min_score: {
                        type: 'number', default: 0.5,
                        about: 'the lowest wild-type motif score to list, 0 to 1. Gained and '
                            + 'lost motifs are listed whatever they score'
                    }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const vars = ('' + (a.variants || '')).split(/[,;\s]+/)
                        .map((x) => x.trim()).filter(Boolean);
                    const r = await exec('baja/bio/protein/motif-impact-view.js', graph, t, {
                        variants: vars,
                        minScore: (a.min_score == null ? 0.5 : a.min_score)
                    });
                    if (r && !r.ok && r.why) {
                        // The reason is the answer here: "no protein" and "none chosen" are
                        // different things to do next, and an empty window says neither.
                        result((t.name || 'That track') + ': no motif impact report \u2014 ' + r.why + '.');
                    }
                    return r;
                },
                preview: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    const vars = ('' + (a.variants || '')).split(/[,;\s]+/).filter(Boolean);
                    return 'Motif impact report on ' + ((t && t.name) || 'the selected track')
                        + (vars.length ? (' for ' + vars.join(', ')) : ' for variants you choose');
                }
            },

            {
                name: 'map_exon_inclusion',
                summary: 'MAP WHICH SEQUENCE HOLDS AN EXON IN AND WHICH KEEPS IT OUT, drawn as '
                    + 'two polygon layers on the track. This is the answer to "what controls this '
                    + 'exon", "why is this exon skipped", "find the enhancers and silencers for '
                    + 'this exon", "map inclusion and exclusion", "which sequence includes this '
                    + 'exon", "show the cis elements for this exon", "splicing regulatory map". '
                    + 'A window is dinucleotide shuffled, which destroys motif structure while '
                    + 'holding base composition, and the EXON is re-scored by BajaSplice ExonNet, '
                    + 'which scores the acceptor and donor as a PAIR. Destroying sequence that '
                    + 'lowers the score was holding the exon IN (an enhancer); sequence that '
                    + 'raises it was keeping it OUT (a silencer). NEEDS AN EXON: select one '
                    + 'annotation first, or give the acceptor and donor. BajaCLIP can be asked '
                    + 'for named RBPs alongside. The walk stops at what the model can see and '
                    + 'says when it did, because a profile that stops reads as empty sequence '
                    + 'and is not. A region carrying information the model uses is NOT a protein '
                    + 'bound there and NOT a working ASO target.',
                needs: 'track',
                params: {
                    track: { type: 'string', about: 'which track, by name. Omit for the selected one' },
                    rbps: {
                        type: 'string',
                        about: 'RBPs to read with BajaCLIP alongside, comma separated, such as '
                            + 'TDP43,HNRNPA1. Omit for none'
                    },
                    window: { type: 'string', about: 'nucleotides destroyed at a time, default 50' }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const r = await exec('baja/bio/splicing/exon-inclusion-layer.js', graph,
                        genegraph_panel_layout, t, { rbps: a.rbps || '', window: +a.window || 50 });
                    if (!r) return r;
                    // From what was drawn, not from what was asked for.
                    result(r.inclusion + ' window(s) hold the exon in and ' + r.exclusion
                        + ' keep it out, with ' + r.weak + ' inside their own error bar. Scored by '
                        + (r.scoredWith || 'the model') + ' at ' + (+r.referenceScore).toFixed(3)
                        + (r.reachClipped ? '. The walk stopped at the receptive field, so sequence '
                            + 'beyond it is unmeasured rather than empty' : '')
                        + '. The model says these regions carry information it uses, not that a '
                        + 'protein binds there.');
                    return r;
                }
            },

            {
                name: 'find_cryptic_exons',
                summary: 'FIND CANDIDATE EXONS in a track with the BajaSplice exon finder and '
                    + 'draw them as a layer. This is the answer '
                    + 'to "bajasplice exon finder", "find cryptic exons", "cryptic exon '
                    + 'finder", "bajasplice cryptic exon finder", "run the exon finder", "add a '
                    + 'cryptic exon layer", "show pseudo-exons", "where could a '
                    + 'cryptic exon form", "any cryptic splice sites in this gene". A candidate '
                    + 'is an ACCEPTOR and a DONOR scored TOGETHER by ExonNet, over the '
                    + 'splice-site trunk features at both ends, across the exon body and both '
                    + 'flanks, plus length and UG-repeat content. Scoring the pair rather than '
                    + 'each site is what makes cryptic exons findable at all: their two ends are '
                    + 'individually weak, median 0.02 at the acceptor and 0.09 at the donor '
                    + 'across the TDP-43 set, so a search that picks strong sites first cannot '
                    + 'see them. ON A GENE the annotation is masked and the list is NOVEL exons; '
                    + 'on a bare region nothing is masked and annotated exons come back too, and '
                    + 'the answer says which of the two it did. A spliced transcript track has no '
                    + 'introns and is refused rather than searched. Each candidate carries its '
                    + 'frame, since a length that is not a multiple of three means the included '
                    + 'and skipped forms cannot read in the same frame, which is what makes a '
                    + 'pseudo-exon worth an oligo. The model says the pair looks like an exon; it '
                    + 'does not say the exon is spliced. This is the BajaSplice finder, NOT the '
                    + 'older conservation-model finder in py/splicing/cryptic-exon-finder.py that '
                    + 'the exon right-click menu runs.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const r = await exec('baja/bio/splicing/cryptic-exon-layer.js', graph,
                        genegraph_panel_layout, t);
                    // REPORTED FROM WHAT WAS DRAWN, not from what was asked for. The layer
                    // already says its piece on the track; this is the one line for the result
                    // area, and the numbers come off the return.
                    if (!r) return r;
                    const n = +r.drawn || 0;
                    const strong = +r.strong || 0;
                    if (!n) {
                        result('No candidate cryptic exons were drawn on ' + (t.name || 'that track')
                            + '. Either it has no intron to look in, or no acceptor and donor pair '
                            + 'in its introns scores high enough at the right distance apart.');
                        return r;
                    }
                    result(n + ' candidate cryptic exon' + (n === 1 ? '' : 's') + ' on '
                        + (t.name || 'that track') + ', ' + strong + ' scoring 0.5 or better on the '
                        + 'weaker end. Each is a pair of unannotated sites the sequence supports, '
                        + 'not an exon the spliceosome is known to use.');
                    return r;
                }
            },

            {
                name: 'find_repressor_exons',
                summary: 'FIND REPRESSOR EXONS in the coverage already loaded on a track and '
                    + 'draw them as a polygon layer. This is the answer to "find repressor '
                    + 'exons", "which cryptic exons destroy the message", "repressor or switch", '
                    + '"does this exon trigger decay", "label the repressor exons on this '
                    + 'track", "NMD exons in the coverage", "baja repressor finder". Each bump in '
                    + 'an intron that stands above that intron\u2019s OWN background is promoted '
                    + 'to an exon and the spliced message is translated with it and without it: '
                    + 'an exon that puts a stop in, or shifts the frame, DESTROYS the message, '
                    + 'and one that inserts in frame CHANGES THE PROTEIN. An exon landing in a '
                    + 'UTR or past the stop codon CHANGES NO PROTEIN, and comes back as no_change '
                    + 'drawn flat on the line, which is a third answer rather than a hedge '
                    + 'between the other two. That is read from the '
                    + 'reading frame, so it needs no perturbation data and no model. THE VERDICT '
                    + 'CARRIES A PROBABILITY because the frame moves with the splice boundary: '
                    + 'several boundaries sit within a few bases of a coverage edge and one base '
                    + 'changes the frame, so taking the nearest AG and GT leaves the verdict '
                    + 'unsafe on 55% of candidates, while weighting the boundary pairs by '
                    + 'BajaSplice P(acceptor) x P(donor) and summing the verdict over them '
                    + 'leaves 5% genuinely split. Split calls are hatched rather than solid. '
                    + 'Repressor polygons hang BELOW the sequence line and switch polygons rise '
                    + 'above it, and polygon height is the confidence in the verdict, NOT the '
                    + 'depth of coverage, which the coverage track already shows. An RBP is '
                    + 'named only from the knockdown panel or a calibrated sequence signature, '
                    + 'and TDP-43 is the only RBP calibrated, so no call is the usual answer. '
                    + 'INCLUSION IS NOT REPORTED from coverage: inclusion is the exon against '
                    + 'the transcripts that skipped it and a bigWig holds no junction reads, so '
                    + 'a ratio with nothing in its denominator is left out rather than printed. '
                    + 'This is NOT BajaCrypticFinder, which ranks candidates by UG occupancy and '
                    + 'gives each a TDP-43 threshold band by gene, and NOT the BajaSplice exon '
                    + 'finder, which says where a pair looks like an exon from sequence alone.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const r = await exec('baja/bio/splicing/repressor-exons.js', graph,
                        genegraph_panel_layout, t);
                    // REPORTED FROM WHAT WAS DRAWN. The layer says its piece on the track; this
                    // is the one line for the result area and the numbers come off the return.
                    if (!r) return r;
                    const n = +r.drawn || 0;
                    if (!n) {
                        result('No repressor exons were drawn on ' + (t.name || 'that track')
                            + '. Either no coverage is loaded on it, or no bump in its introns '
                            + 'stands above that intron\u2019s own background, which is a '
                            + 'statement about this sample rather than about the gene.');
                        return r;
                    }
                    result(n + ' exon' + (n === 1 ? '' : 's') + ' on ' + (t.name || 'that track')
                        + ': ' + (+r.repressor || 0) + ' destroy the message, '
                        + (+r.switch || 0) + ' change the protein'
                        + ((+r.split || 0) ? (', ' + r.split + ' too close to call') : '')
                        + '. ' + ((+r.named || 0) ? (r.named + ' with an RBP named.')
                            : 'No RBP could be named, which is the usual answer.'));
                    return r;
                }
            },

            {
                name: 'load_transposable_elements',
                summary: 'LOAD TRANSPOSABLE ELEMENTS AND REPEATS onto a track as a layer: the '
                    + 'Ensembl repeat annotation for the track\u2019s own genomic span, drawn by '
                    + 'class and labelled sense or antisense TO THE GENE. This is the answer to '
                    + '"add a transposable element layer", "show transposable elements", "show '
                    + 'the transposons", "load repeats", "where are the Alus", "SINEs", "LINEs", '
                    + '"L1 elements", "repeat elements" and "RepeatMasker". The orientation is '
                    + 'the point rather than a detail: an ANTISENSE SINE presents its poly(A) '
                    + 'tail as a poly-T tract on the transcribed strand, which reads as a '
                    + 'polypyrimidine tract and selects a cryptic 3\u2019 splice site downstream '
                    + 'of it, so those are called out on their own. Maskers (simple repeats, low '
                    + 'complexity, satellites) are counted but not drawn, because they would '
                    + 'swamp the track and say nothing about splicing.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const r = await exec('baja/data/repeat-track.js', graph,
                        genegraph_panel_layout, t);
                    // REPORTED FROM WHAT WAS DRAWN. The module says its own piece in the panel
                    // it opens; this says the one line that belongs in the result area, and it
                    // takes the numbers from the return rather than from the request.
                    if (!r) return r;
                    const n = +r.drawn || 0;
                    const anti = +((r.result && r.result.antisenseExonizing) || 0);
                    if (!n) {
                        result('No transposable elements were drawn on ' + (t.name || 'that track')
                            + ((r.result && (r.result.warnings || [])[0])
                                ? (': ' + r.result.warnings[0]) : '.'));
                        return r;
                    }
                    result(n + ' element' + (n === 1 ? '' : 's') + ' on ' + (t.name || 'the track')
                        + ', ' + anti + ' of them antisense SINE or SVA, which are the '
                        + 'exonization candidates.'
                        + (r.offTranscript ? (' ' + r.offTranscript + ' more fall in introns and '
                            + 'are not on this transcript.') : ''));
                    return r;
                },
                preview: (a) => {
                    const t = a.track ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    return 'load the transposable elements and repeats onto '
                        + (t ? (t.name || 'the track') : 'the track');
                },
                argBlocker: (a) => {
                    const t = a.track ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) {
                        return a.track
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track: there is more than one open';
                    }
                    // SAID BEFORE THE BUTTON, not after a lookup that returns nothing. The
                    // repeats come from a genomic range, so a track with no chromosome has
                    // nothing to ask about, and a spliced transcript track needs the genomic
                    // span it carries rather than its local coordinates.
                    if (!(t.chr || t.chromosome)) {
                        return (t.name || 'that track') + ' has no chromosome on it, so there is '
                            + 'no genomic range to look repeats up across';
                    }
                    try {
                        if (t.isChildCDNATrack && t.isChildCDNATrack()
                            && !(isFinite(+t.gxi) && isFinite(+t.gxf))) {
                            return (t.name || 'that track') + ' is a spliced transcript and carries '
                                + 'no genomic span, so load the repeats on the gene track instead';
                        }
                    } catch (e) { }
                    return '';
                }
            },

            {
                // PROTEIN MOTIFS ARE A LAYER THE EDITOR ALREADY DRAWS, and "load protein
                // motifs" was answered with "nothing in the editor does that" because the
                // catalogue is the only thing a typed request can reach.
                name: 'load_protein_motifs',
                summary: 'LOAD SHORT LINEAR MOTIFS (SLiMs) onto a track as a layer: the ELM '
                    + 'catalogue of recognition tags matched against the track\u2019s own '
                    + 'translation and placed on the codons that encode them. This is the '
                    + 'answer to "load protein motifs", "show the motifs", "find linear '
                    + 'motifs", "ELM motifs", "SLiMs", "what motifs are in this protein". '
                    + 'WHEN A STRETCH OF SEQUENCE IS SELECTED it loads only the motifs '
                    + 'touching the selection, because that is what someone who made a '
                    + 'selection first is asking about; with nothing selected it does the '
                    + 'whole protein. A motif is a regex match and most matches in any '
                    + 'protein are not real, which is why the score is a ranking and the '
                    + 'layer says so.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for the selected one, or when only '
                            + 'one is open'
                    },
                    whole_track: {
                        type: 'boolean', default: false,
                        about: 'true to scan the WHOLE protein even though a stretch is '
                            + 'selected. Only for a request that says so ("over the whole '
                            + 'track", "everywhere", "ignore the selection"); a plain request '
                            + 'with a selection on screen means the selection'
                    },
                    min_score: {
                        type: 'number', default: 30,
                        about: 'the lowest motif score to draw, 0 to 100. Raise it for a '
                            + 'request that asks for the strongest or best-scoring motifs only'
                    },
                    variants: {
                        type: 'string',
                        about: 'protein-space variants to test for motifs gained or lost, comma '
                            + 'separated, as the request writes them ("R578C"). Only when the '
                            + 'request names one; genomic coordinates are not translated here'
                    }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    // The selection decides the scope unless the request overrode it. Every
                    // selected region counts, not just the first: a track can hold several
                    // now, and a user who selected two exons means both.
                    let within = [];
                    if (!a.whole_track) {
                        try {
                            within = (typeof t.getSelectedRanges === 'function')
                                ? t.getSelectedRanges()
                                : (hasSel(t) ? [rangeOf(t)] : []);
                        } catch (e) { within = []; }
                    }
                    const vars = ('' + (a.variants || '')).split(',')
                        .map((x) => x.trim()).filter(Boolean);
                    const r = await exec('baja/bio/protein/slim-motif-layer.js', graph,
                        genegraph_panel_layout, [t], {
                            within: within,
                            minScore: (a.min_score == null ? 30 : a.min_score),
                            variants: vars,
                            // Re-run rather than skip: the layer is idempotent by track, so
                            // asking again over a selection would otherwise report "already
                            // mapped" and leave the whole-protein layer in place, which is
                            // the opposite of what was asked for.
                            redo: true
                        });
                    if (r && r.skipped && !r.done) {
                        result((t.name || 'That track') + ' has no protein translation, so there '
                            + 'is nothing to find motifs in.');
                    }
                    return r;
                },
                preview: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    let n = 0;
                    try {
                        n = (!a.whole_track && t && typeof t.getSelectedRanges === 'function')
                            ? t.getSelectedRanges().length : 0;
                    } catch (e) { n = 0; }
                    return 'load the protein motifs on ' + (t ? (t.name || 'the track') : 'the track')
                        + (n ? (n === 1 ? ', within the selected region' : (', within the '
                            + n + ' selected regions')) : ', over the whole protein')
                        + ((a.min_score != null && a.min_score !== 30) ? (', scoring at least ' + a.min_score) : '');
                },
                argBlocker: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) {
                        return a.track
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track: there is more than one open';
                    }
                    // Said before the button rather than after a run that draws nothing.
                    const hasOrf = (() => {
                        try { return !!(t.orf && t.orf.cdsi && t.orf.cdsi.length); } catch (e) { return false; }
                    })();
                    if (!hasOrf) {
                        return (t.name || 'that track') + ' has no protein translation on it, so '
                            + 'there are no protein motifs to find';
                    }
                    return '';
                }
            },

            {
                name: 'mirna_sites',
                summary: 'Scan the selected sequence for canonical microRNA seed sites (6mer, 7mer-A1, '
                    + '7mer-m8, 8mer-1a) from the de-targeting miRNA set, and annotate the hits. '
                    + 'Sequence only, no model.',
                needs: 'selection', params: {},
                run: () => { const t = oneSelTrack(); return exec('baja/bio/mirna/mirna-sites.js', graph, t, rangeOf(t)); }
            },

            // ---------------------------------------------------------------- design -------
            // ---------------------------------------------------------------- building ----
            {
                // THE SPLICED TRANSCRIPT, AS A TRACK. Both right-click menus have carried a
                // Create mRNA item all along; the catalogue is what a typed request can
                // reach, so "create mRNA from DNM1" found nothing.
                name: 'create_mrna',
                summary: 'BUILD THE mRNA (the spliced transcript) from a gene track and put it on '
                    + 'the canvas as a new track: the exons joined in transcription order, no '
                    + 'introns. This is the answer to "create mRNA from X", "make the mRNA", '
                    + '"splice this", "give me the transcript sequence". The new track is '
                    + 'selected, so the models and the designer can be run on it next.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        about: 'the gene track to build from, by name, as given in canvas_now. '
                            + 'Omit it when there is only one track or one is selected'
                    },
                    part: {
                        type: 'enum', values: ['mRNA', 'CDS', 'Exon'], default: 'mRNA',
                        about: 'mRNA for the whole spliced transcript, which is what is nearly '
                            + 'always meant. CDS builds the coding sequence alone; Exon builds '
                            + 'the exons as annotated'
                    }
                },
                run: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) { result('No single track matches that, so there is nothing to splice.'); return; }
                    const part = /^cds$/i.test(a.part || '') ? 'CDS'
                        : (/^exon$/i.test(a.part || '') ? 'Exon' : 'CDNA');
                    return exec('baja/bio/orfs/make-mrna.js', graph, t, part, genegraph_panel_layout)
                        .then((r) => { if (r && r.error) result(r.error); return r; });
                },
                preview: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    const what = /^cds$/i.test(a.part || '') ? 'the coding sequence'
                        : (/^exon$/i.test(a.part || '') ? 'the exons' : 'the mRNA');
                    return 'build ' + what + ' from ' + (t ? (t.name || 'that track') : ('\u201c' + (a.track || '') + '\u201d'))
                        + ' as a new track';
                },
                argBlocker: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) {
                        return a.track
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to build from: there is more than one open';
                    }
                    // Said before the button is pressed, not after a track appears that is the
                    // whole genomic span under another name.
                    if (!('' + (t.sequence || ''))) return (t.name || 'that track') + ' has no sequence loaded';
                    const ex = (typeof t.getExons === 'function') ? (t.getExons() || [])
                        : ((t.annotations || []).filter((x) => x && x.type === 'Exon'));
                    if (!ex.length) return (t.name || 'that track') + ' has no exons annotated, so there is nothing to splice';
                    return '';
                }
            },

            {
                // COPYING A TRACK IS AN ORDINARY THING TO WANT. Keep the original whole and
                // cut the copy down to the part being worked on, which is why the name
                // usually says what the copy is for ("pathogenic").
                name: 'copy_track',
                summary: 'COPY OR DUPLICATE A TRACK to a new track with a name of its own, '
                    + 'holding the same sequence, annotations, variants, compounds and data '
                    + 'layers. COPY and DUPLICATE mean the same thing here, and this is the '
                    + 'answer to every way of asking for one: "copy this track", "duplicate '
                    + 'this track", "duplicate this track and call the new one pathogenic", '
                    + '"make a copy called X", "clone this track", "save this as a new track", '
                    + '"make another track from this one". The copy is separate: editing it, or '
                    + 'deleting things from it, leaves the original untouched, which is the '
                    + 'whole reason to make one. It appears beside the original and is selected.',
                needs: 'track',
                params: {
                    name: {
                        type: 'string',
                        about: 'what to call the copy, however the request words it: "called '
                            + 'pathogenic", "call the new one pathogenic", "name it pathogenic", '
                            + '"as pathogenic", "to a new track called pathogenic" all give '
                            + 'name="pathogenic". Take the name only, without the words around '
                            + 'it. Omit it and the copy is named after the original with _copy '
                            + 'on the end'
                    },
                    track: {
                        type: 'string',
                        about: 'the track to copy, by name, as given in canvas_now. Omit it for '
                            + '"this track", "the selected track", or when only one is open'
                    }
                },
                run: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) { result('No single track matches that, so there is nothing to copy.'); return; }
                    return exec('baja/bio/copy-track.js', graph, t, a.name || '', genegraph_panel_layout)
                        .then((r) => { if (r && r.error) result(r.error); return r; });
                },
                preview: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    return 'copy ' + (t ? (t.name || 'that track') : ('\u201c' + (a.track || '') + '\u201d'))
                        + ' to a new track'
                        + (a.name ? (' called \u201c' + a.name + '\u201d') : '');
                },
                argBlocker: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneTrack();
                    if (!t) {
                        return a.track
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to copy: there is more than one open';
                    }
                    if (typeof t.copyTrack !== 'function') {
                        return (t.name || 'that track') + ' is not a kind of track that can be copied';
                    }
                    return '';
                }
            },

            {
                // CUTTING A REGION OUT AS ITS OWN TRACK. "cut the 3' UTR from DNM3 and DNM1"
                // had no answer, though both halves were here: the editor knows where the
                // 3' UTR is and it can copy a track. Working on one region therefore meant
                // copying the whole gene and deleting the rest by hand, on every track.
                //
                // It takes a LIST of tracks because that is how the question is asked. One
                // track per step would have made "from DNM3 and DNM1" two steps that each
                // need their own confirmation, for an operation that is the same both times.
                name: 'extract_region_track',
                summary: 'CUT A NAMED REGION OUT OF ONE OR MORE TRACKS, EACH AS A NEW TRACK OF '
                    + 'ITS OWN. This is the answer to "cut the 3\u2019 UTR from DNM3 and DNM1", '
                    + '"make a track of just the 5\u2019 UTR", "extract exon 14 as its own '
                    + 'track", "pull out the CDS as a separate track", "give me a track with '
                    + 'only the DYNc domain". The region can be the 5\u2019 UTR, the 3\u2019 '
                    + 'UTR, the CDS, a numbered exon or intron, any annotation on the track by '
                    + 'name, or a coordinate range. Each new track is named after its parent '
                    + 'with the region on the end (DNM3_3_utr) unless a name is given, keeps '
                    + 'the parent\u2019s coordinates so the two can be read against each other, '
                    + 'and carries the annotations, variants and compounds inside the window. '
                    + 'It is a SLICE: a region spanning introns brings them with it, and '
                    + 'Create mRNA on the result gives the spliced version. It does not change '
                    + 'the original. To select a region without making a track, that is '
                    + 'select_sequence_region; to copy a track whole, copy_track.',
                needs: 'track',
                params: {
                    region: {
                        type: 'enum',
                        values: ['five_prime_utr', 'three_prime_utr', 'cds', 'transcript', 'exon', 'intron', 'annotation', 'coordinates'],
                        required: true,
                        about: 'which part to cut. Use exon or intron with index, annotation '
                            + 'with name for anything drawn on the track by name (a protein '
                            + 'domain, a motif, a feature), and coordinates with start and end'
                    },
                    index: { type: 'number', about: 'which exon or intron, counting from 1 along the transcript' },
                    name: {
                        type: 'string',
                        about: 'with region=annotation: the annotation to cut, as it is drawn '
                            + 'on the track, e.g. "DYNc". Not the name for the new track'
                    },
                    start: { type: 'number', about: 'with region=coordinates: the first base, in the track\u2019s own coordinates' },
                    end: { type: 'number', about: 'with region=coordinates: the last base' },
                    tracks: {
                        type: 'string[]',
                        about: 'which tracks to cut from, by name, as given in canvas_now: '
                            + '["DNM3", "DNM1"] for "from DNM3 and DNM1". Omit it for the '
                            + 'selected track, or when only one is open'
                    },
                    as: {
                        type: 'string',
                        about: 'what to call the new track. Only for a single track: with '
                            + 'several, each is named after its own parent so the names stay '
                            + 'apart'
                    }
                },
                run: async (a) => {
                    const list = __regionTracks(a);
                    if (!list.length) { result('Which track? Name it, or click one first.'); return; }
                    const spec = { region: a.region, index: a.index, name: a.name, start: a.start, end: a.end };
                    const made = [], failed = [];
                    for (const t of list) {
                        const r = await exec('baja/bio/tracks/region-track.js', graph, t, spec,
                            { name: (list.length === 1 ? (a.as || '') : '') }, genegraph_panel_layout);
                        if (!r || r.error) failed.push((t.name || 'a track') + ': ' + ((r && r.error) || 'nothing came back'));
                        else made.push(r);
                    }
                    // EVERY FAILURE BY NAME. Cutting the same region from two tracks fails on
                    // one of them often -- one transcript has no annotated CDS, the other
                    // does -- and a count would leave the user comparing track lists to work
                    // out which one is missing.
                    if (made.length) {
                        result(made.map((r) => r.name + ' (' + r.length.toLocaleString() + ' nt)').join(', ')
                            + (made.length === 1 ? ' is the ' : ' are the ') + made[0].label
                            + ' of ' + made.map((r) => r.from).join(' and ')
                            + (failed.length ? ('. ' + failed.join('; ')) : '') + '.');
                    } else {
                        result(failed.length ? failed.join('; ') : 'nothing could be cut.');
                    }
                    return { made: made.map((r) => r.name), failed: failed };
                },
                preview: (a) => {
                    const list = __regionTracks(a);
                    const what = (a.region === 'annotation')
                        ? ('\u201c' + (a.name || '') + '\u201d')
                        : (('' + (a.region || 'region')).replace(/_/g, ' ')
                            + ((a.index != null) ? (' ' + a.index) : ''));
                    return 'cut the ' + what + ' out of '
                        + (list.length ? list.map((t) => t.name || 'a track').join(' and ') : 'a track you pick')
                        + ' as ' + (list.length > 1 ? 'new tracks' : 'a new track')
                        + ((list.length === 1 && a.as) ? (' called \u201c' + a.as + '\u201d') : '');
                },
                argBlocker: (a) => {
                    const list = __regionTracks(a);
                    if (!list.length) {
                        return (a.tracks && a.tracks.length)
                            ? ('no track matches ' + a.tracks.map((x) => '\u201c' + x + '\u201d').join(' or ')
                                + ': open tracks are ' + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to cut from: there is more than one open';
                    }
                    if (a.region === 'annotation' && !('' + (a.name || '')).trim()) {
                        return 'which annotation? name it as it is drawn on the track';
                    }
                    // Resolved here when the regions are already loaded, so "this transcript
                    // has 11 exons, so there is no exon 14" is read before the button and not
                    // after a run that made nothing.
                    for (const t of list) {
                        const R = regionsNow(t);
                        if (!R) continue;
                        const r = R.resolve({ region: a.region, index: a.index, name: a.name, start: a.start, end: a.end });
                        // One track failing does not block a pair: the run reports it by name.
                        if (r.error && list.length === 1) return r.error;
                    }
                    return '';
                }
            },

            {
                // A QUESTION ABOUT A PAIR, WHICH NOTHING HERE COULD ASK. Every model on the
                // shelf runs on one transcript; the design question behind two paralogues
                // on the canvas is what would move the RATIO between them, and that is a
                // different question with a different answer: a site worth blocking in one
                // is worth nothing if the blocker also matches the other.
                name: 'ratio_shift_model',
                summary: 'THE RATIO SHIFT MODEL: WHICH STERIC BLOCKERS WOULD RAISE ONE '
                    + 'TRANSCRIPT WHILE LOWERING LOCAL TRANSLATION OF ANOTHER, INCLUDING '
                    + 'WHETHER ONE SEQUENCE WOULD DO BOTH. This is the answer to "can I block '
                    + 'the microRNA repression of one while blocking the transport RBPs of '
                    + 'the other", "shift the ratio between these two", "ratio shift model", '
                    + '"raise DNM1 and lower DNM3 locally", "is there a single oligo that '
                    + 'inhibits one and enhances the other", "one sequence that does both", '
                    + '"what would move the balance between these two messages". It reports '
                    + 'dual-action sequences first: a stretch both messages carry that is '
                    + 'repressive in one and a transport or local-initiation site in the '
                    + 'other, so one blocker raises the first and strands the second. Then '
                    + 'the two arms separately. The raising arm looks '
                    + 'for microRNA seed sites and 3’ UTR translational repressors whose '
                    + 'blockade should de-repress; the lowering arm looks for transport '
                    + 'granule and local-initiation proteins whose blockade should leave the '
                    + 'message in the soma. Every candidate is checked base by base against '
                    + 'the other transcript, because a blocker that matches both moves '
                    + 'nothing. It changes no sequence and measures nothing: it returns a '
                    + 'shortlist of sites to test, with what each one would and would not '
                    + 'show. Run it on the two 3’ UTRs (extract_region_track cuts them) '
                    + 'rather than on whole genes, where intronic sequence is scored that no '
                    + 'message ever carries.',
                needs: 'track',
                params: {
                    up: {
                        type: 'string',
                        about: 'the track to RAISE, by name as given in canvas_now: the one '
                            + 'whose repression is to be relieved. Omit it and the editor asks'
                    },
                    down: {
                        type: 'string',
                        about: 'the track to LOWER, by name: the one whose local translation '
                            + 'is to be taken away. Omit it and the editor asks'
                    },
                    top: { type: 'number', about: 'how many candidates per arm; 8 by default' },
                    footprint: { type: 'number', about: 'the length of the blocker the selectivity check assumes; 20 nt by default' }
                },
                run: async (a) => {
                    const U = a.up ? matchTrack(a.up) : null;
                    const D = a.down ? matchTrack(a.down) : null;
                    // A HALF-NAMED PAIR IS A QUESTION, NOT A REFUSAL. "shift the ratio
                    // between these" names neither track and is a perfectly clear request;
                    // the picker asks the half that is missing, in the order the sentence
                    // runs, and asks nothing when both were named.
                    if (!U || !D) {
                        return exec('baja/bio/expression/ratio-shift-picker.js', graph, {
                            up: U || null, down: D || null,
                            top: (a && a.top) ? +a.top : 8,
                            footprint: (a && a.footprint) ? +a.footprint : 20,
                            layout: genegraph_panel_layout
                        });
                    }
                    result('Scanning ' + (U.name || 'the first track') + ' for repression to relieve and '
                        + (D.name || 'the second') + ' for transport to block\u2026');
                    const m = await exec('baja/bio/expression/ratio-shift-model.js',
                        { up: U, down: D, top: (a && a.top) ? +a.top : 8,
                          footprint: (a && a.footprint) ? +a.footprint : 20 });
                    if (!m || !m.ok) { result('Ratio shift: ' + ((m && m.reason) || 'nothing came back.')); return m; }
                    await exec('baja/bio/expression/ratio-shift-view.js', graph, m,
                        { up: U, down: D, layout: genegraph_panel_layout });
                    return { up: m.up.selective, down: m.down.selective };
                },
                preview: (a) => {
                    const U = a.up ? matchTrack(a.up) : null;
                    const D = a.down ? matchTrack(a.down) : null;
                    return 'work out which blockers would raise ' + ((U && U.name) || a.up || 'a track you pick')
                        + ' and lower local translation of ' + ((D && D.name) || a.down || 'a track you pick')
                        + ', keeping only the sites that do not match both';
                },
                argBlocker: (a) => {
                    // Only what the picker cannot fix. A missing name is asked for; a name
                    // that matches nothing is still worth saying, because the user meant a
                    // particular track and picking from a list is not the same answer.
                    const usable = tracks().filter((t) => ('' + ((t && t.sequence) || '')).length >= 40);
                    if (usable.length < 2) {
                        return 'ratio shift is a model of a pair: it needs two transcripts with '
                            + 'sequence on the canvas, and there '
                            + (usable.length === 1 ? 'is one' : 'are none');
                    }
                    const U = a.up ? matchTrack(a.up) : null;
                    const D = a.down ? matchTrack(a.down) : null;
                    if (a.up && !U) return 'no single track matches \u201c' + a.up + '\u201d';
                    if (a.down && !D) return 'no single track matches \u201c' + a.down + '\u201d';
                    if (U && D && U === D) return 'those are the same track, so there is no ratio to shift';
                    for (const t of [U, D]) {
                        if (!t) continue;
                        const len = ('' + ((t && t.sequence) || '')).length;
                        if (len < 40) return (t.name || 'that track') + ' has no sequence loaded to scan';
                    }
                    return '';
                }
            },

            {
                // "DESIGN ASOS" OPENS THE ASO DESIGNER. This used to go through
                // tile-oligos-design.js, which refuses outright unless a sequence is already
                // selected -- so with nothing selected, "design asos" put a hint in the status
                // line and opened nothing. It now opens track-design-menu.js, the same path as the
                // track's own Design menu: with a modality it goes straight to that designer's
                // Default / Advanced dialog (aso-design-dialog.js for the ASOs), designing over the
                // selection when there is one and the whole track when there is not. "ASOs" without
                // a kind offers Gapmer and Steric-blocking as a GO each, per track when several
                // are open; no modality at all opens the track's Design library.
                name: 'design_oligos',
                summary: 'DESIGN ASOs, gapmers, steric-blocking / splice-switching ASOs or siRNAs on a '
                    + 'track: "design asos", "design gapmers", "make siRNAs", "design splice-switching '
                    + 'oligos". Opens the design dialog (Default / Advanced) for that modality; the design '
                    + 'runs over the selected sequence, or the whole track when nothing is selected. It '
                    + 'does not design anything until the user presses Run.',
                needs: 'track', opens: true,
                params: {
                    modality: {
                        type: 'enum', values: ['aso', 'gapmer', 'steric', 'sirna'],
                        about: 'gapmer for a gapmer / RNase H ASO, steric for a steric-blocking or '
                            + 'splice-switching ASO, sirna for siRNA, aso when the request says ASOs '
                            + 'without saying which kind (the user is then offered both). Omit only '
                            + 'when no modality is named at all, to open the Design library'
                    },
                    track: { type: 'string', about: 'which track, by name. Omit unless the request names one' }
                },
                run: async (a) => {
                    const t = pickTrack(a);
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const m = a.__modality !== undefined ? a.__modality : (a.modality === 'aso' ? 'gapmer' : (a.modality || null));
                    try { graph.selectedTrack = t; } catch (e) { }
                    return exec('baja/manchester/menu/track-design-menu.js', graph, t, genegraph_panel_layout, m);
                },
                preview: (a) => {
                    const t = pickTrack(a);
                    const m = a.__modality !== undefined ? a.__modality : a.modality;
                    const what = { aso: 'the ASO designer', gapmer: 'the gapmer ASO designer', steric: 'the steric-blocking ASO designer',
                        sirna: 'the siRNA designer' }[m] || 'the Design library';
                    return 'open ' + what + (t ? (' on ' + (t.name || 'the track')) : '')
                        + (t ? (hasSel(t) ? ', over the selected sequence' : ', over the whole track') : '');
                },
                // One GO per (kind, track): "ASOs" is two kinds, and several open tracks with none
                // selected is several targets.
                choices: (a) => {
                    if (a.__track && a.__modality !== undefined) return [];
                    const KIND = { gapmer: 'Gapmer ASO (RNase H)', steric: 'Steric-blocking / splice-switching ASO', sirna: 'siRNA' };
                    const kinds = a.modality === 'aso' ? ['gapmer', 'steric'] : [a.modality || null];
                    const one = a.__track || (a.track ? matchTrack(a.track) : oneTrack());
                    const ts = one ? [one] : tracks();
                    const out = [];
                    for (const t of ts) for (const k of kinds) {
                        out.push({
                            label: (k ? KIND[k] : 'Design library') + (ts.length > 1 ? (' · ' + (t.name || 'track')) : ''),
                            detail: (t.name || 'track') + ' · ' + (hasSel(t) ? 'over the selected sequence' : 'over the whole track'),
                            args: Object.assign({}, a, { __track: t, __modality: k })
                        });
                    }
                    return out;
                },
                choiceTitle: (a, ch) => (a.modality === 'aso' ? 'Design ASOs — which kind?' : 'Design — on which track?'),
                argBlocker: (a) => (a.track && !matchTrack(a.track))
                    ? ('no single track matches “' + a.track + '”: open tracks are ' + tracks().map((x) => x.name || '(unnamed)').join(', '))
                    : ''
            },

            {
                name: 'open_library',
                summary: 'OPEN A LIBRARY and let the user pick from it. This is the answer when the '
                    + 'request names a KIND of thing rather than one operation -- "show me the ML '
                    + 'options", "what data can I load", "what modalities are there" -- and when the '
                    + 'exact thing asked for is not an operation here but lives inside one of these '
                    + 'shelves. A shelf that lists the real choices beats refusing.',
                opens: true,
                params: {
                    library: {
                        type: 'enum',
                        values: ['ml_models', 'ml_models_reference', 'data', 'data_reference',
                            'design_modalities', 'chemistry', 'clinical_compounds', 'drawing',
                            'across_tracks', 'everything'],
                        required: true,
                        about: 'ml_models: the models as things to RUN on a track (BajaCLIP, BajaSplice, '
                            + 'BajaIR, djPrimer). ml_models_reference: what each model is, its evidence '
                            + 'and its limits, changing nothing. data: every dataset that can be loaded '
                            + 'as a layer. data_reference: what each data source is and what it does not '
                            + 'support. design_modalities: the design space as a map, every modality with '
                            + 'its precedent. chemistry: reference reading on oligonucleotide chemistry. '
                            + 'clinical_compounds: clinical RNA compounds with their trial records. '
                            + 'drawing: the drawing and annotation tools. across_tracks: operations '
                            + 'spanning several tracks. everything: the library of all the libraries, '
                            + 'for a request too broad to place'
                    }
                },
                run: (a) => {
                    const PATHS = {
                        ml_models: ['baja/ml/models-library.js', true],
                        ml_models_reference: ['baja/ml/institute-of-models-library.js', false],
                        data: ['baja/data/data-resources-library.js', true],
                        data_reference: ['baja/data/data-loading-library.js', false],
                        design_modalities: ['baja/lib/institute-rna-design.js', false],
                        chemistry: ['baja/lib/rna-chemistry-library.js', false],
                        clinical_compounds: ['manchester/clinical-library.js', false],
                        drawing: ['baja/manchester/menu/draw-tools-library.js', false],
                        across_tracks: ['baja/manchester/menu/across-tracks.js', false],
                        everything: ['baja/lib/library-of-libraries.js', false]
                    };
                    const e = PATHS[a.library];
                    if (!e) { result('No such library: ' + a.library); return; }
                    try { graph.showSideMenu(null); } catch (e2) { }
                    // The shelves that load onto a track take the set to load onto; the
                    // reading rooms take none and would ignore a third argument anyway.
                    // Passed explicitly rather than always, so a reading room cannot end up
                    // with a track list it was never written to read.
                    return e[1]
                        ? exec(e[0], graph, genegraph_panel_layout, scopeTracks())
                        : exec(e[0], graph, genegraph_panel_layout);
                },
                preview: (a) => {
                    const NAMES = {
                        ml_models: 'the machine learning models, to run one',
                        ml_models_reference: 'what each model is and what it is worth',
                        data: 'the data that can be loaded onto a track',
                        data_reference: 'what each data source is',
                        design_modalities: 'the design space, modality by modality',
                        chemistry: 'the RNA chemistry reading shelf',
                        clinical_compounds: 'the clinical compounds and their trials',
                        drawing: 'the drawing and annotation tools',
                        across_tracks: 'what can be done across several tracks',
                        everything: 'every library there is'
                    };
                    return 'open ' + (NAMES[a.library] || a.library);
                }
            },

            // ---------------------------------------------------------------- selecting ----
            {
                name: 'select_variants',
                summary: 'Select the variants matching a search query, anywhere on the canvas.',
                needs: 'variants',
                params: {
                    query: {
                        type: 'string',
                        about: "the editor's variant search language: words matched anywhere in the "
                            + "record, * and ? as wildcards against a whole field, -word to exclude, "
                            + "field:word to restrict. Empty means every variant. Fields: name, gene, "
                            + "clinsig, condition, consequence, source, type, ref, alt, change, pos, "
                            + "annotations, batch, phase, side. phase is the variant's phase number (0, 1, 2, ...) "
                            + "and matches exactly: \"phase 1\" is phase:1. side is where its lollipop is drawn: "
                            + "side:top stands up above the track line, side:bottom hangs down below it. "
                            + "\"the top phase\", \"the upper ones\", \"the ones above the track\" are side:top; "
                            + "\"the bottom phase\", \"the lower ones\", \"below the track\" are side:bottom"
                    }
                },
                count: (a) => vhits(a.query).length,
                run: (a) => {
                    const hits = vhits(a.query);
                    selectVariants(hits);
                    result('Selected ' + hits.length + ' of ' + vrows().length + ' variants.');
                },
                preview: (a) => 'select the variants ' + (('' + (a.query || '')).trim()
                    ? ('matching “' + a.query + '”') : '(all of them)')
            },
            {
                // THE OFF-TARGET REPORT, from results already on the compounds. "show me the
                // off-target report" was refused as not something the editor does, though the
                // report itself has been in Compounds all along -- the catalogue could run a
                // screen and could fold off-targets into a design report, but had no way to
                // just show what the last screen found.
                name: 'show_offtarget_report',
                summary: 'SHOW THE OFF-TARGET REPORT for the compounds: which genes they hit, as two '
                    + 'tables -- by gene (which genes this set keeps running into) and by compound '
                    + '(what each one hits) -- with downloads. "show me the off-target report", "what '
                    + 'did the off-target screen find", "which genes do these hit", "off-target '
                    + 'results". It reads the results already stored on the compounds and runs '
                    + 'nothing; use run_offtarget_screen to actually screen them.',
                needs: 'compounds', opens: true,
                params: {
                    scope: {
                        type: 'enum', values: ['all', 'selected'],
                        about: 'selected for "these" or "the selected ones". Omit to report on the '
                            + 'selection when there is one and on every compound otherwise'
                    },
                    track: { type: 'string', about: 'which track, by name. Omit unless the request names one' }
                },
                count: (a) => reportSet(a).list.length,
                run: (a) => {
                    const { list } = reportSet(a);
                    if (!list.length) { result('No compounds to report on.'); return; }
                    return exec('baja/manchester/menu/selected-off-target-genes.js', graph, list);
                },
                preview: (a) => {
                    if (a.track && !matchTrack(a.track)) return 'show the off-target report for \u201c' + a.track + '\u201d';
                    const { list, where } = reportSet(a);
                    const n = list.filter((o) => o && o.offtargetsRun).length;
                    // How many have actually been screened is the thing worth knowing before
                    // opening it: a table of "not screened" is a different answer from a clean one.
                    return 'show the off-target report for ' + list.length + ' compound'
                        + (list.length === 1 ? '' : 's') + where
                        + ' \u00b7 ' + (n ? (n + ' screened') : 'none screened yet');
                },
                argBlocker: (a) => {
                    if (a.track && !matchTrack(a.track)) return 'no single track matches \u201c' + a.track + '\u201d';
                    const { list } = reportSet(a);
                    if (!list.length) {
                        return (a.scope === 'selected') ? 'no compounds are selected' : 'no compounds to report on';
                    }
                    return '';
                }
            },
            {
                // OFF-TARGET SCREENING FROM THE BOX. The screens have always been in Design >
                // Off-targets; nothing in the catalogue reached them, so "run off-targets on
                // compounds with no off-target values" came back as not something the editor
                // does. The "no off-target values" part is a scope the screens did not have
                // either: `unscreened` was added to them for this, so the compounds that have
                // never been screened can be screened without first selecting them by hand.
                name: 'run_offtarget_screen',
                summary: 'RUN AN OFF-TARGET SCREEN on the compounds of a track: "run off-targets", '
                    + '"screen these ASOs for off-targets", "run off-targets on compounds with no '
                    + 'off-target values", "screen the selected compounds". Results attach to the '
                    + 'compounds, so the design report and the off-target filters read them afterwards.',
                needs: 'compounds', opens: true,
                params: {
                    scope: {
                        type: 'enum', values: ['all', 'unscreened', 'selected'], default: 'all',
                        about: 'which compounds. unscreened is the ones that have NO off-target value '
                            + 'yet -- "compounds with no off-target values", "the ones that have not '
                            + 'been screened", "whatever is missing". selected is the ones currently '
                            + 'selected. all is every compound on the track'
                    },
                    method: {
                        type: 'enum', values: ['full', 'seed', 'fuzzy'], default: 'full',
                        about: 'full screens the whole antisense strand and is the default for an ASO. '
                            + 'seed screens positions 2-8 of the guide, which is what drives siRNA '
                            + 'off-target silencing. fuzzy is a tolerant edit-distance search that also '
                            + 'finds near-matches, and it always covers every compound on the track'
                    },
                    track: { type: 'string', about: 'which track, by name. Omit unless the request names one' }
                },
                count: (a) => screenPool(a).list.length,
                run: (a) => {
                    const { t, list } = screenPool(a);
                    if (!t) { result('No compounds on any open track to screen.'); return; }
                    const m = a.method || 'full';
                    if (m === 'fuzzy') {
                        return exec('baja/data/aso-offtarget.js', '', window['env']['apiUrl'],
                            graph, genegraph_panel_layout, t);
                    }
                    if (!list.length) { result('No compounds in that scope to screen.'); return; }
                    // true keeps the tools' original meaning of 'selected'; the word is the new scope.
                    const scope = (a.scope === 'selected') ? true
                        : (a.scope === 'unscreened' ? 'unscreened' : false);
                    return exec(m === 'seed'
                        ? 'baja/manchester/menu/run-off-target-tool-seed-seq.js'
                        : 'baja/manchester/menu/run-off-target-tool.js',
                        graph, genegraph_panel_layout, scope, t);
                },
                preview: (a) => {
                    if (a.track && !matchTrack(a.track)) return 'screen \u201c' + a.track + '\u201d for off-targets';
                    const { t, list } = screenPool(a);
                    const m = a.method || 'full';
                    const how = { full: 'the full antisense strand', seed: 'the seed region (positions 2-8)',
                        fuzzy: 'a fuzzy edit-distance search' }[m];
                    const what = (m === 'fuzzy') ? 'every compound'
                        : (list.length + ' ' + ({ unscreened: 'never-screened ', selected: 'selected ' }[a.scope] || '')
                            + 'compound' + (list.length === 1 ? '' : 's'));
                    return 'screen ' + what + (t ? (' on ' + (t.name || 'the track')) : '') + ' for off-targets, using ' + how;
                },
                argBlocker: (a) => {
                    if (a.track && !matchTrack(a.track)) {
                        return 'no single track matches \u201c' + a.track + '\u201d';
                    }
                    const { t, list } = screenPool(a);
                    if (!t) return 'no open track carries compounds';
                    // The fuzzy search takes no scope, so asking for one would run something
                    // other than what was asked for. Said before the button, not after it.
                    if ((a.method === 'fuzzy') && a.scope && a.scope !== 'all') {
                        return 'the fuzzy search screens every compound on the track; it cannot be limited to the '
                            + a.scope + ' ones. Use the full or seed screen for that';
                    }
                    if (!list.length) {
                        if (a.scope === 'unscreened') {
                            return 'every compound on ' + (t.name || 'that track') + ' has already been screened';
                        }
                        if (a.scope === 'selected') return 'no compounds are selected on ' + (t.name || 'that track');
                        return 'no compounds on ' + (t.name || 'that track');
                    }
                    return '';
                }
            },
            {
                // "generate aso report" came back as "not something the editor can do", though
                // Design > Therapeutics has written this report all along. The report itself is
                // unchanged; it is reachable from the box now.
                name: 'generate_design_report',
                summary: 'GENERATE THE DESIGN REPORT for the compounds on a track: "generate aso '
                    + 'report", "generate oligo report", "write the design report", "report on these '
                    + 'ASOs". It gathers the target, the layers, the compounds, their chemistry and '
                    + 'their off-targets and writes them up, and where the compounds are '
                    + 'allele-selective it adds a section ordering them by how far they diverge from '
                    + 'the reference. The report opens in a reader that can save it as PDF or markdown.',
                needs: 'compounds', opens: true,
                params: {
                    track: { type: 'string', about: 'which track, by name. Omit unless the request names one' }
                },
                run: (a) => {
                    const t = compoundTrack(a);
                    if (!t) { result('No compounds on any open track to report on.'); return; }
                    return exec('baja/manchester/menu/design-report.js', graph, genegraph_panel_layout, t);
                },
                preview: (a) => {
                    // A name that matches nothing must not read as a report on some other
                    // track: the blocker stops the run either way, but the line above it is
                    // what the user actually reads.
                    if (a.track && !matchTrack(a.track)) return 'write the design report for \u201c' + a.track + '\u201d';
                    const t = compoundTrack(a);
                    const n = t ? (t.oligos || []).length : 0;
                    return 'write the design report' + (t ? (' for ' + n + ' compound' + (n === 1 ? '' : 's')
                        + ' on ' + (t.name || 'the track')) : '');
                },
                // Several tracks carry compounds: the report covers ONE track, so which one is the
                // user's call rather than whichever comes first.
                choices: (a) => {
                    if (a.__track || a.track) return [];
                    const withC = tracks().filter((x) => (x.oligos || []).length);
                    if (withC.length < 2) return [];
                    return withC.map((t) => ({
                        label: t.name || '(unnamed track)',
                        detail: (t.oligos || []).length + ' compound' + ((t.oligos || []).length === 1 ? '' : 's')
                            + ((t.oligos || []).some((o) => o && o.alleleSelective) ? ' \u00b7 allele-selective' : ''),
                        args: Object.assign({}, a, { __track: t })
                    }));
                },
                choiceTitle: () => 'Design report \u2014 for which track?',
                argBlocker: (a) => (a.track && !matchTrack(a.track))
                    ? ('no single track matches \u201c' + a.track + '\u201d')
                    : ''
            },
            {
                // PLACE A NAMED VARIANT ON THE TRACK. "add this mutation R237W to the DNM1
                // track" had nowhere to go: the facility exists -- it is "Describe a variant"
                // in the data library -- and the ask box could not reach it, so the planner
                // reported that the editor does not do this at all.
                //
                // It is annotation, not editing. The resolver normalises the description, the
                // CHECK is done against the track's own coding sequence base by base
                // (py/bio/variant-from-prompt.py), and what lands is a marker on the view. No
                // sequence record is altered by it.
                name: 'add_variant_from_description',
                summary: 'PUT A VARIANT NAMED IN THE REQUEST ONTO THE LOADED TRACKS, as a '
                    + 'marker: an rsID ("rs1567203083", "rs113994095"), a protein change '
                    + '("R237W", "p.Arg175His", "K27M"), a cDNA change ("c.83A>T"), a genomic '
                    + 'coordinate, or a codon-level edit. THIS IS THE ONE THAT LOADS A SINGLE '
                    + 'VARIANT BY rsID: "load rs1567203083", "load rs113994095", "add '
                    + 'rs1567203083", "show me rs6265", "where is rs3216477", "put rs113994095 '
                    + 'on the track", and equally "add this mutation R237W to the DNM1 track", '
                    + '"put p.Arg175His on TP53", "mark c.83A>T", "annotate R237W here". An rsID '
                    + 'or a genomic coordinate is resolved through Ensembl and placed on EVERY '
                    + 'loaded track whose extent spans it, fetching a covering transcript only '
                    + 'when none does; a protein or cDNA change is checked against the track\'s '
                    + 'own coding sequence base by base before anything is placed. This is for '
                    + 'a variant NAMED in the request; a whole database query belongs to '
                    + 'load_variants.',
                needs: 'track', opens: true,
                params: {
                    description: {
                        type: 'string', required: true,
                        about: 'the change exactly as the request names it: "R237W", '
                            + '"p.Arg175His", "c.83A>T", "rs113994095". Pass the variant alone, '
                            + 'without the track name or the surrounding sentence'
                    },
                    track: { type: 'string', about: 'which track, by name. Omit unless the request names one' }
                },
                run: (a) => {
                    // ALREADY THERE? GO TO IT. Chosen from the list below, which offers the copies
                    // already on a track before it offers to add another.
                    if (a.__goAt != null) {
                        const hits = placedAlready(a);
                        const h = hits[+a.__goAt];
                        if (!h) { result('That variant is no longer on the track.'); return; }
                        const x = +h.v.xi;
                        const len = Math.max(1, ('' + (h.v.reference || '')).length);
                        try { selectVariants([h.v]); } catch (e) { }
                        frameRange(h.track, x, x + len);
                        result('Went to ' + ((h.rec && h.rec.name) || h.v.name || a.description)
                            + ' on ' + (h.track.name || 'the track') + '.');
                        return;
                    }
                    const t = pickTrack(a);
                    const list = t ? [t] : (selTracks().length ? selTracks() : tracks());
                    if (!list.length) { result('No track to put it on.'); return; }
                    return exec('baja/data/variant-from-prompt.js', server(), graph,
                        genegraph_panel_layout, list, ('' + (a.description || '')).trim());
                },
                preview: (a) => {
                    const t = pickTrack(a);
                    return 'place ' + (a.description ? ('\u201c' + a.description + '\u201d') : 'the variant')
                        + ' on ' + (t ? (t.name || 'the track') : 'the track')
                        + ', checked against its coding sequence first';
                },
                choices: (a) => {
                    // WHAT IS ALREADY ON A TRACK COMES FIRST. This asked "put it on which track?"
                    // whether or not the variant was already sitting on one of the tracks in
                    // front of the person, so the only way to find out was to add a second copy
                    // and notice -- and a track carrying the same change twice has every count
                    // wrong by one and two markers on the same base.
                    //
                    // The copies are offered as somewhere to GO. Adding is still offered under
                    // them, because a second track legitimately wants its own marker for the same
                    // change, and because a match is a judgement -- R237W found as p.Arg237Trp is
                    // the same change, but the person is the one who should say so.
                    const hits = (a.__place || a.__goAt != null) ? [] : placedAlready(a);
                    const go = hits.slice(0, 8).map((h, i) => ({
                        label: 'Go to it on ' + (h.track.name || 'the track'),
                        detail: [(h.rec && h.rec.name) || h.v.name || '',
                            (h.rec && h.rec.clinsig) ? h.rec.clinsig.replace(/_/g, ' ') : '',
                            'already there'].filter(Boolean).join(' \u00b7 '),
                        args: Object.assign({}, a, { __goAt: i })
                    }));
                    // __place carries the decision to add anyway through to the track choice, so
                    // the list that follows is the ordinary one rather than this one again.
                    const add = choicesOver(Object.assign({}, a, { __place: true }),
                        (x) => (x && x.sequence) ? { detail: x.name || 'track' } : null)
                        .map((c) => (go.length
                            ? Object.assign({}, c, { label: 'Add it to ' + c.label + ' anyway' })
                            : c));
                    if (!go.length) return add;
                    // WHEN THE TRACK IS ALREADY DECIDED there is nothing to choose between, so
                    // choicesOver offers nothing -- and a single choice is taken rather than
                    // asked, which would navigate silently when somebody asked to add. Adding is
                    // what they asked for, so it stays on the list beside going to the copy.
                    if (!add.length) {
                        const t2 = pickTrack(a) || tracks()[0];
                        add.push({
                            track: t2,
                            label: 'Add it to ' + ((t2 && t2.name) || 'the track') + ' anyway',
                            detail: 'a second marker for the same change',
                            args: Object.assign({}, a, { __place: true, __track: t2 })
                        });
                    }
                    return go.concat(add);
                },
                choiceTitle: (a) => (placedAlready(a).length
                    ? 'That change is already on a track'
                    : 'Put it on which track?'),
                argBlocker: (a) => {
                    if (!('' + (a.description || '')).trim()) return 'say which change to add, e.g. R237W';
                    const t = pickTrack(a);
                    if (!t) {
                        if (!a.track && choicesOver(a, (x) => (x && x.sequence) ? {} : null).length) return '';
                        return (a && a.track)
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to put it on: there is more than one open';
                    }
                    return '';
                }
            },
            {
                // The Variant designer: every variant ranked by how far its window has diverged
                // from the reference, with the compounds tiled on each and a GO to it.
                name: 'open_variant_designer',
                summary: 'OPEN THE VARIANT DESIGNER: a ranked list of every variant by its divergence '
                    + 'from the reference over a window of bases around it, with the number of compounds '
                    + 'tiled on each and a GO to its location. "open the variant designer", "rank the '
                    + 'variants by divergence", "which variants diverge most from the reference", "which '
                    + 'variants have compounds on them".',
                needs: 'variants', opens: true,
                params: {
                    window: { type: 'number', about: 'the window size in nt when the request gives one ("over 100 bases"). Omit to keep the last one used (50 the first time)' },
                    track: { type: 'string', about: 'one track, by name, when the request names one. Omit for every track' }
                },
                run: (a) => {
                    try {
                        const S = graph.__variantDesigner || (graph.__variantDesigner = { W: 50, samePhase: false, track: null, sort: 'divergence', scroll: 0 });
                        if (a.window != null && +a.window >= 1) S.W = Math.round(+a.window);
                    } catch (e) { }
                    return exec('baja/manchester/menu/variant-designer.js', graph, genegraph_panel_layout, a.track ? (matchTrack(a.track) || null) : null);
                },
                preview: (a) => 'open the Variant designer' + (a.track ? (' on ' + a.track) : '')
                    + (a.window != null ? (', window ' + a.window + ' nt') : ''),
                argBlocker: (a) => (a.track && !matchTrack(a.track)) ? ('no single track matches \u201c' + a.track + '\u201d') : ''
            },
            {
                name: 'remove_variants',
                summary: 'DELETE the variants matching a search query from the tracks.',
                needs: 'variants', destructive: true,
                params: { query: { type: 'string', about: 'same search language as select_variants, fields included (phase:1 for phase 1, side:top / side:bottom for the top or bottom phase). Empty means every variant' } },
                count: (a) => vhits(a.query).length,
                run: (a) => {
                    const hits = vhits(a.query);
                    try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
                    const doomed = new Set(hits.map((r) => r.v));
                    let n = 0;
                    for (const t of tracks()) {
                        if (!t.snpindels) continue;
                        const before = t.snpindels.length;
                        t.snpindels = t.snpindels.filter((v) => !doomed.has(v));
                        n += before - t.snpindels.length;
                    }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    try { if (graph.rescale) graph.rescale(); } catch (e) { }
                    result('Removed ' + n + ' variant' + (n === 1 ? '' : 's') + '. Undo restores them.');
                },
                preview: (a) => 'delete the variants ' + (('' + (a.query || '')).trim()
                    ? ('matching “' + a.query + '”') : '(all of them)')
            },
            {
                name: 'clear_variant_selection',
                summary: 'Deselect every variant: the highlighted SNPs and indels. Does not touch '
                    + 'a selected sequence range.',
                needs: 'variants', params: {},
                run: () => { selectVariants([]); result('Variant selection cleared.'); }
            },
            {
                name: 'show_chemistry_rules',
                summary: 'SHOW THE CHEMISTRY DESIGN RULES, what each one is for, and what each would '
                    + 'do to the compounds here: how many pass it, how many break it, and how many '
                    + 'cannot be judged on it. The rules come from The Chemistry of RNA Therapeutics '
                    + 'and each is shown with the reason it exists and the chapter it is from, so a '
                    + 'compound dropped by one can be argued with. This is what "show the design '
                    + 'rules", "what are the chemistry filters", "why was that one filtered out", '
                    + '"explain the filters", "which rules do these break" and "check the '
                    + 'chemistry" all mean. Each rule it can act on carries a button to select the '
                    + 'compounds breaking it.',
                needs: 'compounds',
                params: {
                    scope: {
                        type: 'enum', values: ['selected', 'all'],
                        about: 'omit to report on the selection when there is one and on everything '
                            + 'when there is not'
                    }
                },
                count: (a) => {
                    const sel = selectedCompoundSet();
                    const useSel = (a.scope !== 'all' && sel.size > 0);
                    return useSel ? sel.size : crows().length;
                },
                run: async (a) => {
                    let r = null;
                    try { r = await exec('baja/chem/chemistry-rules-panel.js', graph, genegraph_panel_layout, a); }
                    catch (e) { result('Could not read the chemistry: ' + (e && e.message ? e.message : e)); return; }
                    if (!r || !r.compounds) { result('There are no compounds here to check.'); return; }
                    // REPORTED FROM THE TALLY THE PANEL DREW, not counted again here: two counts
                    // of one thing is how a panel and a sentence come to disagree about the
                    // same compounds.
                    let broke = 0, worst = null;
                    for (const k of Object.keys(r.tally || {})) {
                        const t = r.tally[k];
                        if (t.broke > broke) { broke = t.broke; worst = k; }
                    }
                    // Named the way the rule names itself. compound-filter already turns a key
                    // into the rule's own label for its descriptions, so the sentence here and
                    // the one on a filter say the same words for the same rule.
                    const label = (() => {
                        try { return F.ruleLabel(worst); } catch (e) { return '' + worst; }
                    })();
                    result('The design rules are listed with the reason for each and what it would do '
                        + 'to these ' + r.compounds + ' compound' + (r.compounds === 1 ? '' : 's')
                        + (broke ? ('. The one most of them break is ' + label + ', at '
                            + broke + '.') : '. None of them is broken by any of these.')
                        + (r.unreadable ? (' ' + r.unreadable + ' carry no chemistry this can read, so '
                            + 'the rules about the gap and the backbone are not judged on them.') : ''));
                    return r;
                },
                preview: (a) => {
                    const sel = selectedCompoundSet();
                    const useSel = (a.scope !== 'all' && sel.size > 0);
                    const n = useSel ? sel.size : crows().length;
                    return 'show the chemistry design rules and what each would do to '
                        + n + ' ' + (useSel ? 'selected ' : '') + 'compound' + (n === 1 ? '' : 's');
                }
            },

            {
                name: 'select_compounds',
                summary: 'Select the compounds (ASOs, siRNAs) matching a FILTER on score band, the '
                    + "scorer's own flags, score, GC, Tm, length, off-target count, modality, name, "
                    + 'or A RUN OF BASES IN THE STRAND THAT GETS MADE. The motif argument is what '
                    + '"find all the G-quartets", "find all g quartet structures", "which ones have '
                    + 'GGGG", "show me the G-quadruplexes", "any G4 motifs", "compounds with a G '
                    + 'run" and "anything with a CpG" all mean: a G-quartet is four G in a row in '
                    + 'the OLIGO, so motif GGGG. IT ALSO FILTERS ON CHEMISTRY, read off the HELM: '
                    + 'the sugar it is built with, the backbone, the phosphorothioate percentage, '
                    + 'the central DNA gap, the scaffold, a modified nucleobase, and whether it '
                    + 'passes or breaks the design rules from The Chemistry of RNA Therapeutics. '
                    + 'So "select the MOE gapmers", "the ones with no DNA gap", "anything fully '
                    + 'phosphorothioate", "the morpholinos", "which ones carry 5-methyl-C" and '
                    + '"everything that breaks a design rule" are all this. This describes '
                    + 'compounds by their properties; it does not act on what is already selected.',
                needs: 'compounds',
                params: {
                    band: { type: 'enum', values: ['red', 'amber', 'notred', 'green'], about: 'red is flagged, amber is red or orange, green is best' },
                    faults: { type: 'enum[]', values: F.FAULTS.map((f) => f.key), about: 'flagged for any of these: ' + F.FAULTS.map((f) => f.key + ' (' + f.label + ')').join(', ') },
                    score_min: { type: 'number' }, score_max: { type: 'number' },
                    gc_min: { type: 'number', about: 'percent' }, gc_max: { type: 'number', about: 'percent' },
                    tm_min: { type: 'number', about: 'degrees C' }, tm_max: { type: 'number', about: 'degrees C' },
                    len_min: { type: 'number', about: 'nt' }, len_max: { type: 'number', about: 'nt' },
                    offtarget_min: {
                        type: 'number',
                        about: 'fewest off-target SITES, counting places in the genome the oligo hits. '
                            + '"more than 10 off-targets" is offtarget_min 11'
                    },
                    offtarget_max: { type: 'number', about: 'most off-target sites. "under 5 off-targets" is 4' },
                    offtarget_genes_min: {
                        type: 'number',
                        about: 'fewest distinct off-target GENES, which is the smaller number. Use this '
                            + 'only when the request says genes; plain "off-targets" means sites'
                    },
                    offtarget_genes_max: { type: 'number', about: 'most distinct off-target genes' },
                    screened: {
                        type: 'boolean',
                        about: 'true keeps only compounds the off-target screen has been RUN on, false '
                            + 'only the ones it has not. A compound that was never screened has an '
                            + 'unknown count and matches no off-target range either way, so it is '
                            + 'never swept up by one'
                    },
                    modality: { type: 'enum', values: ['gapmer', 'steric', 'sirna'] },
                    allele_only: {
                        type: 'boolean',
                        about: 'true keeps only the compounds the allele-selective DESIGNER '
                            + 'marked selective. IT DOES NOT NEGATE: false is ignored and '
                            + 'selects everything, so a request for the compounds that are NOT '
                            + 'allele-selective is compounds_on_reference, never this flag'
                    },
                    motif: {
                        type: 'string',
                        about: 'a run of bases to find in the STRAND THAT GETS MADE, not in the '
                            + 'target: GGGG for a G-quadruplex (G-quartet, G4), GGG for a G-run, '
                            + 'CG for a CpG. Four G in a row stack into a quadruplex in the oligo '
                            + 'itself, which is a synthesis and a toxicity problem; the target '
                            + 'carries CCCC there, so asking the target answers a different '
                            + 'question. Written as DNA or RNA, either reads the same'
                    },
                    chemistry: {
                        type: 'string',
                        about: "a sugar chemistry the compound is built with, written any way: "
                            + "2'-MOE or MOE, 2'-OMe or OMe, 2'-F, LNA, cEt, ENA, GNA, UNA, DNA, "
                            + 'RNA, PMO (morpholino) or PNA. Matches a compound carrying ANY '
                            + 'residue of it, which is what "the MOE gapmers" means'
                    },
                    backbone: {
                        type: 'enum', values: ['ps', 'po', 'mixed', 'neutral'],
                        about: 'ps: predominantly phosphorothioate, which is what an antisense '
                            + 'oligonucleotide uses for nuclease resistance and protein binding. '
                            + 'po: predominantly phosphodiester. mixed: carries both. neutral: a '
                            + 'phosphorodiamidate morpholino or a PNA, which carry no charge'
                    },
                    ps_min: { type: 'number', about: 'the least phosphorothioate, as a percentage of the linkages' },
                    ps_max: { type: 'number', about: 'the most phosphorothioate, as a percentage' },
                    has_gap: {
                        type: 'boolean',
                        about: 'true for a compound with a central DNA gap, which is what recruits '
                            + 'RNase H: the gapmers. false for one without, which is a steric '
                            + 'blocker whatever else it carries. A compound whose chemistry cannot '
                            + 'be read is in NEITHER set'
                    },
                    gap_min: { type: 'number', about: 'the shortest DNA gap, in nucleotides' },
                    gap_max: { type: 'number', about: 'the longest DNA gap' },
                    scaffold: {
                        type: 'enum', values: ['dna', 'rna', 'mixed', 'morpholino', 'pna'],
                        about: 'what the whole chain is built on, for a request about PMOs or PNAs '
                            + 'as a class rather than about one residue'
                    },
                    base_mod: {
                        type: 'string',
                        about: 'a modified nucleobase it carries: 5-methyl-C, pseudouridine, '
                            + 'N1-methyl-pseudouridine, inosine'
                    },
                    breaks_rule: {
                        type: 'string',
                        about: 'the key of one design rule the compound FAILS. show_chemistry_rules '
                            + 'lists the keys, what each one checks and why it exists'
                    },
                    passes_rule: { type: 'string', about: 'the key of one design rule it passes' },
                    breaks_any_rule: {
                        type: 'boolean',
                        about: 'true for every compound failing at least one design rule, false for '
                            + 'the ones that fail none. A rule that could not be judged -- a Tm with '
                            + 'no chemistry-aware value, a gap with no chemistry string -- counts as '
                            + 'neither passed nor broken'
                    },
                    name_contains: { type: 'string' }
                },
                count: (a) => chits(a).length,
                run: async (a) => {
                    const hits = chits(a);
                    // "Selected 210 of 210 compounds" over a selection panel showing the one
                    // compound the user had lassoed. setSelectedCompounds assigns the array
                    // and nothing else: the canvas and the selection window both read each
                    // compound's OWN flag, which nothing here set. The count was the only
                    // thing that happened, and it was right about the filter and wrong about
                    // the selection. baja/chem/select-compounds-set.js does the whole thing.
                    let did = null;
                    try {
                        did = await exec('baja/chem/select-compounds-set.js', graph,
                            hits.map((r) => ({ o: r.o, t: r.t })), { add: false });
                    } catch (e) { did = null; }
                    const n = (did && did.drawn) || 0;
                    // Counted from the compounds that took the selection, not from the ones
                    // that matched the filter.
                    result('Selected ' + n + ' of ' + crows().length + ' compounds.'
                        + ((did && did.why) ? (' ' + did.why + '.') : ''));
                },
                preview: (a) => 'select the compounds: ' + F.describe(a) + offtargetNote(a),
                // allele_only: false IS A NO-OP, and that makes it the most dangerous way to
                // read "select all compounds that are non-allele selective": compound-filter
                // acts only when the flag is truthy, so the negation selects EVERY compound
                // and reports "Selected 210 of 210 compounds" -- a confident wrong answer
                // rather than a refusal.
                //
                // Blocked only when the flag is explicitly false AND nothing else in the
                // filter constrains anything, which is exactly the shape of a negation
                // expressed through it. A real filter that happens to carry allele_only false
                // alongside genuine criteria is untouched, and so is a plain "select all
                // compounds", which names no flag at all.
                argBlocker: (a) => {
                    if (!a || a.allele_only !== false) return '';
                    const real = Object.keys(a).some((k) => k !== 'allele_only'
                        && a[k] != null && a[k] !== '' && !(Array.isArray(a[k]) && !a[k].length));
                    if (real) return '';
                    return 'this filter cannot select the compounds that are NOT '
                        + 'allele-selective: the allele_only flag keeps the selective ones and '
                        + 'does not negate. Ask for compounds_on_reference, which compares each '
                        + 'target with the sequence under it';
                }
            },


            {
                // GETTING TO THE SELECTION, not just being told it exists.
                //
                // 43 compounds selected out of 210, zoomed out to a 110 KB gene: the panel says
                // there is a selection and the canvas cannot show where, because out there a
                // 20-mer is one or two pixels. Markers help, but the thing actually wanted is to
                // GO there, and that needs no renderer path to cooperate.
                //
                // all frames every selected compound at once, which on a tiled design is most of
                // the gene and so says where the clusters are rather than letting you read one.
                // next steps through them in order, which is how you read them: each call frames
                // the following cluster, wrapping at the end.
                name: 'zoom_to_selected_compounds',
                summary: 'ZOOM TO THE SELECTED COMPOUNDS, so a selection can be found on the '
                    + 'canvas instead of only counted. The answer to "zoom to the selected '
                    + 'compounds", "where are the selected compounds", "take me to the '
                    + 'selection", "find the compounds I just selected", "show me where they '
                    + 'are", and with how=next to "next selected compound" or "step through the '
                    + 'selection". Reads the selection by BOTH routes the editor keeps -- a '
                    + 'lasso and setSelectedCompounds -- so it finds whatever is selected '
                    + 'however it was selected. Use this after a selection that reports a count '
                    + 'the user then cannot locate.',
                needs: 'compounds',
                params: {
                    how: {
                        type: 'enum', values: ['all', 'next'], default: 'all',
                        about: 'all frames every selected compound at once, which shows where the '
                            + 'clusters are; next moves to the following one in order and wraps '
                            + 'at the end, which is how you read them one at a time'
                    }
                },
                // Through the one module, which the menu row also calls: two copies of a
                // framing rule drift, and the version here had already started to.
                run: async (a) => exec('baja/manchester/menu/zoom-to-selected-compounds.js', graph, {
                    how: (a && a.how === 'next') ? 'next' : 'all'
                }),
                preview: (a) => ((a && a.how === 'next')
                    ? 'Zoom to the next selected compound'
                    : 'Zoom out to frame every selected compound')
            },
            {
                // ALLELE-SELECTIVITY IS DECIDED FROM THE SEQUENCES, BOTH WAYS ROUND. A
                // compound is allele-selective when it sits ON a variant and its target is the
                // MUTANT reading of the sequence under it rather than the reference reading.
                // The allele_only filter on select_compounds cannot answer either direction: it
                // reads a record the allele-selective designer writes, and most compounds on a
                // canvas were never through that designer.
                //
                // The first version of this compared the target against the plain track
                // sequence. That answered only the negative case, and answered it WRONGLY for
                // every compound with no variant under it, which on a real canvas is most of
                // them. Those are now an answer of their own: the question does not apply.
                name: 'compounds_on_reference',
                summary: 'SELECT COMPOUNDS BY WHETHER THEY ARE ALLELE-SELECTIVE, decided from '
                    + 'the sequences rather than from any design record. A compound is '
                    + 'allele-selective when it sits ON a variant AND its target sequence is '
                    + 'the MUTANT reading of the sequence under it: it binds the mutant copy '
                    + 'and not the wild-type one. A compound whose target is the REFERENCE '
                    + 'reading binds the wild-type allele just as well, so it discriminates '
                    + 'nothing. THIS IS THE ONLY WAY TO SELECT EITHER GROUP; select_compounds '
                    + 'cannot, and its allele_only flag does not negate. mode selective is the '
                    + 'answer to "select all allele-selective compounds", "which oligos '
                    + 'discriminate the mutation", "select the ones that only hit the mutant"; '
                    + 'mode not_selective is the answer to "select all non-allele-selective '
                    + 'compounds", "select all compounds that are non-allele selective", "find '
                    + 'all compounds that are not allele selective", "which compounds are not '
                    + 'allele specific", "which ones do not discriminate the mutation", and it '
                    + 'is the COMPLEMENT of selective: every compound that could be answered '
                    + 'and is not selective, which includes the ones sitting on no variant at '
                    + 'all. mode targets_reference is the narrower question, for "which oligos '
                    + 'match the reference" or "select the compounds that target the '
                    + 'wild-type". '
                    + 'The variant alleles are read in the frame the TRACK agrees with, so a '
                    + 'variant recorded by genomic coordinate on a minus-strand gene is not '
                    + 'taken raw, and a track built from a sample, which already reads the '
                    + 'mutant, still answers correctly. The compound orientation is MEASURED, '
                    + 'so a minus-strand design is not reported backwards, and U is read as T '
                    + 'so an RNA target compares against a DNA track. A compound with NO '
                    + 'variant under it is in NEITHER group: the question does not apply, and '
                    + 'it is reported separately rather than counted as non-selective. So are '
                    + 'the ones that read the same on both copies, that match neither copy, '
                    + 'and that cannot be compared at all.',
                needs: 'compounds',
                params: {
                    mode: {
                        type: 'enum',
                        values: ['not_selective', 'selective', 'targets_reference'],
                        default: 'not_selective',
                        about: 'selective selects the compounds whose target is the MUTANT '
                            + 'reading of the sequence under them, so they bind the mutant copy '
                            + 'only. not_selective selects EVERY OTHER compound that could be '
                            + 'answered, which is what the words mean: the ones targeting the '
                            + 'reference, the ones sitting on no variant at all, and the ones '
                            + 'that read the same on both copies. With 210 compounds of which '
                            + '155 are selective, not_selective is the other 55. '
                            + 'targets_reference is the narrower reading, for "which ones target '
                            + 'the wild-type at the variant": its target IS the reference read '
                            + 'at a variant it sits on, which is a design that went wrong rather '
                            + 'than one that was never about an allele'
                    },
                    track: {
                        type: 'string',
                        about: 'limit it to one track, by name. Omit for every open track'
                    },
                    add: {
                        type: 'boolean',
                        about: 'add to the current selection instead of replacing it'
                    },
                    mark: {
                        type: 'boolean',
                        about: 'draw an AS badge beside every allele-selective compound on the '
                            + 'canvas and change no selection. The answer to "mark the '
                            + 'allele-selective compounds", "label which ones are allele '
                            + 'selective", "show me on the canvas which compounds discriminate"'
                    }
                },
                run: async (a) => exec('baja/manchester/menu/select-compounds-on-reference.js', graph, {
                    mode: (a && (a.mode === 'selective' || a.mode === 'targets_reference'))
                        ? a.mode : 'not_selective',
                    track: a && a.track, add: !!(a && a.add), markOnly: !!(a && a.mark)
                }),
                preview: (a) => ((a && a.mark)
                    ? 'Mark every allele-selective compound with an AS badge on the canvas'
                    : ((a && a.mode === 'selective')
                        ? 'Select the allele-selective compounds: the target is the mutant reading of the sequence under them'
                        : ((a && a.mode === 'targets_reference')
                            ? 'Select the compounds whose target is the reference read at a variant they sit on'
                            : 'Select every compound that is NOT allele-selective, including the ones sitting on no variant')))
                    + ((a && a.track) ? (' on ' + a.track) : '')
            },
            {
                name: 'remove_compounds',
                summary: 'DELETE the compounds matching that same FILTER from the tracks. For "delete '
                    + 'the selected compounds", which names no filter, use remove_selected instead.',
                needs: 'compounds', destructive: true,
                params: null,     // filled below: the same params as select_compounds
                count: (a) => chits(a).length,
                run: (a) => {
                    const hits = chits(a);
                    try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
                    const doomed = new Set(hits.map((r) => r.o));
                    let n = 0;
                    for (const t of tracks()) {
                        if (!t.oligos) continue;
                        const before = t.oligos.length;
                        t.oligos = t.oligos.filter((o) => !doomed.has(o));
                        n += before - t.oligos.length;
                    }
                    try {
                        graph.setSelectedCompounds((graph.selectedCompounds || [])
                            .filter((s) => s && s.o && !doomed.has(s.o)));
                    } catch (e) { }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    result('Removed ' + n + ' compound' + (n === 1 ? '' : 's') + '. Undo restores them.');
                },
                preview: (a) => 'delete the compounds: ' + F.describe(a) + offtargetNote(a)
            },
            {
                // BOOKMARK THIS SITE. "bookmark this site dua" used to come back as "not something
                // the editor can do ... likely a browser or application-level feature", because
                // nothing in the catalogue saved a place. The name is whatever the user put after
                // the verb, which is the part the planner has to be told to keep.
                name: 'bookmark_site',
                summary: 'SAVE THE CURRENT VIEW as a named bookmark, to come back to later: "bookmark '
                    + 'this site dua", "bookmark this as the hotspot", "save this view as exon 7", '
                    + '"remember this place". It records where the camera is now and changes nothing '
                    + 'on the canvas.',
                needs: 'track',
                params: {
                    name: {
                        type: 'string', required: true,
                        about: "what to call it, taken from the request itself: in \"bookmark this site "
                            + "dua\" the name is \"dua\", in \"bookmark this as the hotspot\" it is \"the "
                            + "hotspot\". Use the user's own words, without the words bookmark / save / "
                            + "this site"
                    }
                },
                run: (a) => {
                    const r = BM.save(a.name);
                    if (r.error) { result(r.error); return; }
                    result('Bookmarked \u201c' + r.bm.name + '\u201d at ' + BM.where(r.bm)
                        + (r.replaced ? ' \u2014 replaced the earlier one of that name.'
                            : '. Say \u201cgo to ' + r.bm.name + '\u201d to come back.'));
                },
                preview: (a) => 'bookmark this view as \u201c' + a.name + '\u201d'
            },
            {
                name: 'go_to_bookmark',
                summary: 'GO BACK TO A SAVED BOOKMARK: "go to dua", "take me back to the hotspot", "go '
                    + 'to my bookmark". Puts the camera back where it was when the bookmark was saved. '
                    + 'With no name, or when several match, the bookmarks are offered to pick from. Use '
                    + 'this only for a name that was bookmarked; a position such as c.778 is '
                    + 'go_to_position, and a thing on the canvas is zoom_to_objects.',
                needs: 'track',
                params: {
                    name: { type: 'string', about: "the bookmark's name when the request names one. Omit to be offered every bookmark" }
                },
                run: async (a) => {
                    const b = a.__bm || (a.name ? (BM.find(a.name)[0] || null) : null);
                    if (!b) { result(a.name ? ('No bookmark called \u201c' + a.name + '\u201d.') : 'No bookmarks saved yet.'); return; }
                    await BM.go(b);
                    result('Bookmark \u00b7 ' + b.name + ' (' + BM.where(b) + ').');
                },
                preview: (a) => 'go to the bookmark' + (a.name ? (' \u201c' + a.name + '\u201d') : ''),
                choices: (a) => {
                    if (a.__bm) return [];
                    return (a.name ? BM.find(a.name) : BM.list()).map((b) => ({
                        label: b.name, detail: BM.where(b) + ' \u00b7 ' + BM.when(b),
                        args: Object.assign({}, a, { __bm: b })
                    }));
                },
                choiceTitle: () => 'Go to which bookmark?',
                argBlocker: (a) => {
                    if (a.__bm) return '';
                    const hits = a.name ? BM.find(a.name) : BM.list();
                    if (!hits.length) {
                        return a.name ? ('no bookmark called \u201c' + a.name + '\u201d')
                            : 'no bookmarks saved yet: say \u201cbookmark this site <name>\u201d first';
                    }
                    return '';
                }
            },
            {
                name: 'open_bookmarks',
                summary: 'OPEN THE BOOKMARKS PANEL: every saved bookmark, each with a GO and a Delete. '
                    + '"show my bookmarks", "list my bookmarks", "manage bookmarks".',
                opens: true, params: {},
                run: () => { BM.open(); },
                preview: () => 'open the bookmarks panel (' + BM.list().length + ' saved)'
            },
            {
                // WHAT EACH EXON IS WORTH TO THE PROTEIN. The coupling readout on a track is
                // one number for the whole gene -- how far the protein follows its mRNA,
                // measured or predicted -- and it has no exon in it, so it cannot say what
                // losing exon 15 does. This asks the same question per exon, from the skip
                // isoform: drop the exon, translate what is left, and see what comes out.
                name: 'exon_protein_consequence',
                summary: 'FOR EVERY EXON, WHAT SKIPPING IT WOULD DO TO THE PROTEIN: '
                    + 'in-frame loss, a frameshift to a premature stop and whether that is '
                    + 'degraded by NMD or leaves a truncated protein. "what does skipping '
                    + 'each exon do to the protein", "which exons matter", "per-exon protein '
                    + 'consequence", "which exon must not be lost", "map the exon '
                    + 'consequences". Opens a sorted screen, worst first, and each row goes '
                    + 'to its exon. For ONE exon, the exon menu already answers it.',
                needs: 'track',
                params: {
                    track: { type: 'string', about: 'which track, by name. Omit unless the request names one: with several open, the user is offered each' }
                },
                run: async (a) => {
                    const t = pickTrack(a);
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    let w = null;
                    try {
                        w = await exec('baja/lib/working.js', 'Exon consequences for ' + (t.name || 'the track'),
                            'Each exon is dropped in turn and what is left is translated.');
                    } catch (e) { w = null; }
                    let rows = [];
                    try {
                        rows = await exec('baja/bio/orfs/exon-consequence-map.js', t, {
                            onStep: (i, n) => { try { if (w) w.step('exon ' + i + ' of ' + n); } catch (e) { } }
                        });
                    } catch (e) {
                        try { if (w) w.fail('Could not read the exons: ' + (e && e.message ? e.message : e)); } catch (e2) { }
                        result('Could not work out the exon consequences for ' + (t.name || 'that track') + '.');
                        return;
                    }
                    try { if (w) w.done(); } catch (e) { }
                    if (!rows.length) {
                        result((t.name || 'That track') + ' has no annotated exons to assess.');
                        return;
                    }
                    const bad = rows.filter((r) => r.ok && r.severity <= 1).length;
                    await exec('baja/bio/orfs/exon-consequence-screen.js', graph, genegraph_panel_layout, {
                        track: t, gene: (t.name || 'this track'), rows: rows,
                        // Closing the screen on a row and landing on that exon is the same
                        // move going to an exon makes, so it is the same code.
                        onGo: async (r) => {
                            try { if (typeof graph.clearSequenceSelections === 'function') graph.clearSequenceSelections(); } catch (e) { }
                            t.markstart = r.start; t.markend = r.end; t.showResizeBar = true;
                            try { graph.startX = t.tgraph.X(r.start); graph.endX = t.tgraph.X(r.end); } catch (e) { }
                            try { graph.selectedTrack = t; } catch (e) { }
                            try { await frameRange(t, r.start, r.end); } catch (e) { }
                            try { if (graph.wake) graph.wake(); } catch (e) { }
                            result('exon ' + r.index + ' \u00b7 ' + (r.ok ? r.verdict : 'not assessed'));
                        }
                    });
                    result(rows.length + ' exons assessed on ' + (t.name || 'the track') + ': '
                        + bad + ' whose loss destroys the message.');
                },
                preview: (a) => {
                    const t = pickTrack(a);
                    const R = t ? regionsNow(t) : null;
                    const n = R ? R.exons().length : 0;
                    return 'work out, for ' + (n ? ('each of the ' + n + ' exons of ') : 'each exon of ')
                        + (t ? (t.name || 'the track') : 'the track')
                        + ', what skipping it would do to the protein \u00b7 in-frame loss, '
                        + 'frameshift to a premature stop, NMD or a truncated protein';
                },
                choices: (a) => choicesOver(a, (x) => {
                    const Rx = regionsNow(x);
                    const l = Rx && Rx.exons();
                    return (l && l.length) ? { detail: l.length + ' exon' + (l.length === 1 ? '' : 's') } : null;
                }),
                choiceTitle: () => 'Assess the exons of which track?',
                argBlocker: (a) => {
                    const t = pickTrack(a);
                    if (!t) {
                        if (!a.track && choicesOver(a, (x) => {
                            const Rx = regionsNow(x);
                            const l = Rx && Rx.exons();
                            return (l && l.length) ? {} : null;
                        }).length) return '';
                        return (a && a.track)
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to assess: there is more than one open';
                    }
                    const R = regionsNow(t);
                    if (R && !R.exons().length) return (t.name || 'That track') + ' has no annotated exons';
                    return '';
                }
            },
            {
                // SHOW ME EACH EXON. Going to one region is an operation; going to all of
                // them in turn was not, so "show me each exon and spend 3 seconds on each"
                // came back as "nothing in the editor does that" -- while the editor could
                // already frame any one of them and had nothing to do but repeat itself.
                name: 'tour_regions',
                summary: 'WALK THROUGH EVERY EXON (or every intron) ON A TRACK IN TURN, '
                    + 'framing each one and holding it before moving to the next: "show me '
                    + 'each exon and spend 3 seconds on each", "step through the exons", '
                    + '"tour the introns", "play through every exon one at a time". It runs '
                    + 'on screen and can be paused, stepped back and forward, and stopped. '
                    + 'For ONE region, use go_to_position instead.',
                needs: 'track',
                params: {
                    region: {
                        type: 'string',
                        about: 'what to step through: "exons" or "introns"',
                        default: 'exons'
                    },
                    seconds: {
                        type: 'string',
                        about: 'how long to hold each one, in seconds, exactly as the request '
                            + 'says it ("3", "1.5"). Omit unless the request gives a time',
                        default: '3'
                    },
                    track: { type: 'string', about: 'which track, by name. Omit unless the request names one: with several open, the user is offered each' }
                },
                run: async (a) => {
                    const t = pickTrack(a);
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const R = await regionsOf(t);
                    if (!R) { result('Could not read the exons of ' + (t.name || 'that track') + '.'); return; }
                    const kind = tourKind(a);
                    const list = (kind === 'intron') ? R.introns() : R.exons();
                    if (!list || !list.length) {
                        result((t.name || 'That track') + ' has no annotated ' + kind + 's to step through.');
                        return;
                    }
                    const items = [];
                    for (let i = 1; i <= list.length; i++) {
                        const got = R.resolve({ region: kind, index: i });
                        if (got && !got.error) {
                            items.push({ label: (t.name || 'Track') + ' \u00b7 ' + got.label,
                                start: got.start, end: got.end });
                        }
                    }
                    if (!items.length) { result('Could not place the ' + kind + 's of ' + (t.name || 'that track') + '.'); return; }
                    const secs = tourSeconds(a);
                    // Selecting and framing are the editor's own, handed to the tour rather
                    // than written again inside it: a stop on exon 7 leaves the editor in
                    // exactly the state that going to exon 7 leaves it in.
                    const r = await exec('baja/bio/region-tour.js', graph, t, items, {
                        seconds: secs,
                        select: (it) => {
                            try { if (typeof graph.clearSequenceSelections === 'function') graph.clearSequenceSelections(); } catch (e) { }
                            t.markstart = it.start;
                            t.markend = it.end;
                            t.showResizeBar = true;
                            try { graph.startX = t.tgraph.X(it.start); graph.endX = t.tgraph.X(it.end); } catch (e) { }
                            try { graph.selectedTrack = t; } catch (e) { }
                            try { if (graph.wake) graph.wake(); } catch (e) { }
                        },
                        frame: (it) => frameRange(t, it.start, it.end)
                    });
                    const n = (r && r.shown) || 0;
                    result((r && r.stopped)
                        ? ('Stopped after ' + n + ' of ' + items.length + ' ' + kind + 's.')
                        : ('Showed all ' + items.length + ' ' + kind + 's of ' + (t.name || 'the track') + '.'));
                },
                preview: (a) => {
                    const t = pickTrack(a);
                    const kind = tourKind(a);
                    const secs = tourSeconds(a);
                    const R = t ? regionsNow(t) : null;
                    const list = R ? ((kind === 'intron') ? R.introns() : R.exons()) : null;
                    const n = list ? list.length : 0;
                    return 'step through ' + (n ? ('all ' + n + ' ' + kind + 's of ') : ('every ' + kind + ' of '))
                        + (t ? (t.name || 'the track') : 'the track')
                        + ', framing each and holding it ' + secs + ' second' + (secs === 1 ? '' : 's')
                        + (n ? (' \u00b7 about ' + Math.round(n * (secs + 0.6)) + ' s, stoppable') : ' \u00b7 stoppable');
                },
                // One Go per track, as everywhere else: each transcript has its own exons.
                choices: (a) => choicesOver(a, (x) => {
                    const Rx = regionsNow(x);
                    if (!Rx) return null;
                    const kind = tourKind(a);
                    const l = (kind === 'intron') ? Rx.introns() : Rx.exons();
                    return l && l.length ? { detail: l.length + ' ' + kind + (l.length === 1 ? '' : 's') } : null;
                }),
                choiceTitle: (a) => 'Step through the ' + tourKind(a) + 's of which track?',
                argBlocker: (a) => {
                    const t = pickTrack(a);
                    const kind = tourKind(a);
                    if (!t) {
                        if (!a.track && choicesOver(a, (x) => {
                            const Rx = regionsNow(x);
                            const l = Rx && ((kind === 'intron') ? Rx.introns() : Rx.exons());
                            return (l && l.length) ? {} : null;
                        }).length) return '';
                        return (a && a.track)
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to step through: there is more than one open';
                    }
                    const R = regionsNow(t);
                    const l = R && ((kind === 'intron') ? R.introns() : R.exons());
                    if (R && (!l || !l.length)) return (t.name || 'That track') + ' has no annotated ' + kind + 's';
                    return '';
                }
            },
            {
                // GOTO ONE POSITION, zoomed in far enough to read the bases. "goto c.778" was
                // read as select_sequence_region with start=end=778, which counted from the start
                // of the TRACK rather than the A of the ATG, refused outright whenever more than
                // one track was open, and framed a 1-nt selection with a margin of 8 -- nowhere
                // near letter resolution. With several tracks open and none named, this offers a
                // Go per track the position exists on: c.778 is a different place on each
                // transcript, and which one was meant is the user's call.
                name: 'go_to_position',
                summary: 'GO TO A POSITION OR A NAMED REGION on a track and zoom in until it '
                    + 'can be read: "goto c.778", "go to c.-12", "jump to c.*30", "show me '
                    + 'c.1234+5", "take me to position 1520", AND "go to exon 15", "jump to '
                    + 'intron 3", "show me the 3\u2032 UTR". A single position is marked as the '
                    + 'selection; a named region is framed and selected whole, since an exon '
                    + 'is a stretch and showing one base of it would be showing the wrong '
                    + 'thing. A TRACK NAME IS ALSO A PLACE: "goto DNM3_3utr", "show me '
                    + 'DNM1", "take me to the DNM3 track" frame that whole track, so pass '
                    + 'the name as the position rather than splitting it into a track and a '
                    + 'region it may not have. Use this, not select_sequence_region, whenever '
                    + 'the request is about GOING somewhere or LOOKING at it.',
                needs: 'track',
                params: {
                    position: {
                        type: 'string', required: true,
                        about: 'the place exactly as written: HGVS coding notation (c.778, c.-12 in '
                            + "the 5' UTR, c.*30 after the stop, c.778+5 in an intron), a plain number, "
                            + 'which is a coordinate counted from the start of the track, or a named '
                            + 'region ("exon 15", "intron 3", "the 3\u2032 UTR", "the CDS")'
                    },
                    track: { type: 'string', about: 'which track, by name. Omit unless the request names one: with several open, the user is offered each' }
                },
                run: async (a) => {
                    // A POSITION THAT NAMES A TRACK MEANS THAT TRACK. Framing it whole is
                    // what "goto dnm3_3utr" asks for, and it is the only reading under
                    // which the sentence has an answer at all.
                    const named = trackNamed(a.position);
                    if (named) {
                        const lo = Math.min(+named.xi, +named.xf), hi = Math.max(+named.xi, +named.xf);
                        try { if (typeof graph.clearSequenceSelections === 'function') graph.clearSequenceSelections(); } catch (e) { }
                        try { graph.selectedTrack = named; } catch (e) { }
                        try { await frameRange(named, lo, hi); } catch (e) { }
                        try { if (graph.wake) graph.wake(); } catch (e) { }
                        result((named.name || 'That track') + ' \u00b7 the whole track \u00b7 '
                            + (hi - lo + 1).toLocaleString() + ' bases ('
                            + lo.toLocaleString() + '\u2013' + hi.toLocaleString() + ').');
                        return;
                    }
                    const t = pickTrack(a);
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const R = await regionsOf(t);
                    if (!R) { result('Could not read the exons of ' + (t.name || 'that track') + '.'); return; }
                    const r = R.position(a.position);
                    // A NAMED REGION IS A STRETCH, SO IT IS FRAMED, NOT POINTED AT. Going to
                    // exon 15 and marking one base of it would be showing the wrong thing:
                    // the same framing the selection operations use is what was wanted.
                    if (r.error && r.named) {
                        let got = R.resolve(r.named);
                        if (got.error && trackIsRegion(t, ('' + (r.named.region || '')))) {
                            // The track IS that region. Saying it has none is true of the
                            // annotations and wrong about the track.
                            const lo2 = Math.min(+t.xi, +t.xf), hi2 = Math.max(+t.xi, +t.xf);
                            got = { start: lo2, end: hi2,
                                label: 'the whole track, which is the ' + (r.named.region === 'five_prime_utr'
                                    ? '5\u2032 UTR' : (r.named.region === 'cds' ? 'CDS' : '3\u2032 UTR')) };
                        }
                        if (got.error) { result(got.error); return; }
                        try { if (typeof graph.clearSequenceSelections === 'function') graph.clearSequenceSelections(); } catch (e) { }
                        t.markstart = got.start;
                        t.markend = got.end;
                        t.showResizeBar = true;
                        try { graph.startX = t.tgraph.X(got.start); graph.endX = t.tgraph.X(got.end); } catch (e) { }
                        try { graph.selectedTrack = t; } catch (e) { }
                        try { await frameRange(t, got.start, got.end); } catch (e) { }
                        try { if (graph.wake) graph.wake(); } catch (e) { }
                        result((t.name || 'Track') + ' \u00b7 ' + (got.label || a.position)
                            + ' \u00b7 ' + (got.end - got.start).toLocaleString() + ' bases ('
                            + got.start.toLocaleString() + '\u2013' + got.end.toLocaleString() + ').');
                        return;
                    }
                    if (r.error) { result(r.error); return; }
                    try { if (typeof graph.clearSequenceSelections === 'function') graph.clearSequenceSelections(); } catch (e) { }
                    t.markstart = r.pos;
                    t.markend = r.pos + 1;
                    t.showResizeBar = true;
                    try { graph.startX = t.tgraph.X(r.pos); graph.endX = t.tgraph.X(r.pos + 1); } catch (e) { }
                    try { graph.selectedTrack = t; } catch (e) { }
                    try { await frameBase(t, r.pos); } catch (e) { }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    result((t.name || 'Track') + ' · ' + r.label
                        + (r.label.indexOf('position') === 0 ? '' : (' (track position ' + r.pos.toLocaleString() + ')')) + '.');
                },
                preview: (a) => {
                    const named = trackNamed(a.position);
                    if (named) {
                        const lo = Math.min(+named.xi, +named.xf), hi = Math.max(+named.xi, +named.xf);
                        return 'frame the whole of ' + (named.name || 'that track') + ' \u00b7 '
                            + (hi - lo + 1).toLocaleString() + ' bases';
                    }
                    const t = pickTrack(a);
                    // With no track settled yet the card still says what KIND of place this is:
                    // reading the region off the first track that has one beats describing
                    // "exon 12" as a base to zoom in to.
                    const t2 = t || tracks().find((x) => {
                        const Rx = regionsNow(x); if (!Rx) return false;
                        const rr = Rx.position(a.position);
                        return rr.error ? !!(rr.named && !Rx.resolve(rr.named).error) : true;
                    }) || null;
                    const R = regionsNow(t2);
                    const r = R ? R.position(a.position) : null;
                    if (r && r.error && r.named && R) {
                        const got = R.resolve(r.named);
                        if (!got.error) {
                            // The size belongs to the track it was measured on: with no track
                            // settled it is a different number on each, so it is left to the
                            // per-track choices rather than quoted here as if it were one.
                            return 'go to ' + (got.label || a.position)
                                + (t ? (' on ' + (t.name || 'the track') + ' and frame it \u00b7 '
                                    + (got.end - got.start).toLocaleString() + ' bases')
                                    : ' and frame it, whole');
                        }
                    }
                    return 'go to ' + a.position + (t ? (' on ' + (t.name || 'the track')) : '')
                        + ((r && !r.error) ? (' (track position ' + r.pos.toLocaleString() + ')') : '')
                        + ', zoomed in to the bases';
                },
                // A NAMED REGION GETS ONE GO PER TRACK, LIKE EVERY OTHER PLACE. This asked
                // position() and handed back whatever it returned, so a named region -- which
                // position() reports as an error because it is a stretch -- produced no choices
                // at all: "goto exon 12" with four transcripts open went straight to a single
                // GO and landed on whichever track happened to be selected. Exon 12 is a
                // different stretch on every transcript, and which one was meant is the user's
                // call, so each track that has one is offered with its own size and place.
                choices: (a) => choicesOver(a, (x) => {
                    const R = regionsNow(x); if (!R) return null;
                    const r = R.position(a.position);
                    if (r.error && r.named) {
                        const got = R.resolve(r.named);
                        if (got.error) return got;
                        return { detail: (got.label || a.position) + ' \u00b7 '
                            + (got.end - got.start).toLocaleString() + ' bases \u00b7 '
                            + got.start.toLocaleString() + '\u2013' + got.end.toLocaleString() };
                    }
                    if (r.error) return r;
                    return { detail: r.label + ' is track position ' + r.pos.toLocaleString() };
                }),
                choiceTitle: () => 'Go there on which track?',
                argBlocker: (a) => {
                    const t = pickTrack(a);
                    if (!t || (!a.track && !a.__track)) {
                        // No track named: fine when the position exists on at least one track.
                        const placeOn = (x) => {
                            const Rx = regionsNow(x);
                            if (!Rx) return null;
                            const rr = Rx.position(a.position);
                            if (rr.error && rr.named) { const g = Rx.resolve(rr.named); return g.error ? null : g; }
                            return rr.error ? null : rr;
                        };
                        const n = choicesOver(a, placeOn).length;
                        if (n) return '';
                        if (!a.track && tracks().length > 1) {
                            const why = tracks().map((x) => {
                                const R = regionsNow(x);
                                const r = R && R.position(a.position);
                                if (r && r.error && r.named) return R.resolve(r.named).error;
                                return r && r.error;
                            }).find(Boolean);
                            return why || ('no open track has ' + a.position);
                        }
                    }
                    if (!t) {
                        return a.track
                            ? ('no single track matches “' + a.track + '”: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'which track? click one first';
                    }
                    const R = regionsNow(t);
                    if (!R) return '';
                    // A NAMED REGION IS NOT A FAILED POSITION. position() reports one as an
                    // error because it cannot return a point for a stretch, and passing that
                    // error straight through here refused the whole card: the operation
                    // frames the stretch instead, so the only thing that blocks is a region
                    // the track does not have.
                    const r = R.position(a.position);
                    if (r.error && r.named) return R.resolve(r.named).error || '';
                    return r.error || '';
                }
            },
            {
                // ZOOM TO WHATEVER ON THE CANVAS MATCHES SOME WORDS. "zoom into the pathogenic
                // variant" names a thing by what it IS, not where it is, so this searches every
                // object the canvas holds -- variants by their whole record (clinical
                // significance, condition, consequence, gene, change), compounds, annotations
                // such as exons, and the tracks themselves -- and offers a GO per hit, each
                // zooming to letter resolution. One hit just goes there.
                name: 'zoom_to_objects',
                summary: 'FIND AND ZOOM TO objects on the canvas by keywords: "zoom into the pathogenic '
                    + 'variant", "take me to the ASO", "show me exon 7", "go to the frameshift", "where is '
                    + 'rs6025". Searches variants, compounds, annotations and tracks, and offers one GO per '
                    + 'match, each zooming in until the bases can be read. Use this when the request names '
                    + 'WHAT to look at; use go_to_position when it names a position such as c.778.',
                params: {
                    query: {
                        type: 'string', required: true,
                        about: 'the words that identify the object, as they would appear on it: '
                            + '"pathogenic", "frameshift", "rs6025", "exon 7", an oligo name. Spell them '
                            + 'correctly ("pathologic" means pathogenic). Every word must match. Leave out '
                            + 'the kind of object; that goes in kind'
                    },
                    kind: {
                        type: 'enum', values: ['any', 'variants', 'compounds', 'annotations', 'tracks'],
                        default: 'any',
                        about: 'what sort of object, when the request says ("the pathogenic VARIANT" is variants)'
                    }
                },
                run: async (a) => {
                    let h = a.__hit;
                    if (!h) {
                        const hits = objectHits(a);
                        if (!hits.length) { result('Nothing on the canvas matches \u201c' + a.query + '\u201d.'); return; }
                        if (hits.length > 1) { result(hits.length + ' objects match \u201c' + a.query + '\u201d: ask again and pick one.'); return; }
                        h = hits[0];
                    }
                    if (h.kind === 'variant') {
                        try { selectVariants([{ v: h.ref }]); } catch (e) { }
                    }
                    try { graph.selectedTrack = h.track; } catch (e) { }
                    try { await frameRange(h.track, h.lo, h.hi); } catch (e) { }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    result(h.label + ' \u00b7 ' + (h.track.name || 'track') + '.');
                },
                count: (a) => objectHits(a).length,
                preview: (a) => {
                    const n = objectHits(a).length;
                    const what = (a.kind && a.kind !== 'any') ? a.kind : 'objects';
                    return n === 1 ? ('zoom to the one ' + what.replace(/s$/, '') + ' matching \u201c' + a.query + '\u201d')
                        : ('zoom to ' + what + ' matching \u201c' + a.query + '\u201d');
                },
                choices: (a) => {
                    if (a.__hit) return [];
                    return objectHits(a).map((h) => ({ label: h.label, detail: h.detail, args: Object.assign({}, a, { __hit: h }) }));
                },
                choiceTitle: (a, ch) => ch.length + ' match \u201c' + a.query + '\u201d \u2014 zoom to which?',
                argBlocker: (a) => objectHits(a).length ? '' : ('nothing on the canvas matches \u201c' + a.query + '\u201d'),
                // NOTHING FOUND, SO OFFER TO ADD IT. Typing an rsID that is not on the canvas
                // ended at "cannot run: nothing on the canvas matches rs752351930" over a lone
                // Cancel button -- which answers a request to go to a variant by closing, when
                // the obvious next move is to put the variant there. The editor has placed
                // variants named in words all along (add_variant_from_description), and the
                // refusal did not reach it.
                //
                // Offered ONLY when the query names a variant. A missing compound or a
                // misspelled track name must not be answered with an offer to add a variant
                // called ASO-14, so the shape is tested rather than assumed from the fact that
                // the search came back empty -- see looksLikeVariant in variant-search.js.
                whenStuck: (a, stuck) => {
                    // Only when it is actually stuck. whenStuck is worked out for every
                    // preview and the card only shows it when nothing can run, but depending
                    // on the caller to gate it would mean this function means something
                    // different from what it says.
                    if (!stuck) return null;
                    const q = ('' + ((a && a.query) || '')).trim();
                    if (!q) return null;
                    if (a && a.kind && a.kind !== 'any' && a.kind !== 'variants') return null;
                    if (!VS || typeof VS.looksLikeVariant !== 'function') return null;
                    if (!VS.looksLikeVariant(q)) return null;
                    const t = selTracks().length ? selTracks() : tracks();
                    if (!t.length) return null;              // nowhere to put it: no offer to make
                    return {
                        label: 'Add ' + q + (t.length === 1 ? (' to ' + (t[0].name || 'the track')) : ' to a track'),
                        run: () => exec('baja/data/variant-from-prompt.js', server(), graph,
                            genegraph_panel_layout, t, q)
                    };
                }
            },
            {
                name: 'select_sequence_region',
                summary: 'Select a named part of the transcript as the sequence selection: the '
                    + "5' UTR, the 3' UTR, the coding region, a numbered exon or intron, the whole "
                    + 'transcript, or an explicit coordinate range. This is the selection every '
                    + 'model and design runs on, so it is the step that comes before "which RBP '
                    + 'binds this" or "load variants over the selection" when the user names a '
                    + 'region instead of dragging one. To GO TO a single position ("goto c.778") '
                    + 'use go_to_position instead.',
                needs: 'track',
                params: {
                    region: {
                        type: 'enum',
                        values: ['five_prime_utr', 'three_prime_utr', 'cds', 'transcript', 'exon', 'intron', 'annotation', 'coordinates'],
                        required: true,
                        about: "which part. cds is the coding sequence (also called the ORF or the "
                            + "translated region). Use exon or intron with index, annotation with "
                            + "name for anything drawn on the track by name (a protein domain, a "
                            + "motif, a feature), and coordinates with start and end"
                    },
                    index: { type: 'number', about: 'which exon or intron, counting from 1 along the transcript' },
                    // ANYTHING THE TRACK CARRIES, BY THE NAME IT IS DRAWN UNDER. The regions
                    // above are the handful a transcript always has; a domain or a motif on
                    // the canvas could be seen and not selected.
                    name: { type: 'string', about: 'with region=annotation: which annotation, as it is drawn on the track, e.g. "DYNc"' },
                    start: { type: 'number', about: 'with region=coordinates: the first base, counting from the start of the track' },
                    end: { type: 'number', about: 'with region=coordinates: the last base' },
                    track: { type: 'string', about: 'which track, by name. Omit when there is only one, or to use the selected one' },
                    // "SELECT EXON 15 AND EXON 16" IS TWO STEPS, the second one adding.
                    add: {
                        type: 'boolean', default: false,
                        about: 'true to ADD this region to what is already selected rather than '
                            + 'replacing it. A request naming several regions at once -- "select '
                            + 'exon 15 and exon 16", "select the 5\u2019 and 3\u2019 UTRs" -- is one '
                            + 'step per region, the FIRST with add omitted and every one after it '
                            + 'with add true. Regions that touch or overlap are merged into one'
                    }
                },
                run: async (a) => {
                    const t = pickTrack(a);
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const R = await regionsOf(t);
                    if (!R) { result('Could not read the regions of ' + (t.name || 'that track') + '.'); return; }
                    const r = R.resolve(a);
                    if (r.error) { result(r.error); return; }
                    const adding = !!a.add && typeof t.addMark === 'function'
                        && t.markstart != null && t.markend != null && t.markend > t.markstart;
                    if (!adding) {
                        // Clear first: a second region selection should REPLACE the first, not leave
                        // a stale mark on another track that every later "over the selection" step
                        // would then silently include.
                        try {
                            if (typeof graph.clearSequenceSelections === 'function') graph.clearSequenceSelections();
                        } catch (e) { }
                        try { if (typeof t.keepOneMark === 'function') t.keepOneMark(); } catch (e) { }
                        t.markstart = r.start;
                        t.markend = r.end;
                    } else {
                        // Added to this track, and nothing is cleared: clearing is what makes a
                        // plain selection a replacement, and this is the opposite of that.
                        t.addMark(r.start, r.end);
                    }
                    t.showResizeBar = true;
                    // startX/endX are world coordinates and are what zoomToSelection reads; a
                    // selection made here should behave like one made by dragging. select_ is
                    // deliberately left alone: it marks a drag IN PROGRESS, and setting it would
                    // let the next mouse-up overwrite this.
                    try {
                        graph.startX = t.tgraph.X(r.start);
                        graph.endX = t.tgraph.X(r.end);
                    } catch (e) { }
                    // Frame it, with a margin. A selection off screen is not visibly a selection,
                    // and the next thing anyone does with a region is look at it.
                    try {
                        const tg = t.tgraph;
                        const pad = Math.max(8, (r.end - r.start) * 0.06);
                        const cy = tg.yi + (tg.height || 0) / 2, h = Math.abs(tg.height || 0) || 0.1;
                        if (graph.zoomRect) await graph.zoomRect(tg.X(r.start - pad), tg.X(r.end + pad),
                            cy + h * 3.6, cy - h * 2.2, 400);
                    } catch (e) { }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    // WHICH ONE THE NEXT STEP WILL USE, said while the user can still change
                    // it. An operation that takes a single region takes the FIRST, because
                    // that is where markstart/markend still points and because a fixed rule is
                    // one someone can hold in their head.
                    let extra = '';
                    try {
                        const all = (typeof t.getSelectedRanges === 'function') ? t.getSelectedRanges() : [];
                        if (all.length > 1) {
                            extra = ' ' + all.length + ' regions are now selected on this track, '
                                + (typeof t.selectedLength === 'function' ? t.selectedLength().toLocaleString() : '?')
                                + ' nt in all. An operation that takes one region takes the first.';
                        }
                    } catch (e) { }
                    result((adding ? 'Added the ' : 'Selected the ') + r.label + ' of '
                        + (t.name || 'the track') + ': '
                        + (r.end - r.start).toLocaleString() + ' nt, ' + r.start.toLocaleString()
                        + ' to ' + r.end.toLocaleString() + '.' + extra);
                },
                preview: (a) => {
                    const t = pickTrack(a);
                    const R = regionsNow(t);
                    const where = t ? (' of ' + (t.name || 'the track')) : '';
                    if (R) {
                        const r = R.resolve(a);
                        if (!r.error) return (a.add ? 'add the ' : 'select the ') + r.label + where + ': '
                            + (r.end - r.start).toLocaleString() + ' nt'
                            + (a.add ? ', keeping what is already selected' : '');
                    }
                    const what = ('' + (a.region || '')).replace(/_/g, ' ')
                        + ((a.index != null) ? (' ' + a.index) : '');
                    return 'select the ' + what + where;
                },
                // Only when no single track is implied: a selection or a clicked track still
                // decides it, as before.
                choices: (a) => oneTrack() ? [] : choicesOver(a, (x) => {
                    const R = regionsNow(x); if (!R) return null;
                    const r = R.resolve(a); if (r.error) return r;
                    return { detail: r.label + ': ' + (r.end - r.start).toLocaleString() + ' nt, '
                        + r.start.toLocaleString() + ' to ' + r.end.toLocaleString() };
                }),
                // Resolved before the button so "this transcript has 11 exons, so there is no
                // exon 14" is something the user reads instead of a run that does nothing.
                argBlocker: (a) => {
                    const t = pickTrack(a);
                    if (!t) {
                        if (!a.track && choicesOver(a, (x) => regionsNow(x) && regionsNow(x).resolve(a)).length > 1) return '';
                        return a.track
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'more than one track is open: name the one you mean';
                    }
                    const R = regionsNow(t);
                    if (!R) return '';          // not loaded yet; run() resolves and reports
                    const r = R.resolve(a);
                    return r.error || '';
                }
            },
            {
                // THE SAME MUTATION, LOADED TWICE. Loading ClinVar over a track that
                // already carries it leaves every change on the canvas more than once,
                // and every count inflated by however many times the set was loaded.
                // Nothing here could find them, which is why 457 variants is 457
                // lollipops and not 457 mutations.
                name: 'remove_duplicate_variants',
                summary: 'REMOVE DUPLICATE VARIANTS FROM A TRACK: variants that are the '
                    + 'same change, kept once. '
                    + 'This is the answer to "remove duplicate mutations", '
                    + '"deduplicate the variants", "I loaded clinvar twice", '
                    + '"get rid of the repeated snps", "how many of these are duplicates". '
                    + 'THE SAME CHANGE means, by default, the same NUCLEOTIDE signature: '
                    + 'same position, same kind, same reference and alternate, which are '
                    + 'the same variant and lose nothing when collapsed. Matching by '
                    + 'PEPTIDE instead collapses variants that give the same residue '
                    + 'substitution by different nucleotide changes (c.943G>A and c.943G>C '
                    + 'both giving A315T): those are NOT the same variant and the report '
                    + 'names every nucleotide change it dropped. Of each set the copy '
                    + 'carrying the most (clinical significance, condition, an id) is the '
                    + 'one kept. Undo puts them back. To count them without removing '
                    + 'anything, ask for a dry run.',
                needs: 'variants', destructive: true, confirm: true,
                params: {
                    track: {
                        type: 'string',
                        about: 'which track, by name. Omit for every track that has variants'
                    },
                    by: {
                        type: 'string', default: 'nucleotide',
                        about: 'what makes two variants the same: nucleotide (same position '
                            + 'and change), peptide (same residue substitution, however the '
                            + 'codon got there), or both'
                    },
                    dry_run: {
                        type: 'boolean', default: false,
                        about: 'count them and report, removing nothing'
                    }
                },
                run: async (a) => {
                    const chosen = a.track ? [matchTrack(a.track)].filter(Boolean)
                        : tracks().filter((t) => ((t && t.snpindels) || []).length);
                    if (!chosen.length) {
                        result(a.track ? ('No track matches \u201c' + a.track + '\u201d.')
                            : 'No track on the canvas has any variants on it.');
                        return;
                    }
                    return exec('baja/bio/variants/remove-duplicate-variants.js', graph, chosen,
                        { by: a.by, dryRun: !!a.dry_run });
                },
                preview: (a) => {
                    const chosen = a.track ? [matchTrack(a.track)].filter(Boolean)
                        : tracks().filter((t) => ((t && t.snpindels) || []).length);
                    const n = chosen.reduce((k, t) => k + ((t.snpindels || []).length), 0);
                    const by = ('' + (a.by || 'nucleotide')).toLowerCase();
                    return (a.dry_run ? 'Count the duplicates among ' : 'Keep one copy of each of the ')
                        + n.toLocaleString() + ' variant' + (n === 1 ? '' : 's') + ' on '
                        + (chosen.map((t) => t.name || 'track').join(', ') || 'the canvas')
                        + ', matching on ' + (by === 'both' ? 'nucleotide and peptide' : by);
                }
            },
            {
                // THE FRAME IS DERIVED AND IS COMPUTED ONCE. Everything that edits an exon
                // or the sequence leaves a protein on screen that was worked out before
                // the edit, and nothing marks it stale because nothing knows it is.
                name: 'recalculate_orf',
                summary: 'RECALCULATE THE READING FRAME AND THE PEPTIDE SEQUENCE OF A TRACK '
                    + 'from the exons and the sequence it now holds, and say what changed. '
                    + 'This is the answer to '
                    + '"update ORF peptide sequence", '
                    + '"recalculate the ORF", '
                    + '"recompute the reading frame", '
                    + '"refresh the peptide sequence", '
                    + '"update the protein after editing the exons", '
                    + '"the protein looks out of date". It reports the new length in amino '
                    + 'acids and bases, whether the protein changed, whether the coding '
                    + 'sequence moved by a multiple of three (so whether the frame shifted), '
                    + 'and a shorter protein as what a premature stop looks like. It reads '
                    + 'the exon annotations and the Translation annotation; it does not '
                    + 'change either. Undo puts the previous frame back.',
                needs: 'track',
                params: {
                    track: { type: 'string', about: 'which track, by name' }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : oneSelTrack();
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    return exec('baja/bio/orfs/recalculate-orf.js', graph, t, {});
                },
                preview: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneSelTrack();
                    return 'Work out the reading frame of ' + ((t && t.name) || 'the selected track')
                        + ' again from its exons and sequence, and report what changed';
                }
            },
            {
                // THE LAYERS ARE ALREADY A FEATURE MATRIX, and the step that was missing
                // was out of the browser.
                name: 'export_training_set',
                summary: 'DOWNLOAD THE LAYERS ON A TRACK AS AN ML TRAINING SET AND A TRAINER, '
                    + 'as one zip. This is the answer to '
                    + '"download this as an ml training set", '
                    + '"export the layers for training", '
                    + '"give me a dataset I can run locally", '
                    + '"make a training set from the RBP and splicing layers". The '
                    + 'zip holds data/dataset.csv (one row per base or per bin, one column '
                    + 'per visible layer), data/schema.json saying which layer each column '
                    + 'came from, train.py, requirements.txt and run.sh, so it runs offline '
                    + 'with pip and python3. Name a layer with label_layer to make it the '
                    + 'column to predict. MOST COLUMNS ARE MODEL OUTPUT, not measurements, '
                    + 'so a model fitted on them learns to predict other models; the README '
                    + 'in the zip says so, and the rows carry a block column because '
                    + 'adjacent bases are not independent and a random split means nothing.',
                needs: 'track',
                params: {
                    track: { type: 'string', about: 'which track, by name' },
                    bin: {
                        type: 'number', default: 1,
                        about: 'bases per row. 1 is a row per base; raise it for a long gene'
                    },
                    label_layer: {
                        type: 'string',
                        about: 'the layer to use as the thing being predicted. Omit for a '
                            + 'dataset with no label column'
                    },
                    whole_track: {
                        type: 'boolean', default: false,
                        about: 'use the whole track even when a region is selected'
                    }
                },
                run: async (a) => {
                    const t = a.track ? matchTrack(a.track) : oneSelTrack();
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const r = (!a.whole_track) ? rangeOf(t) : null;
                    return exec('baja/bio/export/ml-training-set.js', graph, t, {
                        bin: a.bin, label_layer: a.label_layer,
                        start: (r && isFinite(+r.start)) ? r.start : null,
                        end: (r && isFinite(+r.end)) ? r.end : null
                    });
                },
                preview: (a) => {
                    const t = a.track ? matchTrack(a.track) : oneSelTrack();
                    const n = ((t && t.track_layers) || []).filter((L) => L && !L.hidden && !L.hide).length;
                    return 'Write the ' + n + ' visible layer' + (n === 1 ? '' : 's') + ' on '
                        + ((t && t.name) || 'the selected track')
                        + ' as a CSV with a training script, and download it as a zip';
                }
            },
            {
                // THE CANVAS ITSELF, AS A FILE. The editor could save a design to the
                // server and open one back, and could export almost everything ON the
                // canvas -- sequences, variants, layers, reports -- but not the canvas.
                // Asking for it came back as not something the editor can do, which was
                // true and is a strange thing to be true of the one object everything
                // else hangs off.
                //
                // Same bytes as the save: the serializer moved to manchester/io/graph-to-json.js
                // and both read it from there, so a downloaded canvas is the file the save
                // would have written and not a second opinion about what the canvas is.
                name: 'download_canvas_json',
                summary: 'DOWNLOAD THE WHOLE CANVAS AS A JSON FILE: every track, layer, '
                    + 'variant, annotation and view setting, as the save writes them. This '
                    + 'is the answer to "download canvas as json", "export the canvas", '
                    + '"save the canvas to a file", "give me this design as json", "download '
                    + 'the editor state". It is the same content a saved .baja holds, so it '
                    + 'can be kept as a backup before a risky edit. Derived state that is '
                    + 'rebuilt on load is left out, and anything the canvas refers to twice '
                    + 'is written once. It changes nothing on the canvas.',
                needs: null, params: {
                    name: {
                        type: 'string',
                        about: 'what to call the file. Omit for the design or track name'
                    }
                },
                run: async (a) => {
                    let text = '';
                    try {
                        const toJson = await exec('manchester/io/graph-to-json.js');
                        text = await toJson(graph, () => { });
                    } catch (e) {
                        result('The canvas could not be written out: '
                            + ((e && e.message) ? e.message : e));
                        return;
                    }
                    if (!text) { result('The canvas came back empty, so nothing was downloaded.'); return; }
                    const base = ('' + (a.name || (graph.fileName || '')
                        || ((tracks()[0] || {}).name || 'canvas')))
                        .replace(/\.(baja|json)$/i, '').replace(/[^A-Za-z0-9_.-]+/g, '_') || 'canvas';
                    let ok = false;
                    try {
                        const blob = new Blob([text], { type: 'application/json' });
                        const el = document.createElement('a');
                        el.href = URL.createObjectURL(blob);
                        el.download = base + '.json';
                        document.body.appendChild(el); el.click();
                        setTimeout(() => { try { URL.revokeObjectURL(el.href); el.remove(); } catch (e) { } }, 0);
                        ok = true;
                    } catch (e) { ok = false; }
                    const kb = Math.max(1, Math.round(text.length / 1024));
                    if (!ok) {
                        result('The canvas was written (' + kb.toLocaleString() + ' KB) but this '
                            + 'browser would not take the download.');
                        return;
                    }
                    result('Downloaded ' + base + '.json \u2014 ' + kb.toLocaleString() + ' KB, '
                        + tracks().length + ' track' + (tracks().length === 1 ? '' : 's')
                        + '. This is the same content the save writes, so it opens as a design '
                        + 'and keeps as a backup. State the editor rebuilds on load is not in it.');
                },
                preview: () => 'Write the whole canvas \u2014 ' + tracks().length + ' track'
                    + (tracks().length === 1 ? '' : 's') + ' with their layers and variants '
                    + '\u2014 to a JSON file and download it'
            },
            {
                name: 'clear_sequence_selection',
                summary: 'Drop the selected sequence: the marked stretch on a track, made by '
                    + 'dragging across it. This is what "deselect", "deselect sequence", "clear '
                    + 'the selection" and "unselect the region" mean when a stretch of sequence '
                    + 'is marked. It does not touch selected variants or compounds.',
                needs: 'any_selection', params: {},
                count: () => selTracks().length,
                run: () => {
                    // gene.js owns this because clearing a range also has to reset the drag
                    // state that created it, or the next mouse-up re-applies the range just
                    // cleared. Falling back to clearing the marks here keeps the operation
                    // working against a gene.js that predates the method -- and the count is
                    // taken BEFORE, so a failure cannot report itself as "nothing was
                    // selected", which is the one wrong answer available here.
                    const before = selTracks().length;
                    let done = false;
                    if (typeof graph.clearSequenceSelections === 'function') {
                        try { graph.clearSequenceSelections(); done = true; } catch (e) { done = false; }
                    }
                    if (!done) {
                        for (const t of selTracks()) {
                            try { t.markstart = null; t.markend = null; t.showResizeBar = false; } catch (e) { }
                        }
                        try { graph.select_ = false; graph.startX = null; graph.endX = null; graph.__dragMark = null; } catch (e) { }
                    }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    const left = selTracks().length;
                    if (left) { result('Could not clear the selection on ' + left + ' track' + (left === 1 ? '' : 's') + '.'); return; }
                    result(before ? ('Cleared the selected sequence on ' + before + ' track' + (before === 1 ? '' : 's') + '.')
                        : 'No sequence was selected.');
                },
                preview: () => {
                    const s = selTracks();
                    return 'drop the selected sequence on ' + (s.length
                        ? s.map((t) => t.name || 'a track').join(', ') : 'any track that has one');
                }
            },
            {
                name: 'remove_selected',
                summary: 'DELETE whatever is currently selected, of one kind: the compounds, the '
                    + 'variants, the annotations or the primers. This is the one to use when the '
                    + 'request says "the selected ones" or "these", rather than describing them by '
                    + 'a filter.',
                destructive: true,
                params: {
                    kind: {
                        type: 'enum', values: ['compounds', 'variants', 'annotations', 'primers'],
                        required: true,
                        about: 'which kind of selected object to delete. compounds covers ASOs and '
                            + 'siRNAs; primers covers primer-probe sets'
                    }
                },
                count: (a) => selCountOf(a.kind),
                run: (a) => {
                    const k = SEL_KINDS[a.kind];
                    if (!k) { result('No such kind: ' + a.kind); return; }
                    const before = selCountOf(a.kind);
                    if (!before) { result('Nothing of that kind is selected.'); return; }
                    // The editor's own path first: it pushes history, keeps the rest of the
                    // selection intact, tidies the selection panel and rescales. Duplicating
                    // any of that here would be a second version of it to keep right.
                    const hadLasso = lassoOf(k.kind).length > 0;
                    if (hadLasso && typeof graph.removeSelectedByKind === 'function') {
                        try { graph.removeSelectedByKind(k.kind); } catch (e) { }
                    }
                    // Compounds can also be held in the OTHER store, which that method does not
                    // know about, so anything still on a track is removed here.
                    if (a.kind === 'compounds') {
                        const left = new Set();
                        for (const s of (graph.selectedCompounds || [])) { if (s && s.o) left.add(s.o); }
                        if (left.size) {
                            if (!hadLasso) { try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { } }
                            for (const t of tracks()) {
                                if (!t.oligos) continue;
                                t.oligos = t.oligos.filter((o) => !left.has(o));
                            }
                            try { graph.setSelectedCompounds([]); } catch (e) { }
                            try { if (graph.rescale) graph.rescale(); } catch (e) { }
                        }
                    }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    const after = selCountOf(a.kind);
                    const n = before - after;
                    result('Removed ' + n + ' selected ' + k.noun + (n === 1 ? '' : 's')
                        + '. Undo restores ' + (n === 1 ? 'it' : 'them') + '.');
                },
                preview: (a) => {
                    const k = SEL_KINDS[a.kind];
                    const n = selCountOf(a.kind);
                    return 'delete the ' + n + ' selected ' + (k ? (k.noun + (n === 1 ? '' : 's')) : a.kind);
                },
                argBlocker: (a) => (selCountOf(a.kind)
                    ? ''
                    : ('nothing of that kind is selected: pick some on the canvas first, or describe '
                        + 'them instead and they can be removed by filter'))
            },
            {
                name: 'clear_compound_selection',
                summary: 'Deselect every compound. Does not touch a selected sequence range.',
                needs: 'compounds', params: {},
                run: () => {
                    try { graph.deselectAllCompounds(); } catch (e) { }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    result('Compound selection cleared.');
                }
            },

            {
                name: 'fix_compounds',
                summary: 'FIX THE COMPOUNDS: rebuild every compound\u2019s target from the track as it '
                    + 'currently reads, with the variants on it applied, then derive the strand to '
                    + 'order from that target and the gene\u2019s strand, respell the HELM to match, '
                    + 'and take the allele-selective verdict again from the result. This is what '
                    + '"fix all compounds", "fix the compounds", "update the synthesis sequences", '
                    + '"reapply the variants", "the sequences are wrong" and "make the oligos match '
                    + 'the track" all mean. Use it when a design was tiled before a variant was '
                    + 'loaded, or when the ordering strand and the target disagree. It reports what '
                    + 'it changed per compound and what it could not read; a duplex is left alone, '
                    + 'because neither of its strands is the antisense of the target the way a '
                    + 'gapmer\u2019s is.',
                needs: 'compounds',
                params: {
                    scope: {
                        type: 'enum', values: ['selected', 'all'],
                        about: 'omit to fix the selection when there is one and everything when '
                            + 'there is not, which is what "fix all compounds" means'
                    }
                },
                count: (a) => {
                    const sel = selectedCompoundSet();
                    const useSel = (a.scope === 'selected') || (a.scope !== 'all' && sel.size > 0);
                    return useSel ? sel.size : crows().length;
                },
                run: async (a) => {
                    let r = null;
                    try { r = await exec('baja/chem/fix-compounds.js', graph, a); }
                    catch (e) { result('Could not fix the compounds: ' + (e && e.message ? e.message : e)); return; }
                    if (!r) { result('Nothing came back from the fix.'); return; }
                    // REPORTED FROM WHAT CHANGED, not from what was asked. "Fixed 216
                    // compounds" and "changed nothing at all" have to read differently, and
                    // the numbers here are counted off the compounds afterwards.
                    const bits = [];
                    if (r.targetFixed) bits.push(r.targetFixed + ' target' + (r.targetFixed === 1 ? '' : 's') + ' rebuilt');
                    if (r.synthesisFixed) bits.push(r.synthesisFixed + ' ordering strand' + (r.synthesisFixed === 1 ? '' : 's') + ' corrected');
                    if (r.helmRespelled) bits.push(r.helmRespelled + ' chemistry string' + (r.helmRespelled === 1 ? '' : 's') + ' respelled');
                    const tail = [];
                    if (r.selective || r.notSelective || r.undecided) {
                        tail.push(r.selective + ' of ' + (r.selective + r.notSelective + r.undecided)
                            + ' are allele-selective now');
                    }
                    if (r.helmStale) tail.push(r.helmStale + ' chemistry string'
                        + (r.helmStale === 1 ? ' is' : 's are') + ' a different length from the strand and '
                        + 'were flagged rather than rewritten');
                    if (r.duplex) tail.push(r.duplex + ' duplex' + (r.duplex === 1 ? '' : 'es') + ' left alone');
                    if (r.unread) {
                        const names = Object.keys(r.reasons || {}).map((k) => r.reasons[k] + ' ' + k).join('; ');
                        tail.push(r.unread + ' could not be read' + (names ? (' (' + names + ')') : ''));
                    }
                    if (!bits.length) {
                        result('Looked at ' + r.looked + ' compound' + (r.looked === 1 ? '' : 's')
                            + ' and changed nothing: every target already matches the track and every '
                            + 'ordering strand already follows from it.'
                            + (tail.length ? (' ' + tail.join('. ') + '.') : ''));
                        return;
                    }
                    result('Fixed ' + r.looked + ' compound' + (r.looked === 1 ? '' : 's') + ': '
                        + bits.join(', ') + '.' + (tail.length ? (' ' + tail.join('. ') + '.') : ''));
                    return r;
                },
                preview: (a) => {
                    const sel = selectedCompoundSet();
                    const useSel = (a.scope === 'selected') || (a.scope !== 'all' && sel.size > 0);
                    const n = useSel ? sel.size : crows().length;
                    return 'rebuild the target and the ordering strand of ' + n + ' '
                        + (useSel ? 'selected ' : '') + 'compound' + (n === 1 ? '' : 's')
                        + ' from the track as it currently reads';
                },
                argBlocker: (a) => {
                    const sel = selectedCompoundSet();
                    if ((a.scope === 'selected') && !sel.size) return 'no compounds are selected';
                    return '';
                }
            },

            {
                name: 'export_compounds',
                summary: 'Write the compounds to a file and download it: IDT order codes, the design '
                    + 'table as CSV, or plain FASTA sequences. Exports the SELECTED compounds when any '
                    + 'are selected, otherwise all of them -- unless a track is named, which exports '
                    + 'the compounds on that track. This is what "export IDT codes for SPTLC2", '
                    + '"export the oligos on DNM1 as CSV" and "download FASTA for the mRNA track" '
                    + 'all mean.',
                needs: 'compounds',
                params: {
                    format: {
                        type: 'enum', values: ['idt', 'csv', 'fasta'], required: true,
                        about: 'idt: IDT order codes, one row per compound with its plate well, for '
                            + 'ordering synthesis. csv: the design table -- sequence, chemistry, score, '
                            + 'GC, Tm, off-target counts, flags. fasta: sequences only'
                    },
                    scope: {
                        type: 'enum', values: ['selected', 'all'],
                        about: 'omit to export the selection when there is one and everything when '
                            + 'there is not, which is what a bare "export the compounds" means'
                    },
                    track: {
                        type: 'string',
                        about: 'a track name, to export only the compounds on it: the gene or track '
                            + 'named in "export IDT codes for SPTLC2". A name that fits several '
                            + 'tracks (SPTLC2 against SPTLC2_mRNA and SPTLC2) takes them all. Omit '
                            + 'when the request names no track'
                    }
                },
                // COUNTED FROM THE TRACK WHEN ONE IS NAMED, not from the selection. "Export
                // IDT codes for SPTLC2" with one compound lassoed earlier was previewing and
                // reporting 1, which is the request misread rather than refused.
                count: (a) => __exportRows(a).length,
                run: async (a) => {
                    let r = null;
                    try { r = await exec('baja/manchester/menu/export-compounds.js', graph, a); }
                    catch (e) { result('Could not export: ' + (e && e.message ? e.message : e)); return; }
                    // THE SKIPPED ONES ARE NAMED. An order file short by sixteen rows and
                    // saying nothing is the failure this exists to prevent -- and so is
                    // "Nothing was exported." with no reason, which is what came back when
                    // EVERY compound failed, because the reasons were only read on the path
                    // where something had been written. The reasons are read first now, and
                    // the all-failed case is the one that most needs them.
                    const why = Object.keys(r && r.reasons || {})
                        .map((k) => r.reasons[k] + ' ' + k).join('; ');
                    if (!r || !r.wrote) {
                        result('Nothing was exported'
                            + (why ? (': ' + why + '.') : (r && r.note ? (': ' + r.note) : '.')));
                        return;
                    }
                    result('Wrote ' + r.wrote + ' compound' + (r.wrote === 1 ? '' : 's')
                        + (r.tracks && r.tracks.length ? (' on ' + r.tracks.join(' and ')) : '')
                        + ' to ' + r.file
                        + (r.skipped ? ('. ' + r.skipped + ' left out: ' + why + '.') : '.'));
                },
                preview: (a) => {
                    const hit = __exportTracks(a);
                    const useSel = __exportUsesSelection(a);
                    const n = __exportRows(a).length;
                    const F2 = { idt: 'IDT order codes', csv: 'the design table as CSV', fasta: 'FASTA sequences' };
                    return 'export ' + n + ' ' + (useSel ? 'selected ' : '') + 'compound'
                        + (n === 1 ? '' : 's')
                        + (hit && hit.length ? (' on ' + hit.map((t) => t.name || 'unnamed').join(' and ')) : '')
                        + ' as ' + (F2[a.format] || a.format);
                },
                argBlocker: (a) => {
                    const sel = selectedCompoundSet();
                    if ((a.scope === 'selected') && !sel.size) return 'no compounds are selected';
                    // A NAME THAT FITS NO TRACK IS SAID HERE, with the names that are open.
                    // Running it to be told "Nothing was exported" leaves the user guessing
                    // whether the track is empty or the name was wrong.
                    if (a.track && !__exportTracks(a).length) {
                        return 'no track here is called ' + a.track + ' (open: '
                            + tracks().map((t) => t.name || 'unnamed').join(', ') + ')';
                    }
                    if (a.track && !__exportRows(a).length) {
                        return 'no compounds on ' + __exportTracks(a).map((t) => t.name || 'unnamed').join(' or ');
                    }
                    return '';
                }
            },

            {
                name: 'show_compound_locations',
                summary: 'HIGHLIGHT THE COMPOUNDS / show where they are: marks each one with a down '
                    + 'arrow over the track, so they can be seen at a view too wide to show the '
                    + 'compounds themselves. This is what "highlight compounds", "highlight all '
                    + 'compounds", "where are the compounds", "show me where the compounds are on the '
                    + 'transcript", "show me the locations" and "where do these sit" all mean. Marks '
                    + 'the selected ones when any are selected, unless the request asks for all.',
                needs: 'compounds',
                params: {
                    scope: {
                        type: 'enum', values: ['selected', 'all'],
                        about: 'use all when the request says all, every, the whole track or the whole '
                            + 'transcript -- "highlight all compounds", "where are all the compounds on '
                            + 'the transcript" -- which means every compound even when some are '
                            + 'selected. Use selected for "these" or "the selected ones". Omit to mark '
                            + 'the selection when there is one and everything otherwise'
                    },
                    clear: { type: 'boolean', about: 'true to take the arrows off again' }
                },
                count: (a) => {
                    if (a.clear) return null;
                    const sel = selectedCompoundSet();
                    const useSel = (a.scope === 'selected') || (a.scope !== 'all' && sel.size > 0);
                    return useSel ? sel.size : crows().length;
                },
                run: async (a) => {
                    let r = null;
                    try { r = await exec('baja/manchester/menu/mark-compound-locations.js', graph, a); }
                    catch (e) { result('Could not mark them: ' + (e && e.message ? e.message : e)); return; }
                    if (a.clear) { result('Took off ' + ((r && r.cleared) || 0) + ' marker' + (((r && r.cleared) || 0) === 1 ? '' : 's') + '.'); return; }
                    if (!r || !r.marked) {
                        result('Nothing was marked'
                            + (r && r.noPosition ? (': ' + r.noPosition + ' compounds have no position on the track.') : '.'));
                        return;
                    }
                    // WHEN IT MARKED ONLY THE SELECTION, SAY SO. With 85 of 210 compounds
                    // selected, "highlight compounds" marks 85 and a bare count reads as though
                    // that were all of them. The line now says which it did and how to get the rest.
                    const sel = selectedCompoundSet();
                    const usedSel = (a.scope === 'selected') || (a.scope !== 'all' && sel.size > 0);
                    const total = crows().length;
                    result('Marked ' + r.marked + (usedSel ? ' selected' : '') + ' compound'
                        + (r.marked === 1 ? '' : 's') + ' on '
                        + r.tracks + ' track' + (r.tracks === 1 ? '' : 's')
                        + (r.noPosition ? ('. ' + r.noPosition + ' have no position and could not be placed.') : '.')
                        + ((usedSel && total > r.marked)
                            ? (' ' + total + ' compounds in all \u2014 say \u201chighlight all compounds\u201d for every one.')
                            : ''));
                },
                preview: (a) => {
                    if (a.clear) return 'take the compound location arrows off';
                    const sel = selectedCompoundSet();
                    const useSel = (a.scope === 'selected') || (a.scope !== 'all' && sel.size > 0);
                    const n = useSel ? sel.size : crows().length;
                    return 'mark where ' + n + ' ' + (useSel ? 'selected ' : '') + 'compound'
                        + (n === 1 ? '' : 's') + ' sit, with an arrow over the track';
                }
            },

            // ---------------------------------------------------------------- the view -----
            {
                name: 'zoom_selection',
                summary: 'Frame whatever is currently selected.',
                needs: 'selection', params: {},
                run: async () => { try { await graph.zoomToSelection(); } catch (e) { } result('Framed the selection.'); }
            },
            {
                name: 'zoom_to_track',
                summary: 'Frame one track by name, filling the view with it.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string', required: true,
                        about: 'the track name, or enough of it to pick it out. Use the names given '
                            + 'in canvas_now'
                    }
                },
                // Resolved here rather than in the prompt: a name that matches nothing, or
                // matches two tracks, is a thing to say before the button is pressed.
                run: (a) => {
                    const t = matchTrack(a.track);
                    if (!t) { result('No single track matches “' + a.track + '”.'); return; }
                    return graph.zoomToTrack(t, 0.05);
                },
                preview: (a) => {
                    const t = matchTrack(a.track);
                    return t ? ('frame ' + (t.name || 'that track')) : ('frame the track “' + a.track + '”');
                },
                argBlocker: (a) => matchTrack(a.track) ? ''
                    : ('no single track matches “' + a.track + '”: open tracks are '
                        + tracks().map((t) => t.name || '(unnamed)').join(', '))
            },
            {
                name: 'fit',
                summary: 'Zoom out until EVERY track is in view. Use this for "fit", "show '
                    + 'everything", "see all the tracks". For a step of zoom from where the '
                    + 'view is now, use zoom.',
                params: {},
                run: async () => { try { await graph.viewAllTracks(); } catch (e) { } result('Zoomed out to every track.'); }
            },

            {
                // "ZOOM OUT" IS NOT "FIT". The editor had fit, zoom to a track, zoom to the
                // selection and zoom to the variants, and no way to simply pull back a bit
                // from where you are -- so "zoom out" was answered with "the editor has fit
                // to show all tracks, but no general zoom out control", which is an accurate
                // description of a gap rather than an answer. Fit jumps to everything; a
                // step keeps your place and changes how much of it you see, and those are
                // different things to want.
                name: 'zoom',
                summary: 'ZOOM IN OR OUT A STEP FROM WHERE THE VIEW IS NOW, keeping the middle '
                    + 'of the screen where it is. This is the answer to "zoom out", "zoom in", '
                    + '"zoom out a bit", "pull back", "zoom in more", "closer". For showing '
                    + 'every track at once use fit; for a particular track, selection or '
                    + 'position use zoom_to_track, zoom_selection or go_to_position.',
                params: {
                    direction: {
                        type: 'enum', values: ['out', 'in'], default: 'out',
                        about: 'out to see more, in to see less and larger'
                    },
                    amount: {
                        type: 'number', default: 2,
                        about: 'how many times more or less to show. 2 is a normal step; use 4 '
                            + 'or 8 only when the request says "a lot" or "way out"'
                    }
                },
                run: async (a) => {
                    const g = graph.grid;
                    if (!g || typeof g.getxmin !== 'function' || !graph.zoomRect) {
                        result('This view cannot be zoomed.');
                        return;
                    }
                    const out = (('' + ((a && a.direction) || 'out')).toLowerCase() !== 'in');
                    let k = Number((a && a.amount) || 2);
                    if (!isFinite(k) || k <= 0) k = 2;
                    k = Math.min(Math.max(k, 1.1), 50);
                    const f = out ? k : (1 / k);
                    const x0 = g.getxmin(), x1 = g.getxmax();
                    const y0 = g.getymin(), y1 = g.getymax();
                    if (![x0, x1, y0, y1].every((v) => isFinite(v))) {
                        result('This view cannot be zoomed.');
                        return;
                    }
                    // ABOUT THE MIDDLE OF THE SCREEN. Zooming from a corner walks the view
                    // sideways with every step, which is how a few zoom-outs end up looking
                    // at nothing.
                    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
                    const hw = Math.abs(x1 - x0) / 2 * f, hh = Math.abs(y1 - y0) / 2 * f;
                    try {
                        await graph.zoomRect(cx - hw, cx + hw, cy - hh, cy + hh, 20);
                    } catch (e) { }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                    result('Zoomed ' + (out ? 'out' : 'in') + ' \u00d7' + k + '.');
                },
                preview: (a) => {
                    const out = (('' + ((a && a.direction) || 'out')).toLowerCase() !== 'in');
                    let k = Number((a && a.amount) || 2);
                    if (!isFinite(k) || k <= 0) k = 2;
                    return 'zoom ' + (out ? 'out' : 'in') + ' \u00d7' + k
                        + ', keeping the middle of the view where it is';
                }
            },

            // SPLICE A TRACK INTO AN mRNA. The track menu has offered this for a while
            // ("Convert to mRNA", in baja/manchester/menu/mouse-over-highlight.js); the box
            // could not, so "create mRNA track from DNM3" came back as not something the
            // editor can do. That was true as written: the planner is handed this file as its
            // whole vocabulary, so an operation absent from here is unreachable however
            // plainly it is asked for.
            //
            // THE PRECONDITIONS ARE THE MENU'S, not new ones. The menu answers them by not
            // drawing the item at all; argBlocker has to say them out loud instead, because
            // by then someone has already asked.
            //
            // The menu keeps its own copy of this logic rather than both calling one
            // function. Copied here deliberately rather than refactoring the menu from the
            // Ask box: these two will drift, and the right fix is one function both call.
            {
                name: 'convert_to_mrna',
                summary: 'Build a spliced mRNA track from a gene track that has introns, '
                    + 'carrying its variants, compounds and plots across. Use this for '
                    + '"make an mRNA from X", "splice X", "create an mRNA track from X".',
                needs: 'track',
                params: {
                    track: {
                        type: 'string', required: false,
                        about: 'the track name, or enough of it to pick it out. Use the names '
                            + 'given in canvas_now. Leave it out to use the selected track.'
                    }
                },
                run: (a) => {
                    const st = a.track ? matchTrack(a.track) : oneTrack();
                    if (!st) { result('No single track matches “' + (a.track || '') + '”.'); return; }
                    if (!st.sequence) { result('No sequence on ' + (st.name || 'that track') + ' to splice into mRNA.'); return; }
                    let track;
                    try { track = st.createTrackFromAnnotation('CDNA'); }
                    catch (e) { result('Could not build mRNA: ' + (e && e.message ? e.message : e)); return; }
                    if (!track) { result('Could not build the mRNA track.'); return; }
                    // Carried across exactly as the menu does it, each guarded on its own so a
                    // track with no compounds still gets its variants.
                    try { if (st.snpindels && st.snpindels.length > 0) { track.liftSnpindels(); track.targetPhase = st.targetPhase; } } catch (e) { }
                    try { if (st.oligos && st.oligos.length > 0) track.liftCompounds(); } catch (e) { }
                    try { if (st.plots && st.plots.length > 0) track.liftPlots(); } catch (e) { }
                    graph.track.push(graph.ensureUniqueTrackName ? graph.ensureUniqueTrackName(track) : track);
                    try { graph.deselectAllTracks(); } catch (e) { }
                    try { track.select(); } catch (e) { }
                    // grid || tgraph. createTrackFromAnnotation builds a track carrying a GRID
                    // (baja/bio/track-flexi.js), so reading .tgraph alone threw straight into
                    // the catch and the new track was created off screen with nothing said.
                    // The menu learned that the hard way; the same rule holds here.
                    try {
                        const ax = track.grid || track.tgraph;
                        if (ax) graph.animateTo(ax.xi - 100, ax.xi + ax.width + 100, ax.Y(-3), ax.Y(3));
                    } catch (e) { }
                    result('Created ' + (track.name || 'an mRNA track') + ' from ' + (st.name || 'track') + '.');
                },
                preview: (a) => {
                    const st = a.track ? matchTrack(a.track) : oneTrack();
                    return st ? ('splice ' + (st.name || 'that track') + ' into an mRNA track')
                              : ('splice the track “' + (a.track || '') + '” into an mRNA track');
                },
                argBlocker: (a) => {
                    const st = a.track ? matchTrack(a.track) : oneTrack();
                    if (!st) {
                        return a.track
                            ? ('no single track matches “' + a.track + '”: open tracks are '
                                + tracks().map((t) => t.name || '(unnamed)').join(', '))
                            : 'no single track is selected, so there is nothing to splice';
                    }
                    if (st.track_type === 'CDNA') return (st.name || 'that track') + ' is already an mRNA';
                    try {
                        if (!(st.containsIntrons && st.containsIntrons())) {
                            return (st.name || 'that track') + ' has no introns, so an mRNA of it would be a copy of it';
                        }
                    } catch (e) { }
                    if (!st.sequence) return (st.name || 'that track') + ' has no sequence to splice';
                    return '';
                }
            },

            {
                // THE SAME COMPOUND TWICE. Running a walk twice, pasting a plate twice or
                // loading a design already on the board piles compounds into the same places,
                // and nothing on the canvas says which of two bars drawn on top of each other
                // is which. "find duplicate compounds" and "remove duplicate compounds" were
                // both turned down as not something the editor can do.
                //
                // ONE CAPABILITY, TWO ACTIONS, because find and remove are the same walk and
                // what remove takes out has to be exactly what find showed. Splitting them
                // into two capabilities is two chances for the definitions to drift.
                name: 'duplicate_compounds',
                summary: 'FIND OR REMOVE DUPLICATE COMPOUNDS on the canvas: the same oligo '
                    + 'placed twice on the same track, over the same span, with the same '
                    + 'sequence and type. Answers \u201cfind duplicate compounds\u201d, '
                    + '\u201cremove duplicate compounds\u201d, \u201care any of these '
                    + 'compounds duplicated\u201d, \u201cdedupe the oligos\u201d, '
                    + '\u201chow many copies are on here\u201d. The same oligo against two '
                    + 'DIFFERENT transcripts is left alone, and so are two chemistries over '
                    + 'one site: both are things a design means to have.',
                needs: 'compounds',
                params: {
                    action: {
                        type: 'enum', values: ['find', 'remove'], default: 'find',
                        about: 'find lists them and changes nothing; remove deletes every copy '
                            + 'after the first. Use find unless the request says to remove, '
                            + 'delete, clean up or dedupe'
                    }
                },
                run: async (a) => {
                    const act = (('' + ((a && a.action) || 'find')).toLowerCase() === 'remove')
                        ? 'remove' : 'find';
                    let r = null;
                    try { r = await exec('baja/bio/duplicate-compounds.js', graph, { action: act }); }
                    catch (e) { r = { ok: false, reason: ('' + (e && e.message ? e.message : e)) }; }
                    if (!r || !r.ok) { result((r && r.reason) || 'The compounds could not be read.'); return r; }

                    // THE GROUPS ARE SHOWN, NOT JUST COUNTED. "47 duplicates removed" with no
                    // list is a number nobody can check, and this one deletes things.
                    const rows = [];
                    for (const g of r.groups.slice(0, 40)) {
                        rows.push([g.trackName + ' ' + g.span[0] + '\u2013' + g.span[1],
                            g.count + ' copies'
                            + (g.sequence ? (' \u00b7 ' + g.sequence.slice(0, 40)) : '')
                            + (g.names_differ ? (' \u00b7 named ' + g.names.join(', ')) : '')]);
                    }
                    if (r.groups.length > rows.length) {
                        rows.push(['+' + (r.groups.length - rows.length) + ' more places', '']);
                    }
                    if (!rows.length) rows.push(['none', r.headline]);
                    try {
                        await exec('baja/bio/decor-help.js', { decor: { help: {
                            title: (act === 'remove' ? 'Duplicate compounds removed'
                                : 'Duplicate compounds'),
                            rows: [['answer', r.headline]].concat(rows),
                            note: r.note } } }, graph);
                    } catch (e) { }
                    result(r.headline);
                    return r;
                },
                preview: (a) => {
                    const act = (('' + ((a && a.action) || 'find')).toLowerCase() === 'remove')
                        ? 'remove' : 'find';
                    return (act === 'remove'
                        ? 'DELETE every compound that repeats another on the same track, span, '
                            + 'sequence and type, keeping the first of each'
                        : 'list the compounds that repeat another on the same track, span, '
                            + 'sequence and type, changing nothing');
                },
                argBlocker: () => {
                    let n = 0;
                    for (const t of tracks()) n += ((t && t.oligos) || []).length;
                    if (!n) return 'there are no compounds on the canvas to check';
                    return '';
                }
            },

            {
                // WHAT COMPETES WITH AN ACCEPTOR, OVER WHATEVER EXONS ARE IN FRONT OF YOU.
                // The exon menu asks this of one exon at a time, which is the wrong unit for
                // the question people actually arrive with: not "is exon 16 contested" but
                // "which of these exons is the contested one". That is a sweep and a ranking,
                // and it only makes sense from a prompt, where "the visible ones" or "all of
                // them" can be said in a few words.
                name: 'acceptor_competition',
                summary: 'FOR EACH EXON, WHAT ELSE COULD BE ITS 3\u2032 SPLICE SITE: every '
                    + 'acceptor-strength position within a window of the exon\u2019s own '
                    + 'acceptor, ranked, with the annotated acceptor among them, and the exons '
                    + 'sorted by how closely contested they are. Answers \u201cwhich exons have '
                    + 'a competing acceptor\u201d, \u201cacceptor competition on the visible '
                    + 'exons\u201d, \u201cis this exon\u2019s acceptor contested\u201d, '
                    + '\u201cwhat else could splice here\u201d, \u201cscan the acceptors around '
                    + 'these exons\u201d. SITE STRENGTH, NOT PSI: it scores how much a position '
                    + 'looks like a splice site, not what fraction of transcripts used it. Use '
                    + 'redirect_acceptor for what happens when an acceptor is destroyed; this '
                    + 'one is about what competes with it while it is intact.',
                needs: 'track',
                params: {
                    track: {
                        type: 'string',
                        // A MODEL READING THE CATALOGUE TREATS A MISSING DEFAULT AS A REASON
                        // TO REFUSE, so an optional parameter that does not say what happens
                        // without it turns into "the request doesn't specify a track".
                        default: 'the selected track, or the only one open',
                        about: 'the track to sweep, by name as canvas_now gives it. Omit it when '
                            + 'there is only one track or one is selected'
                    },
                    exons: {
                        type: 'string', default: 'the exons visible on the canvas',
                        about: 'which exons to measure: \u201cvisible\u201d for the ones on '
                            + 'screen, \u201call\u201d for every exon of the track, '
                            + '\u201cselected\u201d for the ones under the current selection, '
                            + 'or an exon name or number for just that one'
                    },
                    window: {
                        type: 'number', default: 300,
                        about: 'how many bases either side of each acceptor to look, in '
                            + 'nucleotides. 100 for immediate rivals, 1000 to reach further out'
                    }
                },
                run: async (a) => {
                    const t = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) { result('Which track? Name it, or click one first.'); return; }
                    const W = Math.max(10, Math.round(+((a && a.window) || 300)) || 300);
                    const pick = exonPick(a && a.exons);
                    const chosen = exonsForSweep(t, pick, a && a.exons);
                    if (!chosen.list.length) { result(chosen.why); return chosen; }

                    let w = null;
                    try {
                        w = await exec('baja/lib/working.js',
                            'Acceptor competition on ' + (t.name || 'the track'),
                            'Scoring the splice sites of the track, then reading a \u00b1'
                            + W.toLocaleString() + ' nt window around '
                            + chosen.list.length + ' acceptor'
                            + (chosen.list.length === 1 ? '' : 's') + '.');
                    } catch (e) { w = null; }

                    // ONE EXON STILL GETS THE PICTURE. Ranking a list of one is not an answer,
                    // and the drawing is what the single-exon question wanted in the first
                    // place, so the sweep is skipped rather than wrapped around it.
                    if (chosen.list.length === 1) {
                        let r = null;
                        try { r = await exec('baja/bio/splicing/acceptor-competition.js', t, chosen.list[0], { window: W, top: 24 }); }
                        catch (e) { r = { ok: false, reason: ('' + (e && e.message ? e.message : e)) }; }
                        if (!r || !r.ok) {
                            const why = (r && r.reason) || 'that acceptor could not be scored';
                            try { if (w) w.fail(why); } catch (e) { }
                            result(why); return r;
                        }
                        try { if (w) w.done(); } catch (e) { }
                        await exec('baja/bio/splicing/acceptor-competition-view.js', graph, t, chosen.list[0], r);
                        result(r.headline);
                        return r;
                    }

                    let sw = null;
                    try { sw = await exec('baja/bio/splicing/acceptor-competition-sweep.js', t, chosen.list, { window: W }); }
                    catch (e) { sw = { ok: false, reason: ('' + (e && e.message ? e.message : e)) }; }
                    if (!sw || !sw.ok) {
                        const why = (sw && sw.reason) || 'the acceptors could not be scored';
                        try { if (w) w.fail(why); } catch (e) { }
                        result(why); return sw;
                    }
                    try { if (w) w.done(); } catch (e) { }
                    await exec('baja/bio/splicing/acceptor-competition-sweep-view.js', graph, t, sw);
                    result(sw.headline);
                    return sw;
                },
                preview: (a) => {
                    const t = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    const W = Math.max(10, Math.round(+((a && a.window) || 300)) || 300);
                    if (!t) return 'score the acceptors competing with each exon';
                    const chosen = exonsForSweep(t, exonPick(a && a.exons), a && a.exons);
                    return 'score every acceptor within \u00b1' + W.toLocaleString() + ' nt of '
                        + (chosen.list.length === 1
                            ? ('the acceptor of ' + ((chosen.list[0] && chosen.list[0].name) || 'that exon'))
                            : (chosen.list.length + ' exon acceptors on ' + (t.name || 'the track')))
                        + ', and rank what competes with them';
                },
                argBlocker: (a) => {
                    const t = (a && a.track) ? matchTrack(a.track) : (oneSelTrack() || oneTrack());
                    if (!t) {
                        return (a && a.track)
                            ? ('no single track matches \u201c' + a.track + '\u201d: open tracks are '
                                + tracks().map((x) => x.name || '(unnamed)').join(', '))
                            : 'say which track to score: there is more than one open';
                    }
                    if (!t.sequence) return (t.name || 'that track') + ' has no sequence, so its splice sites cannot be scored';
                    const chosen = exonsForSweep(t, exonPick(a && a.exons), a && a.exons);
                    if (!chosen.list.length) return chosen.why;
                    return '';
                }
            },

            // ---------------------------------------------------------------- answering ----
            {
                name: 'ask_variants',
                summary: 'ANSWER A QUESTION about the variants currently on screen, rather than '
                    + 'changing anything: whether any are pathogenic, which hit a splice site, what '
                    + 'they are. Use this whenever the request asks to be TOLD something.',
                needs: 'variants', answers: true,
                params: {
                    query: {
                        type: 'string',
                        about: 'optional terms narrowing which visible variants the question covers. '
                            + 'Empty, the usual case, means every variant on screen'
                    }
                }
            }
        ];

        // remove_compounds takes exactly the filter select_compounds takes. Shared rather
        // than copied: two filter vocabularies that drift apart would mean a request the
        // editor can select by and cannot remove by, for no reason a user could see.
        LIST.find((c) => c.name === 'remove_compounds').params =
            LIST.find((c) => c.name === 'select_compounds').params;
        // AND THE SAME GUARD, WHICH MATTERS MORE HERE. allele_only: false is a no-op in the
        // filter, so a request to remove the compounds that are NOT allele-selective, read
        // through this flag, matches every compound -- and this one DELETES them. Sharing the
        // blocker rather than copying it for the same reason the params are shared.
        LIST.find((c) => c.name === 'remove_compounds').argBlocker =
            LIST.find((c) => c.name === 'select_compounds').argBlocker;

        const byName = (n) => LIST.find((c) => c.name === n) || null;

        // --------------------------------------------------------------------- validate ----
        const coerce = (spec, v) => {
            const T = spec.type;
            if (T === 'number') {
                if (v === '' || v == null) return { skip: true };
                const n = +v;
                return Number.isFinite(n) ? { value: n } : { bad: 'not a number' };
            }
            if (T === 'boolean') return { value: v === true || v === 'true' };
            if (T === 'string') {
                if (v == null) return { skip: true };
                return { value: ('' + v).slice(0, 300) };
            }
            if (T === 'string[]') {
                const arr = Array.isArray(v) ? v : (v == null || v === '' ? [] : [v]);
                const out = arr.map((x) => ('' + x).trim()).filter(Boolean).slice(0, 20);
                return out.length ? { value: out } : { skip: true };
            }
            if (T === 'enum') {
                const s = ('' + (v == null ? '' : v)).trim().toLowerCase();
                if (!s) return { skip: true };
                const hit = (spec.values || []).find((x) => ('' + x).toLowerCase() === s);
                return hit ? { value: hit } : { bad: '“' + v + '” is not one of ' + (spec.values || []).join(', ') };
            }
            if (T === 'enum[]') {
                const arr = Array.isArray(v) ? v : (v == null || v === '' ? [] : [v]);
                const out = [], bad = [];
                for (const x of arr) {
                    const s = ('' + x).trim().toLowerCase();
                    if (!s) continue;
                    const hit = (spec.values || []).find((y) => ('' + y).toLowerCase() === s);
                    if (hit) { if (out.indexOf(hit) < 0) out.push(hit); } else bad.push(x);
                }
                if (bad.length) return { bad: bad.join(', ') + ' not among ' + (spec.values || []).join(', ') };
                return out.length ? { value: out } : { skip: true };
            }
            return { bad: 'unknown parameter type' };
        };

        // A step is { capability, args }. Returns the capability and the arguments that will
        // actually be used, or a problem saying why not. A BAD ARGUMENT IS A REFUSAL, NOT A
        // SUBSTITUTION: silently dropping an unrecognised db and loading ClinVar instead
        // would do something the user did not ask for and tell them it was what they asked.
        const validate = (step) => {
            const name = ('' + ((step && step.capability) || '')).trim();
            const c = byName(name);
            if (!c) return { ok: false, problem: 'no such operation: ' + (name || '(none)') };
            const specs = c.params || {};
            const raw = (step && step.args && typeof step.args === 'object') ? step.args : {};
            const args = {};
            const dropped = [];
            for (const k of Object.keys(raw)) {
                if (!specs[k]) { dropped.push(k); continue; }
                const r = coerce(specs[k], raw[k]);
                if (r.bad) return { ok: false, capability: c, problem: k + ': ' + r.bad };
                if (!r.skip) args[k] = r.value;
            }
            for (const k of Object.keys(specs)) {
                if (specs[k].required && args[k] == null) {
                    // A MISSING ARGUMENT IS A QUESTION, NOT A DEAD END. Refusing is right --
                    // nothing above may substitute a value the user did not give -- but the
                    // refusal knows precisely what it needs and, for an enum, every answer
                    // that would be accepted. "add pathologic mutations to selected sequence"
                    // is load_variants without a db: one word short of runnable, and the four
                    // words that would complete it are right here. They travel with the
                    // refusal so the card can offer them; offering is not substituting, and
                    // the value is still the user's to pick.
                    return {
                        ok: false, capability: c,
                        problem: 'needs ' + k + ' and none was given',
                        missing: k,
                        missingValues: (specs[k].type === 'enum' && Array.isArray(specs[k].values))
                            ? specs[k].values.slice() : null,
                        missingAbout: specs[k].about || ''
                    };
                }
                if (args[k] == null && specs[k].default != null) args[k] = specs[k].default;
            }
            return { ok: true, capability: c, args: args, dropped: dropped };
        };

        // What is missing on this canvas for a capability to mean anything, or '' when it can
        // run. Checked at preview time rather than at run time so the user is told before
        // they press the button, not after.
        const blocker = (c) => {
            if (!c) return '';
            if (c.needs === 'track' && !tracks().length) return 'no track is loaded';
            // 'selection' is a model or a scan, which runs on ONE marked stretch. 'any_selection'
            // only needs a mark to exist: clearing every selection across three tracks is not
            // ambiguous the way running SpliceNet on three of them would be.
            if (c.needs === 'selection') {
                if (!selTracks().length) return 'no sequence is selected: drag across a track first';
                if (!oneSelTrack()) return 'more than one track has a selection: this runs on one';
            }
            if (c.needs === 'any_selection' && !selTracks().length) return 'no sequence is selected';
            if (c.needs === 'variants' && !vrows().length) return 'there are no variants on the tracks';
            if (c.needs === 'compounds' && !crows().length) return 'there are no compounds on the tracks';
            return '';
        };

        const preview = (step) => {
            const v = validate(step);
            if (!v.ok) {
                return {
                    ok: false, text: v.problem, capability: v.capability || null,
                    missing: v.missing || null, missingValues: v.missingValues || null,
                    missingAbout: v.missingAbout || ''
                };
            }
            const c = v.capability;
            // Which tracks this step could run on, when it names none. One: it simply runs
            // there. Several: the card offers a Go for each rather than guessing.
            let choices = [];
            try { choices = c.choices ? (c.choices(v.args) || []) : []; } catch (e) { choices = []; }
            if (choices.length === 1) { v.args = choices[0].args; choices = []; }
            let text;
            try { text = c.preview ? c.preview(v.args) : c.summary.split('.')[0].toLowerCase(); }
            catch (e) { text = c.summary.split('.')[0].toLowerCase(); }
            let n = null;
            try { n = c.count ? c.count(v.args) : null; } catch (e) { n = null; }
            // A capability may also refuse on its arguments rather than on the canvas: a
            // track name matching nothing, or matching two tracks, is known here and is
            // worth saying before the button rather than after it.
            let b = blocker(c);
            if (!b && c.argBlocker) { try { b = c.argBlocker(v.args) || ''; } catch (e) { b = ''; } }
            return {
                ok: true, capability: c, args: v.args, text: text, count: n,
                blocker: b, destructive: !!c.destructive,
                // A ONE-STEP PLAN RUNS ITSELF, unless the capability says otherwise. Set
                // confirm on anything that is not destructive but still deserves a press:
                // a long wait, a paid call, something that replaces what is on screen.
                confirm: !!c.confirm,
                opens: !!c.opens, answers: !!c.answers,
                choices: choices.length > 1 ? choices : null,
                choiceTitle: (choices.length > 1 && c.choiceTitle) ? c.choiceTitle(v.args, choices) : null,
                // WHAT TO OFFER WHEN IT CANNOT RUN. A capability that has somewhere for the
                // user to go when it is stuck says so here, and the card puts it beside
                // Cancel rather than leaving a refusal as the whole answer.
                //
                // A FUNCTION WHEN THE OFFER DEPENDS ON WHAT WAS ASKED. The three model
                // capabilities offer the same shelf however they got stuck, and a plain
                // object still works for those. But a search that found nothing can only
                // offer to ADD the thing when the query names something addable, so it is
                // handed the arguments and the blocker and decides. Returning null is how it
                // says there is nothing useful to offer, which is the old behaviour.
                whenStuck: (typeof c.whenStuck === 'function'
                    ? (() => { try { return c.whenStuck(v.args, b) || null; } catch (e) { return null; } })()
                    : (c.whenStuck || null))
            };
        };

        // The catalogue as it goes to the model: the declarations only, never the functions.
        const catalogue = () => LIST.map((c) => {
            const o = { name: c.name, summary: c.summary };
            if (c.needs) o.needs = c.needs;
            if (c.destructive) o.destructive = true;
            if (c.answers) o.answers_a_question = true;
            const specs = c.params || {};
            const ks = Object.keys(specs);
            if (ks.length) {
                o.params = {};
                for (const k of ks) {
                    const s = specs[k], d = { type: s.type };
                    if (s.values) d.values = s.values;
                    if (s.required) d.required = true;
                    if (s.about) d.about = s.about;
                    o.params[k] = d;
                }
            }
            return o;
        });

        // What regions each track actually has, for the request context: a model asked to
        // select exon 5 should know whether there are five, and that a non-coding track has
        // no UTRs to name.
        const regionInfo = (t) => {
            const R = regionsNow(t);
            if (!R) return null;
            try { return R.available(); } catch (e) { return null; }
        };

        // WHAT THE EDITOR ITSELF THINKS A REQUEST IS ABOUT, without asking anything.
        //
        // The planner is a server call and it can fail: the service can be down, the request
        // can time out, or the model can decline it -- "add pathological mutations in the
        // selected sequence" was read as a request to create something harmful, when in this
        // editor it is load_variants over a selection, which is what a genome browser does.
        // A failure there left the ask box with nothing but the error.
        //
        // This is deliberately dumb: words shared with an operation's own name and summary,
        // with the handful of synonyms that differ between how people say a thing and how
        // the catalogue spells it. It does not run anything and it does not guess arguments.
        // It offers the operation, and the user picks -- which is the honest thing to do
        // with a guess, and leaves them somewhere rather than nowhere.
        // SINGULAR AND PLURAL ARE THE SAME WORD. "snps" means variant, the operation is
        // called load_variants, and matching the two strings as written scored the word
        // against clear_variant_selection -- whose name happens to use the singular -- three
        // times higher than against the operation that loads them. Both sides are stemmed,
        // so the catalogue's spelling and the user's cannot disagree about a plural.
        const stem = (w) => (w.length > 3 && w.charAt(w.length - 1) === 's'
            && w.charAt(w.length - 2) !== 's') ? w.slice(0, -1) : w;
        const SUGGEST_ALSO = {
            mutation: 'variant', snp: 'variant', polymorphism: 'variant',
            pathology: 'pathogenic', pathological: 'pathogenic', pathogenic: 'clinvar',
            deleterious: 'pathogenic', damaging: 'pathogenic', disease: 'clinvar',
            clinical: 'clinvar', exon: 'exons', protein: 'translation',
            domain: 'domains', skipping: 'skip', conserved: 'conservation'
        };
        // THE ONE REQUEST THE EDITOR ADVERTISES, PLANNED WITHOUT ASKING ANYTHING.
        //
        // The bar above the ask box offers "load clinvar pathogenic snps" in those words. An
        // editor that cannot carry out its own advertised phrase when the planner is down --
        // or declines it, which is what happened to "add pathology snps to selected
        // sequence" -- is advertising something it will not do.
        //
        // Deliberately narrow, and built out of the catalogue's own declared values rather
        // than a second table that could drift from them: a database named in the request,
        // the clinical words beside it, the variant classes. It fires only when the request
        // names a variant DATABASE or a clinical SIGNIFICANCE, so an unrelated sentence that
        // happens to share a word gets the suggestion list instead of a plan. Everything
        // else stays the planner's job, where a model reading a whole sentence belongs.
        // ---- WHEN THE RIGHT ANSWER IS A QUESTION ---------------------------------------
        // "What motifs are created from the variants on the screen" is a good question
        // with two good answers, and the planner picked neither: it wrote a paragraph
        // explaining that the question did not really apply, which is both wrong and the
        // least useful thing to do with a reasonable request. A motif is a peptide motif
        // or a sequence element depending on which alphabet you mean, the editor can do
        // both, and which one is meant is one press away.
        //
        // ASKED BEFORE PLANNING, and only where the sentence is genuinely short of that
        // one fact: a request that names its alphabet goes straight on to the planner, as
        // does anything that is not about motifs.
        const clarify = (text) => {
            const raw = ('' + (text || '')).toLowerCase();
            if (!raw) return null;
            if (!/\bmotif|\belement\b/.test(raw)) return null;
            // Already said which: nothing to ask.
            if (/\b(peptide|protein|amino|residue|elm|slim|translation)\b/.test(raw)) return null;
            if (/\b(nucleotide|sequence element|rna|dna|utr|polya|poly-a|splice|kozak|seed|rbp|mirna|micro ?rna)\b/.test(raw)) return null;
            // About a CHANGE. "show the motifs on this track" is a layer and the planner
            // has had that for a while; this is only for the question that compares.
            if (!/\b(variant|variants|mutation|mutations|snp|snps|allele|alleles|change|changes|created|create|creates|gained|gain|lost|lose|destroy|destroys|break|breaks)\b/.test(raw)) return null;
            const find = (n) => LIST.find((c) => c.name === n);
            const pep = find('motif_impact_report'), nuc = find('nucleotide_motif_impact');
            if (!pep || !nuc) return null;
            return {
                title: 'Peptide motifs, or sequence elements?',
                subtitle: 'Both are motifs and the editor does both. They are different '
                    + 'questions about the same variants, so this one is worth a press.',
                options: [
                    {
                        label: 'Peptide motifs (ELM)',
                        detail: 'What each substitution creates or destroys in the TRANSLATION: '
                            + 'phosphorylation sites, docking and binding motifs, degrons. Only '
                            + 'for variants that change a codon.',
                        capability: pep, args: {}
                    },
                    {
                        label: 'Sequence elements in the message',
                        detail: 'What each one creates or destroys in the RNA ITSELF: '
                            + 'polyadenylation signals, AU-rich elements, Pumilio and CPE sites, '
                            + 'cryptic splice donors, Kozak context. The only half that exists '
                            + 'for a variant in a UTR or an intron.',
                        capability: nuc, args: {}
                    }
                ]
            };
        };

        // ---- SENTENCES THE EDITOR DOES NOT NEED A MODEL FOR ----------------------------
        // Not a shortcut for speed: a safety rail. "Remove all graph layers" is one
        // adjective away from "remove all layers", and the editor calls a set of lines
        // drawn between two tracks a GRAPH LAYER, because that is what the menu on each
        // line says. Read as the layers ON the tracks, the request deletes work that took a
        // scan to produce, was not asked about and is not coming back, while the lines it
        // was actually about stay on the screen. The summaries say which is which; this
        // makes sure of it, before anything is asked of a model.
        //
        // Anything here must be unambiguous in plain English. A sentence that could
        // honestly mean two things belongs in clarify, which asks.
        const decide = (text) => {
            const raw = ('' + (text || '')).toLowerCase();
            if (!raw) return null;
            const gone = /\b(remove|delete|clear|drop|kill|erase)\b|\bget rid of\b|\btake\s+off\b/;
            if (/\bgraph\s*layers?\b/.test(raw) && gone.test(raw)) {
                if (LIST.find((x) => x.name === 'remove_track_links')) {
                    return { capability: 'remove_track_links', args: {} };
                }
            }
            return null;
        };

        const localPlan = (text) => {
            const raw = ('' + (text || '')).toLowerCase();
            if (!raw) return null;

            // ---- THE ONES THAT NEVER NEED A MODEL TO PLAN -----------------------------
            // "update ORF peptide sequence on DNM1" came back as "the model declined this
            // request", which is a sentence about a safety classifier and not about the
            // editor: the operation is local, reads two annotations and changes nothing.
            // A request this unambiguous should not be making a round trip at all, so it
            // is matched here, where the answer is deterministic and nothing can decline
            // it. Kept narrow on purpose: a verb of recalculation AND a noun for the
            // reading frame, both required, so a sentence merely mentioning a protein
            // still goes to the planner.
            if (/\b(recalculat|recomput|re-?calculat|re-?comput|update|refresh|redo|regenerat)[a-z]*\b/.test(raw)
                && /\b(orf|reading frame|peptide|protein sequence|translation|cds)\b/.test(raw)) {
                const args = {};
                try {
                    for (const tr of tracks()) {
                        const n = ('' + ((tr && tr.name) || '')).toLowerCase();
                        if (n && n.length > 1 && raw.indexOf(n) >= 0) { args.track = tr.name; break; }
                    }
                } catch (e) { }
                return { capability: 'recalculate_orf', args: args };
            }

            const spec = (LIST.find((c) => c.name === 'load_variants') || {}).params || {};
            const has = (w) => new RegExp('(^|[^a-z])' + w + '[a-z]*([^a-z]|$)').test(raw);
            const db = (spec.db && spec.db.values || []).find((v) => has(v));
            // The words people use for the ClinVar classes, mapped onto the enum the
            // operation declares. Only the ones the operation will accept are kept.
            const SIG = { pathogenic: 'pathogenic', pathology: 'pathogenic', pathological: 'pathogenic',
                deleterious: 'pathogenic', damaging: 'pathogenic', benign: 'benign',
                uncertain: 'uncertain', vus: 'uncertain', conflicting: 'conflicting' };
            const allowed = (spec.clinsig_any && spec.clinsig_any.values) || [];
            const sig = [];
            for (const w of Object.keys(SIG)) {
                if (has(w) && allowed.indexOf(SIG[w]) >= 0 && sig.indexOf(SIG[w]) < 0) sig.push(SIG[w]);
            }
            if (!db && !sig.length) return null;
            // Asking to PUT them on the track, not to clear, remove or count them. Without a
            // verb of that kind this is a sentence about variants, not a request to load any.
            if (!/\b(add|load|put|show|draw|fetch|get|bring|import|annotate|mark)\b/.test(raw)) return null;
            if (/\b(remove|clear|delete|drop|hide|unload)\b/.test(raw)) return null;
            const args = { db: db || 'clinvar' };
            if (sig.length) {
                args.clinsig_any = sig;
                // ClinVar's conflicting-interpretation string contains the word "pathogenic",
                // so asking for pathogenic without this gets the conflicting ones too. The
                // operation's own params say exactly this; it is applied here rather than
                // left for the user to discover from the card.
                if (sig.indexOf('pathogenic') >= 0 && sig.indexOf('conflicting') < 0) args.clinsig_not = ['conflicting'];
            }
            const types = [];
            if (/\bsnp|\bsnv|substitution/.test(raw)) types.push('snp');
            if (/\bindel|insertion/.test(raw)) types.push('ins');
            if (/\bindel|deletion/.test(raw)) types.push('del');
            if (types.length && !/\ball\b/.test(raw)) args.types = types;
            return { capability: 'load_variants', args: args };
        };

        const suggest = (text, limit) => {
            const words = ('' + (text || '')).toLowerCase().match(/[a-z0-9']+/g) || [];
            if (!words.length) return [];
            // THE LEADING VERB STEERS, IT DOES NOT IDENTIFY. It is used below to rank
            // loaders above removers and questions above both; counting it as a word as well
            // put add_variant_from_description, whose name begins with the verb, above
            // load_variants for "add pathology snps to selected sequence" -- a request that
            // names no change to add. Which operation it is comes from the nouns.
            const VERB = /^(add|load|put|get|fetch|show|draw|bring|import|remove|clear|delete|hide|find|make|create|open|run)$/;
            const want = new Set();
            for (const raw of words) {
                if (raw.length < 3) continue;
                if (raw === words[0] && VERB.test(raw)) continue;
                // AN rsID IS A SHAPE, NOT A WORD. "load rs1567203083" matched only because
                // that exact id had been typed into a summary as an example; rs999999999
                // matched nothing at all, so the request worked for the handful of ids written
                // down and failed for every other one. Any rs-number is read as the word rsID,
                // which is what the operations that take one actually say.
                if (/^rs\d{3,}$/.test(raw)) {
                    want.add(stem('rsid'));
                    want.add(stem('variant'));
                    continue;
                }
                const w = stem(raw);
                want.add(w);
                // The synonym table is keyed on the stem, and what it gives back is stemmed
                // too: one more place a plural could divide a word from itself.
                const also = SUGGEST_ALSO[w] || SUGGEST_ALSO[raw];
                if (also) want.add(stem(also));
            }
            // A RARE WORD IS WORTH MORE THAN A COMMON ONE. Counting shared words alone put
            // clear_sequence_selection level with load_variants for "add pathological
            // mutations in selected sequence", because "sequence" and "selected" are in half
            // the catalogue while "pathogenic" is in one operation. Each word is worth how
            // few operations use it, which is what makes it a clue at all.
            const bag = [];
            for (const c of LIST) {
                bag.push({
                    c: c,
                    name: new Set((('' + (c.name || '')).toLowerCase().match(/[a-z0-9']+/g) || []).map(stem)),
                    all: new Set(((((c.name || '') + ' ' + (c.summary || '')).toLowerCase().match(/[a-z0-9']+/g) || []).map(stem)))
                });
            }
            const weight = (w) => {
                let k = 0;
                for (const b of bag) if (b.all.has(w)) k++;
                return k ? Math.log(1 + (bag.length / k)) : 0;
            };
            const scored = [];
            for (const b of bag) {
                let n = 0;
                for (const w of want) {
                    if (!b.all.has(w)) continue;
                    // A name hit counts twice: a word in the operation's own name is what it
                    // is called, not something its description happens to mention.
                    n += weight(w) * (b.name.has(w) ? 3 : 1);
                }
                // THE VERB SAYS WHAT KIND OF OPERATION IT IS. "add pathological mutations"
                // and "are any of these pathogenic" share almost every noun and want
                // different operations: one puts something on the track, the other reads
                // what is already there. Asking for a thing to appear favours the loaders;
                // asking a question favours the ones that answer one.
                if (/^(add|load|put|get|fetch|show|draw|bring|import)$/.test(words[0] || '')) {
                    if (/^(load|add|create|draw)_/.test('' + b.c.name)) n *= 1.25;
                    // AND THE OPPOSITE OPERATION IS NOT THE ANSWER. "add pathology snps to
                    // selected sequence" scored clear_variant_selection above load_variants
                    // on shared nouns alone: both are about variants and selections, and only
                    // the verb says which way round. Asking for something to appear is a
                    // reason to rank taking it away BELOW, not merely not above.
                    if (/^(clear|remove|delete|hide|unload|drop)_/.test('' + b.c.name)) n *= 0.4;
                }
                if (/^(are|is|which|what|how|do|does|why)$/.test(words[0] || '')
                    && /^(ask|find|check|list)/.test('' + b.c.name)) n *= 1.25;
                if (n > 0) scored.push({ name: b.c.name, summary: b.c.summary, score: Math.round(n * 100) / 100 });
            }
            scored.sort((a, b) => (b.score - a.score) || a.name.localeCompare(b.name));
            // A single shared word is a coincidence, not a suggestion, once anything scores
            // better: keep what is within reach of the best and drop the long tail.
            const best = scored.length ? scored[0].score : 0;
            return scored.filter((x) => x.score >= Math.max(1.2, best * 0.45)).slice(0, Math.max(1, limit || 3));
        };

        return {
            list: LIST, byName: byName, validate: validate, preview: preview,
            regionInfo: regionInfo, regionsOf: regionsOf, selCountOf: selCountOf,
            blocker: blocker, catalogue: catalogue, suggest: suggest, localPlan: localPlan,
            clarify: clarify, decide: decide,
            vhits: vhits, vrows: vrows, crows: crows, selectVariants: selectVariants,
            selTracks: selTracks, oneSelTrack: oneSelTrack, tracks: tracks, rangeOf: rangeOf,
            // Framing a stretch of a track is what "go to" means here, and it is not
            // obvious: wait out any running animation, frame at least a readable number of
            // bases however short the target is, and keep the y range the track already
            // has. Anything else that navigates should use this one rather than work it
            // out again and land somewhere subtly different.
            frameRange: frameRange,
            VS: VS, F: F
        };
    })();
}
