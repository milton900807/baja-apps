function (text, opts) {

    // OLIGO SEQUENCES OUT OF A VENDOR'S PAGE, READ MECHANICALLY.
    //   const r = await exec('baja/chem/oligo-notation.js', pastedText);
    //
    // A synthesis quote writes an oligo as a run of units -- (moeT)*(5Me-moeC)(moeT)... --
    // where a parenthesised token is a modified nucleotide, a bare letter is DNA, and a
    // star between two units is a phosphorothioate linkage. That is an exact grammar.
    //
    // THE BASES ARE NEVER READ BY A MODEL. A language model asked to transcribe ninety-six
    // twenty-mers will get some of them subtly wrong, and an oligo with one wrong base maps
    // to a plausible place on a track and looks exactly like a correct result. Deciding
    // WHAT a pasted page is -- a quote, a paper, a list of accessions -- is a judgment and
    // belongs to a model; turning (moeT)*(5Me-moeC) into TC is not a judgment and belongs
    // here, where it can be tested and where it either parses or says it did not.
    //
    // ENTRIES WRAP ACROSS LINES AND THE WRAP LANDS MID-OLIGO. In the page this was written
    // against, one line ends "(5Me-dC)*" and the next begins "A*(moeA)" -- the same oligo,
    // split by the PDF. So runs are found by walking units across whitespace rather than by
    // reading lines, which is also why no table layout is assumed.
    //
    // AND THE PDF DROPS HYPHENS AT THOSE WRAPS: the same chemistry appears as (5Me-moeC)
    // and (5MemoeC), (5Me-dC) and (5MedC). Both are accepted. A token that is not
    // recognised ends the run and is reported, rather than being skipped to keep a tidy
    // sequence -- a silently shortened oligo is the one failure that cannot be seen.
    //
    // Resolves { ok, oligos: [{ bases, length, units, ps_count, all_ps, chemistry,
    //                           gapmer, raw, at }], unknown: [token...], note }

    return (async () => {
        const O = opts || {};
        const MIN = Math.max(6, Math.round(+O.min_length || 12));
        const src = '' + (text || '');
        if (!src.trim()) return { ok: false, reason: 'There is no text to read.', oligos: [] };

        // One unit: a parenthesised modified nucleotide, or a bare DNA letter.
        //   (5Me-moeC)  (5MemoeC)  (moeA)  (dC)  (cetN)  (lnaG)  (rU)  A  C  G  T  U
        const UNIT = /\(\s*(5Me-?)?\s*(moe|cet|lna|ena|d|r)?\s*([ACGTUN])\s*\)|([ACGTU])(?![a-z])/gy;
        const SUGAR = { moe: "2'-O-MOE", cet: 'cEt', lna: 'LNA', ena: 'ENA', d: 'DNA', r: 'RNA' };

        const oligos = [], unknown = [];
        let i = 0;
        while (i < src.length) {
            // Skip to something that could start a unit.
            const c = src[i];
            if (!(c === '(' || /[ACGTU]/.test(c))) { i++; continue; }

            const units = [];
            const rawFrom = i;
            let j = i, sawParen = false, lastEnd = i;
            for (;;) {
                UNIT.lastIndex = j;
                const m = UNIT.exec(src);
                if (!m || m.index !== j) break;
                const bare = m[4];
                const base = (bare || m[3] || '').toUpperCase();
                const sugar = bare ? 'd' : (m[2] || 'd');
                const fiveMe = bare ? false : !!m[1];
                j = UNIT.lastIndex;
                if (!bare) sawParen = true;
                // A star BETWEEN units is the linkage into the next one. Whitespace either
                // side of it is the PDF's, not the chemistry's.
                let ps = false;
                let k = j;
                while (k < src.length && /\s/.test(src[k])) k++;
                if (src[k] === '*') { ps = true; k++; }
                while (k < src.length && /\s/.test(src[k])) k++;
                units.push({ base: base, sugar: sugar, sugar_name: SUGAR[sugar] || sugar,
                    five_methyl: fiveMe, ps_after: ps });
                lastEnd = j;
                j = k;
            }

            if (units.length >= MIN && sawParen) {
                const bases = units.map((u) => u.base).join('');
                // The last unit's linkage is to nothing, so it is not counted.
                let psCount = 0;
                for (let n = 0; n < units.length - 1; n++) if (units[n].ps_after) psCount++;
                // MARKED, NOT ASSERTED. In the page this was written against the DNA gap
                // carries a star on every linkage and the MOE wings mostly do not, which
                // for a 5-8-5 gapmer is far more likely to be the PDF losing marks than a
                // deliberately mixed backbone. Both happen, and the text cannot tell them
                // apart, so this reports how many linkages the TEXT marks and says the rest
                // are unstated. Calling them phosphodiester would be inventing chemistry.
                oligos.push({
                    bases: bases, length: units.length, units: units,
                    ps_marked: psCount, linkages: units.length - 1,
                    all_ps_marked: psCount === (units.length - 1),
                    backbone: (psCount === (units.length - 1))
                        ? 'every linkage is marked phosphorothioate'
                        : (psCount + ' of ' + (units.length - 1) + ' linkages are marked '
                            + 'phosphorothioate; the rest are unmarked, which a quote often '
                            + 'is when the page has lost the marks, and is not the same as '
                            + 'their being phosphodiester'),
                    chemistry: __describe(units), gapmer: __gapmer(units),
                    raw: src.slice(rawFrom, lastEnd).replace(/\s+/g, ' ').trim(),
                    at: rawFrom
                });
                i = j;
                continue;
            }
            // Not an oligo run. Note any parenthesised token that LOOKS like chemistry and
            // was not understood, so a vendor's notation this does not know is visible
            // rather than silently producing a short sequence.
            if (c === '(') {
                const close = src.indexOf(')', i);
                if (close > i && close - i < 16) {
                    const tok = src.slice(i, close + 1);
                    if (/^\([^)]*(moe|cet|lna|ena|5Me|^\(d)[^)]*\)$/i.test(tok)
                        && unknown.indexOf(tok) < 0) unknown.push(tok);
                }
            }
            i = Math.max(i + 1, lastEnd);
        }

        return {
            ok: true, oligos: oligos, unknown: unknown,
            note: oligos.length
                ? (oligos.length + ' oligo' + (oligos.length === 1 ? '' : 's')
                    + ' read from the notation itself, unit by unit. No model transcribed a '
                    + 'base: the grammar is exact and is parsed here, so an oligo either comes '
                    + 'out whole or is not offered.')
                : 'No run of oligo units was found. A run has to be at least ' + MIN
                    + ' units and hold at least one parenthesised modified nucleotide, so a '
                    + 'stretch of plain ACGT prose is not mistaken for a sequence.'
        };

        // ---- how the chemistry reads, in the words a chemist uses --------------------
        function __describe(us) {
            const sugars = [];
            for (const u of us) if (sugars.indexOf(u.sugar_name) < 0) sugars.push(u.sugar_name);
            return sugars.join(' / ');
        }
        // A GAPMER IS WINGS OF ONE CHEMISTRY ROUND A DNA CORE, and the pattern is what
        // decides whether RNase H can cut: the core has to be DNA. Reported only when the
        // shape is actually there, rather than fitting every oligo to it.
        function __gapmer(us) {
            const isD = us.map((u) => u.sugar === 'd');
            let a = 0; while (a < us.length && !isD[a]) a++;
            let b = us.length - 1; while (b >= 0 && !isD[b]) b--;
            if (a === 0 || b === us.length - 1 || a > b) return null;
            for (let n = a; n <= b; n++) if (!isD[n]) return null;   // the core must be all DNA
            const wing5 = us.slice(0, a), wing3 = us.slice(b + 1);
            const one = (ws) => { const s = []; for (const u of ws) if (s.indexOf(u.sugar_name) < 0) s.push(u.sugar_name); return s.join('/'); };
            return { pattern: a + '-' + (b - a + 1) + '-' + (us.length - 1 - b),
                wing5: one(wing5), gap: 'DNA', wing3: one(wing3) };
        }
    })();
}
