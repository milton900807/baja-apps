return new Promise(async (resolve, reject) => {
    let MGrid = await exec('flexigraph/grid.js')

    const MAX_DRAW_POINTS = 2000;
    const simplifyTo = (pts, maxPts) => {
        if (pts.length <= maxPts) return pts;
        const step = Math.ceil(pts.length / maxPts);
        const out = [];
        for (let i = 0; i < pts.length; i += step) out.push(pts[i]);
        if (out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1]);
        return out;
    };

    function probToColor(p) {
        const hue = Math.max(0, Math.min(120, Math.round(p * 120)));
        return `hsl(${hue}, 95%, 45%)`;
    }

    function drawProbCodingMetrics(graph, tgraph, data, opts = {}) {
        const result = Array.isArray(data.results) ? data.results[0] : data;
        const L = result.length_nt || (result.sequence && result.sequence.length_nt) || 0;
        const orfs = result.orfs || [];

        const colorMap = new Array(L);
        for (const orf of orfs) {
            const p = (orf.pred && orf.pred.prob_coding) || 0;
            const col = probToColor(p);
            const s = Math.max(0, Math.floor(orf.start));
            const e = Math.min(L, Math.floor(orf.end));
            for (let i = s; i < e; i++) colorMap[i] = col;
        }

        const ws = opts.worldStart ?? 0;
        const we = opts.worldEnd ?? L;
        const seqStart = opts.seqStart ?? 0;
        const seqEnd = opts.seqEnd ?? L;
        const xi = opts.xi ?? 0;
        const yFrac = opts.yFrac ?? 0.08;
        const linePx = opts.linePx ?? 4;

        if (typeof drawUnderlineRuns === "function") {
            drawUnderlineRuns(graph, tgraph, ws, we, seqStart, seqEnd, xi, colorMap, yFrac, linePx);
        } else {

            const ctx = graph.ctx;
            ctx.save();
            for (const orf of orfs) {
                const p = (orf.pred && orf.pred.prob_coding) || 0;
                const col = probToColor(p);
                const xs = Math.max(ws, orf.start), xe = Math.min(we, orf.end);
                if (xe <= xs) continue;
                const y = tgraph.Y(yFrac);
                ctx.strokeStyle = col;
                ctx.lineWidth = linePx;
                ctx.beginPath();
                ctx.moveTo(tgraph.X(xs), y);
                ctx.lineTo(tgraph.X(xe), y);
                ctx.stroke();
            }
            ctx.restore();
        }

        if (opts.labels !== false) {
            const ctx = graph.ctx;
            ctx.save();
            ctx.font = opts.font ?? "10px monospace";
            ctx.fillStyle = opts.textColor ?? "#222";
            ctx.textBaseline = "bottom";
            const labelY = tgraph.Y(opts.labelYFrac ?? (yFrac - 0.01));
            for (const orf of orfs) {
                const p = (orf.pred && orf.pred.prob_coding) || 0;
                const mid = 0.5 * (orf.start + orf.end);
                if (mid < ws || mid > we) continue;
                const text = opts.asPercent === false ? p.toFixed(3) : (p * 100).toFixed(1) + "%";
                const x = tgraph.X(mid);
                const w = ctx.measureText(text).width;
                const xClamped = Math.max(tgraph.X(ws) + w / 2, Math.min(x, tgraph.X(we) - w / 2));
                ctx.fillText(text, xClamped, labelY);
            }
            ctx.restore();
        }
    }

    function clipPolylineX(pts, xmin, xmax) {
        if (!pts || pts.length === 0) return [];

        const out = [];
        const n = pts.length;

        const inside = (wx1) => wx1 >= xmin && wx1 <= xmax;
        for (let i = 0; i < n - 1; i++) {
            const a = pts[i], b = pts[i + 1];

            const axp1 = a.x + 1, bxp1 = b.x + 1;
            const ay = a.y, by = b.y;

            const aIn = inside(axp1);
            const bIn = inside(bxp1);

            const addIntersect = (xc) => {
                const dx = (bxp1 - axp1);
                if (dx === 0) return;
                const t = (xc - axp1) / dx;
                const y = ay + t * (by - ay);

                out.push({ x: xc - 1, y });
            };

            if (aIn && bIn) {

                out.push({ x: a.x, y: a.y });

            } else if (aIn && !bIn) {

                out.push({ x: a.x, y: a.y });
                if (bxp1 < xmin) addIntersect(xmin);
                else if (bxp1 > xmax) addIntersect(xmax);
            } else if (!aIn && bIn) {

                if (axp1 < xmin) addIntersect(xmin);
                else if (axp1 > xmax) addIntersect(xmax);

            } else {

                const minx = Math.min(axp1, bxp1), maxx = Math.max(axp1, bxp1);
                if (minx <= xmin && maxx >= xmax) {

                    const firstX = (axp1 < bxp1) ? xmin : xmax;
                    const secondX = (axp1 < bxp1) ? xmax : xmin;
                    addIntersect(firstX);
                    addIntersect(secondX);
                } else if (minx <= xmin && maxx >= xmin) {
                    addIntersect(xmin);
                } else if (minx <= xmax && maxx >= xmax) {
                    addIntersect(xmax);
                }

            }
        }

        const last = pts[pts.length - 1];
        const lastXp1 = last.x + 1;
        if (lastXp1 >= xmin && lastXp1 <= xmax) {
            out.push({ x: last.x, y: last.y });
        }

        if (out.length > 1) {
            const dedup = [out[0]];
            for (let i = 1; i < out.length; i++) {
                const p = out[i], q = dedup[dedup.length - 1];
                if (p.x !== q.x || p.y !== q.y) dedup.push(p);
            }
            return dedup;
        }
        return out;
    }

    let TrackLayer = class TrackLayer {
        name = 'untitled';
        tgraph;
        tpts = [];
        cpts = [];
        gpts = [];
        apts = [];
        npts_transient_ = [];

        data_type = 'undefined';
        pts = [];
        intervals = [];
        // Optional: draw intervals with a fixed pixel depth instead of one proportional to
        // their y (see the interval loops in draw). null = proportional, as before.
        barHeightPx = null;
        // Optional: the world-y gap between stacked lanes, so a fixed-pixel bar can be kept
        // from overlapping the lane above it on a short band.
        laneStep = null;
        // Optional: let two intervals share a span. The default identity for an interval is
        // its span alone, which is right for one bar per region and wrong for a layer that
        // packs overlapping features into lanes: there, a second feature covering the same
        // residues is a DIFFERENT bar on a different lane, and dropping it loses both the
        // bar and whatever the caller registered against it. With this set, the identity is
        // the whole bar: span, lane and label.
        allowStackedIntervals = false;
        polygonpts = [];
        polygon_type = 'fill'
        scaley = -3.;
        svgs = [];
        annotations = [];
        track_layer_imgs = [];
        visible = true;
        color = "rgba(10,104,0,0.37)";
        fillstyle = "rgba(0,204,0,0.35)";
        type = 'TrackLayer'
        dps = [];
        highlight_text = []
        mouseMoveListener;
        mouseDownListener;
        mouseUpListener;
        highlight_point;
        lastedit = null;
        highlight = false;
        interactive = false;
        show_background = false;
        defaultFont = "10px Arial";
        uid = uuid();
        drawStyle = 'default'
        // ARROWS FROM THIS LAYER'S BARS TO MATCHING ONES ON ANOTHER TRACK.
        // [{ x1, x2, y, track, ox1, ox2, oy, color }] -- this end in this track's
        // coordinates, the far end in the PARTNER track's. Empty for every layer that has
        // no partner, which is nearly all of them. See the third pass in draw().
        links = []

        // ZOOM GATE AND MINIMUM TICK, both off by default so every existing layer is unchanged.
        //
        // drawZoomThreshold: below this many screen pixels per base, the layer's intervals are
        // not drawn. For a layer whose features are a residue wide -- CDD functional sites are
        // three bases -- a whole gene in view is well under a pixel each, and drawing them
        // there is a picket fence that says nothing and hides what is underneath. null means
        // draw at every zoom, which is what every layer did before this existed.
        //
        // minIntervalPx: a floor on a bar's drawn WIDTH. A three-base feature is legitimately
        // sub-pixel at most zooms; once the layer has decided it is close enough to show them,
        // a tick you can see beats an exact width you cannot. Only the width is floored, never
        // the coordinates.
        drawZoomThreshold = null;
        minIntervalPx = 0;
        polynomialFunction = null;

        defaultColor = 'rgba(100, 100, 200, 1)'

        constructor(name, xmin, ymin, xmax, ymax) {
            this.name = '' + sanitizeName(name);
            this.tgraph = new MGrid(0, 0, 100, 100);
            this.tgraph.xi = 0;
            this.tgraph.yi = 0;
            this.tgraph.setxmax(xmax);
            this.tgraph.setymax(ymax);
            this.tgraph.setxmin(xmin);
            this.tgraph.setymin(ymin);
            this.tgraph.setInset(0, 0)
            this.tgraph.rescale();
            this.lastedit = new Date().getTime();

            this.color = this.getRandomColor();
            this.fillstyle = this.getRandomColor();

            if (this.name && this.name.startsWith('/')) {
                let lastIndex = this.name.lastIndexOf('/')
                if (lastIndex >= 0)
                    this.name = this.name.substring(lastIndex + 1)
            }

        }

        getRandomColor() {
            // Darker, more saturated random hue (0-170) at a higher alpha, so coverage
            // layers (RNASeq, etc.) actually read against the track instead of being
            // near-invisible (was 0-255 @ 0.06) — still relatively transparent.
            const r = Math.floor(Math.random() * 170);
            const g = Math.floor(Math.random() * 170);
            const b = Math.floor(Math.random() * 170);
            const a = 0.32

            return `rgba(${r},${g},${b},${a})`;
        }

        setColor(color) {
            this.color = color;
            this.color = rgbToRgba(color, 0.1)
            this.fillstyle = color;
        }
        setLabelFont(font) {
            this.defaultFont = font;
        }

        setTimedHighlight(timems) {
            this.highlight = true;
            if (timems) {
                setTimeout(() => {
                    this.highlight = false;
                }, timems)
            }
        }

        lagrangeInterpolation(points) {
            return function (x) {
                let result = 0;
                if (points && points != null) {
                    const n = points.length;
                    for (let i = 0; i < n; i++) {
                        let term = points[i].y;
                        for (let j = 0; j < n; j++) {
                            if (i !== j) {
                                term *= (x - points[j].x) / (points[i].x - points[j].x);
                            }
                        }
                        result += term;
                    }
                }
                return result;
            };
        }

        copyWithinRange(xi, xf) {
            let cpt = new TrackLayer(sanitizeName(this.name), this.tgraph.xmin, this.tgraph.ymin, this.tgraph.xmax, this.tgraph.ymax);
            cpt.pts = this.pts.filter(pt => pt.x >= xi && pt.x <= xf);
            cpt.intervals = this.intervals.filter(interval => interval.x1 >= xi && interval.x2 <= xf);
            cpt.polygonpts = this.polygonpts.filter(pt => pt.x >= xi && pt.x <= xf);
            cpt.annotations = this.annotations;
            cpt.reloadSVGs();
            cpt.tgraph.setxmin(xi);
            cpt.tgraph.setxmax(xf);
            cpt.tgraph.setWidth(this.tgraph.X(xf) - this.tgraph.X(xi))
            cpt.tgraph.xi = this.tgraph.X(xi)
            cpt.tgraph.rescale();
            return cpt;
        }

        async addSVG(svgObject) {
            var s = new XMLSerializer();
            var str = s.serializeToString(svgObject);
            var svg64 = btoa(str);
            var b64Start = 'data:image/svg+xml;base64,';
            var image64 = b64Start + svg64;
            let img = new Image();
            img.src = image64;
            this.svgs.push(image64);
            img.onload = () => {
                this.track_layer_imgs.push(img)
            }
            this.lastedit = new Date().getTime();

        }

        release() {
            this.mouseDownListener = null;
            this.mouseMoveListener = null;
            this.mouseUpListener = null;
            this.interactive = false;
        }

        addAnnotation(a) {
            this.annotations.push(a);
            this.lastedit = new Date().getTime();

        }

        reloadSVGs() {
            for (let s of this.svgs) {
                let i = new Image();
                i.src = s;
                i.onload = () => {
                    this.track_layer_imgs.push(i)
                }

            }
        }

        getXi() {
            return this.tgraph.xi;
        }
        getYi() {
            return this.tgraph.yi;
        }

        getWidth() {
            return this.tgraph.width;
        }

        getHeight() {
            return this.tgraph.height;
        }

        setxmax(xmax) {
            this.tgraph.xmax = xmax;
        }
        setymax(ymax) {
            this.tgraph.ymax = ymax;
        }
        setxmin(xmin) {
            this.tgraph.xmin = xmin;
        }
        setymin(ymin) {
            this.tgraph.ymin = ymin;
        }

        setXi(xi) {
            this.tgraph.xi = xi;
        }
        setYi(yi) {
            this.tgraph.yi = yi;
        }
        setWidth(width) {
            this.tgraph.width = width;
        }
        setHeight(height) {
            this.tgraph.height = Math.abs(height);
        }
        addPoint(x, y) {
            this.pts.push({ x: x, y: y })
            this.lastedit = new Date().getTime();

        }

        addInterval(x1, x2, y, t, color) {
            const __stack = !!this.allowStackedIntervals;
            const alreadyExists = this.intervals.some(interval => interval.x1 === x1 && interval.x2 === x2
                && (!__stack || (interval.y === y && interval.t === t)))
            if (!alreadyExists) {

                // The two branches used to be inverted: a caller that PASSED a color got an
                // interval stored without one, and the renderer below (`else if (int.color)`)
                // then fell back to the layer color, so per-interval colors were silently
                // dropped. Callers that pass no color behave exactly as before.
                if (color) {
                    this.intervals.push({ x1: x1, x2: x2, y: y, t: t, color: color });
                } else {
                    this.intervals.push({ x1: x1, x2: x2, y: y, t: t });
                }
                this.lastedit = new Date().getTime();
                // HANDED BACK, so a caller that has to hit-test this bar later can hold the
                // interval itself rather than looking it up by x and y -- two bars can share
                // a span, and that lookup answered for the wrong one.
                return this.intervals[this.intervals.length - 1];

            }
            // Already there: hand back the one that is, for the same reason.
            return this.intervals.find((iv) => iv.x1 === x1 && iv.x2 === x2
                && (!__stack || (iv.y === y && iv.t === t))) || null;
        }

        setIntervalColor(x1, x2, y, t, color) {

            const intX1 = Math.round(x1);
            const intX2 = Math.round(x2);
            const intY = Math.round(y);

            const intervalIndex = this.intervals.findIndex(interval =>
                interval.x1 === intX1 &&
                interval.x2 === intX2
            );

            if (intervalIndex === -1) {
                const newInterval = { x1: intX1, x2: intX2, y: intY, t: t };

                if (color) {
                    newInterval.color = color;
                }

                this.intervals.push(newInterval);
                this.lastedit = new Date().getTime();
            } else {

                const existingInterval = this.intervals[intervalIndex];
                if (color) {
                    existingInterval.color = color;
                }
                this.lastedit = new Date().getTime();
            }

        }

        addPolygonPoint(x, y) {
            this.polygonpts.push({ x: x, y: y })
            this.lastedit = new Date().getTime();

        }
        sortPolygonPoints() {
            this.polygonpts = this.polygonpts.sort((a, b) => a.x - b.x)
        }

        highlightText(t) {
            this.highlight_text.push(t);
        }

        simplify(points, tolerance) {
            if (!points) return points;
            if (points.length < 3) return points;
            let maxDistance = 0;
            let index = 0;
            for (let i = 1; i < points.length - 1; i++) {
                let distance = this.perpendicularDistance(points[i], points[0], points[points.length - 1]);
                if (distance > maxDistance) {
                    index = i;
                    maxDistance = distance;
                }
            }
            if (maxDistance > tolerance) {
                let left = this.simplify(points.slice(0, index + 1), tolerance);
                let right = this.simplify(points.slice(index), tolerance);

                return left.slice(0, left.length - 1).concat(right);
            } else {
                return [points[0], points[points.length - 1]];
            }
        }

        douglasPeucker(points, epsilon) {
            if (!points || points.length <= 2) {
                return points;
            }

            const xValues = points.map(point => point[0]);
            const uniqueXValues = new Set(xValues).size;

            const adjustedEpsilon = epsilon / uniqueXValues;

            let dMax = 0;
            let index = 0;
            const end = points.length - 1;
            for (let i = 1; i < end; i++) {
                const d = this.perpendicularDistance(points[i], points[0], points[end]);
                if (d > dMax) {
                    index = i;
                    dMax = d;
                }
            }

            if (dMax > adjustedEpsilon) {
                const recursive1 = this.douglasPeucker(points.slice(0, index + 1), epsilon);
                const recursive2 = this.douglasPeucker(points.slice(index), epsilon);
                return recursive1.slice(0, -1).concat(recursive2);
            } else {
                return [points[0], points[end]];
            }
        }

        perpendicularDistance(point, lineStart, lineEnd) {
            const x0 = point[0];
            const y0 = point[1];
            const x1 = lineStart[0];
            const y1 = lineStart[1];
            const x2 = lineEnd[0];
            const y2 = lineEnd[1];

            const numerator = Math.abs((y2 - y1) * x0 - (x2 - x1) * y0 + x2 * y1 - y2 * x1);
            const denominator = Math.sqrt(Math.pow(y2 - y1, 2) + Math.pow(x2 - x1, 2));

            return numerator / denominator;
        }

        perpendicularDistance(point, lineStart, lineEnd) {
            if (lineStart.x === lineEnd.x && lineStart.y === lineEnd.y) {
                return Math.hypot(point.x - lineStart.x, point.y - lineStart.y);
            }

            const norm = Math.hypot(lineEnd.x - lineStart.x, lineEnd.y - lineStart.y);
            const u = ((point.x - lineStart.x) * (lineEnd.x - lineStart.x) + (point.y - lineStart.y) * (lineEnd.y - lineStart.y)) / (norm * norm);

            if (u < 0.0 || u > 1.0) {
                const d1 = Math.hypot(point.x - lineStart.x, point.y - lineStart.y);
                const d2 = Math.hypot(point.x - lineEnd.x, point.y - lineEnd.y);
                return Math.min(d1, d2);
            }

            const intersection = { x: lineStart.x + u * (lineEnd.x - lineStart.x), y: lineStart.y + u * (lineEnd.y - lineStart.y) };
            return Math.hypot(point.x - intersection.x, point.y - intersection.y);
        }
        getYByOverlapCount(x1, x2) {
            const minY = 0.05;       // as close to ymin as possible
            const laneStep = 0.08;   // vertical spacing between rows
            const padX = 220;        // horizontal label footprint / padding

            // bounded search: at worst, one more lane than existing intervals
            const maxLanes = this.intervals.length + 1;

            for (let lane = 0; lane < maxLanes; lane++) {
                const candidateY = minY + (lane * laneStep);
                let overlaps = false;

                for (let obj of this.intervals) {
                    const xOverlap = Math.max(obj.x1 - padX, x1) <= Math.min(obj.x2 + padX, x2);
                    const sameLane = Math.abs((obj.y ?? minY) - candidateY) < (laneStep * 0.9);

                    if (xOverlap && sameLane) {
                        overlaps = true;
                        break;
                    }
                }

                // first non-overlapping lane is the closest possible to ymin
                if (!overlaps) {
                    return candidateY;
                }
            }

            // fallback, should rarely happen
            return minY + (maxLanes * laneStep);
        }

        gitVisibleTrackRange(__graph) {
            let graph = __graph;
            let gwcxs = graph.Xwc(0);
            if (!gwcxs)
                return -1;

            let gwcxf = graph.Xwc(0 + graph.grid.width);
            if (!gwcxf)
                return -1;
            let twcxs = this.tgraph.Xwc(gwcxs - 2 * this.tgraph.xi);
            let twcxf = this.tgraph.Xwc(gwcxf - 2 * this.tgraph.xi);
            let startIndex = Math.floor(twcxs);
            let endIndex = Math.floor(twcxf);
            return {
                start: startIndex,
                end: endIndex
            }
        }

        setDefaultColor(color) {
            this.defaultColor = color;
        }

        scaleValue(value) {
            let fromRange = [50000, 3000000];
            let toRange = [1, 1300];
            const [fromMin, fromMax] = fromRange;
            const [toMin, toMax] = toRange;
            const scaledValue = ((value - fromMin) / (fromMax - fromMin)) * (toMax - toMin) + toMin;
            return Math.max(toMin, Math.min(toMax, Math.round(scaledValue)));
        }

        distanceX(point1, point2) {
            return Math.abs(point1.x - point2.x);
        }

        findPointsWithEqualXDistance(graph, startPoint1, startPoint2, maxDistanceX) {
            const result = [];
            for (const point of graph) {
                const dist1 = distanceX(point, startPoint1);
                const dist2 = distanceX(point, startPoint2);
                if (Math.abs(dist1 - dist2) <= maxDistanceX) {
                    result.push(point);
                }
            }
            return result;
        }

        isIn(arr, target) {
            for (let item of arr) {
                if (item === target) {
                    return true;
                }
            }
            return false;
        }

        clearPolygonPoints() {
            this.polygonpts = [];
            this.lastedit = new Date().getTime();

        }

        wrapText(context, text, maxWidth) {
            // Honor EXPLICIT line breaks ('\n') first — e.g. a multi-field metadata label — then
            // word-wrap each line to maxWidth. Plain strings (no '\n') behave exactly as before.
            let lines = [];
            const paragraphs = ('' + (text == null ? '' : text)).split('\n');
            for (const para of paragraphs) {
                const words = para.split(' ');
                if (!words.length) { lines.push(''); continue; }
                let currentLine = words[0];
                for (let i = 1; i < words.length; i++) {
                    const word = words[i];
                    const width = context.measureText(currentLine + " " + word).width;
                    if (width < maxWidth) {
                        currentLine += " " + word;
                    } else {
                        lines.push(currentLine);
                        currentLine = word;
                    }
                }
                lines.push(currentLine);
            }
            return lines;
        }

        // ---- Sashimi (splice-junction arc) rendering ------------------------
        // Driven entirely by serializable fields: arc_type === 'SpliceSashimi'
        // and junctions = [{ d, a, dp, ap, mag, kind }] in track-local coords.
        // Directionality: donor->acceptor color gradient + arrowhead at acceptor.
        // Magnitude: arc thickness/crest + per-side strength bars. kind === 'skip'
        // draws dashed (exon-skipping junctions).
        _sashimiArrowHead(ctx, tx, ty, dx, dy, size, color) {
            let len = Math.hypot(dx, dy) || 1;
            let ux = dx / len, uy = dy / len, px = -uy, py = ux;
            ctx.beginPath();
            ctx.moveTo(tx, ty);
            ctx.lineTo(tx - ux * size + px * size * 0.6, ty - uy * size + py * size * 0.6);
            ctx.lineTo(tx - ux * size - px * size * 0.6, ty - uy * size - py * size * 0.6);
            ctx.closePath();
            ctx.fillStyle = color;
            ctx.fill();
        }

        // An open chevron with its apex at (x, y), pointing along (ux, uy). Drawn as dark ink
        // over a white halo so it reads on any part of the donor->acceptor gradient. This is
        // the direction marker ON the arc: the gradient alone does not say which way a
        // junction runs, and on a minus-strand track the acceptor is to the LEFT of the donor,
        // so a reader cannot assume left-to-right.
        _sashimiChevron(ctx, x, y, ux, uy, size, color) {
            let px = -uy, py = ux;
            let ax = x - ux * size + px * size * 0.7, ay = y - uy * size + py * size * 0.7;
            let bx = x - ux * size - px * size * 0.7, by = y - uy * size - py * size * 0.7;
            ctx.save();
            ctx.lineCap = 'round'; ctx.lineJoin = 'round';
            ctx.setLineDash([]);
            ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(x, y); ctx.lineTo(bx, by);
            ctx.lineWidth = 4.5; ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.stroke();
            ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
            ctx.restore();
        }

        // A site-strength GAUGE: a faint full-height outline (the 0..1 scale) with the filled
        // part in the site color, and the probability printed at the top on the outer side,
        // away from the arc, so donor and acceptor labels on a short intron do not collide.
        // The outline is what makes it read as a bar with a scale rather than a stray tick.
        _sashimiBar(ctx, x, baselineY, prob, color, maxBarPx, opts) {
            opts = opts || {};
            let v = Math.max(0, Math.min(1, prob || 0));
            let h = maxBarPx * v;
            let bw = opts.width || 3;
            ctx.save();
            ctx.globalAlpha = 0.18;
            ctx.fillStyle = color;
            ctx.fillRect(x - bw / 2, baselineY - maxBarPx, bw, maxBarPx);
            ctx.restore();
            if (h >= 1) {
                ctx.fillStyle = color;
                ctx.fillRect(x - bw / 2, baselineY - h, bw, h);
            }
            if (opts.label && typeof prob === 'number') {
                ctx.save();
                ctx.font = 'bold 9px Arial';
                ctx.textBaseline = 'middle';
                ctx.textAlign = opts.align || 'left';
                let lx = x + (ctx.textAlign === 'right' ? -(bw / 2 + 2) : (bw / 2 + 2));
                let ly = baselineY - maxBarPx - 6;
                let txt = v.toFixed(2);
                ctx.lineWidth = 3;
                ctx.strokeStyle = 'rgba(255,255,255,0.92)';
                ctx.lineJoin = 'round';
                ctx.strokeText(txt, lx, ly);
                ctx.fillStyle = color;
                ctx.fillText(txt, lx, ly);
                ctx.restore();
            }
        }

        // ---- THE BAR UNDER THE POINTER, LIT FROM BEHIND ------------------------------
        // Same answer as the arcs: a domain or a site is one bar among dozens and nothing
        // said it could be pressed. Drawn UNDER the bar and wider, so the bar keeps its own
        // size -- these are drawn to scale against the sequence, and a hover that fattened
        // one would be saying it covered more residues than it does.
        //
        // Called from both interval loops, because there are two of them in this file and a
        // glow in only one is a hover that works on half the layers.
        drawHoverGlow(ctx, graph, int) {
            try {
                const px = int && int.__px;
                if (!px) return;
                let hv = null;
                for (const o of [graph, graph && graph.graph]) {
                    try { if (o && o.__cddHover_transient_) { hv = o.__cddHover_transient_; break; } }
                    catch (e) { }
                }
                if (!hv || hv !== int) return;
                ctx.save();
                ctx.globalAlpha = 0.30;
                ctx.shadowBlur = 12;
                ctx.shadowColor = int.color || '#3aa6c8';
                ctx.fillStyle = int.color || '#3aa6c8';
                const pad = 4;
                ctx.fillRect(px.x - pad, px.y - pad, px.w + pad * 2, px.h + pad * 2);
                ctx.restore();
            } catch (e) { }
        }

        drawSashimi(tgraph, graph, track) {
            if (!this.visible || !Array.isArray(this.junctions) || !this.junctions.length) return;
            let ctx = graph.canvas.getCTX();
            let donorColor = this.donorColor || 'rgba(26,163,189,0.95)';
            let acceptorColor = this.acceptorColor || 'rgba(224,112,59,0.95)';
            // Ink, not grey: the same dark the interval labels use. A 70/70/70 number over a
            // saturated arc is a light-grey shape on a colored one, which is exactly the case
            // the halo below exists for -- so make the two work together instead of against.
            let labelColor = this.labelColor || '#0b1a2b';
            let maxBarPx = this.maxBarPx || 20;
            // Top of the magnitude scale (e.g. 2 for site strength, 1 for PSI);
            // arc weight / crest are normalized by this while the label shows the
            // real magnitude.
            let magMax = this.magMax || 1;
            // Dominance: a junction's normalized magnitude (0..1) sets both the arc's opacity
            // and its thickness, interpolated between these [weak, strong] pairs. Plain fields
            // on the layer so a saved layer keeps its look and a caller can tune them, e.g.
            // layer.arcAlpha = [0.2, 1]; layer.arcWidth = [0.5, 6].
            //
            // PSI MODE NEEDS THE FULL RANGE. In sites mode every junction drawn is one the
            // model believes in, so a 0.30 alpha floor is a reasonable "weak but real". PSI is
            // a different quantity: a 0% inclusion arc is a junction the transcript does NOT
            // use, and at 0.30 alpha and 0.75px it still read as the canonical splice sitting
            // there -- which is exactly the complaint that a donor-destroying variant sent PSI
            // to 0 while the picture did not change. In PSI mode the floor goes to a genuine
            // ghost and the top of the range is heavier, so the arc that dominates the plot is
            // the pattern that dominates the transcript.
            const __psiMode = (this.magnitudeMode === 'psi');
            let arcAlpha = (Array.isArray(this.arcAlpha) && this.arcAlpha.length === 2) ? this.arcAlpha
                : (__psiMode ? [0.10, 1.00] : [0.30, 0.95]);
            let arcWidth = (Array.isArray(this.arcWidth) && this.arcWidth.length === 2) ? this.arcWidth
                : (__psiMode ? [0.50, 6.00] : [0.75, 4.5]);
            // Below this share of the scale a junction is not a splicing pattern, it is the
            // absence of one. Drawn as a dotted hairline for context -- so you can still see
            // that the annotated junction is there and unused -- and given none of the
            // furniture that says "this happens": no chevrons, no arrow head, no crest label.
            let arcGhost = (typeof this.arcGhost === 'number') ? this.arcGhost : (__psiMode ? 0.02 : 0);
            // How visible a ghosted arc is. Its own number, NOT min(0.14, arcAlpha[0]) as it
            // was: arcAlpha[0] is 0.10 in PSI mode, so that expression quietly pinned ghosts
            // to 0.10 and they were fainter than intended -- readable only on a clean
            // background. A ghost still has to lose to every live arc, so this stays well
            // under arcAlpha[1], but it should be legible as "this junction exists and is
            // not used" rather than nearly invisible.
            let arcGhostAlpha = (typeof this.arcGhostAlpha === 'number') ? this.arcGhostAlpha : 0.34;
            let arcGhostWidth = (typeof this.arcGhostWidth === 'number') ? this.arcGhostWidth : 0.9;
            // A REAL SKIP IS NEVER A HAIRLINE. An exon skipped in even a few percent of
            // transcripts is a finding -- it is the difference between an exon that is
            // constitutive and one that is not -- but 3% of the magnitude scale put it at
            // two thirds of a pixel and under the ghost threshold, so the plot drew the one
            // isoform worth noticing as almost nothing. Above skipFloorMag a skip arc keeps
            // a floor on BOTH width and opacity: 2px at 12% alpha would still be invisible,
            // so pinning the width alone would not have made it visible.
            let skipFloorMag = (typeof this.skipFloorMag === 'number') ? this.skipFloorMag : 0.01;
            let skipFloorPx = (typeof this.skipFloorPx === 'number') ? this.skipFloorPx : 2;
            let skipFloorAlpha = (typeof this.skipFloorAlpha === 'number') ? this.skipFloorAlpha : 0.55;
            // The track's sequence has been edited since this was predicted (see
            // markSplicingLayersStale in baja/bio/track-flexi.js). Every arc becomes a ghost
            // and the layer says so: the old pattern is still visible, but nothing about it
            // reads as a current answer.
            const __stale = !!this.staleSequence;
            let barLabels = (this.barLabels !== false);
            let barWidth = this.barWidth || 3;

            let baselineY = graph.Y(tgraph.Y(0));
            let w = graph.width;

            const __mag = (j) => {
                let dp = (typeof j.dp === 'number') ? j.dp : (j.s || 0);
                let ap = (typeof j.ap === 'number') ? j.ap : (j.s || 0);
                return (typeof j.mag === 'number') ? j.mag : (typeof j.s === 'number') ? j.s : Math.min(dp, ap);
            };
            // Weak arcs first, dominant ones last, so the strongest junction is always the one
            // on top where arcs overlap (competing acceptors, skip arcs over inclusion arcs).
            const __ordered = this.junctions.filter(Boolean).slice().sort((p, q) => __mag(p) - __mag(q));
            // Each site is drawn once per frame even when several junctions share it; the
            // gauge and its value would otherwise be painted on top of themselves.
            const __drawnBars = new Set();
            // ARCS THAT SHARE A JUNCTION. PSI belongs to an exon, and two consecutive
            // cassette exons share the junction between them, so that junction carries one
            // arc per exon -- each with its own, different, PSI. Drawn on identical
            // geometry they land on top of each other and read as one arc that cannot make
            // its mind up. Each repeat on the same endpoints is lifted a little so they are
            // visibly two, and the label says which exon each one is about.
            const __seenSpan = new Map();

            // ---- THIS LAYER'S ARC GEOMETRY, REPLACED ONCE PER DRAW ---------------------
            // The stamps below are what a press is tested against, and they only mean
            // anything for the frame they were drawn in. The first version of this bucketed
            // them by time -- reset only after a gap of 120 ms -- which during a pan or any
            // continuous redraw never fires: the list APPENDED on every frame, a few hundred
            // objects at a time, until the tracks carrying the most junctions were the first
            // to stop drawing. So the entries for this layer are REPLACED here, once per
            // draw of it, which is bounded by the number of junctions it has however long
            // the canvas runs. Entries for other layers are left alone: several sashimi
            // layers share one frame.
            try {
                const __prev = graph.__arcHits_transient_;
                graph.__arcHits_transient_ = (Array.isArray(__prev) ? __prev : []).filter((e) => e && e.layer !== this);
                graph.__arcHitsAt_transient_ = (typeof performance !== 'undefined') ? performance.now() : Date.now();
            } catch (e) { }

            // ONE BAD JUNCTION IS NOT A BAD TRACK.
            // Everything in this loop reads fields off a junction the layer was saved with,
            // and a layer saved by an older model does not carry the same ones: a legacy PSI
            // run stores a shape this code has since grown past. Thrown from here the
            // exception left the whole TRACK unpainted, which reads as a track that failed to
            // load rather than one arc the renderer could not draw -- and the design it came
            // from reads as broken. So each arc is drawn on its own, what cannot be drawn is
            // counted, and the layer says how many and why on its own label.
            let __badArcs = 0, __badWhy = '';
            for (let j of __ordered) {
              try {
                let x1 = graph.X(tgraph.X(j.d));   // donor
                let x2 = graph.X(tgraph.X(j.a));   // acceptor
                if (Math.max(x1, x2) < 0 || Math.min(x1, x2) > w) continue;
                let chord = Math.abs(x2 - x1);
                if (chord < 1) continue;

                let dp = (typeof j.dp === 'number') ? j.dp : (j.s || 0);
                let ap = (typeof j.ap === 'number') ? j.ap : (j.s || 0);
                let s = (typeof j.mag === 'number') ? j.mag
                    : (typeof j.s === 'number') ? j.s : Math.min(dp, ap);
                let sn = Math.max(0, Math.min(1, s / magMax));   // normalized 0..1 for drawing
                let isSkip = (j.kind === 'skip');
                // The model's own 0..1 scale, not the drawing weight (sites mode presents on
                // 0..2), so the 1% threshold means one percent of transcripts.
                const __frac = s / magMax;
                const __skipReal = isSkip && __frac > skipFloorMag;
                // arcGhost of 0 means "no ghosting" (sites mode), NOT "ghost everything at
                // magnitude 0" -- sn <= 0 is true for a zero-strength junction, which quietly
                // turned every one of them into a hairline in sites mode.
                // A skip above the floor is a finding and is never ghosted, however small its
                // share -- only a stale layer can ghost it.
                let isGhost = __stale || (!__skipReal && arcGhost > 0 && sn <= arcGhost);
                // A topology the model proposed that is NOT the annotated exon structure. It
                // is drawn solid and named so a cryptic junction cannot be mistaken for the
                // transcript's own. (Absent on layers saved before junctions carried the flag,
                // where every junction was annotation-derived, so undefined must read as true.)
                let isNovel = (j.annotated === false);

                const __spanKey = Math.round(x1) + ':' + Math.round(x2) + ':' + (isSkip ? 's' : 'i');
                const __rep = __seenSpan.get(__spanKey) || 0;
                __seenSpan.set(__spanKey, __rep + 1);
                let sagitta = Math.max(12, chord / 5) * (0.6 + 0.8 * sn) * (isSkip ? 1.6 : 1.0)
                    * (1 + 0.22 * __rep);
                let radius = (sagitta / 2) + (chord * chord) / (8 * sagitta);
                let offset = Math.sqrt(Math.max(0, radius * radius - (chord / 2) * (chord / 2)));
                let midX = (x1 + x2) / 2;
                let centerX = midX;
                let centerY = baselineY + offset;
                let a1 = Math.atan2(baselineY - centerY, x1 - centerX);
                let a2 = Math.atan2(baselineY - centerY, x2 - centerX);
                // On a minus-strand track the donor sits to the RIGHT of its acceptor, so
                // sweeping from a1 to a2 would take the long way round under the baseline.
                // Always sweep left to right; a1/a2 are still used for the arrow placement.
                let aL = (x1 <= x2) ? a1 : a2;
                let aR = (x1 <= x2) ? a2 : a1;

                let grad = ctx.createLinearGradient(x1, baselineY, x2, baselineY);
                grad.addColorStop(0, donorColor);
                grad.addColorStop(1, acceptorColor);
                ctx.save();
                ctx.beginPath();
                ctx.strokeStyle = grad;
                let __alpha = arcAlpha[0] + (arcAlpha[1] - arcAlpha[0]) * sn;
                let __width = arcWidth[0] + (arcWidth[1] - arcWidth[0]) * sn;
                if (__skipReal && !isGhost) {
                    __alpha = Math.max(__alpha, skipFloorAlpha);
                    __width = Math.max(__width, skipFloorPx);
                }
                ctx.globalAlpha = isGhost ? arcGhostAlpha : __alpha;
                ctx.lineWidth = isGhost ? arcGhostWidth : __width;
                // A slightly longer dash than [1,3]: at 1px on 3px the line reads as a smear
                // rather than as a dotted line once it is bright enough to see properly.
                if (isGhost) ctx.setLineDash([2, 3]); else if (isSkip) ctx.setLineDash([5, 4]); else ctx.setLineDash([]);
                // ---- THE ARC UNDER THE POINTER, LIT FROM BEHIND ------------------------
                // An arc is one line among forty and nothing said it could be pressed. A
                // back-glow under the hovered one answers that before anyone clicks, and
                // it is drawn FIRST, wider and softer and under the line itself, so the
                // arc stays exactly the weight it was: a hover that thickens the line
                // moves it, and on a plot where width means magnitude it would be saying
                // something false.
                let __lit = false;
                try {
                    const __hv = (graph && graph.__arcHover_transient_);
                    __lit = !!__hv && __hv === j;
                } catch (e) { __lit = false; }
                if (__lit) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.setLineDash([]);
                    ctx.globalAlpha = 0.28;
                    ctx.lineWidth = (isGhost ? arcGhostWidth : __width) + 9;
                    ctx.lineCap = 'round';
                    // The stroke stays the arc's own gradient; the SHADOW has to be a
                    // colour string, and assigning the gradient to it is simply ignored --
                    // a glow that silently never appears.
                    ctx.shadowBlur = 14;
                    ctx.shadowColor = donorColor || acceptorColor || 'rgba(40,120,160,1)';
                    ctx.arc(centerX, centerY, radius, aL, aR, false);
                    ctx.stroke();
                    ctx.restore();
                    ctx.beginPath();
                }
                ctx.arc(centerX, centerY, radius, aL, aR, false);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.restore();

                // ---- WHERE THIS ARC WAS JUST DRAWN -------------------------------------
                // An arc is the most informative thing on a sashimi plot and was the one
                // thing on it that could not be pressed: the junction it stands for has a
                // consequence for the transcript, and the only way to ask was to find the
                // exon it belongs to and open that instead.
                //
                // Stamped per frame, in screen space, because that is what it is: the curve
                // is a circle worked out from the tracks' coordinates on every draw, and a
                // rectangle remembered from a pan ago points at a junction that has moved.
                // The press handler honours the latest frame only, exactly as the "?" does.
                try {
                    graph.__arcHits_transient_.push({
                        t: graph.__arcHitsAt_transient_, track: track || null, layer: this, j: j,
                        cx: centerX, cy: centerY, r: radius, a0: aL, a1: aR,
                        x1: x1, x2: x2, ghost: !!isGhost, skip: !!isSkip
                    });
                } catch (e) { }

                // Value labels sit on the OUTER side of each bar: left of a donor that is left
                // of its acceptor, right of one that is right of it (minus strand), and the
                // mirror for the acceptor. Labelled only when the arc is wide enough to keep the
                // two numbers apart.
                // A competing site sits a few nt from the canonical one, so its value would print
                // on top of the canonical's; its share is on the arc label instead.
                let __label = barLabels && chord > 40 && !(j.kind === 'alt-acceptor' || j.kind === 'alt-donor');
                let __kd = 'd' + Math.round(x1), __ka = 'a' + Math.round(x2);
                if (!__drawnBars.has(__kd)) {
                    __drawnBars.add(__kd);
                    this._sashimiBar(ctx, x1, baselineY, dp, donorColor, maxBarPx,
                        { width: barWidth, label: __label, align: (x1 <= x2) ? 'right' : 'left' });
                }
                if (!__drawnBars.has(__ka)) {
                    __drawnBars.add(__ka);
                    this._sashimiBar(ctx, x2, baselineY, ap, acceptorColor, maxBarPx,
                        { width: barWidth, label: __label, align: (x1 <= x2) ? 'left' : 'right' });
                }

                let near = a2 + (a1 - a2) * 0.10;
                let nx = centerX + radius * Math.cos(near);
                let ny = centerY + radius * Math.sin(near);
                if (!isGhost) this._sashimiArrowHead(ctx, x2, baselineY, x2 - nx, baselineY - ny, 8, acceptorColor);
                // Chevrons riding the arc, pointing the way the junction runs (donor -> acceptor).
                // Both ends sit on the upper half of the circle, so the short arc from a1 to a2 is
                // the plain interpolation between the two angles and the direction of travel is
                // sign(a2 - a1). The tangent at angle t is (-sin t, cos t) times that sign. One
                // at the crest whenever the arc is wide enough to carry it, two more at the
                // quarter points on a wide arc, none on a dashed skip arc's short version.
                let __dir = Math.sign(a2 - a1) || 1;
                let __fracs = isGhost ? [] : (chord > 160 ? [0.25, 0.5, 0.75] : (chord > 28 ? [0.5] : []));
                let __csize = 4 + 3 * sn;
                for (let f of __fracs) {
                    let t = a1 + (a2 - a1) * f;
                    let cx = centerX + radius * Math.cos(t), cy = centerY + radius * Math.sin(t);
                    this._sashimiChevron(ctx, cx, cy, -Math.sin(t) * __dir, Math.cos(t) * __dir, __csize, labelColor);
                }

                // Arc weight label at the crest — shown whenever the arc is wide
                // enough to fit the number (independent of base-level zoom). Drawn on its
                // side, a quarter turn anticlockwise, like every other label on this canvas:
                // arcs sharing a donor crest within a few pixels of each other, so flat
                // numbers collided horizontally where turned ones do not. Dark ink over a
                // white halo, the same pairing the interval labels use.
                //
                // The number shown is s / magMax, NOT s. The magnitude carried on a junction
                // is a drawing weight -- site strength is presented on a 0-2 scale -- so the
                // raw field is twice the model's probability in sites mode, and printing it
                // put a "1.86" on a junction the model scored 0.93.
                //
                // PSI is a percentage by definition and reads as one. 0% and 100% are kept:
                // a constitutive exon fully included, and a skip arc for one, are the two most
                // informative answers PSINet gives, and the old "skip the round numbers" rule
                // meant a PSI plot of a well-behaved transcript carried no numbers at all.
                const __isPsi = (this.magnitudeMode === 'psi');
                const __value = __frac;                  // the model's own 0..1 scale
                let label, __show;
                if (__isPsi) {
                    // Named when the arc is wide enough to carry the word, because inclusion
                    // and skip arcs quote different quantities (PSI and 1-PSI) and sit on top
                    // of each other at the same event.
                    // NAME WHAT THE ARC IS. A skip arc is about ONE exon -- the one being
                    // skipped -- so it reads "skip e8 4%". An inclusion arc is a JUNCTION
                    // between two exons and is not about either one's PSI, so it reads
                    // "e7-e8 96%": the share of transcripts that splice straight from one to
                    // the other. Labelling those with a single exon's PSI is what put two
                    // different percentages on one intron leap.
                    let __ex = '';
                    const __exs = Array.isArray(j.exons) ? j.exons.filter((n) => n != null) : null;
                    if (isSkip) { if (j.exon != null) __ex = 'e' + j.exon + ' '; }
                    else if (__exs && __exs.length >= 2) __ex = 'e' + __exs[0] + '\u2013e' + __exs[__exs.length - 1] + ' ';
                    else if (__exs && __exs.length === 1) __ex = 'e' + __exs[0] + ' ';
                    else if (j.exon != null) __ex = 'e' + j.exon + ' ';
                    label = (isNovel && chord > 100 ? 'new ' : '')
                        + (chord > 60 ? (isSkip ? 'skip ' : '') : '')
                        + ((chord > 80 || __rep > 0) ? __ex : '')
                        + Math.round(__value * 100) + '%';
                    // A COMPETING SITE at an annotated edge: say which edge and how far it moves
                    // it, "e16 AG −6nt 3%", since the arc alone sits a few pixels from the
                    // canonical one and reads as the same junction. Below 1% it shows one
                    // decimal rather than a misleading 0%.
                    if (j.kind === 'alt-acceptor' || j.kind === 'alt-donor') {
                        const __sh = (j.shift == null) ? '' : ((j.shift > 0 ? '+' : '−') + Math.abs(j.shift) + 'nt ');
                        const __p = __value * 100;
                        label = (chord > 80 && j.exon != null ? 'e' + j.exon + ' ' : '')
                            + (j.kind === 'alt-acceptor' ? 'AG ' : 'GT ') + __sh
                            + (__p < 1 ? __p.toFixed(1) : Math.round(__p)) + '%';
                    }
                    __show = chord > 12 && !isGhost;
                } else {
                    label = __value.toFixed(2);
                    __show = chord > 22 && label !== '0.00';
                }
                if (__show) {
                    let topY = centerY - radius;
                    ctx.save();
                    ctx.font = 'bold 10px Arial';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    // A vertical label grows upward from its center, so the center sits half
                    // its own length above the crest and the number never lies across the arc.
                    const __lw = ctx.measureText(label).width;
                    ctx.translate(midX, topY - 4 - __lw / 2);
                    ctx.rotate(-Math.PI / 2);
                    ctx.lineWidth = 3;
                    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
                    ctx.lineJoin = 'round';
                    ctx.miterLimit = 2;
                    ctx.strokeText(label, 0, 0);
                    ctx.fillStyle = labelColor;
                    ctx.fillText(label, 0, 0);
                    ctx.restore();
                }
              } catch (__arcErr) {
                __badArcs++;
                if (!__badWhy) __badWhy = (__arcErr && __arcErr.message) ? __arcErr.message : ('' + __arcErr);
              }
            }
            // SAID, NOT SWALLOWED. A layer quietly drawing four of its nine arcs is worse
            // than one that fails loudly: the four that drew look like the whole answer.
            if (__badArcs) {
                try {
                    this.staleArcs = { n: __badArcs, why: __badWhy, of: __ordered.length };
                    const __nm = (this.name || 'This layer');
                    if (graph.setError) {
                        graph.setError(' ' + __nm + ': ' + __badArcs + ' of ' + __ordered.length
                            + ' arcs could not be drawn (' + __badWhy + '). This layer was saved '
                            + 'by an older run and does not carry what the current one draws '
                            + 'from; re-run the model on this track to replace it. ');
                    }
                } catch (e) { }
            }
            // HOW STABLY EACH EXON SPLICES, said on the exon itself.
            //
            // The arcs already carry the numbers, but reading an exon's stability off them
            // means finding its skip arc, noticing the dashes, and subtracting from 100 --
            // and an exon with no skip arc at all, which is the commonest and best case,
            // carries no number anywhere. So each annotated exon gets the answer written on
            // it: PSI, the share of transcripts that keep the exon, as a percentage.
            //
            // It is 1 minus the exon's largest skip share, on the model's own 0..1 scale
            // (mag / magMax, not the drawing weight). No skip arc means nothing was predicted
            // to skip it: 100%, which is what "constitutive" means and is said in that word.
            //
            // BELOW THE EXON, which is the only side of it that stays quiet. Above the
            // capsule are the codon-number row and the amino-acid letters, published by
            // track.js as offsets ABOVE the baseline (__pepIndexTopUpPx / __pepMidUpPx in
            // flexigraph/gene-draw.js) and dense in exactly the band this tag needs once
            // zoomed in; a plate wide enough to cover them is a plate that hides the
            // sequence. Underneath, gene-draw.js deliberately keeps the lower part of the
            // track clear, so the tag has the room to itself.
            //
            // Measured from the exon INDEX DISC, not from the capsule: that disc is 40px
            // and opaque, centred on the capsule and horizontally centred on the exon --
            // the very spot this tag occupies -- so 10px below a 14px capsule would put
            // the text underneath it and bring back the "99%   utive" it replaced.
            // Skipped where the exon is too narrow to hold it, and where it would land on
            // a label already drawn this frame: a number half written over another is
            // worse than the gap it fills.
            if (this.magnitudeMode === 'psi' && this.showExonStability !== false
                && track && Array.isArray(track.annotations) && this.junctions.length) {
                const skipOf = new Map();
                for (const j of this.junctions) {
                    if (!j || j.kind !== 'skip' || j.exon == null) continue;
                    const f = Math.max(0, Math.min(1, (typeof j.mag === 'number' ? j.mag : 0) / magMax));
                    const k = +j.exon;
                    if (!(f <= (skipOf.get(k) || 0))) skipOf.set(k, f);
                }
                // layer.untrustedSpans comes back from the PSI run as genomic [xi, xf]
                // intervals, so the match is by overlap and needs no exon numbering: an
                // index mapping that went wrong here would mark the wrong exon untrusted
                // and leave the bad one wearing a confident number.
                // THE WORST A VARIANT DOES TO THIS EXON. Containment first, then nearness:
                // a canonical GT/AG mutation sits just OUTSIDE the exon it destroys, in the
                // intron, so an inside-only test would miss the class with the largest
                // effect of all.
                const __vfx = Array.isArray(this.variantEffects) ? this.variantEffects : [];
                const variantAt = (an) => {
                    if (!__vfx.length) return null;
                    const lo2 = Math.min(+an.xi, +an.xf), hi2 = Math.max(+an.xi, +an.xf);
                    let best = null;
                    for (const v of __vfx) {
                        if (v.skipped || !isFinite(+v.dpsi)) continue;
                        const inside = (+v.pos >= lo2 && +v.pos <= hi2);
                        if (!inside && !(+v.pos >= lo2 - 30 && +v.pos <= hi2 + 30)) continue;
                        if (!best || (inside && !best.inside)
                            || (inside === best.inside && Math.abs(+v.dpsi) > Math.abs(+best.v.dpsi))) {
                            best = { v: v, inside: inside };
                        }
                    }
                    // Only when it moved something. A variant the model says does nothing to
                    // splicing is a real answer and belongs in the table, not written across
                    // the exon: most pathogenic variants are pathogenic in the PROTEIN and
                    // leave inclusion alone, and tagging those would cry wolf on every one.
                    if (!best) return null;
                    const d = Math.abs(+best.v.dpsi);
                    return (d >= 0.05 || +best.v.canonicalSite > 0) ? best.v : null;
                };
                const __mrows = Array.isArray(this.measuredPsi) ? this.measuredPsi : [];
                const measuredAt = (an) => {
                    if (!__mrows.length) return null;
                    const lo2 = Math.min(+an.xi, +an.xf), hi2 = Math.max(+an.xi, +an.xf);
                    for (const m of __mrows) {
                        const a2 = Math.min(+m.xi, +m.xf), b2 = Math.max(+m.xi, +m.xf);
                        if (isFinite(a2) && isFinite(b2) && a2 <= hi2 && b2 >= lo2) return m;
                    }
                    return null;
                };
                const __uspans = Array.isArray(this.untrustedSpans) ? this.untrustedSpans : [];
                const untrustedWhy = (an) => {
                    if (!__uspans.length) return null;
                    const lo2 = Math.min(+an.xi, +an.xf), hi2 = Math.max(+an.xi, +an.xf);
                    for (const u of __uspans) {
                        const a2 = Math.min(+u.xi, +u.xf), b2 = Math.max(+u.xi, +u.xf);
                        if (isFinite(a2) && isFinite(b2) && a2 <= hi2 && b2 >= lo2) return (u.why || '');
                    }
                    return null;
                };
                const BADGE_R = 20;                 // the exon number's disc, at this zoom
                // 10px below the exon as drawn, disc included. One straight row for every
                // exon on the track: deriving the offset per exon from whether that one
                // shows its number would stagger the tags into two rows and make the
                // track harder to read than the gap it would save.
                //
                // MEASURED FROM THE LINE THE EXON IS ON, not from track y=0. They are the
                // same for an ordinary exon -- track-flexi.js getAnnotation says an exon's
                // annotation.y is 0, the baseline -- but they are NOT the same when the
                // layer's tgraph is a parent track and the exons belong to a child, which
                // is how a transcript under a gene is drawn. Reading the line off the
                // annotations themselves is right in both cases and identical in the first.
                let __annY = null;
                for (const an of track.annotations) {
                    if (!an || ('' + an.type).toLowerCase() !== 'exon' || an.index == null) continue;
                    __annY = graph.Y(tgraph.Y(+an.y || 0));
                    break;
                }
                const exonRowY = (__annY != null && isFinite(__annY)) ? __annY : baselineY;
                // AND INSIDE THE CANVAS. A row computed below the exon can land past the
                // bottom edge, where it is not drawn and not reported: the tag simply is
                // not there, which is indistinguishable from the model having said nothing.
                // Clamped rather than dropped, because a tag slightly out of place is a
                // complaint and a missing one is a silent failure.
                const __h = (ctx.canvas && ctx.canvas.height) || 0;
                let ly = exonRowY + BADGE_R + 10;
                if (__h > 40) ly = Math.max(12, Math.min(__h - 12, ly));
                // Published for diagnosis: when the tag is not where it is expected, this
                // says where it actually went without needing a screenshot to guess from.
                this.exonStabilityRowY = ly;
                const placed = [];
                ctx.save();
                ctx.font = 'bold 13px Arial';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.lineJoin = 'round';
                ctx.miterLimit = 2;
                for (const an of track.annotations) {
                    if (!an || ('' + an.type).toLowerCase() !== 'exon' || an.index == null) continue;
                    const ex0 = graph.X(tgraph.X(Math.min(+an.xi, +an.xf)));
                    const ex1 = graph.X(tgraph.X(Math.max(+an.xi, +an.xf) + 1));
                    if (!isFinite(ex0) || !isFinite(ex1)) continue;
                    const lo = Math.min(ex0, ex1), hi = Math.max(ex0, ex1);
                    if (hi < 0 || lo > w) continue;
                    // NO NUMBER WHERE THE NUMBER IS NOT ABOUT THIS EXON. An exon in
                    // duplicated sequence was quantified from reads its twin could equally
                    // have produced, so its training label is a blend and the prediction is
                    // a faithful reproduction of the wrong gene: SMN2 exon 7 is labelled
                    // 84% and is really about 10%, and the model said 96%. Printing that as
                    // "96% constitutive" on an ASO target is the worst of the options here,
                    // because it is legible, confident and wrong. The tag says so instead,
                    // in grey, and names what the sequence is shared with when it is known.
                    // A MEASUREMENT OUTRANKS BOTH. Where someone has measured this exon's
                    // inclusion, that is the number to show: the prediction is the part that
                    // could not be trusted, and having no trustworthy prediction is a reason
                    // to show a measurement rather than to show nothing. Said as "measured"
                    // and drawn in violet so it is never read as model output, and given as
                    // approximate because the published figure varies by assay and cell type
                    // -- a bare "10%" would trade one false precision for another.
                    const meas = measuredAt(an);
                    const vfx = meas ? null : variantAt(an);
                    const untrusted = meas ? null : untrustedWhy(an);
                    const psi = (meas && isFinite(+meas.psi))
                        ? +meas.psi : 1 - (skipOf.get(+an.index) || 0);
                    const pct = (psi >= 0.995) ? 100 : Math.round(psi * 100);
                    // WITH THE VARIANT, said as a move and not as a single number: the
                    // reader needs what it was as well as what it becomes, or a low number
                    // reads as an exon that was always weak. Declared here, with pct,
                    // because every form of the label below is free to use it.
                    const vpct = vfx ? Math.round(100 * (+vfx.psiAlt)) : null;
                    // The long form says what the number means; the short one is the number,
                    // for an exon with room for one and not the other.
                    const full = meas
                        ? ('e' + an.index + ' \u00b7 ~' + pct + '% measured'
                           + (meas.gene ? (' \u00b7 ' + meas.gene
                              + (meas.exon ? (' e' + meas.exon) : '')) : ''))
                        : vfx
                        ? ('e' + an.index + ' \u00b7 ' + pct + '% \u2192 ' + vpct + '% with '
                           + (vfx.ref || '?') + '>' + (vfx.alt || '?')
                           + (+vfx.canonicalSite > 0 ? ' \u00b7 splice site' : ''))
                        : (untrusted != null)
                        ? ('e' + an.index + ' \u00b7 PSI not trusted'
                           + (untrusted ? (' \u00b7 ' + untrusted) : ''))
                        : ('e' + an.index + ' \u00b7 ' + pct + '% '
                           + (pct >= 100 ? 'constitutive' : 'stable'));
                    // A MIDDLE FORM, so the exon number survives the squeeze. Naming the
                    // twin locus makes the long form half again as wide as the trusted one,
                    // which at ordinary zoom drops a flagged exon straight to the bare word
                    // and loses WHICH exon is flagged -- on a track where some exons are
                    // trusted and some are not, that is the one thing worth keeping.
                    const mid = meas ? ('e' + an.index + ' \u00b7 ~' + pct + '% measured')
                        // The base change rides in the middle form too: it is three
                        // characters and it is what tells the reader WHICH lollipop under
                        // the exon did this, on a track carrying eleven of them.
                        : vfx ? ('e' + an.index + ' \u00b7 ' + pct + '% \u2192 ' + vpct + '% '
                                 + (vfx.ref || '?') + '>' + (vfx.alt || '?'))
                        : (untrusted != null) ? ('e' + an.index + ' \u00b7 not trusted') : null;
                    const short = meas ? ('~' + pct + '%')
                        : vfx ? (pct + '\u2192' + vpct + '%')
                        : (untrusted != null) ? 'untrusted' : (pct + '%');
                    const span = hi - lo;
                    const wFull = ctx.measureText(full).width;
                    const wMid = mid ? ctx.measureText(mid).width : 0;
                    const wShort = ctx.measureText(short).width;
                    let text = null, tw = 0;
                    if (span >= wFull + 8) { text = full; tw = wFull; }
                    else if (mid && span >= wMid + 7) { text = mid; tw = wMid; }
                    else if (span >= wShort + 6) { text = short; tw = wShort; }
                    if (!text) continue;
                    const cx = (lo + hi) / 2;
                    const x0 = cx - tw / 2 - 2, x1 = cx + tw / 2 + 2;
                    if (placed.some((r) => x0 < r.x1 && x1 > r.x0)) continue;
                    placed.push({ x0: x0, x1: x1 });
                    // Green while the exon is kept, amber once a meaningful share skips it,
                    // red when most transcripts do: the colour is the reading, the number is
                    // the measurement.
                    // Coloured by what the exon becomes WITH the variant, not by what it was:
                    // the point of the tag is the consequence.
                    const cpct = vfx ? vpct : pct;
                    const col = meas ? '#6d28d9'
                        : vfx ? ((+vfx.dpsi <= -0.05 || +vfx.canonicalSite > 0) ? '#b91c1c'
                                 : (cpct >= 90 ? '#15803d' : cpct >= 50 ? '#b45309' : '#b91c1c'))
                        : (untrusted != null) ? '#475569'
                        : (cpct >= 90) ? '#15803d' : (cpct >= 50 ? '#b45309' : '#b91c1c');
                    // AN OPAQUE CHIP, NOT A HALO. A white outline on the glyphs lets
                    // whatever is behind show through between the strokes, and behind this
                    // is the amino-acid row: dense, same size, and the reason the tag read
                    // as blocked. A filled plate behind the text covers it outright.
                    const ch = 16;
                    ctx.fillStyle = 'rgba(255,255,255,0.95)';
                    if (ctx.roundRect) {
                        ctx.beginPath();
                        ctx.roundRect(x0 - 2, ly - ch / 2, (x1 - x0) + 4, ch, 4);
                        ctx.fill();
                    } else {
                        ctx.fillRect(x0 - 2, ly - ch / 2, (x1 - x0) + 4, ch);
                    }
                    ctx.fillStyle = col;
                    ctx.fillText(text, cx, ly);
                }
                ctx.restore();
            }
            // BRANCH POINTS. Each annotated acceptor's predicted branch-site A, drawn just under
            // the baseline as a violet diamond joined by a dotted line to its AG, so the
            // branch point, the polypyrimidine tract and the acceptor read as one unit. Filled
            // when the splice-site model backs it (changing that A lowers the acceptor), hollow
            // when it does not; a second candidate that keeps 20% or more is drawn small and
            // hollow. Labelled "BP" when there is room, and with its motif and distance once
            // zoomed in. layer.showBranchPoints = false hides them.
            if (this.showBranchPoints !== false && Array.isArray(this.branchPoints)) {
                const BPC = this.branchPointColor || '#7b3fa0';
                const diamond = (x, y, r, fill) => {
                    ctx.beginPath();
                    ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
                    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.stroke();
                    ctx.lineWidth = 1.4; ctx.strokeStyle = BPC; ctx.stroke();
                    if (fill) { ctx.fillStyle = BPC; ctx.fill(); }
                };
                for (const bp of this.branchPoints) {
                    const B = bp && bp.best;
                    if (!B || B.x == null || bp.acceptor == null) continue;
                    const xb = graph.X(tgraph.X(B.x)), xa = graph.X(tgraph.X(bp.acceptor));
                    if (Math.max(xb, xa) < 0 || Math.min(xb, xa) > w) continue;
                    const y = baselineY + 8;
                    ctx.save();
                    ctx.globalAlpha = __stale ? 0.35 : 1;
                    ctx.setLineDash([2, 2]);
                    ctx.lineWidth = 1;
                    ctx.strokeStyle = BPC;
                    ctx.beginPath(); ctx.moveTo(xb, y); ctx.lineTo(xa, y); ctx.stroke();
                    ctx.setLineDash([]);
                    for (const o of (bp.others || [])) {
                        if (!(o && o.prob >= 0.2 && o.x != null)) continue;
                        diamond(graph.X(tgraph.X(o.x)), y, 3, false);
                    }
                    diamond(xb, y, 5, !(B.support != null && B.support < 0.2));
                    const span = Math.abs(xa - xb);
                    if (span > 10) {
                        const txt = span > 110
                            ? 'BP ' + (B.motif ? B.motif.slice(0, 3) + '[' + B.motif[3] + ']' + B.motif.slice(4) + ' ' : '') + '−' + B.dist
                            : 'BP';
                        ctx.font = 'bold 9px Arial';
                        ctx.textAlign = (xb <= xa) ? 'right' : 'left';
                        ctx.textBaseline = 'middle';
                        const tx = xb + ((xb <= xa) ? -8 : 8);
                        ctx.lineWidth = 3; ctx.lineJoin = 'round';
                        ctx.strokeStyle = 'rgba(255,255,255,0.92)';
                        ctx.strokeText(txt, tx, y);
                        ctx.fillStyle = BPC;
                        ctx.fillText(txt, tx, y);
                    }
                    ctx.restore();
                }
            }
            if (__stale) {
                ctx.save();
                ctx.font = 'bold 10px Arial';
                ctx.textAlign = 'left';
                ctx.textBaseline = 'alphabetic';
                const __msg = 'sequence edited since this was predicted — re-run';
                const __tx = 6, __ty = baselineY - maxBarPx - 20;
                ctx.lineWidth = 3;
                ctx.strokeStyle = 'rgba(255,255,255,0.92)';
                ctx.lineJoin = 'round';
                ctx.miterLimit = 2;
                ctx.strokeText(__msg, __tx, __ty);
                ctx.fillStyle = '#a8431a';
                ctx.fillText(__msg, __tx, __ty);
                ctx.restore();
            }

            // The per-exon reliability tag is drawn ONCE, in the exon-stability pass
            // above, off track.annotations. An earlier pass here drew a second tag from
            // layer.exonStability, below the baseline, so every exon carried two labels
            // saying the same thing in different words and the pair collided with the
            // exon badge between them. The scoring on layer.exonStability is still used:
            // it is what the reliability RANKING reads, and it is weighted by conservation
            // and by functional sites, which the drawn tag deliberately is not.
            ctx.lineWidth = 1;
            ctx.textAlign = 'left';
        }


        // MIGRATION: a cis-regulatory layer saved before the sequence-line fix.
        //
        // Eight different code paths rebuild a saved layer, each with its own class
        // dispatch (load-track.js, gene.js, gene2plates.js, copyLayers, liftLayers...), and
        // a CisLayer falls through all but two of them into a plain TrackLayer. It then
        // renders here, with three defects baked into its own JSON:
        //
        //   * a symmetric grid, so the loop below anchors its bars at the middle of the
        //     layer box instead of on the sequence line
        //   * interval text of '', which makes the label branch substitute the LAYER NAME,
        //     printing it once per window
        //   * no labelZoomThreshold, so it labels at any useful zoom
        //
        // Repairing it here rather than in each loader means one place to be correct, and
        // it catches loaders not yet written. Restoring the prototype is what does the real
        // work: the layer's own painter then draws it properly and fixes the saved grid on
        // its first frame (syncFallbackGrid). Guarded on the painter being ABSENT, so a
        // live layer never enters this, and it runs at most once per layer.
        async __migrateCisLayer() {
            if (this.type !== 'CisLayer' || typeof this.paint === 'function') return false;
            if (this.__cisMigrated) return false;
            this.__cisMigrated = true;
            try {
                const CisLayer = await exec('baja/bio/splicing/cis-layer.js');
                if (!CisLayer || typeof CisLayer.prototype.paint !== 'function') return false;
                // hydrate() restores the prototype AND the class field defaults. Setting the
                // prototype alone leaves every field undefined, and the painter throws on the
                // first one it reads.
                if (typeof CisLayer.hydrate === 'function') CisLayer.hydrate(this);
                else Object.setPrototypeOf(this, CisLayer.prototype);
                this.labelZoomThreshold = 1e9;
                for (const i of (this.intervals || [])) { if (!i.t) i.t = ' '; }
                // Very early saves stored no window list. The interval y IS the scaled
                // impact, so treating it as the impact with peak = amplitude reproduces the
                // same bars exactly. z and coverage are gone, so those are left at full
                // confidence rather than invented.
                if (!Array.isArray(this.windows) || !this.windows.length) {
                    const amp = this.amplitude || 0.82;
                    this.windows = (this.intervals || []).map((i) => ({
                        x0: +i.x1, x1: +i.x2, impact: +i.y, z: 4, covered: 1
                    }));
                    this.peak = amp;
                }
                return true;
            } catch (e) { return false; }
        }

        // DECORATION: a y-axis for the layer's values and a label ABOVE the track with an arrow
        // down to the feature it describes, so the label never sits on the sequence.
        //
        //   this.decor = {
        //     axis:    { ticks: [0, 1, 2], labels: ['0', '1 typical', '2'], title: 'transfer' },
        //     callout: { text: '...', x0: <world x>, x1: <world x>, color: 'rgba(...)' },
        //     help:    { title: '...', rows: [['term', 'what it means'], ...], note: '...' }
        //   }
        // With `help`, a round "?" follows the label; pressing it opens the explanation.
        //
        // Plain data, so it survives JSON save / reload and copyTrackLayer (Object.assign onto a
        // new TrackLayer). Several decorated layers on one track stack their labels upwards,
        // one row each, and put their axes side by side at the track's right edge, instead of
        // drawing on top of one another.
        __drawDecor(ctx, graph, __track) {
            const d = this.decor || {};
            const tg = this.tgraph;
            const W = (graph && graph.grid && graph.grid.width) || (ctx.canvas && ctx.canvas.width) || 0;
            const yLo = tg.Y(tg.ymin != null ? tg.ymin : 0), yHi = tg.Y(tg.ymax != null ? tg.ymax : 1);
            const top = Math.min(yLo, yHi), bottom = Math.max(yLo, yHi);
            const leftWorld = Math.min(tg.X(tg.xmin != null ? tg.xmin : 0), tg.X(tg.xmax != null ? tg.xmax : 0));
            const rightWorld = Math.max(tg.X(tg.xmin != null ? tg.xmin : 0), tg.X(tg.xmax != null ? tg.xmax : 0));
            const color = (d.callout && d.callout.color) || this.color || 'rgba(60,60,60,0.9)';
            ctx.save();
            try {
                // ---- y-axis at the RIGHT edge of the part of the track that is on screen -------
                // (the left edge carries the track's name tab). Several decorated layers on one
                // track each get their own axis, side by side, 46 px apart.
                const decorated = ((__track && __track.track_layers) || []).filter((l) => l && l.decor && l.visible !== false);
                if (d.axis && Array.isArray(d.axis.ticks) && d.axis.ticks.length && bottom - top >= 12) {
                    const k = Math.max(0, decorated.filter((l) => l.decor.axis).indexOf(this));
                    const ax = Math.min(rightWorld, W) - 3 - k * 46;
                    if (ax > Math.max(leftWorld, 0) + 40) {
                        ctx.strokeStyle = 'rgba(70,70,70,0.75)';
                        ctx.lineWidth = 1;
                        ctx.beginPath();
                        ctx.moveTo(ax + 0.5, top);
                        ctx.lineTo(ax + 0.5, bottom);
                        ctx.stroke();
                        ctx.font = '9px Arial';
                        ctx.textAlign = 'right';
                        ctx.textBaseline = 'middle';
                        const labels = d.axis.labels || d.axis.ticks.map(String);
                        let lastY = null;
                        d.axis.ticks.forEach((v, i) => {
                            const y = tg.Y(v);
                            if (y < top - 1 || y > bottom + 1) return;
                            ctx.strokeStyle = color;
                            ctx.beginPath();
                            ctx.moveTo(ax - 4, y + 0.5);
                            ctx.lineTo(ax, y + 0.5);
                            ctx.stroke();
                            if (lastY == null || Math.abs(y - lastY) >= 10) {
                                ctx.fillStyle = color;
                                ctx.fillText(labels[i], ax - 6, Math.min(Math.max(y, top + 5), bottom - 5));
                                lastY = y;
                            }
                        });
                        if (d.axis.title && bottom - top >= 40) {
                            ctx.save();
                            ctx.translate(ax + 3, (top + bottom) / 2);
                            ctx.rotate(Math.PI / 2);
                            ctx.textAlign = 'center';
                            ctx.textBaseline = 'bottom';
                            ctx.fillStyle = color;
                            ctx.fillText(d.axis.title, 0, 0);
                            ctx.restore();
                        }
                    }
                }
                // ---- label above the track, arrow down to the feature --------------------------
                const c = d.callout;
                if (c && c.text) {
                    // which row: this layer's position among the decorated layers of the track
                    // Layers draw in track_layers order, so the LAST decorated layer takes the
                    // lowest row: its label plate is painted after the longer arrows of the rows
                    // above and covers them, and the arrows read as passing behind it.
                    const withCallout = decorated.filter((l) => l.decor.callout);
                    const row = Math.max(0, withCallout.length - 1 - withCallout.indexOf(this));
                    const ROW = 14, GAP = 17;          // GAP leaves a visible arrow even for a single label
                    const labelY = top - GAP - row * ROW;
                    const fx0 = tg.X(Math.min(c.x0, c.x1)), fx1 = tg.X(Math.max(c.x0, c.x1));
                    const vis0 = Math.max(fx0, 0), vis1 = Math.min(fx1, W);
                    if (vis1 > vis0 && labelY > 4) {
                        const tipX = (vis0 + vis1) / 2;
                        ctx.font = '11px Arial';
                        const tw = ctx.measureText(c.text).width;
                        // room for the round "?" after the text when the layer carries help
                        const HELP_R = 6, helpW = d.help ? (HELP_R * 2 + 6) : 0;
                        const lx = Math.max(4, Math.min(tipX - (tw + helpW) / 2, W - tw - helpW - 4));
                        // bracket over the feature's visible span, then the arrow from the label
                        ctx.strokeStyle = color;
                        ctx.fillStyle = color;
                        ctx.lineWidth = 1.2;
                        const bracketY = top - 3;
                        ctx.beginPath();
                        ctx.moveTo(vis0, bracketY + 2); ctx.lineTo(vis0, bracketY);
                        ctx.lineTo(vis1, bracketY); ctx.lineTo(vis1, bracketY + 2);
                        ctx.stroke();
                        ctx.beginPath();
                        ctx.moveTo(tipX, labelY + 5);
                        ctx.lineTo(tipX, bracketY - 1);
                        ctx.stroke();
                        ctx.beginPath();                      // arrowhead
                        ctx.moveTo(tipX, bracketY);
                        ctx.lineTo(tipX - 3.5, bracketY - 5);
                        ctx.lineTo(tipX + 3.5, bracketY - 5);
                        ctx.closePath();
                        ctx.fill();
                        // the label on a light plate so it reads over whatever is above the track
                        ctx.fillStyle = 'rgba(255,255,255,0.85)';
                        ctx.fillRect(lx - 3, labelY - 7, tw + 6, 13);
                        ctx.fillStyle = color;
                        ctx.textAlign = 'left';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(c.text, lx, labelY);
                        // "?" button: opens decor.help (baja/bio/decor-help.js). Its screen position
                        // is stamped every frame; the editor's press handler only honours stamps
                        // from the latest frame, so a scrolled-away label cannot catch a click.
                        if (d.help) {
                            const hx = lx + tw + 6 + HELP_R, hy = labelY;
                            ctx.beginPath();
                            ctx.arc(hx, hy, HELP_R, 0, 2 * Math.PI);
                            ctx.fillStyle = 'rgba(255,255,255,0.95)';
                            ctx.fill();
                            ctx.lineWidth = 1.2;
                            ctx.strokeStyle = color;
                            ctx.stroke();
                            ctx.fillStyle = color;
                            ctx.font = 'bold 9px Arial';
                            ctx.textAlign = 'center';
                            ctx.fillText('?', hx, hy + 0.5);
                            const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
                            this.__helpRect = { x: hx, y: hy, r: HELP_R, t: now };
                            try { window.__decorHelpLastDraw = now; } catch (e) { }
                        }
                    }
                }
            } finally {
                ctx.restore();
            }
        }

        async draw(parentTrack, graph, __track) {
            this.__helpRect = null;     // re-stamped by __drawDecor if the "?" is drawn this frame
            if (!this.visible) {
                return;
            }
            // Re-dispatch once repaired, so the layer's own painter takes it from here.
            if (await this.__migrateCisLayer()) return this.draw(parentTrack, graph, __track);
            // Rehydrate a plain-object tgraph (e.g. from a JSON clone / reload) back into a
            // real MGrid so rescale()/X()/Y() work — otherwise draw crashes the whole track.
            if (!this.tgraph || typeof this.tgraph.rescale !== 'function') {
                this.tgraph = Object.assign(new MGrid(0, 0, 100, 100), this.tgraph || {});
            }
            if (!graph.inFrame(__track.tgraph.xi, __track.tgraph.yi, __track.tgraph.width, __track.tgraph.height)) {
                return;
            }
            // Sashimi layers carry their arcs as plain `junctions` data (so they
            // survive JSON save/reload as a base TrackLayer). Render them here.
            if (this.arc_type === 'SpliceSashimi' && Array.isArray(this.junctions) && this.junctions.length) {
                this.drawSashimi(parentTrack, graph, __track);
                return;
            }
            let canvas = graph.canvas;
            let ctx = canvas.getCTX();
            this.tgraph.rescale();
            if (this.svgs && this.svgs.length > 0 && this.track_layer_imgs.length === 0) {
                this.reloadSVGs();
            }
            let screencell = graph.screenWidth(parentTrack.screenWidth(1))
            try {
                for (let s of this.track_layer_imgs) {
                    ctx.drawImage(s, this.tgraph.xi, this.tgraph.yi, this.tgraph.width, this.tgraph.height);
                }

                if (this.annotations && this.annotations.length > 0) {
                    const groups = {};
                    let annot = this.annotations;
                    annot.forEach(annotation => {
                        if (!groups[annotation.name]) {
                            groups[annotation.name] = [];
                        }
                        groups[annotation.name].push(annotation.xi);
                    });
                    Object.keys(groups).forEach((name, index) => {
                        const xis = groups[name].sort((a, b) => a - b);
                        const color = this.color;
                        for (let i = 0; i < xis.length - 1; i++) {
                            const xCenter = ((this.tgraph.X(xis[i])) + (this.tgraph.X(xis[i + 1]))) / 2;
                            const yCenter = (this.tgraph.yi + this.tgraph.height);
                            const radius = ((this.tgraph.X(xis[i + 1])) - (this.tgraph.X(xis[i]))) / 2;

                            ctx.beginPath();
                            ctx.strokeStyle = color;
                            ctx.lineWidth = 1;
                            ctx.arc(xCenter, yCenter, radius, 0, Math.PI, true);
                            ctx.stroke();

                            const arcTopX = xCenter;
                            const arcTopY = yCenter - radius;

                            ctx.save();

                            ctx.translate(arcTopX, arcTopY);
                            ctx.rotate(45 * Math.PI / 180);

                            ctx.textAlign = 'center';
                            ctx.textBaseline = 'bottom';
                            ctx.font = "10px Arial";
                            ctx.fillStyle = color;
                            ctx.fillText(name, 0, 0);

                            ctx.restore();
                        }
                    });
                    for (let a of this.annotations) {
                        a.draw(graph, __track);
                    }
                }
                ctx.fillStyle = this.fillstyle;
                // A stroked polygon (polygon_type other than 'fill') used to inherit
                // whatever strokeStyle the annotation-arc loop above happened to leave
                // behind, or the canvas default when there were no annotations, so a
                // line layer drew in an arbitrary colour. Set it from the layer.
                ctx.strokeStyle = this.color;
                ctx.lineWidth = 2;
                ctx.lineCap = 'butt';
                ctx.textBaseline = 'middle';
                ctx.font = "10px Arial";
                let n = 1;

                let startx = parentTrack.Xwc(graph.grid.Xwc(0) - 2 * parentTrack.xi)
                let stopx = parentTrack.Xwc(graph.grid.Xwc(graph.grid.width) - 2 * parentTrack.xi)

                if (this.polygonpts && this.polygonpts.length > 2) {

                    (() => {

                        const clipped = clipPolylineX(this.polygonpts, startx, stopx);
                        if (clipped.length < 2) return;

                        const screenPolyline = new Array(clipped.length);
                        for (let i = 0; i < clipped.length; i++) {
                            const p = clipped[i];

                            screenPolyline[i] = {
                                x: this.tgraph.X(p.x + 1),
                                y: this.tgraph.Y(p.y),
                            };
                        }

                        const simp = simplifyTo(screenPolyline, MAX_DRAW_POINTS);
                        if (simp.length < 2) return;

                        ctx.beginPath();
                        if (this.polygon_type === 'fill') {
                            const first = simp[0];
                            const last = simp[simp.length - 1];

                            const yBase = this.tgraph.Y(0);

                            ctx.moveTo(first.x, yBase);
                            ctx.lineTo(first.x, first.y);

                            for (let i = 1; i < simp.length; i++) {
                                ctx.lineTo(simp[i].x, simp[i].y);
                            }

                            ctx.lineTo(last.x, yBase);
                            ctx.closePath();
                            ctx.fill();
                        } else {
                            ctx.moveTo(simp[0].x, simp[0].y);
                            for (let i = 1; i < simp.length; i++) {
                                ctx.lineTo(simp[i].x, simp[i].y);
                            }
                            ctx.stroke();
                        }
                    })();
                }
                // Optional y-axis and callout label (see __drawDecor). Off unless a layer
                // carries `decor`, so every existing layer draws exactly as before.
                if (this.decor) {
                    try { this.__drawDecor(ctx, graph, __track); } catch (e) { }
                }

                ctx.lineWidth = 4;
                ctx.lineCap = 'butt';
                ctx.textBaseline = 'middle';
                ctx.font = this.defaultFont;

                ctx.strokeStyle = "transparent";

                ctx.fillStyle = this.color;
                this.__vlabLast = null;
                // Boxes already occupied by a horizontal label THIS frame. Rebuilt every draw:
                // the intervals move under pan and zoom, so what collided last frame says
                // nothing about this one.
                this.__hlabBoxes = [];
                // LABELS ARE DRAWN AFTER EVERY BAR, NOT BESIDE THEIR OWN.
                //
                // Each interval used to draw its bar and then its own label, so any interval
                // drawn later painted over the labels already written. On a layer with one or
                // two lanes that is invisible; on the patents layer, where a locus carries
                // hundreds of overlapping claims stacked into lanes, almost every name was
                // buried under a later lane's bars and the layer read as unlabelled.
                //
                // Collecting the label work and running it once the bars are down puts the
                // text ON TOP of the whole layer. Nothing about an individual label changes --
                // same position, same collision avoidance -- only when it is painted.
                const __labelJobs = [];
                // Gated here rather than at the top, so a gated layer still paints its
                // annotations, points and polygons -- only the intervals wait for the zoom.
                const __ivs = (this.drawZoomThreshold != null && screencell < this.drawZoomThreshold)
                    ? [] : this.intervals;
                for (let int of __ivs) {
                    ctx.beginPath();
                    ctx.moveTo((this.tgraph.X(int.x1)), (this.tgraph.Y(int.y)));
                    ctx.lineTo((this.tgraph.X(int.x2)), (this.tgraph.Y(int.y)));
                    const x = this.tgraph.X(int.x1);
                    const y = this.tgraph.Y(int.y);
                    const width = this.tgraph.screenWidth(int.x2 - int.x1);
                    // BAR DEPTH. The renderer reads an interval's y as BOTH its top and its
                    // depth, so a bar at y = 0.5 is half the band tall. That was sized for the
                    // ~35px band the CDD layer was written against; on a track given a lot of
                    // vertical room the same bar becomes a slab filling half the screen and
                    // stops reading as a bar at all.
                    //
                    // barHeightPx pins the depth in pixels instead, clamped so it can never
                    // exceed the band, nor the gap between stacked lanes when the layer says
                    // what that gap is (laneStep, world units). null -- the default -- keeps
                    // the old proportional behaviour, so no existing layer changes.
                    // NOTE: this loop exists TWICE in this file; both copies carry this.
                    let height = this.tgraph.screenHeight(int.y);
                    const __bh = +this.barHeightPx || 0;
                    if (__bh > 0) {
                        let px = __bh;
                        const band = Math.abs(this.tgraph.screenHeight(
                            Math.abs((this.tgraph.ymax - this.tgraph.ymin)) || 1));
                        if (band > 0) px = Math.min(px, band);
                        const step = +this.laneStep || 0;
                        if (step > 0) px = Math.min(px, Math.abs(this.tgraph.screenHeight(step)) * 0.85);
                        px = Math.max(1, px);
                        height = (height < 0) ? -px : px;
                    }
                    // WHERE THIS BAR ACTUALLY LANDED, in screen pixels, recorded as it is
                    // drawn.
                    //
                    // Hit tests used to re-derive this from the interval's world y through
                    // the TRACK's tgraph. A layer has its own tgraph with its own y range --
                    // the track's runs -1.5..1.5 and a layer's 0..1 -- so the same y came out
                    // somewhere else entirely, and clicks landed on motifs in a band floating
                    // above the track while the bars themselves could not be hit at all. It
                    // also read the drawn y as the bar's centre when the renderer treats it
                    // as an edge. Both go away if the hit test uses the rectangle that was
                    // painted instead of trying to work out where it must have gone.
                    try {
                        int.__px = {
                            x: Math.min(x, x + width), y: Math.min(y, y + height),
                            w: Math.abs(width), h: Math.abs(height)
                        };
                        this.drawHoverGlow(ctx, graph, int);
                    } catch (e) { }
                    if (this.highlight) {
                        ctx.fillStyle = "magenta";
                        ctx.strokeStyle = "magenta";
                        ctx.lineWidth = 14;
                    } else if (int.color) {
                        ctx.fillStyle = int.color;
                        ctx.strokeStyle = int.color;

                    }
                    else {
                        ctx.fillStyle = this.color;
                        ctx.strokeStyle = this.color;
                    }

                    // When highlighted, keep a minimum on-screen width so narrow
                    // intervals stay visible even when the view is zoomed way out.
                    let drawWidth = width;
                    if (this.highlight && Math.abs(drawWidth) < 5) drawWidth = 5;
                    const __minPx = +this.minIntervalPx || 0;
                    if (__minPx && Math.abs(drawWidth) < __minPx) drawWidth = (drawWidth < 0) ? -__minPx : __minPx;
                    ctx.fillRect(x, y, drawWidth, height);

                    // int.noLabel: draw the bar but not its name (a background interval such as a
                    // broad superfamily domain); the name stays on the interval for the hover panel.
                    if (!int.noLabel && screencell > (this.labelZoomThreshold != null ? this.labelZoomThreshold : 0.4)) { __labelJobs.push(() => {
                        let text;
                        if (int.t) {
                            text = int.t;
                        } else {
                            text = this.name;
                        }
                        // A LABEL BELONGS TO ITS BAR, AND GOES WHERE THE BAR GOES. The grid
                        // clamps a coordinate outside the view to the edge of it, so an
                        // interval panned off to the right still had its name drawn, pinned
                        // at the right-hand edge with nothing underneath it: a reader sees
                        // "Repressive Element" sitting over a stretch that has no such
                        // thing. The guard that was here read
                        //   if (screenx > 0 || screenx < W - 100 || ...)
                        // which is true for every x there is -- below zero satisfies the
                        // second clause, above it the first -- so it never once rejected a
                        // label. Tested in the track's own coordinates rather than screen
                        // ones, because that is the test the clamping cannot defeat.
                        try {
                            const __wlo = this.tgraph.getxmin(), __whi = this.tgraph.getxmax();
                            if (isFinite(__wlo) && isFinite(__whi)
                                && (int.x2 < __wlo || int.x1 > __whi)) return;
                        } catch (e) { }
                        ctx.fillStyle = 'black';
                        let screeny = this.tgraph.Y(int.y);
                        let screenx = this.tgraph.X(int.x2 + 1)

                        if (this.verticalLabels) {
                            // Rotated a quarter turn, reading bottom-to-top, and written OVER the
                            // interval bar rather than beside it: centerd on the bar's midpoint in
                            // x, and on the middle of its height in y. Sites sit close together
                            // along a transcript, so a horizontal name would overlap its neighbours
                            // within a few pixels; turned on its side each name takes almost no
                            // width, and sitting on the bar it names there is no ambiguity about
                            // which site it belongs to.
                            //
                            // It used to be anchored at X(int.x2 + 1) -- one base PAST the end of
                            // the interval, at the bar's top edge -- so every name floated up and
                            // to the right of its bar, and with sites packed together it was not
                            // obvious which bar any given name went with.
                            //
                            // Only the FIRST line is drawn: the full metadata block is many
                            // lines and is what the hover panel is for. Vertically that block
                            // would run the height of the canvas and off the top.
                            const one = ('' + text).split('\n')[0];
                            const cx = this.tgraph.X((int.x1 + int.x2) / 2);
                            const cy = y + (height / 2);
                            // Suppress a name that would land on top of the previous one.
                            if (!(this.__vlabLast != null && Math.abs(cx - this.__vlabLast) < 11)) {
                                this.__vlabLast = cx;
                                ctx.save();
                                ctx.translate(cx, cy);
                                // Centerd both ways about that point: textAlign centers the string
                                // along its own (now vertical) run, textBaseline across its
                                // thickness, so the name sits on the bar rather than starting at it.
                                ctx.rotate(-Math.PI / 2);
                                ctx.textAlign = 'center';
                                ctx.textBaseline = 'middle';
                                // Readable on whatever color the block happens to be. These
                                // layers pick from a palette and scale alpha by score, so the
                                // ground under a label runs from nearly white to saturated --
                                // plain black text disappeared into the strong end of that range
                                // and plain white into the weak end. A light halo stroked behind
                                // dark text is legible on both, which no single fill color is.
                                // Bold and explicit rather than inheriting whatever font the
                                // previous draw left set.
                                ctx.font = 'bold 11px "Segoe UI", system-ui, -apple-system, Arial, sans-serif';
                                ctx.lineJoin = 'round';
                                ctx.miterLimit = 2;
                                ctx.lineWidth = 3;
                                ctx.strokeStyle = 'rgba(255,255,255,0.92)';
                                ctx.strokeText(one, 0, 0);
                                ctx.fillStyle = '#0b1a2b';
                                ctx.fillText(one, 0, 0);
                                ctx.restore();
                            }
                            ctx.fillStyle = this.defaultColor;
                        } else if (this.avoidLabelOverlap) {
                            // Horizontal, but only where it FITS. Lane-packed layers put many
                            // short intervals near each other, and the label of one is wider
                            // than the interval it belongs to -- so drawn unconditionally they
                            // overprint each other into an unreadable band. A label that would
                            // land on one already placed this frame is dropped instead: the bar
                            // is still there, and the hover panel still has everything.
                            //
                            // First line only, for the same reason the vertical branch takes it:
                            // the rest of the metadata is many lines and belongs in the panel.
                            const one = ('' + text).split('\n')[0];
                            ctx.save();
                            ctx.font = 'bold 11px "Segoe UI", system-ui, -apple-system, Arial, sans-serif';
                            ctx.textAlign = 'left';
                            ctx.textBaseline = 'middle';
                            const tw = ctx.measureText(one).width;
                            const th = 11;
                            const bx0 = screenx, bx1 = screenx + tw;
                            const by0 = screeny - th / 2, by1 = screeny + th / 2;
                            // 4px horizontal / 2px vertical breathing room, so two labels that
                            // merely touch still read as two.
                            let free = (bx1 < graph.grid.width + 200);
                            if (free) {
                                for (const b of this.__hlabBoxes) {
                                    if (bx0 < b.x1 + 4 && bx1 + 4 > b.x0 && by0 < b.y1 + 2 && by1 + 2 > b.y0) {
                                        free = false;
                                        break;
                                    }
                                }
                            }
                            if (free) {
                                this.__hlabBoxes.push({ x0: bx0, x1: bx1, y0: by0, y1: by1 });
                                // Same halo the vertical labels use: these sit over the bars and
                                // whatever else the track is drawing.
                                ctx.lineJoin = 'round';
                                ctx.miterLimit = 2;
                                ctx.lineWidth = 3;
                                ctx.strokeStyle = 'rgba(255,255,255,0.92)';
                                ctx.strokeText(one, screenx, screeny);
                                ctx.fillStyle = '#0b1a2b';
                                ctx.fillText(one, screenx, screeny);
                            }
                            ctx.restore();
                            ctx.fillStyle = this.defaultColor;
                        } else {
                            const maxWidth = 300;
                            const lineHeight = 15;
                            const lines = this.wrapText(ctx, text, maxWidth);
                            // The interval is known to be in view by now (above), so what is
                            // left to check is that the label itself has not been pushed off
                            // the bottom or the right by its own length.
                            if (screenx < graph.grid.width && screeny < graph.grid.height) {

                                lines.forEach((line) => {
                                    ctx.fillText(line, screenx, screeny);
                                    screeny += 15;
                                });
                                ctx.fillStyle = this.defaultColor;

                            }
                        }
                        ctx.stroke();
                    });  }
                }
                // Second pass: the labels, over the finished bars.
                for (const __j of __labelJobs) { try { __j(); } catch (e) { } }

                // THIRD PASS: the arrows to the matching blocks on another track,
                // in __drawLinks below.
                try { this.__drawLinks(ctx, graph); } catch (e) { }

                if (this.highlight_text.length > 0) {
                    for (let ht of this.highlight_text) {
                        const lowerSearchString = ht.toLowerCase().trim();
                        const foundSubstrings = this.intervals.reduce((matches, item) => {
                            const lowerItem = ('' + (item && item.t || '')).toLowerCase();
                            if (lowerItem.includes(lowerSearchString.trim())) {
                                matches.push(item);
                            }
                            return matches;
                        }, []);
                        if (foundSubstrings != null && foundSubstrings.length > 0) {
                            ctx.font = "10px Arial";
                            ctx.strokeStyle = "rgba(200,0,0,1)";
                            ctx.fillStyle = "rgba(200,0,0,1)";

                            for (let f of foundSubstrings) {
                                ctx.fillText(f.t, (this.tgraph.X(f.x2 + 1)), (this.tgraph.Y(f.y)));
                            }
                        }
                    }
                }

                if (this.highlight_point) {

                    ctx.font = "10px Arial";
                    ctx.strokeStyle = "rgba(100,0,200,1)";
                    ctx.fillStyle = "rgba(100,0,200,1)";
                    ctx.fillText(this.highlight_point.t, (this.tgraph.X(this.highlight_point.x2 + 1)), (this.tgraph.Y(this.highlight_point.y)));
                    ctx.fillStyle = "rgba(0, 0, 255, 0.1)";
                    const x = this.tgraph.X(this.highlight_point.x1);
                    const y = this.tgraph.Y(this.highlight_point.y);
                    const width = this.tgraph.screenWidth(this.highlight_point.x2 - this.highlight_point.x1);
                    const height = this.tgraph.screenHeight(this.highlight_point.y);
                    ctx.fillRect(x, y, width, height);

                }

            } catch (exception) {
                console.log(' ex ' + exception)
                this.reloadSVGs();
            }

        }

        // THIRD PASS: ARROWS TO THE MATCHING BLOCK ON ANOTHER TRACK.
        //
        // Its own method so it can be driven on its own. It used to sit in the middle of
        // draw(), which needs most of the renderer stubbed before it will run a single
        // line -- so the one thing here that is easy to get wrong, and was wrong, had no
        // test that could reach it.
        __drawLinks(ctx, graph) {
            if (Array.isArray(this.links) && this.links.length) {
                for (const lk of this.links) {
                    try {
                        if (!lk) continue;

                        // THE PARTNER IS LOOKED UP ON THE CANVAS, NOT TAKEN ON TRUST.
                        //
                        // `links` is an ordinary field on a layer and a layer is saved, so a
                        // live Track stored on a link went into the document and came back
                        // as a husk carrying whatever coordinates it had when it was saved.
                        // The arrows then pointed at where that track used to be. A
                        // reference is therefore a hint: it is used only if that very object
                        // is still on the canvas, and otherwise the name is resolved against
                        // the tracks that actually are.
                        //
                        // A name that is not on the canvas is a link honestly dropped rather
                        // than drawn somewhere wrong -- the same rule track-link-layer.js
                        // arrived at for the lines it saves.
                        const __gene = (graph && (graph.__gene || graph)) || null;
                        const __on = (__gene && Array.isArray(__gene.track)) ? __gene.track : null;
                        let otrack = null;
                        if (lk.track && (!__on || __on.indexOf(lk.track) >= 0)) otrack = lk.track;
                        if (!otrack && __on && lk.toTrackName) {
                            otrack = __on.find((t) => t && t.name === lk.toTrackName) || null;
                        }
                        if (!otrack) continue;

                        // THE FAR END HAS TO BE IN THE SAME SPACE AS THE NEAR ONE, and
                        // this is where it was not.
                        //
                        // A LAYER's grid is fed canvas pixels every frame by its track
                        // (track.js: l.setXi(graph.X(...)), l.setYi(graph.Y(...))), so
                        // this.tgraph.X() already returns a pixel. A TRACK's grid is
                        // world space: the track's own drawing is graph.X(tgraph.X(v)),
                        // two steps. Taking the partner's TRACK grid and reading it like
                        // a layer grid mixed the two, so the far end of every arrow was
                        // a world coordinate used as a pixel -- near the top of the
                        // canvas whatever the tracks were doing, and visibly wrong the
                        // moment a track was moved and the two spaces stopped
                        // coincidentally overlapping.
                        //
                        // The partner LAYER's grid is the right answer, because that is
                        // what drew the bar being pointed at and it is in pixels for the
                        // same reason this one is. Falling back to the partner track's
                        // grid is fine so long as it is converted, which is what the
                        // track itself does.
                        // Three sources, in order, and the order is the fix.
                        //
                        //   1. the partner LAYER's grid. It drew the bar being pointed at
                        //      and it is in canvas pixels for the same reason this layer's
                        //      is -- its track feeds it graph.X/graph.Y every frame -- so it
                        //      is exactly right and needs no conversion.
                        //   2. the partner track's own .grid, which is already pixels. Only
                        //      the flexi Track has one.
                        //   3. the partner track's tgraph, which is WORLD space and has to
                        //      be converted. This was the silent bug: the Track in track.js
                        //      has no .grid at all, so every link between two ordinary
                        //      tracks fell through to this and read a world coordinate as a
                        //      pixel. Nothing threw and nothing logged; the far end was
                        //      simply somewhere neither block was, and moving a track only
                        //      stopped the two spaces overlapping by luck.
                        // The partner LAYER, found on the partner track the same way: by
                        // identity when it is still there, by the name that was stored
                        // otherwise. TrackLayer sanitises a name when it is given one, so
                        // what was stored is the name the layer actually kept.
                        let olay = null;
                        const __lays = (otrack.track_layers || []);
                        // When the track reference itself was good we are in the session that
                        // made the link, so its layer reference is good too. Requiring the
                        // layer to also be listed on the track was a second hurdle that threw
                        // away a perfectly sound reference and sent a live link down the
                        // fallback path, which is a different answer for no reason.
                        if (lk.toLayer && otrack === lk.track) olay = lk.toLayer;
                        if (!olay && lk.toLayer && __lays.indexOf(lk.toLayer) >= 0) olay = lk.toLayer;
                        if (!olay && lk.toLayerName) {
                            olay = __lays.find((l) => l && ('' + l.name) === lk.toLayerName) || null;
                        }
                        if (!olay && lk.toLayerType) {
                            olay = __lays.find((l) => l && ('' + l.data_type) === lk.toLayerType) || null;
                        }
                        const og = (olay && olay.tgraph) ? olay.tgraph
                            : (otrack.grid ? otrack.grid : null);
                        const ot = og ? null : otrack.tgraph;
                        if (!og && !ot) continue;
                        const oX = og ? ((v) => og.X(v)) : ((v) => graph.X(ot.X(v)));
                        const oY = og ? ((v) => og.Y(v)) : ((v) => graph.Y(ot.Y(v)));
                        // Each end at the middle of its own bar, in CANVAS PIXELS, which
                        // is what a grid's X and Y already return: the bars a few lines
                        // up are placed with this.tgraph.X(int.x1) and nothing else.
                        //
                        // Putting graph.X() around that transformed an answer that was
                        // already in pixels a second time, as though it were a world
                        // coordinate, and sent every arrow far off the canvas. Nothing
                        // threw and nothing was logged: the arrows were simply not where
                        // anyone was looking, which is the same mistake as the motif hit
                        // test and just as quiet.
                        const lx0 = this.tgraph.X((lk.x1 + lk.x2) / 2);
                        const lx1 = oX((lk.ox1 + lk.ox2) / 2);
                        // Without a partner layer there is no 0..1 band to sit in the
                        // middle of, so the fallback anchors on the track's own baseline
                        // rather than reading a layer fraction against a track's scale,
                        // which is the mistake this whole block is about.
                        // EACH END LEAVES BY THE EDGE THAT FACES THE OTHER TRACK.
                        //
                        // Both ends used to sit at the MIDDLE of their band, so the curve
                        // set off through the middle of the track it was leaving and crossed
                        // the bars, the labels and the exons on its way out. The arrow was
                        // drawn over the very thing it was about.
                        //
                        // The edge is chosen by measuring, not by assuming which way a band
                        // runs: both edges are evaluated and the one nearer the other track
                        // wins. A track's y can be flipped, and a layer's band is not
                        // guaranteed to run the same way as the canvas, so anything that
                        // decided this with a < on a world coordinate would be right half
                        // the time and quietly upside down the rest.
                        //
                        // A caller that asks for a particular height still gets it: this
                        // only decides what "no preference" means, and it used to mean the
                        // middle.
                        const nearY = (f) => this.tgraph.Y(f);
                        const farY = og ? ((f) => og.Y(f)) : ((f) => oY(f));
                        const facing = (at, toward) => {
                            const lo = at(0), hi = at(1);
                            if (!isFinite(lo) || !isFinite(hi)) return at(0.5);
                            return (Math.abs(lo - toward) <= Math.abs(hi - toward)) ? lo : hi;
                        };
                        // Reference points at mid-band first, so each end picks its edge
                        // against where the other one roughly is rather than against a value
                        // that is itself still being decided.
                        const refNear = nearY(0.5);
                        const refFar = og ? farY(0.5) : oY(0);
                        const ly0 = (lk.y == null) ? facing(nearY, refFar) : nearY(lk.y);
                        const ly1 = (lk.oy == null)
                            ? (og ? facing(farY, refNear) : oY(0))
                            : (og ? farY(lk.oy) : oY(lk.oy));
                        if (!isFinite(lx0) || !isFinite(ly0) || !isFinite(lx1) || !isFinite(ly1)) continue;

                        ctx.save();
                        ctx.strokeStyle = lk.color || 'rgba(120,130,150,0.55)';
                        ctx.fillStyle = ctx.strokeStyle;
                        ctx.lineWidth = (+lk.width || 1.5);
                        if (lk.dashed) { try { ctx.setLineDash([5, 4]); } catch (e) { } }

                        // A curve rather than a straight line: several of these between
                        // two tracks cross each other, and curves that bow out are
                        // followable where a bundle of straight lines is not.
                        const ldy = (ly1 - ly0);
                        ctx.beginPath();
                        ctx.moveTo(lx0, ly0);
                        ctx.bezierCurveTo(lx0, ly0 + ldy * 0.45, lx1, ly1 - ldy * 0.45, lx1, ly1);
                        ctx.stroke();

                        // A HEAD AT BOTH ENDS. A single head reads as "this came from
                        // here and went there", which is a claim about direction that a
                        // sequence match does not make: the two blocks correspond, and
                        // neither is the source of the other. Two heads say that.
                        //
                        // Each points the way the curve runs at its own end, which is
                        // toward the other track whichever way round the two of them are
                        // on screen. lk.oneWay is there for an arrow that does mean a
                        // direction; nothing drawing matches uses it.
                        const lhead = (+lk.head || 6);
                        const ldir = (ldy >= 0) ? 1 : -1;
                        try { ctx.setLineDash([]); } catch (e) { }
                        const headAt = (hx, hy, dir) => {
                            ctx.beginPath();
                            ctx.moveTo(hx, hy);
                            ctx.lineTo(hx - lhead * 0.6, hy - dir * lhead);
                            ctx.lineTo(hx + lhead * 0.6, hy - dir * lhead);
                            ctx.closePath();
                            ctx.fill();
                        };
                        headAt(lx1, ly1, ldir);
                        if (!lk.oneWay) headAt(lx0, ly0, -ldir);
                        ctx.restore();
                    } catch (e) { }
                }
            }
        }
        async drawPlot(ctx, parentTrack, __track) {
            const graph = parentTrack.grid;
            if (!this.visible) {
                return;
            }
            if (await this.__migrateCisLayer()) return this.drawPlot(ctx, parentTrack, __track);
            if (this.svgs && this.svgs.length > 0 && this.track_layer_imgs.length === 0) {
                this.reloadSVGs();
            }
            let screencell = graph.screenWidth((1))
            try {
                for (let s of this.track_layer_imgs) {
                    ctx.drawImage(s, this.tgraph.xi, this.tgraph.yi, this.tgraph.width, this.tgraph.height);
                }

                if (this.annotations && this.annotations.length > 0) {
                    const groups = {};
                    let annot = this.annotations;
                    annot.forEach(annotation => {
                        if (!groups[annotation.name]) {
                            groups[annotation.name] = [];
                        }
                        groups[annotation.name].push(annotation.xi);
                    });
                    Object.keys(groups).forEach((name, index) => {
                        const xis = groups[name].sort((a, b) => a - b);
                        const color = this.color;
                        for (let i = 0; i < xis.length - 1; i++) {
                            const xCenter = ((this.tgraph.X(xis[i])) + (this.tgraph.X(xis[i + 1]))) / 2;
                            const yCenter = (this.tgraph.yi + this.tgraph.height);
                            const radius = ((this.tgraph.X(xis[i + 1])) - (this.tgraph.X(xis[i]))) / 2;

                            ctx.beginPath();
                            ctx.strokeStyle = color;
                            ctx.lineWidth = 1;
                            ctx.arc(xCenter, yCenter, radius, 0, Math.PI, true);
                            ctx.stroke();

                            const arcTopX = xCenter;
                            const arcTopY = yCenter - radius;

                            ctx.save();

                            ctx.translate(arcTopX, arcTopY);
                            ctx.rotate(45 * Math.PI / 180);

                            ctx.textAlign = 'center';
                            ctx.textBaseline = 'bottom';
                            ctx.font = "10px Arial";
                            ctx.fillStyle = color;
                            ctx.fillText(name, 0, 0);

                            ctx.restore();
                        }
                    });
                    for (let a of this.annotations) {
                        a.draw(graph, __track);
                    }
                }
                ctx.fillStyle = this.fillstyle;
                // A stroked polygon (polygon_type other than 'fill') used to inherit
                // whatever strokeStyle the annotation-arc loop above happened to leave
                // behind, or the canvas default when there were no annotations, so a
                // line layer drew in an arbitrary colour. Set it from the layer.
                ctx.strokeStyle = this.color;
                ctx.lineWidth = 2;
                ctx.lineCap = 'butt';
                ctx.textBaseline = 'middle';
                ctx.font = "10px Arial";
                let n = 1;

                if (this.polygonpts && this.polygonpts.length > 2) {
                    if (screencell > 0.5) {
                        ctx.beginPath();
                        if (this.polygon_type == 'fill') {
                            ctx.moveTo(this.tgraph.X(this.polygonpts[0].x + 1), this.tgraph.Y(0));
                            ctx.lineTo(this.tgraph.X(this.polygonpts[0].x + 1), this.tgraph.Y(this.polygonpts[0].y));
                        } else {
                            let xsc = this.tgraph.X(this.polygonpts[0].x + 1);
                            ctx.moveTo(xsc, this.tgraph.Y(this.polygonpts[0].y));
                        }
                        for (let pi = 1; pi < this.polygonpts.length; pi += n) {
                            let ppts = this.polygonpts[pi]
                            ctx.lineTo(this.tgraph.X(ppts.x + 1), this.tgraph.Y(ppts.y));
                        }
                        if (this.polygon_type == 'fill') {
                            ctx.lineTo(this.tgraph.X(this.polygonpts[this.polygonpts.length - 1].x + 1), this.tgraph.Y(0));
                        }
                        if (this.polygon_type == 'fill') {
                            ctx.closePath();
                            ctx.fill();
                        } else {
                            ctx.stroke();
                        }
                    } else {
                        if (this.polygonpts && this.polygonpts.length > 40000 && (!this.npts_transient_ || this.npts_transient_.length <= 0)) {
                            const epsilon = 0.7;
                            this.npts_transient_ = this.douglasPeucker(this.polygonpts, epsilon);

                        }

                        ctx.beginPath();
                        if (this.polygon_type == 'fill') {
                            ctx.moveTo(this.tgraph.X(this.polygonpts[0].x + 1), this.tgraph.Y(0));
                            ctx.lineTo(this.tgraph.X(this.polygonpts[0].x + 1), this.tgraph.Y(this.polygonpts[0].y));
                        } else {
                            let xvalue = this.polygonpts[0].x;
                            let xsc = this.tgraph.X(this.polygonpts[0].x + 1);
                            ctx.moveTo(xsc, this.tgraph.Y(this.polygonpts[0].y));
                        }

                        if (this.npts_transient_ && this.npts_transient_.length > 10) {
                            const n = Math.ceil((10000 / this.npts_transient_.length) * 10);

                            for (let pi = 1; pi < this.npts_transient_.length; pi += n) {
                                let ppts = this.npts_transient_[pi]
                                let xsc = this.tgraph.X(this.npts_transient_[pi].x + 1);
                                ctx.lineTo(xsc, this.tgraph.Y(ppts.y));

                            }

                        } else {
                            if (this.polygonpts && this.polygonpts.length > 0)
                                for (let pi = 1; pi < this.polygonpts.length; pi += n) {
                                    let ppts = this.polygonpts[pi]
                                    let xsc = this.tgraph.X(this.polygonpts[pi].x + 1);
                                    ctx.lineTo(xsc, this.tgraph.Y(ppts.y));
                                }

                        }

                        if (this.npts_transient_ && this.npts_transient_.length > 0 && this.polygon_type == 'fill') {
                            ctx.lineTo(this.tgraph.X(this.npts_transient_[this.npts_transient_.length - 1].x + 1), this.tgraph.Y(0));
                        }
                        if (this.polygon_type == 'fill') {
                            ctx.closePath();
                            ctx.fill();
                        } else {
                            ctx.stroke();
                        }

                    }
                }

                ctx.lineWidth = 4;
                ctx.lineCap = 'butt';
                ctx.textBaseline = 'middle';
                ctx.font = this.defaultFont;

                ctx.strokeStyle = "rgba(100,100,0,1)";
                ctx.fillStyle = this.color;
                this.__vlabLast = null;
                // Boxes already occupied by a horizontal label THIS frame. Rebuilt every draw:
                // the intervals move under pan and zoom, so what collided last frame says
                // nothing about this one.
                this.__hlabBoxes = [];
                // LABELS ARE DRAWN AFTER EVERY BAR, NOT BESIDE THEIR OWN.
                //
                // Each interval used to draw its bar and then its own label, so any interval
                // drawn later painted over the labels already written. On a layer with one or
                // two lanes that is invisible; on the patents layer, where a locus carries
                // hundreds of overlapping claims stacked into lanes, almost every name was
                // buried under a later lane's bars and the layer read as unlabelled.
                //
                // Collecting the label work and running it once the bars are down puts the
                // text ON TOP of the whole layer. Nothing about an individual label changes --
                // same position, same collision avoidance -- only when it is painted.
                const __labelJobs = [];
                // Gated here rather than at the top, so a gated layer still paints its
                // annotations, points and polygons -- only the intervals wait for the zoom.
                const __ivs = (this.drawZoomThreshold != null && screencell < this.drawZoomThreshold)
                    ? [] : this.intervals;
                for (let int of __ivs) {
                    ctx.beginPath();
                    ctx.moveTo((this.tgraph.X(int.x1)), (this.tgraph.Y(int.y)));
                    ctx.lineTo((this.tgraph.X(int.x2)), (this.tgraph.Y(int.y)));
                    const x = this.tgraph.X(int.x1);
                    const y = this.tgraph.Y(int.y);
                    const width = this.tgraph.screenWidth(int.x2 - int.x1);
                    // BAR DEPTH. The renderer reads an interval's y as BOTH its top and its
                    // depth, so a bar at y = 0.5 is half the band tall. That was sized for the
                    // ~35px band the CDD layer was written against; on a track given a lot of
                    // vertical room the same bar becomes a slab filling half the screen and
                    // stops reading as a bar at all.
                    //
                    // barHeightPx pins the depth in pixels instead, clamped so it can never
                    // exceed the band, nor the gap between stacked lanes when the layer says
                    // what that gap is (laneStep, world units). null -- the default -- keeps
                    // the old proportional behaviour, so no existing layer changes.
                    // NOTE: this loop exists TWICE in this file; both copies carry this.
                    let height = this.tgraph.screenHeight(int.y);
                    const __bh = +this.barHeightPx || 0;
                    if (__bh > 0) {
                        let px = __bh;
                        const band = Math.abs(this.tgraph.screenHeight(
                            Math.abs((this.tgraph.ymax - this.tgraph.ymin)) || 1));
                        if (band > 0) px = Math.min(px, band);
                        const step = +this.laneStep || 0;
                        if (step > 0) px = Math.min(px, Math.abs(this.tgraph.screenHeight(step)) * 0.85);
                        px = Math.max(1, px);
                        height = (height < 0) ? -px : px;
                    }
                    // WHERE THIS BAR ACTUALLY LANDED, in screen pixels, recorded as it is
                    // drawn.
                    //
                    // Hit tests used to re-derive this from the interval's world y through
                    // the TRACK's tgraph. A layer has its own tgraph with its own y range --
                    // the track's runs -1.5..1.5 and a layer's 0..1 -- so the same y came out
                    // somewhere else entirely, and clicks landed on motifs in a band floating
                    // above the track while the bars themselves could not be hit at all. It
                    // also read the drawn y as the bar's centre when the renderer treats it
                    // as an edge. Both go away if the hit test uses the rectangle that was
                    // painted instead of trying to work out where it must have gone.
                    try {
                        int.__px = {
                            x: Math.min(x, x + width), y: Math.min(y, y + height),
                            w: Math.abs(width), h: Math.abs(height)
                        };
                        this.drawHoverGlow(ctx, graph, int);
                    } catch (e) { }
                    if (this.highlight) {
                        ctx.fillStyle = "magenta";
                        ctx.strokeStyle = "magenta";
                        ctx.lineWidth = 14;
                    } else if (int.color) {
                        ctx.fillStyle = int.color;
                        ctx.strokeStyle = int.color;

                    }
                    else {
                        ctx.fillStyle = this.color;
                        ctx.strokeStyle = this.color;
                    }

                    // When highlighted, keep a minimum on-screen width so narrow
                    // intervals stay visible even when the view is zoomed way out.
                    let drawWidth = width;
                    if (this.highlight && Math.abs(drawWidth) < 5) drawWidth = 5;
                    const __minPx = +this.minIntervalPx || 0;
                    if (__minPx && Math.abs(drawWidth) < __minPx) drawWidth = (drawWidth < 0) ? -__minPx : __minPx;
                    ctx.fillRect(x, y, drawWidth, height);

                    // int.noLabel: draw the bar but not its name (a background interval such as a
                    // broad superfamily domain); the name stays on the interval for the hover panel.
                    if (!int.noLabel && screencell > (this.labelZoomThreshold != null ? this.labelZoomThreshold : 0.4)) { __labelJobs.push(() => {
                        let text;
                        if (int.t) {
                            text = int.t;
                        } else {
                            text = this.name;
                        }
                        // A LABEL BELONGS TO ITS BAR, AND GOES WHERE THE BAR GOES. The grid
                        // clamps a coordinate outside the view to the edge of it, so an
                        // interval panned off to the right still had its name drawn, pinned
                        // at the right-hand edge with nothing underneath it: a reader sees
                        // "Repressive Element" sitting over a stretch that has no such
                        // thing. The guard that was here read
                        //   if (screenx > 0 || screenx < W - 100 || ...)
                        // which is true for every x there is -- below zero satisfies the
                        // second clause, above it the first -- so it never once rejected a
                        // label. Tested in the track's own coordinates rather than screen
                        // ones, because that is the test the clamping cannot defeat.
                        try {
                            const __wlo = this.tgraph.getxmin(), __whi = this.tgraph.getxmax();
                            if (isFinite(__wlo) && isFinite(__whi)
                                && (int.x2 < __wlo || int.x1 > __whi)) return;
                        } catch (e) { }
                        ctx.fillStyle = 'black';
                        let screeny = this.tgraph.Y(int.y);
                        let screenx = this.tgraph.X(int.x2 + 1)

                        if (this.verticalLabels) {
                            // Rotated a quarter turn, reading bottom-to-top, and written OVER the
                            // interval bar rather than beside it: centerd on the bar's midpoint in
                            // x, and on the middle of its height in y. Sites sit close together
                            // along a transcript, so a horizontal name would overlap its neighbours
                            // within a few pixels; turned on its side each name takes almost no
                            // width, and sitting on the bar it names there is no ambiguity about
                            // which site it belongs to.
                            //
                            // It used to be anchored at X(int.x2 + 1) -- one base PAST the end of
                            // the interval, at the bar's top edge -- so every name floated up and
                            // to the right of its bar, and with sites packed together it was not
                            // obvious which bar any given name went with.
                            //
                            // Only the FIRST line is drawn: the full metadata block is many
                            // lines and is what the hover panel is for. Vertically that block
                            // would run the height of the canvas and off the top.
                            const one = ('' + text).split('\n')[0];
                            const cx = this.tgraph.X((int.x1 + int.x2) / 2);
                            const cy = y + (height / 2);
                            // Suppress a name that would land on top of the previous one.
                            if (!(this.__vlabLast != null && Math.abs(cx - this.__vlabLast) < 11)) {
                                this.__vlabLast = cx;
                                ctx.save();
                                ctx.translate(cx, cy);
                                // Centerd both ways about that point: textAlign centers the string
                                // along its own (now vertical) run, textBaseline across its
                                // thickness, so the name sits on the bar rather than starting at it.
                                ctx.rotate(-Math.PI / 2);
                                ctx.textAlign = 'center';
                                ctx.textBaseline = 'middle';
                                // Readable on whatever color the block happens to be. These
                                // layers pick from a palette and scale alpha by score, so the
                                // ground under a label runs from nearly white to saturated --
                                // plain black text disappeared into the strong end of that range
                                // and plain white into the weak end. A light halo stroked behind
                                // dark text is legible on both, which no single fill color is.
                                // Bold and explicit rather than inheriting whatever font the
                                // previous draw left set.
                                ctx.font = 'bold 11px "Segoe UI", system-ui, -apple-system, Arial, sans-serif';
                                ctx.lineJoin = 'round';
                                ctx.miterLimit = 2;
                                ctx.lineWidth = 3;
                                ctx.strokeStyle = 'rgba(255,255,255,0.92)';
                                ctx.strokeText(one, 0, 0);
                                ctx.fillStyle = '#0b1a2b';
                                ctx.fillText(one, 0, 0);
                                ctx.restore();
                            }
                            ctx.fillStyle = this.defaultColor;
                        } else if (this.avoidLabelOverlap) {
                            // Horizontal, but only where it FITS. Lane-packed layers put many
                            // short intervals near each other, and the label of one is wider
                            // than the interval it belongs to -- so drawn unconditionally they
                            // overprint each other into an unreadable band. A label that would
                            // land on one already placed this frame is dropped instead: the bar
                            // is still there, and the hover panel still has everything.
                            //
                            // First line only, for the same reason the vertical branch takes it:
                            // the rest of the metadata is many lines and belongs in the panel.
                            const one = ('' + text).split('\n')[0];
                            ctx.save();
                            ctx.font = 'bold 11px "Segoe UI", system-ui, -apple-system, Arial, sans-serif';
                            ctx.textAlign = 'left';
                            ctx.textBaseline = 'middle';
                            const tw = ctx.measureText(one).width;
                            const th = 11;
                            const bx0 = screenx, bx1 = screenx + tw;
                            const by0 = screeny - th / 2, by1 = screeny + th / 2;
                            // 4px horizontal / 2px vertical breathing room, so two labels that
                            // merely touch still read as two.
                            let free = (bx1 < graph.grid.width + 200);
                            if (free) {
                                for (const b of this.__hlabBoxes) {
                                    if (bx0 < b.x1 + 4 && bx1 + 4 > b.x0 && by0 < b.y1 + 2 && by1 + 2 > b.y0) {
                                        free = false;
                                        break;
                                    }
                                }
                            }
                            if (free) {
                                this.__hlabBoxes.push({ x0: bx0, x1: bx1, y0: by0, y1: by1 });
                                // Same halo the vertical labels use: these sit over the bars and
                                // whatever else the track is drawing.
                                ctx.lineJoin = 'round';
                                ctx.miterLimit = 2;
                                ctx.lineWidth = 3;
                                ctx.strokeStyle = 'rgba(255,255,255,0.92)';
                                ctx.strokeText(one, screenx, screeny);
                                ctx.fillStyle = '#0b1a2b';
                                ctx.fillText(one, screenx, screeny);
                            }
                            ctx.restore();
                            ctx.fillStyle = this.defaultColor;
                        } else {
                            const maxWidth = 300;
                            const lineHeight = 15;
                            const lines = this.wrapText(ctx, text, maxWidth);
                            // The interval is known to be in view by now (above), so what is
                            // left to check is that the label itself has not been pushed off
                            // the bottom or the right by its own length.
                            if (screenx < graph.grid.width && screeny < graph.grid.height) {

                                lines.forEach((line) => {
                                    ctx.fillText(line, screenx, screeny);
                                    screeny += 15;
                                });
                                ctx.fillStyle = this.defaultColor;

                            }
                        }
                        ctx.stroke();
                    });  }
                }
                // Second pass: the labels, over the finished bars.
                for (const __j of __labelJobs) { try { __j(); } catch (e) { } }

                if (this.highlight_text.length > 0) {
                    for (let ht of this.highlight_text) {
                        const lowerSearchString = ht.toLowerCase().trim();
                        const foundSubstrings = this.intervals.reduce((matches, item) => {
                            const lowerItem = ('' + (item && item.t || '')).toLowerCase();
                            if (lowerItem.includes(lowerSearchString.trim())) {
                                matches.push(item);
                            }
                            return matches;
                        }, []);
                        if (foundSubstrings != null && foundSubstrings.length > 0) {
                            ctx.font = "10px Arial";
                            ctx.strokeStyle = "rgba(200,0,0,1)";
                            ctx.fillStyle = "rgba(200,0,0,1)";

                            for (let f of foundSubstrings) {
                                ctx.fillText(f.t, (this.tgraph.X(f.x2 + 1)), (this.tgraph.Y(f.y)));
                            }
                        }
                    }
                }

                if (this.highlight_point) {

                    ctx.font = "10px Arial";
                    ctx.strokeStyle = "rgba(100,0,200,1)";
                    ctx.fillStyle = "rgba(100,0,200,1)";
                    ctx.fillText(this.highlight_point.t, (this.tgraph.X(this.highlight_point.x2 + 1)), (this.tgraph.Y(this.highlight_point.y)));
                    ctx.fillStyle = "rgba(0, 0, 255, 0.5)";
                    const x = this.tgraph.X(this.highlight_point.x1);
                    const y = this.tgraph.Y(this.highlight_point.y);
                    const width = this.tgraph.screenWidth(this.highlight_point.x2 - this.highlight_point.x1);
                    const height = this.tgraph.screenHeight(this.highlight_point.y);
                    ctx.fillRect(x, y, width, height);

                }

            } catch (exception) {
                console.log(' ex ' + exception)
                this.reloadSVGs();
            }

        }
    }
    resolve(TrackLayer);
});
