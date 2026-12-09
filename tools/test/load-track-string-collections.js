// A SAVED TRACK WHOSE COLLECTIONS ARRIVED AS STRINGS STILL LOADS.
//
// The collection that threw was a track LAYER's annotations, in flexigraph/gene.js, which
// keeps its own copy of the loading. Both loaders now read through one helper.
//
//     node tools/test/load-track-string-collections.js
//
// Reported as scrolling having stopped, with this in the console:
//
//     Uncaught (in promise) TypeError: Cannot create property 'shapeFunction' on string '['
//
// Every collection in load-track.js was read as `x && x.length > 0` and then iterated. A
// JSON string passes that test, because a string has a length, and for...of then walks its
// CHARACTERS: the first thing the loader tried to attach a shape to was the character "[",
// and assigning a property to a string primitive throws. The throw came out of the render
// loop uncaught, which stops the update, and a dead canvas is what "scrolling stopped
// working" looks like from the outside.
//
// The real loader is run here, not a copy of its logic, because the fault was in how the
// real one reads its input.
//
// ONE THING THIS HARNESS CANNOT REPRODUCE: the THROW. Assigning a property to a string
// primitive throws only in strict mode, which is how the browser evaluates the module and is
// not how this runs it. Against the old code the visible failure here is that the two
// annotations never arrive, which is the same fault one step earlier; the browser's
// TypeError and this empty list are the same bug seen from two places.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://gene.clinic/' });
global.window = dom.window; global.document = dom.window.document;
window.env = { apiUrl: '' };
const core = fs.readFileSync('lib/core.js', 'utf8');
const AF = Object.getPrototypeOf(async function () { }).constructor;
// Most modules are an expression -- an anonymous function the wrapper returns -- but a few
// (baja/bio/track.js among them, which this loader pulls in) are STATEMENT bodies and have
// their own return. Wrapping one of those in `return (...)` is a syntax error, so both forms
// are tried, expression first.
const load = async (p, ...a) => {
    const src = fs.readFileSync(p, 'utf8');
    let f;
    try {
        f = await new AF('exec', 'args', core + '\nreturn (' + src + ')')(load, {});
    } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        f = await new AF('exec', 'args', core + '\n' + src)(load, {});
    }
    if (typeof f !== 'function') return f;
    // Some modules ARE the class they export (TrackLayer, Annotation), and a class throws
    // when called without new. Those are returned as they are rather than invoked.
    try { return await f(...a); } catch (e) {
        if (/cannot be invoked without 'new'/.test('' + (e && e.message))) return f;
        throw e;
    }
};
global.lion_engine = {
    exec: (p, ...a) => load(p, ...a),
    createIonFunction: (f) => f,
    // The loader attaches a shape painter to every annotation. What the painter DOES is not
    // what is being tested here, only that the loader reaches each annotation at all.
    getIonFunction: (ref) => ref
};

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

const warnings = [];
const realWarn = console.warn;
console.warn = (...a) => { warnings.push(a.join(' ')); };

const ANN = [{ type: 'Exon', name: 'exon 1', xi: 10, xf: 90 },
             { type: 'Exon', name: 'exon 2', xi: 200, xf: 280 }];
const base = () => ({ name: 'T', xi: 0, xf: 1000, y: 0, strand: 1, sequence: 'A'.repeat(1000) });

