function (compounds, opts) {

    // COMPOUNDS AS IDT ORDER CODES.
    //   const r = await exec('baja/chem/export-idt.js', list, {});
    //
    // THIS EXPORT BECOMES A PURCHASE ORDER, which makes it different from every other one
    // in the editor. A spreadsheet with a wrong column is read and corrected; an IDT code
    // with the modifications missing is a VALID order for an unmodified DNA oligo, and it
    // will be synthesised, shipped and used before anyone notices the gapmer they paid for
    // was 18 bases of DNA. So the rule here is: never emit a code for chemistry this cannot
    // represent. A compound whose chemistry is not fully expressible is left OUT of the file
    // and named in the result, where it is a question rather than a silent substitution.
    //
    // THE EDITOR'S OWN CONVERTERS, AND NO THIRD OPINION ON WHAT /i2MOErA/ MEANS. There are
    // two chain spellings in the application and a converter for each:
    //
    //   moe(A)sp.d(C)sp...   what generateCompound writes, wrapped as RNA1{...}$$$$.
    //                        baja/chem/structure/idt/idt-format.js reads it, knows the HELM
    //                        envelope, and REFUSES a sugar that is not in its table.
    //   [A]moe.sp.[C]d       the older spelling. convert-baja-to-idt.js reads that one.
    //
    // formatStrict is tried first because it is the spelling almost every compound on a
    // canvas actually carries, and it was not being tried at all: a MOE gapmer placed from a
    // paste went to the bracket converter, fell through its unknown-sugar branch, came back
    // as bare letters, and was refused as "plain DNA". The compound was fine; the exporter
    // was reading it with the wrong parser.
    //
    // WITHOUT A STRUCTURE, THE PARSED CHEMISTRY IS USED -- and only as far as that same
    // converter goes. Compounds read from a synthesis quote carry their chemistry unit by
    // unit but no chain, so the units are turned into codes HERE, using only the two
    // chemistries the converter itself knows: 2'-O-MOE and DNA. Anything else -- cEt, LNA, a
    // 5-methyl cytosine -- is named as unrepresented rather than guessed at, because a
    // plausible-looking code for the wrong monomer is the failure this file exists to avoid.
    //
    // THE LETTERS COME FROM THE SYNTHESIS SEQUENCE. The chain and the parsed units say what
    // each position IS -- the sugar, the methyl, the linkage -- and that is the only thing
    // they are read for here. Which bases are strung together is decided by the compound's
    // ordering strand as baja/bio/compound-sequences.js works it out, because the chains in
    // saved files were built from o.sequence at a time when half the writers put the TARGET
    // there: a code spelled from such a chain orders the site the compound was designed to
    // bind. That molecule is useless and looks entirely correct on the order form.
    //
    // So a compound with no ordering strand is not exported, and a chain whose length does
    // not match that strand is not exported either -- one of the two is describing a
    // different molecule and this cannot tell which.
    //
    // Each item is an oligo, or { oligo, track } where the target has to be read off the
    // track underneath it -- which is the only place it exists for a hand-placed compound.
    //
    // Resolves { ok, rows: [{ name, idt, source }], skipped: [{ name, why }], note }

    return (async () => {
        const O = opts || {};
        const list = (compounds || []).filter(Boolean);
        if (!list.length) return { ok: false, reason: 'There are no compounds to export.', rows: [] };

        const rows = [], skipped = [];
        const S = await exec('baja/bio/compound-sequences.js');
        let IDT = null;
        try { IDT = await exec('baja/chem/structure/idt/idt-format.js'); } catch (e) { IDT = null; }
        const RESPELL = await exec('baja/chem/respell-idt.js');

        const COMP = { A: 'T', T: 'A', C: 'G', G: 'C', N: 'N' };
        const rc = (seq) => { let o = ''; for (let i = seq.length - 1; i >= 0; i--) o += (COMP[seq[i]] || 'N'); return o; };

        // One sequence of bases or nothing. Internal whitespace means two sequences in one
        // field, which is a data error rather than a long oligo.
        const bases = (v) => {
            const up = ('' + (v || '')).toUpperCase().trim();
            if (!up || /\s/.test(up) || /[^ACGTU]/.test(up)) return '';
            return up.replace(/U/g, 'T');
        };

        // Respelling lives in baja/chem/respell-idt.js: the download hub's IDT order file
        // respells too, and the one that was not being looked at would have gone stale -- on
        // the export that becomes a purchase order.
        const respell = (code, seq) => RESPELL(code, seq);

        // The two the converter knows. Kept beside the check that uses them so the list and
        // the refusal cannot drift apart.
        const KNOWN_SUGAR = { moe: '2MOEr', d: '' };
        const codeFrom = (units) => {
            // IDT writes a modification as /5X/ at the 5' end, /3X/ at the 3' end and /iX/
            // in between, and plain DNA as a bare letter. The star between two units is the
            // phosphorothioate, exactly as the chain converter writes it.
            let out = '', bad = null;
            for (let i = 0; i < units.length; i++) {
                const u = units[i];
                const sugar = ('' + (u.sugar || 'd')).toLowerCase();
                if (!(sugar in KNOWN_SUGAR)) { bad = u.sugar_name || sugar; break; }
                if (u.five_methyl) { bad = '5-methyl ' + (u.sugar_name || sugar); break; }
                const mod = KNOWN_SUGAR[sugar];
                if (mod) {
                    const where = (i === 0) ? '5' : ((i === units.length - 1) ? '3' : 'i');
                    out += '/' + where + mod + u.base + '/';
                } else {
                    out += u.base;
                }
                if (i < units.length - 1 && u.ps_after) out += '*';
            }
            return bad ? { bad: bad } : { idt: out };
        };

        // ONE ROW, AND EVERYTHING NEEDED TO CHECK IT.
        //
        // The two-column file is what pastes into a vendor form; the CSV beside it is what
        // somebody reads before they send it. The target and the ordering strand are both in
        // it, so an order can be checked against the site it is aimed at without going back
        // to the canvas, and anywhere the two do not agree is said rather than implied.
        // ONE ROW. Everything needed to CHECK it, and nothing said ABOUT it.
        //
        // The row used to carry a notes column: the bases were respelled, the name came from
        // the id, the stored target disagrees with the track. A file that goes to a vendor is
        // read for its sequences, and a column of commentary beside them is noise in the one
        // place noise is expensive. The reasons a compound is NOT in the file are still given,
        // because that is the answer to "where is it", not a remark about a row that is there.
        const rowFor = (name, name_from, given, c, track, sq, synth, idt, source, respelled) => {
            return {
                name: name, idt: idt, source: source, sequence: synth, respelled: !!respelled,
                id: ('' + (c.id == null ? '' : c.id)).trim(),
                track: (track && track.name) || '',
                start: isFinite(+c.xi) ? Math.round(Math.min(+c.xi, +c.xf)) : '',
                end: isFinite(+c.xf) ? Math.round(Math.max(+c.xi, +c.xf)) : '',
                target: (sq && sq.target) || '',
                type: ('' + (c.type == null ? '' : c.type)).trim()
            };
        };

        for (let i = 0; i < list.length; i++) {
            const item = list[i];
            const paired = item && !item.name && !item.structure && (item.oligo || item.ref);
            const c = paired ? (item.oligo || item.ref) : item;
            const track = paired ? (item.track || null) : (O.track || null);
            if (!c) continue;

            // A SEQUENCE IS NOT A NAME. Compounds placed from a pasted two-column list take
            // the first column as their name, and that column is usually the TARGET -- so an
            // order form came out reading "TTCAGTTTATCACTCAGAAT <tab> /52MOErA/...", a target
            // sitting in the name column beside a code for its antisense, which reads as a
            // mismatch between the two. Where the name is bare bases, something that can be
            // traced back to a place on a track is used instead.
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

            // THE ORDERING STRAND FIRST. Without it there is nothing to spell, and the
            // chemistry on its own would be spelled from whatever the chain happened to
            // hold.
            let sq = null;
            try { sq = S.of(c, track); } catch (e) { sq = null; }
            const synth = bases(sq && sq.synthesis);
            if (!synth) {
                skipped.push({ name: name, why: (sq && sq.synthesis_problem)
                    || 'it has no synthesis sequence, and the bases of an order cannot be '
                    + 'taken from anything else' });
                continue;
            }

            const chain = '' + (c.structure || '');
            if (chain) {
                let idt = '', problems = [];
                // WHICH SPELLING THIS IS, decided before a converter is chosen rather than by
                // trying one and seeing what comes back. "[A]moe" puts the base in brackets
                // ahead of the sugar; "moe(A)sp" puts the sugar first. Each converter reads
                // one of them and returns nonsense or nothing for the other, so guessing from
                // a failure is how a MOE gapmer came back as bare DNA.
                const bracketSpelling = /\]\s*[A-Za-z]/.test(chain);
                if (!bracketSpelling && IDT && typeof IDT.formatStrict === 'function') {
                    try {
                        const made = IDT.formatStrict(chain);
                        idt = (made && made.idt) || '';
                        problems = (made && made.problems) || [];
                    } catch (e) { idt = ''; problems = ['the chain could not be read: ' + e]; }
                    // A PROBLEM IS A REFUSAL EVEN WHEN A CODE CAME BACK. formatStrict skips a
                    // residue it cannot read and carries on, so the code it returns for a
                    // chain with one unknown sugar is the right oligo MINUS that monomer:
                    // shorter, still well formed, and orderable.
                    if (!idt || problems.length) {
                        skipped.push({ name: name, why: problems.length
                            ? problems.join('; ')
                            : 'its chain could not be converted' });
                        continue;
                    }
                } else {
                    try { idt = await exec('baja/chem/structure/idt/convert-baja-to-idt.js', chain); }
                    catch (e) { idt = ''; }
                }
                // A CONVERSION THAT DROPPED THE CHEMISTRY IS WORSE THAN ONE THAT FAILED.
                //
                // The chain converter reads one spelling of a chain -- base in brackets,
                // sugar after it -- and anything written another way falls through its
                // "unknown sugar" branch, which emits the BARE BASE. A MOE gapmer then comes
                // back as eighteen letters of DNA: not an error, not an empty string, a
                // perfectly orderable wrong molecule. So a chain that names a modification
                // and converts to a code carrying none is treated as a failed conversion,
                // which is what it is.
                const chainHasMod = /\b(moe|cet|lna|ena|5Me)/i.test(chain);
                const codeHasMod = idt.indexOf('/') >= 0;
                if (idt && chainHasMod && !codeHasMod) {
                    skipped.push({ name: name, why: 'its chain names a modification that came '
                        + 'back as plain DNA, which would order as an unmodified oligo' });
                    continue;
                }
                if (idt) {
                    const made = respell(idt, synth);
                    if (made.idt) {
                        rows.push(rowFor(name, name_from, given, c, track, sq, synth,
                            made.idt, 'chain', made.idt !== idt));
                        continue;
                    }
                    // A LENGTH THAT DOES NOT MATCH IS TWO DIFFERENT MOLECULES. The chain says
                    // one length, the ordering strand another, and nothing here can say which
                    // of them the designer meant.
                    skipped.push({ name: name, why: made.bad
                        || ('its chain is ' + ((made.count != null) ? made.count : 'a different')
                            + ' position' + (made.count === 1 ? '' : 's') + ' long but its '
                            + 'synthesis sequence is ' + synth.length + ' bases, so the two '
                            + 'describe different molecules') });
                    continue;
                }
                skipped.push({ name: name, why: 'its chain could not be converted' });
                continue;
            }
            // The units, or the vendor notation they came from. A compound placed from a
            // quote keeps the notation rather than eighteen unit objects per compound in
            // every saved file, and it is re-read through the same parser that read it the
            // first time -- not a second reading of the same grammar.
            let units = (c.units && c.units.length) ? c.units : null;
            if (!units && c.notation) {
                try {
                    const again = await exec('baja/chem/oligo-notation.js', '' + c.notation,
                        { min_length: 1 });
                    if (again && again.ok && (again.oligos || []).length) {
                        units = again.oligos[0].units;
                    }
                } catch (e) { units = null; }
            }
            if (units && units.length) {
                const made = codeFrom(units);
                if (made.idt) {
                    const fixed = respell(made.idt, synth);
                    if (fixed.idt) {
                        rows.push(rowFor(name, name_from, given, c, track, sq, synth,
                            fixed.idt, 'chemistry', fixed.idt !== made.idt));
                        continue;
                    }
                    skipped.push({ name: name, why: fixed.bad
                        || ('its chemistry is ' + units.length + ' positions but its synthesis '
                            + 'sequence is ' + synth.length + ' bases, so the two describe '
                            + 'different molecules') });
                    continue;
                }
                skipped.push({ name: name, why: made.bad + ' has no IDT code here' });
                continue;
            }
            // NO CHEMISTRY AT ALL IS THE DANGEROUS CASE. A bare sequence would export as a
            // perfectly orderable unmodified DNA oligo, which for a gapmer is the wrong
            // molecule bought at the right price.
            skipped.push({ name: name, why: 'no chemistry recorded, and a bare sequence would '
                + 'order as unmodified DNA' });
        }

        const note = 'IDT codes, one compound per line, name and code separated by a tab. '
            + 'The bases are each compound’s synthesis sequence and the modifications are its '
            + 'own chemistry. '
            + 'Modifications are written /5X/, /iX/ and /3X/ by position and a star is a '
            + 'phosphorothioate, as the editor’s own chain converter writes them. '
            + (skipped.length
                ? (skipped.length + ' compound' + (skipped.length === 1 ? ' is' : 's are')
                    + ' NOT in the file: a code that leaves a modification out is a valid '
                    + 'order for an unmodified oligo, and it would be synthesised and shipped '
                    + 'before anyone noticed. They are listed so they can be sorted out rather '
                    + 'than ordered by mistake.')
                : 'Every compound is in the file.');

        // THE CSV. Column titles, because a file of bare columns is read wrongly once and
        // then trusted. Excel turns a bare sequence into something else if it can, so every
        // field is quoted.
        const COLUMNS = ['name', 'idt_code', 'synthesis_sequence', 'target_sequence', 'type',
            'track', 'start', 'end', 'compound_id', 'code_from', 'not_exported'];
        const cell = (v) => '"' + ('' + (v == null ? '' : v)).replace(/"/g, '""') + '"';
        const csvRows = rows.map((r) => [r.name, r.idt, r.sequence, r.target, r.type, r.track,
            r.start, r.end, r.id, r.source, ''].map(cell).join(','));
        // The refusals go in the same file rather than a second one: a compound that is NOT
        // being ordered is the thing most worth seeing next to the ones that are. That last
        // column is empty on every row that IS in the file.
        const csvSkipped = skipped.map((x) => [x.name, '', '', '', '', '', '', '', '', '',
            x.why].map(cell).join(','));

        return { ok: rows.length > 0 || skipped.length > 0, rows: rows, skipped: skipped,
            columns: COLUMNS,
            csv: [COLUMNS.map(cell).join(',')].concat(csvRows, csvSkipped).join('\n'),
            text: rows.map((r) => r.name + '\t' + r.idt).join('\n'), note: note };
    })();
}
