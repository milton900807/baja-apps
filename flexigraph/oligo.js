function () {

    return new Promise(async (resolve, reject) => {
        let chem_draw = await exec('flexigraph/chem-draw.js')

        const SIRNA = await exec('flexigraph/sirna.js')
        let Amplicon = await exec('flexigraph/amplicon.js')

        const ASO = await exec('baja/chem/structure/ASO.js')

        function createUniqueIntegerId() {
            return uniqueInt();
        }

        let Oligo = class Oligo {

            name;
            id;
            xi;
            xf;
            y;

            color = 'navy';
            detailedShapeFunction = null;
            shapeFunction = null;
            annotations;
            strand;
            type = 'aso';
            structure = '';
            linkSnpindels = [];
            synthesisSequence = null;
            filter = null;
            filterexp = [];
            ruleexp = [];
            offtarget = null;
            offtargetsymbols = null;
            mismatch = [];
            // Draw the TARGET sequence letters over the body even for a bead-rendered type.
            // Off by default: only a design that means it turns this on.
            showTargetSequence = false;
            selected = false;
            percent_control;
            sequence;
            highlight__ = false;
            libID = null;
            showOfftargets = true;   // track-level show/hide toggle (propagated by the track each draw)
            // True only once off-targets have actually been RUN for this oligo (set by the
            // runners, e.g. run-off-targets.js, and by draw() when a result is assigned).
            // Gates the "0" (searched-but-empty) badge so an oligo that was never searched
            // shows NO off-target label — letting the user see which oligos have been run.
            offtargetsRun = false;
            status;
            regid = -1;
            tm = null;

            // General label system
            showLabel = false;
            labelAttribute = null;       // examples: "id", "status", "tm.adjusted_tm_c", "name"
            labelPrefix = "";            // examples: "Tm: "
            labelOffsetY = 0;            // centered on oligo by default
            labelTextColor = "maroon";
            labelFillColor = "white";
            labelStrokeColor = "black";
            labelFont = "10px Arial";

            constructor(type, name, structure, xi, xf, y) {
                this.y = y;

                if (!this.id) {
                    this.id = createUniqueIntegerId();
                }
                if (!this.date) {
                    this.date = new Date().getTime().toString() + '.' + Math.random().toString().replace('.', '');
                }

                this.structure = structure;
                this.type = type;
                this.name = name;
                this.sequence = name;
                this.xi = xi;
                this.xf = xf;
            }

            setY(y) {
                this.y = y;
            }

            getWidth() {
                return Math.abs(this.xf - this.xi);
            }

            getHeight() {
                return 0.112;
            }

            hashOligo() {
                let hash = 0;
                let chr = null;

                if (
                    this.sequence == undefined ||
                    this.sequence == null ||
                    this.sequence.length === 0
                ) {
                    return hash;
                }

                for (let i = 0; i < this.sequence.length; i++) {
                    chr = this.sequence.charCodeAt(i);
                    hash = ((hash << 5) - hash) + chr;
                    hash |= 0;
                }

                return hash;
            }

            over(x, y, graph, tgraph) {
                let scx = graph.X(x);
                let scy = graph.Y(y);
                let scxi = graph.X(tgraph.X(this.xi));
                let scxf = graph.X(tgraph.X(this.xf));
                let scyy = graph.Y(tgraph.Y(this.y));

                if (scy + 5 > scyy && scy - 5 < scyy) {
                    if (scx >= scxi && scx <= scxf) {
                        return true;
                    }
                }
                return false;
            }

            setSelected(v) {
                this.selected = v;
            }

            inAnnotation(x, y, graph, tgraph) {
                if (!graph || !tgraph) {
                    return;
                }

                let scx = graph.X(x);
                let scy = graph.Y(y);
                let scxi = graph.X(tgraph.X(this.xi));
                let scxf = graph.X(tgraph.X(this.xf));
                let scyy = graph.Y(tgraph.Y(this.y));

                if (scy + 5 > scyy && scy - 5 < scyy) {
                    if (scx >= scxi && scx <= scxf) {
                        return true;
                    }
                }
                return false;
            }

            setColor(color) {
                this.color = color;
            }

            setLabelAttribute(attributePath, opts = {}) {
                this.labelAttribute = attributePath;
                this.showLabel = !!attributePath;

                if (opts.prefix !== undefined) this.labelPrefix = opts.prefix;
                if (opts.offsetY !== undefined) this.labelOffsetY = opts.offsetY;
                if (opts.textColor !== undefined) this.labelTextColor = opts.textColor;
                if (opts.fillColor !== undefined) this.labelFillColor = opts.fillColor;
                if (opts.strokeColor !== undefined) this.labelStrokeColor = opts.strokeColor;
                if (opts.font !== undefined) this.labelFont = opts.font;
            }

            clearLabelAttribute() {
                this.showLabel = false;
                this.labelAttribute = null;
                this.labelPrefix = "";
            }

            getAttributeValue(path) {
                if (!path || typeof path !== "string") return undefined;

                const parts = path.split(".");
                let current = this;

                for (const part of parts) {
                    if (current == null || typeof current !== "object") {
                        return undefined;
                    }
                    current = current[part];
                }

                return current;
            }

            getDisplayLabelValue() {
                if (!this.showLabel || !this.labelAttribute) {
                    return null;
                }

                const value = this.getAttributeValue(this.labelAttribute);

                if (value == null) return null;

                if (typeof value === "object") {
                    try {
                        return this.labelPrefix + JSON.stringify(value);
                    } catch {
                        return this.labelPrefix + String(value);
                    }
                }

                const text = String(value).trim();
                if (!text) return null;

                return this.labelPrefix + text;
            }

            highlight(delay, color) {
                const c = color || 'magenta';
                this.highlight__ = c;

                // A compound that just LANDED (a long magenta highlight, as fired on add) sets off
                // a one-shot expanding burst AND blinks a couple of times before fading, so the user
                // can see where it landed. Brief hover highlights (short delay) don't burst/blink.
                if (c === 'magenta' && delay && delay >= 1200) {
                    try { this.landingBurst('magenta'); } catch (e) { }
                    try { this.__blinkHighlight(c, delay); } catch (e) { this.highlight__ = false; }
                    return;
                }

                if (delay && delay > 0) {
                    setTimeout(() => {
                        this.highlight__ = false;
                    }, delay);
                }
            }

            // Blink the landing glow on/off a few times over `delay` ms, ending faded (off).
            __blinkHighlight(color, delay) {
                const wake = () => { try { const g = (typeof CurrentLayout !== 'undefined' && CurrentLayout.getStashed) ? CurrentLayout.getStashed('graph') : null; if (g && g.wake) g.wake(); } catch (e) { } };
                const onPhases = 3;                 // number of ON flashes
                const total = onPhases * 2;         // on/off steps
                const period = Math.max(180, Math.floor(delay / total));
                let n = 0;
                const step = () => {
                    this.highlight__ = (n % 2 === 0) ? color : false;   // even = on, odd = off
                    wake();
                    n++;
                    if (n < total) setTimeout(step, period);
                    else { this.highlight__ = false; wake(); }
                };
                step();
            }

            // Start a one-shot expanding "landing burst" centerd on the compound (see draw()).
            landingBurst(color) {
                try { this.__burstT0 = Date.now(); this.__burstColor = color || 'magenta'; this.__burstMs = 2200; } catch (e) { }
            }

            async draw(graph, tgraph, y) {
                if (!graph || !graph.canvas) {
                    return;
                }
                // Per-monomer hit geometry is only valid for the frame that drew it. Cleared
                // here and re-set by the polymer renderer, so a compound that is no longer
                // drawn as molecules -- zoomed out, or drawn by a shape that has no monomers
                // -- cannot leave a stale hit box behind for a click to land on.
                this.__chemGeom = null;
                this.__screenBox = null;

                if (this.y != null) {
                    y = this.y;
                }

                const ctx = graph.canvas.getCTX();
                if (!ctx) {
                    return;
                }

                // The shape for this compound's type -- and a REAL fallback when there is
                // none. Missing key used to mean the draw below fell through to a bare
                // graph.drawLine in this.color, which for a compound with no color set is a
                // black line: no beads, no sugars, no linkers, nothing that says what it is.
                //
                // chem_draw has keys for gapmer / aso / steric_blocking_aso / siRNA and not
                // for everything a designer or an importer can produce, and a type that only
                // differs by case or by a hyphen ('ASO', 'steric-blocking-aso') misses too.
                // So: normalise the lookup, then fall back to the ASO polymer, which draws
                // whatever the HELM in `structure` actually says -- sugars, bases and the
                // PS/PO linkages -- rather than to a line that says nothing.
                //
                // The polymer is the right fallback rather than a neutral one: every
                // single-stranded oligo in this app is that polymer, and one whose type this
                // file has not heard of is far more likely to be a variant spelling of one of
                // them than something that should render as a stick.
                // Say which type had no shape, once per type per session. A compound that
                // renders as a plain line is a question this file cannot answer on its own --
                // it depends what the thing that created it set as the type -- and without
                // this the only way to find out is to guess.
                if (!this.__warnNoShape) {
                    this.__warnNoShape = () => {
                        try {
                            const t = '' + (this.type == null ? '(none)' : this.type);
                            window.__bajaNoShape = window.__bajaNoShape || {};
                            if (window.__bajaNoShape[t]) return;
                            window.__bajaNoShape[t] = 1;
                            console.warn('[chem-draw] no shape for oligo type ' + JSON.stringify(t)
                                + ' and no structure to draw from - rendered as a plain line.');
                        } catch (e) { }
                    };
                }
                if (!this.shapeFunction || !this.detailedShapeFunction) {
                    const __key = (t, suffix) => {
                        const raw = '' + (t == null ? '' : t);
                        if (chem_draw[raw + suffix]) return raw + suffix;
                        const norm = raw.toLowerCase().replace(/[\s-]+/g, '_');
                        for (const k of Object.keys(chem_draw)) {
                            const kn = k.toLowerCase();
                            if (kn === norm + suffix) return k;
                        }
                        return null;
                    };
                    const __shape = (suffix, thin) => {
                        const k = __key(this.type, suffix);
                        if (k) return getIon(chem_draw[k]);
                        // Unknown type: the ASO polymer, but only for a compound that HAS
                        // chemistry to draw. With a HELM there is a real answer and a line is
                        // hiding it; without one the polymer would be inventing a backbone,
                        // and a primer or a marker is better left as the mark it was.
                        if (this.structure) return getIon(chem_draw[thin ? 'aso.detailed' : 'aso']);
                        return null;
                    };
                    if (!this.shapeFunction) this.shapeFunction = __shape('', false);
                    if (!this.detailedShapeFunction) this.detailedShapeFunction = __shape('.detailed', true);
                }

                const screenX1 = graph.X(tgraph.X(this.xi));
                const screenX2 = graph.X(tgraph.X(this.xf));
                const screenY = graph.Y(tgraph.Y(y));
                const screenMidX = (screenX1 + screenX2) / 2;

                // WHERE THIS COMPOUND IS ON SCREEN, recorded for EVERY compound whatever
                // shape draws it. __chemGeom (set by the polymer renderer) is richer but
                // only exists for the shapes that draw monomers; this box is the floor, so
                // a click can always be resolved against the compound the user can see.
                // Written before any of the early returns below for the same reason.
                try {
                    this.__screenBox = {
                        x1: Math.min(screenX1, screenX2),
                        x2: Math.max(screenX1, screenX2),
                        sy: screenY,
                        at: Date.now(),
                    };
                } catch (e) { }

                // Don't draw anything that isn't on the screen: if this oligo's whole span
                // (plus a margin for badges/labels that extend past the body) is off-canvas,
                // skip it entirely — a huge saving when zoomed in with many oligos loaded.
                const _cw = (ctx.canvas && ctx.canvas.width) || 1e9;
                const _ch = (ctx.canvas && ctx.canvas.height) || 1e9;
                const _loX = Math.min(screenX1, screenX2), _hiX = Math.max(screenX1, screenX2);
                const _mgn = 140;
                if (_hiX < -_mgn || _loX > _cw + _mgn || screenY < -_mgn || screenY > _ch + _mgn) return;

                // Selected oligos get a pulsing background glow. The pulse (0..1) is
                // computed by the genegraph redraw loop (graph.__pulse) at 1 cycle/sec
                // for its 100ms/10fps refresh; the loop is kept awake while selected.
                if ((this.selected || this.highlight__) && ctx) {
                    const pulse = (typeof graph.__pulse === 'number') ? graph.__pulse : 0.6;
                    const x0 = Math.min(screenX1, screenX2), x1 = Math.max(screenX1, screenX2);
                    const cx = (x0 + x1) / 2;
                    const rx = Math.max((x1 - x0) / 2 + 10, 16) + 6 * pulse;
                    const ry = 14 + 6 * pulse;
                    const alpha = 0.12 + 0.5 * pulse;   // pulse ~0.12 .. ~0.62
                    // Match the glow to the oligo's highlight color (falls back to the
                    // cyan "selected" color when there is no explicit highlight color).
                    const toRGB = (c) => {
                        if (typeof c !== 'string') return null;
                        const s = c.trim().toLowerCase();
                        const named = { magenta: [255, 0, 255], purple: [155, 48, 255], cyan: [0, 255, 255], red: [255, 0, 0], maroon: [128, 0, 0], navy: [10, 37, 64], yellow: [255, 230, 0], lime: [0, 255, 0], green: [0, 128, 0], orange: [255, 165, 0] };
                        if (named[s]) return named[s];
                        let m = s.match(/^#([0-9a-f]{3})$/);
                        if (m) { const h = m[1]; return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]; }
                        m = s.match(/^#([0-9a-f]{6})$/);
                        if (m) { const h = m[1]; return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
                        m = s.match(/^rgba?\(([^)]+)\)/);
                        if (m) { const p = m[1].split(',').map((x) => parseFloat(x)); return [p[0] || 0, p[1] || 0, p[2] || 0]; }
                        return null;
                    };
                    const hlColor = (typeof this.highlight__ === 'string' && this.highlight__) ? this.highlight__ : '#1aa3bd';
                    const rgb = toRGB(hlColor) || [26, 163, 189];
                    ctx.save();
                    ctx.shadowColor = 'transparent';
                    ctx.shadowBlur = 0;
                    const grad = ctx.createRadialGradient(cx, screenY, 2, cx, screenY, rx);
                    grad.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`);   // highlight-colored core
                    grad.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
                    ctx.fillStyle = grad;
                    ctx.beginPath();
                    ctx.ellipse(cx, screenY, rx, ry, 0, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.restore();
                }

                // One-shot "landing burst": an expanding, fading ring at a DECENT fixed screen
                // size (independent of zoom) so a just-placed compound is easy to spot even when
                // zoomed way out. Triggered by landingBurst() when a compound is added/mapped.
                if (this.__burstT0 && ctx) {
                    const __el = Date.now() - this.__burstT0;
                    const __ms = this.__burstMs || 950;
                    if (__el >= 0 && __el < __ms) {
                        // A REPEATING pulse -- three expanding rings over the burst -- sized in
                        // SCREEN pixels, so a compound that just landed is obvious even at
                        // whole-transcript zoom where the compound itself is a sliver. One brief
                        // ring was easy to miss; three, fading out, are not.
                        const __cycles = 3;
                        const __life = __el / __ms;                                // 0..1 overall
                        const __p = (__life * __cycles) % 1;                       // 0..1 within a ring
                        const __a = (1 - __p) * (1 - __life);                      // ring alpha, fading over the burst
                        const __named = { magenta: [255, 0, 255], cyan: [0, 255, 255], lime: [0, 255, 0], orange: [255, 165, 0], red: [255, 0, 0] };
                        const __c = __named[('' + (this.__burstColor || 'magenta')).toLowerCase()] || [255, 0, 255];
                        const __bx = screenMidX, __by = screenY;
                        const __R = 26 + 74 * __p;                                 // 26 -> 100 px each pulse
                        ctx.save();
                        ctx.shadowColor = `rgba(${__c[0]},${__c[1]},${__c[2]},${0.85 * __a})`;
                        ctx.shadowBlur = 22;
                        const __g = ctx.createRadialGradient(__bx, __by, 2, __bx, __by, __R);
                        __g.addColorStop(0, `rgba(${__c[0]},${__c[1]},${__c[2]},${0.42 * __a})`);
                        __g.addColorStop(1, `rgba(${__c[0]},${__c[1]},${__c[2]},0)`);
                        ctx.fillStyle = __g; ctx.beginPath(); ctx.arc(__bx, __by, __R, 0, Math.PI * 2); ctx.fill();
                        ctx.lineWidth = Math.max(1.5, 5 * __a);
                        ctx.strokeStyle = `rgba(${__c[0]},${__c[1]},${__c[2]},${0.95 * __a})`;
                        ctx.beginPath(); ctx.arc(__bx, __by, __R, 0, Math.PI * 2); ctx.stroke();
                        const __R2 = 12 + 44 * __p;
                        ctx.strokeStyle = `rgba(${__c[0]},${__c[1]},${__c[2]},${0.7 * __a})`;
                        ctx.beginPath(); ctx.arc(__bx, __by, __R2, 0, Math.PI * 2); ctx.stroke();
                        ctx.restore();
                        try { if (graph.wake) graph.wake(); } catch (e) { }
                    } else { this.__burstT0 = null; }
                }

                // Targeting "gunsight" reticle drawn on the oligo currently being run
                // through off-target search (set/cleared by run-off-targets.js). A red
                // crosshair — concentric rings + N/S/E/W ticks + center dot — that pulses.
                if (this.__gunsight && ctx) {
                    const gx = screenMidX, gy = screenY;
                    const pulse = (typeof graph.__pulse === 'number') ? graph.__pulse : 0.6;
                    const R = 20 + 3 * pulse;
                    const Ri = R * 0.45;
                    ctx.save();
                    ctx.strokeStyle = '#ff3b30';
                    ctx.lineWidth = 2;
                    ctx.shadowColor = 'rgba(255,59,48,0.9)';
                    ctx.shadowBlur = 8;
                    ctx.beginPath(); ctx.arc(gx, gy, R, 0, Math.PI * 2); ctx.stroke();       // outer ring
                    ctx.beginPath(); ctx.arc(gx, gy, Ri, 0, Math.PI * 2); ctx.stroke();      // inner ring
                    const tk = 8;   // tick length beyond the outer ring
                    ctx.beginPath();
                    ctx.moveTo(gx - R - tk, gy); ctx.lineTo(gx - Ri, gy);   // W
                    ctx.moveTo(gx + Ri, gy); ctx.lineTo(gx + R + tk, gy);   // E
                    ctx.moveTo(gx, gy - R - tk); ctx.lineTo(gx, gy - Ri);   // N
                    ctx.moveTo(gx, gy + Ri); ctx.lineTo(gx, gy + R + tk);   // S
                    ctx.stroke();
                    ctx.shadowBlur = 0;
                    ctx.fillStyle = '#ff3b30';
                    ctx.beginPath(); ctx.arc(gx, gy, 2.5, 0, Math.PI * 2); ctx.fill();       // center dot
                    ctx.restore();
                }

                const screencell = graph.screenWidth(tgraph.screenWidth(1));

                const drawCenteredOvalLabel = (text, offsetY = 0, opts = {}) => {
                    if (text == null) return;

                    const label = String(text).trim();
                    if (!label) return;

                    const {
                        font = "10px Arial",
                        textColor = "navy",
                        fillColor = "white",
                        strokeColor = "black",
                        paddingX = 10,
                        paddingY = 5,
                        minWidth = 24,
                    } = opts;

                    ctx.save();
                    ctx.shadowBlur = 0;
                    ctx.font = font;

                    const textWidth = Math.max(minWidth, ctx.measureText(label).width);
                    const textHeight = parseInt(font, 10) || 10;

                    // Integer-align the center so the curve doesn't straddle sub-pixels.
                    const cx = Math.round(screenMidX);
                    const cy = Math.round(screenY + offsetY);
                    const rx = textWidth / 2 + paddingX;
                    const ry = textHeight / 2 + paddingY;

                    // Draw the border as a FILLED ellipse (a slightly larger fill behind
                    // the body) rather than a thin curved stroke — a 1px curved stroke on
                    // a non-HiDPI canvas looks jagged/pixelated, whereas a filled edge
                    // antialiases cleanly at any zoom.
                    ctx.beginPath();
                    ctx.fillStyle = strokeColor;
                    ctx.ellipse(cx, cy, rx + 1, ry + 1, 0, 0, 2 * Math.PI);
                    ctx.fill();

                    ctx.beginPath();
                    ctx.fillStyle = fillColor;
                    ctx.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI);
                    ctx.fill();

                    ctx.fillStyle = textColor;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText(label, cx, cy);

                    ctx.restore();
                };

                // Professional off-target count badge — a centered rounded pill with a soft shadow,
                // a small target dot and clean typography (selected → red accent).
                const drawOffTargetBadge = (count, offsetY = 0) => {
                    if (count == null) return;
                    const label = String(count).trim();
                    if (!label) return;
                    const sel = this.selected;
                    ctx.save();
                    ctx.shadowBlur = 0;
                    ctx.font = '600 10px "Segoe UI", system-ui, Arial, sans-serif';
                    const __rr = (c, x, y, w, h, r) => {
                        if (c.roundRect) { c.beginPath(); c.roundRect(x, y, w, h, r); return; }
                        c.beginPath();
                        c.moveTo(x + r, y);
                        c.arcTo(x + w, y, x + w, y + h, r);
                        c.arcTo(x + w, y + h, x, y + h, r);
                        c.arcTo(x, y + h, x, y, r);
                        c.arcTo(x, y, x + w, y, r);
                        c.closePath();
                    };
                    const tw = ctx.measureText(label).width;
                    const dot = 5, padL = 7, padR = 8, gap = 5, bh = 16;
                    const bw = padL + dot + gap + tw + padR;
                    const bx = Math.round(screenMidX - bw / 2);
                    const by = Math.round(screenY + offsetY - bh / 2);
                    ctx.shadowColor = 'rgba(8,22,38,0.35)';
                    ctx.shadowBlur = 5;
                    ctx.shadowOffsetY = 1;
                    __rr(ctx, bx, by, bw, bh, bh / 2);
                    ctx.fillStyle = sel ? '#c0392b' : '#0f3a4d';
                    ctx.fill();
                    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
                    ctx.lineWidth = 1;
                    ctx.strokeStyle = sel ? '#e06a5c' : '#1aa3bd';
                    __rr(ctx, bx + 0.5, by + 0.5, bw - 1, bh - 1, (bh - 1) / 2);
                    ctx.stroke();
                    ctx.beginPath();
                    ctx.fillStyle = sel ? '#ffd7d0' : '#4fd0e6';
                    ctx.arc(bx + padL + dot / 2, by + bh / 2, dot / 2, 0, 2 * Math.PI);
                    ctx.fill();
                    ctx.fillStyle = '#eaf6f9';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(label, bx + padL + dot + gap, by + bh / 2 + 0.5);
                    // Remember the badge's screen rect so a click on it opens the stats popup.
                    this.__otBadge = { x: bx, y: by, w: bw, h: bh };
                    ctx.restore();
                };

                if (screencell > 1) {
                    // A duplicate-sequence compound used to take an early branch here and
                    // render as a maroon stick INSTEAD of its body -- no sugars, no bases, no
                    // backbone, no span. Marking a repeat by deleting the compound takes away
                    // exactly what you need to judge whether the repeat matters: its length,
                    // where it sits, its wing/gap pattern, its chemistry.
                    //
                    // It draws normally now and says so in a label, the way an
                    // amplicon overlap does.
                    if (this.shapeFunction) {
                        this.shapeFunction(
                            graph,
                            tgraph.X(this.xi),
                            tgraph.X(this.xf),
                            tgraph.Y(y),
                            this.__overlapsAmplicon ? "magenta" : this.color,
                            this.structure,
                            // The compound itself, so the polymer renderer can record where it
                            // put each monomer (this.__chemGeom) and draw the selected one.
                            // Without it a click on a sugar has nothing to resolve against.
                            this
                        );
                    } else {
                        // Reached only by a compound with no chemistry AND no shape for its
                        // type. this.color is often unset on those, and drawLine with an
                        // undefined color paints BLACK -- a 1px black line that reads as a
                        // stray mark rather than a compound. Teal is the app's oligo color.
                        await graph.drawLine(
                            tgraph.X(this.xi),
                            tgraph.Y(y),
                            tgraph.X(this.xf),
                            tgraph.Y(y),
                            this.__overlapsAmplicon ? "magenta" : (this.color || '#159a91'),
                            2,
                            "round"
                        );
                        this.__warnNoShape();
                    }

                    // Oligo overlaps an amplicon on this track — warn: magenta body (above)
                    // plus a warning label so it's unmistakable.
                    if (this.__overlapsAmplicon) {
                        drawCenteredOvalLabel("⚠ overlaps amplicon", -40, {
                            font: "10px Arial",
                            textColor: "magenta",
                            fillColor: "white",
                            strokeColor: "magenta",
                        });
                    }

                    // The same sequence is on this track more than once. Worth saying: two
                    // compounds that synthesise identically are one compound ordered twice,
                    // and at a glance on a crowded track they look like two results.
                    //
                    // Stacked ABOVE the amplicon warning rather than over it, so a compound
                    // that is both keeps both -- they are independent problems.
                    if (this.__dupSeq) {
                        drawCenteredOvalLabel("⚠ duplicate sequence", this.__overlapsAmplicon ? -58 : -40, {
                            font: "10px Arial",
                            textColor: "#a1121f",
                            fillColor: "white",
                            strokeColor: "#a1121f",
                        });
                    }

                    if (this.type && this.type.startsWith("deprecated")) {
                        drawCenteredOvalLabel("Deprecated", -26, {
                            font: "11px Arial",
                            textColor: "red",
                            fillColor: "white",
                            strokeColor: "red",
                        });
                    }

                    // Migrate any accessor-era backing field, then ALWAYS show the
                    // off-target markers whenever an off-target result is present —
                    // assigning an off-target implies it should be displayed, even for
                    // oligos loaded from a saved state with showOfftargets=false.
                    if (this._offtarget != null && this.offtarget == null) this.offtarget = this._offtarget;
                    if (this.offtarget != null) { this.showOfftargets = true; this.offtargetsRun = true; }

                    // Only surface off-targets once the oligo is actually drawn as a polymer.
                    // When zoomed out it renders as a plain line (per/screencell < 3.2), and the
                    // off-target badge/labels are suppressed at that scale.
                    // Only show the off-target count when the track SEQUENCE is visible (zoomed in
                    // enough to draw base letters, screencell > 5) — hide it when zoomed out.
                    const _offtargetVisible = screencell > 5;
                    this.__otBadge = null;   // screen rect of the count badge (for click → stats)
                    if (_offtargetVisible && this.showOfftargets && this.offtarget != null) {
                        if (Array.isArray(this.offtarget)) {
                            // Gene-name annotations only draw once the track is zoomed in
                            // enough to render the sequence target (screencell > 5, the
                            // same threshold the track uses to draw base letters).
                            if (screencell > 5 && this.offtargetsymbols && this.offtargetsymbols.length > 0) {
                                // Comma-delimited on a single line above the oligo — not
                                // fanned in an arc (which overlaps when there are several).
                                // Show at most the first 10 genes, then "…" (avoid a runaway line).
                                const __syms = this.offtargetsymbols
                                    .map((s) => String(s).trim())
                                    .filter(Boolean);
                                const symText = __syms.slice(0, 10).join(", ") + (__syms.length > 10 ? ", …" : "");
                                if (symText) {
                                    ctx.save();
                                    ctx.shadowBlur = 0;
                                    ctx.font = "10px Arial";
                                    ctx.fillStyle = "navy";
                                    ctx.textAlign = "center";
                                    ctx.textBaseline = "middle";
                                    ctx.fillText(symText, screenMidX, screenY - 30);
                                    ctx.restore();
                                }
                            }

                            // Badge shows the OFF-TARGET COUNT (number of hit sites), NOT the number
                            // of distinct genes/symbols.
                            const hitN = this.offtarget.length;
                            drawOffTargetBadge(hitN, -12);
                        } else if (typeof this.offtarget === "string") {
                            // Large-count case: this.offtarget is the raw hit-count string (>1000).
                            const strN = (parseInt(this.offtarget, 10) || this.offtarget);
                            drawOffTargetBadge(strN, -12);
                        }
                    } else if (_offtargetVisible && this.showOfftargets && this.offtargetsRun && this.offtarget == null) {
                        // Searched, but the off-target result came back NULL — the oligo could not be
                        // searched (genome/strand not indexed, or a per-oligo failure). This is "not
                        // determined", NOT a genuine zero (a real 0-hit result is stored as "0" and
                        // draws "0" via the string branch above), so show N/A. Only when off-targets
                        // were actually RUN (offtargetsRun); an oligo never searched shows no label.
                        drawCenteredOvalLabel('NA', -12, {
                            font: "10px Arial",
                            textColor: "#b45309",
                            fillColor: "white",
                            strokeColor: "#b45309",
                        });
                    }
                } else {
                    if (this.detailedShapeFunction) {
                        this.detailedShapeFunction(
                            graph,
                            tgraph.X(this.xi),
                            tgraph.X(this.xf),
                            tgraph.Y(y),
                            this.__overlapsAmplicon ? "magenta" : this.color,
                            this.structure,
                            // The compound itself, so the polymer renderer can record where it
                            // put each monomer (this.__chemGeom) and draw the selected one.
                            // Without it a click on a sugar has nothing to resolve against.
                            this
                        );
                    } else {
                        // Reached only by a compound with no chemistry AND no shape for its
                        // type. this.color is often unset on those, and drawLine with an
                        // undefined color paints BLACK -- a 1px black line that reads as a
                        // stray mark rather than a compound. Teal is the app's oligo color.
                        await graph.drawLine(
                            tgraph.X(this.xi),
                            tgraph.Y(y),
                            tgraph.X(this.xf),
                            tgraph.Y(y),
                            this.__overlapsAmplicon ? "magenta" : (this.color || '#159a91'),
                            2,
                            "round"
                        );
                        this.__warnNoShape();
                    }
                }

                // General centered label: any attribute path on the oligo. Hidden by
                // default; enabled globally via graph.showOligoLabels (toggle in the
                // Oligos menu).
                //
                // WHY flagReason IGNORES THAT TOGGLE.
                //
                // The reason a compound is red is not one of its attributes, it is the
                // warning that explains the color. Behind an off-by-default toggle, the red
                // said "something is wrong" and nothing said what -- the reader has to find a
                // menu before the drawing will tell them why it is warning them. Score, name
                // and every other attribute stay behind the toggle; this one does not.
                //
                // ...BUT ONLY WHILE THERE IS ROOM FOR IT. The reason is a sentence -- "Low
                // score -30 - GC 21.4%, Tm 34.0C, repetitive" is about 250 px of text -- and
                // the compound it describes shrinks with the zoom. Once a design is small
                // enough to see whole, which is exactly when you look for the bad ones, every
                // red compound was drawing a label several times its own width, and twenty of
                // them stacked into a wall that hid the track, the scores and each other. The
                // colour already says which ones are bad; the sentence says why, and why is a
                // question you ask one compound at a time.
                //
                // So the label is drawn while the compound is wide enough to carry it and
                // dropped below that, leaving the colour. Measured as the compound's own
                // width in pixels rather than a zoom level, because that is the thing the
                // label has to fit against. Further out again, where track-flexi draws each
                // compound as a line, __drawFlagLabels takes over and shows the worst few
                // with leader lines and a count of the rest.
                const FLAG_MIN_PX = 90;         // a 20-mer at ~4.5 px per base
                let __flagWidth = 0;
                try { __flagWidth = Math.abs(graph.X(tgraph.X(this.xf)) - graph.X(tgraph.X(this.xi))); } catch (e) { __flagWidth = 0; }
                const __flagged = this.labelAttribute === 'flagReason' && this.flagReason
                    && __flagWidth >= FLAG_MIN_PX;
                // ---- THE AS BADGE ----------------------------------------------------------
                // An allele-selective compound binds the mutant copy and not the wild-type one:
                // its target is the sequence under it with the variant's alternate allele
                // written in. That is the single most important thing about a compound on a
                // canvas full of them, and until now it could only be found by running a
                // selection and reading a count.
                //
                // The verdict is NOT computed here. baja/bio/compound-target-match.js settles
                // it -- reading the sequences, walking the variants under the compound and
                // resolving an allele frame per variant -- and leaves __alleleSelective behind.
                // Doing that per frame would be absurd; reading a flag is free.
                //
                // Drawn only when TRUE. A compound that was judged not selective gets no badge
                // rather than a negative one, and a compound the question could not be answered
                // for carries no flag at all, so nothing is asserted about it either way. The
                // badge goes at the right-hand end so it does not sit over the bases, and it is
                // dropped when the compound is too narrow to carry it, like every other label
                // here.
                if (this.__alleleSelective === true && __flagWidth >= 34) {
                    try {
                        ctx.save();
                        ctx.shadowBlur = 0;
                        ctx.font = 'bold 9px Arial';
                        const t = 'AS';
                        const tw = ctx.measureText(t).width;
                        const padX = 4, h = 13;
                        const w = tw + padX * 2;
                        const x = Math.round(Math.max(screenX1, screenX2)) + 5;
                        const yTop = Math.round(screenY - h / 2);
                        ctx.beginPath();
                        if (ctx.roundRect) ctx.roundRect(x, yTop, w, h, 3);
                        else ctx.rect(x, yTop, w, h);
                        ctx.fillStyle = '#7c3aed';           // violet: not the red a flag uses
                        ctx.fill();
                        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
                        ctx.lineWidth = 1;
                        ctx.stroke();
                        ctx.fillStyle = '#ffffff';
                        ctx.textAlign = 'left';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(t, x + padX, Math.round(screenY) + 1);
                        ctx.restore();
                    } catch (e) { try { ctx.restore(); } catch (e2) { } }
                }

                const generalLabel = (graph.showOligoLabels || __flagged)
                    ? this.getDisplayLabelValue() : null;
                if (generalLabel != null) {
                    drawCenteredOvalLabel(generalLabel, this.labelOffsetY, {
                        font: this.labelFont,
                        textColor: this.labelTextColor,
                        fillColor: this.labelFillColor,
                        strokeColor: this.labelStrokeColor,
                    });
                }

                // A SEQUENCE LABEL the Compounds menu can switch on: the target or the
                // synthesis sequence drawn as a pill above the body. Deliberately NOT behind
                // graph.showOligoLabels -- it is an explicit "show me the sequence" the user
                // just asked for, so it draws on demand, the way flagReason does.
                // WHICH SEQUENCE THE LABEL CARRIES is decided here rather than by the menu that
                // switched it on. A compound's label is read against the track under it, so the
                // TARGET is what it shows -- except where the chemistry is already spelling out
                // its own bases (chem-draw.js: showBase at 11 px per residue), and those letters
                // are the synthesis strand. There the label carries the synthesis sequence, so
                // the two rows never say the same thing twice or contradict each other.
                //
                // The menu's target / synthesis choice still sets the label up and switches it
                // off; what it no longer does is fix the content at a zoom where the other
                // strand is the useful one.
                if (this.__seqDisp) {
                    const __tgt = ('' + (this.targetSequence || this.targetSite || '')).toUpperCase();
                    const __syn = ('' + (this.synthesisSequence || this.antisense || this.sequence || '')).toUpperCase();
                    let __per0 = 0;
                    try { __per0 = graph.X(tgraph.X(this.xi + 1)) - graph.X(tgraph.X(this.xi)); } catch (e) { __per0 = 0; }
                    const __chemLetters = (__per0 >= 11) && !(graph && graph.__lowDetail);
                    // THE TARGET GOES UNDER THE COMPOUND, so the drawing reads as a duplex:
                    // the oligo along the top, the strand it binds beneath it, columns
                    // lining up. A mismatch is then a column you can see rather than two
                    // strings to compare in a menu -- which is the whole question an
                    // allele-selective design is asking, and the one the old layout, with
                    // the target stacked above everything, made hardest to answer.
                    //
                    // When the beads are already spelling the compound out, the target goes
                    // underneath ALONE: a row of letters repeating the beads directly below
                    // them is noise, and it pushes the target further from the thing it is
                    // supposed to be aligned with.
                    this.__seqBelow = true;
                    if (__chemLetters) {
                        if (__tgt) { this.__seqDisp = __tgt; this.__seqDisp2 = ''; this.__seqDispColor = '#0b7285'; }
                        else if (__syn) { this.__seqDisp = __syn; this.__seqDisp2 = ''; this.__seqDispColor = '#7c2d12'; }
                    } else if (__tgt) {
                        // Oligo first, target under it. The pairing test below is told which
                        // way round they are, so an identical base is the mismatch under an
                        // antisense compound and the other way round under a sense one.
                        if (__syn) {
                            this.__seqDisp = __syn; this.__seqDispColor = '#7c2d12';
                            this.__seqDisp2 = __tgt; this.__seqDisp2Color = '#0b7285';
                        } else {
                            this.__seqDisp = __tgt; this.__seqDispColor = '#0b7285';
                            this.__seqDisp2 = '';
                        }
                    }
                }
                // Not when the polymer renderer has already written the residue letters
                // above the beads and the target row below them: the label would repeat
                // both, offset from the compound it belongs to, which reads as a second
                // oligo rather than as a caption for this one.
                const __lettersOnBeads = !!(this.__chemGeom && this.__chemGeom.letters);

                // ONE SEQUENCE LABEL PER PLACE. Nothing here checked whether a label landed on
                // one already drawn, so a tiled design -- twenty compounds stepping a base at a
                // time across the same window -- printed twenty sequences over each other and
                // over the beads, unreadable at exactly the zoom where the set is being
                // compared. flexigraph/annotation.js already does this for annotation names:
                // keep the boxes drawn this frame and skip any that would overlap one. The
                // first label at a spot wins, so what survives is a readable ladder; compounds
                // stacked in their own lanes keep their labels, because their boxes do not
                // overlap in y.
                //
                // THE LIST IS PER FRAME, AND WHO EMPTIES IT MATTERS. baja/bio/track.js clears
                // it at the top of each draw, beside the annotation one -- that pass owns the
                // frame and is the authoritative signal. Where nothing clears it (track-flexi.js
                // also draws oligos and has no such pass), seeing the same compound twice means
                // a new frame has begun, since each is drawn exactly once per pass; and the
                // length is capped so that even an unstable set of compounds loses labels for
                // one frame rather than for good. A list that grew without bound would collide
                // with rectangles from frames nobody is looking at any more, and every label
                // would quietly disappear.
                const __seqRects = (() => {
                    try {
                        if (!Array.isArray(tgraph.__seqLabelRects)) tgraph.__seqLabelRects = [];
                        const rects = tgraph.__seqLabelRects;
                        let reg = tgraph.__seqLabelReg;
                        if (!reg) reg = tgraph.__seqLabelReg = { seen: new Set(), t: 0 };
                        const now = Date.now();
                        // Three ways to know the frame has turned over, because no one of them
                        // covers every caller. The list being empty means track.js just cleared
                        // it. Seeing the same compound twice means a new pass, since each is
                        // drawn once per pass. And a GAP since the last check means the same:
                        // within a pass these run back to back, between passes there is at
                        // least a frame. The gap is what rescues a caller that neither clears
                        // the list nor redraws the same objects -- without it, rects from a
                        // frame nobody is looking at keep colliding with every new label and
                        // the whole row disappears for good.
                        if (rects.length === 0 || reg.seen.has(this) || (now - (reg.t || 0)) > 8) {
                            reg.seen = new Set();
                            rects.length = 0;
                        }
                        reg.t = now;
                        reg.seen.add(this);
                        return rects;
                    } catch (e) { return null; }
                })();
                // Defensive by design: anything unexpected answers "there is room", so a fault
                // in the bookkeeping can never silently erase every label on the canvas.
                const __seqHasRoom = () => {
                    if (!__seqRects) return true;
                    try {
                        const sxi = graph.X(tgraph.X(this.xi)), sxf = graph.X(tgraph.X(this.xf));
                        if (!isFinite(sxi) || !isFinite(sxf)) return true;
                        let x0 = Math.min(sxi, sxf), x1 = Math.max(sxi, sxf);
                        // The pill can be wider than the compound it labels, so claim the room
                        // it will actually take rather than the compound's own span.
                        const nCh = Math.max(('' + (this.__seqDisp || '')).length,
                            ('' + (this.__seqDisp2 || '')).length);
                        const wText = nCh * 6 + 20;
                        if ((x1 - x0) < wText) { const cx = (x0 + x1) / 2; x0 = cx - wText / 2; x1 = cx + wText / 2; }
                        const cy = graph.Y(tgraph.Y(y)) + (this.labelOffsetY || 0)
                            + (this.__seqBelow !== false ? 16 : -16);
                        if (!isFinite(cy)) return true;
                        const h = this.__seqDisp2 ? 26 : 14;
                        const y0 = cy - h / 2, y1 = cy + h / 2;
                        for (const r of __seqRects) {
                            if (x0 < r.x1 && x1 > r.x0 && y0 < r.y1 && y1 > r.y0) return false;
                        }
                        __seqRects.push({ x0: x0, y0: y0, x1: x1, y1: y1 });
                        return true;
                    } catch (e) { return true; }
                };

                // While the location arrows are up, the sequence labels stay down -- see
                // baja/manchester/menu/mark-compound-locations.js for why.
                const __marksUp = (() => {
                    try {
                        if (!tgraph.__compoundMarksOn) return false;
                        // The arrows stand down once the compound is wide enough to see
                        // (COMPOUND_VISIBLE_PX in flexigraph/gene-draw.js), and the label it was
                        // making way for should come back at exactly that point -- otherwise
                        // zooming in loses both the arrow and the sequence, which is the one
                        // combination nobody asked for.
                        // THE SAME NUMBER AS THE ARROW'S, and it has to be: the label comes
                        // back at the exact width the arrow stands down at, or a zoom band
                        // appears with neither. It was 40 in both places, which is the width
                        // a sequence label needs rather than the width a compound needs to
                        // be seen, so arrows sat over tiled designs that were plainly
                        // visible. tools/test/compound-marks.js fails if these two drift.
                        const COMPOUND_VISIBLE_PX = 12;
                        const ax = graph.X(tgraph.X(this.xi)), bx = graph.X(tgraph.X(this.xf));
                        if (isFinite(ax) && isFinite(bx) && Math.abs(bx - ax) >= COMPOUND_VISIBLE_PX) return false;
                        return true;
                    } catch (e) { return false; }
                })();
                if (this.__seqDisp && !__lettersOnBeads && !__marksUp && __seqHasRoom()) {
                    // IN REGISTER WITH THE BASES, when there is room for a letter per base:
                    // the target across the top and what will be synthesised underneath it,
                    // so the pairing -- and any mismatch in it -- is read off the drawing
                    // rather than off two strings in a menu. Below that zoom the letters
                    // would be a smudge, so the old pill is what draws.
                    let __drew = false;
                    try {
                        const __ctx = graph.canvas && graph.canvas.getCTX ? graph.canvas.getCTX() : null;
                        if (__ctx && graph.drawAlignedSeqLabel) {
                            // THE BEADS' OWN LAYOUT, READ BACK, not a second layout computed
                            // to match. chem-draw records where it actually put the residues
                            // on the compound as __chemGeom { x0, per, n }, earlier in this
                            // same draw, so the letters can be placed from the very numbers
                            // the beads were placed from. Two calculations that are supposed
                            // to agree are two chances to disagree: the first version here
                            // stepped one genomic base from xi, which drifts a whole letter
                            // across a 20mer the moment the drawn span is not exactly n
                            // bases, and recomputing span / n instead only moves the
                            // assumption from the step to the count.
                            //
                            // The fallback is that recomputation, for a compound drawn
                            // without the polymer renderer, where there are no beads to be
                            // out of register with anyway.
                            const __g = this.__chemGeom;
                            let __x0, __per;
                            if (__g && isFinite(+__g.x0) && +__g.per > 0) {
                                __x0 = +__g.x0; __per = +__g.per;
                            } else {
                                const __sxi = graph.X(tgraph.X(this.xi));
                                const __sxf = graph.X(tgraph.X(this.xf));
                                const __nLet = Math.max(1, Math.max(
                                    ('' + (this.__seqDisp || '')).length,
                                    ('' + (this.__seqDisp2 || '')).length));
                                __x0 = Math.min(__sxi, __sxf);
                                __per = Math.abs(__sxf - __sxi) / __nLet;
                            }
                            // A label longer or shorter than the chemistry is a real
                            // disagreement about what this compound IS, not a drawing
                            // question, and silently rescaling the letters to fit would hide
                            // it. Say it once per compound and draw at the residue pitch.
                            try {
                                const __nL = ('' + (this.__seqDisp || '')).length;
                                if (__g && __g.n && __nL && __nL !== __g.n && !this.__seqLenWarned) {
                                    this.__seqLenWarned = true;
                                    console.warn('[oligo] ' + (this.name || this.id)
                                        + ': sequence label is ' + __nL + ' long but the chemistry has '
                                        + __g.n + ' residues; the label is drawn at the residue pitch.');
                                }
                            } catch (e) { }
                            __drew = graph.drawAlignedSeqLabel(__ctx, {
                                x0: __x0, perBase: __per,
                                // The compound's own baseline. The gap above it belongs to
                                // drawAlignedSeqLabel; subtracting one here too is what put
                                // the label beside the wrong oligo.
                                y: graph.Y(tgraph.Y(y)) + (this.labelOffsetY || 0),
                                top: this.__seqDisp, bottom: this.__seqDisp2 || '', pair: this.__seqDisp2Pair || 'complement',
                                below: this.__seqBelow !== false,
                                colorTop: this.__seqDispColor || '#0b7285',
                                colorBottom: this.__seqDisp2Color || '#7c2d12',
                            });
                        }
                    } catch (e) { __drew = false; }
                    if (!__drew) {
                        // Same side as the aligned version, so a zoom change does not move
                        // the sequence from under the compound to over it.
                        const __pillY = (this.labelOffsetY || 0) + (this.__seqBelow !== false ? 16 : -16);
                        drawCenteredOvalLabel('' + this.__seqDisp, __pillY, {
                            font: '10px Arial',
                            textColor: this.__seqDispColor || '#7c2d12',
                            fillColor: '#ffffff',
                            strokeColor: '#000000',
                        });
                        if (this.__seqDisp2) {
                            drawCenteredOvalLabel('' + this.__seqDisp2, __pillY + 12, {
                                font: '10px Arial',
                                textColor: this.__seqDisp2Color || '#7c2d12',
                                fillColor: '#ffffff',
                                strokeColor: '#000000',
                            });
                        }
                    }
                }

                // Edge bars for a highlighted oligo are no longer drawn — the pulsing
                // background glow (above) is the selection indicator.

                if (this.selected) {
                    graph.drawVerticalLineScreen(screenX1, screenY, 5, "cyan", 4);
                    graph.drawVerticalLineScreen(screenX2, screenY, 5, "cyan", 4);
                }
            }

            setStrand(strand) {
                this.strand = strand;
            }

            async drawDetail(graph, tgraph, x, y) {
                if (this.y) {
                    y = this.y;
                }

                // The 3D polymer schematic (chem-draw beads) already renders the base letters for
                // these types, so skip this older per-base green overlay to avoid drawing the oligo
                // sequence twice. Other types (amplicon, primer-probe, …) still use it.
                //
                // WHICH STRAND A COMPOUND SPELLS OUT. The beads spell out the strand that is
                // SYNTHESISED; what a reader needs most of the time is the strand being
                // TARGETED -- it is the one that lines up with the track under it, and for an
                // allele-selective oligo it is the only place the allele can be read.
                //
                // The target row is drawn at EVERY zoom, because the beads never show it. Their
                // letters come from the HELM monomers (chem-draw's `mo.base`), which spell the
                // SYNTHESISED strand -- and on a reverse-strand gene that strand is the plus
                // strand, so it lines up base-for-base with the track underneath and reads like
                // the target while carrying the complement of the allele. One row of letters is
                // then genuinely ambiguous, which is the reason for showing the target itself.
                //
                // It sits above the body, clearing the beads' own letters (drawn just above each
                // bead) when the chemistry is spelling them out -- chem-draw's threshold is
                // per >= 11 screen px per base, and `per` is the same unit as screencell here.
                // SUPERSEDED FOR THE POLYMER TYPES. chem-draw now draws the target row
                // itself, directly under the beads and at the beads' own pitch, with the
                // discriminating column marked. This overlay draws one letter per GENOMIC
                // base from the track's grid, which is not the same pitch, so the two rows
                // disagree by a fraction of a letter that accumulates across a 20mer: the
                // green string slides out from under the compound it belongs to and reads
                // as a second oligo. It is the same sequence either way, so the one drawn
                // in register is the one to keep.
                //
                // showTargetSequence no longer gates this for these types -- the row is
                // always there now -- but it still works for amplicons, primer-probes and
                // anything else that has no bead layout to be out of register with.
                if (this.type === 'aso' || this.type === 'gapmer'
                    || this.type === 'siRNA' || this.type === 'sirna') return;
                const wantsTarget = !!this.showTargetSequence;
                if (wantsTarget) {
                    let __cell = 0;
                    try { __cell = graph.screenWidth(tgraph.screenWidth(1)); } catch (e) { __cell = 0; }
                    // HOW FAR ABOVE: measured in PIXELS and converted back, because what has to
                    // be cleared is drawn in pixels. The beads are sized from the per-base width
                    // (chem-draw's own R and font), while a fixed step in graph units is however
                    // many pixels the current y-scale makes it -- so one constant either laps the
                    // row above or lands on the beads, depending on how the graph is scaled.
                    const __R = Math.max(2, Math.min(10, __cell * 0.42));
                    const __lift = (__cell >= 11)
                        ? __R + 2 + Math.max(8, Math.min(13, Math.round(__R * 1.35))) + 4   // over the bead letters
                        : __R + 6;                                                          // just over the beads
                    let __dy = 0;
                    try { __dy = tgraph.worldHeight(graph.worldHeight(__lift)); } catch (e) { __dy = 0; }
                    if (!isFinite(__dy) || __dy <= 0) __dy = (__cell >= 11 ? 0.30 : 0.14);   // scale unreadable
                    // PLUS, not minus. grid.Y is originScreen - (y - oy) * yscale, so a bigger
                    // world y is higher on the canvas; subtracting put the row BELOW the body,
                    // and at these distances that is on top of the compound stacked beneath
                    // (the designer steps rows by 0.16).
                    y = y + __dy;
                }

                let font = "11px Arial";
                let seq_index = Math.round(x - this.xi);

                // A design that sets targetDisplay (the strand it binds, in ascending x) shows
                // that; `sequence` can be the synthesised strand itself on reverse-strand genes.
                const seq = (wantsTarget && this.targetDisplay) ? this.targetDisplay : this.sequence;
                if (seq) {
                    if (seq_index >= 0 && seq_index < seq.length) {
                        if (this.mismatch.includes(seq_index)) {
                            graph.drawString(seq[seq_index], tgraph.X(x), tgraph.Y(y), "red", "12px Arial");
                        } else {
                            graph.drawString(seq[seq_index], tgraph.X(x), tgraph.Y(y), "darkGreen", font);
                        }
                    }
                }
            }

            async drawSequence(graph, tgraph, x, y) {
            }

            static copy(o) {
                if (o.type === 'amplicon') {
                    let leftOligo = Object.assign(new Oligo(), o['left']);
                    let rightOligo = Object.assign(new Oligo(), o['right']);
                    let ampliconObject = Object.assign(new Amplicon(), o);
                    ampliconObject.left = leftOligo;
                    ampliconObject.right = rightOligo;
                    // ONLY WHEN THERE IS ONE. Object.assign(new Oligo(), undefined) is a
                    // valid empty Oligo, so a SYBR amplicon came back from copy() carrying a
                    // probe with no sequence and no coordinates -- truthy everywhere that
                    // asks "does this set have a probe", which is how a two-oligo set could
                    // export a blank probe column and draw a zero-length stud at the origin.
                    if (o['mid']) ampliconObject.mid = Object.assign(new Oligo(), o['mid']);
                    else delete ampliconObject.mid;
                    return ampliconObject;
                } else if (o.type === 'siRNA') {
                    return Object.assign(new SIRNA(), o);
                } else {
                    return Object.assign(new Oligo(), o);
                }
            }
        }
        resolve(Oligo)

    })

}
