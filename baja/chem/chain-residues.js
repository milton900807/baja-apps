function (compound, opts) {

    // A COMPOUND'S RESIDUES, ONE AT A TIME.
    //
    //   const R = await exec('baja/chem/chain-residues.js', oligo, {});
    //   R.units      [{ base, sugar, sugar_name, five_methyl, ps_after }]
    //   R.problems   what could not be read; EMPTY means every residue was understood
    //   R.source     'chain' | 'units' | 'notation'
    //
    // The unit shape is the one baja/chem/oligo-notation.js produces when it reads a vendor
    // quote, so a compound that came in as notation and a compound that was designed in the
    // editor describe themselves the same way and anything that writes an order can be
    // written once.
    //
    // A SUGAR THAT IS NOT IN THE TABLE IS A PROBLEM, NEVER A BARE LETTER. Falling through to
    // the plain base is how a 2'-OMe A and a 2'-F G both became "A" and "G": an siRNA that
    // came out as an unmodified oligo, in a file that looked complete. Whatever reads this
    // is usually about to put it on an order, so silence is the one thing it cannot do.
    //
    // Three spellings exist and all three are read here:
    //
    //   moe(A)sp.d(5meC)p     what generateCompound writes, wrapped as RNA1{...}$$$$
    //   [moe](A)[sp]          the same thing with the monomer names bracketed, which is what
    //                         the saved files on the server actually hold
    //   [A]moe.sp.[5meC]d     the older spelling, base in brackets ahead of the sugar
    //   units / notation      what a pasted quote carries
    //
    // THE BRACKETED LINKAGE IS THE ONE THAT MATTERED. A linkage written "[sp]" rather than
    // "sp" was read as no linkage at all, so a fully phosphorothioated gapmer came back with
    // twenty phosphodiester bonds: an oligo that would be made, shipped, and degraded in
    // serum before it reached anything.
    //
    // Resolves { ok, units, problems, source }

    return (async () => {
        const O = opts || {};
        const c = compound || {};

        // The sugars, and what each is called in prose. Nothing outside this is guessed.
        const SUGAR = {
            d: 'DNA', r: 'RNA', m: "2'-OMe", moe: "2'-O-MOE", lna: 'LNA', cet: 'cEt',
            ena: 'ENA', fl2r: "2'-F", f: "2'-F"
        };
        const FIVE_ME = /^(5me|5m|me)/i;

        const readChain = (text) => {
            const units = [], problems = [], seen = {};
            const say = (m) => { if (!seen[m]) { seen[m] = 1; problems.push(m); } };

            // THE HELM ENVELOPE COMES OFF FIRST. Splitting the whole string on '.' makes the
            // first token "RNA1{moe(A)sp", which matches no residue at all.
            const chains = [];
            const re = /([A-Za-z0-9_]+)\s*\{([^}]*)\}/g;
            let m;
            while ((m = re.exec(text)) !== null) { if (('' + m[2]).trim()) chains.push(m[2]); }
            if (!chains.length) chains.push(('' + text).split('$')[0]);
            if (chains.length > 1) {
                // A duplex is two orders, not one, and this reads one strand. Saying so beats
                // returning the first strand as though it were the compound.
                say('it has ' + chains.length + ' chains, and each strand is ordered separately');
                return { units: [], problems: problems };
            }

            const toks = ('' + chains[0]).split('.').map((x) => x.trim()).filter((x) => x.length);
            for (let i = 0; i < toks.length; i++) {
                const t = toks[i];
                // A linkage token between residues attaches to the residue before it, whether
                // it is written bare or bracketed.
                if (/^\[?(sp|p)\]?$/.test(t)) {
                    if (units.length && /sp/.test(t)) units[units.length - 1].ps_after = true;
                    continue;
                }
                let sugar = '', raw = '';
                // sugar-first: moe(A)sp, d(5meC)p, [fl2r](G)
                let mm = t.match(/^\[?([A-Za-z0-9']+)\]?\s*\(([^)]*)\)/);
                if (mm) { sugar = mm[1]; raw = mm[2]; }
                else {
                    // base-first: [A]moe, [5meC]d
                    mm = t.match(/^\[([^\]]*)\]\s*([A-Za-z0-9']*)$/);
                    if (mm) { raw = mm[1]; sugar = mm[2] || 'd'; }
                }
                if (!mm) { say('cannot read the residue "' + t + '"'); continue; }

                const key = ('' + sugar).toLowerCase();
                if (!(key in SUGAR)) { say('no chemistry is defined for the sugar "' + sugar + '"'); continue; }

                const fiveMe = FIVE_ME.test(raw);
                const base = ('' + raw).replace(FIVE_ME, '').toUpperCase();
                if (!/^[ACGTUN]$/.test(base)) { say('cannot read the base in "' + t + '"'); continue; }

                units.push({ base: base, sugar: key, sugar_name: SUGAR[key],
                    five_methyl: fiveMe, ps_after: false });
                // The linkage written ON this residue, as these templates do -- "moe(A)sp"
                // and "[moe](A)[sp]" are the same bond.
                if (/\)\s*\[?sp\]?$/.test(t)) units[units.length - 1].ps_after = true;
            }
            // The last residue's linkage is a linkage to nothing.
            if (units.length) units[units.length - 1].ps_after = false;
            return { units: units, problems: problems };
        };

        const chain = '' + (c.structure || c.helm || '');
        if (chain.trim()) {
            const r = readChain(chain);
            if (r.units.length && !r.problems.length) {
                return { ok: true, units: r.units, problems: [], source: 'chain' };
            }
            if (r.problems.length) {
                return { ok: false, units: r.units, problems: r.problems, source: 'chain' };
            }
        }

        // What a pasted quote carries, in this same shape already.
        if (c.units && c.units.length) {
            return { ok: true, units: c.units, problems: [], source: 'units' };
        }
        if (c.notation) {
            try {
                const again = await exec('baja/chem/oligo-notation.js', '' + c.notation,
                    { min_length: 1 });
                if (again && again.ok && (again.oligos || []).length) {
                    return { ok: true, units: again.oligos[0].units, problems: [],
                        source: 'notation' };
                }
            } catch (e) { }
        }

        return { ok: false, units: [], source: '',
            problems: ['it has no chemistry recorded, and a bare sequence is not one'] };
    })();
}
