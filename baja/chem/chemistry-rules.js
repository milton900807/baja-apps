function () {

    // THE DESIGN RULES, EACH WITH THE REASON IT EXISTS.
    //
    //   const R = await exec('baja/chem/chemistry-rules.js');
    //   R.RULES          every rule: key, label, modality, why, source
    //   R.check(o, chem) which ones this compound passes, breaks, or cannot be judged on
    //
    // TAKEN FROM THE CHEMISTRY OF RNA THERAPEUTICS, not invented here. Every rule carries the
    // chapter it comes from, so a compound dropped by one can be argued with: the number is
    // somebody's published position and the citation is where to go and read it. A filter that
    // says only "fails chemistry" is a filter nobody can check.
    //
    // WHY A REASON IS PART OF THE RULE AND NOT A COMMENT. These rules REMOVE compounds from a
    // design. A person looking at forty candidates that became twelve needs to know which rule
    // did it and why that rule is there, and if the answer lives in a comment in this file they
    // will never see it. So the reason travels with the verdict all the way to the screen.
    //
    // A RULE THAT CANNOT BE JUDGED IS NOT A RULE THAT PASSED. A compound with no chemistry
    // string has no gap and no backbone to check, and reporting that as compliant is the
    // failure this codebase keeps finding: a clean answer derived from missing input. Those
    // come back 'unknown', and the panel counts them separately.
    return (async () => {
        const CHEM = await exec('baja/chem/chemistry-of.js');

        const seqOf = (o) => ('' + ((o && (o.synthesisSequence || o.antisense || o.guide || o.sequence)) || ''))
            .toUpperCase().replace(/U/g, 'T').replace(/[^ACGTN]/g, '');
        const gcOf = (s) => { if (!s.length) return null; let n = 0; for (const b of s) if (b === 'G' || b === 'C') n++; return 100 * n / s.length; };
        // THE COMPOUND'S OWN Tm, OR NO ANSWER.
        //
        // The obvious fallback is the nearest-neighbour rule of thumb, and it is wrong here.
        // That formula describes an UNMODIFIED duplex, and the 55 to 65 range is written about
        // oligos whose whole point is modified wings: 2'-MOE, LNA and constrained ethyl are
        // used precisely because they raise binding affinity. Estimating a MOE gapmer as
        // unmodified under-reports its Tm by many degrees and fails perfectly good compounds
        // for being too cold -- a verdict computed from a number that was never about this
        // molecule.
        //
        // So the rule is judged only where the designer has computed a Tm WITH the chemistry.
        // Everything else comes back unknown, and the panel counts it as not judged rather
        // than as passed. An estimate is offered separately, for a reader, and never decides.
        const tmOf = (o) => {
            const t = +(o && (o.tm != null ? o.tm : o.Tm));
            return (isFinite(t) && t) ? t : null;
        };
        const tmEstimate = (s) => {
            if (!s || s.length < 8) return null;
            let gc = 0; for (const b of s) if (b === 'G' || b === 'C') gc++;
            return 64.9 + 41 * (gc - 16.4) / s.length;
        };
        const longestRun = (s, base) => {
            let best = 0, run = 0;
            for (const b of s) { if (b === base) { run++; if (run > best) best = run; } else run = 0; }
            return best;
        };
        const COMPL = { A: 'T', T: 'A', C: 'G', G: 'C', N: 'N' };
        const rc = (s) => s.split('').reverse().map((b) => COMPL[b] || 'N').join('');
        // SELF-COMPLEMENTARY ENOUGH TO FOLD, which is what the rule is about: an oligo that
        // pairs with itself is not available to pair with the target. The longest stretch that
        // appears in the strand AND in its own reverse complement.
        const selfComp = (s) => {
            let best = 0;
            const r = rc(s);
            for (let len = Math.min(10, s.length); len >= 4; len--) {
                for (let i = 0; i + len <= s.length; i++) {
                    if (r.indexOf(s.slice(i, i + len)) >= 0) { best = len; break; }
                }
                if (best) break;
            }
            return best;
        };

        // modality: which compounds a rule applies to. 'any' is every oligo; the others are
        // checked only against a compound of that kind, because the numbers differ -- a gapmer
        // wants 40-60% GC and an siRNA 30-50%, and applying one to the other would fail
        // perfectly good compounds for breaking a rule written about something else.
        const RULES = [
            {
                key: 'gapmer_length', label: 'Gapmer 16 to 20 nt', modality: 'gapmer',
                why: 'A gapmer is typically 16 to 20 nucleotides. Shorter loses affinity for the '
                    + 'target; longer adds off-target surface without adding potency.',
                source: 'Gapmer (RNase-H) ASOs',
                test: (o, c, s) => range(s.length || c.length, 16, 20)
            },
            {
                key: 'dna_gap_8_to_10', label: 'DNA gap of 8 to 10', modality: 'gapmer',
                why: 'The central DNA gap is what forms the RNA-DNA hybrid that recruits RNase H. '
                    + 'A gap of 8 to 10 nucleotides supports cleavage; without a gap the oligo is a '
                    + 'steric blocker whatever else it carries.',
                source: 'Gapmer (RNase-H) ASOs',
                test: (o, c) => c.gap ? range(c.gap.length, 8, 10) : (c.read ? false : null)
            },
            {
                key: 'mostly_ps', label: 'Predominantly phosphorothioate', modality: 'gapmer',
                why: 'Phosphodiester linkages are highly susceptible to nuclease degradation, so an '
                    + 'antisense oligonucleotide uses a predominantly phosphorothioate backbone to '
                    + 'improve nuclease resistance and reduce renal clearance through increased '
                    + 'plasma protein binding. Limited phosphodiester can fine-tune those properties '
                    + 'without compromising activity.',
                source: 'Systemic dosing; Gapmer (RNase-H) ASOs',
                test: (o, c) => (c.psFraction == null) ? null : (c.psFraction >= 0.5)
            },
            {
                key: 'gapmer_gc_40_60', label: 'GC 40 to 60 percent', modality: 'gapmer',
                why: 'Effective gapmer design maintains 40 to 60 percent GC content.',
                source: 'Gapmer (RNase-H) ASOs',
                test: (o, c, s) => range(gcOf(s), 40, 60)
            },
            {
                key: 'gapmer_tm_55_65', label: 'Tm 55 to 65 C', modality: 'gapmer',
                why: 'An appropriate melting temperature of 55 to 65 C. Too low will not hold the '
                    + 'target; too high binds mismatched sites as readily as the right one. Judged '
                    + 'only where a Tm has been computed with the chemistry, because the modified '
                    + 'wings are what raise it and an unmodified estimate would fail good compounds.',
                source: 'Gapmer (RNase-H) ASOs',
                test: (o) => range(tmOf(o), 55, 65)
            },
            {
                key: 'no_cpg', label: 'No CpG motif', modality: 'any',
                why: 'CpG motifs are immune-stimulatory. Sequences should avoid them to reduce '
                    + 'unwanted cellular responses, which is also why a gapmer carrying one is often '
                    + 'written with 5-methyl-C.',
                source: 'Gapmer (RNase-H) ASOs; Off-target and toxicity considerations',
                test: (o, c, s) => s.length ? (s.indexOf('CG') < 0) : null
            },
            {
                key: 'no_long_g_run', label: 'No run of four or more G', modality: 'any',
                why: 'Four or more guanines in a row stack into a G-quadruplex in the oligo itself, '
                    + 'which is a synthesis problem and a toxicity one. Long G runs are avoided.',
                source: 'Gapmer (RNase-H) ASOs; Nucleotide preferences',
                test: (o, c, s) => s.length ? (longestRun(s, 'G') < 4) : null
            },
            {
                key: 'no_self_complementarity', label: 'Not self-complementary', modality: 'any',
                why: 'A palindrome or a self-complementary stretch lets the oligo fold onto itself '
                    + 'or onto another copy, and a strand paired with itself is not available to pair '
                    + 'with the target.',
                source: 'Gapmer (RNase-H) ASOs',
                test: (o, c, s) => s.length ? (selfComp(s) < 6) : null
            },
            {
                key: 'sirna_21_23', label: 'siRNA 21 to 23 nt', modality: 'sirna',
                why: 'The typical siRNA is a 21 to 23 nucleotide duplex, which mimics the natural '
                    + 'products of Dicer processing and maximises compatibility with the RNAi '
                    + 'machinery.',
                source: 'siRNA',
                test: (o, c, s) => range(s.length || c.length, 21, 23)
            },
            {
                key: 'sirna_gc_30_50', label: 'siRNA GC 30 to 50 percent', modality: 'sirna',
                why: 'A moderate 30 to 50 percent GC gives the best balance between stability and '
                    + 'function. Excessively high GC hinders unwinding by RISC; very low GC weakens '
                    + 'target binding.',
                source: 'GC content',
                test: (o, c, s) => range(gcOf(s), 30, 50)
            },
            {
                key: 'guide_starts_au', label: 'A or U at guide position 1', modality: 'sirna',
                why: 'A or U at position 1 of the antisense strand lowers the thermodynamic stability '
                    + 'of its 5 prime end, which is what directs RISC to load the guide rather than '
                    + 'the passenger.',
                source: 'Strand selection and thermodynamic asymmetry; Nucleotide preferences',
                test: (o, c, s) => s.length ? (s[0] === 'A' || s[0] === 'T') : null
            },
            {
                key: 'seed_no_gc_stretch', label: 'No GC stretch in the seed', modality: 'sirna',
                why: 'The seed, positions 2 to 8, largely determines binding specificity and is the '
                    + 'main source of off-target effects. It should prefer A and U and avoid long GC '
                    + 'stretches.',
                source: 'Seed region',
                test: (o, c, s) => {
                    if (s.length < 8) return null;
                    const seed = s.slice(1, 8);
                    return longestRun(seed, 'G') < 4 && longestRun(seed, 'C') < 4;
                }
            },
            {
                key: 'steric_fully_modified', label: 'Steric blocker fully modified', modality: 'steric',
                why: 'A steric-blocking oligo does not rely on RNase H, so it uses a fully modified '
                    + 'chemistry throughout. A DNA gap in one would recruit RNase H and cleave the '
                    + 'transcript it was meant to block.',
                source: 'Steric-blocking single-stranded ASOs',
                test: (o, c) => c.read ? !c.gap : null
            }
        ];

        function range(v, lo, hi) {
            if (v == null || !isFinite(v)) return null;
            return v >= lo && v <= hi;
        }

        // Which kind of compound this is, in the terms the rules are written in. Read off the
        // compound's own type first and from the chemistry only as a fallback, because a
        // designer who named it is the better authority on what it is.
        const modalityOf = (o, c) => {
            const t = ('' + ((o && o.type) || '')).toLowerCase();
            if (/sirna|si-rna|duplex|rnai|shrna|mirna/.test(t)) return 'sirna';
            if (o && (o.sense || o.passenger)) return 'sirna';
            if (/steric|splice|ssaso|pmo|morpholino/.test(t)) return 'steric';
            if (/gapmer|aso/.test(t)) return (c && c.read && !c.gap) ? 'steric' : 'gapmer';
            if (c && c.read) return c.gap ? 'gapmer' : 'steric';
            return 'gapmer';
        };

        const check = (o, chem) => {
            const c = chem || CHEM.of(o);
            const s = seqOf(o);
            const mod = modalityOf(o, c);
            const out = { modality: mod, passed: [], broken: [], unknown: [], chemistry: c };
            for (const r of RULES) {
                if (r.modality !== 'any' && r.modality !== mod) continue;
                let v = null;
                try { v = r.test(o, c, s); } catch (e) { v = null; }
                if (v === true) out.passed.push(r.key);
                else if (v === false) out.broken.push(r.key);
                else out.unknown.push(r.key);
            }
            return out;
        };

        const byKey = (k) => RULES.find((r) => r.key === k) || null;

        return { RULES: RULES, check: check, byKey: byKey, modalityOf: modalityOf,
            gcOf: gcOf, tmOf: tmOf, tmEstimate: tmEstimate, longestRun: longestRun,
            selfComp: selfComp, seqOf: seqOf };
    })();
}
