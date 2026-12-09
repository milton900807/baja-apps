function (js) {

    return new Promise(async (resolve, reject) => {
        let Amplicon = await exec('flexigraph/amplicon.js')
        let Oligo = await exec('flexigraph/oligo.js')
        let SIRNA = await exec('flexigraph/sirna.js')
        let SnpIndel = await exec('flexigraph/snpindel.js')
        let MutationAnnotation = await exec('flexigraph/mutation-annotation.js')
        let MGrid = await exec('flexigraph/grid.js')
        let shapes = await exec('flexigraph/gene-draw.js')
        let Annotation = await exec('flexigraph/annotation.js')
        let { Track, TrackRef } = await exec('baja/bio/track.js')
        let TrackLayer = await exec('baja/bio/track-layer.js')
        // Custom layer classes, by the `type` they save themselves under. A layer restored
        // as a plain TrackLayer keeps its data but loses its painter, and the generic
        // interval renderer then draws it at the layer box midpoint rather than on the
        // sequence -- the saved cis-regulatory plot jumping half way up the track.
        let LAYER_CLASSES = {};
        try { LAYER_CLASSES['CisLayer'] = await exec('baja/bio/splicing/cis-layer.js'); } catch (e) { }
        let RNASecondaryStructure = await exec('baja/structure/rna-secondary-structure-track.js')
        let TrackPlot = await exec('flexigraph/track-plot.js')

        // A COLLECTION THAT ARRIVED AS A STRING IS NOT A LIST OF CHARACTERS.
        //
        // Every collection here was read as `x && x.length > 0` and then iterated. A JSON
        // string passes that test -- it has a length -- and `for...of` then walks its
        // CHARACTERS, so the first thing the loader tried to annotate was the string "[",
        // and assigning a property to a string primitive throws. The error came out of the
        // render loop as an uncaught TypeError, which stops the update: the canvas is then
        // dead, and what the user sees is that scrolling has stopped working.
        //
        // So a string that parses to an array is accepted, and SAID OUT LOUD, because a
        // track whose annotations were saved as a string is a bug on the save side and
        // quietly repairing it on load is how that bug stays hidden. Anything else becomes
        // an empty list rather than a crash: a track that loads without its oligos can be
        // looked at and reported, one that throws takes the editor with it.
        const listOf = (v, what) => {
            if (v == null) return [];
            if (Array.isArray(v)) return v;
            if (typeof v === 'string') {
                let parsed = null;
                try { parsed = JSON.parse(v); } catch (e) { parsed = null; }
                if (Array.isArray(parsed)) {
                    console.warn('load-track: ' + what + ' arrived as a JSON string rather than '
                        + 'an array (' + parsed.length + ' items). It has been parsed, but '
                        + 'whatever saved this track wrote it that way.');
                    return parsed;
                }
            }
            console.warn('load-track: ' + what + ' is a ' + (typeof v)
                + ' and not a list; it has been left empty rather than read as one.');
            return [];
        };

        let foo = Object.assign(new Track(), js);
        if (js.sequence != null && js.sequence.length > 0) {
            foo.sequence = js.sequence;
        }
        const __layers = listOf(js.track_layers, 'track_layers');
        if (__layers.length > 0) {
            let tlayers = []
            for (let tl of __layers) {
                const LayerClass = (tl && LAYER_CLASSES[tl.type]) || TrackLayer;
                let track_layer = Object.assign(Object.create(LayerClass.prototype), tl)
                track_layer.svgs = []
                const __svgs = listOf(tl.svgs, 'a layer\'s svgs');
                if (__svgs.length > 0) {
                    for (let tli of __svgs) {
                        track_layer.svgs.push(tli)
                    }
                }

                let tann = []
                const __tann = listOf(tl.annotations, 'a layer\'s annotations');
                if (__tann.length > 0) {
                    for (let __a of __tann) {
                        __a.shapeFunction = getIon(shapes[__a.type])
                        tann.push(Object.assign(new Annotation(), __a))
                    }

                }
                track_layer.annotations = tann;

                track_layer.tgraph = Object.assign(new MGrid(), tl.tgraph)
                // Re-attach the back-reference a custom layer needs to reach the track's
                // own grid. Non-enumerable, so it is not written back out on the next save.
                try {
                    Object.defineProperty(track_layer, 'track',
                        { value: foo, enumerable: false, writable: true, configurable: true });
                } catch (e) { }
                tlayers.push(track_layer)
            }
            foo.track_layers = tlayers;
        }

        let annn = []
        const __ann = listOf(js.annotations, 'annotations');
        if (__ann.length > 0) {
            for (let a of __ann) {
                a.shapeFunction = getIon(shapes[a.type])
                annn.push(Object.assign(new Annotation(), a))
            }
        }

        let o = []
        const __olig = listOf(js.oligos, 'oligos');
        if (__olig.length > 0 && __olig[0]) {
            for (let a of __olig) {
                if (a != null) {

                    if (a.type === 'amplicon') {
                        let leftOligo = Object.assign(new Oligo(), a['left'])
                        let rightOligo = Object.assign(new Oligo(), a['right'])
                        let midOligo = Object.assign(new Oligo(), a['mid'])
                        let ampliconObject = Object.assign(new Amplicon(), a)
                        ampliconObject.left = leftOligo;
                        ampliconObject.mid = midOligo;
                        ampliconObject.right = rightOligo;
                        o.push(ampliconObject)
                    } else
                        if (a.type === 'siRNA') {
                            o.push(Object.assign(new SIRNA(), a))
                        } else
                            o.push(Object.assign(new Oligo(), a))
                }
            }
        }

        let sids = [];
        const __snps = listOf(js.snpindels, 'snpindels');
        if (__snps.length > 0 && __snps[0]) {
            for (let sid of __snps) {
                if (sid.type === 'mutation-annotation') {
                    sids.push(new MutationAnnotation(sid.type, sid.xi, sid.xf, sid.name, sid.phase, sid.transcriptStrand, sid.id))
                } else
                    sids.push(new SnpIndel(sid.type, sid.xi, sid.reference, sid.alternate, sid.phase, sid.transcriptStrand, sid.id))
            }
        }

        let struct = [];
        const __strs = listOf(js.structures, 'structures');
        if (__strs.length > 0 && __strs[0]) {
            for (let strc of __strs) {
                let rna = new RNASecondaryStructure(strc.name, strc.xi, strc.xf, strc.sequence, strc.strand);
                rna.pos = strc.pos;
                rna.tgraph.xi = strc.tgraph.xi;
                rna.tgraph.yi = strc.tgraph.yi;
                rna.anchorX = strc.anchorX;
                rna.anchorY = strc.anchorY;
                rna.tgraph.yi = strc.tgraph.yi;
                if (strc.designs)
                    rna.designs = strc.designs;

                let temp_grid = Object.assign(new MGrid(), strc.tgraph);
                rna.tgraph = temp_grid;
                struct.push(rna);
            }
        }

        let plots = []

        if (js.plots && js.plots.length > 0 && js.plots[0]) {
            for (let a of js.plots) {
                let tp = Object.assign(new TrackPlot(), a)

                if (a.mg != null) {
                    let amg = Object.assign(new MGrid(), a.mg);
                    tp.mg = amg;
                    plots.push(tp)
                }
            }
        }
        let temp_grid = Object.assign(new MGrid(), js.tgraph);
        foo.tgraph = temp_grid;
        foo.oligos = o;
        foo.snpindels = sids;
        foo.annotations = annn;
        foo.plots = plots;
        foo.structures = struct;
        if (js.trackRef && js.trackRef.track && js.trackRef.track.name) {
        }
        resolve(foo);
    });
}
