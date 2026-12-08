// DELETING A VARIANT SAYS WHETHER IT WAS DELETED.
//
//     node tools/test/snp-delete-reports.js
//
// WHAT WAS ACTUALLY WRONG. The Delete item on a variant's menu did
//
//     try { track.removesnp(snp); } catch (e) { }
//     graph.setMessage(' Deleted ' + label + ' from ' + track.name + '. Undo restores it. ');
//
// removesnp matches by IDENTITY and said nothing when it found nothing:
//
//     const index = this.snpindels.indexOf(snpindel);
//     if (index > -1) { this.snpindels.splice(index, 1); }
//
// So a variant that is not the object in THAT track's array was never removed, the catch hid any
// error, and the message said it had been. A delete that did nothing and one that worked looked
// identical -- and a variant still on screen after being told it is gone is the worst of the
// three outcomes, because the next thing somebody does is press it again.
//
// That happens on an mRNA drawn beside its gene: the menu is given the track under the pointer,
// which is not always the one carrying the variant.
//
// WHAT THIS PINS.
//
//   removesnp REPORTS. true when it removed one, false when it had none.
//
//   STILL BY IDENTITY. Two different changes at one base are two variants, and matching more
//   loosely to find something to delete would delete the wrong one. What changed is that the
//   caller is told, not what counts as a match.
//
//   A COMPOSITE ANSWERS FOR ALL OF ITS TRACKS, since the variant sits on whichever owns that
//   stretch and reporting false because the first did not hold it would invert the answer.
//
//   AND THE MENU LOOKS ON THE TRACK THAT HOLDS IT before giving up, then says what happened.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const codeOf = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

// The real method bodies, lifted out of the track classes rather than restated here.
const bodyOf = (file, indent) => {
    const src = fs.readFileSync(file, 'utf8');
    const at = src.indexOf(indent + 'removesnp(snpindel) {');
    const end = src.indexOf('\n' + indent + '}', at);
    return src.slice(src.indexOf('{', at) + 1, end);
};
const mk = (file, indent) => {
    const fn = new Function('snpindel', bodyOf(file, indent));
    return () => ({ snpindels: [], removesnp: fn });
};

(async () => {
    for (const [file, indent, what] of [
        ['baja/bio/track.js', '    ', 'track.js'],
        ['baja/bio/track-flexi.js', '        ', 'track-flexi.js']
    ]) {
        const t = mk(file, indent)();
        const a = { name: 'rs752351930' }, b = { name: 'rs999' };
        t.snpindels.push(a);
        ok(t.removesnp(a) === true, what + ': removing one it holds says true');
        ok(t.snpindels.length === 0, what + ': and it is gone');
        ok(t.removesnp(a) === false, what + ': removing it again says false rather than nothing');
        ok(t.removesnp(b) === false, what + ': and one it never held says false');

        // STILL BY IDENTITY. A copy carrying the same fields is a different variant here, and
        // that is the point: deleting by a loose match would delete the wrong one.
        t.snpindels.push(a);
        ok(t.removesnp({ name: 'rs752351930' }) === false,
            what + ': a different object with the same name is not the same variant');
        ok(t.snpindels.length === 1, what + ': so nothing was removed');
    }

    // ---- a composite answers for all of its tracks -------------------------------------
    {
        const src = fs.readFileSync('baja/bio/track-composite.js', 'utf8');
        const at = src.indexOf('    removesnp(snpindel) {');
        const body = src.slice(src.indexOf('{', at) + 1, src.indexOf('\n    }', at));
        const one = mk('baja/bio/track.js', '    ');
        const sub1 = one(), sub2 = one();
        const comp = { tracks: [sub1, sub2], removesnp: new Function('snpindel', body) };
        const v = { name: 'rs1' };
        sub2.snpindels.push(v);
        ok(comp.removesnp(v) === true,
            'a composite says true when the variant was on its SECOND track, not only its first');
        ok(sub2.snpindels.length === 0, 'and it was removed from the one that held it');
        ok(comp.removesnp(v) === false, 'while one none of them hold says false');
    }

    // ---- the menu ----------------------------------------------------------------------
    const menu = fs.readFileSync('baja/manchester/menu/snp-menu.js', 'utf8');
    const mc = codeOf(menu);
    ok(!/try \{ track\.removesnp\(snp\); \} catch \(e\) \{ \}/.test(mc),
        'the menu no longer calls it inside a catch that swallows the answer');
    ok(/const holders = \(\) =>/.test(mc) && /\(t\.snpindels \|\| \[\]\)\.indexOf\(snp\) >= 0/.test(mc),
        'it looks for the track that actually holds the variant');
    ok(/if \(said === true \|\| \(before >= 0 && after < 0\)\)/.test(mc),
        'and treats an older track class that reports nothing as having worked when the variant '
        + 'is no longer in its array, which is the only thing that settles it');
    ok(/was not removed: no open track holds/.test(menu),
        'a variant nothing holds is reported as not removed, not as deleted');
    ok(/Could not delete/.test(menu), 'and an error says so rather than being swallowed');
    // The success message must be reachable ONLY when something was removed.
    const gonePos = mc.indexOf('if (gone) {');
    const msgPos = mc.indexOf("' Deleted ' + label + where");
    ok(gonePos > 0 && msgPos > gonePos, 'the success message sits behind that answer');

    // ---- and the duplicate remover, which counted "did not throw" as removed -------------
    const dedupe = codeOf(fs.readFileSync('baja/bio/variants/remove-duplicate-variants.js', 'utf8'));
    ok(!/try \{ t\.removesnp\(s\); ok1 = true; \}/.test(dedupe),
        'the duplicate remover no longer counts a call that came back as a removal');
    ok(/ok1 = \(said === true\) \|\| \(before >= 0 && after < 0\)/.test(dedupe),
        'it checks what actually happened, so its fallback can run when it needs to');

    console.log(fails ? '\n' + fails + ' FAILED' : '\nall good');
    process.exit(fails ? 1 : 0);
})();
