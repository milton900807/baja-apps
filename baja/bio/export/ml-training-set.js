function (graph, track, options) {

    // THE LAYERS ON A TRACK, AS A TABLE SOMETHING CAN BE TRAINED ON.
    //   await exec('baja/bio/export/ml-training-set.js', graph, track, { bin: 1 });
    //
    // A track carrying forty RBP lanes, a splicing model's sites and a set of domains is
    // already a feature matrix: one row per base, one column per lane, and the person
    // looking at it is doing by eye what a model would do by fitting. What was missing was
    // the step out of the browser, so this writes the matrix, a schema that says where
    // every column came from, and a training script that runs on it, into one zip.
    //
    // WHAT IS IN THE COLUMNS IS MOSTLY NOT MEASURED. The RBP lanes are motif matches or
    // model calls, the splice site scores are a model reading sequence, the PSI is a model
    // prediction. A model fitted on these learns to predict ANOTHER MODEL, and will look
    // excellent doing it. That is worth having -- distilling an ensemble, or finding which
    // lanes carry the signal -- and it is not evidence about a cell. The README says so
    // first, because by the time this is a CSV on a laptop nothing else will.
    //
    // ADJACENT BASES ARE NOT INDEPENDENT. A random train/test split over rows that are one
    // nucleotide apart puts the same binding site in both halves and reports an accuracy
    // that means nothing. The export carries a `block` column -- contiguous chunks of the
    // transcript -- and the training script splits on it by group. That is the single most
    // load-bearing thing in the whole archive and it is the easiest to throw away, so it
    // is in the data, in the schema, in the script and in the README.

    return (async () => {
        const o = options || {};
        const say = (m) => {
            try { graph.setResultMessage(' ' + m + ' '); }
            catch (e) { try { graph.setMessage(' ' + m + ' '); } catch (e2) { } }
        };
        const fmt = (n) => (Math.round(+n) || 0).toLocaleString();
        const refuse = (why) => { say(why); return { ok: false, why: why }; };

        const t = track || {};
        const layers = (t.track_layers || []).filter((L) => L && !L.hidden && !L.hide);
        if (!layers.length) {
            return refuse((t.name || 'This track') + ' has no visible layers on it, so there '
                + 'is nothing to put in the columns. Run the models you want as features '
                + 'first, then export.');
        }

        const lo0 = Math.min(+t.xi, +t.xf), hi0 = Math.max(+t.xi, +t.xf);
        let lo = lo0, hi = hi0, scope = 'the whole track';
        if (o.start != null && o.end != null) {
            lo = Math.max(lo0, Math.min(Math.floor(+o.start), Math.floor(+o.end)));
            hi = Math.min(hi0, Math.max(Math.floor(+o.start), Math.floor(+o.end)));
            scope = 'the selected region';
        }
        if (!isFinite(lo) || !isFinite(hi) || hi <= lo) {
            return refuse('That track has no extent to write rows for.');
        }

        const bin = Math.max(1, Math.floor(+o.bin || 1));
        const MAX_ROWS = Math.max(1000, Math.floor(+o.max_rows || 400000));
        let n = Math.floor((hi - lo + 1) / bin);
        if (n > MAX_ROWS) {
            // Refusing is wrong -- the person asked for a gene, and a gene is this big --
            // but so is quietly writing a 90 MB CSV from a browser tab. Coarsen, and say so.
            const need = Math.ceil((hi - lo + 1) / MAX_ROWS);
            return refuse(fmt(hi - lo + 1) + ' bases at ' + bin + ' nt per row is '
                + fmt(n) + ' rows, which is more than this writes in one go. Ask again with '
                + 'bin ' + need + ' or more (each row then covers ' + need + ' bases and the '
                + 'layer values are averaged over it), or select a region first.');
        }

        say('Building a table from ' + layers.length + ' layer'
            + (layers.length === 1 ? '' : 's') + ' over ' + fmt(hi - lo + 1) + ' bases…');

        // ---- THE COLUMNS ----------------------------------------------------------------
        // One per layer, named after the layer, with where it came from recorded beside it.
        // Two layers with the same name would silently become one column, so they are
        // numbered apart: a duplicate column name in a CSV is the kind of thing that is
        // found three weeks later in a model that was never looking at what anyone thought.
        const used = new Set();
        const colName = (L, i) => {
            let base = ('' + (L.name || L.data_type || ('layer_' + (i + 1))))
                .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || ('layer_' + (i + 1));
            let name = base, k = 2;
            while (used.has(name)) { name = base + '_' + (k++); }
            used.add(name);
            return name;
        };

        const cols = [];
        for (let i = 0; i < layers.length; i++) {
            const L = layers[i];
            const name = colName(L, i);
            const arr = new Float32Array(n);
            let kind = 'coverage', filled = 0;

            // An interval layer: the value at a base is the interval's own value where it
            // carries one, and 1 where it does not. A bar with no number still says
            // something is here, and writing 0 for it would say the opposite.
            for (const iv of (L.intervals || [])) {
                if (!iv) continue;
                const a = Math.min(+iv.x1, +iv.x2), b = Math.max(+iv.x1, +iv.x2);
                if (!isFinite(a) || !isFinite(b)) continue;
                const v = (iv.value != null && isFinite(+iv.value)) ? +iv.value
                    : ((iv.score != null && isFinite(+iv.score)) ? +iv.score : 1);
                const from = Math.max(0, Math.floor((a - lo) / bin));
                const to = Math.min(n - 1, Math.floor((b - lo) / bin));
                for (let r = from; r <= to; r++) { if (v > arr[r]) arr[r] = v; filled++; }
            }
            // A sashimi layer carries junctions rather than intervals: its donors and
            // acceptors are points, and the magnitude is what sits on them.
            if ((L.junctions || []).length) {
                kind = 'junction_endpoints';
                for (const j of L.junctions) {
                    if (!j) continue;
                    const v = (j.mag != null && isFinite(+j.mag)) ? +j.mag : 1;
                    for (const x of [j.d, j.a]) {
                        const r = Math.floor((Math.floor(+x) - lo) / bin);
                        if (r >= 0 && r < n && v > arr[r]) { arr[r] = v; filled++; }
                    }
                }
            }
            if (!filled) continue;        // an empty column teaches nothing and costs a lot
            cols.push({ name: name, data: arr, kind: kind, layer: L.name || L.data_type || '',
                type: L.type || L.data_type || '', n: filled });
        }
        if (!cols.length) {
            return refuse('None of the ' + layers.length + ' visible layers put anything '
                + 'inside ' + scope + ', so every column would have been zeros.');
        }

        // ---- WHAT EACH ROW IS ------------------------------------------------------------
        const seq = '' + (t.sequence || '');
        const xi = (t.xi != null) ? Math.floor(+t.xi) : lo;
        const baseAt = (x) => {
            const i = Math.floor(x) - xi;
            if (i < 0 || i >= seq.length) return 'N';
            return ('' + seq.charAt(i)).toUpperCase();
        };
        let exons = [];
        try {
            const R = await exec('baja/bio/track-regions.js', t);
            exons = ((R && R.exons && R.exons()) || []).map((e, i) => ({
                i: i + 1, lo: Math.min(+e.xi, +e.xf), hi: Math.max(+e.xi, +e.xf)
            }));
        } catch (e) { exons = []; }
        const exonAt = (x) => {
            for (const e of exons) { if (x >= e.lo && x <= e.hi) return e.i; }
            return 0;
        };

        // THE BLOCK COLUMN, which is the only thing standing between this archive and a
        // meaningless score. Contiguous chunks, so a train/test split by block puts whole
        // stretches of the transcript on one side or the other instead of interleaving
        // neighbours that are the same binding site.
        const BLOCK = Math.max(1, Math.floor(+o.block_rows || Math.max(50, Math.floor(n / 40))));

        const labelCol = o.label_layer
            ? cols.find((c) => c.name === o.label_layer
                || c.layer === o.label_layer
                || c.name.toLowerCase() === ('' + o.label_layer).toLowerCase())
            : null;
        const featureCols = cols.filter((c) => c !== labelCol);
        if (labelCol && !featureCols.length) {
            return refuse('The only column here is the one named as the label, so there is '
                + 'nothing to predict it from.');
        }

        const head = ['pos', 'rel', 'block', 'base', 'exon']
            .concat(featureCols.map((c) => c.name))
            .concat(labelCol ? ['y'] : []);
        const lines = [head.join(',')];
        const num = (v) => (v === 0 ? '0' : (Math.round(v * 10000) / 10000).toString());
        for (let r = 0; r < n; r++) {
            const pos = lo + r * bin;
            const row = [pos, r, Math.floor(r / BLOCK), baseAt(pos), exonAt(pos)];
            for (const c of featureCols) row.push(num(c.data[r]));
            if (labelCol) row.push(num(labelCol.data[r]));
            lines.push(row.join(','));
        }
        const csv = lines.join('\n') + '\n';

        const schema = {
            track: t.name || '', gene: t.gene || '', transcript: t.transcript || '',
            chromosome: t.chr || t.chromosome || '',
            strand: (+(t.strand != null ? t.strand : 1) >= 0) ? '+' : '-',
            region: { start: lo, end: hi, bases: hi - lo + 1 },
            rows: n, bases_per_row: bin, block_rows: BLOCK,
            label: labelCol ? { column: 'y', from_layer: labelCol.layer, kind: labelCol.kind } : null,
            columns: [
                { name: 'pos', what: 'genomic coordinate of the first base of this row' },
                { name: 'rel', what: 'row number from the start of the exported region' },
                { name: 'block', what: 'contiguous chunk id. SPLIT ON THIS, not at random' },
                { name: 'base', what: 'the reference nucleotide at pos' },
                { name: 'exon', what: 'exon ordinal in the transcript, 0 for intronic' }
            ].concat(featureCols.map((c) => ({
                name: c.name, what: 'from the layer ' + (c.layer || c.name),
                layer_type: c.type, kind: c.kind, non_zero_rows: c.n,
                provenance: 'MODEL OR MOTIF OUTPUT unless the layer says otherwise: not a measurement'
            })))
        };

        const label = (t.name || 'track').replace(/[^A-Za-z0-9]+/g, '_');
        const files = [
            { name: 'README.md', text: readme(schema, featureCols, labelCol, scope) },
            { name: 'data/dataset.csv', text: csv },
            { name: 'data/schema.json', text: JSON.stringify(schema, null, 2) },
            { name: 'train.py', text: trainPy(labelCol) },
            { name: 'requirements.txt', text: 'pandas>=2.0\nnumpy>=1.24\nscikit-learn>=1.3\n' },
            { name: 'run.sh', text: '#!/usr/bin/env bash\nset -euo pipefail\n'
                + 'python3 -m venv .venv\n. .venv/bin/activate\n'
                + 'pip install -q -r requirements.txt\npython3 train.py "$@"\n' }
        ];

        const Z = await exec('baja/lib/zip-store.js');
        const bytes = Z.download(files, label + '_training_set.zip');
        say('Downloaded ' + label + '_training_set.zip — ' + fmt(n) + ' rows, '
            + featureCols.length + ' feature column' + (featureCols.length === 1 ? '' : 's')
            + (labelCol ? (' and a label from ' + labelCol.layer) : ' and no label column')
            + ', ' + fmt(Math.round(bytes / 1024)) + ' KB. Unzip it and run bash run.sh. '
            + 'Read the README first: most of these columns are model output, so a model '
            + 'fitted on them is learning to predict another model.');
        return { ok: true, rows: n, columns: featureCols.length, label: !!labelCol, bytes: bytes };

        // ---- THE TWO FILES THAT DECIDE WHETHER ANY OF THIS IS USED WELL ------------------
        function readme(S, F, Lab, where) {
            return '# ' + (S.track || 'Track') + ' — training set\n\n'
                + 'Written by the gene.clinic editor from the layers on this track, over '
                + where + ' (' + S.region.start.toLocaleString() + '–'
                + S.region.end.toLocaleString() + ', ' + S.rows.toLocaleString() + ' rows at '
                + S.bases_per_row + ' base' + (S.bases_per_row === 1 ? '' : 's') + ' per row).\n\n'
                + '## Read this before you fit anything\n\n'
                + '**Most of these columns are not measurements.** The RBP lanes are motif '
                + 'matches or model calls, the splice-site columns are a model reading '
                + 'sequence, a PSI column is a model prediction. A model fitted on them '
                + 'learns to predict *another model*, and it will score very well doing it. '
                + 'That is a real use — distilling an ensemble, or finding which lanes '
                + 'carry the signal — but it is not evidence about a cell, and a number '
                + 'from it is not a measurement however good the metric looks.\n\n'
                + '**Adjacent rows are not independent.** Rows are '
                + S.bases_per_row + ' base' + (S.bases_per_row === 1 ? '' : 's')
                + ' apart. A random train/test split puts the two halves of the same binding '
                + 'site on both sides and reports an accuracy that means nothing. Split on '
                + '`block`, which is what `train.py` does: contiguous chunks of '
                + S.block_rows.toLocaleString() + ' rows, held out whole.\n\n'
                + (Lab ? ('**The label comes from `' + Lab.layer + '`.** If that layer and '
                    + 'any of the feature layers came from the same model, the task is '
                    + 'partly circular. Check `data/schema.json` and drop the columns that '
                    + 'share a source.\n\n')
                    : ('**There is no label column.** Nothing here was named as the thing to '
                        + 'predict, so `train.py` will report the shape of the data and stop. '
                        + 'Export again naming a layer as the label, or add your own `y` '
                        + 'column from measured data — which is the version of this worth '
                        + 'publishing.\n\n'))
                + '## Running it\n\n```\nbash run.sh\n```\n\n'
                + 'or `pip install -r requirements.txt && python3 train.py`.\n\n'
                + '## The columns\n\n'
                + '| column | what it is |\n|---|---|\n'
                + S.columns.map((c) => '| `' + c.name + '` | ' + c.what + ' |').join('\n')
                + '\n\nEvery feature column holds the layer’s own value where it has one '
                + 'and 1 where it does not, and 0 where the layer says nothing. `0` means '
                + '*the layer is silent here*, which is not the same as *this was measured '
                + 'and found absent*.\n\n'
                + '`data/schema.json` carries the same list with the layer each column came '
                + 'from.\n';
        }

        function trainPy(Lab) {
            return '#!/usr/bin/env python3\n'
                + '"""Fit a baseline on the exported layers, splitting on `block`.\n\n'
                + 'THE SPLIT IS THE POINT. Rows here are single bases: a random split puts\n'
                + 'neighbouring bases of the same binding site in train and test and reports\n'
                + 'an accuracy that means nothing. GroupKFold on `block` holds out contiguous\n'
                + 'stretches of the transcript instead. If you change one thing in this file,\n'
                + 'do not let it be that.\n\n'
                + 'And whatever the score says: most feature columns are model output, so a\n'
                + 'good score here means this model agrees with those models.\n"""\n\n'
                + 'import json, sys\n'
                + 'import numpy as np\nimport pandas as pd\n'
                + 'from sklearn.ensemble import GradientBoostingClassifier, GradientBoostingRegressor\n'
                + 'from sklearn.model_selection import GroupKFold\n'
                + 'from sklearn.metrics import roc_auc_score, average_precision_score, r2_score\n\n'
                + 'df = pd.read_csv("data/dataset.csv")\n'
                + 'schema = json.load(open("data/schema.json"))\n'
                + 'meta = ["pos", "rel", "block", "base", "exon"]\n'
                + 'features = [c for c in df.columns if c not in meta + ["y"]]\n'
                + 'print(f"{len(df):,} rows, {len(features)} feature columns, "\n'
                + '      f"{df[\'block\'].nunique()} blocks")\n\n'
                + 'if "y" not in df.columns:\n'
                + '    print("\\nNo label column. Nothing was named as the thing to predict, so\\n"\n'
                + '          "there is nothing to fit. Add a `y` column from measured data, or\\n"\n'
                + '          "export again naming a layer as the label.")\n'
                + '    print(df[features].describe().T[["mean", "std", "max"]])\n'
                + '    sys.exit(0)\n\n'
                + 'X = df[features].to_numpy(dtype=float)\n'
                + 'y = df["y"].to_numpy(dtype=float)\n'
                + 'groups = df["block"].to_numpy()\n'
                + 'binary = set(np.unique(y)) <= {0.0, 1.0}\n'
                + 'print("task:", "classification" if binary else "regression",\n'
                + '      "| positives:" if binary else "| mean y:",\n'
                + '      int(y.sum()) if binary else round(float(y.mean()), 4))\n\n'
                + 'if binary and (y.sum() == 0 or y.sum() == len(y)):\n'
                + '    print("\\nThe label is the same value everywhere. There is nothing to learn.")\n'
                + '    sys.exit(0)\n\n'
                + 'scores, importances = [], np.zeros(len(features))\n'
                + 'for fold, (tr, te) in enumerate(GroupKFold(n_splits=5).split(X, y, groups), 1):\n'
                + '    m = (GradientBoostingClassifier(random_state=0) if binary\n'
                + '         else GradientBoostingRegressor(random_state=0))\n'
                + '    m.fit(X[tr], y[tr])\n'
                + '    if binary:\n'
                + '        p = m.predict_proba(X[te])[:, 1]\n'
                + '        s = roc_auc_score(y[te], p) if len(set(y[te])) > 1 else float("nan")\n'
                + '        ap = average_precision_score(y[te], p) if len(set(y[te])) > 1 else float("nan")\n'
                + '        print(f"  fold {fold}: AUC {s:.3f}  AP {ap:.3f}  "\n'
                + '              f"(held out {len(te):,} rows, {int(y[te].sum())} positive)")\n'
                + '    else:\n'
                + '        s = r2_score(y[te], m.predict(X[te]))\n'
                + '        print(f"  fold {fold}: R2 {s:.3f}  (held out {len(te):,} rows)")\n'
                + '    scores.append(s)\n'
                + '    importances += m.feature_importances_\n\n'
                + 'print(f"\\nmean {\'AUC\' if binary else \'R2\'}: {np.nanmean(scores):.3f}")\n'
                + 'order = np.argsort(importances)[::-1]\n'
                + 'print("\\nWhich layers carried it:")\n'
                + 'for i in order[:15]:\n'
                + '    print(f"  {features[i]:<40} {importances[i] / len(scores):.3f}")\n'
                + 'print("\\nA good score here means this model agrees with the models that\\n"\n'
                + '      "produced those columns. See README.md.")\n';
        }
    })();
}
