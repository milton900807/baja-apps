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
    // ONE CONVERTER, THE ONE ALREADY HERE. baja/chem/structure/idt/convert-baja-to-idt.js
    // turns a compound's own chain into IDT codes and is what the rest of the application
    // uses; a second mapping written here would be a second opinion on what /i2MOErA/ means.
    // It is used whenever a compound carries a structure.
    //
    // WITHOUT A STRUCTURE, THE PARSED CHEMISTRY IS USED -- and only as far as that same
    // converter goes. Compounds read from a synthesis quote carry their chemistry unit by
    // unit but no chain, so the units are turned into codes HERE, using only the two
    // chemistries the converter itself knows: 2'-O-MOE and DNA. Anything else -- cEt, LNA, a
    // 5-methyl cytosine -- is named as unrepresented rather than guessed at, because a
    // plausible-looking code for the wrong monomer is the failure this file exists to avoid.
    //
    // Resolves { ok, rows: [{ name, idt, source }], skipped: [{ name, why }], note }

    return (async () => {
        const O = opts || {};
        const list = (compounds || []).filter(Boolean);
        if (!list.length) return { ok: false, reason: 'There are no compounds to export.', rows: [] };

        const rows = [], skipped = [];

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

        for (let i = 0; i < list.length; i++) {
            const c = list[i];
            const name = ('' + (c.name || c.id || ('compound ' + (i + 1)))).trim();
            const chain = '' + (c.structure || '');
            if (chain) {
                let idt = '';
                try { idt = await exec('baja/chem/structure/idt/convert-baja-to-idt.js', chain); }
                catch (e) { idt = ''; }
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
                if (idt) { rows.push({ name: name, idt: idt, source: 'chain' }); continue; }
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
                if (made.idt) { rows.push({ name: name, idt: made.idt, source: 'chemistry' }); continue; }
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
            + 'Modifications are written /5X/, /iX/ and /3X/ by position and a star is a '
            + 'phosphorothioate, as the editor’s own chain converter writes them. '
            + (skipped.length
                ? (skipped.length + ' compound' + (skipped.length === 1 ? ' is' : 's are')
                    + ' NOT in the file: a code that leaves a modification out is a valid '
                    + 'order for an unmodified oligo, and it would be synthesised and shipped '
                    + 'before anyone noticed. They are listed so they can be sorted out rather '
                    + 'than ordered by mistake.')
                : 'Every compound is in the file.');

        return { ok: rows.length > 0 || skipped.length > 0, rows: rows, skipped: skipped,
            text: rows.map((r) => r.name + '\t' + r.idt).join('\n'), note: note };
    })();
}
