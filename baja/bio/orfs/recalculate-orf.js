function (graph, track, options) {

    // THE READING FRAME, WORKED OUT AGAIN FROM WHAT THE TRACK NOW HOLDS.
    //   await exec('baja/bio/orfs/recalculate-orf.js', graph, track, {});
    //
    // The ORF is derived: the exon annotations and the sequence decide it, and the track
    // computes it once. Everything that edits either of those -- adding an exon, moving a
    // splice site, pasting a sequence, a variant that shifts a start -- leaves a protein
    // on screen that was computed before the edit. It is not marked as stale, because
    // nothing knows it is: it looks exactly like a protein that has just been computed.
    //
    // So this recomputes it and SAYS WHAT CHANGED. "Recalculated" on its own is the least
    // useful possible answer: the whole question is whether the frame moved, and by how
    // much, and whether the protein got shorter, which is what a premature stop looks
    // like. A run that changes nothing says that too, since "no change" is the answer
    // somebody is usually checking for.

    return (async () => {
        const o = options || {};
        const say = (m) => {
            try { graph.setResultMessage(' ' + m + ' '); }
            catch (e) { try { graph.setMessage(' ' + m + ' '); } catch (e2) { } }
        };
        const fmt = (n) => (Math.round(+n) || 0).toLocaleString();
        const t = track || {};
        const name = t.name || 'This track';
        const refuse = (why) => { say(why); return { ok: false, why: why }; };

        if (!('' + (t.sequence || ''))) {
            return refuse(name + ' has no sequence, so there is no reading frame to work out. '
                + 'Load the sequence first.');
        }
        if (typeof t.generateORF !== 'function') {
            return refuse(name + ' is a kind of track that does not compute a reading frame, '
                + 'so there is nothing here to recalculate.');
        }

        const snap = () => {
            try {
                const orf = t.orf || null;
                const protein = '' + ((orf && orf.sequence) || '');
                const cdsi = (orf && Array.isArray(orf.cdsi)) ? orf.cdsi : null;
                // EACH cdsi ENTRY IS A CODON RECORD, NOT A COORDINATE. Reading one as a
                // number printed the coding sequence as "0-0" on every run, which reads as
                // a failed calculation rather than as a mis-read field.
                const at = (e) => {
                    const v = (e && typeof e === 'object') ? e.index : e;
                    return isFinite(+v) ? Math.floor(+v) : null;
                };
                return {
                    protein: protein, aa: protein.length,
                    nt: cdsi ? cdsi.length : 0,
                    first: cdsi && cdsi.length ? at(cdsi[0]) : null,
                    last: cdsi && cdsi.length ? at(cdsi[cdsi.length - 1]) : null,
                    stop: /\*$/.test(protein) || /X$/i.test(protein)
                };
            } catch (e) { return { protein: '', aa: 0, nt: 0, first: null, last: null, stop: false }; }
        };

        const before = snap();
        try { if (graph.pushOntoHistory) graph.pushOntoHistory(); } catch (e) { }
        // ASKING FOR THIS MEANS THE STORED END IS SUSPECT. generateORF trusts the
        // Translation annotation when it carries both ends, so on its own it would
        // recompute the same answer from the same pinned stop: the one result that would
        // make this command look like it does nothing. Anybody asking has changed
        // something, so the derived end goes and is read again from the start codon.
        try { t.__exonsChanged_transient_ = true; } catch (e) { }
        try {
            if (typeof t.updateCDS === 'function') { if (!t.updateCDS()) t.generateORF(); }
            else t.generateORF();
        }
        catch (e) {
            return refuse(name + ': the reading frame could not be worked out — '
                + ((e && e.message) || e) + '. The protein on screen is the one from before '
                + 'this, so treat it as out of date rather than current.');
        }
        try { if (graph.rescale) graph.rescale(); } catch (e) { }
        try { if (graph.wake) graph.wake(); } catch (e) { }
        const after = snap();

        if (!after.aa && !after.nt) {
            say(name + ': no reading frame came out of this. That is what a track with no '
                + 'translation annotation, no start codon in frame, or exons that no longer '
                + 'join into a coding sequence looks like — not a failure of the '
                + 'calculation. The exons and the Translation annotation are what it reads.');
            return { ok: true, before: before, after: after, changed: before.aa !== 0 };
        }

        // WHAT CHANGED, which is the only part worth printing.
        const sameProtein = before.protein && (before.protein === after.protein);
        const dAa = after.aa - before.aa;
        const dNt = after.nt - before.nt;
        const bits = [];
        bits.push(name + ': ' + fmt(after.aa) + ' aa from ' + fmt(after.nt) + ' nt of coding '
            + 'sequence' + ((after.first != null && after.last != null)
                ? (', ' + fmt(after.first) + '–' + fmt(after.last)) : '') + '.');
        if (!before.aa) {
            bits.push('There was no frame before this, so everything about the protein is new.');
        } else if (sameProtein) {
            bits.push('Identical to the protein that was already there, so nothing the track '
                + 'holds has changed the frame since it was last worked out.');
        } else {
            bits.push('The protein changed: ' + fmt(before.aa) + ' aa → ' + fmt(after.aa)
                + ' aa (' + (dAa > 0 ? '+' : '') + fmt(dAa) + ').');
            if (dNt % 3 !== 0) {
                bits.push('The coding sequence moved by ' + fmt(Math.abs(dNt)) + ' nt, which is '
                    + 'not a multiple of three, so every codon after the change is read in a '
                    + 'different frame.');
            } else if (dNt) {
                bits.push('The coding sequence moved by ' + fmt(Math.abs(dNt)) + ' nt, a '
                    + 'multiple of three, so the frame downstream is unchanged.');
            }
        }

        // ---- AND WHETHER IT ENDED AT A STOP CODON, OR JUST RAN OUT -----------------------
        //
        // The peptide row simply stops, and the two reasons it can stop look identical on
        // screen: translation reached an in-frame stop, or the coding sequence ran out from
        // under it. One is a protein ending where the transcript says it ends; the other is
        // a CDS that never reaches a terminator, which is an annotation to fix rather than
        // a result. So the three bases after the last coding base are read and named.
        const term = ending(t);
        if (term && term.text) bits.push(term.text);

        // A STOP THAT ARRIVED EARLY IS A FINDING, SO IT GOES ON THE TRACK. The message
        // scrolls away and the annotation does not, and everything else in the editor that
        // reads annotations can then see it. It is called premature only against something
        // real -- the protein this track had before this ran -- rather than by assuming any
        // stop short of the last base is early.
        let ptc = null;
        if (term && term.stop && before.aa && after.aa && after.aa < before.aa) {
            // THE REAL CLASS OR NOTHING. An annotation is not a bag of coordinates: the
            // renderer calls draw() and inAnnotation() on every one of them, so a plain
            // object pushed onto the list throws on the next frame and keeps throwing,
            // once per annotation per repaint, until the page is reloaded. A finding that
            // cannot be recorded safely is reported in the message and left off the track.
            let Annotation = null;
            try { Annotation = await exec('flexigraph/annotation.js'); } catch (e) { Annotation = null; }
            if (typeof Annotation !== 'function') {
                bits.push('This stop is early, but the annotation class could not be loaded, '
                    + 'so it was not marked on the track.');
            } else {
                ptc = addPTC(t, term, before.aa - after.aa, Annotation);
                if (ptc) bits.push(ptc);
            }
        }

        bits.push('Undo puts the previous frame back.');
        say(bits.join(' '));
        return { ok: true, before: before, after: after, changed: !sameProtein,
            aa: after.aa, nt: after.nt, frameShift: (dNt % 3 !== 0),
            stopCodon: (term && term.codon) || null, ptc: !!ptc };

        // ---- WHAT COMES AFTER THE LAST CODING BASE ---------------------------------------
        function ending(tr) {
            const seq = '' + (tr.sequence || '');
            const xi = (tr.xi != null) ? Math.floor(+tr.xi) : 0;
            const cdsi = (tr.orf && Array.isArray(tr.orf.cdsi)) ? tr.orf.cdsi : null;
            if (!seq || !cdsi || !cdsi.length) return null;
            const at = (e) => {
                const v = (e && typeof e === 'object') ? e.index : e;
                return isFinite(+v) ? Math.floor(+v) : null;
            };
            const last = at(cdsi[cdsi.length - 1]);
            const first = at(cdsi[0]);
            if (last == null || first == null) return null;
            // Transcript order comes from the CDS itself, not from the track's strand
            // field: a pre-mRNA track carries the strand of the genome slice rather than of
            // the gene, and reading the codon backwards would call a stop where there is
            // none and miss the one that is there.
            const plus = last >= first;
            const comp = { A: 'T', T: 'A', G: 'C', C: 'G' };
            const baseAt = (x) => {
                const i = x - xi;
                if (i < 0 || i >= seq.length) return '';
                const b = ('' + seq.charAt(i)).toUpperCase().replace(/U/g, 'T');
                return plus ? b : (comp[b] || 'N');
            };
            let nt = '';
            for (let k = 1; k <= 3; k++) nt += baseAt(plus ? (last + k) : (last - k));
            const lo = plus ? (last + 1) : (last - 3);
            if (nt.length < 3) {
                return { stop: false, codon: '', pos: null, lastBase: last,
                    text: 'The coding sequence runs to the end of the loaded sequence, so '
                        + 'nothing follows the last codon: this protein ends because the '
                        + 'sequence does, which is not the same as ending at a stop.' };
            }
            const STOPS = { TAA: 'TAA (ochre)', TAG: 'TAG (amber)', TGA: 'TGA (opal)' };
            if (STOPS[nt]) {
                return { stop: true, codon: nt, pos: lo, lastBase: last,
                    text: 'It ends at a stop codon: ' + STOPS[nt] + ' at ' + fmt(lo)
                        + '. That is translation terminating, not the annotation running '
                        + 'out.' };
            }
            return { stop: false, codon: nt, pos: lo, lastBase: last,
                text: 'The next three bases are ' + nt + ', which is not a stop codon, so '
                    + 'this protein ends because the coding sequence does: the CDS stops at '
                    + fmt(last) + ' without reaching a terminator. That is usually an '
                    + 'annotation to fix rather than a result.' };
        }

        // ---- THE PTC, AS AN OBJECT ON THE TRACK --------------------------------------------
        function addPTC(tr, term, lostAa, Annotation) {
            try {
                const lo = Math.min(term.pos, term.pos + 2);
                const hi = Math.max(term.pos, term.pos + 2);
                const isPTC = (a) => ('' + (a && a.type)).toLowerCase() === 'ptc';
                const already = (tr.annotations || []).find(
                    (a) => isPTC(a) && Math.abs(Math.min(+a.xi, +a.xf) - lo) <= 1);
                if (already) {
                    return 'The premature stop at ' + fmt(lo) + ' is already marked on this '
                        + 'track.';
                }
                // A PTC left at a coordinate nothing terminates at any more is a worse
                // answer than none, so the old ones go when a new one is found.
                try { tr.annotations = (tr.annotations || []).filter((a) => !isPTC(a)); }
                catch (e) { }
                let an = null;
                try { an = new Annotation('PTC', 'PTC ' + term.codon, lo, hi, tr.strand); }
                catch (e) { an = null; }
                if (!an) return '';
                an.note = 'Premature termination: ' + term.codon + ' at ' + fmt(lo) + ', '
                    + fmt(lostAa) + ' residues short of the protein this track had before '
                    + 'the frame was recomputed.';
                if (typeof tr.add === 'function') tr.add(an);
                else (tr.annotations = tr.annotations || []).push(an);
                return 'Marked on the track as a PTC at ' + fmt(lo) + ': the protein is '
                    + fmt(lostAa) + ' residues shorter than the one this track had, so this '
                    + 'stop is early relative to that. Whether it triggers NMD is the 50 to '
                    + '55 nt rule against the last junction, which the exon menu answers.';
            } catch (e) { return ''; }
        }
    })();
}
