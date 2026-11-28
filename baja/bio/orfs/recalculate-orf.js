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
            if (dAa < 0) {
                bits.push('A shorter protein is what a premature stop looks like; the exon '
                    + 'menu will say whether it is far enough upstream to trigger NMD.');
            }
        }
        bits.push('Undo puts the previous frame back.');
        say(bits.join(' '));
        return { ok: true, before: before, after: after, changed: !sameProtein,
            aa: after.aa, nt: after.nt, frameShift: (dNt % 3 !== 0) };
    })();
}
