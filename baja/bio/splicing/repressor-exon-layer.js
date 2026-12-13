return new Promise(async (resolve, reject) => {
    let TrackLayer = await exec('baja/bio/track-layer.js');

    // REPRESSOR EXONS DRAWN AS POLYGONS OVER THE COVERAGE THAT FOUND THEM.
    //
    // A coverage bump in an intron is not yet an answer. What matters about it is whether
    // including it DESTROYS the message or CHANGES the protein, and that is a property of the
    // reading frame, so it is read from sequence and annotation and needs no perturbation.
    // This layer draws the verdict where the bump is, so it sits against the coverage it came
    // from rather than in a table somewhere else.
    //
    // HEIGHT IS CONFIDENCE, NOT ABUNDANCE. The coverage track already shows how much was
    // sequenced; a second height for the same thing would say nothing new. A polygon's height
    // is consequenceProbability, the weight the splice model put on the winning verdict after
    // the boundary pairs were summed over. A tall block is a call that holds whichever nearby
    // boundary the spliceosome used; a short one is a call that one base would overturn.
    //
    // SPLIT CALLS ARE DRAWN SPLIT. Where the verdict is under 0.9 the polygon is hatched
    // rather than solid, because "probably a repressor" and "a repressor" are different claims
    // and a reader should not have to open the label to tell them apart.
    //
    // DIRECTION CARRIES THE VERDICT. Repressor polygons hang BELOW the sequence line, the way
    // a decay layer reads, and switch polygons rise above it. Colour repeats it for anyone who
    // cannot use the direction: a repressor destroys the message, a switch changes the protein.
    //
    // Y GEOMETRY, as cis-layer.js found it the hard way. A track's X()/Y() return intermediate
    // world coordinates, not pixels, so the screen grid maps them a second time:
    //     x -> graph.X(tgraph.X(worldX)), y -> graph.Y(tgraph.Y(worldY))
    // Composing Y twice gives an INCREASING function, so a height off the baseline is negative
    // to rise and positive to fall. That is set explicitly below and not inferred.
    let RepressorExonLayer = class extends TrackLayer {
        type = 'RepressorExonLayer';
        exons = [];            // {x0, x1, consequence, probability, rbp, rbpProbability, label}
        amplitude = 0.72;      // a full-confidence polygon, as a fraction of the track height
        // Never label from the generic renderer. It falls back to the LAYER NAME for any
        // interval whose own text is empty, which prints the layer name once per exon. A big
        // finite number switches it off and survives a save, which Infinity does not: JSON
        // writes it as null and null falls back to 0.4.
        min_base_width_for_label = 1e9;

        constructor(name, xmin, xmax, track) {
            super(name, xmin, xmax);
            this.data_type = name;
            this.exons = [];
            this.trackRef = track || null;
        }

        addExon(x0, x1, consequence, probability, rbp, rbpProbability, label) {
            this.exons.push({
                x0: Math.min(+x0, +x1), x1: Math.max(+x0, +x1),
                consequence: consequence || 'unclassifiable',
                probability: isFinite(+probability) ? +probability : 0,
                rbp: rbp || 'no call',
                rbpProbability: isFinite(+rbpProbability) ? +rbpProbability : 0,
                label: label || ''
            });
            return this;
        }

        colorFor(consequence, probability) {
            // One hue per verdict, lightened as the call gets less certain, so confidence
            // reads twice: once in the height and once in the fill.
            const a = 0.25 + 0.55 * Math.max(0, Math.min(1, probability));
            if (consequence === 'repressor') return 'rgba(201,58,92,' + a.toFixed(2) + ')';
            if (consequence === 'switch') return 'rgba(38,122,166,' + a.toFixed(2) + ')';
            // An exon that changes no protein gets a color that claims nothing: it is grey, and
            // drawn flat on the line rather than below it, because hanging it below would say
            // the message is destroyed.
            if (consequence === 'no_change') return 'rgba(130,130,130,' + a.toFixed(2) + ')';
            return 'rgba(130,130,130,' + a.toFixed(2) + ')';
        }

        resolveGraph(args) {
            for (const a of (args || [])) if (a && typeof a.X === 'function' && typeof a.Y === 'function') return a;
            return (this.trackRef && this.trackRef.graph) || null;
        }

        trackGrid(args) {
            if (this.trackRef && this.trackRef.tgraph) return this.trackRef.tgraph;
            for (const a of (args || [])) if (a && a.tgraph) return a.tgraph;
            return null;
        }

        resolveCtx(args, graph) {
            for (const a of (args || [])) if (a && typeof a.fillRect === 'function') return a;
            return (graph && (graph.ctx || graph.context)) || null;
        }

        async draw(...a) { if (this.paint(a)) return; return super.draw(...a); }
        async drawPlot(...a) { if (this.paint(a)) return; return super.drawPlot(...a); }

        paint(args) {
            if (!this.visible) return true;
            if (!this.exons || !this.exons.length) return false;
            const graph = this.resolveGraph(args);
            const tg = this.trackGrid(args);
            if (!graph || !tg || typeof tg.Y !== 'function') return false;
            const ctx = this.resolveCtx(args, graph);
            if (!ctx) return false;

            const px = (x) => graph.X(tg.X(x));
            const py = (y) => graph.Y(tg.Y(y));
            const y0 = py(0);
            const ampPx = Math.abs(py(this.amplitude) - y0);

            try {
                for (const e of this.exons) {
                    const x = px(e.x0);
                    let w = px(e.x1) - x;
                    if (Math.abs(w) < 2) w = (w < 0 ? -2 : 2);     // visible when zoomed out
                    const flat = (e.consequence === 'no_change');
                    const h = flat ? Math.max(2, ampPx * 0.06)
                                   : ampPx * Math.max(0.12, e.probability);
                    // Repressor hangs below the sequence line, switch rises above it, and an
                    // exon that changes no protein straddles it.
                    const up = (e.consequence === 'switch');
                    const top = flat ? (y0 - h / 2) : (up ? (y0 - h) : y0);
                    ctx.fillStyle = this.highlight ? 'magenta' : this.colorFor(e.consequence, e.probability);
                    ctx.fillRect(x, top, w, h);
                    // A call one base could overturn is hatched, not solid.
                    if (e.probability < 0.9) {
                        ctx.save();
                        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
                        ctx.lineWidth = 1;
                        ctx.beginPath();
                        for (let q = 0; q < Math.abs(w) + h; q += 4) {
                            ctx.moveTo(x + q, top + h);
                            ctx.lineTo(x + q - h, top);
                        }
                        ctx.save();
                        ctx.beginPath();
                        ctx.rect(Math.min(x, x + w), top, Math.abs(w), h);
                        ctx.clip();
                        ctx.stroke();
                        ctx.restore();
                        ctx.restore();
                    }
                    // The label goes on the polygon only where there is room for it; the
                    // status line and the hover carry it otherwise.
                    if (Math.abs(w) > 46 && e.label) {
                        ctx.save();
                        ctx.fillStyle = 'rgba(20,20,20,0.92)';
                        ctx.font = '10px sans-serif';
                        ctx.textBaseline = up ? 'bottom' : 'top';
                        ctx.fillText(e.label, Math.min(x, x + w) + 3, up ? top - 1 : top + h + 1);
                        ctx.restore();
                    }
                }
                // The sequence line across the drawn span, so the two directions read against
                // a baseline rather than floating.
                const span = this.exons.reduce((acc, e) => [Math.min(acc[0], e.x0), Math.max(acc[1], e.x1)],
                    [Infinity, -Infinity]);
                ctx.fillStyle = 'rgba(128,128,128,0.45)';
                ctx.fillRect(px(span[0]), y0 - 0.5, px(span[1]) - px(span[0]), 1);
            } catch (e) {
                console.log('RepressorExonLayer paint error: ' + e);
                return false;
            }
            return true;
        }
    };

    // Several code paths rebuild a layer as a plain object: copyLayers on save, a reload from
    // JSON. Without this it comes back as a base TrackLayer and paints nothing.
    RepressorExonLayer.hydrate = (obj) => {
        try {
            if (!obj || obj.type !== 'RepressorExonLayer') return obj;
            Object.setPrototypeOf(obj, RepressorExonLayer.prototype);
            const defaults = new RepressorExonLayer('', 0, 1, null);
            for (const k of ['amplitude', 'min_base_width_for_label']) {
                if (obj[k] === undefined) obj[k] = defaults[k];
            }
            if (!Array.isArray(obj.exons)) obj.exons = [];
        } catch (e) { }
        return obj;
    };

    resolve(RepressorExonLayer);
});
