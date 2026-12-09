function () {
    // A COLLECTION THAT ARRIVED AS A STRING IS NOT A LIST OF CHARACTERS.
    //   const listOf = await exec('flexigraph/list-of.js');
    //   for (const a of listOf(tl.annotations, 'a layer’s annotations')) { ... }
    //
    // Every saved collection was read as `x && x.length > 0` and then iterated. A JSON string
    // passes that test, because a string has a length, and for...of then walks its CHARACTERS:
    // the first thing the loader reached was the character "[", and assigning a property to a
    // string primitive throws in strict mode. The throw came out of the render loop uncaught,
    // which stops the update, and a canvas that no longer updates is what "scrolling stopped
    // working" looks like from the outside.
    //
    // A string that parses to an array is accepted and SAID OUT LOUD, naming the collection.
    // A track whose layer annotations were saved as a string is a bug wherever that save
    // happens, and quietly repairing it on load is how that bug stays hidden.
    //
    // Anything that is no kind of list becomes an empty one. A track that loads without its
    // oligos can be looked at and reported; a track that throws takes the editor with it.
    //
    // Here, in flexigraph, because the loading is written out in three places -- gene.js,
    // baja/bio/load-track.js and baja/align/align-component.js -- and the same crash was
    // waiting in each of them.
    return (v, what) => {
        if (v == null) return [];
        if (Array.isArray(v)) return v;
        const name = '' + (what || 'a collection');
        if (typeof v === 'string') {
            let parsed = null;
            try { parsed = JSON.parse(v); } catch (e) { parsed = null; }
            if (Array.isArray(parsed)) {
                try {
                    console.warn('list-of: ' + name + ' arrived as a JSON string rather than an '
                        + 'array (' + parsed.length + ' items). It has been parsed, but whatever '
                        + 'saved this wrote it that way.');
                } catch (e) { }
                return parsed;
            }
        }
        try {
            console.warn('list-of: ' + name + ' is a ' + (typeof v) + ' and not a list; it has '
                + 'been left empty rather than read as one.');
        } catch (e) { }
        return [];
    };
}
