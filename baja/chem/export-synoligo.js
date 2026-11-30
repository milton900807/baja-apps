function (compounds, opts) {

    // COMPOUNDS AS SYNOLIGO NOTATION.
    //   const r = await exec('baja/chem/export-synoligo.js', list, {});
    //
    //   (moeG)*(moeT)(moeT) (moeT)(moeA)T* (5Me-dC)*A*(5Me-dC)* T*(5Me-dC)*A*
    //   G*A*A* (moeT)(5Me-moeC)(moeA)* (moeG)*(moeG)
    //
    // THE SAME ORDER AS THE IDT EXPORT, WRITTEN SO IT CAN BE READ. An IDT code says
    // /i2MOErC/ where this says (moeC), and it has no way of writing a 5-methyl cytosine on
    // a MOE sugar at all -- so that compound cannot be exported as IDT codes, and can be
    // written here. Every residue is named: the sugar in front of the base, 5Me- in front of
    // that where the cytosine is methylated, a bare letter for DNA, and a star for the
    // phosphorothioate INTO THE NEXT residue. Grouped in threes, which is how the vendor
    // quotes are written and how a human counts a gapmer's wings.
    //
    // It reads the compound through baja/chem/chain-residues.js, the same residues that an
    // IDT code is built from, so the two exports cannot come to describe different molecules.
    //
    // THE LETTERS ARE THE ORDERING STRAND'S, exactly as in the IDT export: the chemistry
    // says what each position is, the synthesis sequence says which base sits in it. The
    // chains in saved files were built from o.sequence when half the writers put the TARGET
    // there, so spelling an order out of one of those orders the site the compound binds.
    //
    // Resolves { ok, rows, skipped, csv, text, columns, note }

    return (async () => {
        const O = opts || {};
        const list = (compounds || []).filter(Boolean);
        if (!list.length) return { ok: false, reason: 'There are no compounds to export.', rows: [] };

        const S = await exec('baja/bio/compound-sequences.js');

        const COMP = { A: 'T', T: 'A', C: 'G', G: 'C', N: 'N' };
        const rc = (s) => { let o = ''; for (let i = s.length - 1; i >= 0; i--) o += (COMP[s[i]] || 'N'); return o; };
        const bases = (v) => {
            const up = ('' + (v || '')).toUpperCase().trim();
            if (!up || /\s/.test(up) || /[^ACGTU]/.test(up)) return '';
            return up.replace(/U/g, 'T');
        };

        // How each sugar is spelled inside the parentheses. DNA with no methyl is the one
        // residue written bare, which is what makes a gapmer's gap readable at a glance.
        const PREFIX = { d: 'd', r: 'r', m: 'm', moe: 'moe', lna: 'lna', cet: 'cet',
            ena: 'ena', f: 'f', fl2r: 'f' };

        const write = (units, seq) => {
            if (units.length !== seq.length) return { count: units.length };
            const out = [];
            for (let i = 0; i < units.length; i++) {
                const u = units[i];
                const key = ('' + (u.sugar || 'd')).toLowerCase();
                if (!(key in PREFIX)) return { bad: (u.sugar_name || key) + ' has no spelling here' };
                const b = seq[i];
                // A 5-methyl mark belongs to a cytosine. Carrying it onto another base when
                // the ordering strand puts one there would be writing a monomer that does
                // not exist, so it is dropped and said.
                const methyl = u.five_methyl && b === 'C';
                let unit;
                if (key === 'd' && !methyl) unit = b;
                else unit = '(' + (methyl ? '5Me-' : '') + PREFIX[key] + b + ')';
                if (u.ps_after && i < units.length - 1) unit += '*';
                out.push(unit);
            }
            // Threes, the way the quotes are written.
            const groups = [];
            for (let i = 0; i < out.length; i += 3) groups.push(out.slice(i, i + 3).join(''));
            return { text: groups.join(' ') };
        };

        const rows = [], skipped = [];

        for (let i = 0; i < list.length; i++) {
            const item = list[i];
            const paired = item && !item.name && !item.structure && (item.oligo || item.ref);
            const c = paired ? (item.oligo || item.ref) : item;
            const track = paired ? (item.track || null) : (O.track || null);
            if (!c) continue;

            // A SEQUENCE IS NOT A NAME: a compound placed from a two-column paste takes the
            // first column as its name and that column is usually the target.
            const given = ('' + (c.name == null ? '' : c.name)).trim();
            const looksLikeSequence = given.length >= 8 && !/[^ACGTUNacgtun]/.test(given);
            let name = given, name_from = 'name';
            if (!given || looksLikeSequence) {
                const id = ('' + (c.id == null ? '' : c.id)).trim();
                const where = (track && track.name && isFinite(+c.xi) && isFinite(+c.xf))
                    ? (('' + track.name).replace(/\s+/g, '_') + '_'
                        + Math.round(Math.min(+c.xi, +c.xf)) + '-'
                        + Math.round(Math.max(+c.xi, +c.xf)))
                    : '';
                if (id && !(id.length >= 8 && !/[^ACGTUNacgtun]/.test(id))) { name = id; name_from = 'id'; }
                else if (where) { name = where; name_from = 'position'; }
                else { name = 'compound ' + (i + 1); name_from = 'index'; }
            }

            let sq = null;
            try { sq = S.of(c, track); } catch (e) { sq = null; }
            const synth = bases(sq && sq.synthesis);
            if (!synth) {
                skipped.push({ name: name, why: (sq && sq.synthesis_problem)
                    || 'it has no synthesis sequence, and the residues of an order cannot be '
                    + 'spelled from anything else' });
                continue;
            }

            let res = null;
            try { res = await exec('baja/chem/chain-residues.js', c, {}); }
            catch (e) { res = null; }
            if (!res || !res.ok) {
                skipped.push({ name: name, why: (res && res.problems || []).join('; ')
                    || 'its chemistry could not be read' });
                continue;
            }

            const made = write(res.units, synth);
            if (!made.text) {
                skipped.push({ name: name, why: made.bad
                    || ('its chemistry is ' + ((made.count != null) ? made.count : 'a different')
                        + ' residue' + (made.count === 1 ? '' : 's') + ' but its synthesis '
                        + 'sequence is ' + synth.length + ' bases, so the two describe '
                        + 'different molecules') });
                continue;
            }

            const notes = [];
            if (res.units.map((u) => u.base).join('') !== synth) {
                notes.push('the bases are the synthesis sequence, not the ones its chemistry '
                    + 'was recorded with');
            }
            if (sq && sq.synthesis_problem) notes.push(sq.synthesis_problem);
            const claimed = bases(c.targetSequence || c.target_site || c.target_site_input_alphabet);
            let onTrack = '';
            try {
                const a = +c.xi, b = +c.xf;
                if (track && isFinite(a) && isFinite(b)) {
                    const lo = Math.floor(Math.min(a, b)), hi = Math.ceil(Math.max(a, b));
                    if (hi > lo) {
                        if (typeof track.getSequenceRange === 'function') onTrack = bases(track.getSequenceRange(lo, hi));
                        if (!onTrack && typeof track.sequence === 'string' && track.sequence.length >= hi) {
                            onTrack = bases(track.sequence.slice(lo, hi));
                        }
                    }
                }
            } catch (e) { onTrack = ''; }
            if (claimed && onTrack && claimed !== onTrack) {
                const follows = (rc(onTrack) === synth) ? 'the TRACK'
                    : ((rc(claimed) === synth) ? 'its STORED target' : 'neither of them');
                notes.push('its stored target differs from the track underneath it, and the '
                    + 'order is the antisense of ' + follows);
            }
            if (name_from !== 'name') {
                notes.push(given
                    ? ('named from its ' + name_from + ': the name it carried was a sequence')
                    : ('named from its ' + name_from + ': it had no name'));
            }

            rows.push({
                name: name, notation: made.text, sequence: synth,
                target: (sq && sq.target) || '',
                chemistry_from: res.source,
                id: ('' + (c.id == null ? '' : c.id)).trim(),
                track: (track && track.name) || '',
                start: isFinite(+c.xi) ? Math.round(Math.min(+c.xi, +c.xf)) : '',
                end: isFinite(+c.xf) ? Math.round(Math.max(+c.xi, +c.xf)) : '',
                type: ('' + (c.type == null ? '' : c.type)).trim(),
                note: notes.join('; ')
            });
        }

        const COLUMNS = ['name', 'synoligo', 'synthesis_sequence', 'target_sequence', 'type',
            'track', 'start', 'end', 'compound_id', 'chemistry_from', 'notes'];
        const cell = (v) => '"' + ('' + (v == null ? '' : v)).replace(/"/g, '""') + '"';
        const csvRows = rows.map((r) => [r.name, r.notation, r.sequence, r.target, r.type,
            r.track, r.start, r.end, r.id, r.chemistry_from, r.note].map(cell).join(','));
        const csvSkipped = skipped.map((x) => [x.name, '', '', '', '', '', '', '', '', '',
            'NOT EXPORTED: ' + x.why].map(cell).join(','));

        const note = 'SynOligo notation, one compound per line, name and notation separated '
            + 'by a tab. The sugar is written in front of the base, 5Me- in front of a '
            + 'methylated cytosine, a bare letter is DNA, and a star is the phosphorothioate '
            + 'into the next residue. Unlike an IDT code it can write every chemistry the '
            + 'editor knows, so a compound refused by that export may be fine here. '
            + (skipped.length
                ? (skipped.length + ' compound' + (skipped.length === 1 ? ' is' : 's are')
                    + ' NOT in the file, each with its reason.')
                : 'Every compound is in the file.');

        return { ok: rows.length > 0 || skipped.length > 0, rows: rows, skipped: skipped,
            columns: COLUMNS,
            csv: [COLUMNS.map(cell).join(',')].concat(csvRows, csvSkipped).join('\n'),
            text: rows.map((r) => r.name + '\t' + r.notation).join('\n'), note: note };
    })();
}
