function () {

    // Returns the respell FUNCTION, so a caller loads the module once and respells many
    // codes with it:
    //
    //   const respell = await exec('baja/chem/respell-idt.js');
    //   const r = respell(code, orderingStrand);

    // AN IDT CODE, RESPELLED OVER A GIVEN SEQUENCE.
    //
    //   const r = await exec('baja/chem/respell-idt.js', code, orderingStrand);
    //   r.idt    the same code with the given bases in it
    //   r.bad    why it could not be done
    //   r.count  how many positions the code has, when that is not seq.length
    //
    // WHY A CODE HAS TO BE RESPELLED AT ALL. A compound's chain was built from o.sequence at
    // a time when half the writers in the editor put the TARGET in that field, and on a
    // minus-strand track generateCompound copies the target into the synthesis sequence
    // verbatim. So the code that comes out of a converter spells the site the compound binds:
    // a molecule that does nothing, on an order form that looks exactly right. The chemistry
    // says what each position IS; the ordering strand says which base sits in it.
    //
    // A code is a run of positions: /52MOErT/ or /i2MOErC/ or /32MOErA/ for a modified one, a
    // bare letter for DNA, and a star between two of them for the phosphorothioate. Each
    // position's base is the last character inside the slashes. Walking that run and writing
    // the ordering strand's bases into it keeps the chemistry exactly as the converter wrote
    // it and fixes only the letters.
    //
    // A position whose code does not end in a base is not a monomer this can place a base
    // into -- /5Phos/, a spacer, a dye -- so the whole code is refused rather than respelled
    // around it. A count that does not match is two different molecules and nothing here can
    // say which was meant.
    //
    // ONE DEFINITION. The compound export and the download hub's IDT order file both respell,
    // and the one that was not being looked at would have gone stale -- on the export that
    // becomes a purchase order.

    return (async () => ((idt, seq) => {
        idt = '' + (idt || '');
        seq = ('' + (seq || '')).toUpperCase();
            const out = [];
            let i = 0, used = 0;
            while (i < idt.length) {
                const c = idt[i];
                if (c === '*' || c === ' ') { out.push(c === ' ' ? '' : '*'); i++; continue; }
                if (c === '/') {
                    const end = idt.indexOf('/', i + 1);
                    if (end < 0) return { bad: 'a modification code was left unclosed' };
                    const body = idt.slice(i + 1, end);
                    const last = body.slice(-1).toUpperCase();
                    if (!/[ACGTU]/.test(last)) {
                        return { bad: '/' + body + '/ is not a base and cannot be respelled' };
                    }
                    if (used >= seq.length) return { over: true };
                    out.push('/' + body.slice(0, -1) + seq[used] + '/');
                    used++; i = end + 1; continue;
                }
                if (/[A-Za-z]/.test(c)) {
                    if (!/[ACGTUacgtu]/.test(c)) {
                        return { bad: '"' + c + '" is not a base and cannot be respelled' };
                    }
                    if (used >= seq.length) return { over: true };
                    out.push(seq[used]); used++; i++; continue;
                }
                return { bad: 'the code contains "' + c + '", which is not a position' };
            }
            if (used !== seq.length) return { count: used };
            return { idt: out.join('') };
    }))();
}
