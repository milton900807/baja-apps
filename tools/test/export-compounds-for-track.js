// EXPORT IDT CODES FOR ONE NAMED TRACK.
//
//     node tools/test/export-compounds-for-track.js
//
// "export idt codes for SPTLC2" has to mean the compounds on the SPTLC2 track. Two things
// used to break it. There was no track argument at all, so the name was dropped and the
// export fell back to its default: the SELECTION, which in a design where one compound was
// lassoed an hour ago means a 1-row order file reported as a success. And the preview the
// box shows counted the same way the exporter did, separately, so the two could disagree
// about how many compounds a step covers.
//
// The scope is resolved by one module both sides call. These tests pin it against a design
// shaped like the real one: two tracks, a name that fits them both, and a stale lasso pick.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
const load = async (p, ...a) => {
    const f = await new AF('exec', 'args', core + '\nreturn (' + fs.readFileSync(p, 'utf8') + ')')(load, {});
    return (typeof f === 'function') ? f(...a) : f;
};
global.lion_engine = { exec: (p, ...a) => load(p, ...a) };

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

const oligos = (n, tag) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push({ name: tag + '-' + (i + 1), sequence: 'ACGT', structure: 'RNA1{[dR](A)P}$$$$' });
    return out;
};

(async () => {
    const S = await load('baja/bio/compound-export-scope.js');

    // The real design: SPTLC2_mRNA with 276 compounds beside a second track, and one
    // compound picked with the lasso earlier.
    const mk = () => {
        const t1 = { name: 'SPTLC2_mRNA', oligos: oligos(276, 'a') };
        const t2 = { name: 'DNM1_mRNA', oligos: oligos(12, 'b') };
        return { track: [t1, t2], __lassoSelection: [{ kind: 'oligo', ref: t1.oligos[0] }],
                 selectedCompounds: [], __t1: t1, __t2: t2 };
    };

    console.log('a named track, with a stale selection sitting there');
    const g = mk();
    const byName = S.resolve(g, { format: 'idt', track: 'SPTLC2' });
    ok(byName.rows.length === 276, 'the whole track is exported, not the lassoed one: ' + byName.rows.length);
    ok(byName.usesSelection === false, 'and the leftover selection does not narrow it');
    ok(byName.tracks.length === 1 && byName.tracks[0].name === 'SPTLC2_mRNA',
       'the track it resolved to is reported back, for the message and the file name');
    ok(byName.rows.every((r) => r.t.name === 'SPTLC2_mRNA'), 'nothing from the other track rides along');

    console.log('without a track name, nothing changes about what it used to do');
    const bare = S.resolve(mk(), { format: 'idt' });
    ok(bare.usesSelection === true && bare.rows.length === 1,
       'a bare export still means the selection when there is one: ' + bare.rows.length);
    const none = { track: [{ name: 'SPTLC2_mRNA', oligos: oligos(5, 'a') }], __lassoSelection: [], selectedCompounds: [] };
    ok(S.resolve(none, { format: 'idt' }).rows.length === 5, 'and everything when there is not');
    ok(S.resolve(mk(), { format: 'idt', scope: 'all' }).rows.length === 288, 'scope all is still all of them');

    console.log('the selection is honoured on a track when it is asked for by name');
    const both = S.resolve(mk(), { format: 'idt', track: 'SPTLC2', scope: 'selected' });
    ok(both.rows.length === 1, 'track plus scope selected is the intersection: ' + both.rows.length);

    console.log('a name that fits more than one track takes them all');
    // Refusing as ambiguous answers a question nobody asked; picking one silently writes an
    // order file missing half the compounds.
    const two = { track: [{ name: 'SPTLC2_mRNA', oligos: oligos(4, 'a') },
                          { name: 'SPTLC2_gene', oligos: oligos(6, 'b') }],
                  __lassoSelection: [], selectedCompounds: [] };
    const wide = S.resolve(two, { track: 'SPTLC2' });
    ok(wide.rows.length === 10 && wide.tracks.length === 2, 'both SPTLC2 tracks: ' + wide.rows.length);
    // An exact name is not widened by its neighbours, or a track could never be addressed alone.
    const exact = { track: [{ name: 'SPTLC2', oligos: oligos(4, 'a') },
                            { name: 'SPTLC2_mRNA', oligos: oligos(6, 'b') }],
                    __lassoSelection: [], selectedCompounds: [] };
    ok(S.resolve(exact, { track: 'SPTLC2' }).rows.length === 4, 'an exact name wins outright');
    ok(S.resolve(two, { track: 'sptlc 2' }).rows.length === 10, 'case and punctuation are ignored in a name');

    console.log('a name that fits nothing says so, with the names that are open');
    const miss = S.resolve(mk(), { track: 'MAPT' });
    ok(miss.rows.length === 0 && miss.unknownTrack === true, 'no rows, and flagged as a bad name');
    ok(/no track here is called MAPT/.test(miss.note) && /SPTLC2_mRNA/.test(miss.note),
       'and the note names what is open: ' + miss.note);
    // An empty track is a different answer from a misspelled one.
    const empty = S.resolve({ track: [{ name: 'SPTLC2_mRNA', oligos: [] }], __lassoSelection: [] }, { track: 'SPTLC2' });
    ok(!empty.unknownTrack && /no compounds on SPTLC2_mRNA/.test(empty.note),
       'an empty track reads as empty, not as a wrong name: ' + empty.note);

    // ---- BOTH SIDES ASK THE SAME MODULE -------------------------------------------------
    // This is the point of the file existing: the count the box previews and the rows the
    // exporter writes come from one call, so a step cannot preview 1 and write 276.
    const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
    const exp = fs.readFileSync('baja/manchester/menu/export-compounds.js', 'utf8');
    ok(/compound-export-scope\.js/.test(cap) && /compound-export-scope\.js/.test(exp),
       'the capability and the exporter both resolve through it');
    ok(/count: \(a\) => __exportRows\(a\)\.length/.test(cap), 'the count comes from the resolved rows');
    ok(/track: \{/.test(cap) && /export IDT codes for SPTLC2/.test(cap),
       'and the capability declares the track argument, with that sentence as the example');
    ok(!/const sel = selectedSet\(\)/.test(exp), 'the exporter no longer decides the scope on its own');
    ok(/r\.tracks && r\.tracks\.length \? \(. on . \+ r\.tracks\.join/.test(cap.replace(/'/g, '.')),
       'and what it reports says which track it wrote');

    console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
    process.exit(fails ? 1 : 0);
})();