(async () => {
    // ---- the shape that crashed --------------------------------------------------------
    {
        warnings.length = 0;
        const js = Object.assign(base(), { annotations: JSON.stringify(ANN) });
        let t = null, threw = null;
        try { t = await load('baja/bio/load-track.js', js); } catch (e) { threw = e; }
        ok(!threw, 'annotations as a JSON string no longer throws'
            + (threw ? (': ' + (threw && threw.message)) : ''));
        ok(t && Array.isArray(t.annotations) && t.annotations.length === 2,
           'and the two annotations are read out of it');
        ok(warnings.some((w) => /annotations arrived as a JSON string/.test(w)),
           'and it says so, because saving them that way is a bug somewhere else');
    }

    // ---- an ordinary track is untouched -------------------------------------------------
    {
        warnings.length = 0;
        const js = Object.assign(base(), { annotations: ANN.slice() });
        const t = await load('baja/bio/load-track.js', js);
        ok(t && t.annotations.length === 2, 'an array still loads');
        ok(warnings.length === 0, 'and says nothing, because nothing was wrong with it');
    }

    // ---- every collection, not just the one in the report --------------------------------
    //
    // They were all written the same way, so they were all one save away from the same crash.
    {
        for (const field of ['annotations', 'oligos', 'snpindels', 'structures', 'track_layers']) {
            warnings.length = 0;
            const js = base();
            js[field] = JSON.stringify([]);
            let threw = null;
            try { await load('baja/bio/load-track.js', js); } catch (e) { threw = e; }
            ok(!threw, field + ' as a string does not throw'
                + (threw ? (': ' + (threw && threw.message)) : ''));
        }
    }

    // ---- and a value that is no kind of list at all ---------------------------------------
    {
        for (const bad of [42, true, { not: 'a list' }, 'not json at all']) {
            warnings.length = 0;
            const js = Object.assign(base(), { annotations: bad });
            let t = null, threw = null;
            try { t = await load('baja/bio/load-track.js', js); } catch (e) { threw = e; }
            ok(!threw && t && Array.isArray(t.annotations) && t.annotations.length === 0,
               'annotations as ' + JSON.stringify(bad) + ' loads an empty list rather than throwing');
            ok(warnings.some((w) => /not a list/.test(w)),
               'and says it left it empty');
        }
    }

    // ---- THE FILE THAT ACTUALLY THREW -------------------------------------------------
    //
    // The console named it, and it was not this loader. "debubg" is load-track.js at VM241,
    // while the throw was VM217:6603, and VM217 is the module that logs "update graph" at
    // 4718: flexigraph/gene.js, which carries its own copy of the loading. Subtract the
    // 2698-line prelude and 6603 lands on `__a.shapeFunction` inside the loop over a track
    // LAYER's annotations. Aiming the fix at load-track.js alone would have left the crash
    // exactly where it was.
    //
    // Running gene.js here means standing up a canvas, so what is checked is that it reads
    // every collection through the shared helper rather than iterating the raw value.
    {
        const g = fs.readFileSync('flexigraph/gene.js', 'utf8');
        ok(/exec\('flexigraph\/list-of\.js'\)/.test(g),
           'gene.js takes the same helper');
        for (const [expr, what] of [
            ["listOf(tl.annotations", "a layer's annotations, which is the one that threw"],
            ["listOf(js.annotations", 'the track annotations'],
            ["listOf(js.track_layers", 'the layers'],
            ["listOf(tl.svgs", "a layer's svgs"],
            ["listOf(js.oligos", 'the oligos'],
            ["listOf(js.snpindels", 'the variants'],
            ["listOf(js.structures", 'the structures'],
        ]) ok(g.indexOf(expr) >= 0, 'gene.js reads ' + what + ' through it');

        // And no raw iteration of those collections is left behind in it.
        ok(!/for \(let __a of tl\.annotations\)/.test(g),
           'and no longer walks a layer annotation collection that might be a string');
        ok(!/for \(let a of js\.annotations\)/.test(g),
           'nor the track annotations');

        // The helper itself is one module, not a copy per loader.
        const lt = fs.readFileSync('baja/bio/load-track.js', 'utf8');
        ok(/exec\('flexigraph\/list-of\.js'\)/.test(lt),
           'and load-track.js shares it rather than keeping its own');
    }

    console.warn = realWarn;
    console.log('');
    if (fails) console.log(fails + ' FAILED');
    else console.log('all passed');
    process.exit(fails ? 1 : 0);
})();
