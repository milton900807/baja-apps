function () {
    // WHAT A COMPOUND FILTER MEANS, in one place.
    //
    //   const F = await exec('baja/bio/compound-filter.js');
    //   const hits = F.match(list, spec);     // list: [{o, t}], spec: see below
    //
    // Two things ask this question -- the Select by criteria dialog, where a person sets the
    // fields, and the AI filter, where a model fills the same fields from a sentence -- and
    // they have to agree exactly. A model that says "17 compounds are self-complementary" and
    // a dialog that then selects 19 of them is worse than either on its own, because the
    // disagreement is invisible: both look right.
    //
    // So the spec is the contract between them, and this is the only code that reads it.
    //
    //   band          ''|'red'|'amber'|'notred'|'green'
    //   faults        subset of the keys in FAULTS; a compound matches if it carries ANY
    //   score_min/max, gc_min/max, tm_min/max, len_min/max    numbers or null
    //   modality      ''|'gapmer'|'steric'|'sirna'
    //   allele_only   bool
    //   name_contains string
    //   motif         a sequence to find in the STRAND THAT GETS MADE (synthesisSequence),
    //                 not in the target: GGGG is a G-quadruplex in the oligo itself
    //   offtarget_min/max              off-target SITES, numbers or null
    //   offtarget_genes_min/max        distinct off-target GENES, numbers or null
    //   screened      true to keep only compounds the off-target screen has been run on,
    //                 false to keep only the ones it has not
    //
    // Everything reads a field the DESIGNER wrote on the compound, or the colour the renderer
    // gave it. Nothing is re-derived: a copy of "red means score under 10" here would be a
    // second answer to a question scoreToColor already answers, free to drift when the scale
    // moves.

    // The scorer's own words, keyed so a spec can name one. The patterns match the notes the
    // python designers write, which are also what track-design-menu.js builds the red label
    // from -- so a tick here and the text on the canvas mean the same thing.
    // Wrapped as an async body because the chemistry readers below are exec-loaded, and
    // every caller already awaits this module.
    return (async () => {
    // ---- CHEMISTRY ---------------------------------------------------------------------
    //
    // Read off the HELM by one module, the same one the panel and the rule checks use, so a
    // compound is not one chemistry in the filter and another on the canvas. Both are optional:
    // a filter that cannot read chemistry still filters on everything else rather than failing.
    let CHEM = null, RULES = null;
    try { CHEM = await exec('baja/chem/chemistry-of.js'); } catch (e) { CHEM = null; }
    try { RULES = await exec('baja/chem/chemistry-rules.js'); } catch (e) { RULES = null; }
    // Cached per compound, because a filter runs over every compound on every keystroke of a
    // panel and parsing a HELM is not free. Keyed on the chemistry string itself, so a compound
    // whose chemistry was respelled is read again.
    const __chemCache = new WeakMap();
    const chemOf = (o) => {
        if (!CHEM || !o) return null;
        const key = '' + ((o.structure || o.helm) || '');
        const hit = __chemCache.get(o);
        if (hit && hit.key === key) return hit.c;
        const c = CHEM.of(o);
        __chemCache.set(o, { key: key, c: c });
        return c;
    };
    const rulesOf = (o) => (RULES ? RULES.check(o, chemOf(o)) : null);
    // A rule named in a filter description, in the words the rule gives itself rather than by
    // its key: "breaking GC 40 to 60 percent" reads as a sentence, "breaking gapmer_gc_40_60"
    // reads as a leaked identifier.
    const ruleLabel = (k) => {
        try {
            const r = RULES && RULES.byKey(k);
            return r ? ('\u201c' + r.label + '\u201d') : ('' + k);
        } catch (e) { return '' + k; }
    };
    // A NAMED SUGAR, MATCHED THE WAY SOMEBODY WRITES IT. "MOE", "2'-MOE", "2-MOE" and "moe"
    // are one chemistry, and so are "2'-F", "2F" and "fl2r" -- the last being the token the
    // HELM itself uses. Stripping the punctuation is not enough on its own: it makes "2moe"
    // of one and "moe" of the other, which do not match. So a name is resolved through the
    // SAME token table the reader uses, in both directions, and only then compared.
    const __chemKey = (x) => ('' + (x || '')).toLowerCase().replace(/[^a-z0-9]/g, '');
    const __prettyOf = (name) => {
        if (!CHEM) return __chemKey(name);
        const raw = ('' + (name || '')).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
        // The token form: moe, fl2r, lna, d, m.
        for (const tok of Object.keys(CHEM.SUGAR)) {
            if (__chemKey(tok) === raw) return __chemKey(CHEM.SUGAR[tok]);
        }
        // The written form: 2'-MOE, 2'-F, LNA. Compared against what the reader reports.
        for (const tok of Object.keys(CHEM.SUGAR)) {
            if (__chemKey(CHEM.SUGAR[tok]) === raw) return raw;
        }
        return raw;
    };
    const sameChem = (a, b) => __prettyOf(a) === __prettyOf(b);

    const FAULTS = [
        { key: 'gc', label: 'GC out of range', re: /GC outside preferred range/i },
        { key: 'tm', label: 'Tm out of range', re: /Tm outside preferred range/i },
        { key: 'cpg', label: 'CpG motif', re: /Contains CpG motif/i },
        { key: 'grun', label: 'Long G run', re: /Long G run detected/i },
        { key: 'pal', label: 'Palindromic (whole-strand dimer)', re: /Palindrome/i },
        { key: 'selfc', label: 'Self-complementary (hairpin or dimer)', re: /Self-complementary stretch detected/i },
        { key: 'rep', label: 'Repetitive', re: /Repetitive sequence/i }
    ];

    const MODALITIES = [
        { key: '', label: 'Any modality' },
        { key: 'gapmer', label: 'Gapmer' },
        { key: 'steric', label: 'Steric-blocking' },
        { key: 'sirna', label: 'siRNA' }
    ];

    const modalityOf = (o) => {
        const d = ('' + ((o && (o.designType || o.type)) || '')).toLowerCase();
        if (d.indexOf('steric') >= 0) return 'steric';
        if (d.indexOf('sirna') >= 0) return 'sirna';
        if (d.indexOf('gapmer') >= 0) return 'gapmer';
        return '';
    };

    // MISSING IS NOT ZERO. `+null` is 0 and `+''` is 0, so a compound carrying no GC at all
    // read as GC 0% and matched every "GC below" filter ever typed: a compound nothing is
    // known about turning up in a narrowed set, which is the opposite of narrowing.
    const num = (v) => {
        if (v == null || v === '') return null;
        const n = +v;
        return Number.isFinite(n) ? n : null;
    };

    const inRange = (v, lo, hi) => {
        if (lo == null && hi == null) return true;      // unconstrained passes everything
        if (v == null) return false;                    // ...but unknown fails a constraint
        if (lo != null && v < lo) return false;
        if (hi != null && v > hi) return false;
        return true;
    };

    // The fields, read off a compound the same way wherever they are read.
    const scoreOf = (o) => num(o && o.score);
    const gcOf = (o) => num(o && o.gc_percent);
    const tmOf = (o) => num(o && (o.tm_c != null ? o.tm_c : o.tm));
    const lenOf = (o) => num(o && (o.length != null ? o.length : (('' + (o.sequence || '')).length || null)));

    // A MOTIF IS LOOKED FOR IN THE STRAND THAT GETS MADE.
    //
    // "find all the G-quartets" is a question about the MOLECULE -- four G's in a row stack
    // into a quadruplex in the oligo itself, which is a synthesis and a toxicity problem, and
    // nothing to do with the site it binds. The target is the other strand, where the same
    // run reads as CCCC, so asking the target would answer a different question and answer it
    // silently.
    //
    // synthesisSequence first, then the fields a compound carries when a designer has not
    // written that one. U is read as T: a sequence written in RNA has the same runs.
    const strandOf = (o) => {
        const v = (o && (o.synthesisSequence || o.antisense || o.guide || o.sequence)) || '';
        return ('' + v).toUpperCase().replace(/U/g, 'T').replace(/[^ACGTN]/g, '');
    };
    const hasMotif = (o, motif) => {
        const m = ('' + (motif || '')).toUpperCase().replace(/U/g, 'T').replace(/[^ACGTN]/g, '');
        if (!m) return true;
        return strandOf(o).indexOf(m) >= 0;
    };
    const isRed = (o) => !!(o && (o.color === 'red' || o.flagReason));

    // ---- off-targets --------------------------------------------------------------------
    // SCREENED-AND-ZERO IS NOT THE SAME AS NEVER-SCREENED, and almost every bug in this
    // area is that confusion. A compound nobody has run the screen on has an UNKNOWN
    // off-target count, so it must not match "more than 10" and must not match "fewer than
    // 10" either. These return null for unknown, and inRange above already fails a
    // constraint on null, so an unscreened compound is left out of both answers instead of
    // being quietly counted as clean.
    //
    // Two different quantities, which the designers write separately:
    //   SITES  how many places in the genome the oligo hits. This is what "off-targets"
    //          means on its own in oligo screening.
    //   GENES  how many distinct genes those sites fall in, which is the smaller number and
    //          the one that matters for a liability argument.
    const screenedOf = (o) => !!(o && (o.offtargetsRun || o.offtarget != null));

    const offtargetSitesOf = (o) => {
        if (!o) return null;
        const raw = o.offtarget;
        if (Array.isArray(raw)) return raw.length;
        // A count rather than a list: over a thousand hits and the list was not kept. The
        // number is still the real one and is exactly what a "more than N" test wants.
        if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
        if (typeof raw === 'string') {
            const t = raw.trim();
            if (!t) return null;
            const n = parseInt(t.replace(/[^0-9-]/g, ''), 10);
            return Number.isFinite(n) ? n : null;
        }
        // Screened, and the designer recorded nothing: that is zero hits, which is a result.
        if (o.offtargetsRun) return 0;
        return null;
    };

    // Distinct genes. offtargetGeneCount is the designer's own total and is trusted first;
    // offtargetsymbols is a DISPLAY list capped at thirty, so counting it would report
    // "30 genes" for a compound that hits four hundred.
    const offtargetGenesOf = (o) => {
        if (!o) return null;
        const total = num(o.offtargetGeneCount);
        if (total != null) return total;
        const raw = o.offtarget;
        if (Array.isArray(raw)) {
            const set = new Set();
            for (const h of raw) {
                const g = ('' + ((h && (h.symbol || h.gene || h.gene_symbol)) || '')).trim();
                if (g) set.add(g);
            }
            // An empty hit list is genuinely zero genes. Hits that name no gene leave the
            // gene count unknown, which is not zero.
            if (set.size) return set.size;
            return raw.length ? null : 0;
        }
        if (o.offtargetsRun && (raw === 0 || raw === '0')) return 0;
        return null;
    };

    // How many of a list could not be judged on off-targets. Worth reporting beside any
    // off-target filter: "none matched" reads as a clean design, and "none matched because
    // forty of them have never been screened" is a different thing entirely.
    const unscreened = (list) => (list || [])
        .filter((r) => r && r.o && !screenedOf(r.o)).length;
    const faultText = (o) => ((Array.isArray(o && o.notes) ? o.notes.join(' | ') : '')
        + ' | ' + ((o && o.flagReason) || ''));

    const matchOne = (o, spec) => {
        const s = spec || {};
        const col = ('' + ((o && o.color) || '')).toLowerCase();
        const red = isRed(o);
        if (s.band === 'red' && !red) return false;
        if (s.band === 'notred' && red) return false;
        if (s.band === 'amber' && !(red || col === 'orange')) return false;
        if (s.band === 'green' && col.indexOf('green') < 0) return false;
        if (s.modality && modalityOf(o) !== s.modality) return false;
        if (s.allele_only && !(o.alleleSelective || (o.alleleCols && o.alleleCols.length))) return false;
        if (s.motif && !hasMotif(o, s.motif)) return false;
        // ---- CHEMISTRY ------------------------------------------------------------------
        //
        // A compound whose chemistry cannot be read matches NO chemistry criterion, in either
        // direction. It is not quietly kept and not quietly dropped: "the ones with a DNA gap"
        // and "the ones without" both exclude it, because neither is known to be true of it.
        // That is the same rule the off-target ranges already follow for an unscreened compound.
        if (s.chemistry || s.backbone || s.scaffold || s.base_mod
            || s.ps_min != null || s.ps_max != null || s.gap_min != null || s.gap_max != null
            || s.has_gap != null || s.breaks_rule || s.passes_rule || s.breaks_any_rule != null) {
            const c = chemOf(o);
            if (!c || !c.read) {
                // The sequence-only rules can still be judged without a chemistry string, so a
                // request about one of those is answered rather than refused.
                // breaks_any_rule counts here too: a compound with no chemistry string still
                // breaks the rules that only need its sequence, and "everything that breaks a
                // design rule" has to include it or the one answer people will check is the
                // one that leaves out the compounds most likely to be wrong.
                const seqOnly = (s.breaks_rule || s.passes_rule || s.breaks_any_rule != null)
                    && !s.chemistry && !s.backbone
                    && !s.scaffold && !s.base_mod && s.ps_min == null && s.ps_max == null
                    && s.gap_min == null && s.gap_max == null && s.has_gap == null;
                if (!seqOnly) return false;
            }
            if (c && c.read) {
                if (s.chemistry && !c.sugarClasses.some((k) => sameChem(k, s.chemistry))) return false;
                if (s.scaffold && ('' + c.scaffold).toLowerCase() !== ('' + s.scaffold).toLowerCase()) return false;
                if (s.backbone) {
                    const want = ('' + s.backbone).toLowerCase();
                    if (want === 'neutral' && c.charge !== 'neutral') return false;
                    if (want === 'ps' && !(c.psFraction != null && c.psFraction >= 0.5)) return false;
                    if (want === 'po' && !(c.psFraction != null && c.psFraction < 0.5)) return false;
                    if (want === 'mixed' && !(c.ps > 0 && c.po > 0)) return false;
                }
                const psPct = (c.psFraction == null) ? null : (100 * c.psFraction);
                if (!inRange(psPct, num(s.ps_min), num(s.ps_max))) return false;
                const gapLen = c.gap ? c.gap.length : 0;
                if (s.has_gap === true && !c.gap) return false;
                if (s.has_gap === false && c.gap) return false;
                if ((s.gap_min != null || s.gap_max != null)
                    && !inRange(gapLen || null, num(s.gap_min), num(s.gap_max))) return false;
                if (s.base_mod && !Object.keys(c.bases).some((k) => sameChem(k, s.base_mod))) return false;
            }
            if (s.breaks_rule || s.passes_rule || s.breaks_any_rule != null) {
                const r = rulesOf(o);
                if (!r) return false;
                if (s.breaks_rule && r.broken.indexOf(s.breaks_rule) < 0) return false;
                if (s.passes_rule && r.passed.indexOf(s.passes_rule) < 0) return false;
                if (s.breaks_any_rule === true && !r.broken.length) return false;
                if (s.breaks_any_rule === false && r.broken.length) return false;
            }
        }
        if (s.name_contains && ('' + (o.name || '')).toLowerCase()
            .indexOf(('' + s.name_contains).toLowerCase()) < 0) return false;
        if (!inRange(scoreOf(o), num(s.score_min), num(s.score_max))) return false;
        if (!inRange(gcOf(o), num(s.gc_min), num(s.gc_max))) return false;
        if (!inRange(tmOf(o), num(s.tm_min), num(s.tm_max))) return false;
        if (!inRange(lenOf(o), num(s.len_min), num(s.len_max))) return false;
        if (!inRange(offtargetSitesOf(o), num(s.offtarget_min), num(s.offtarget_max))) return false;
        if (!inRange(offtargetGenesOf(o), num(s.offtarget_genes_min), num(s.offtarget_genes_max))) return false;
        if (s.screened === true && !screenedOf(o)) return false;
        if (s.screened === false && screenedOf(o)) return false;
        const want = Array.isArray(s.faults) ? s.faults.filter((k) => FAULTS.some((f) => f.key === k)) : [];
        if (want.length) {
            const text = faultText(o);
            if (!want.some((k) => FAULTS.find((f) => f.key === k).re.test(text))) return false;
        }
        return true;
    };

    // list is [{o, t}]; returns the subset, in the order given.
    const match = (list, spec) => (list || []).filter((r) => r && r.o && matchOne(r.o, spec));

    // One sentence saying what a spec actually asks for, so a filter a model wrote can be
    // read back by the person about to act on it. "Everything" when nothing is constrained,
    // which is worth saying out loud before it selects the whole track.
    const describe = (spec) => {
        const s = spec || {};
        const bits = [];
        const BAND = { red: 'flagged (red)', amber: 'red or orange', notred: 'not flagged', green: 'best (green)' };
        if (BAND[s.band]) bits.push(BAND[s.band]);
        if (s.modality) {
            const m = MODALITIES.find((x) => x.key === s.modality);
            bits.push(m ? m.label.toLowerCase() : s.modality);
        }
        const want = Array.isArray(s.faults) ? s.faults : [];
        if (want.length) {
            bits.push('flagged for ' + want
                .map((k) => (FAULTS.find((f) => f.key === k) || { label: k }).label.replace(/ \(.*\)$/, ''))
                .join(' or '));
        }
        const range = (lo, hi, what, unit) => {
            const a = num(lo), b = num(hi);
            if (a == null && b == null) return null;
            if (a != null && b != null) return what + ' ' + a + '–' + b + (unit || '');
            return what + (a != null ? (' ≥ ' + a) : (' ≤ ' + b)) + (unit || '');
        };
        for (const r of [range(s.score_min, s.score_max, 'score', ''),
                         range(s.gc_min, s.gc_max, 'GC', '%'),
                         range(s.tm_min, s.tm_max, 'Tm', '°C'),
                         range(s.len_min, s.len_max, 'length', ' nt'),
                         range(s.offtarget_min, s.offtarget_max, 'off-target sites', ''),
                         range(s.offtarget_genes_min, s.offtarget_genes_max, 'off-target genes', '')]) if (r) bits.push(r);
        if (s.screened === true) bits.push('off-target screen run');
        if (s.screened === false) bits.push('off-target screen NOT run');
        if (s.allele_only) bits.push('allele-selective');
        if (s.motif) bits.push('the strand to order contains ' + ('' + s.motif).toUpperCase());
        if (s.chemistry) bits.push('built with ' + s.chemistry);
        if (s.scaffold) bits.push('a ' + s.scaffold + ' scaffold');
        if (s.backbone) bits.push('a ' + s.backbone + ' backbone');
        if (s.ps_min != null || s.ps_max != null) {
            bits.push('phosphorothioate ' + [s.ps_min, s.ps_max].filter((x) => x != null).join(' to ') + '%');
        }
        if (s.has_gap === true) bits.push('a DNA gap');
        if (s.has_gap === false) bits.push('no DNA gap');
        if (s.gap_min != null || s.gap_max != null) {
            bits.push('a gap of ' + [s.gap_min, s.gap_max].filter((x) => x != null).join(' to '));
        }
        if (s.base_mod) bits.push('carrying ' + s.base_mod);
        if (s.breaks_rule) bits.push('breaking ' + ruleLabel(s.breaks_rule));
        if (s.passes_rule) bits.push('passing ' + ruleLabel(s.passes_rule));
        if (s.breaks_any_rule === true) bits.push('breaking at least one design rule');
        if (s.breaks_any_rule === false) bits.push('breaking no design rule');
        if (s.name_contains) bits.push('name contains “' + s.name_contains + '”');
        return bits.length ? bits.join(', ') : 'everything';
    };

    return {
        FAULTS: FAULTS, MODALITIES: MODALITIES,
        modalityOf: modalityOf, num: num, inRange: inRange,
        scoreOf: scoreOf, gcOf: gcOf, tmOf: tmOf, lenOf: lenOf, isRed: isRed,
        strandOf: strandOf, hasMotif: hasMotif, chemOf: chemOf, rulesOf: rulesOf,
        RULES: (RULES ? RULES.RULES : []), ruleLabel: ruleLabel,
        screenedOf: screenedOf, offtargetSitesOf: offtargetSitesOf,
        offtargetGenesOf: offtargetGenesOf, unscreened: unscreened,
        matchOne: matchOne, match: match, describe: describe
    };
    })();
}
