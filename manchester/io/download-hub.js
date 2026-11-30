function (graph, layout) {

    // The Download library. A single bookshelf (baja/lib/shelf.js, the same idiom Navigate
    // uses) walked all the way down: the whole Workbench, then a track, then a class of
    // element (oligos, variants, annotations, the sequence), then a single oligo or variant.
    // Every level ends in a row of formats -- BED, JSON, CSV, XLSX, PDF -- and choosing one
    // downloads exactly the scope you are standing in.
    //
    // BED, JSON and CSV are plain text and are built and downloaded here. XLSX and PDF are
    // not, so the rows are posted to /export-table and the bytes come back base64 for the
    // browser to save. A scope that has no genomic coordinates (a bare sequence) hides BED.

    return (async () => {
        const host = window['env']['apiUrl'];

        // ---- small helpers --------------------------------------------------------------
        const safe = (s) => ('' + (s == null ? '' : s)).replace(/[^A-Za-z0-9_\- .]+/g, '_').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'download';
        const num = (v) => (v == null || v === '' || isNaN(+v)) ? '' : +v;
        const trackChrom = (t) => (t && t.chr != null && ('' + t.chr) !== '') ? ('chr' + ('' + t.chr).replace(/^chr/i, '')) : '';
        const trackStrandSym = (t) => (t && t.strand == 1) ? '+' : (t && (t.strand == -1 || t.strand == 0) ? '-' : '.');

        // THE SEQUENCES, THROUGH THE ONE ACCESSOR.
        //
        // These rows read o.sequence and o.synthesisSequence straight off the compound, and
        // on a minus-strand track generateCompound writes the SAME string into both: a
        // download came out with "sequence" and "synthesisSequence" holding the identical
        // eighteen bases, which is the target twice and an order nowhere.
        // baja/bio/compound-sequences.js is the one place that works out which strand would
        // actually be ordered, and it is what every other export here goes through.
        let __S = null;
        try { __S = await exec('baja/bio/compound-sequences.js'); } catch (e) { __S = null; }
        const seqsOf = (o, t) => {
            try { if (__S) return __S.of(o, t); } catch (e) { }
            return { sequence: '', target: '', synthesis: '', sense: '', antisense: '',
                duplex: '', chemistry: '', synthesis_problem: '' };
        };
        // A SEQUENCE IS NOT A NAME. A compound placed from a two-column paste takes the first
        // column as its name and that column is the target, so the name column of a download
        // read as a sequence sitting beside its own antisense.
        const isSeq = (v) => { const u = ('' + (v == null ? '' : v)).trim();
            return u.length >= 8 && !/[^ACGTUNacgtun]/.test(u); };
        const nameOf = (o, t) => {
            const given = ('' + (o.name == null ? '' : o.name)).trim();
            if (given && !isSeq(given)) return given;
            const id = ('' + (o.id == null ? '' : o.id)).trim();
            if (id && !isSeq(id)) return id;
            if (t && t.name && num(o.xi) !== '' && num(o.xf) !== '') {
                return ('' + t.name).replace(/\s+/g, '_') + '_' + num(o.xi) + '-' + num(o.xf);
            }
            return given || id || 'oligo';
        };

        // Download a text blob straight from the browser.
        const saveText = (text, filename, mime) => {
            try {
                const blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8;' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = filename;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                setTimeout(() => { try { document.body.removeChild(a); URL.revokeObjectURL(a.href); } catch (e) { } }, 500);
            } catch (e) { try { graph.setError('Could not start the download: ' + e, 8); } catch (e2) { } }
        };
        // Rebuild a base64 payload from /export-table into a Blob and save it.
        const saveB64 = (b64, filename, mime) => {
            try {
                const bin = atob(b64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                const a = document.createElement('a');
                a.href = URL.createObjectURL(new Blob([bytes], { type: mime || 'application/octet-stream' }));
                a.download = filename;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                setTimeout(() => { try { document.body.removeChild(a); URL.revokeObjectURL(a.href); } catch (e) { } }, 500);
            } catch (e) { try { graph.setError('Could not save the file: ' + e, 8); } catch (e2) { } }
        };

        // Proper CSV: a value with a comma, quote or newline is quoted and its quotes doubled.
        const csvCell = (v) => {
            let s = (v == null) ? '' : (typeof v === 'object' ? JSON.stringify(v) : '' + v);
            if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
            return s;
        };
        const columnsOf = (rows) => {
            const seen = [];
            for (const r of rows) if (r && typeof r === 'object') for (const k of Object.keys(r)) if (seen.indexOf(k) < 0) seen.push(k);
            return seen;
        };
        const toCSV = (rows) => {
            const cols = columnsOf(rows);
            const head = cols.map(csvCell).join(',');
            const body = rows.map((r) => cols.map((c) => csvCell(r ? r[c] : '')).join(',')).join('\n');
            return head + '\n' + body;
        };
        // BED: chrom start end name score strand, one line per row that HAS a chrom + coords.
        const toBED = (bedRows) => bedRows
            .filter((b) => b && b.chrom && b.start !== '' && b.end !== '')
            .map((b) => [b.chrom, b.start, b.end, (b.name == null || b.name === '') ? '.' : ('' + b.name).replace(/\s+/g, '_'), (b.score == null || b.score === '') ? '.' : b.score, b.strand || '.'].join('\t'))
            .join('\n') + '\n';

        // ---- flatten the graph into rows / json / bed for a given scope -----------------
        const oligoRow = (t, o) => {
            const q = seqsOf(o, t);
            // target_sequence and synthesis_sequence are separate columns with different
            // contents: what the compound binds, and the strand you would order. A download
            // with one sequence column, or two holding the same string, cannot say which of
            // them it is holding, and that is the whole question when the file goes to a
            // vendor. Nothing is written ABOUT a row beside it: a download is read for its
            // sequences, and the reasons a compound is not in one belong where it is missing.
            return {
                track: t.name || '', chrom: trackChrom(t), strand: trackStrandSym(t),
                id: o.id != null ? o.id : '', name: nameOf(o, t),
                type: o.type != null ? o.type : '', start: num(o.xi), end: num(o.xf) !== '' ? num(o.xf) + 1 : '',
                structure: o.structure != null ? o.structure : '',
                target_sequence: q.target || '',
                synthesis_sequence: q.synthesis || ''
            };
        };
        const oligoBed = (t, o) => ({
            chrom: trackChrom(t), start: num(o.xi), end: num(o.xf) !== '' ? num(o.xf) + 1 : '',
            name: nameOf(o, t) + ((seqsOf(o, t).synthesis) ? ('_' + seqsOf(o, t).synthesis) : ''),
            score: '.', strand: trackStrandSym(t)
        });
        const snpRow = (t, v) => ({
            track: t.name || '', chrom: trackChrom(t), strand: trackStrandSym(t),
            id: v.id != null ? v.id : '', name: v.name != null ? v.name : '',
            type: v.type != null ? v.type : '', start: num(v.xi), end: num(v.xf) !== '' ? num(v.xf) : num(v.xi),
            ref: v.ref != null ? v.ref : '', alt: v.alt != null ? v.alt : '',
            clinsig: v.clinsig != null ? v.clinsig : '', condition: v.clindn != null ? v.clindn : '',
            gene: v.geneSymbol != null ? v.geneSymbol : ''
        });
        const snpBed = (t, v) => ({
            chrom: trackChrom(t), start: num(v.xi), end: num(v.xf) !== '' ? num(v.xf) : (num(v.xi) !== '' ? num(v.xi) + 1 : ''),
            name: (v.id || v.name || 'variant'), score: '.', strand: trackStrandSym(t)
        });
        const annRow = (t, a) => ({
            track: t.name || '', chrom: trackChrom(t), strand: trackStrandSym(t),
            name: a.name != null ? a.name : '', type: a.type != null ? a.type : '',
            start: num(a.gxi != null ? a.gxi : a.xi), end: num(a.gxf != null ? a.gxf : a.xf)
        });
        const annBed = (t, a) => ({
            chrom: trackChrom(t), start: num(a.gxi != null ? a.gxi : a.xi), end: num(a.gxf != null ? a.gxf : a.xf),
            name: (a.name || a.type || 'annotation'), score: '.', strand: trackStrandSym(t)
        });
        const trackSummaryRow = (t) => ({
            name: t.name || '', chrom: trackChrom(t), strand: trackStrandSym(t),
            track_type: t.track_type || '', gene: t.geneID || t.description || '',
            transcript: t.transcriptID || '',
            oligos: (t.oligos || []).length, variants: (t.snpindels || []).length,
            annotations: (t.annotations || []).length,
            sequence_length: (t.sequence || '').length
        });

        const tracks = () => (graph.track || []).filter(Boolean);

        // A "scope" is what a format row acts on: { base, title, hasCoords, rows(), bed(),
        // json(), sheets() }. rows/bed/json are computed lazily so opening the format row is
        // what walks the data, not building the shelf.
        const scopeWorkbench = () => ({
            base: safe((graph.file || 'workbench').replace(/\.baja$/i, '')) + '_all',
            title: 'Workbench — all tracks',
            hasCoords: true,
            json: () => ({ workbench: (graph.file || 'workbench'), tracks: tracks().map((t) => fullTrackJson(t)) }),
            rows: () => { const r = []; for (const t of tracks()) { for (const o of (t.oligos || [])) r.push(Object.assign({ level: 'oligo' }, oligoRow(t, o))); for (const v of (t.snpindels || [])) r.push(Object.assign({ level: 'variant' }, snpRow(t, v))); for (const a of (t.annotations || [])) r.push(Object.assign({ level: 'annotation' }, annRow(t, a))); } return r; },
            bed: () => { const b = []; for (const t of tracks()) { for (const o of (t.oligos || [])) b.push(oligoBed(t, o)); for (const v of (t.snpindels || [])) b.push(snpBed(t, v)); for (const a of (t.annotations || [])) b.push(annBed(t, a)); } return b; },
            sheets: () => [
                { name: 'Tracks', rows: tracks().map(trackSummaryRow) },
                { name: 'Oligos', rows: flat(tracks(), 'oligos', oligoRow) },
                { name: 'Variants', rows: flat(tracks(), 'snpindels', snpRow) },
                { name: 'Annotations', rows: flat(tracks(), 'annotations', annRow) }
            ]
        });
        const flat = (ts, key, fn) => { const r = []; for (const t of ts) for (const e of (t[key] || [])) r.push(fn(t, e)); return r; };
        const fullTrackJson = (t) => ({
            name: t.name || '', chr: t.chr, strand: t.strand, track_type: t.track_type || '',
            geneID: t.geneID || '', description: t.description || '', transcriptID: t.transcriptID || '',
            sequence: t.sequence || '',
            oligos: (t.oligos || []).map((o) => oligoRow(t, o)),
            variants: (t.snpindels || []).map((v) => snpRow(t, v)),
            annotations: (t.annotations || []).map((a) => annRow(t, a))
        });
        const scopeTrack = (t) => ({
            base: safe(t.name || 'track'), title: 'Track — ' + (t.name || ''), hasCoords: true,
            json: () => fullTrackJson(t),
            rows: () => { const r = []; for (const o of (t.oligos || [])) r.push(Object.assign({ level: 'oligo' }, oligoRow(t, o))); for (const v of (t.snpindels || [])) r.push(Object.assign({ level: 'variant' }, snpRow(t, v))); for (const a of (t.annotations || [])) r.push(Object.assign({ level: 'annotation' }, annRow(t, a))); return r; },
            bed: () => { const b = []; for (const o of (t.oligos || [])) b.push(oligoBed(t, o)); for (const v of (t.snpindels || [])) b.push(snpBed(t, v)); for (const a of (t.annotations || [])) b.push(annBed(t, a)); return b; },
            sheets: () => [
                { name: 'Track', rows: [trackSummaryRow(t)] },
                { name: 'Oligos', rows: (t.oligos || []).map((o) => oligoRow(t, o)) },
                { name: 'Variants', rows: (t.snpindels || []).map((v) => snpRow(t, v)) },
                { name: 'Annotations', rows: (t.annotations || []).map((a) => annRow(t, a)) }
            ]
        });
        const scopeList = (t, key, fn, bedFn, label) => ({
            base: safe((t.name || 'track') + '_' + label), title: (t.name || 'track') + ' — ' + label, hasCoords: !!bedFn,
            json: () => (t[key] || []).map((e) => fn(t, e)),
            rows: () => (t[key] || []).map((e) => fn(t, e)),
            bed: () => bedFn ? (t[key] || []).map((e) => bedFn(t, e)) : [],
            sheets: () => [{ name: label, rows: (t[key] || []).map((e) => fn(t, e)) }]
        });
        const scopeOne = (t, e, fn, bedFn, label, base) => ({
            base: safe(base), title: (t.name || 'track') + ' — ' + label, hasCoords: !!bedFn,
            json: () => fn(t, e), rows: () => [fn(t, e)], bed: () => bedFn ? [bedFn(t, e)] : [],
            sheets: () => [{ name: label, rows: [fn(t, e)] }]
        });
        const scopeSequence = (t) => ({
            base: safe((t.name || 'track') + '_sequence'), title: (t.name || 'track') + ' — sequence', hasCoords: false,
            fasta: () => '>' + (t.name || 'track') + (trackChrom(t) ? (' ' + trackChrom(t)) : '') + '\n' + ((t.sequence || '').match(/.{1,70}/g) || []).join('\n') + '\n',
            json: () => ({ track: t.name || '', chrom: trackChrom(t), strand: trackStrandSym(t), length: (t.sequence || '').length, sequence: t.sequence || '' }),
            rows: () => [{ track: t.name || '', chrom: trackChrom(t), length: (t.sequence || '').length, sequence: t.sequence || '' }],
            sheets: () => [{ name: 'Sequence', rows: [{ track: t.name || '', length: (t.sequence || '').length, sequence: t.sequence || '' }] }]
        });

        // ---- run a download for a scope + format ----------------------------------------
        const runFormat = async (scope, fmt) => {
            try {
                if (fmt === 'json') { saveText(JSON.stringify(scope.json(), null, 2), scope.base + '.json', 'application/json'); return; }
                if (fmt === 'csv') { saveText(toCSV(scope.rows()), scope.base + '.csv', 'text/csv'); return; }
                if (fmt === 'bed') {
                    if (scope.fasta) { saveText(scope.fasta(), scope.base + '.fasta', 'text/plain'); return; }
                    saveText(toBED(scope.bed()), scope.base + '.bed', 'text/plain'); return;
                }
                if (fmt === 'xlsx' || fmt === 'pdf') {
                    graph.setMessage(' Building the ' + fmt.toUpperCase() + '… ');
                    const payload = { format: fmt, filename: scope.base, title: scope.title, sheets: scope.sheets() };
                    const r = await POSTJSON(payload, host + '/export-table');
                    const body = (r && r.error && typeof r.error === 'object') ? r.error : r;
                    if (body && body.b64) { saveB64(body.b64, body.filename || (scope.base + '.' + fmt), body.mime); graph.setMessage(' ' + (body.filename || scope.base) + ' downloaded. '); }
                    else { graph.setError('Could not build the ' + fmt.toUpperCase() + ': ' + ((body && (body.error || body.message)) || 'server error'), 8); }
                    return;
                }
            } catch (e) { try { graph.setError('Download failed: ' + e, 8); } catch (e2) { } }
        };

        // Format leaves for a scope. A bare sequence has no genomic span, so its "BED" card is
        // relabelled FASTA (runFormat writes a FASTA when scope.fasta exists) and stays useful.
        const formatBooks = (scope) => {
            const books = [];
            if (scope.fasta) books.push({ title: 'FASTA', badge: '.fasta', leaf: true, blurb: 'The sequence in FASTA.', open: () => runFormat(scope, 'bed') });
            else if (scope.hasCoords) books.push({ title: 'BED', badge: '.bed', leaf: true, blurb: 'Genomic intervals, tab-separated.', open: () => runFormat(scope, 'bed') });
            books.push({ title: 'JSON', badge: '.json', leaf: true, blurb: 'The full structured record.', open: () => runFormat(scope, 'json') });
            books.push({ title: 'CSV', badge: '.csv', leaf: true, blurb: 'One row per item, comma-separated.', open: () => runFormat(scope, 'csv') });
            books.push({ title: 'Excel (XLSX)', badge: '.xlsx', leaf: true, blurb: 'A spreadsheet, one sheet per class.', open: () => runFormat(scope, 'xlsx') });
            books.push({ title: 'PDF', badge: '.pdf', leaf: true, blurb: 'A printable listing.', open: () => runFormat(scope, 'pdf') });
            return books;
        };

        // ---- build the shelf tree -------------------------------------------------------
        const trackChildren = (t) => {
            const kids = [
                { title: 'This track', badge: 'Summary', ready: true, blurb: 'The track and a count of everything on it.', books: () => formatBooks(scopeTrack(t)) }
            ];
            const nOl = (t.oligos || []).length, nV = (t.snpindels || []).length, nA = (t.annotations || []).length;
            if (nOl) kids.push({
                title: 'Oligos', badge: '' + nOl, ready: true, blurb: 'Every oligo on this track, or one at a time.',
                books: () => [{ title: 'All oligos', badge: '' + nOl, blurb: 'All ' + nOl + ' together.', books: () => formatBooks(scopeList(t, 'oligos', oligoRow, oligoBed, 'oligos')) }]
                    .concat((t.oligos || []).map((o, i) => ({ title: (o.id || o.name || ('oligo ' + (i + 1))), badge: (o.type || 'Oligo'), blurb: (o.sequence || o.structure || '').slice(0, 60) || 'A single oligo.', books: () => formatBooks(scopeOne(t, o, oligoRow, oligoBed, 'oligo', (t.name || 'track') + '_' + (o.id || ('oligo' + (i + 1))))) })))
            });
            if (nV) kids.push({
                title: 'Variants', badge: '' + nV, ready: true, blurb: 'SNPs and indels on this track, or one at a time.',
                books: () => [{ title: 'All variants', badge: '' + nV, blurb: 'All ' + nV + ' together.', books: () => formatBooks(scopeList(t, 'snpindels', snpRow, snpBed, 'variants')) }]
                    .concat((t.snpindels || []).map((v, i) => ({ title: (v.id || v.name || ('variant ' + (i + 1))), badge: (v.clinsig || v.type || 'Variant'), blurb: [v.ref, v.alt].filter(Boolean).join('>') || (v.clindn || 'A single variant.'), books: () => formatBooks(scopeOne(t, v, snpRow, snpBed, 'variant', (t.name || 'track') + '_' + (v.id || ('variant' + (i + 1))))) })))
            });
            if (nA) kids.push({
                title: 'Annotations', badge: '' + nA, ready: true, blurb: 'Features drawn on this track.',
                books: () => [{ title: 'All annotations', badge: '' + nA, blurb: 'All ' + nA + ' together.', books: () => formatBooks(scopeList(t, 'annotations', annRow, annBed, 'annotations')) }]
                    .concat((t.annotations || []).map((a, i) => ({ title: (a.name || a.type || ('annotation ' + (i + 1))), badge: (a.type || 'Feature'), blurb: 'A single annotation.', books: () => formatBooks(scopeOne(t, a, annRow, annBed, 'annotation', (t.name || 'track') + '_' + (a.name || ('annotation' + (i + 1))))) })))
            });
            if ((t.sequence || '').length) kids.push({ title: 'Sequence', badge: (t.sequence.length + ' nt'), ready: true, blurb: 'The track sequence as FASTA, JSON, CSV, XLSX or PDF.', books: () => formatBooks(scopeSequence(t)) });
            return kids;
        };

        // ---- compounds-only scope, and a detailed ASO report ----------------------------
        const allOligos = () => { const r = []; for (const t of tracks()) for (const o of (t.oligos || [])) r.push({ t: t, o: o }); return r; };
        // The SAME oligo can appear on more than one track through the parent/child
        // relationship (a compound on a pre-mRNA is visible on any child mRNA that spans it),
        // so a raw sweep double-counts it. Count and download by DISTINCT oligo id: keep the
        // first occurrence of each id (an oligo with no id is always kept).
        const distinctOligos = () => {
            const seen = {}; const out = [];
            for (const e of allOligos()) {
                const id = (e.o && e.o.id != null) ? ('' + e.o.id) : null;
                if (id == null) { out.push(e); continue; }
                if (seen[id]) continue;
                seen[id] = true; out.push(e);
            }
            return out;
        };
        const hasCompounds = () => tracks().some((t) => (t.oligos || []).length);
        const designBase = () => safe(('' + (graph.file || 'workbench')).replace(/\.baja$/i, ''));

        const scopeAllCompounds = () => ({
            base: designBase() + '_compounds',
            title: 'All compounds',
            hasCoords: true,
            json: () => distinctOligos().map((e) => oligoRow(e.t, e.o)),
            rows: () => distinctOligos().map((e) => oligoRow(e.t, e.o)),
            bed: () => distinctOligos().map((e) => oligoBed(e.t, e.o)),
            sheets: () => [{ name: 'Compounds', rows: distinctOligos().map((e) => oligoRow(e.t, e.o)) }]
        });

        // Off-target, summarised for a report cell. `offtarget` is an array of hits (its length
        // is the count), a raw count string for very large hit sets, or null; `offtargetsymbols`
        // names the genes hit; `offtargetsRun` says a search was actually done.
        const offSummary = (o) => {
            try {
                if (o.offtarget == null) return o.offtargetsRun ? 'run — 0 hits' : 'not run';
                if (Array.isArray(o.offtarget)) {
                    const syms = Array.isArray(o.offtargetsymbols) ? o.offtargetsymbols.filter(Boolean) : [];
                    const shown = syms.slice(0, 12).join(', ');
                    return o.offtarget.length + ' hit' + (o.offtarget.length === 1 ? '' : 's')
                        + (shown ? (' — ' + shown + (syms.length > 12 ? ', …' : '')) : '');
                }
                return '' + o.offtarget + ' hits';
            } catch (e) { return ''; }
        };
        const oligoAnnots = (o) => {
            try { return Array.isArray(o.annotations) ? o.annotations.map((a) => a && (a.name || a.type)).filter(Boolean).join('; ') : ''; }
            catch (e) { return ''; }
        };
        // One detailed row per ASO/compound, with everything a report wants to show.
        const asoReportRow = (t, o) => ({
            track: t.name || '', id: o.id != null ? o.id : '', name: nameOf(o, t),
            type: o.type || '', chrom: trackChrom(t), strand: trackStrandSym(t),
            start: num(o.xi), end: num(o.xf) !== '' ? num(o.xf) + 1 : '',
            length: (seqsOf(o, t).synthesis || '').length || (num(o.xf) !== '' && num(o.xi) !== '' ? Math.abs(num(o.xf) - num(o.xi)) + 1 : ''),
            // o.sequence is the target by the convention the editor writes to, but it is not
            // the target on every compound, and synthesisSequence holds the target too on a
            // minus-strand track. Both come from the one accessor.
            target_sequence: seqsOf(o, t).target || '',
            synthesis_sequence: seqsOf(o, t).synthesis || '',
            chemistry: o.structure != null ? o.structure : '',
            off_target: offSummary(o),
            mismatches: (Array.isArray(o.mismatch) && o.mismatch.length) ? o.mismatch.join(', ') : '',
            annotations: oligoAnnots(o)
        });
        // The report is drawn in the browser (baja/io/aso-report-pdf.js): a section per
        // compound, and a map of the track it sits on, broken into rows to fit the page and
        // labelled with the transcript's 5' and 3' ends. The server's /export-table can only
        // lay out a table, so it is kept as the fallback -- a flat one-row-per-ASO PDF is
        // worth more than an error if the drawing ever fails.
        const downloadAsoReport = async () => {
            const entries = distinctOligos();
            const rows = entries.map((e) => asoReportRow(e.t, e.o));
            if (!rows.length) { try { graph.setError('There are no compounds to report.', 6); } catch (e) { } return; }
            try { graph.setMessage(' Building the ASO report… '); } catch (e) { }
            const base = designBase() + '_ASO_report';
            const title = 'ASO report — ' + designBase() + ' (' + rows.length + ' compound' + (rows.length === 1 ? '' : 's') + ')';
            try {
                const R = await exec('baja/io/aso-report-pdf.js');
                await R.download({
                    graph: graph,
                    title: title,
                    subtitle: new Date().toLocaleString() + '  ·  ' + rows.length + ' compound' + (rows.length === 1 ? '' : 's')
                        + ' across ' + tracks().length + ' track' + (tracks().length === 1 ? '' : 's'),
                    filename: base + '.pdf',
                    entries: entries.map((e, i) => ({ track: e.t, oligo: e.o, row: rows[i] }))
                });
                try { graph.setMessage(' ASO report downloaded. '); } catch (e) { }
                return;
            } catch (e) {
                console.warn('ASO report: drawing failed, falling back to the table export', e);
            }
            const payload = { format: 'pdf', filename: base, title: title, sheets: [{ name: 'ASOs', rows: rows }] };
            try {
                const r = await POSTJSON(payload, host + '/export-table');
                const body = (r && r.error && typeof r.error === 'object') ? r.error : r;
                if (body && body.b64) { saveB64(body.b64, body.filename || (base + '.pdf'), body.mime); try { graph.setMessage(' ASO report downloaded (table only). '); } catch (e) { } }
                else { try { graph.setError('Could not build the report: ' + ((body && (body.error || body.message)) || 'server error'), 8); } catch (e) { } }
            } catch (e) { try { graph.setError('Report failed: ' + e, 8); } catch (e2) { } }
        };

        // ---- the IDT order file ----------------------------------------------------------
        //
        // What IDT's bulk entry wants: Name, Sequence, Scale, Purification, one row per
        // STRAND. A duplex is two rows, and an amplicon is three (forward, reverse, probe) --
        // what gets synthesised is a strand, not a compound.
        //
        // The sequence is written in IDT's own notation (/52MOErA/, +A, mA, rA, * for a
        // phosphorothioate) by baja/chem/structure/idt/idt-format.js, the same formatter the
        // editor's Vendor > IDT export uses, so an order placed from here and one placed
        // from the editor agree. A chain wrapper (RNA1{…}, and '|'-joined strands) is taken
        // off here and each chain formatted on its own, because a duplex is two tubes.
        // A compound with no chemistry on it falls back to its synthesis sequence, and then
        // to its target sequence; one with nothing at all is counted and left out, because a
        // row with an empty sequence is an order line that fails at IDT rather than here.
        //
        // Scale and purification are DEFAULTS, not design facts -- the app does not hold
        // them. Plain DNA gets IDT's own default; anything carrying a modification gets the
        // scale and purification such oligos are normally ordered at. Both are plain columns
        // in the CSV for whoever places the order to change.
        let __RESPELL = null;
        try { __RESPELL = await exec('baja/chem/respell-idt.js'); } catch (e) { __RESPELL = null; }
        const IDT_PLAIN = { scale: '25nm', purification: 'STD' };
        const IDT_MODIFIED = { scale: '100nm', purification: 'HPLC' };
        const idtIsModified = (seq) => /[\/*+]|(^|[^A-Za-z])[mrf][ACGTU]/.test('' + seq);

        // One compound -> the strands to order for it: [{ suffix, seq }]. A single strand
        // keeps the compound's name; a duplex becomes <name>_RNA1, <name>_RNA2. The chain
        // splitting is the formatter's own (idt.chainsOf), so a strand ordered here is
        // written exactly as the editor's Vendor > IDT export writes it.
        const idtStrands = (idt, o, t) => {
            // THE LETTERS ARE THE ORDERING STRAND'S.
            //
            // A compound's chain was built from o.sequence at a time when half the writers in
            // the editor put the TARGET in that field, and on a minus-strand track
            // generateCompound copies the target into the synthesis sequence verbatim. So the
            // code that comes out of the formatter spells the site the compound BINDS: a
            // molecule that does nothing, on an order form that looks exactly right, with
            // every modification in the right place. This file was downloading the target.
            //
            // The chemistry says what each position IS; the ordering strand says which base
            // sits in it. baja/chem/respell-idt.js does that, and is the same one the
            // compound export uses, so an order placed from here and one placed from the
            // editor are the same molecule.
            const order = ('' + (seqsOf(o, t).synthesis || '')).toUpperCase();
            const fix = (code) => {
                if (!__RESPELL || !order) return { seq: code };
                const r = __RESPELL(code, order);
                if (r && r.idt) return { seq: r.idt, respelled: r.idt !== code };
                // A chain that does not match the ordering strand is two different molecules
                // and nothing here can say which was meant, so the row is left out rather
                // than ordered. idtOrderRows counts what it leaves out.
                return { bad: r && (r.bad || (r.count != null
                    ? ('its chemistry is ' + r.count + ' positions but its synthesis sequence is '
                        + order.length + ' bases')
                    : 'its chemistry and its synthesis sequence are different lengths')) };
            };
            try {
                const chains = idt.chainsOf(o && o.structure);
                const seqs = chains.map((c) => ({ id: c.id, seq: idt.formatChain(c.tokens) })).filter((c) => c.seq);
                // A DUPLEX IS LEFT ALONE. Its two strands are different sequences and neither
                // is "the" ordering strand, so respelling both over one would write the guide
                // into the passenger's tube.
                if (seqs.length > 1) return seqs.map((c) => ({ suffix: '_' + c.id, seq: c.seq }));
                if (seqs.length === 1) {
                    const made = fix(seqs[0].seq);
                    return made.seq ? [{ suffix: '', seq: made.seq, respelled: made.respelled }]
                        : [{ bad: made.bad }];
                }
            } catch (e) { console.warn('IDT: could not read the chemistry of ' + (o && o.id), e); }
            // No chemistry at all: the ordering strand on its own, which orders as unmodified
            // DNA. That is the right molecule only for an oligo that IS unmodified, so it is
            // flagged on the row rather than written silently.
            return order ? [{ suffix: '', seq: order, noChemistry: true }] : [];
        };

        // IDT names a tube by this, so it has to be unique and free of separators.
        const idtName = (t, o, suffix, used) => {
            let base = safe(nameOf(o || {}, t) || (t && t.name) || 'oligo') + (suffix || '');
            let name = base, n = 2;
            while (used[name]) { name = base + '_' + n; n++; }
            used[name] = true;
            return name;
        };

        const idtOrderRows = async () => {
            const idt = await exec('baja/chem/structure/idt/idt-format.js');
            const rows = [], used = {};
            let skipped = 0;
            // WHY each one was left out. The four columns are IDT's own and a fifth would be
            // read as a column of theirs, so this is said beside the download rather than
            // written into the file. Nothing is said about the rows that ARE in it: a file
            // that goes to a vendor is read for its sequences.
            const why = [];
            const label = (t, o) => nameOf(o || {}, t) || (o && o.id) || 'a compound';
            const addOne = (t, o, suffix) => {
                const strands = idtStrands(idt, o, t);
                if (!strands.length) {
                    skipped++;
                    why.push(label(t, o) + ' \u2014 it has no synthesis sequence to order');
                    return;
                }
                for (const st of strands) {
                    if (!st.seq) { skipped++; why.push(label(t, o) + ' \u2014 ' + (st.bad || 'no sequence')); continue; }

                    const d = idtIsModified(st.seq) ? IDT_MODIFIED : IDT_PLAIN;
                    rows.push({
                        'Name': idtName(t, o, (suffix || '') + st.suffix, used),
                        'Sequence': st.seq,
                        'Scale': d.scale,
                        'Purification': d.purification
                    });
                }
            };
            for (const e of distinctOligos()) {
                const o = e.o;
                if (o && o.type === 'amplicon') {
                    // The container is not orderable; its three oligos are.
                    let any = false;
                    for (const part of [['_F', o.left], ['_R', o.right], ['_P', o.mid]]) {
                        if (!part[1]) continue;
                        any = true;
                        addOne(e.t, Object.assign({}, part[1], { name: (o.name != null && o.name !== '' ? o.name : o.id), id: o.id }), part[0]);
                    }
                    if (!any) { skipped++; why.push(label(e.t, o) + ' \u2014 the amplicon has no primers or probe'); }
                    continue;
                }
                addOne(e.t, o, '');
            }
            return { rows: rows, skipped: skipped, why: why };
        };

        const downloadIdt = async () => {
            try { graph.setMessage(' Building the IDT order file… '); } catch (e) { }
            try {
                const out = await idtOrderRows();
                if (!out.rows.length) {
                    try {
                        graph.setError('No IDT order file was written: none of the compounds '
                            + 'could be written as an order.'
                            + (out.why.length ? (' ' + out.why.slice(0, 3).join('; ')) : ''), 9);
                    } catch (e) { }
                    return;
                }
                saveText(toCSV(out.rows), designBase() + '_IDT_order.csv', 'text/csv');
                try {
                    graph.setMessage(' IDT order file downloaded: ' + out.rows.length + ' strand'
                        + (out.rows.length === 1 ? '' : 's')
                        + (out.skipped ? (', ' + out.skipped + ' left out ('
                            + out.why.slice(0, 2).join('; ')
                            + (out.why.length > 2 ? ('; +' + (out.why.length - 2) + ' more') : '') + ')') : '')
                        + '. The sequences are each compound’s synthesis sequence in its own '
                        + 'chemistry. Check the scale and purification columns before ordering. ');
                } catch (e) { }
            } catch (e) {
                try { graph.setError('Could not build the IDT file: ' + e, 8); } catch (e2) { }
            }
        };

        // ---- primer-probes (amplicons live in t.oligos as type 'amplicon') ---------------
        const allAmplicons = () => distinctOligos().filter((e) => e.o && e.o.type === 'amplicon');
        const hasAmplicons = () => allAmplicons().length > 0;
        const ampliconRow = (t, a) => ({
            track: t.name || '', id: a.id != null ? a.id : '', name: a.name != null ? a.name : '',
            type: 'amplicon', chrom: trackChrom(t), strand: trackStrandSym(t),
            start: num(a.xi), end: num(a.xf) !== '' ? num(a.xf) + 1 : '',
            amplicon_length: (num(a.xf) !== '' && num(a.xi) !== '') ? (Math.abs(num(a.xf) - num(a.xi)) + 1) : '',
            forward_primer: (a.left && (a.left.synthesisSequence || a.left.sequence)) || '',
            forward_tm: (a.left && a.left.tm != null) ? a.left.tm : '',
            reverse_primer: (a.right && (a.right.synthesisSequence || a.right.sequence)) || '',
            reverse_tm: (a.right && a.right.tm != null) ? a.right.tm : '',
            probe: (a.mid && (a.mid.synthesisSequence || a.mid.sequence)) || ''
        });
        const ampliconBed = (t, a) => ({
            chrom: trackChrom(t), start: num(a.xi), end: num(a.xf) !== '' ? num(a.xf) + 1 : '',
            name: (a.id != null ? a.id : (a.name || 'amplicon')), score: '.', strand: trackStrandSym(t)
        });
        const scopeAmplicons = () => ({
            base: designBase() + '_primer_probes',
            title: 'Primer-probes',
            hasCoords: true,
            json: () => allAmplicons().map((e) => ampliconRow(e.t, e.o)),
            rows: () => allAmplicons().map((e) => ampliconRow(e.t, e.o)),
            bed: () => allAmplicons().map((e) => ampliconBed(e.t, e.o)),
            sheets: () => [{ name: 'Primer-probes', rows: allAmplicons().map((e) => ampliconRow(e.t, e.o)) }]
        });

        const ts = tracks();
        const topBooks = [];
        if (hasCompounds()) {
            // Compounds are on the workbench, so put the downloads one click away: the format
            // cards for every compound sit at the top level, and a detailed ASO report beside
            // them. The whole-workbench-including-tracks-and-variants download stays available
            // as its own card below.
            // A prominent 'Download design' heading and a plain-language note, so it is
            // unmistakable that these cards download every oligo in the current design.
            const __nOl = distinctOligos().length;
            topBooks.push({ section: 'Download design', note: true, title: 'Every oligo in this design (' + __nOl + ' compound' + (__nOl === 1 ? '' : 's') + '), in one file — pick a format:' });
            formatBooks(scopeAllCompounds()).forEach((b) => topBooks.push(Object.assign({}, b, { section: 'Download design' })));
            topBooks.push({ section: 'Download design', title: 'Detailed ASO report', badge: '.pdf', ready: true, leaf: true, blurb: 'A per-ASO PDF: id, target and synthesis sequence, chemistry, off-target summary, mismatches, annotations and coordinates, with a map of the track showing where every compound sits.', open: () => downloadAsoReport() });
            topBooks.push({ section: 'Download design', title: 'IDT order file', badge: '.csv', ready: true, leaf: true, blurb: "Every compound in IDT's bulk-order columns: Name, Sequence, Scale, Purification. The chemistry is written in IDT notation, a duplex becomes one row per strand and an amplicon one per primer and probe. Scale and purification are defaults to check before ordering.", open: () => downloadIdt() });
            // Primer-probes get their own download with primer/probe columns, before the
            // whole-canvas option, whenever the design carries any.
            if (hasAmplicons()) {
                const __nPP = allAmplicons().length;
                topBooks.push({ section: 'Primer-probes', note: true, title: 'The ' + __nPP + ' primer-probe set' + (__nPP === 1 ? '' : 's') + ' in this design — forward and reverse primers, probe and Tm — pick a format:' });
                formatBooks(scopeAmplicons()).forEach((b) => topBooks.push(Object.assign({}, b, { section: 'Primer-probes' })));
            }
            topBooks.push({ section: 'Or everything on the canvas', title: 'Everything (all tracks, variants, annotations)', badge: (ts.length + ' track' + (ts.length === 1 ? '' : 's')), ready: true, blurb: 'The whole canvas in one file, not just the compounds.', books: () => formatBooks(scopeWorkbench()) });
        } else {
            topBooks.push({ title: 'Whole workbench', badge: (ts.length + ' track' + (ts.length === 1 ? '' : 's')), ready: ts.length > 0, readyNote: 'Load a track first.', blurb: 'Everything on the canvas — all tracks and all their elements — in one file.', books: () => formatBooks(scopeWorkbench()) });
        }
        if (ts.length) topBooks.push({ title: 'By track', note: true });
        ts.forEach((t, i) => topBooks.push({
            title: (t.name || ('track ' + (i + 1))), badge: (t.track_type || 'Track'), ready: true,
            blurb: (t.geneID || t.description || t.transcriptID || '') + '  ·  '
                + [( (t.oligos || []).length + ' oligos'), ((t.snpindels || []).length + ' variants'), ((t.annotations || []).length + ' annotations')].join(', '),
            books: () => trackChildren(t)
        }));

        const __home = () => { try { graph.clearMouseListeners && graph.clearMouseListeners(); graph.setMouseMode && graph.setMouseMode('navigate'); exec('baja/manchester/menu/mouse-over-highlight.js', graph, layout); } catch (e) { } };
        await exec('baja/lib/shelf.js', {
            id: 'baja-download-library',
            title: 'Download',
            subtitle: 'Pick what to download, from the whole workbench down to a single item, then a format',
            graph: graph,
            onClose: () => { __home(); },
            books: topBooks
        });
    })();
}
