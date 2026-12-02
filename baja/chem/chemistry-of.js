function () {

    // WHAT A COMPOUND IS MADE OF, READ OFF ITS HELM.
    //
    //   const C = await exec('baja/chem/chemistry-of.js');
    //   const c = C.of(oligo);
    //   c.residues   [{ sugar, base, linkage }] in synthesis order, 5' to 3'
    //   c.sugars     { "2'-MOE": 5, DNA: 10, ... } and c.sugarClasses, the set of them
    //   c.ps / c.po  linkage counts, and c.psFraction
    //   c.gap        { start, end, length } of the central DNA gap, or null
    //   c.wings      { left, right, chemistry } around it
    //   c.scaffold   dna | rna | mixed | morpholino | pna
    //   c.charge     negative | neutral | mixed
    //   c.bases      { "5-methyl-C": 3, ... } the modified nucleobases
    //   c.problems   what could not be read, named rather than guessed
    //
    // ONE READER, BECAUSE THE VOCABULARY IS ALREADY IN FOUR PLACES. chem-part-press.js,
    // pick-chem-part.js, rejoin-fragments.js and idt-format.js each carry their own map of
    // sugar token to pretty name, and they do not agree: one knows 'ena', another does not,
    // and idt-format refuses what it has no code for while the others fall back to the token.
    // Anything that FILTERS on chemistry has to read it the same way the canvas draws it and
    // the exports order it, or a compound is one chemistry on screen and another in the filter.
    //
    // WHAT IT WILL NOT DO IS GUESS. A sugar token outside the table is reported in `problems`
    // and counted under its own raw name, never folded into DNA. These are molecules that get
    // ordered: a 2'-F read as DNA is a different drug.
    return (async () => {

        // The union of what the four existing maps know, which is why ena and pmo are here
        // even though idt-format has no code for them: this says what a compound IS, and
        // whether it can be ORDERED is a separate question with its own answer.
        const SUGAR = {
            d: 'DNA', dna: 'DNA',
            r: 'RNA', rna: 'RNA',
            m: "2'-OMe", ome: "2'-OMe", '2ome': "2'-OMe",
            moe: "2'-MOE", mo: "2'-MOE", '2moe': "2'-MOE",
            f: "2'-F", fl2r: "2'-F", fana: "2'-F", '2f': "2'-F",
            lna: 'LNA', bna: 'LNA',
            cet: 'cEt',
            ena: 'ENA',
            gna: 'GNA',
            pmo: 'PMO', morpholino: 'PMO',
            pna: 'PNA',
            unlocked: 'UNA', una: 'UNA'
        };
        // The linkage between one residue and the next. sp is the phosphorothioate that every
        // antisense oligonucleotide leans on for nuclease resistance; p is the phosphodiester
        // it replaces.
        const LINK = { p: 'PO', sp: 'PS', ps: 'PS', po: 'PO', pmo: 'PMO', pn: 'PMO' };
        // A nucleobase that is not one of the four. 5-methyl-C is the common one in a gapmer:
        // it lifts the Tm and lowers the CpG immune signal, which is why a gapmer written with
        // CpG often carries it.
        const BASE = {
            '5mec': '5-methyl-C', '5mc': '5-methyl-C', me5c: '5-methyl-C', '5meC': '5-methyl-C',
            psu: 'pseudouridine', 'ψ': 'pseudouridine', m1psu: 'N1-methyl-pseudouridine',
            i: 'inosine', hx: 'inosine'
        };

        const norm = (t) => ('' + (t || '')).trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/'/g, '');

        // ---- READING THE CHAIN -------------------------------------------------------------
        //
        // A residue is sugar(base) with an optional linkage after it, and both the sugar and
        // the linkage may be bracketed: [moe](A)[sp] and moe(A)p are the same thing written
        // two ways, and both are in the files. Taken apart with one pass over the chain rather
        // than a regex per shape, so a form nobody anticipated is reported instead of skipped.
        const parseChain = (helm) => {
            const out = { residues: [], problems: [] };
            let body = '' + (helm || '');
            // RNA1{...}$$$$ -- take what is inside the first chain. A duplex has two and they
            // are read separately by the caller, because they are two molecules.
            const open = body.indexOf('{');
            if (open >= 0) {
                const close = body.indexOf('}', open);
                body = (close > open) ? body.slice(open + 1, close) : body.slice(open + 1);
            }
            if (!body.trim()) return out;
            for (const unitRaw of body.split('.')) {
                const unit = unitRaw.trim();
                if (!unit) continue;
                const m = unit.match(/^(\[[^\]]+\]|[A-Za-z0-9']+)\(([^)]*)\)(.*)$/);
                if (!m) {
                    out.problems.push('could not read the residue ' + JSON.stringify(unit.slice(0, 24)));
                    continue;
                }
                const sugarTok = norm(m[1]);
                const baseTok = ('' + m[2]).trim();
                const linkTok = norm(m[3]);
                const sugar = SUGAR[sugarTok] || null;
                if (!sugar) out.problems.push('unknown sugar ' + JSON.stringify(sugarTok));
                out.residues.push({
                    sugar: sugar || sugarTok,
                    known: !!sugar,
                    base: baseTok.toUpperCase(),
                    baseMod: BASE[norm(baseTok)] || null,
                    linkage: linkTok ? (LINK[linkTok] || linkTok) : '',
                    linkageKnown: !linkTok || !!LINK[linkTok]
                });
            }
            return out;
        };

        // ---- THE GAP ------------------------------------------------------------------------
        //
        // A gapmer is modified wings around a central DNA gap, and the gap is what recruits
        // RNase H: without it the oligo is a steric blocker whatever else it carries. So the
        // gap is MEASURED from the chain -- the longest unbroken run of DNA with a different
        // chemistry on both sides -- rather than taken from a template name that may have been
        // edited since.
        const gapOf = (residues) => {
            const isDna = (r) => r && r.sugar === 'DNA';
            let best = null, i = 0;
            while (i < residues.length) {
                if (!isDna(residues[i])) { i++; continue; }
                let j = i;
                while (j + 1 < residues.length && isDna(residues[j + 1])) j++;
                const flankedLeft = i > 0 && !isDna(residues[i - 1]);
                const flankedRight = j < residues.length - 1 && !isDna(residues[j + 1]);
                if (flankedLeft && flankedRight && (!best || (j - i) > (best.end - best.start))) {
                    best = { start: i, end: j, length: (j - i) + 1 };
                }
                i = j + 1;
            }
            return best;
        };

        const of = (o) => {
            const helm = (o && (o.structure || o.helm)) || '';
            const parsed = parseChain(helm);
            const res = parsed.residues;
            const out = {
                residues: res, length: res.length,
                sugars: {}, sugarClasses: [], bases: {},
                ps: 0, po: 0, psFraction: null,
                gap: null, wings: null, scaffold: null, charge: null,
                problems: parsed.problems.slice(),
                read: res.length > 0
            };
            if (!res.length) {
                if (helm) out.problems.push('its chemistry string holds no residues this can read');
                else out.problems.push('it carries no chemistry string');
                return out;
            }
            for (const r of res) {
                out.sugars[r.sugar] = (out.sugars[r.sugar] || 0) + 1;
                if (r.baseMod) out.bases[r.baseMod] = (out.bases[r.baseMod] || 0) + 1;
                if (r.linkage === 'PS') out.ps++;
                else if (r.linkage === 'PO') out.po++;
            }
            out.sugarClasses = Object.keys(out.sugars);
            // Over the linkages there ARE, which is one fewer than the residues: the last
            // residue's linkage is a linkage to nothing. Counting it against the residue count
            // reports a fully thioated 20mer as 95% PS.
            const links = out.ps + out.po;
            out.psFraction = links ? (out.ps / links) : null;

            const gap = gapOf(res);
            if (gap) {
                const wingChem = {};
                for (let i = 0; i < res.length; i++) {
                    if (i >= gap.start && i <= gap.end) continue;
                    wingChem[res[i].sugar] = (wingChem[res[i].sugar] || 0) + 1;
                }
                out.gap = gap;
                out.wings = { left: gap.start, right: res.length - 1 - gap.end, chemistry: Object.keys(wingChem) };
            }

            // The scaffold, which is what decides whether the backbone is charged at all. A
            // morpholino carries a phosphorodiamidate backbone and is NEUTRAL, which is the
            // whole of its pharmacology: low protein binding, poor uptake, very high nuclease
            // resistance.
            const cls = out.sugarClasses;
            if (cls.length === 1 && (cls[0] === 'PMO' || cls[0] === 'PNA')) out.scaffold = cls[0].toLowerCase();
            else if (cls.length === 1) out.scaffold = (cls[0] === 'DNA') ? 'dna' : (cls[0] === 'RNA' ? 'rna' : 'mixed');
            else out.scaffold = 'mixed';
            if (out.scaffold === 'pmo' || out.scaffold === 'pna') out.charge = 'neutral';
            else if (out.ps && out.po) out.charge = 'mixed';
            else out.charge = 'negative';
            return out;
        };

        return { of: of, SUGAR: SUGAR, LINK: LINK, BASE: BASE, parseChain: parseChain, gapOf: gapOf };
    })();
}
