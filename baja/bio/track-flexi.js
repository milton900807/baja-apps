return new Promise(async (resolve, reject) => {
    let SnpIndel = await exec('flexigraph/snpindel.js')
    let MGrid = await exec('flexigraph/grid.js')
    let Annotation = await exec('flexigraph/annotation2.js')
    let RNASecondaryStructure = await exec('baja/structure/rna-secondary-structure-track.js')
    let Highlighter = await exec('baja/bio/highlighter.js')
    let highlighters = new Highlighter().getTrackHighlighters();
    let TrackPlot = await exec('flexigraph/track-plot.js')
    let codon = await exec('baja/bio/aa/codons.js')
    let codon_colors = await exec('baja/bio/aa/colors.js')
    let Biopolymer = await exec('baja/chem/biopolymer.js')
    let AttributionLayer = await exec('baja/bio/attribution-layer.js')
    let AttributionSushimiLayer = await exec('baja/bio/attribution-sushimi-layer.js')
    let TrackLayer = await exec('baja/bio/track-layer.js');
    let Menu = await exec('flexigraph/menu')

    const bsize = 25;

    let Oligo = await exec('flexigraph/oligo.js')
    let SIRNA = await exec('flexigraph/sirna.js')
    let Barchart = await exec('baja/bio/barchart-track.js')
    function drawLine(ctx, x1, y1, x2, y2, color = "black", lineWidth = 1) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
        ctx.closePath();
    }
    function drawArrowhead(ctx, x, y, angle, length = 10, width = 6, color = "black") {
        ctx.save();
        ctx.translate((x), (y));

        ctx.rotate(angle);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-length, width / 2);
        ctx.lineTo(-length, -width / 2);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
        ctx.restore();
    }
    function drawVerticalLine(ctx, xsc, ysc, height, color = "black", lineWidth = 1) {
        ctx.beginPath();
        ctx.moveTo(xsc, ysc);
        ctx.lineTo((xsc), (ysc) - (height));
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
        ctx.closePath();
    }
    function drawHorizontalLine(ctx, x, y, width, color = "black", lineWidth = 1) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + width, y);
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
        ctx.closePath();
    }
    function drawString(ctx, text, x, y, color = "black", font = "12px sans-serif", align = "center", baseline = "middle") {
        ctx.save();
        ctx.fillStyle = color;
        ctx.font = font;
        ctx.textAlign = align;
        ctx.textBaseline = baseline;
        ctx.fillText(text, (x), (y));
        ctx.restore();
    }
    // The species / coordinate caption above a track, drawn as a TAB rather than loose text.
    //
    // It used to go through drawString, whose default alignment is center -- so the caption was
    // centerd on the track's left edge and half of it hung off into the margin, overlapping
    // whatever sat to the left. A tab anchors it: square where it meets the track so it reads
    // as attached, rounded on its two top corners, and sitting above the track's own graphics.
    //
    // Fixed pixel sizes, not the zoom-scaled track font: this is chrome describing the track,
    // and chrome that grows and shrinks with the data underneath it reads as part of the data.
    function drawTrackTab(ctx, primary, secondary, x, yBottom, theme, selected) {
        if (!primary && !secondary) return;
        const T = theme || {};
        ctx.save();
        // THE NAME IS THE HEADLINE, and it is meant to be read at a glance across a board of
        // tracks -- 14px bold against the 11px detail beside it. It used to be drawn twice by
        // drawString instead: once in pale lightBlue a hundred pixels off the track's left
        // edge, floating in the margin with nothing to attach it to, and again in flat blue
        // ACROSS THE TRACK ITSELF when selected, on top of the sequence. Neither was a label
        // you could find a track by.
        const NAME = '700 16px Arial, Helvetica, sans-serif';
        const PLAIN = '11px Arial, Helvetica, sans-serif';
        const padX = 12, gap = 10, h = 26, r = 6;

        ctx.font = NAME;
        const wP = primary ? ctx.measureText(primary).width : 0;
        ctx.font = PLAIN;
        const wS = secondary ? ctx.measureText(secondary).width : 0;
        const w = wP + (wP && wS ? gap : 0) + wS + padX * 2;
        const yTop = yBottom - h;

        // A FILING TAB: square where it meets the track so it reads as attached to it, rounded
        // on the two top corners, and the sheet it is filed against is the track below.
        ctx.beginPath();
        ctx.moveTo(x, yBottom);
        ctx.lineTo(x, yTop + r);
        ctx.quadraticCurveTo(x, yTop, x + r, yTop);
        ctx.lineTo(x + w - r, yTop);
        ctx.quadraticCurveTo(x + w, yTop, x + w, yTop + r);
        ctx.lineTo(x + w, yBottom);
        ctx.closePath();

        // SELECTED IS THE TAB INVERTED, not a tint added to it. A selected track is the one
        // thing being worked on and its tab has to be findable without hunting: the ground and
        // the lettering swap, which reads at any zoom and in any theme, where a wash over a
        // pale tab is a shade that some themes barely show.
        const ink = T.tabText || '#0b2545';
        const ground = T.tabBg || 'rgba(238,243,249,0.96)';
        // A soft drop shadow, so the tab reads as sitting ON the board rather than being
        // drawn into it. Without one, a pale tab over a pale region of the canvas has only its
        // hairline border to separate it, which is what made the name hard to pick out even at
        // a larger size. Cleared immediately afterwards -- the shared context is handed on to
        // the text below and a shadow left set would smear every glyph.
        ctx.shadowColor = 'rgba(0,0,0,0.28)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 1;
        ctx.fillStyle = selected ? ink : ground;
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.lineWidth = selected ? 2 : 1;
        ctx.strokeStyle = selected ? ink : (T.tabLine || 'rgba(11,37,69,0.30)');
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const ty = yTop + h / 2;
        let tx = x + padX;
        if (primary) {
            ctx.font = NAME;
            ctx.fillStyle = selected ? ground : ink;
            ctx.fillText(primary, tx, ty);
            tx += wP + gap;
        }
        if (secondary) {
            ctx.font = PLAIN;
            // Quieter than the name: the detail, not the label. Inverted it has to lift off
            // the dark ground, so it borrows the ground color at reduced strength rather
            // than the tabSub grey, which would disappear into it.
            ctx.fillStyle = selected ? 'rgba(255,255,255,0.78)' : (T.tabSub || '#5b6b7d');
            ctx.fillText(secondary, tx, ty);
        }
        ctx.restore();
    }
    function fillTranslucentRect(ctx, x, y, w, h, {
        lineWidth = 1,
        shadowBlur = 2,
        shadowColor = 'black',
        // Transparent YELLOW. This is the wash drawn over a track while it is selected (the
        // only caller is the showResizeBar block below), so it sits under the sequence letters
        // and everything else on the track: it has to read as "this is selected" without
        // tinting what is drawn on top of it. The previous faint blue was close enough to the
        // track's own coloring to be missed. Alpha stays low for the same reason -- raised
        // from 0.16 to 0.24, which reads more clearly as "selected" while still leaving the
        // sequence letters and everything drawn on top of it untinted.
        fillStyle = 'rgba(255,214,10,0.24)',
        strokeStyle = 'rgba(255,214,10,0.24)',
        doStroke = false
    } = {}) {
        ctx.save();
        ctx.lineWidth = lineWidth;
        ctx.shadowBlur = shadowBlur;
        ctx.shadowColor = shadowColor;
        ctx.fillStyle = fillStyle;
        ctx.strokeStyle = strokeStyle;

        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.fill();
        if (doStroke) ctx.stroke();

        ctx.restore();
    }

    function deepClone(v) {
        if (v === null || typeof v !== "object") return v;
        if (Array.isArray(v)) return v.map(deepClone);
        const out = {};
        for (const k of Object.keys(v)) out[k] = deepClone(v[k]);
        return out;
    }

    function defaultGridFactory(g) {

        let grid = Object.assign(new MGrid(), g)
        grid.rescale();

        return grid;
    }

    let Track = class Track {
        name = 'untitled';
        geneID;
        track_type = null;
        createdBy = null;
        createdDate = null;
        highlightbutton = false;

        xi;
        xf;
        strand;
        color = 'rgb(153,159,198)';
        y = 1;
        annotations = [];
        oligos = [];
        snpindels = [];
        showPlots = true;
        plots = [];
        sequence;
        markstart;
        // MORE THAN ONE SELECTED REGION, WITHOUT MOVING THE ONE EVERYTHING READS.
        //
        // markstart/markend is a single range and is read in six hundred and fifty-odd
        // places: every model, every designer, every export. Replacing it with a list would
        // mean changing all of them correctly, in one go, with the ones that were missed
        // silently acting on the wrong stretch of sequence.
        //
        // So the first region stays exactly where it was, in markstart/markend, and further
        // regions go here. Everything that knows only about one selection goes on reading
        // the first one and keeps working; anything that wants them all asks
        // getSelectedRanges(). "select exon 15 and exon 16" is two steps, the second adding
        // rather than replacing.
        marks = [];
        markend;
        highlightstart;
        highlightend;
        grid;
        description;
        genomicsCoord = []
        showName = false;
        targetPhase = null;
        targetVariant = null;
        hideTrackCoords = true;
        showResizeBar = true;
        trackRef = null;
        showTrackRefMap = false;
        structures = [];
        highlight_features = {}
        track_layers = []
        track = []
        chr;
        species;
        showSnpIndels = true;
        showLayers = true;
        showOfftargets = true;
        showOligoMap = false;
        showArc = false;
        orf;
        orfhash;
        id = uuid();
        transcriptID;
        highlightIndex;
        default_track_height = -2;
        showAnnotaions = true;

        buttons = [
            {
                name: "move", x: 0 + bsize, y: 10, width: 20, height: 20, action: async (bx, by, x, y, pt) => { return this.setMoveListeners(pt, x, y) },
                highlight: async (bx, by, x, y, pt) => { return await this.hlbutton('move') }, highlight_color: 'cyan', color: 'lightcyan'
            },
            {
                name: "minimize", x: 0 + bsize, y: 10, width: 20, height: 20, action: async (pt) => { return await this.displayContextSpecificMenuItems(pt) },
                highlight: async (bx, by, x, y, pt) => { return await this.hlbutton('minimize') }, highlight_color: 'cyan', color: 'lightcyan'
            },
            {
                name: "close", x: 0 + bsize, y: 10, width: 20, height: 20, action: async (bx, by, x, y, pt) => { return await this.closePlot(pt) },
                highlight: async () => { return await this.hlbutton("close") }, highlight_color: 'cyan', color: 'lightcyan'
            },

        ];

        constructor(name, xi, xf, y, strand) {
            this.name = '' + name;
            this.xi = xi;
            this.xf = xf;
            this.y = y;
            this.strand = strand;
            this.grid = new MGrid(0, y, xf - xi, -1);
            this.grid.xi = 0;
            this.grid.setxmax(xf);
            this.grid.setymax(1.5);
            this.grid.setxmin(xi);
            this.grid.setymin(-1.5);
            this.grid.setSize(xf - xi, -1);
            this.grid.setInset(0, 0)
            this.grid.height = this.default_track_height;
            this.grid.rescale();
            this.structure = null;
            if (this.name && this.name.startsWith('/')) {
                let lastIndex = this.name.lastIndexOf('/')
                if (lastIndex > 0)
                    this.name = this.name.substring(lastIndex + 1)
            }

        }
        hlbutton() {

        }

        async displayContextSpecificMenuItems(pt) {
            let m = []

            m.push(
                {
                    label: `Load transcript`,
                    click: async (scx, scy) => {

                        let v;
                        let build = 'hg38';
                        let host_ = window['env']['apiUrl']
                        let identifyIdentifierType = (identifier) => {
                            const ensemblRegex = /^ENS[A-Z]+[0-9]+$/;
                            const ncbiRegex = /^[0-9]+$/;
                            if (ensemblRegex.test(identifier)) {
                                return "ID";
                            }
                            if (ncbiRegex.test(identifier)) {
                                return "ID";
                            }
                            return "Symbol";
                        }
                        function extractFirstEnsemblId(inputString) {
                            const pattern = /ENS[GTPE]\d+/;
                            const match = inputString.match(pattern);
                            return match ? match[0] : null;
                        }

                        let export_sequence = {
                            wid: 'card',
                            componentRef: 'bottomPanel',
                            data: {
                                height: '800px',
                                cards: [
                                    [
                                        {
                                            'title': 'ENSEMBL ID, NCBI ID, or Symbol',
                                            'width': '100%',
                                            'component': {
                                                wid: 'input-textarea-editor',
                                                data: {
                                                    'showButton': false,
                                                    'title': 'ID',
                                                    'ionHookFunction': createIonFunction((input_box) => {
                                                        v = input_box;
                                                    })
                                                }
                                            }
                                        },
                                        {
                                            'title': '',
                                            'width': '100%',
                                            'component': {
                                                wid: 'html',
                                                data: `Find transcript from gene symbol...`
                                            }
                                        },
                                        {
                                            'title': '',
                                            'width': '100%',
                                            'component': {
                                                wid: 'input-textfield',
                                                data: {
                                                    'show-button': false,
                                                    'title': 'Find transcript by gene  symbol',
                                                    'text': '',
                                                    'typeahead_url': `${host_}/gene-lookup`,
                                                    'typeahead_fields': ['Ensembl Canonical', 'Gene name', 'Gene Synonym', 'Gene description', 'Transcript stable ID'],
                                                    'optionSelected': createIonFunction((value) => {
                                                        let transcript = extractFirstEnsemblId(value.toString())
                                                        v.updateValue(transcript);
                                                    }),
                                                    'ionHookFunction': createIonFunction((input_box) => {
                                                        build = input_box;
                                                    })
                                                }
                                            }
                                        },
                                        {
                                            'title': '',
                                            'width': '100%',
                                            'component': {
                                                wid: 'mt-button', data: {
                                                    buttons: [
                                                        {
                                                            label: 'Load', ionFunction: createIonFunction(async () => {
                                                                let ct = v.getWidgetValue();
                                                                if (ct.indexOf('.') > 0)
                                                                    ct = ct.substring(0, ct.indexOf('.'))
                                                                if (ct.indexOf('\n') > 0) {
                                                                    let list = ct.split('\n');
                                                                    for (let l of list) {
                                                                        if (l.trim().length > 0) {
                                                                            if (identifyIdentifierType(l) === 'ID')
                                                                                await this.addTranscript(l, null, null, build.value)
                                                                            else {
                                                                                let res = await exec('py/gene/ensembl-transcript.py', l)
                                                                                if (res && res[l.trim()]['canonical_transcript']) {
                                                                                    let idv = res[l.trim()]['canonical_transcript']
                                                                                    await this.addTranscript(idv, null, null, build.value)
                                                                                } else {
                                                                                    pt.setMessage(" Faild to find the canonical transcript for " + l);
                                                                                    hideAllModal();
                                                                                }
                                                                            }
                                                                        }
                                                                    }
                                                                } else {
                                                                    let l = ct.trim();
                                                                    if (identifyIdentifierType(l) === 'ID')
                                                                        await this.addTranscript(l, null, null, build.value)
                                                                    else {
                                                                        let res = await exec('py/gene/ensembl-transcript.py', l)
                                                                        if (res && res[l.trim()]['canonical_transcript']) {
                                                                            let idv = res[l.trim()]['canonical_transcript']
                                                                            await this.addTranscript(idv, null, null, build.value)
                                                                        }
                                                                        else {
                                                                            pt.setMessage(" Faild to find the canonical transcript for " + l);
                                                                            hideAllModal();
                                                                        }
                                                                    }

                                                                    hideAllModal();
                                                                }
                                                            })
                                                        },
                                                        {
                                                            label: 'Cancel', ionFunction: createIonFunction(() => {
                                                                hideAllModal();
                                                            })
                                                        }
                                                    ]
                                                }
                                            }
                                        }
                                    ]]
                            }
                        }
                        showModal(export_sequence)

                    },
                    move: () => {
                    }
                });

            const smenu = new Menu(m, pt.grid.Xwc(pt.grid.xi + pt.grid.width / 2 - 200), pt.grid.Ywc(pt.grid.yi + pt.grid.height / 2 - 20 * m.length / 2), 'rgb(205, 255, 155)', 'navy', 2)
            setTimeout(() => {
                pt.setMenu(smenu)
            }, 200)
        }

        async addTranscript(ensembleId, x, y, source) {
            ensembleId = ensembleId.trim();
            if (ensembleId.startsWith('NM_') || ensembleId.startsWith('NC_')) {
                let mapped = await exec('py/ensembl/ncbi_to_ensembl.py', ensembleId)
                if (mapped && mapped.length == 1) {
                    this.setMessage(" Loading..." + JSON.stringify(mapped))
                    return this.addTranscript(mapped[0], x, y, source)
                }
                return this.addNCBI(ensembleId)
            } else {
                let prefix = null;
                let genomes = ["HG19", "GRCH38"];
                if (source && genomes.includes(source.toUpperCase())) {
                    prefix = `https://rest.ensembl.org`;
                } else {
                    prefix = `https://rest.ensembl.org`;
                }
                if (ensembleId.indexOf('.') > 0) {
                    ensembleId = ensembleId.substring(0, ensembleId.indexOf('.'))
                }
                let js = {}
                try {

                    if (ensembleId.toUpperCase().startsWith("ENST")) {
                        this.setMessage(' Loading... ' + ensembleId)
                        let host_ = window['env']['apiUrl']
                        let try_local = host_ + `/transcript/${ensembleId}`;
                        js = await GETJSON(try_local);
                        let jsm = js[0]
                        for (let jl of js) {
                            if (jl.feature === 'transcript') {
                                jsm = jl
                                break;
                            }
                        }
                        let desc = jsm.attributes.gene_name + ';' + jsm.attributes.transcript_name
                        let geneID = jsm.attributes.ID;
                        let start = parseInt(jsm['start'])
                        let end = parseInt(jsm['end'])

                        let strand = jsm['strand']
                        let chr = jsm['seqname']
                        if (strand === '+' || parseInt(strand) > 0) {
                            strand = 1;
                        } else {
                            strand = -1;
                        }

                        this.strand = strand;
                        this.xmin = start;
                        this.xmax = end;

                        this.transcriptID = ensembleId;
                        // The local /transcript endpoint returns GTF records with no species
                        // field, and this used to fill the gap with the constant 'Human' -- so
                        // a mouse or cyno transcript loaded here was labelled Human. Read it
                        // from the stable id instead, and leave it blank when the id does not
                        // say (a RefSeq accession does not encode the organism).
                        this.species = speciesFromTranscriptId(ensembleId);
                        this.chr = chr;
                        const regex = /\d+/;
                        const match = this.chr.match(regex);
                        if (match) {
                            this.chr = parseInt(match[0], 10);
                        }
                        this.description = desc;
                        this.geneID = geneID
                        let ensembl_sequence = prefix + `/sequence/id/${ensembleId}?content-type=text/plain`;
                        let fasta = await GETXT(ensembl_sequence)
                        fasta = fasta.trim();
                        if (this.strand < 0) {
                            let temp = '';
                            for (let c = fasta.length - 1; c >= 0; c--) {   // >= 0: c > 0 dropped fasta[0], leaving the minus-strand sequence one base short
                                temp += fasta[c]
                            }
                            this.setSequence(temp)
                        } else {
                            this.setSequence(fasta)
                        }
                        let annotations = this.createTrackFromLocal(js);
                        for (let an of annotations) {
                            this.add(an)
                        }
                        this.generateORF();
                        return;
                    } else {
                        js = await GETJSON(prefix + `/lookup/id/${ensembleId}?expand=1;content-type=application/json`);
                    }

                } catch (exception) {
                    js = await GETJSON(prefix + `/lookup/id/${ensembleId}?expand=1;content-type=application/json`);

                }

                if (!js) {
                    console.log(" ensembl " + prefix + `/lookup/id/${ensembleId}?expand=1;content-type=application/json`)
                    js = await GETJSON(prefix + `/lookup/id/${ensembleId}?expand=1;content-type=application/json`);
                }

                if (js) {
                    if (js['object_type'] === 'Gene') {
                        let t = await this.loadEnsembleGene(js, prefix)
                        return t;
                    } else {
                        let species = js['species']
                        let chromosome = js['seq_region_name']
                        let start = +js['start']
                        let end = +js['end']

                        this.grid.xmin = start;
                        this.grid.xmax = end;

                        let strand = js['strand']
                        if (strand === '+' || parseInt(strand) > 0) {
                            strand = 1;
                        } else {
                            strand = -1;
                        }
                        this.strand = strand;
                        let geneID = js['Parent']
                        let desc = js['display_name']
                        this.transcriptID = ensembleId;
                        this.species = species || speciesFromTranscriptId(ensembleId);
                        this.chr = chromosome;
                        this.description = desc;
                        this.geneID = geneID
                        let ensembl_sequence = prefix + `/sequence/id/${ensembleId}?content-type=text/plain`;
                        let fasta = await GETXT(ensembl_sequence)
                        fasta = fasta.trim();
                        if (this.strand < 0) {
                            let temp = '';
                            for (let c = fasta.length - 1; c >= 0; c--) {   // >= 0: c > 0 dropped fasta[0], leaving the minus-strand sequence one base short
                                temp += fasta[c]
                            }
                            this.setSequence(temp)
                        } else {
                            this.setSequence(fasta)
                        }
                        this.buildENSEMBLAnnotations(js);
                    }
                }
            }
        }

        async loadEnsembleGene(obj, prefix) {
            let ajs = obj['Transcript']
            let ensembleId = obj['id']
            let index = 0;
            let startxi = 0;
            let startyi = 0;
            let endx = 220;
            let endy = 1;
            for (let js of ajs) {
                let species = js['species']
                let chromosome = js['seq_region_name']
                let start = +js['start']
                let end = +js['end']
                let strand = js['strand']
                let geneID = js['Parent']
                let transcriptId = js['id']
                let desc = js['display_name']
                if (!desc) {
                    desc = ''
                }

                let biotype = js['biotype']
                let display_name = js['display_name']

                if (biotype == null) {
                    biotype = '';
                }
                if (display_name == null) {
                    display_name = '-';
                }

                this.transcriptID = transcriptId;
                this.species = species || speciesFromTranscriptId(transcriptId);
                this.chr = chromosome;
                this.description = desc.toString();

                this.geneID = geneID
                this.tgraph.xi = 0;
                let ensembl_sequence = prefix + `/sequence/id/${transcriptId}?content-type=text/plain`;
                let fasta = await GETXT(ensembl_sequence)
                fasta = fasta.trim();
                if (this.strand < 0) {
                    let temp = '';
                    for (let c = fasta.length - 1; c >= 0; c--) {   // >= 0: c > 0 dropped fasta[0], leaving the minus-strand sequence one base short
                        temp += fasta[c]
                    }
                    this.setSequence(temp)
                } else {
                    this.setSequence(fasta)
                }
                index++;
                this.buildENSEMBLAnnotations(js);
                return t;
            }

            for (let t of this.track) {
                t.showResizeBar = false;
            }

            setTimeout(() => {
                this.animateTo(startxi, endx, startyi, endy)
                this.setMouseMode('navigate')

            }, 1500)

        }

        buildENSEMBLAnnotations(js) {
            let orig = js['object_type'];
            if (js['object_type'] === 'Transcript' || orig === 'Gene') {

                let exons = js['Exon'];
                if (exons) {
                    for (let exon of exons) {
                        console.log(exon['object_type'])

                        this.add(new Annotation(exon['object_type'], exon['id'], exon['start'], exon['end']))

                    }
                }

                let tr = js['Translation'];
                if (tr) {
                    let strand = this.strand;
                    let start = tr['start'];
                    let cend = tr['end']
                    if (strand > 0) {
                        let annotation = new Annotation('TSS', 'TSS', start, start + 3)
                        this.add(annotation)
                        this.add(new Annotation('Translation', 'Translation', start, cend))
                    }
                    else {
                        let annotation = new Annotation('TSS', 'TSS', cend - 2, cend + 1)
                        this.add(annotation)

                    }
                }
            }
            this.generateORF();
        }

        addNCBI(ncbi, x, y) {

            exec('baja/ncbi/get-transcript.js', ncbi).then(async (js) => {
                if (js) {
                    let start = +js['start']
                    let end = +js['end']
                    let strand = js['strand']
                    let xm = 0.1 * this.grid.width
                    let sequence = js['sequence']
                    sequence = sequence.trim();
                    this.setSequence(sequence)

                }
            })
        }

        getButtonAt(sx, sy, pt) {

            this.grid.rescale();
            const screenHeight = Math.abs(this.getHeight());
            const syGrid = this.grid.yi;

            if ((syGrid + screenHeight) < 0) return null;

            const b = this.buttons;
            if (!b || !b.length) return null;

            let init = (this.grid.xi + this.grid.width - this.buttons.length * bsize);
            if (init < 0) init = 0;

            for (let index = 0; index < b.length; index++) {
                const button = b[index];

                let buttonX = pt.grid.X(init) + index * bsize;
                let buttonY = pt.grid.Y(this.grid.yi - (this.margin.top) + this.grid.height);
                const buttonHeight = button.height;

                if (buttonY < 0 && (buttonY + screenHeight) > 0) {
                    buttonY = 10;
                }

                if (button.name === "close" || button.name === "move" || button.name === "minimize") {
                    const circleRadius = Math.min(bsize, buttonHeight) / 2;
                    const centerX = buttonX + bsize / 2;
                    const centerY = buttonY + buttonHeight / 2;

                    const dx = sx - centerX;
                    const dy = sy - centerY;
                    const inside = (dx * dx + dy * dy) <= (circleRadius * circleRadius);
                    if (inside) {
                        return { button, index };
                    }
                } else {

                    const inside =
                        sx >= buttonX && sx <= (buttonX + bsize) &&
                        sy >= buttonY && sy <= (buttonY + buttonHeight);
                    if (inside) {
                        return { button, index };
                    }
                }
            }

            return null;
        }

        handlePointerDown(evt, pt, canvas) {
            const rect = canvas.getBoundingClientRect();
            const sx = evt.clientX - rect.left;
            const sy = evt.clientY - rect.top;

            const hit = this.getButtonAt(sx, sy, pt);
            if (!hit) return;

            this.highlightbutton = hit.button.name;

            switch (hit.button.name) {
                case "close":

                    break;
                case "move":

                    break;
                case "minimize":

                    break;
                default:

                    if (typeof hit.button.onClick === "function") {
                        hit.button.onClick({ index: hit.index, screen: { x: sx, y: sy } });
                    }
            }
        }

        drawButtons(ctx, pt) {

            this.grid.rescale();
            let screen_height = Math.abs(this.getHeight());
            let screen_width = (this.getWidth());
            let sy = (this.grid.yi);
            if ((sy + screen_height) < 0) {
                return;
            }
            let index = 0;
            let b = this.buttons;
            let init = (this.grid.xi + this.grid.width - this.buttons.length * bsize);
            if (init < 0) {
                init = (0);
            }
            ctx.lineWidth = 1;
            for (let button of b) {

                if (this.highlightbutton && button.name === this.highlightbutton)
                    ctx.fillStyle = button.highlight_color;
                else
                    ctx.fillStyle = button.color;
                let buttonX = pt.grid.X(init) + index * bsize;
                let buttonY = pt.grid.Y(this.grid.yi - (this.margin.top) + this.grid.height);
                let buttonHeight = button.height;

                if (buttonY < 0 && (buttonY + screen_height) > 0) {
                    buttonY = 10;
                }
                ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
                ctx.shadowBlur = 2;
                ctx.shadowOffsetX = 1;
                ctx.shadowOffsetY = 1;
                if (button.name === "close") {
                    let circleRadius = Math.min(bsize, buttonHeight) / 2;
                    let centerX = buttonX + bsize / 2;
                    let centerY = buttonY + buttonHeight / 2;

                    ctx.beginPath();
                    ctx.arc(centerX, centerY, circleRadius, 0, 2 * Math.PI);
                    ctx.fill();
                    ctx.shadowBlur = 10;
                    ctx.shadowOffsetX = 2;
                    ctx.shadowOffsetY = 2;
                    ctx.strokeStyle = 'black';
                    ctx.lineWidth = 1;
                    ctx.stroke();

                    ctx.strokeStyle = 'black';
                    ctx.lineWidth = 2;

                    let padding = 5;
                    let x1 = centerX - circleRadius + padding;
                    let y1 = centerY - circleRadius + padding;
                    let x2 = centerX + circleRadius - padding;
                    let y2 = centerY + circleRadius - padding;

                    ctx.beginPath();
                    ctx.moveTo(x1, y1);
                    ctx.lineTo(x2, y2);
                    ctx.moveTo(x1, y2);
                    ctx.lineTo(x2, y1);
                    ctx.stroke();
                }
                else if (button.name === "move") {

                    let circleRadius = Math.min(bsize, buttonHeight) / 2;
                    let centerX = buttonX + bsize / 2;
                    let centerY = buttonY + buttonHeight / 2;

                    ctx.beginPath();
                    ctx.arc(centerX, centerY, circleRadius, 0, 2 * Math.PI);
                    ctx.fill();

                    ctx.shadowBlur = 4;
                    ctx.shadowOffsetX = 2;
                    ctx.shadowOffsetY = 2;
                    ctx.strokeStyle = 'black';
                    ctx.lineWidth = 1;
                    ctx.stroke();

                    ctx.strokeStyle = 'black';
                    ctx.lineWidth = 1;
                    let arrowLength = circleRadius * 0.8;
                    let arrowHead = 2;

                    ctx.beginPath();
                    ctx.moveTo(centerX, centerY - arrowLength);
                    ctx.lineTo(centerX, centerY - arrowLength + arrowHead);
                    ctx.lineTo(centerX - arrowHead, centerY - arrowLength + arrowHead);
                    ctx.moveTo(centerX, centerY - arrowLength + arrowHead);
                    ctx.lineTo(centerX + arrowHead, centerY - arrowLength + arrowHead);
                    ctx.stroke();

                    ctx.beginPath();
                    ctx.moveTo(centerX, centerY + arrowLength);
                    ctx.lineTo(centerX, centerY + arrowLength - arrowHead);
                    ctx.lineTo(centerX - arrowHead, centerY + arrowLength - arrowHead);
                    ctx.moveTo(centerX, centerY + arrowLength - arrowHead);
                    ctx.lineTo(centerX + arrowHead, centerY + arrowLength - arrowHead);
                    ctx.stroke();

                    ctx.beginPath();
                    ctx.moveTo(centerX - arrowLength, centerY);
                    ctx.lineTo(centerX - arrowLength + arrowHead, centerY);
                    ctx.lineTo(centerX - arrowLength + arrowHead, centerY - arrowHead);
                    ctx.moveTo(centerX - arrowLength + arrowHead, centerY);
                    ctx.lineTo(centerX - arrowLength + arrowHead, centerY + arrowHead);
                    ctx.stroke();

                    ctx.beginPath();
                    ctx.moveTo(centerX + arrowLength, centerY);
                    ctx.lineTo(centerX + arrowLength - arrowHead, centerY);
                    ctx.lineTo(centerX + arrowLength - arrowHead, centerY - arrowHead);
                    ctx.moveTo(centerX + arrowLength - arrowHead, centerY);
                    ctx.lineTo(centerX + arrowLength - arrowHead, centerY + arrowHead);
                    ctx.stroke();

                }

                else if (button.name === "minimize") {
                    let circleRadius = Math.min(bsize, buttonHeight) / 2;
                    let centerX = buttonX + bsize / 2;
                    let centerY = buttonY + buttonHeight / 2;
                    ctx.beginPath();
                    ctx.arc(centerX, centerY, circleRadius, 0, 2 * Math.PI);
                    ctx.fill();
                    ctx.shadowBlur = 4;
                    ctx.shadowOffsetX = 2;
                    ctx.shadowOffsetY = 2;
                    ctx.strokeStyle = 'black';
                    ctx.lineWidth = 1;
                    ctx.stroke();

                    ctx.font = `${circleRadius}px Arial`;
                    ctx.fillStyle = 'black';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText('M', centerX, centerY);

                } else {

                    ctx.fillRect(buttonX, buttonY, bsize, buttonHeight);

                    ctx.shadowBlur = 4;
                    ctx.shadowOffsetX = 2;
                    ctx.shadowOffsetY = 2;
                    ctx.strokeStyle = 'black';
                    ctx.strokeRect(buttonX, buttonY, bsize, buttonHeight);
                    ctx.fillStyle = 'black';
                    ctx.font = '9px Arial';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    let centerX = buttonX + bsize / 2;
                    let centerY = buttonY + buttonHeight / 2;
                    ctx.fillText(button.name, centerX, centerY);
                }

                index++;
            }
        }

        static fromJSONObject(data, {
            gridFactory = defaultGridFactory,
            layerFactory = (l) => ({ ...l }),
            structureFactory = (s) => ({ ...s }),
            plotFactory = (p) => ({ ...p }),
            annotationFactory = (a) => ({ ...a }),
            trackRefFactory = (r) => ({ ...r })
        } = {}) {
            if (typeof data === "string") {
                try { data = JSON.parse(data); } catch (e) { throw new Error("Invalid JSON string for Track.fromJSONObject"); }
            }
            if (!data || typeof data !== "object") {
                throw new Error("Track.fromJSONObject expected a JSON object or string");
            }

            const t = new this();

            const copyIfDefined = (k) => { if (k in data) t[k] = data[k]; };

            [
                "id", "name", "geneID", "track_type", "createdBy", "createdDate",
                "xi", "xf", "y", "strand", "color",
                "markstart", "markend", "highlightstart", "highlightend",
                "description", "genomicsCoord", "showName", "targetPhase", "targetVariant",
                "hideTrackCoords", "showResizeBar", "showTrackRefMap",
                "chr", "species", "showSnpIndels", "showLayers", "showOfftargets", "showOligoMap", "showArc",
                "transcriptID", "theme",
                "showExonNumbers", "showGenomicCoords", "showCdnaCoords", "compoundDensity",
                "showDomains", "showTssStop",
                "highlightIndex", "default_track_height", "showAnnotaions"
            ].forEach(copyIfDefined);

            if ("sequence" in data) t.sequence = data.sequence;
            if ("orfhash" in data) t.orfhash = data.orfhash;
            if ("orf" in data) t.orf = deepClone(data.orf);

            if (data.grid) {
                t.grid = gridFactory(data.grid, t);
            }

            if (data.trackRef) {

                t.trackRef = {};
            }

            if (t.trackRef && typeof t.trackRef === "object") {
                t.trackRef.track = t;
            }

            t.annotations = Array.isArray(data.annotations)
                ? data.annotations.map((a) => annotationFactory(a, t))
                : [];

            t.oligos = Array.isArray(data.oligos)
                ? data.oligos.map((o) => deepClone(o))
                : [];

            t.snpindels = Array.isArray(data.snpindels)
                ? (function () {
                    const seen = {}; const out = [];
                    for (const raw of data.snpindels) {
                        const c = deepClone(raw);
                        const ref = (c.ref != null ? c.ref : c.reference);
                        const alt = (c.alt != null ? c.alt : c.alternate);
                        const k = [c.xi, c.xf, ref, alt, c.type].join('|');
                        if (seen[k]) continue; seen[k] = true; out.push(c);
                    }
                    return out;
                })()
                : [];

            t.plots = Array.isArray(data.plots)
                ? data.plots.map((p) => plotFactory(p, t))
                : [];

            t.structures = Array.isArray(data.structures)
                ? data.structures.map((s) => {
                    const st = structureFactory(s, t);

                    if (st && s.grid && !st.grid) st.grid = gridFactory(s.grid, t);
                    return st;
                })
                : [];

            t.track_layers = Array.isArray(data.track_layers)
                ? data.track_layers.map((l) => layerFactory(l, t))
                : [];

            return t;
        }

        static fromJSONString(jsonStr, opts) {
            return this.fromJSONObject(jsonStr, opts);
        }

        toJSON(options = {}) {
            const {
                includeSequence = true,
                includeORF = true,
                includeGrid = true,
                includeTrackRef = true,
                includeLayers = true,
                includeStructures = true,
                includePlots = true,
                includeSnpIndels = true,
                includeOligos = true,
                includeAnnotations = true
            } = options;

            const isPrimitive = (v) =>
                v === null || (typeof v !== "object" && typeof v !== "function");

            const sanitize = (value, depth = 0) => {
                if (isPrimitive(value)) return value;

                if (Array.isArray(value)) {
                    return value.map(v => sanitize(v, depth + 1));
                }

                const out = {};
                for (const k of Object.keys(value)) {
                    const v = value[k];

                    if (typeof v === "function" || typeof v === "undefined") continue;

                    if (k === "track" || k === "graph" || k === "ctx" || k === "canvas") continue;
                    out[k] = sanitize(v, depth + 1);
                }
                return out;
            };

            const base = {
                id: this.id,
                name: this.name,
                geneID: this.geneID,
                track_type: this.track_type,
                createdBy: this.createdBy,
                createdDate: this.createdDate,

                xi: this.xi,
                xf: this.xf,
                y: this.y,
                strand: this.strand,
                color: this.color,

                markstart: this.markstart,
                markend: this.markend,
                highlightstart: this.highlightstart,
                highlightend: this.highlightend,

                description: this.description,
                genomicsCoord: this.genomicsCoord,
                showName: this.showName,
                targetPhase: this.targetPhase,
                targetVariant: this.targetVariant,
                hideTrackCoords: this.hideTrackCoords,
                showResizeBar: this.showResizeBar,
                showTrackRefMap: this.showTrackRefMap,

                chr: this.chr,
                species: this.species,
                showSnpIndels: this.showSnpIndels,
                showLayers: this.showLayers,
                showOfftargets: this.showOfftargets,
                showOligoMap: this.showOligoMap,
                showArc: this.showArc,

                transcriptID: this.transcriptID,
                // Themes are presentation, but they are a CHOICE the user made, so they travel
                // with the track through the same JSON route as everything else here.
                theme: this.theme,
                showExonNumbers: this.showExonNumbers,
                showGenomicCoords: this.showGenomicCoords,
                showCdnaCoords: this.showCdnaCoords,
                compoundDensity: this.compoundDensity,
                showDomains: this.showDomains,
                showTssStop: this.showTssStop,
                highlightIndex: this.highlightIndex,
                default_track_height: this.default_track_height,
                showAnnotaions: this.showAnnotaions
            };

            if (includeSequence) {
                base.sequence = this.sequence;
            }

            if (includeORF) {

                base.orf = sanitize(this.orf);
                base.orfhash = this.orfhash;
            }

            if (includeGrid && this.grid) {

                const g = this.grid;
                base.grid = this.grid.toJSON()
            }

            if (includeAnnotations && Array.isArray(this.annotations)) {

                base.annotations = this.annotations.map(a => ({
                    type: a.type,
                    name: a.name,
                    xi: Math.floor(a.xi),
                    xf: Math.floor(a.xf),
                    strand: a.strand,
                    gxi: typeof a.gxi !== "undefined" ? Math.floor(a.gxi) : undefined,
                    gxf: typeof a.gxf !== "undefined" ? Math.floor(a.gxf) : undefined,

                    ...sanitize(a.annotations)
                }));
            }

            if (includeOligos && Array.isArray(this.oligos)) {
                base.oligos = this.oligos.map(o => sanitize(o));
            }

            if (includeSnpIndels && Array.isArray(this.snpindels)) {
                base.snpindels = this.snpindels.map(s => sanitize(s));
            }

            if (includePlots && Array.isArray(this.plots)) {
                base.plots = this.plots.map(p => sanitize(p));
            }

            if (includeStructures && Array.isArray(this.structures)) {

                base.structures = this.structures.map(s => ({
                    name: s.name,
                    xi: s.xi,
                    xf: s.xf,
                    strand: s.strand,
                    sequence: s.sequence,
                    grid: s.grid ? {
                        xi: s.grid.xi,
                        yi: s.grid.yi,
                        width: s.grid.width,
                        height: s.grid.height
                    } : undefined,

                    extra: sanitize(s.extra)
                }));
            }

            if (includeLayers && Array.isArray(this.track_layers)) {

                base.track_layers = this.track_layers.map(l => {
                    const safe = sanitize(l);

                    delete safe.track;
                    return safe;
                });
            }

            if (includeTrackRef && this.trackRef) {

                const tr = this.trackRef;
                base.trackRef = {

                    map: Array.isArray(tr.map) ? [...tr.map] : undefined,
                    genomeMap: Array.isArray(tr.genomeMap) ? [...tr.genomeMap] : undefined,

                    start: typeof tr.start !== "undefined" ? tr.start : undefined,
                    end: typeof tr.end !== "undefined" ? tr.end : undefined
                };
            }

            return base;
        }

        toJSONString(options = {}, spacing = 2) {
            return JSON.stringify(this.toJSONObject(options), null, spacing);
        }

        getY(ygraph) {
            console.log('debubg');
            let ycoord = -1 * ((this.grid.Ywc(this.grid.height - ygraph)));
            return ycoord;

        }

        isSelected() {
            return this.showResizeBar;
        }

        getLastPointDate() {
            return null;
        }
        getFirstPointDate() {
            return null;
        }

        calculatePSIForAllExons(polygons) {
            let exons = this.getExonsBetweenTranslationOrTSSAndSTOP();
            if (!exons || exons.length <= 0) {
                return null;
            }
            let psiPolygon = [];

            let transcriptStart = exons[0].xi;
            let transcriptEnd = exons[exons.length - 1].xf;

            let exonindex = 1
            for (let exon of exons) {
                let exonStart = exon.xi;
                let exonEnd = exon.xf;

                let inclusionTotal = 0;
                let exclusionTotal = 0;

                for (let polygon of polygons) {
                    let position = polygon.x;
                    let coverage = polygon.y;

                    if (position >= exonStart && position <= exonEnd) {
                        inclusionTotal += coverage;
                    }

                    else if (position < transcriptStart || position > transcriptEnd) {
                        exclusionTotal += coverage;
                    }
                }

                let totalCoverage = inclusionTotal + exclusionTotal;
                let psi = totalCoverage === 0 ? null : (inclusionTotal / totalCoverage);

                psiPolygon.push({
                    xi: exonStart,
                    xf: exonEnd,
                    psi: psi,
                    index: exonindex
                });
                exonindex++;
            }
            return psiPolygon;
        }
        async cutTrack() {

            let xstart = this.markstart;
            let xend = this.markend;
            if (xend < xstart) {
                return;
            }

            let subTrackLeft = new Track(this.name + "_l", this.xi, xstart - 1, this.y, this.strand);
            let subTrackRight = new Track(this.name + "_r", xend + 1, this.xf, this.y, this.strand);

            const filterSubObjects = (subTrack, start, end) => {
                subTrack.annotations = this.annotations.filter(o => o.xi >= start && o.xf <= end);
                subTrack.oligos = this.oligos.filter(o => o.xi >= start && o.xf <= end);
                subTrack.snpindels = this.snpindels.filter(o => o.xi >= start && o.xf <= end);
                subTrack.structures = this.structures.filter(o => o.xi >= start && o.xf <= end);
                subTrack.track_layers = this.track_layers.filter(o => o.xi >= start && o.xf <= end);
            };
            filterSubObjects(subTrackLeft, this.xi, xstart - 1);
            filterSubObjects(subTrackRight, xend + 1, this.xf);

            subTrackRight.grid.xi = subTrackLeft.grid.xi + subTrackLeft.grid.width;

            return [subTrackLeft, subTrackRight]
        }

        cutSequence__(xi, xf) {
            if (xf < this.xf && xi > this.xi) {
                let fsequence = this.sequence.substring(this.grid.X(xi), this.grid.X(xf));
                let lsequence = this.sequence.substring(this.grid.X(xf) + 1);
                this.sequence = fsequence + lsequence;

                let diff = xf - xi;
                this.xf -= diff;
                this.grid.setxmax(this.xf);
                this.grid.setSize(this.xf - this.xi, -1);
                this.grid.rescale();

                const removeWithinRange = (arr) => {
                    console.log(' -=== ')
                    return arr.filter((o) => {

                        console.log(' --> ' + o.xi)

                        o.xi <= xi || o.xf >= xf
                    });
                };

                this.oligos = removeWithinRange(this.oligos).map(o => {
                    if (o.xi > xf) {
                        o.xi -= diff;
                        o.xf -= diff;
                    } else if (o.xf > xf) {
                        o.xf -= diff;
                        if (o.xf < o.xi) {
                            o.xf = o.xi;
                        }
                    }
                    return o;
                });

                this.annotations = removeWithinRange(this.annotations).map(o => {
                    if (o.xi > xf) {
                        o.xi -= diff;
                        o.xf -= diff;
                    } else if (o.xf > xf) {
                        o.xf -= diff;
                        if (o.xf < o.xi) {
                            o.xf = o.xi;
                        }
                    }
                    return o;
                });

                this.snpindels = removeWithinRange(this.snpindels).map(o => {
                    if (o.xi > xf) {
                        o.xi -= diff;
                        o.xf -= diff;
                    } else if (o.xf > xf) {
                        o.xf -= diff;
                        if (o.xf < o.xi) {
                            o.xf = o.xi;
                        }
                    }
                    return o;
                });

                if (this.structures.length > 0) {

                    this.structures = removeWithinRange(this.structures).map(o => {
                        if (o.xi > xf) {
                            o.xi -= diff;
                            o.xf -= diff;
                        } else if (o.xf > xf) {
                            o.xf -= diff;
                            if (o.xf < o.xi) {
                                o.xf = o.xi;
                            }
                        }
                        return o;
                    });
                }

                if (this.track_layers && this.track_layers.length > 0) {
                    let ntra = [];
                    for (let tr of this.track_layers) {
                        let tls = tr.copyWithinRange(tr.grid.xi, xi);
                        let tls2 = tr.copyWithinRange(xf + 1, tr.grid.xf);
                        ntra.push(tls);
                        ntra.push(tls2);
                    }
                    this.track_layers = ntra.filter(layer => layer);
                }
            }
        }

        setWidth(w) {
            this.grid.width = w;
        }
        setHeight(h) {
            this.grid.height = h;
        }

        cutSequence(xi, xf) {

            xi = Math.floor(xi)
            xf = Math.floor(xf)

            if (xf < this.xf && xi > this.xi) {
                let cutoutsequence = this.sequence.substring(Math.floor(this.grid.X(xi)), Math.floor(this.grid.X(xf)));
                let fsequence = this.sequence.substring(0, Math.floor(this.grid.X(xf)));
                let lsequence = this.sequence.substring(Math.floor(this.grid.X(xf)) + 1);
                this.sequence = fsequence + lsequence;

                let diff = xf - xi;
                this.xf -= diff;
                this.grid.setxmax(this.xf);
                this.grid.setSize(this.xf - this.xi, this.grid.height);
                this.grid.rescale();
                for (let o of this.oligos) {
                    if (o.xi > xf) {
                        o.xi -= diff;
                        o.xf -= diff;
                    } else if (o.xf > xf) {
                        o.xf -= diff;
                        if (o.xf < o.xi) {
                            o.xf = o.xi;
                        }
                    }
                }
                for (let o of this.annotations) {
                    if (o.xi > xf) {
                        o.xi -= diff;
                        o.xf -= diff;
                    } else if (o.xf > xf) {
                        o.xf -= diff;
                        if (o.xf < o.xi) {
                            o.xf = o.xi;
                        }
                    }
                }
                for (let o of this.snpindels) {
                    if (o.xi > xf) {
                        o.xi -= diff;
                        o.xf -= diff;
                    } else if (o.xf > xf) {
                        o.xf -= diff;
                        if (o.xf < o.xi) {
                            o.xf = o.xi;
                        }
                    }
                }
                if (this.structures.length > 0) {
                }

                if (this.track_layers && this.track_layers.length > 0) {

                    let ntra = []
                    for (let tr of this.track_layers) {

                        let tls = tr.copyWithinRange(tr.grid.xi, xi)
                        let tls2 = tr.copyWithinRange(xf + 1, tr.grid.xf)

                        ntra.push(tls)
                        ntra.push(tls2)
                    }
                    this.track_layers = []

                    this.track_layers.push(...ntra)

                }

                if (this.orf) {
                    this.generateORF();
                }
            }
        }

        getORFPeptide() {
            let aa = '';
            for (let oor of this.orf.cdsi) {
                for (let oor of this.orf.cdsi) {
                    aa += oor.aa
                }

            }
            return aa;
        }

        setTrackCoordinates(start, end) {
            if (end < 0) {
                this.grid.height = this.default_track_height;
                this.grid.xi = start;
                this.grid.rescale();

            } else {
                this.grid.height = this.default_track_height;
                this.grid.xi = start;
                this.grid.width = end - start;
                this.grid.rescale();
            }
        }

        // A LAYER THAT HAS JUST ARRIVED IS SHOWN, not left for the user to find. Everything
        // that puts a layer on a track comes through here -- every dialog's OK, every model
        // on the shelf, every prompt -- so this is the one place that can say "the thing you
        // just asked for is this one": the other layers go grey and the new one glows for a
        // few seconds. Both wear off, and neither changes any data.
        //
        // quiet: true for a layer that is not news. The child-track mirror below rebuilds its
        // parent's layers on EVERY redraw, and presenting those would mean a canvas that
        // never stops flashing.
        addLayer(t, opts) {
            this.track_layers.push(t)
            if (!(opts && opts.quiet)) {
                try {
                    const g = (typeof graph !== 'undefined') ? graph : null;
                    if (g) {
                        const p = exec('baja/bio/layers/present-new-layer.js', g, this, t);
                        if (p && p.catch) p.catch(() => { });
                    }
                } catch (e) { }
            }
        }

        getIntrons(offset) {
            if (!offset) {
                offset = 0;
            }
            let sorted_annotations = this.annotations;
            if (this.strand > 0) {
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            }
            else {
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });
            }
            let exons = []
            for (let a of sorted_annotations) {
                if (a.type === 'Exon') {
                    exons.push(a)
                }
            }
            let index = 1;
            let introns = []
            let prev = null;
            let smatch = []
            for (let s of exons) {
                if (prev) {
                    let ai = prev.xf - offset;
                    let af = s.xi + offset;
                    if (this.strand < 0) {
                        ai = s.xf - offset;
                        af = prev.xi + offset;
                    }
                    let seq = this.getSequenceRange(ai, af);
                    introns.push({
                        index: index++,
                        xi: ai,
                        xf: af,
                        seq: seq
                    })
                    prev = s;

                } else {
                    prev = s;
                }
            }
            return introns;
        }

        highlightIntron(x) {
            this.markstart = -1;
            this.markend = -1;
            let pex = null;
            let sorted_annotations = this.annotations;
            sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            for (let a of sorted_annotations) {
                if (a.type === 'Exon') {
                    if (!pex) {
                        pex = a;
                    } else {
                        if (pex.xf < x && a.xi > x) {
                            this.markstart = pex.xf;
                            this.markend = a.xi;

                        }
                    }
                    pex = a;
                }
            }
        }

        highlightAnnotation(x) {
            this.markstart = -1;
            this.markend = -1;
            let sorted_annotations = this.annotations;
            sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            for (let a of sorted_annotations) {
                if (a.xi < x && a.xf > x) {
                    this.markstart = a.xi;
                    this.markend = a.xf;
                }
            }
        }

        getSequences(annotation) {
            let seq = ''
            let sorted_annotations = this.annotations;
            sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            let seqindex = [];
            let sindex = 0;

            for (let a of sorted_annotations) {
                if (a.type === annotation) {
                    let tt = this.sequence.substring(Math.floor(a.xi - this.xi), Math.floor(a.xf - this.xi) + 1);
                    seq += tt;
                }
            }
            return seq;
        }

        findSTOPCodonIndex() {
            let seq = ''
            let sorted_annotations = this.annotations;
            let startIndex = -1;
            let endIndex = -1;

            if (this.strand > 0)
                sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            else
                sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });

            for (let an of sorted_annotations) {
                if (an.type.toLowerCase() === 'translation') {
                    startIndex = an.xi;
                    endIndex = an.xf;
                }
            }
            for (let an of sorted_annotations) {
                if (an.type.toLowerCase() === 'translation' || an.type.toLowerCase() === 'transcription') {
                    startIndex = an.xi;
                    endIndex = an.xf;
                }
            }
            if (startIndex < 0) {
                for (let an of sorted_annotations) {
                    if (an.type.toLowerCase() === 'tss') {
                        startIndex = an.xi;
                    }
                }
            }

            if (endIndex < 0) {
                for (let an of sorted_annotations) {
                    if (an.type.toLowerCase() === 'stop') {
                        endIndex = an.xf;
                    }
                }
            }

            let seqindex = [];
            let cdsIndex = []
            let sindex = 0;
            // 0-BASED, like every other builder of cdsi, because the amino-acid row draws
            // `codon_index + 1` and three protein profiles use codon_index as a dense array
            // index. This branch alone used to start at 1, so on a PLUS-STRAND gene every
            // residue was labelled one too high: MAPK8IP3's Arg578 drew under 579. The
            // minus-strand branch below has always started at 0, which is why the two
            // disagreed and why this survived -- half the genes in the viewer were right.
            let codon_i = 0;
            let codon_ii = 0;
            let base_i = 1;
            let codon_value = ''
            let cds_i = false;

            if (this.strand > 0) {
                sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
                for (let a of sorted_annotations) {
                    if (a.type === "Exon") {
                        let ai = a.xi;
                        let af = a.xf;
                        if (startIndex >= a.xi && startIndex < a.xf) {
                            ai = startIndex;
                            cds_i = true;
                        }
                        if (endIndex >= a.xi && endIndex < a.xf) {
                            af = endIndex;
                            let tt = this.sequence.substring(Math.floor(ai - this.xi),
                                Math.floor(af - this.xi) + 1);
                            for (let gene_index = 0; gene_index < tt.length; gene_index++) {
                                codon_value += tt[gene_index]
                                let datav = {
                                    'codon_index': codon_i,
                                    'ci': codon_ii,
                                    'index': gene_index + ai,
                                    'codon': codon_value
                                }
                                cdsIndex.push(datav)
                                codon_ii++;
                                if (base_i % 3 === 0) {
                                    for (let ci of cdsIndex) {
                                        if (ci.codon_index === codon_i) {
                                            ci.codon = codon_value
                                        }
                                    }
                                    codon_ii = 0;
                                    codon_i++;
                                    codon_value = ''
                                }
                                base_i++;
                            }
                            seq += tt;
                            cds_i = false
                        }
                        if (cds_i) {
                            let tt = this.sequence.substring(Math.floor(ai - this.xi), Math.floor(af - this.xi) + 1);
                            for (let gene_index = 0; gene_index < tt.length; gene_index++) {

                                codon_value += tt[gene_index]
                                cdsIndex.push({
                                    'codon_index': codon_i,
                                    'ci': codon_ii,
                                    'index': gene_index + ai,
                                    'codon': codon_value
                                })

                                codon_ii++;
                                if (base_i % 3 === 0) {
                                    for (let ci of cdsIndex) {
                                        if (ci.codon_index === codon_i) {
                                            ci.codon = codon_value
                                        }
                                    }
                                    codon_i++;
                                    codon_ii = 0;
                                    codon_value = ''
                                }
                                base_i++;
                            }
                            seq += tt;
                        }
                    }
                }
                for (let o of cdsIndex) {
                    let aa = codon((o.codon))
                    if (aa == 'STOP') {
                        return o;
                    }
                    o.aa = aa;
                }
                this.orf = { 'sequence': seq, 'cdsi': cdsIndex };
                this.orfhash = compressJson(this.orf);

            } else {
                sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });
                for (let a of sorted_annotations) {
                    if (a.type === "Exon") {
                        let ai = a.xi;
                        let af = a.xf;

                        if (startIndex >= a.xi && startIndex < a.xf) {
                            af = startIndex - 1;
                            cds_i = true;
                        }
                        if (endIndex >= a.xi && endIndex < a.xf) {
                            ai = endIndex;
                            let tt = this.sequence.substring(Math.floor(ai - this.xi), Math.floor(af - this.xi) + 1);
                            for (let gene_index = tt.length - 1; gene_index >= 0; gene_index--) {
                                codon_value += tt[gene_index]
                                cdsIndex.push({
                                    'codon_index': codon_i,
                                    'ci': codon_ii,
                                    'index': gene_index + ai,
                                    'codon': codon_value
                                })
                                codon_ii++;
                                if (base_i % 3 === 0) {
                                    for (let ci of cdsIndex) {
                                        if (ci.codon_index === codon_i) {
                                            ci.codon = codon_value
                                        }
                                    }
                                    codon_ii = 0;
                                    codon_i++;
                                    codon_value = ''
                                }
                                base_i++;
                            }
                            seq += tt;
                            cds_i = false
                        }
                        if (cds_i) {
                            let tt = this.sequence.substring(Math.floor(ai - this.xi), Math.floor(af - this.xi) + 1);
                            for (let gene_index = tt.length - 1; gene_index >= 0; gene_index--) {

                                codon_value += tt[gene_index]
                                cdsIndex.push({
                                    'codon_index': codon_i,
                                    'ci': codon_ii,
                                    'index': gene_index + ai,
                                    'codon': codon_value
                                })

                                codon_ii++;
                                if (base_i % 3 === 0) {
                                    for (let ci of cdsIndex) {
                                        if (ci.codon_index === codon_i) {
                                            ci.codon = codon_value
                                            let aa = codon(codon_value);
                                            if (aa === 'STOP') {
                                                this.add(new Annotation('STOP', 'STOP', ci.index, ci.index + 3))
                                                this.removeAnnotationByType('translation')
                                                this.add(new Annotation('Translation', 'Translation', startIndex, ci.index + 3))

                                                cds_i = false;
                                            }
                                        }
                                    }
                                    codon_i++;
                                    codon_ii = 0;
                                    codon_value = ''
                                }
                                base_i++;
                            }
                            seq += tt;
                        }
                    }
                }
                for (let o of cdsIndex) {
                    let aa = codon((o.codon))
                    if (aa == 'STOP') {
                        return o;
                    }
                    o.aa = aa;
                }
                this.orf = { 'sequence': seq, 'cdsi': cdsIndex };
                this.orfhash = compressJson(this.orf);

            }
        }

        generateORF() {
            this.removeAnnotationByType('STOP')
            this.orf = null;
            let seq = ''

            this.removeAnnotationByType('translation')

            let sorted_annotations = this.annotations;
            if (this.strand >= 0)
                sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            else
                sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });

            let startIndex = -1;
            let endIndex = -1;
            for (let an of sorted_annotations) {
                if (an.type.toLowerCase() === 'translation') {
                    startIndex = an.xi;
                    endIndex = an.xf;
                }
            }

            if (startIndex > 0 && endIndex < 0) {
                let endI = this.findSTOPCodonIndex();
                endIndex = endI.index;
                this.add(new Annotation('TSS', 'TSS', startIndex, startIndex + 2))
                this.add(new Annotation('STOP', 'STOP', endIndex, endIndex + 2))
                this.add(new Annotation('Translation', 'Translation', startIndex, endIndex))

            } else
                if (startIndex < 0 && endIndex < 0) {
                    this.removeAnnotationByType('translation')
                    for (let an of sorted_annotations) {
                        if (this.strand < 0) {
                            if (an.type.toLowerCase() === 'tss') {
                                startIndex = an.xf;
                            } else if (an.type.toLowerCase() === 'stop') {
                                endIndex = an.xi;
                            }
                        } else {
                            if (an.type.toLowerCase() === 'tss') {
                                startIndex = an.xi;
                            } else if (an.type.toLowerCase() === 'stop') {
                                endIndex = an.xf;
                            }
                        }
                    }
                    this.add(new Annotation('Translation', 'Translation', startIndex, endIndex))
                }

            let cdsIndex = []
            let codon_i = 0;
            let codon_ii = 0;
            let base_i = 1;
            let codon_value = ''
            let cds_i = false;
            if (this.strand >= 0) {
                sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
                for (let a of sorted_annotations) {
                    if (a.type === "Exon") {
                        let ai = a.xi;
                        let af = a.xf;

                        if (startIndex >= a.xi && startIndex < a.xf) {
                            ai = startIndex;
                            cds_i = true;
                        }
                        if (endIndex >= a.xi && endIndex < a.xf) {
                            af = endIndex;
                            let tt = this.sequence.substring(Math.floor(ai - this.xi),
                                Math.floor(af - this.xi) + 1);

                            for (let gene_index = 0; gene_index < tt.length; gene_index++) {
                                codon_value += tt[gene_index]
                                cdsIndex.push({
                                    'codon_index': codon_i,
                                    'ci': codon_ii,
                                    'index': gene_index + ai,
                                    'codon': codon_value
                                })
                                codon_ii++;
                                if (base_i % 3 === 0) {
                                    for (let ci of cdsIndex) {
                                        if (ci.codon_index === codon_i) {
                                            ci.codon = codon_value
                                        }
                                    }
                                    codon_ii = 0;
                                    codon_i++;
                                    codon_value = ''
                                }
                                base_i++;
                            }
                            seq += tt;
                            cds_i = false
                        }
                        if (cds_i) {
                            let tt = this.sequence.substring(Math.floor(ai - this.xi), Math.floor(af - this.xi) + 1);
                            let stop = false;
                            for (let gene_index = 0; gene_index < (tt.length); gene_index++) {
                                codon_value += tt[gene_index]
                                cdsIndex.push({
                                    'codon_index': codon_i,
                                    'ci': codon_ii,
                                    'index': gene_index + ai,
                                    'codon': codon_value
                                })
                                codon_ii++;
                                if (base_i % 3 === 0) {
                                    for (let ci of cdsIndex) {
                                        if (ci.codon_index === codon_i) {
                                            ci.codon = codon_value
                                            let aa = codon(codon_value);
                                            if (aa.toLowerCase() === 'stop') {
                                                this.add(new Annotation('STOP', 'STOP', ci.index, ci.index + 3))
                                                this.removeAnnotationByType('translation')
                                                this.add(new Annotation('Translation', 'Translation', startIndex, ci.index + 3))
                                                cds_i = false;
                                                gene_index = tt.length;

                                            }
                                        }
                                    }
                                    codon_i++;
                                    codon_ii = 0;
                                    codon_value = ''
                                }
                                base_i++;
                            }
                            seq += tt;
                        }
                    }
                }
                for (let o of cdsIndex) {
                    let aa = codon((o.codon))
                    o.aa = aa;
                }
                this.orf = { 'sequence': seq, 'cdsi': cdsIndex };
                this.orfhash = compressJson(JSON.stringify(this.orf));

            } else {

                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });
                for (let a of sorted_annotations) {
                    if (a.type === "Exon") {
                        let ai = a.xi;
                        let af = a.xf;
                        if (startIndex > a.xi && startIndex <= a.xf) {
                            af = startIndex - 1;
                            cds_i = true;
                        }
                        if (endIndex > a.xi && endIndex <= a.xf) {
                            ai = endIndex;
                            let tt = this.sequence.substring(Math.floor(ai - this.xi), Math.floor(af - this.xi) + 1);
                            for (let gene_index = tt.length - 1; gene_index >= 0; gene_index--) {
                                codon_value += tt[gene_index]

                                cdsIndex.push({
                                    'codon_index': codon_i,
                                    'ci': codon_ii,
                                    'index': gene_index + ai,
                                    'codon': codon_value
                                })
                                codon_ii++;
                                if (base_i % 3 === 0) {
                                    for (let ci of cdsIndex) {
                                        if (ci.codon_index === codon_i) {
                                            ci.codon = codon_value
                                            if (aa.toLowerCase() === 'stop') {
                                                this.add(new Annotation('STOP', 'STOP', ci.index, ci.index + 3))
                                                this.removeAnnotationByType('translation')
                                                this.add(new Annotation('Translation', 'Translation', startIndex, ci.index + 3))
                                                endIndex = ci.index + 3;
                                                gene_index = -1;
                                                cds_i = false;
                                            }

                                        }
                                    }
                                    codon_ii = 0;
                                    codon_i++;
                                    codon_value = ''
                                }
                                base_i++;
                            }
                            seq += tt;
                            cds_i = false
                        }
                        if (cds_i) {
                            let tt = this.sequence.substring(Math.floor(ai - this.xi), Math.floor(af - this.xi) + 1);
                            let stop = false;

                            for (let gene_index = tt.length - 1; gene_index >= 0; gene_index--) {

                                codon_value += tt[gene_index]
                                cdsIndex.push({
                                    'codon_index': codon_i,
                                    'ci': codon_ii,
                                    'index': gene_index + ai,
                                    'codon': codon_value
                                })

                                codon_ii++;
                                if (base_i % 3 === 0) {
                                    for (let ci of cdsIndex) {
                                        if (ci.codon_index === codon_i) {
                                            ci.codon = codon_value

                                            let aa = codon(codon_value);
                                            if (aa.toLowerCase() === 'stop') {
                                                this.add(new Annotation('STOP', 'STOP', ci.index, ci.index + 3))
                                                this.removeAnnotationByType('translation')
                                                this.add(new Annotation('Translation', 'Translation', startIndex, ci.index + 3))
                                                endIndex = ci.index + 3;
                                                gene_index = -1;
                                                cds_i = false;
                                            }
                                        }
                                    }
                                    codon_i++;
                                    codon_ii = 0;
                                    codon_value = ''
                                }
                                base_i++;
                            }
                            seq += tt;
                        }
                    }
                }
                for (let o of cdsIndex) {
                    let aa = codon((o.codon))
                    o.aa = aa;
                }
                this.orf = { 'sequence': seq, 'cdsi': cdsIndex };
                this.orfhash = compressJson(JSON.stringify(this.orf));

            }

            let expell = []
            for (let a of this.annotations) {
                if (a.type.toLowerCase() === 'stop') {
                    let afound = false;
                    let exons = this.getExons();

                    for (let e of exons) {
                        if (e.xi <= a.xi && e.xf > a.xf) {
                            afound = true;
                        }
                    }
                    if (!afound) {
                        expell.push(a)
                    }
                }
            }
            let isEqual = (obj1, obj2) => {
                return JSON.stringify(obj1) === JSON.stringify(obj2);
            }
            this.annotations = this.annotations.filter(obj => !expell.find(toRemove => isEqual(obj, toRemove)));

            return this.orf;
        }

        getTranslation() {
            for (let a of this.annotations) {
                if (a.type === 'Translation') {
                    return a;
                }
            }
            return null;
        }


        // THE SELECTED SEQUENCE, as one answer every caller can share.
        //
        // markstart/markend are written by several different places, and not all of them in the
        // same space: some set world coordinates, some set an offset from the track origin. On a
        // spliced track xi is 0 and the two are identical, which is why a call site could be wrong
        // for years and look right. Normalised here, once, so no caller has to guess:
        //
        //   selectedRange()     absolute world coords {start, end}, or null when nothing is picked
        //   selectedOffset()    the same start as an index into this.sequence (start - xi)
        //   selectedSequence()  the bases inside it
        //
        // A mark already inside [xi, xf] is taken as absolute; one outside it is read as an offset
        // and xi is added. That is right in both conventions instead of right in one of them.
        // Where the deselect (X) button sits, given the two arrow heads' SCREEN tips and the
        // line they sit on. Returns {x, y, r} or null when there is no sensible place for it.
        //
        // ONE function, called by both the drawing (below, in draw()) and gene.js's
        // __hitSelectionClear(). It was two shared constants, and that was not enough: the
        // rule for WHERE the button goes has to be identical on both sides, not just the
        // radius, or the hit box ends up somewhere the disc is not.
        //
        // Each head extends ~15px INWARD from its tip, so a selection needs 2*15 + the disc
        // before the button fits between them. Narrower than that it is dropped BELOW the
        // line rather than not drawn at all -- which is what the first cut did, and it meant
        // the button was missing on exactly the short selections (a 20mer at normal zoom)
        // where it is most wanted.
        // The one-shot magenta landing ring a compound paints when it is added
        // (Oligo.landingBurst / SIRNA.landingBurst set __burstT0, __burstColor, __burstMs).
        // Each class paints this inside its own draw(), which the track stops calling once
        // the view is zoomed out -- precisely the zoom the ring exists for. Painted from the
        // track so every modality gets it at every zoom. Center comes from the caller, which
        // has already mapped the compound to the screen.
        // WHY A COMPOUND IS RED, OUT WHERE draw() NO LONGER RUNS.
        //
        // Past 0.3 px/base the track paints compounds itself and Oligo.draw -- which owns
        // every label -- is skipped entirely. That is exactly the zoom at which the whole
        // design is on screen and the reader is scanning for the bad ones, and it was the
        // one zoom where a red compound said nothing about why it was red.
        //
        // Labels are laid out rather than simply drawn. A compound is a pixel or two wide
        // here, so twenty flagged ones inside one label's width would stack into an
        // unreadable smear that also hides the track. So:
        //
        //   worst first    -- ranked by score, so the one label that fits is the one worth
        //                     reading, not whichever compound the list happened to hold first
        //   no overlaps    -- a label is skipped when its box would touch one already placed
        //   a count        -- the skipped ones are not silently dropped; the tally says how
        //                     many more there are, so the reader knows to zoom in
        //
        // A leader line ties each label to its compound: at this zoom the label is many times
        // wider than the thing it describes, and without one it is guesswork which mark it
        // belongs to.
        __drawFlagLabels(graph, ctx, flagged) {
            try {
                if (!ctx || !flagged || !flagged.length) return;
                const MAX = 6;              // more than this is a wall, whatever the spacing
                const items = flagged.slice().sort((a, b) => {
                    const sa = +(a.o && a.o.score), sb = +(b.o && b.o.score);
                    return (isFinite(sa) ? sa : 0) - (isFinite(sb) ? sb : 0);   // worst first
                });
                ctx.save();
                ctx.font = 'bold 10px Arial';
                const placed = [];
                let shown = 0;
                for (const it of items) {
                    if (shown >= MAX) break;
                    const text = '' + (it.o.flagReason || '');
                    if (!text) continue;
                    const w = ctx.measureText(text).width + 12;
                    const h = 14;
                    const left = it.x - w / 2;
                    const top = it.y - 26;
                    const box = { l: left, r: left + w, t: top, b: top + h };
                    let clash = false;
                    for (const q of placed) {
                        if (box.l < q.r + 4 && box.r > q.l - 4 && box.t < q.b + 2 && box.b > q.t - 2) {
                            clash = true; break;
                        }
                    }
                    if (clash) continue;
                    placed.push(box);
                    shown++;
                    ctx.shadowBlur = 0;
                    ctx.strokeStyle = '#a3402c';
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(it.x, it.y);
                    ctx.lineTo(it.x, box.b);
                    ctx.stroke();
                    ctx.fillStyle = '#a3402c';
                    ctx.strokeStyle = '#4a170e';
                    ctx.beginPath();
                    if (ctx.roundRect) ctx.roundRect(box.l, box.t, w, h, 3);
                    else ctx.rect(box.l, box.t, w, h);
                    ctx.fill();
                    ctx.stroke();
                    ctx.fillStyle = '#ffffff';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(text, it.x, box.t + h / 2 + 0.5);
                }
                const hidden = items.length - shown;
                if (hidden > 0 && placed.length) {
                    const last = placed[placed.length - 1];
                    ctx.font = '10px Arial';
                    ctx.fillStyle = '#a3402c';
                    ctx.textAlign = 'left';
                    ctx.fillText('+' + hidden + ' more flagged', last.r + 6, last.t + 7.5);
                }
                ctx.restore();
            } catch (e) { }
        }

        __drawLandingBurst(graph, o, bx, by) {
            try {
                if (!o || !o.__burstT0) return;
                const ctx = graph.canvas && graph.canvas.getCTX();
                if (!ctx || !isFinite(bx) || !isFinite(by)) return;
                const el = Date.now() - o.__burstT0;
                const ms = o.__burstMs || 950;
                if (!(el >= 0 && el < ms)) { o.__burstT0 = null; return; }
                const p = el / ms;
                const named = { magenta: [255, 0, 255], cyan: [0, 255, 255], lime: [0, 255, 0], orange: [255, 165, 0], red: [255, 0, 0] };
                const c = named[('' + (o.__burstColor || 'magenta')).toLowerCase()] || [255, 0, 255];
                const rgba = (a) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
                const R = 30 + 64 * p;
                ctx.save();
                ctx.shadowColor = rgba(0.85 * (1 - p));
                ctx.shadowBlur = 20;
                const g = ctx.createRadialGradient(bx, by, 2, bx, by, R);
                g.addColorStop(0, rgba(0.42 * (1 - p)));
                g.addColorStop(1, rgba(0));
                ctx.fillStyle = g;
                ctx.beginPath(); ctx.arc(bx, by, R, 0, Math.PI * 2); ctx.fill();
                ctx.lineWidth = Math.max(1.5, 5 * (1 - p));
                ctx.strokeStyle = rgba(0.95 * (1 - p));
                ctx.beginPath(); ctx.arc(bx, by, R, 0, Math.PI * 2); ctx.stroke();
                ctx.strokeStyle = rgba(0.7 * (1 - p));
                ctx.beginPath(); ctx.arc(bx, by, 14 + 42 * p, 0, Math.PI * 2); ctx.stroke();
                ctx.restore();
                try { if (graph.wake) graph.wake(); } catch (e) { }
            } catch (e) { }
        }

        selectionClearButton(xs, xe, y) {
            // R is a LOCAL constant, deliberately not a class field. A track restored from a
            // saved .baja file or an autosave is rebuilt from JSON, which brings back the
            // properties the serializer lists (markstart, markend, ...) and nothing else --
            // class-field defaults are not among them. Reading the radius off `this` meant an
            // undefined R on exactly those tracks, and undefined silently poisons the
            // arithmetic: ctx.arc(x, NaN, undefined, ...) draws nothing at all while the arrow
            // heads either side of it carry on rendering normally.
            const R = 8;
            if (!isFinite(xs) || !isFinite(xe) || !isFinite(y)) return null;
            const gap = Math.abs(xe - xs);
            // Under a disc's width there is nothing to point at; the heads are on top of each
            // other and a click there means "grab an edge", not "clear".
            if (gap < (2 * R)) return null;
            const HEAD = 15;
            const x = (xs + xe) / 2;
            const fitsBetweenHeads = gap >= (2 * HEAD) + (2 * R) + 2;
            return { x: x, y: fitsBetweenHeads ? y : (y + R + 7), r: R };
        }

        selectedRange() {
          try {
            let s = this.markstart, e = this.markend;
            if (s == null || e == null || !isFinite(s) || !isFinite(e)) return null;
            if (s < 0 || !(e > s)) return null;
            const lo = Math.min(this.xi, this.xf), hi = Math.max(this.xi, this.xf);
            const inSpan = (v) => (v >= lo && v <= hi);
            if (!(inSpan(s) && inSpan(e))) { s = this.xi + s; e = this.xi + e; }
            const a = Math.floor(Math.min(s, e)), b = Math.ceil(Math.max(s, e));
            if (!(b > a)) return null;
            // Clamp: a drag past either end must not ask for bases the track does not have.
            return { start: Math.max(lo, a), end: Math.min(hi, b) };
          } catch (err) { return null; }
        }

        selectedOffset() {
          const r = this.selectedRange();
          return r ? Math.max(0, Math.floor(r.start - this.xi)) : 0;
        }

        selectedSequence() {
          const r = this.selectedRange();
          if (!r) return '';
          try { return this.getSequenceRange(r.start, r.end) || ''; } catch (e) { return ''; }
        }

        getExons() {
            let temp = []
            for (let a of this.annotations) {
                if (a.type === 'Exon') {
                    temp.push(a)
                }
            }
            return temp;
        }

        // A GENOMIC POSITION, AS A POSITION ON THIS TRACK -- or null when this track does
        // not hold it. Seven callers ask for this by name (the ClinVar loader, VCF paste,
        // the variant prompt, points-of-interest, text-extract, the sequence mapper and the
        // karyotype's transcript handover) and every one of them guards with
        //     track.variantWorldX ? track.variantWorldX(chr, pos) : null
        // so while it did not exist they all took the null branch and silently placed
        // nothing. Transcripts loaded; the variants that were supposed to land on them
        // never appeared, and no error said so.
        //
        // The mapping is the one conservation-data.js already uses to put bigwig values on
        // an exon: linear within the exon, between its genomic span (gxi..gxf) and its
        // track span (xi..xf). Direction is carried by the spans themselves, so a
        // minus-strand track needs no special case.
        variantWorldX(chr, genomicPos) {
            const g = Math.floor(+genomicPos);
            if (!isFinite(g)) return null;
            // this.chr is normalised at load: a name with digits becomes a NUMBER
            // (chr21 -> 21) and one without stays a string (chrX). Both sides are reduced
            // to the same bare token before comparing, and a blank on either side is not
            // treated as a mismatch -- some tracks never learn their chromosome.
            const bare = (v) => ('' + (v == null ? '' : v)).trim().toLowerCase().replace(/^chr/, '');
            const a1 = bare(chr), b1 = bare(this.chr);
            if (a1 && b1 && a1 !== b1) return null;

            const exons = this.getExons() || [];
            if (!exons.length) return null;
            const ok = (a) => isFinite(+a.gxi) && isFinite(+a.gxf)
                && isFinite(+a.xi) && isFinite(+a.xf);

            for (const a of exons) {
                if (!ok(a)) continue;
                const gi = +a.gxi, gf = +a.gxf, xi = +a.xi, xf = +a.xf;
                if (g < Math.min(gi, gf) || g > Math.max(gi, gf)) continue;
                if (gf === gi) return xi;
                return xi + ((g - gi) * (xf - xi)) / (gf - gi);
            }

            // NOT IN AN EXON. On a track laid out in genomic space -- introns occupying
            // the room they occupy on the chromosome -- an intronic position still has a
            // place, and the same offset maps it. On a SPLICED track it does not, and
            // guessing one would put the variant on a base that is not where it is.
            //
            // Which of the two this track is, is a fact about its own exons, so it is
            // measured rather than assumed: two exons whose track gap equals their genomic
            // gap are laid out genomically.
            const usable = exons.filter(ok);
            if (usable.length < 2) return null;
            const srt = usable.slice().sort((p1, p2) => Math.min(+p1.gxi, +p1.gxf) - Math.min(+p2.gxi, +p2.gxf));
            const e1 = srt[0], e2 = srt[srt.length - 1];
            const gSpan = Math.min(+e2.gxi, +e2.gxf) - Math.min(+e1.gxi, +e1.gxf);
            const xSpan = Math.min(+e2.xi, +e2.xf) - Math.min(+e1.xi, +e1.xf);
            if (!gSpan) return null;
            // Within a base over the whole transcript: genomic layout. A spliced track is
            // shorter than its genomic span by every intron, which is never this close.
            if (Math.abs(Math.abs(xSpan) - Math.abs(gSpan)) > 1) return null;
            const dir = (xSpan < 0) !== (gSpan < 0) ? -1 : 1;
            const gRef = Math.min(+e1.gxi, +e1.gxf), xRef = Math.min(+e1.xi, +e1.xf);
            const x = xRef + dir * (g - gRef);
            // Only inside the track's own extent -- past either end it is not on it.
            const lo = Math.min(+e1.xi, +e1.xf, +e2.xi, +e2.xf);
            const hi = Math.max(+e1.xi, +e1.xf, +e2.xi, +e2.xf);
            if (x < lo || x > hi) return null;
            return x;
        }

        // ---- TRACK THEMES ---------------------------------------------------------------
        //
        // A theme is a small set of COLOR ROLES the renderer asks for by name instead of
        // hard-coding a color at each draw. Roles, not individual settings, so a new theme is
        // one row here rather than an edit in a dozen places:
        //
        //   seq      the sequence letters
        //   seqAlt   letters on the reverse strand / the second row
        //   grid     the vertical ruler lines and the coordinate figure
        //   tabBg    the caption tab's ground, and tabLine its border
        //   tabText  the species in the caption tab; tabSub the locus beside it
        //   wash     the translucent fill laid over a selected track
        //
        // 'classic' is exactly what the app drew before themes existed, and is the default, so
        // a track with no theme set looks as it always did.
        static get THEMES() {
            return {
                classic:    { label: 'Classic',        seq: 'navy',    seqAlt: 'black',   grid: 'lightGray',        tabBg: 'rgba(238,243,249,0.96)', tabLine: 'rgba(11,37,69,0.30)', tabText: '#0b2545', tabSub: '#5b6b7d', wash: 'rgba(255,215,0,0.10)' },
                paper:      { label: 'Paper',          seq: '#2b2b2b', seqAlt: '#6b6b6b', grid: '#d8d2c4',          tabBg: '#f6f1e3',                tabLine: '#b9ae95',             tabText: '#1a1a1a', tabSub: '#6b6357', wash: 'rgba(120,100,60,0.10)' },
                blueprint:  { label: 'Blueprint',      seq: '#dbe9ff', seqAlt: '#9dc0ef', grid: 'rgba(219,233,255,0.35)', tabBg: '#0d2b4e',          tabLine: '#5b8ac4',             tabText: '#eaf3ff', tabSub: '#a8c6e8', wash: 'rgba(120,180,255,0.12)' },
                midnight:   { label: 'Midnight',       seq: '#e6edf3', seqAlt: '#9aa7b4', grid: 'rgba(230,237,243,0.22)', tabBg: '#161b22',          tabLine: '#30363d',             tabText: '#e6edf3', tabSub: '#8b949e', wash: 'rgba(120,140,180,0.14)' },
                forest:     { label: 'Forest',         seq: '#12352a', seqAlt: '#3d6b58', grid: '#c3d8cd',          tabBg: '#e6f0ea',                tabLine: '#14705c',             tabText: '#0d3b2e', tabSub: '#4a6b60', wash: 'rgba(20,112,92,0.10)' },
                sunset:     { label: 'Sunset',         seq: '#5c2118', seqAlt: '#a4553f', grid: '#e8cdbf',          tabBg: '#fdeee6',                tabLine: '#d1734f',             tabText: '#6b2a1c', tabSub: '#96604e', wash: 'rgba(255,140,66,0.12)' },
                slate:      { label: 'Slate',          seq: '#20262c', seqAlt: '#5a656f', grid: '#ccd3d9',          tabBg: '#eef1f4',                tabLine: '#8a97a3',             tabText: '#20262c', tabSub: '#5a656f', wash: 'rgba(90,101,111,0.10)' },
                highvis:    { label: 'High contrast',  seq: '#000000', seqAlt: '#000000', grid: '#000000',          tabBg: '#ffffff',                tabLine: '#000000',             tabText: '#000000', tabSub: '#000000', wash: 'rgba(0,0,0,0.10)' },
                mono:       { label: 'Mono',           seq: '#3f3f3f', seqAlt: '#8c8c8c', grid: '#dcdcdc',          tabBg: '#f4f4f4',                tabLine: '#9a9a9a',             tabText: '#2b2b2b', tabSub: '#6f6f6f', wash: 'rgba(0,0,0,0.07)' },
                lab:        { label: 'Lab notebook',   seq: '#1c3f6e', seqAlt: '#5b7ea8', grid: '#cfd9e6',          tabBg: '#eef3fa',                tabLine: '#7d9bc1',             tabText: '#14345c', tabSub: '#5b7ea8', wash: 'rgba(28,63,110,0.09)' },
                clinical:   { label: 'Clinical',       seq: '#101820', seqAlt: '#4a5764', grid: '#dfe4e8',          tabBg: '#ffffff',                tabLine: '#c41230',             tabText: '#101820', tabSub: '#7a1c2b', wash: 'rgba(196,18,48,0.08)' }
            };
        }

        // The theme this track draws with. Unknown or unset falls back to 'classic' rather
        // than throwing or drawing nothing -- a theme is presentation, and a bad name should
        // cost the user their colors, not their track.
        themeColors() {
            try {
                const all = Track.THEMES;
                return all[this.theme] || all.classic;
            } catch (e) {
                return { seq: 'navy', seqAlt: 'black', grid: 'lightGray', tabBg: 'rgba(238,243,249,0.96)', tabLine: 'rgba(11,37,69,0.30)', tabText: '#0b2545', tabSub: '#5b6b7d', wash: 'rgba(255,215,0,0.10)' };
            }
        }

        // Is this track's sequence the SPLICED transcript (mRNA / cDNA), or the full
        // intron-containing span (pre-mRNA)?
        //
        // It decides how a data layer's coordinates reach the canvas:
        //   mRNA      positions are transcript-relative, so they must be mapped back out
        //             through the exons and split at every intron boundary
        //   pre-mRNA  positions are already linear along the track, so they are placed
        //             directly -- running them through the exons would move every one
        //
        // Told apart by length: compare the sequence against the summed exon length and
        // against the genomic span, and take whichever it is closer to. The same test was
        // already inline in buildCdna(); it lives here now so the loaders and the renderer
        // cannot drift apart on what counts as spliced.
        isSplicedTranscript() {
            try {
                const seqLen = (this.sequence && this.sequence.length) || 0;
                if (!seqLen) return false;
                const exons = this.getExons() || [];
                if (!exons.length) return false;   // nothing to splice through
                const totalExonLen = exons.reduce((t, a) => t + Math.max(0, Math.floor(a.xf - a.xi)), 0);
                const spanLen = Math.abs(Math.floor(this.xf - this.xi));
                if (!totalExonLen || !spanLen) return false;
                return Math.abs(seqLen - totalExonLen) <= Math.abs(seqLen - spanLen);
            } catch (e) { return false; }
        }
        getAnnotations(annotation_type) {
            let temp = []
            for (let a of this.annotations) {
                if (a.type === annotation_type) {
                    temp.push(a)
                }
            }
            return temp;
        }

        getExonsBetweenTranslationOrTSSAndSTOP() {

            let start = null;
            let end = null;

            let translationAnnotation = this.annotations.find(annotation => annotation.type === "Translation");

            if (translationAnnotation) {

                start = translationAnnotation.xi;
                end = translationAnnotation.xf;
            } else {

                let tssAnnotation = null;
                let stopAnnotation = null;

                for (let annotation of this.annotations) {
                    if (annotation.type === "TSS") {
                        tssAnnotation = annotation;
                    } else if (annotation.type === "STOP") {
                        stopAnnotation = annotation;
                    }
                }

                if (!tssAnnotation || !stopAnnotation) {
                    console.warn("Translation, TSS, or STOP annotation not found.");
                    return [];
                }

                start = tssAnnotation.xi;
                end = stopAnnotation.xf;
            }

            let exons = this.annotations.filter(annotation => {
                if (annotation.type === "Exon") {
                    if (this.strand >= 0) {

                        return annotation.xi >= start && annotation.xf <= end;
                    } else {

                        return annotation.xf <= start && annotation.xi >= end;
                    }
                }
                return false;
            });

            return exons;
        }

        getCodon(codon_index) {
            let bindex = +codon_index;
            let sorted_annotations = this.annotations;
            sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            let codons = []
            let codon = ''
            let start = false;
            let index = 0;
            let gstart = -1;
            let gend = -1;

            for (let a of sorted_annotations) {
                if (a.type === 'Exon') {
                    let tt = this.sequence.substring(Math.floor(a.xi - this.xi), Math.floor(a.xf - this.xi) + 2);

                    let start_index = 0;
                    if ((!start) && tt.indexOf('ATG') >= 0) {
                        start = true;
                        start_index = tt.indexOf('ATG')
                    }

                    for (let s = start_index; s < tt.length - 1; s++) {
                        codon = codon.trim();
                        if (codon.length > 2) {
                            codon = '';
                            gend = -1;
                        }
                        codon += tt.substring(s, s + 1);

                        if (codon && codon.length === 1) {
                            gstart = a.xi + s;
                        }
                        if (codon.length === 3) {
                            gend = a.xi + s;
                        }
                        if (start) {
                            if (codon.length === 3) {
                                codons[index++] = { 'codon': codon, 'start': gstart, 'end': gend };
                            }
                        } else
                            if (codon.length === 3 && (codon === 'TAA' || codon === 'TAG' || codon === 'TGA')) {
                                start = false;
                            }
                    }
                }

            }

            return codons[(codon_index)]
        }

        getStartCodonIndex() {
            let sorted_annotations = this.annotations;
            if (this.strand < 0) {
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });
            }
            else
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            for (let a of sorted_annotations) {

                if (a.type === "Translation") {
                    if (this.strand < 0)
                        return a.xf - 2;
                    else
                        return a.xi;
                }

            }
            return -1;
        }

        // A COPY OF THIS TRACK, SEPARATE FROM IT.
        //
        // "copy this track to a new track called pathogenic" is how someone keeps the
        // original intact while cutting the copy down -- and the point of it is entirely
        // lost if the two share their contents, because deleting the benign variants from
        // the copy would delete them from the original too. So every collection is rebuilt
        // rather than referenced: the arrays are new, and so is each item in them.
        //
        // Object.create(prototype) and not new, for the same reason copyLayers gives: these
        // constructors take arguments a copy does not have, and every own value is assigned
        // over anyway. An item's back-reference to its track is re-pointed at the copy, or
        // an edit made through the item would still reach across to the original.
        copyTrack(newName) {
            const name = ('' + (newName == null ? '' : newName)).trim()
                || ((this.name || 'track') + '_copy');
            const copy = new Track(name, this.xi, this.xf, this.y, this.strand);

            // What the track IS. Sequence and coordinates first, then the identity the data
            // layers look a track up by: a copy that loses transcriptID silently matches
            // nothing in a BED, which looks like the copy having no data rather than no name.
            copy.sequence = this.sequence;
            copy.chr = this.chr;
            copy.species = this.species;
            copy.transcriptID = this.transcriptID;
            copy.geneID = this.geneID;
            copy.description = this.description;
            copy.track_type = this.track_type;
            copy.targetPhase = this.targetPhase;
            copy.trackRef = this.trackRef;
            // The GENOMIC coordinates too. A copy that keeps its local frame and loses
            // these cannot be related back to the genome at all, and nothing says so: it
            // draws exactly like the original.
            if (this.gxi != null) copy.gxi = this.gxi;
            if (this.gxf != null) copy.gxf = this.gxf;

            const dup = (item) => {
                if (!item || typeof item !== 'object') return item;
                let c;
                const Klass = (item.constructor && item.constructor !== Object) ? item.constructor : null;
                try { c = Klass ? Object.assign(Object.create(Klass.prototype), item) : Object.assign({}, item); }
                catch (e) { c = Object.assign({}, item); }
                // Anything pointing back at the track it came from now points at the copy.
                for (const k of ['track', '__track', 'parentTrack']) {
                    try { if (c[k] === this) c[k] = copy; } catch (e) { }
                }
                return c;
            };
            const dupAll = (list) => (Array.isArray(list) ? list.map(dup) : []);

            copy.annotations = dupAll(this.annotations);
            copy.oligos = dupAll(this.oligos);
            copy.snpindels = dupAll(this.snpindels);
            copy.structures = dupAll(this.structures);
            copy.genomicsCoord = Array.isArray(this.genomicsCoord) ? this.genomicsCoord.slice() : [];
            try { copy.highlight_features = Object.assign({}, this.highlight_features || {}); } catch (e) { }
            // The data layers have a copier of their own, which knows which classes must keep
            // their painter; it marks each copy's name with a star.
            try { copy.track_layers = this.copyLayers() || []; } catch (e) { copy.track_layers = []; }
            for (const l of copy.track_layers) {
                try { if (l && l.track === this) l.track = copy; } catch (e) { }
            }

            // What the user can see of it: same width and left edge, one track step away so
            // it does not land on top of the original.
            //
            // WORLD Y RUNS THE OPPOSITE WAY TO SCREEN Y -- the canvas maps it with
            // Y(v) = yi + height - (v - ymin) * yscale, so a LARGER yi is HIGHER on screen.
            // Adding a step therefore places the copy ABOVE the original, which is where
            // every other newly made track in this codebase is placed (gene.js stacks each
            // new one at (n + 1) * spacing, and createTrackFromAnnotation adds the same way).
            // Keeping that convention matters more than which side it lands on.
            copy.grid.xi = this.grid.xi;
            copy.grid.yi = this.grid.yi + Math.abs(this.grid.height) + 1;
            copy.grid.width = this.grid.width;
            copy.grid.height = this.grid.height;
            try { copy.grid.setxmin(this.grid.xmin); copy.grid.setxmax(this.grid.xmax); } catch (e) { }
            try { copy.grid.rescale(); } catch (e) { }

            // Carried last, and only the display flags: whether a copy shows its layers or
            // its variants should match what was on screen when it was asked for.
            for (const k of ['showPlots', 'showName', 'showSnpIndels', 'showLayers',
                'showOfftargets', 'showOligoMap', 'showArc', 'showAnnotaions',
                'hideTrackCoords', 'showResizeBar', 'showTrackRefMap']) {
                try { copy[k] = this[k]; } catch (e) { }
            }
            return copy;
        }

        copyLayers() {
            let copyTrackLayer = (layer) => {
                if (layer instanceof AttributionLayer) {
                    let obj = layer;
                    let l = new AttributionLayer(
                        obj.name, obj.xmin, obj.ymin, obj.xmax, obj.ymax,
                        obj.attribution_type, obj.attribution_site, obj.window, obj.track)
                    Object.assign(l, layer);
                    l.name = layer.name + '*'
                    return l;

                } else if (layer instanceof AttributionSushimiLayer) {
                    let l = Object.assign(new AttributionSushimiLayer(), layer)
                    l.name = layer.name + '*'
                    return l;

                } else {
                    // Keep whatever class the layer actually is. Flattening a custom layer
                    // into a base TrackLayer drops its painter, so it redraws with the
                    // generic interval renderer -- which anchors at the layer box midpoint,
                    // not the sequence line. That is what made a saved cis-regulatory plot
                    // jump half way up the track.
                    //
                    // Object.create(prototype) rather than new: the constructor takes
                    // arguments this copy does not have, and every own value is copied over
                    // anyway. Non-enumerable fields (the back-reference to the track) are
                    // not copied by assign, so they are re-attached explicitly.
                    let l;
                    const Klass = (layer && layer.constructor && layer.constructor !== Object)
                        ? layer.constructor : TrackLayer;
                    try { l = Object.assign(Object.create(Klass.prototype), layer); }
                    catch (e) { l = Object.assign(new TrackLayer(), layer); }
                    try {
                        if (layer && layer.track && !Object.prototype.hasOwnProperty.call(l, 'track')) {
                            Object.defineProperty(l, 'track',
                                { value: layer.track, enumerable: false, writable: true });
                        }
                    } catch (e) { }
                    l.name = layer.name + '*'
                    return l;
                }
            };

            // A LAYER DRAWS THROUGH ITS OWN GRID, AND assign COPIES THAT GRID BY REFERENCE.
            //
            // Object.assign copies the FIELDS, so every copied layer kept pointing at the
            // ORIGINAL layer's tgraph -- one MGrid shared by both. The grid is what a layer
            // positions itself with, and the original's is positioned over the original
            // track, so the copy's layers painted onto the track they were copied FROM. What
            // that looks like is the copy listing its layers by name in the track chip and
            // drawing none of them, which is exactly how it was reported.
            //
            // Rebuilt rather than shared, the same way load-track.js rebuilds a layer's grid
            // when a saved track is opened.
            const ownGrid = (l, from) => {
                try {
                    if (!from || !from.tgraph) return;
                    const g = Object.assign(new MGrid(), from.tgraph);
                    try { g.setxmin(from.tgraph.xmin); g.setxmax(from.tgraph.xmax); } catch (e) { }
                    try { g.setymin(from.tgraph.ymin); g.setymax(from.tgraph.ymax); } catch (e) { }
                    try { g.rescale(); } catch (e) { }
                    l.tgraph = g;
                } catch (e) { }
            };

            // And its collections, for the same reason the track's are rebuilt: a copy that
            // shares the original's arrays is not a copy. Deleting an interval from the copy
            // deleted it from the original, which is the one thing copying is for.
            const ownLists = (l, from) => {
                for (const k of ['pts', 'tpts', 'cpts', 'gpts', 'apts', 'intervals',
                    'polygonpts', 'svgs', 'annotations', 'track_layer_imgs', 'dps',
                    'highlight_text', 'links']) {
                    try {
                        if (Array.isArray(from[k])) l[k] = from[k].slice();
                    } catch (e) { }
                }
            };

            let tl = this.track_layers.map((layer) => {
                const l = copyTrackLayer(layer);
                ownGrid(l, layer);
                ownLists(l, layer);
                return l;
            });
            return tl;
        }

        getNearestAnnotation(type, x) {

            let nearestLine = null;
            let minDistance = Infinity;
            let selected = null;
            let i = 0;
            let sorted_annotations = this.annotations
            if (this.strand > 0) {
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            }
            else
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });

            for (let a of sorted_annotations) {
                if (a.type === type) {
                    if (a.xi <= x && a.xf > x) {
                        return a;
                    }
                    let distanceToStart = Math.abs(a.xi - x);
                    let distanceToEnd = Math.abs(a.xf - x);
                    let closestDistance = Math.min(distanceToStart, distanceToEnd);

                    if (closestDistance < minDistance) {
                        minDistance = closestDistance;
                        selected = a;
                    }

                }
            }
            return selected;
        }

        getNextExon(x) {
            let type = 'Exon'
            let a = this.getNearestAnnotation(type, x);
            if (!a) {
                return null;
            }
            let sorted_annotations = this.annotations
            if (this.strand > 0) {
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            }
            else
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });

            let found = false;
            let index = 0;
            for (let s of sorted_annotations) {
                if (found && s.type == 'Exon') {
                    return s;
                }
                if (s === a)
                    found = true;
            }
            return null;
        }

        getNearestAA(x) {
            if (this.orf && this.orf.cdsi) {
                for (let oor of this.orf.cdsi) {
                    if (Math.abs(oor.index - x) <= 1) {
                        return oor;
                    }
                }
            } else {
                this.generateORF();
                return this.getNearestAA(x);
            }

            return null;
        }

        ORFIndexToGenomicIndex(orfindex) {
            this.generateORF();
            if (this.orf && this.orf.cdsi) {
                for (let oor of this.orf.cdsi) {
                    if (oor.codon_index === orfindex) {
                        return oor.index;
                    }
                }
            }
            return -1;
        }

        getAllIndexes(arr, val) {
            var indexes = [], i = -1;
            while ((i = arr.indexOf(val, i + 1)) != -1) {
                indexes.push(i);
            }
            return indexes;
        }
        getCodingSequences(t) {
            let letc = []
            let indexes = getAllIndexes(letc, "AUG");
            return index;
        }
        genomicToCodingIndex(c) {
            let annotation = null;
            let sorted_annotations = this.annotations;
            sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            for (let a of sorted_annotations) {
                if (a.type === "Translation") {
                    annotation = a;
                }
            }
            if (!annotation)
                throw ("The Translation (annotation type == Translation) annotation is not defined. ")

            if (this.strand >= 0) {
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
                let totalCount = 0;
                for (let a of sorted_annotations) {
                    if (a.type === "Exon") {

                        if (a.xi <= annotation.xi && a.xf > annotation.xi) {
                            let increment = Math.floor(a.xf) - Math.floor(annotation.xi)
                            totalCount += increment;
                            console.log(' start codon difference ' + totalCount)
                            if (totalCount >= c) {
                                return Math.floor(annotation.xi) + (c) - 1;
                            }
                        } else
                            if (a.xi <= annotation.xf && a.xf > annotation.xf) {

                                let exonCount = Math.floor(annotation.xf) - Math.floor(a.xi);
                                let lo = c - totalCount;
                                return Math.floor(a.xi) + lo - 1;
                            } else
                                if (a.xi > annotation.xi && a.xf < annotation.xf) {
                                    totalCount += Math.floor(a.xf - a.xi)
                                }

                        if (totalCount >= c) {
                            return Math.floor(a.xf) - (totalCount - c) - 1;
                        }
                    }
                }
            } else {

                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });
                let totalCount = 0;

                for (let a of sorted_annotations) {
                    if (a.type === "Exon") {

                        if (a.xf < annotation.xi && a.xi > annotation.xi) {
                            let increment = a.xi - annotation.xi;
                            if (c <= increment) {
                                return Math.floor(annotation.xi) - (c);
                            } else {
                                totalCount += increment;
                            }
                        }
                        else {
                            let increment = Math.abs(Math.floor(a.xi) - Math.floor(a.xf))

                            totalCount += increment;
                        }
                        if (totalCount >= c) {
                            return Math.floor(a.xi) - totalCount - c - 1;

                        }
                    }
                }
            }
            return annotation.xi;
        }

        getCDS() {
            let reverseString = (str) => {
                return str.split("").reverse().join("");
            }
            let annotation = null;
            let sorted_annotations = this.annotations;
            sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            let sequence = '';
            for (let a of sorted_annotations) {
                if (a.type === "Translation") {
                    annotation = a;
                    sequence = this.sequence.substring(Math.floor(a.xi - this.xi), Math.floor(a.xf + 1 - this.xi));
                    if (this.strand < 0) {
                        sequence = reverseString(sequence)
                    }
                }
            }
            let spliced = '';
            let junktions = []
            if (this.strand >= 0) {

                for (let a of sorted_annotations) {
                    if (a.type === "Exon") {
                        if (a.xi < annotation.xi && a.xf > annotation.xi) {
                            let si = Math.floor(annotation.xi - this.xi);
                            let sf = Math.floor(a.xf + 1 - this.xi);
                            spliced += this.sequence.substring(si, sf)
                            junktions.push(spliced.length)
                        } else if (a.xi < annotation.xf && a.xf > annotation.xf) {
                            spliced += this.sequence.substring(Math.floor(a.xi - this.xi), Math.floor(annotation.xf + 1 - this.xi))
                            junktions.push(spliced.length)
                        } else
                            if (a.xi > annotation.xi && a.xf < annotation.xf) {
                                spliced += this.sequence.substring(a.xi - this.xi, a.xf + 1 - this.xi)
                                junktions.push(spliced.length)
                            }
                    }
                }
            } else {
                for (let a of sorted_annotations) {
                    if (a.type === "Exon") {
                        if (a.xi < annotation.xi && a.xf > annotation.xi) {
                            spliced += this.sequence.substring(Math.floor(annotation.xi - this.xi), Math.floor(a.xf - this.xi))
                            junktions.push(spliced.length)

                        } else
                            if (a.xi < annotation.xf && a.xf > annotation.xf) {
                                spliced += this.sequence.substring(Math.floor(a.xi - this.xi), Math.floor(annotation.xf + 1 - this.xi))
                                junktions.push(spliced.length)

                            } else
                                if (a.xi > annotation.xi && a.xf < annotation.xf) {
                                    spliced += this.sequence.substring(Math.floor(a.xi - this.xi), Math.floor(a.xf - this.xi))
                                    junktions.push(spliced.length)

                                }
                    }
                }
                spliced = reverseString(spliced)

            }

            if (annotation === null) {
                return {};
            }

            return {
                'sequence': spliced,
                'annotation': annotation,
                'junctions': junktions
            }
        }

        getStopCodonIndex() {
            let sorted_annotations = this.annotations;
            if (this.strand < 0) {
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });
            }
            else
                sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            for (let a of sorted_annotations) {

                if (a.type === "Translation") {
                    if (this.strand < 0)
                        return a.xi;
                    else
                        return a.xf;
                }

            }
            return -1;
        }

        getStructure(x, y) {
            let slist = []
            for (let s of this.structures) {
                if (x >= s.grid.xi && x < s.grid.xi + s.grid.width &&
                    y <= s.grid.yi + (s.grid.height) && y > s.grid.yi) {
                    slist.push(s);
                }
            }
            return slist;
        }

        createSecondaryStructure(xi, s, name, em) {
            let track = new RNASecondaryStructure(name, xi, this.grid.screenWidth(s.length), s, this.strand, this);
            track.grid.xi = xi;
            track.calculateSecondaryStructure(em);
            this.structures.push(track)
            return track;
        }

        parseMutationSyntax(mutation) {
            const regex = /^c\.(\d+)([-+]\d+)?([A-Z])>([A-Z])$/;
            const match = mutation.match(regex);
            if (match) {
                return {
                    type: 'SNP',
                    position: parseInt(match[1], 10),
                    offset: match[2] ? parseInt(match[2], 10) : 0,
                    originalNucleotide: match[3],
                    newNucleotide: match[4]
                };
            } else {

                const parts = mutation.split('delins');
                if (parts) {
                    const positions = parts[0].substring(1).split('_');
                    const newSequence = parts[1];
                    const startPosition = parseInt(positions[0].substring(1));
                    const endPosition = parseInt(positions[1]);
                    const originalSequence = this.sequence.substring(startPosition, endPosition - startPosition);
                    return {
                        type: 'delins',
                        position: [startPosition, endPosition],
                        originalNucleotide: originalSequence,
                        newNucleotide: newSequence
                    };
                } else {
                    throw new Error('Invalid mutation syntax');
                }
            }
        }

        generateTranslationAnnotation() {

        }

        codingToGenomic(coding) {
            let exonIndex = 0;
            let stopIndex = 0;
            let cstart = 0;
            let t = null;
            for (let a of this.annotations) {
                if (a.type === 'Translation') {
                    stopIndex = Math.abs(a.gxf - a.gxi);
                    t = a;
                }
            }

            if (!t) {
                generateTranslationAnnotation();
            }

            let sorted_annotations = this.annotations;
            if (this.strand > 0)
                sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            else
                sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });

            for (let a of sorted_annotations) {

                if (a.type === 'Exon') {
                    a.gxi = Math.floor(a.gxi)
                    a.gxf = Math.floor(a.gxf)
                    a.xi = Math.floor(a.xi)
                    a.xf = Math.floor(a.xf)
                    if (this.strand < 0) {
                        if (a.xf > t.xi && a.xi < t.xi) {
                            cstart = t.xi;
                            exonIndex = 1;
                            for (let _i = t.xi - 1; _i >= a.xi; _i--) {

                                if (exonIndex === coding)
                                    return _i;
                                exonIndex++;
                                if (exonIndex > stopIndex)
                                    break;

                            }

                        }
                        else if (t.xf < a.xf && t.xf > a.xi) {
                            for (let _i = a.xf; _i >= t.xf; _i--) {

                                if (exonIndex === coding)
                                    return _i;

                                exonIndex++;
                                if (exonIndex > stopIndex)
                                    break;

                            }
                        } else {
                            for (let _i = a.xf; _i >= a.xi; _i--) {

                                if (exonIndex === coding)
                                    return _i;

                                exonIndex++;
                                if (exonIndex > stopIndex)
                                    break;

                            }
                        }
                    }
                    else {

                        if (a.xf > t.xi && a.xi < t.xi) {
                            exonIndex = 1;
                            for (let _i = t.xi; _i <= a.xf; _i++) {

                                if (exonIndex === coding)
                                    return _i;

                                exonIndex++;
                                if (exonIndex > stopIndex)
                                    break;
                            }
                        } else if (t.xf < a.xf && t.xf > a.xi) {
                            for (let _i = a.xi; _i <= t.xf; _i++) {

                                if (exonIndex === coding)
                                    return _i;

                                exonIndex++;
                                if (exonIndex > stopIndex)
                                    break;

                            }
                        } else {
                            for (let _i = a.xi; _i <= a.xf; _i++) {

                                if (exonIndex === coding)
                                    return _i;

                                exonIndex++;
                                if (exonIndex > stopIndex)
                                    break;

                            }
                        }

                    }
                }
            }
        }

        getGenomicIndexForCDNAIndex(cdnaIndex) {
            let mut = this.parseMutationSyntax(cdnaIndex)

            if (mut && mut.type === 'SNP') {
                mut.position = parseInt(mut.position)
                mut.offset = parseInt(mut.offset)
                let seq = ''
                let sorted_annotations = this.annotations;
                if (this.strand > 0)
                    sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
                else
                    sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });
                let startIndex = -1;
                let endIndex = -1;
                for (let an of sorted_annotations) {
                    if (an.type.toLowerCase() === 'translation') {
                        startIndex = an.xi;
                        endIndex = an.xf;
                    }
                }
                let cdsIndex = []
                let codon_i = 0;
                let codon_ii = 0;
                let base_i = 1;
                let codon_value = ''
                let cds_i = false;
                if (this.strand > 0) {
                    sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
                    for (let a of sorted_annotations) {
                        if (a.type === "Exon") {
                            let ai = a.xi;
                            let af = a.xf;

                            if (startIndex >= a.xi && startIndex < a.xf) {
                                ai = startIndex;
                                cds_i = true;
                            }
                            if (endIndex >= a.xi && endIndex < a.xf) {
                                af = endIndex;
                                let tt = this.sequence.substring(Math.floor(ai - this.xi),
                                    Math.floor(af - this.xi) + 1);
                                for (let gene_index = 0; gene_index < tt.length; gene_index++) {
                                    let geneIndex = gene_index + ai;
                                    if (base_i === mut.position) {
                                        return geneIndex + mut.offset;
                                    }
                                    base_i++;
                                }
                                seq += tt;
                                cds_i = false
                            }
                            if (cds_i) {
                                let tt = this.sequence.substring(Math.floor(ai - this.xi), Math.floor(af - this.xi) + 1);
                                for (let gene_index = 0; gene_index < tt.length; gene_index++) {
                                    let geneIndex = gene_index + ai;
                                    if (base_i === mut.position) {
                                        return geneIndex + mut.offset;
                                    }
                                    base_i++;
                                }
                                seq += tt;
                            }
                        }
                    }
                } else {
                    sorted_annotations = sorted_annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });
                    for (let a of sorted_annotations) {
                        if (a.type === "Exon") {
                            let ai = a.xi;
                            let af = a.xf;
                            if (startIndex > a.xi && startIndex <= a.xf) {
                                af = startIndex - 1;
                                cds_i = true;
                            }
                            if (endIndex > a.xi && endIndex <= a.xf) {
                                ai = endIndex;
                                let tt = this.sequence.substring(Math.floor(ai - this.xi), Math.floor(af - this.xi) + 1);
                                for (let gene_index = tt.length - 1; gene_index >= 0; gene_index--) {
                                    codon_value += tt[gene_index]
                                    let geneIndex = gene_index + ai;
                                    if (base_i === mut.position) {

                                        return {
                                            type: 'SNP',
                                            start: geneIndex + mut.offset
                                        };

                                    }
                                    base_i++;
                                }
                                seq += tt;
                                cds_i = false
                            }
                            if (cds_i) {
                                let tt = this.sequence.substring(Math.floor(ai - this.xi), Math.floor(af - this.xi) + 1);
                                for (let gene_index = tt.length - 1; gene_index >= 0; gene_index--) {
                                    codon_value += tt[gene_index]
                                    let geneIndex = gene_index + ai;
                                    if (base_i === mut.position) {
                                        return {
                                            type: 'SNP',
                                            start: geneIndex + mut.offset
                                        };

                                    }

                                    base_i++;
                                }
                                seq += tt;
                            }
                        }
                    }
                }
            } else if (mut && mut.type === 'delins') {
                let positions = mut;
                let g = {
                    type: 'delins',
                    start: this.codingToGenomic(mut.position[0] - 1),
                    end: this.codingToGenomic(mut.position[1])
                }
                return g;
            }
        }

        getGenomicStart() {

            let lowestGxi = Number.POSITIVE_INFINITY;
            this.annotations.forEach(annotation => {
                const gxi = annotation.gxi;
                if (gxi !== undefined && gxi < lowestGxi) {
                    lowestGxi = gxi;
                }
            });
            return lowestGxi;
        }

        getGenmoicEnd() {

            let largestGxf = Number.NEGATIVE_INFINITY;
            this.annotations.forEach(annotation => {
                const gxf = annotation.gxf;
                if (gxf !== undefined && gxf > largestGxf) {
                    largestGxf = gxf;
                }
            });
            return largestGxf;
        }

        createTrackFromAnnotation(annotation) {
            let seq = ''
            let _annotations = [];
            let _annotation_tag = annotation;
            if (annotation == 'CDNA') {
                _annotation_tag = 'Exon'
            }
            let sorted_annotations = this.annotations;
            sorted_annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
            let seqindex = [];
            let sindex = 0;
            let genomeIndex = [];

            // Exons in transcript order.
            let exons = sorted_annotations.filter(a => a.type === _annotation_tag);

            // this.sequence is either the full (intron-containing) sequence or the
            // exon-collapsed cDNA. If it's the cDNA, the exon offsets (a.xi - this.xi)
            // include introns and overshoot after the first exon — so only one exon
            // comes through. Detect that case and index the cDNA by cumulative exon
            // length instead.
            let isCdna = this.isSplicedTranscript();

            let cum = 0;
            for (let a of exons) {
                let len = Math.max(0, Math.floor(a.xf - a.xi));
                let start = isCdna ? cum : Math.max(0, Math.floor(a.xi - this.xi));
                let tt = this.sequence.substring(start, start + len);
                cum += len;
                if (tt && tt.length > 0) {
                    let tr = new Annotation(a.type, a.name, seq.length, seq.length + tt.length);
                    tr.gxi = a.gxi;
                    tr.gxf = a.gxf;
                    seq += tt;
                    // Map each mRNA base back to its source position via the exon's xi.
                    let base = Math.floor(a.xi - this.xi);
                    for (let i = 0; i < tt.length; i++) {
                        seqindex[sindex] = base + i;
                        genomeIndex[sindex] = this.xi + base + i;
                        sindex++;
                    }
                    _annotations.push(tr);
                }
            }

            let getx = (annotation, adjusted_aexons) => {
                let tr = new Annotation(annotation.type, annotation.name, annotation.strand);
                for (let a of adjusted_aexons) {
                    if (a.type.toLowerCase() === 'exon') {

                        if (a.gxi < annotation.xi && a.gxf > annotation.xi) {
                            let xdif = a.gxi - a.xi;
                            tr.xi = annotation.xi - xdif;
                            tr.gxi = annotation.xi;
                        }
                        if (a.gxi < annotation.xf && a.gxf > annotation.xf) {
                            let xdif = a.gxi - a.xi;
                            tr.xf = annotation.xf - xdif;
                            tr.gxi = annotation.xf;
                        }

                    }
                }
                return tr;
            }

            let gxi = this.xi;
            let gxf = this.xf;
            for (let a of sorted_annotations) {

                if (a.type.toLowerCase() === "translation" || a.type.toLowerCase() === "tss" || a.type.toLowerCase() === "stop") {
                    let liftover = getx(a, _annotations);
                    if (liftover) {

                        _annotations.push(liftover)
                    }
                }
            }

            // Name the child for WHAT IT IS, not with an asterisk saying only that it came
            // from something. The suffix follows the annotation this track was built from:
            // CDNA or mRNA (in any case) both mean the spliced transcript and give _mRNA;
            // anything else gives _<that annotation>, so building from Exon or CDS produces
            // "<track>_Exon" / "<track>_CDS" rather than three tracks called the same thing.
            //
            // The suffix was hardcoded to _mRNA, which was right for the Create mRNA menu and
            // wrong for every other annotation this method accepts.
            //
            // Any clash with a track already on the canvas is settled by ensureUniqueTrackName
            // in flexigraph/gene.js when it is added.
            const __ann = ('' + (annotation == null ? '' : annotation)).trim();
            const __suffix = (/^(cdna|mrna)$/i.test(__ann) || !__ann) ? '_mRNA' : ('_' + __ann);
            let track = new Track(this.name + __suffix, 0, seq.length, null, this.strand);
            track.sequence = seq;
            track.chr = this.chr;
            track.annotations = _annotations;

            // Identity carried onto the derived track.
            //
            // species: the caption tab prints it, and without it an mRNA built from a mouse
            // transcript showed no organism at all.
            //
            // transcriptID / geneID: the transcript-keyed data layers look the track up by
            // these (baja/data/bed-hits.js, baja/data/patents.js, both reading
            // transcriptID || geneID || name). Unset, they fell through to the NAME -- now
            // "<track>_mRNA", which matches nothing in a BED -- so patents and miRNA sites
            // silently found nothing on exactly the track a user builds to design against.
            //
            // description rounds out what the caption tab shows.
            track.species = this.species;
            track.transcriptID = this.transcriptID;
            track.geneID = this.geneID;
            track.description = this.description;
            track.grid.xi = this.grid.xi;
            track.grid.yi = this.grid.yi + Math.abs(this.grid.height) + 1;
            track.track_type = 'CDNA'
            track.grid.width = seq.length;
            track.grid.rescale();
            let trackRef_ = new TrackRef(this, this.xi, this.xf);
            trackRef_.map = seqindex;
            trackRef_.genomeMap = genomeIndex;

            track.trackRef = trackRef_;
            return track;
        }

        setSequence(sequence) {
            this.sequence = sequence;

        }

        async addTrackPlot() {
            let start = -1;
            let end = 0;
            for (let o of this.oligos) {
                if (o.xi < start || start < 0) {
                    start = o.xi;
                    end = o.xf;
                }
                if (o.xf > end) {
                    end = o.xf;
                }
                o.percent_control = Math.random() * 100;
            }
            let tr = new TrackPlot('plot', start, this.y, (end - start), 1, start, end, this.oligos)
            this.plots.push(tr);
        }

        getHighlightedSequence() {
            if (this.markstart != null && this.markstart >= 0) {
                let startindex = Math.floor(this.markstart - this.xi);
                let endindex = Math.floor(this.markend - this.xi);

                if (this.sequence) {
                    return this.sequence.substring(startindex, endindex);
                }
            }
            return null;
        }

        toggleAnnotations() {
            this.showAnnotaions = !this.showAnnotaions;
        }

        // THE REFERENCE SEQUENCE UNDER ONE COMPOUND, for the polymer renderer: it draws
        // the genome beneath the beads and works out which way round to lay them from it.
        // It has to come from the track. A compound's own targetSequence is whatever the
        // designer was handed, which is the mRNA on a minus-strand gene -- a different
        // convention from one track to the next, and no basis for a drawing decision.
        //
        // A METHOD, BECAUSE THERE ARE TWO DRAW LOOPS. Compounds go through draw() at one
        // zoom and drawDetail() at another, in separate loops, and stashing this beside
        // only one of them meant the row appeared at one zoom and silently did not at the
        // other -- which reads as the feature being broken rather than as a missing call.
        //
        // getSequenceRange is end-exclusive and a compound's end is stored inclusively by
        // some callers, so ask for two more than either needs; the renderer takes the n it
        // actually has. Cached on the span: a track carrying two thousand compounds must
        // not slice its sequence two thousand times a frame.
        __stashGenomicSite(o) {
            try {
                if (!o) return;
                const k = o.xi + ':' + o.xf;
                if (o.__genomicSiteKey === k) return;
                o.__genomicSite = ('' + (this.getSequenceRange(o.xi, o.xf + 2) || '')).toUpperCase();
                // See track.js: a compound built against a sequence with a deletion applied
                // is shorter than its own genomic footprint by the bases that were removed.
                o.__genomicSpan = (o.xf - o.xi) + 1;
                o.__genomicSiteKey = k;
            } catch (e) { o.__genomicSite = ''; }
        }

        getSequenceRange(start, end) {
            let seq_index_start = Math.floor(start) - this.xi;
            let seq_index_end = Math.floor(end) - this.xi;
            let s = ''
            for (let i = seq_index_start; i < seq_index_end; i++) {
                if (this.sequence[i]) {
                    s += this.sequence[i]
                }
            }
            return s;
        }

        getAttributionScore(x, attribution_type) {
            let sum = 0.0;
            for (let a of this.track_layers) {
                if (a.attribution_type && a.attribution_type === attribution_type) {
                    let v = a.getScore(x);
                    sum += v.y;
                }
            }
            return (-1 * sum);
        }

        getSequenceRange__(start, end) {
            let seq_index_start = Math.floor(start) - this.grid.xmin;
            let seq_index_end = Math.floor(end) - this.grid.xmin;
            let s = ''
            for (let i = seq_index_start; i < seq_index_end; i++) {
                s += this.sequence[i]
            }
            return s;
        }

        getSequence() {
            return this.sequence;
        }

        doRectanglesOverlap(rect1, rect2) {

            var rect1_x1 = rect1.xi - 1;
            var rect1_y1 = rect1.y;
            var rect2_x1 = rect2.xi;
            var rect2_y1 = rect2.y;

            var rect1_x2 = rect1.xf + 2;
            var rect1_y2 = rect1.y + rect1.getHeight();
            var rect2_x2 = rect2.xf;
            var rect2_y2 = rect2.y + rect2.getHeight();

            if (rect1_x1 < rect2_x2 && rect1_x2 > rect2_x1 && rect1_y1 < rect2_y2 && rect1_y2 > rect2_y1) {

                return true;
            } else {

                return false;
            }
        }

        setColor(color) {
            this.color = color;
        }

        addOligo(oligo) {
            if (oligo === undefined) {
                console.log(' oligo was null so rejecting.... ')
                return;
            }

            if (oligo.synthesisSequence != null && oligo.structure != null && oligo.synthesisSequence.length > 0 && oligo.structure.length > 0) {
                setTimeout(async () => {
                    const dbhost = window["env"]["db"];
                    if (dbhost) {

                        let r = await POSTJSON([oligo], `${dbhost}/verify`);

                        const key = `${oligo.synthesisSequence}-${oligo.structure}`;
                        if (r[key] && r[key].id) {
                            oligo.id = r[key].id
                        }
                    }
                }, 1000)
            }

            for (let o of this.oligos) {
                if (o.synthesisSequence === oligo.synthesisSequence && o.structure === oligo.structure && o.name === oligo.name && o.id === oligo.id) {
                    console.log(" Oligo was rejected on this track because it is a duplicate ")
                    return;
                }
            }
            if (oligo.synthesisSequence && (oligo.synthesisSequence == null || oligo.synthesisSequence.length <= 0)) {
                if (this.strand < 0) {
                    oligo.synthesisSequence = Biopolymer.comp(oligo.sequence)
                } else {
                    oligo.synthesisSequence = Biopolymer.reverseComp(oligo.sequence)
                }
            }
            if (oligo.setStrand) {
                oligo.setStrand(this.strand)
            }

            // Stack upward until the new oligo clears EVERY existing one. This used to be a
            // single pass per oligo: once it had cleared o1 it never rechecked o1, so moving up
            // to clear a later o3 could push it straight back onto o1 and the two drew on top of
            // each other. Now compounds start life on the same low lane just above the sequence,
            // so that collision is the normal case rather than a rarity, and it has to settle.
            {
                if (oligo.y <= 0.01) oligo.y = 0.1;
                let guard = 0;
                let moved = true;
                while (moved && guard < 2000) {
                    moved = false;
                    for (const o of this.oligos) {
                        while (this.doRectanglesOverlap(o, oligo) && guard < 2000) {
                            oligo.setY(oligo.y += 0.01);
                            guard++;
                            moved = true;
                        }
                    }
                }
            }
            this.oligos.push(oligo)
            if (oligo.y >= this.grid.ymax) {
                this.grid.ymax = oligo.y + 0.11;
                this.grid.rescale();
            }
        }
        // Identity of a variant on a track: position and alleles, NOT its id (an inherited
        // copy carries a different id but is the same variant). Two snpindels with the same
        // key are the same variant and must appear only once on the track.
        snpKey(s) {
            if (!s) return '';
            const ref = (s.ref != null ? s.ref : s.reference);
            const alt = (s.alt != null ? s.alt : s.alternate);
            return [s.xi, s.xf, ref, alt, s.type].join('|');
        }
        hasSnpindel(snpindel) {
            const k = this.snpKey(snpindel);
            for (const e of (this.snpindels || [])) { if (this.snpKey(e) === k) return true; }
            return false;
        }
        // Collapse any duplicates already on the track to a single copy of each variant.
        dedupeSnpindels() {
            const seen = {};
            const out = [];
            for (const s of (this.snpindels || [])) {
                const k = this.snpKey(s);
                if (seen[k]) continue;
                seen[k] = true; out.push(s);
            }
            this.snpindels = out;
            return this.snpindels;
        }
        addsnpindel(snpindel) {
            if (!snpindel) return;
            // No duplicate variants on a track: the same snp shows only once.
            if (this.hasSnpindel(snpindel)) return;
            this.snpindels.push(snpindel);
            // THE ONE PLACE EVERY ARRIVAL PASSES THROUGH. Not awaited: this is a synchronous
            // method on the hot path of a load, and the arrival module only needs to be told.
            // It debounces, so a loop of two hundred adds is one pulse over the two hundred.
            try { exec('baja/data/variant-arrival.js', snpindel); } catch (e) { }
        }

        // RETURNS WHETHER IT ACTUALLY REMOVED ONE.
        //
        // This matched by IDENTITY and said nothing when it found nothing, so a caller holding a
        // variant that is not the object in this array -- the same change on another track, or a
        // copy made when the track was rebuilt -- removed nothing and could not tell. The menu
        // above it wrapped the call in a catch and reported "Deleted ... Undo restores it"
        // either way, so a delete that did nothing looked exactly like one that worked.
        //
        // Still by identity: two different changes at one base are two variants, and matching
        // more loosely here would delete the wrong one. What changed is that a caller is now
        // told, and can look on the track that does hold it.
        removesnp(snpindel) {
            const index = this.snpindels.indexOf(snpindel);
            if (index < 0) return false;
            this.snpindels.splice(index, 1);
            return true;
        }

        gff(g) {
            this.addGFF(g);
        }

        getAnnotationByName(name) {
            for (let annotation of this.annotations) {
                console.log('name ' + annotation.name);

                if (annotation.name.toLowerCase() === name.toLowerCase()) {
                    return annotation;
                }
            }
        }

        findNearestAnnotation(targetX, annotationType) {
            if (!annotationType || annotationType == null) {
                if (this.annotations.length === 0) return null;
                let nearestObject = this.annotations[0];
                let smallestDifference = Math.abs(this.annotations[0].xi - targetX);
                this.annotations.forEach(obj => {
                    const difference = Math.abs(obj.xi - targetX);
                    if (difference < smallestDifference) {
                        smallestDifference = difference;
                        nearestObject = obj;
                    }
                });
                return nearestObject;
            } else {
                const filteredArr = annotationType ? this.annotations.filter(obj => obj.type === annotationType) : this.annotations;
                if (filteredArr.length === 0) return null;
                let nearestObject = filteredArr[0];
                let smallestDifference = Math.abs(filteredArr[0].xi - targetX);
                filteredArr.forEach(obj => {
                    const difference = Math.abs(obj.xi - targetX);
                    if (difference < smallestDifference) {
                        smallestDifference = difference;
                        nearestObject = obj;
                    }
                });
                return nearestObject;
            }
        }

        getAnnotation(x, y) {
          // ONLY WHAT THE CLICK LANDED ON.
          //
          // An annotation is drawn as a bar centred on tgrid.Y(annotation.y), which is 0 for
          // an exon: the baseline. This used to compare the click's y against the TRACK's y
          // instead, which is a different quantity altogether, so in practice any click in
          // the column answered and the exon menu opened from empty space well above or
          // below the exon it claimed to be about. It also folded negative y onto positive,
          // which made a click as far below the line as the bar is above it look like a hit.
          //
          // The test is now the drawing's own: the distance from the click to the line this
          // particular annotation is drawn on, within half the bar plus a little slack.
          const selected = [];
          const xv = Math.floor(x);
          const band = this.annotationClickBand();
          for (const annotation of this.annotations) {
            if (!annotation.inAnnotation(xv)) continue;
            const ay = +annotation.y || 0;      // the line this annotation is drawn on
            if (Math.abs(y - ay) < band) selected.push(annotation);
          }
          return selected;
        }
        
        // THE DRAWN SHAPE, and never the row above it. The exon capsule is 14px tall
        // (exonWidth + 2 in flexigraph/gene-draw.js), centred on the line, so it occupies
        // 7px either side; the amino-acid letters are drawn at grid.Y(0.15), which at a
        // typical track scale is 6.9px up -- just inside the bar. A band of half the bar
        // therefore still catches a click aimed at the peptide row, so the band stops
        // short of that row: whichever is closer, the edge of the bar or the letters.
        // The bar is measured in pixels, because that is what the reader is aiming at,
        // and converted through the track's own grid so it holds at every zoom.
        annotationClickBand() {
          const BAR_PX = 14;          // the exon capsule, centred on the line
          const PEPTIDE_Y = 0.15;     // the amino-acid row, drawn at grid.Y(0.15)
          try {
            const g = this.grid || this.tgraph;
            const perUnit = Math.abs(g.screenHeight(1));
            if (perUnit > 0.0001) return Math.min((BAR_PX / 2) / perUnit, PEPTIDE_Y);
          } catch (e) { }
          return PEPTIDE_Y;                     // a grid that cannot say: still short of the peptide row
        }

        quickHighlightOligos() {
            console.log('debubg');
            for (let o of this.oligos) {
                o.highlight__ = true;
            }

            setTimeout(() => {
                for (let o of this.oligos) {
                    o.highlight__ = false;
                }

            }, 15000)

        }

        getLastTouched() {
            return new Date().now
        }

        getAnnotationX(x) {
            let selected = [];
            let xv = Math.floor(x);
            for (let annotation of this.annotations) {
                if (annotation.inAnnotation(xv)) {

                    selected.push(annotation);

                }
            }
            return selected;
        }

        removeDuplicateAnnotations() {
            let an = {};
            for (let o of this.annotations) {
                an[o.name] = o;
            }
            let nkey = Object.keys(an);
            this.annotations = [];
            for (let i of nkey) {
                this.annotations.push(an[i])
            }
            let selected = {};
            for (let sid of this.snpindels) {
                selected[sid.name] = sid;
            }
            this.snpindels = []
            let keys = Object.keys(selected);
            for (let k of keys) {
                this.snpindels.push(selected[k])
            }
        }

        removeDuplicateSnps() {
            let selected = {};
            for (let sid of this.snpindels) {
                selected[sid.name] = sid;
            }
            this.snpindels = []
            let keys = Object.keys(selected);
            for (let k of keys) {
                this.snpindels.push(selected[k])
            }
        }

        getAnnotationsInRange(xstart, xend) {
            let selected = [];
            for (let o of this.annotations) {
                if (xstart <= o.xi && xend >= o.xf) {
                    selected.push(o);
                }
                else
                    if (o.inAnnotation(xstart) || o.inAnnotation(xend)) {
                        selected.push(o);

                    }
            }
            return selected;
        }

        getOligosInRange(xstart, xend) {
            let selected = [];
            for (let o of this.oligos) {
                if (xstart <= o.xi && xend >= o.xf) {
                    selected.push(o);
                }
                else
                    if (o.inAnnotation(xstart) || o.inAnnotation(xend)) {
                        selected.push(o);
                    }
            }
            return selected;
        }

        getSnpindelsInRange(xstart, xend, graph) {
            let selected = [];
            for (let sid of this.snpindels) {
                if (xstart <= sid.xi && xend >= sid.xf) {
                    selected.push(sid);
                }
                else
                    if (sid.inAnnotation(xstart, xend, this.grid, graph)) {
                        selected.push(sid);
                    }
            }
            return selected;
        }

        getOligo(x, y, graph) {
            let selected = [];

            for (let o of this.oligos) {
                if (o != null && o.over != null && graph != null)
                    if (o.over(x, y, graph, this.grid)) {
                        selected.push(o);
                    }
            }
            return selected;
        }

        getSelectedOligos() {
            let selected = [];
            for (let o of this.oligos) {
                if (o.selected)
                    selected.push(o);
            }
            return selected;
        }

        // REFUSE A FEATURE THERE IS NO HIGHLIGHTER FOR, out loud, rather than storing
        // undefined under its name. Storing it meant the menu entry ran, the canvas
        // repainted and nothing changed, with the track then claiming to be highlighting
        // something it cannot draw -- a quiet nothing is the hardest result to tell from a
        // bug. Returns whether anything is now highlighted so the caller can say which.
        highlightFeature(feature_type, feature) {
            let key = feature_type + '.' + feature;
            let hl = highlighters[key];
            if (typeof hl !== 'function') return false;
            this.highlight_features[key] = hl;
            return true;
        }

        // Which feature names this track can actually highlight. One list, read off the
        // highlighters themselves, so a menu built from it cannot offer a row that does
        // nothing.
        highlightableFeatures(feature_type) {
            const pre = (feature_type || 'annotations') + '.';
            return Object.keys(highlighters || {})
                .filter((k) => k.indexOf(pre) === 0)
                .map((k) => k.slice(pre.length));
        }

        clearHighlights() {
            this.markend - 1
            this.highlight_features = {}
            for (let s of this.snpindels) {
                s.highlight = false;
            }
            for (let o of this.oligos) {
                o.highlight__ = false;
            }
        }

        getSnpindel(x, y) {
            if (y < 0) {
                y = y * (-1)
            }
            let selected = [];
            let yv = Math.floor(y);
            let xv = this.xi + x;
            for (let sid of this.snpindels) {
                if (sid.inAnnotation(xv)) {

                    selected.push(sid);
                }
            }
            return selected;
        }

        async fetchSnpindel(x, y, range) {

            let phaseSelect = null;
            if (y !== null && y < 0) {
                phaseSelect = 0;
            } else if (y !== null && y >= 0) {
                phaseSelect = 1;
            }

            let closest = null;
            let closestdist = null;
            for (let sid of this.snpindels) {

                if (sid.phase == phaseSelect || phaseSelect === null) {
                    let dist = Math.min(Math.abs(sid.xi - x), Math.abs(sid.xf - x));
                    if (dist < range) {
                        if (closest && closestdist && dist < closestdist) {
                            closest = sid;
                            closestdist = dist;
                        } else if (closest === null) {
                            closest = sid;
                            closestdist = dist;
                        }
                    }

                }
            }
            return closest;
        }

        async neighborSnpindel(snpindel, range, phase) {

            let neighbors = [];
            for (let sid of this.snpindels) {
                if (sid.id != snpindel.id && sid.phase == snpindel.phase && phase == 1) {

                    let dist = Math.min(Math.abs(sid.xi - snpindel.xf), Math.abs(sid.xf - snpindel.xi), Math.abs(sid.xi - snpindel.xi));
                    if (dist < range) {
                        neighbors.push(sid);
                    }
                } else if (sid.id != snpindel.id && sid.phase != snpindel.phase && phase == 0) {
                    let dist = Math.min(Math.abs(sid.xi - snpindel.xf), Math.abs(sid.xf - snpindel.xi), Math.abs(sid.xi - snpindel.xi));
                    if (dist < range) {
                        neighbors.push(sid)
                    }
                }
            }
            return neighbors;
        }

        async phasesnpindels(phase) {
            let variants_phase = [];
            let variants_alt = [];
            let opp = null;

            for (let sid of this.snpindels) {

                if (sid.phase == phase) {

                    opp = await this.neighborSnpindel(sid, 30, 0);
                    if (opp.length == 0) {
                        variants_phase.push(sid);
                    } else {
                        let hasopp = 0;
                        for (let o of opp) {
                            if (o.xi == sid.xi && o.alternate0 == sid.alternate0) {
                                hasopp = 1;
                                break;
                            }
                        }
                        if (!hasopp) {
                            variants_phase.push(sid);
                        }
                    }

                } else if (sid.phase != phase) {
                    opp = await this.neighborSnpindel(sid, 30, 0);

                    if (opp.length == 0) {
                        variants_alt.push(sid)
                    } else {
                        let hasopp = 0;
                        for (let o of opp) {
                            if (o.xi == sid.xi && o.alternate0 == sid.alternate0) {
                                hasopp = 1;
                                break;
                            }
                        }
                        if (!hasopp) {
                            variants_alt.push(sid);
                        }
                    }

                }
            }
            return [variants_phase, variants_alt];
        }

        liftSnpindels() {

            let mapConverter = {};
            if (this.trackRef.genomeMap && this.trackRef.genomeMap.length > 0) {
                this.trackRef.genomeMap.forEach((element, index) => {

                    mapConverter[element] = index;
                });

                if (this.trackRef.track.snpindels && this.trackRef.track.snpindels.length > 0) {
                    for (let sid of this.trackRef.track.snpindels) {

                        if (this.trackRef.genomeMap.includes(sid.xi)) {
                            let _sid = new SnpIndel(sid.type, mapConverter[sid.xi], sid.reference, sid.alternate, sid.phase, sid.transcriptStrand, sid.id + '*');

                            _sid.name = sid.name;

                            this.addsnpindel(_sid);

                        } else if (this.trackRef.genomeMap.includes(sid.xf)) {
                            let _sid = new SnpIndel(sid.type, mapConverter[sid.xf - sid.reference.length], sid.reference, sid.alternate, sid.phase, sid.transcriptStrand, sid.id + '*');
                            _sid.name = sid.name;

                            this.addsnpindel(_sid);
                        }
                    }
                }
            }

        }

        liftLayers() {

            let mapConverter = {};
            if (this.trackRef.genomeMap && this.trackRef.genomeMap.length > 0) {
                this.trackRef.genomeMap.forEach((element, index) => {

                    mapConverter[element] = index;
                });
                if (this.trackRef.track.track_layers && this.trackRef.track.track_layers.length > 0) {
                    for (let tl of this.trackRef.track.track_layers) {
                        let ttl = Object.assign(new TrackLayer(), tl)
                        let interval = []
                        for (let sid of tl.intervals) {
                            if (this.trackRef.genomeMap.includes(sid.x1) && this.trackRef.genomeMap.includes(sid.x2)) {
                                interval.push({ x1: mapConverter[sid.x1], x2: mapConverter[sid.x2], t: sid.t })
                            }
                        }
                        ttl.intervals = interval;
                        this.addLayer(ttl, { quiet: true })
                    }
                }
            }

        }

        liftPlots() {
            let mapConverter = {};
            if (this.trackRef.genomeMap && this.trackRef.genomeMap.length > 0) {
                this.trackRef.genomeMap.forEach((element, index) => {
                    mapConverter[element] = index;
                });

                console.log('debubg');
                if (this.trackRef.track.plots && this.trackRef.track.plots.length > 0) {
                    for (let sid of this.trackRef.track.plots) {
                        if (this.trackRef.genomeMap.includes(sid.x)) {

                            if (sid.mg != null) {
                                let tp = Object.assign(new TrackPlot(), sid)
                                let amg = Object.assign(new MGrid(), sid.mg);
                                tp.mg = amg;
                                tp.x = mapConverter[tp.x]

                                this.plots.push(tp)
                            } else {
                                let tp = Object.assign(new Barchart(), sid)
                                tp.x = mapConverter[tp.x]

                                this.plots.push(tp)
                            }

                        }
                    }
                }
            }
        }

        liftCompounds() {
            let mapConverter = {};
            if (this.trackRef.genomeMap && this.trackRef.genomeMap.length > 0) {
                this.trackRef.genomeMap.forEach((element, index) => {
                    mapConverter[element] = index;
                });

                if (this.trackRef.track.oligos && this.trackRef.track.oligos.length > 0) {
                    for (let sid of this.trackRef.track.oligos) {
                        if (this.trackRef.genomeMap.includes(sid.xi) && this.trackRef.genomeMap.includes(sid.xf)) {
                            let ostring = JSON.parse(JSON.stringify(sid));

                            let ob = Object.assign(new Oligo(), ostring)
                            ob.xi = mapConverter[ob.xi]
                            ob.xf = mapConverter[ob.xf]

                            this.addOligo(ob)
                        }
                    }
                }
            }
        }

        addGFF(gff) {
            let lines = gff.split('\n')
            for (let line of lines) {
                let tabs = line.split(/\s+/g);
                let chrom = tabs[0]
                let source = tabs[1]
                let name = tabs[2]
                let start = +tabs[3]
                let end = +tabs[4]
                let score = tabs[5]
                let strand = tabs[6]
                let phase = tabs[7]
                let attributes = tabs[8]
                if (start === undefined)
                    console.log('debubg');

                let tr = new Annotation(name, name, start, end, strand, attributes);
                this.annotations.push(tr)
            }
        }

        add(annotation) {
            this.annotations.push(annotation)
        }
        setAnnotation(annotation) {
            for (let a of this.annotations) {
                if (a.name.toLowerCase() === annotation.name.toLowerCase()) {
                    return;
                }
            }
            this.annotations.push(annotation)
        }

        gitVisibleTrackRange(__graph) {
            let graph = __graph.graph;
            let gwcxs = graph.Xwc(0);
            if (!isFinite(gwcxs))
                return -1;

            let gwcxf = graph.Xwc(0 + graph.width);
            if (!isFinite(gwcxf))
                return -1;
            let twcxs = this.grid.Xwc(gwcxs - 2 * this.grid.xi);
            let twcxf = this.grid.Xwc(gwcxf - 2 * this.grid.xi);
            let startIndex = Math.floor(twcxs);
            let endIndex = Math.floor(twcxf);
            return {
                start: startIndex,
                end: endIndex
            }
        }

        getVisibleOligos(start, end) {
            let o = [];
            for (let oligo of this.oligos) {

                if (oligo.y >= this.grid.ymax) {
                    this.grid.ymax = oligo.y + 0.111;
                }

                if ((oligo.xi >= start && oligo.xf < end) ||
                    (oligo.xf <= end && oligo.xf > start) ||
                    (oligo.xi < end && oligo.xi >= start) ||
                    (oligo.xi < start && oligo.xf > end)) {
                    o.push(oligo)
                }
            }
            return o;
        }

        getVisibleSNPs(start, end) {
            let o = [];
            for (let snp of this.snpindels) {
                if ((snp.xi >= start && snp.xi < end) ||
                    (snp.xf >= start && snp.xf < end)) {
                    o.push(snp)
                }
            }

            return o;
        }

        removeTracksLayersWhereNameStartsWith(name) {
            this.track_layers = this.track_layers.filter(tt => {
                if (tt.name) {
                    console.log(" ttn ame " + tt.name);
                    return !tt.name.toLowerCase().trim().startsWith(name.trim().toLowerCase());
                }
                return true;
            });
        }
        removeTrack(tl) {
            this.track_layers = this.track_layers.filter(tt => {
                if (tt === tl) {
                    return false;
                }
                return true;
            });
        }

        removeTrackLayers() {
            this.track_layers = []
        }

        getTrackOligosXY(xi, xf, yi, yf) {
            let o = [];
            for (let oligo of this.oligos) {
                if ((this.grid.X(oligo.xi) >= xi && this.grid.X(oligo.xf) < xf) ||
                    (this.grid.X(oligo.xf) <= xf && this.grid.X(oligo.xf) > xi) ||
                    (this.grid.X(oligo.xi) < xf && this.grid.X(oligo.xi) >= xi) ||
                    (this.grid.X(oligo.xi) < xi && this.grid.X(oligo.xf) > xf)) {
                    o.push(oligo)
                }
            }

            let o2 = []
            for (let oligo of o) {
                let gy = this.grid.Y(oligo.y);
                if (gy > yi && gy < yf) {
                    o2.push(oligo)
                }
            }
            return o2;
        }

        // A SPLICING PREDICTION IS ABOUT A SEQUENCE, so editing the sequence invalidates it.
        // Nothing used to say so: the sashimi layer (baja/bio/splicing/splicing-profile.js)
        // holds junction coordinates and PSI values computed from the sequence as it was,
        // and both mutators below rewrite that sequence without touching track_layers. The
        // plot then went on showing the old splicing pattern -- and after an indel its arcs
        // no longer even lined up with the bases, because adjustDownstreamAnnotations moves
        // annotations and knows nothing about layers.
        //
        // The layer is marked rather than removed: the old prediction is still the thing the
        // user asked for and worth seeing, it just must not be presented as current. The flag
        // has no leading underscore deliberately -- document JSON strips those, and a stale
        // layer that came back from a file claiming to be current would be the same bug again.
        markSplicingLayersStale() {
            let n = 0;
            try {
                for (const L of (this.track_layers || [])) {
                    if (!L) continue;
                    if (L.arc_type === 'SpliceSashimi' || L.data_type === 'splicing') {
                        L.staleSequence = true; n++;
                    }
                }
            } catch (e) { }
            return n;
        }

        mutateTrackWithSingleMutation(mutation) {
            this.markSplicingLayersStale();
            if (this.strand < 0) {
                if (mutation.sequence != null && mutation.sequence != undefined) {
                    if (mutation.xi <= mutation.xf) {

                        this.sequence = this.sequence.substring(0, mutation.xi - this.xi) + mutation.sequence +
                            this.sequence.substring(mutation.xf - this.xi);

                    } else {
                        this.sequence = this.sequence.substring(0, mutation.xi) + mutation.sequence +
                            this.sequence.substring(mutation.xi - this.xi);
                    }
                    if (Math.abs(mutation.reference.length - mutation.sequence.length) != 0) {
                        this.markend = this.markstart + mutation.sequence.length;
                        this.adjustDownstreamAnnotations(mutation.xi, mutation.xf, mutation.sequence.length - mutation.reference.length)
                    }
                } else if (mutation.alternate) {
                    if (mutation.xi <= mutation.xf) {
                        this.sequence = this.sequence.substring(0, mutation.xi - this.xi) + mutation.alternate + this.sequence.substring(mutation.xf - this.xi);
                    } else {
                        this.sequence = this.sequence.substring(0, mutation.xi) + mutation.alternate + this.sequence.substring(mutation.xi - this.xi);
                        if (Math.abs(mutation.reference.length - mutation.sequence.length) != 0) {
                            this.adjustDownstreamAnnotations(mutation.xi, mutation.xf, mutation.sequence.length - mutation.reference.length)
                        }
                    }
                }

            } else {
                if (mutation.alternate != null && mutation.alternate != undefined) {
                    if (mutation.xi <= mutation.xf) {
                        this.sequence = this.sequence.substring(0, mutation.xi - this.xi) + mutation.alternate + this.sequence.substring(mutation.xf - this.xi);
                    } else {
                        this.sequence = this.sequence.substring(0, mutation.xi) + mutation.alternate + this.sequence.substring(mutation.xi - this.xi);
                    }
                    if (Math.abs(mutation.reference.length - mutation.alternate.length) != 0) {
                        this.adjustDownstreamAnnotations(mutation.xi, mutation.xf, mutation.alternate.length - mutation.reference.length)
                    }
                }
            }
        }

        mutateTrack(phase) {
            this.markSplicingLayersStale();

            let mutations = this.snpindels.filter(snp => snp.phase === phase);
            mutations.sort((a, b) => b.xi - a.xi);
            mutations.forEach(mutation => {

                if (this.strand < 0 && mutation.transcriptStrand < 0) {
                    if (mutation.sequence != null && mutation.sequence != undefined) {
                        if (mutation.xi <= mutation.xf) {
                            this.sequence = this.sequence.substring(0, mutation.xi - this.xi) + mutation.sequence + this.sequence.substring(mutation.xf - this.xi);
                        } else {
                            this.sequence = this.sequence.substring(0, mutation.xi) + mutation.sequence + this.sequence.substring(mutation.xi - this.xi);
                        }
                        if (Math.abs(mutation.reference.length - mutation.sequence.length) != 0) {
                            this.adjustDownstreamAnnotations(mutation.xi, mutation.xf, mutation.sequence.length - mutation.reference.length)
                        }
                    } else if (mutation.alternate) {
                        if (mutation.xi <= mutation.xf) {
                            this.sequence = this.sequence.substring(0, mutation.xi - this.xi) + mutation.alternate + this.sequence.substring(mutation.xf - this.xi);
                        } else {
                            this.sequence = this.sequence.substring(0, mutation.xi) + mutation.alternate + this.sequence.substring(mutation.xi - this.xi);
                            if (Math.abs(mutation.reference.length - mutation.sequence.length) != 0) {
                                this.adjustDownstreamAnnotations(mutation.xi, mutation.xf, mutation.sequence.length - mutation.reference.length)
                            }
                        }
                    }

                } else {
                    if (mutation.alternate != null && mutation.alternate != undefined) {
                        if (mutation.xi <= mutation.xf) {
                            this.sequence = this.sequence.substring(0, mutation.xi - this.xi) + mutation.alternate + this.sequence.substring(mutation.xf - this.xi);
                        } else {
                            this.sequence = this.sequence.substring(0, mutation.xi) + mutation.alternate + this.sequence.substring(mutation.xi - this.xi);
                        }
                        if (Math.abs(mutation.reference.length - mutation.alternate.length) != 0) {
                            this.adjustDownstreamAnnotations(mutation.xi, mutation.xf, mutation.alternate.length - mutation.reference.length)
                        }
                    }
                }
            });
        }
        adjustDownstreamAnnotations(start, index, length) {
            let remove_annotations = []
            for (let annotation of this.annotations) {
                if (this.strand >= 0) {

                    if (annotation.xi >= start && annotation.xf < index && Math.abs(annotation.xf - annotation.xi) < Math.abs(length)) {
                        remove_annotations.push(annotation)
                    } else {
                        if (annotation.xi > index) {
                            annotation.xi += length;
                            annotation.xf += length;
                        } else if (annotation.xf > index) {
                            annotation.xf += length;
                        }
                    }
                } else {

                    if (annotation.xi >= start && annotation.xf < index && Math.abs(annotation.xf - annotation.xi) < Math.abs(length)) {
                        remove_annotations.push(annotation)
                    } else {

                        if (annotation.xf >= index) {
                            annotation.xf += length;
                        }
                        if (annotation.xi >= index) {
                            annotation.xi += length;
                        }
                    }

                }

            }

            for (let annotation of this.annotations) {
                if (annotation.xi < this.xi) {
                    this.xi = annotation.xi;
                    this.grid.xmin = this.xi - 1;
                }
                if (annotation.xf > this.xf) {
                    this.xf = annotation.xf;
                    this.grid.xmax = this.xf + 1;
                }
            }

            for (let r of remove_annotations) {
                this.removeAnnotation(r);
            }

            this.grid.width = this.sequence.length + 1;
            this.grid.xmax = this.grid.xmax + 1;
            this.grid.rescale();
        }

        getVisibleOligosXY(start, end, ymin, ymax) {
            let o = [];
            start = +start;
            end = +end;
            for (let oligo of this.oligos) {
                if ((oligo.xi >= start && oligo.xf < end) ||
                    (oligo.xf <= end && oligo.xf > start) ||
                    (oligo.xi < end && oligo.xi >= start) ||
                    (oligo.xi < start && oligo.xf > end)) {
                    o.push(oligo)
                }
            }

            let o2 = []
            for (let oligo of o) {
                let gy = oligo.y;

                if (gy >= ymin && gy < ymax) {
                    o2.push(oligo)
                }
            }
            return o2;
        }

        select() {
            this.showResizeBar = true;
        }
        selectTrackAndSeq() {
            this.select();
            this.markstart = this.grid.xmin;
            this.markend = this.grid.xmax;

        }
        deselect() {
            this.showResizeBar = false;
            this.markend = null;
            this.markstart = null;
            this.marks = [];
        }

        // EVERY SELECTED REGION, first one first.
        //
        // The order is the order they were made, because an operation that can only act on
        // one of them acts on the first, and that is a rule someone can hold in their head.
        getSelectedRanges() {
            const out = [];
            const add = (a, b) => {
                const s = Math.min(+a, +b), e = Math.max(+a, +b);
                if (!isFinite(s) || !isFinite(e) || e <= s || s < 0) return;
                for (const r of out) { if (r.start === s && r.end === e) return; }
                out.push({ start: s, end: e });
            };
            if (this.markstart != null && this.markend != null) add(this.markstart, this.markend);
            for (const m of (this.marks || [])) { if (m) add(m.start, m.end); }
            return out;
        }

        hasSelection() { return this.getSelectedRanges().length > 0; }

        // ADD A REGION TO WHAT IS ALREADY SELECTED.
        //
        // With nothing selected yet this fills markstart/markend, so a first "add" behaves
        // as an ordinary selection rather than leaving the primary empty and the region
        // hiding in the list where single-range callers cannot see it.
        //
        // A region that touches or overlaps one already selected is MERGED into it rather
        // than kept beside it: two ranges sharing a base would draw two sets of grab heads
        // over the same stretch, and an operation iterating the ranges would count that
        // sequence twice.
        addMark(start, end) {
            let s = Math.min(+start, +end), e = Math.max(+start, +end);
            if (!isFinite(s) || !isFinite(e) || e <= s) return false;
            if (s < 0) s = 0;
            if (this.markstart == null || this.markend == null || this.markend <= this.markstart) {
                this.markstart = s; this.markend = e;
                this.marks = [];
                return true;
            }
            if (!Array.isArray(this.marks)) this.marks = [];

            // Merge against the primary first: it is the one every other reader sees, so a
            // region that extends it has to extend IT and not sit in the list beside it.
            if (s <= this.markend && e >= this.markstart) {
                this.markstart = Math.min(this.markstart, s);
                this.markend = Math.max(this.markend, e);
                this.__mergeMarks();
                return true;
            }
            for (const m of this.marks) {
                if (!m) continue;
                if (s <= m.end && e >= m.start) {
                    m.start = Math.min(m.start, s); m.end = Math.max(m.end, e);
                    this.__mergeMarks();
                    return true;
                }
            }
            this.marks.push({ start: s, end: e });
            return true;
        }

        // Run after any merge, because joining two regions can bring a third into contact
        // with the result.
        __mergeMarks() {
            if (!Array.isArray(this.marks) || !this.marks.length) return;
            const all = this.marks.filter((m) => m && isFinite(m.start) && isFinite(m.end) && m.end > m.start)
                .sort((a, b) => a.start - b.start);
            const kept = [];
            for (const m of all) {
                if (this.markstart != null && this.markend != null
                    && m.start <= this.markend && m.end >= this.markstart) {
                    this.markstart = Math.min(this.markstart, m.start);
                    this.markend = Math.max(this.markend, m.end);
                    continue;
                }
                const last = kept[kept.length - 1];
                if (last && m.start <= last.end) { last.end = Math.max(last.end, m.end); continue; }
                kept.push({ start: m.start, end: m.end });
            }
            this.marks = kept;
        }

        // Back to one region, keeping the first. Used when a plain (non-adding) selection is
        // made: that is a new selection, not an addition to the old one.
        keepOneMark() { this.marks = []; }

        selectedLength() {
            let n = 0;
            for (const r of this.getSelectedRanges()) n += (r.end - r.start);
            return n;
        }

        removeAnnotationsByCount(count) {
            const nameCounts = {};
            this.annotations.forEach(annotation => {
                if (nameCounts[annotation.name]) {
                    nameCounts[annotation.name]++;
                } else {
                    nameCounts[annotation.name] = 1;
                }
            });

            this.annotations = this.annotations.filter(annotation => nameCounts[annotation.name] != count);
        }

        removeAnnotation(annotation) {
            const index = this.annotations.indexOf(annotation);
            if (index > -1) {
                this.annotations.splice(index, 1);
            }
        }
        removeStructure(structure) {
            const index = this.structures.indexOf(structure);
            if (index > -1) {
                this.structures.splice(index, 1);
            }
        }
        removeAnnotationByType(type) {
            let nannotations = []
            for (let a of this.annotations) {
                if (a.type.toLowerCase() === type.toLowerCase()) {

                } else {
                    nannotations.push(a);
                }
            }
            this.annotations = nannotations;
        }

        setORFColor(mode) {
            codon_colors.mode = mode;
        }

        removeOligos(oligosToRemove, comparator) {
            console.log('debubg');
            if (!comparator) {
                comparator = (a, b) => a.id === b.id;
            }
            this.oligos = this.oligos.filter(oligo => {
                return !oligosToRemove.some(oligoToRemove => comparator(oligo, oligoToRemove));
            });
        }

        removeOligo(oligo) {
            const index = this.oligos.indexOf(oligo);
            if (index >= 0)
                this.oligos.splice(index, 1)
        }
        removeOligosOfType(typeToRemove) {
            this.oligos = this.oligos.filter(obj => obj.type !== typeToRemove);
        }
        countOligosOfType(typeValue) {
            return this.oligos.reduce((count, obj) => {
                if (obj.type === typeValue) {
                    return count + 1;
                }
                return count;
            }, 0);
        }
        getExonCountVisible() {
            for (let a of this.annotations) {
                if (a.showIndex) {
                    return true;
                }
            }
            return false;
        }

        showExonIndicies() {
            for (let a of this.annotations) {
                if (a.showIndex != null) {
                    a.showIndex = true;
                }
            }
        }
        hideExonIndicies() {
            for (let a of this.annotations) {
                if (a.showIndex != null) {
                    a.showIndex = false;
                }
            }
        }

        getKB() {
            if (this.sequence) {
                const lengthInBP = this.sequence.length;
                const lengthInKB = Math.floor(lengthInBP / 1000);
                return lengthInKB;
            } else {
                return 0;
            }
        }

        highlight(xi, xf) {
            if (this.markstart < 0) {
                this.markstart = 0;
            }
            this.markstart = xi;
            if (xf > this.xf) {
                this.markend - 1;

            } else {
                this.markend = xf;
            }
        }

        ffont = "11px Verdana";
        marktime = null;
        detail_ffont = "16px Verdana";
        detail_ffont_large = "26px Verdana";
        detail_ffont4 = "18px Verdana";
        detail_ffont2 = "15px Verdana";
        detail_ffont3 = "13px Verdana";
        detail_ffont6 = "11px Verdana";
        detail_ffont7 = "9px Verdana";

        getSelectedPoints() {
            return [];
        }

        deselectIt() {

        }
        selectIt() {

            console.log(" select it ")

        }

        inButtons(x, y, pt) {
            console.log(" in buttons ?")
            this.highlightbutton = null;

            let b = this.getButtonAt(x, y, pt)
            if (b && b.button) {
                this.highlightbutton = b.button.name;

                return true;
            }
            else {
                return false;
            }
        }

        clk_drag(pt) {
            if (!pt) {
                return;
            }

            this.selectIt()
            if (pt.wbid != null && pt.wbid === 'click_and_drag' + this.name) {
                return;
            }

            let keydown = (event) => {
                if (event.ctrlKey && event.key !== 'Control') {
                    return;
                }
                if (event.key == 'Control') {
                    return;
                }
                if (event.key === 'Backspace') {
                }
                else if (event.key === 'Enter') {
                }
                if (event.key === 'Tab') {
                }
                else if (event.key === 'Delete') {
                }
                if (/^[a-zA-Z0-9!.\-%$*&#@()[\]{}_ :,=\/+*^]$/.test(event.key)) {
                }

            }

            let px = 0;
            let py = 0;
            let md = false;

            let mouseDownListener = async (x, y) => {
                if (this.inButtons(x, y, pt)) {
                    return
                }
                md = true;
                px = this.grid.Xwc(pt.grid.Xwc(x) - this.grid.xi * 2);
                py = this.grid.Ywc(pt.grid.Ywc(y));
                this.markstart = px;
            };

            let mouseMoveListener = async (x, y) => {
                this.selectIt();
                if (this.inButtons(x, y, pt)) {
                    return;
                }
                if (md) {
                    let nx = this.grid.Xwc(pt.grid.Xwc(x) - this.grid.xi * 2);
                    let xd = nx - px;
                    let yd = py - this.grid.Ywc(pt.grid.Ywc(y));
                    pt.grid.rescale();
                    this.markend = nx;
                }

            }
            let mouseUpListener = async (x, y) => {
                px = 0;
                py = 0;
                md = false;
                let mmx = pt.grid.Xwc(x);
                let mmy = pt.grid.Ywc(y);
                let scx = x;
                let scy = y;
                this.grid.rescale();
                let sel = []

                let bb = this.getButtonAt(x, y, pt)
                if (bb) {
                    bb.button.action(pt)
                }

            }

            let t = {
                id: 'click_and_drag' + this.name,
                mouseMoveListener: mouseMoveListener,
                mouseUpListener: mouseUpListener,
                mouseDownListener: mouseDownListener,
                keydown: keydown,
                init: () => {
                },
                close: () => {
                },
                priority: true,
                draw: (grid, ctx) => {
                },
                menuManager: null,
                smenu: null
            }
            if (pt && pt.wb)
                pt.wb(t)
        }

        getWidth() {
            return this.grid.width;
        }
        getHeight() {
            return this.grid.height;
        }

        margin = { top: -25, right: 0, bottom: 0, left: 0 };

        inside(grid, x, y, convert) {
            grid.rescale();
            let screen_width = grid.screenWidth(this.getWidth());
            let screen_height = grid.screenHeight(this.getHeight())
            let scx = grid.X(x)
            let scy = grid.Y(y) + screen_height
            let _scy = grid.Y(this.grid.yi);
            let _sc = grid.X(this.grid.xi);
            if (scx > _sc - this.margin.left && scx < _sc + screen_width + this.margin.right) {
                if (scy > _scy + this.margin.top &&
                    scy < _scy + screen_height + this.margin.bottom) {
                    return true;
                }
            }
            return false;
        }

        async drawPlot(plateTrack, ctx) {
            const graph = plateTrack.grid;

            let deg = 0;
            if (this.strand === (-1) || this.strand === '-1') {
                deg = 3.14159;
            }
            let y = 0;

            this.grid.ymax = -100;
            this.grid.ymin = 100

            if (this.grid.xi == NaN) {
                this.grid.xi = 0;
                this.grid.yi = 0;

                this.grid.xmin = this.xi;
                this.grid.xmax = this.xf;
                this.grid.setInset(0, 0)
                this.grid.yi = this.y + 1;
                this.grid.setymin(-100);
                this.grid.setymax(100);
            }
            graph.rescale();
            this.grid.rescale();
            // GREYING THE LAYERS THAT ARE NOT THE ONE BEING LOOKED AT. A track carrying a PSI
            // layer, an acceptor layer and two domain layers is four pictures drawn on top
            // of each other, and the only way to read one of them was to delete the rest and
            // run them again. A muted layer still draws -- it is the context that makes the
            // focused one mean anything -- through a grayscale filter at low opacity.
            //
            // The filter is the lever rather than globalAlpha because a painter sets its own
            // alpha all the time and would overwrite it; none of them set ctx.filter. It is
            // put on around the layer's own draw and taken off after, so a painter that
            // saves and restores internally cannot leak it onto whatever is drawn next.
            //
            // A GLOW IS THE LAYER DRAWN TWICE: once blurred underneath as a halo, then
            // normally on top. Done that way because the painters are not ours to change --
            // a shadow set here is cleared by the first painter that sets its own -- and
            // because a halo of the layer's own shape glows the BLOCKS, which is what is
            // being pointed at, rather than putting a box around the track.
            const __glowing = (l) => {
                try { return !!(l && l.glowUntil && Date.now() < l.glowUntil); } catch (e) { return false; }
            };
            // A HALO COSTS A SECOND PASS OVER THE LAYER, every frame, for as long as it
            // breathes. On a layer of a few bands that is nothing; on a coverage track of
            // tens of thousands of points it is a canvas that stutters for six seconds
            // right after the thing it is meant to be showing off. Past the limit the glow
            // is simply skipped: a heavy layer is big enough to find without one.
            const __tooBigToGlow = (l) => {
                try {
                    let n = 0;
                    for (const k of ['intervals', 'junctions', 'points', 'plots', 'polygonpts']) {
                        const v = l[k];
                        if (Array.isArray(v)) n += v.length;
                        if (n > 4000) return true;
                    }
                    return false;
                } catch (e) { return false; }
            };
            // A SHADOW LIFTS A LAYER OFF THE TRACK. Greying the others says which layer to
            // read; this says the thing is ON TOP of the picture rather than part of it,
            // which is what makes a band on a crowded track findable at a glance. Drawn the
            // same way as the halo and for the same reason: an offset, blurred, blackened
            // pass of the layer's OWN shapes, so the shadow is the shape of the items and
            // not a rectangle behind the layer.
            const __popping = (l) => {
                try { return !!(l && l.pop) && !__tooBigToGlow(l); } catch (e) { return false; }
            };
            const __drawLayer = async (l) => {
                const mute = !!(l && l.muted);
                const glow = __glowing(l) && !__tooBigToGlow(l);
                const pop = !mute && __popping(l);
                let had = 'none';
                try { had = ctx.filter || 'none'; } catch (e) { had = 'none'; }
                if (pop) {
                    const a0 = ctx.globalAlpha;
                    try {
                        ctx.save();
                        ctx.translate(2, 3);
                        ctx.filter = 'blur(3px) brightness(0) saturate(0)';
                        ctx.globalAlpha = 0.38;
                        await l.drawPlot(plateTrack, this, ctx);
                    } catch (e) { }
                    try { ctx.restore(); ctx.filter = had; ctx.globalAlpha = a0; } catch (e) { }
                }
                if (glow) {
                    // Breathing rather than steady, because a static halo reads as part of
                    // the drawing and a moving one reads as "look here". One cycle a second.
                    const phase = (Date.now() % 1000) / 1000;
                    const pulse = 0.45 + 0.35 * Math.sin(phase * 2 * Math.PI);
                    const a0 = ctx.globalAlpha;
                    try {
                        ctx.filter = 'blur(5px) saturate(1.6)';
                        ctx.globalAlpha = pulse;
                        await l.drawPlot(plateTrack, this, ctx);
                    } catch (e) { }
                    try { ctx.filter = had; ctx.globalAlpha = a0; } catch (e) { }
                    // Keep the canvas coming back while it breathes; it stops when the
                    // layer stops glowing, so an idle canvas stays idle.
                    try { setTimeout(() => { try { if (graph && graph.wake) graph.wake(); } catch (e) { } }, 50); } catch (e) { }
                }
                if (!mute) { await l.drawPlot(plateTrack, this, ctx); return; }
                try { ctx.filter = 'grayscale(1) opacity(0.3)'; } catch (e) { }
                try { await l.drawPlot(plateTrack, this, ctx); }
                finally { try { ctx.filter = had; } catch (e) { } }
            };
            if (this.showLayers) {
                for (let l of this.track_layers) {
                    l.setXi(graph.X(this.grid.xi))
                    l.setYi(graph.Y(this.grid.yi))
                    l.setHeight(graph.screenHeight(this.grid.height));
                    l.setWidth(graph.screenWidth(this.grid.width))
                }

                let highlighted = null;
                for (let l of this.track_layers) {
                    let xi = l.getXi();
                    let w = l.getWidth();
                    let yi = l.getYi();
                    let h = l.getHeight();
                    if (xi > 0 && xi < graph.width || xi + w > 0 && xi + w < graph.width ||
                        xi < 0 && xi + w > graph.width || xi > 0 && xi + w < graph.width ||
                        yi > 0 && yi < graph.height || yi + h > 0 && yi + h < graph.height ||
                        yi < 0 && yi + h > graph.height || yi > 0 && yi + h < graph.height) {

                        if (!l.highlight)
                            await __drawLayer(l)
                        else {
                            highlighted = l;
                        }
                    }
                }
                if (highlighted != null) {
                    await __drawLayer(highlighted)
                }

            }
            let screencell = Math.abs(graph.screenWidth(this.grid.screenWidth(1)))
            let ystart = graph.Y(this.grid.yi)
            let yend = graph.screenHeight(this.grid.height)
            let trackScreenWidth = graph.screenWidth(this.grid.width)
            let gwcxs = graph.Xwc(0);
            let gwcxf = graph.Xwc(0 + graph.width);

            let twcxs = this.grid.Xwc(gwcxs);
            let twcxf = this.grid.Xwc(gwcxf);

            let visOligos = this.getVisibleOligos(twcxs, twcxf)
            let snpsv = []
            if (this.showSnpIndels)
                snpsv = this.getVisibleSNPs(twcxs, twcxf);
            if (this.highlightstart != null && this.highlightstart >= 0 && this.highlightend != null && this.highlightend > this.highlightstart) {
                const xCenter = (graph.X(this.highlightstart)) + graph.X((this.highlightend)) / 2;
                const yCenter = graph.Y(this.grid.yi + this.grid.height);
                const radius = (graph.X((this.highlightend)) - graph.X((this.highlightstart))) / 2;
                ctx.beginPath();
                ctx.strokeStyle = "cyan";
                ctx.lineWidth = 15;
                ctx.arc(xCenter, yCenter, radius, 0, Math.PI, true);
                ctx.stroke();
            }
            if (screencell > 5) {
                // ZERO IS A COORDINATE, NaN IS A FAULT. These asked whether the world
                // coordinate at each edge of the canvas is truthy, which is false for both,
                // so a view whose edge sits at world 0 silently stopped drawing.
                if (!isFinite(gwcxs))
                    return;
                if (!isFinite(gwcxf))
                    return;
                let twcxs = this.grid.Xwc(gwcxs - 2 * this.grid.xi);
                let twcxf = this.grid.Xwc(gwcxf - 2 * this.grid.xi);
                for (let index = Math.floor(twcxs); index < Math.floor(twcxf); index++) {
                    let color = 'lightGray'
                    if (this.sequence && index < this.sequence.length) {
                        let ch1 = this.sequence[index];

                        if (this.trackRef) {
                            let ch2 = this.trackRef.track.sequence[index]
                            if (ch1 == '-' || ch2 === '-') {
                                color = 'lightYellow';
                            }
                            else
                                if (ch1 != ch2) {
                                    color = 'red';
                                }

                            drawLine(ctx, graph.X(this.grid.X(index)), graph.Y(this.grid.Y(0)), graph.X(this.trackRef.track.grid.X(index)), graph.Y(this.trackRef.track.grid.Y(0)), color);
                        }
                    }
                }
            } else if (screencell > 0.005) {
                if (this.trackRef && this.trackRef.map && this.showTrackRefMap) {
                    let j = this.trackRef.map;
                    for (let index = Math.floor(twcxs); index < Math.floor(twcxf); index++) {
                        let jindex = j[index];
                        graph.drawDashedLine((index), this.grid.Y(0), this.trackRef.track.grid.X(jindex + this.trackRef.track.grid.getxmin()), this.trackRef.track.grid.Y(0), 'lightYellow');
                    }
                }
                for (let index = Math.floor(twcxs); index < Math.floor(twcxf); index++) {
                    let color = 'lightGray'
                    if (this.sequence != null && index < this.sequence.length) {
                        let ch1 = this.sequence[index]

                        if (this.trackRef && this.trackRef.map && this.trackRef.map.length >= 0) {

                            let j = this.trackRef.map;
                            let jindex = j[index];
                            let ch2 = this.trackRef.track.sequence[index]
                            if (ch1 == '-' || ch2 === '-') {
                                color = 'maroon';
                                drawLine(ctx, graph.X(this.grid.X(index)), graph.Y(this.grid.Y(0)), graph.X(this.trackRef.track.grid.X(jindex)), graph.Y(this.trackRef.track.grid.Y(0)), color);
                            }
                            else
                                if (ch1 != ch2) {

                                }
                        } else if (this.trackRef && this.trackRef.showMismatches) {
                            let ch2 = this.trackRef.track.sequence[index]
                            if (ch1 == '-' || ch2 === '-') {
                                color = 'darkGray';
                                drawLine(ctx, graph.X(this.grid.X(index)), graph.Y(this.grid.Y(0)), graph.X(this.trackRef.track.grid.X(index + this.trackRef.track.grid.getxmin())), graph.Y(this.trackRef.track.grid.Y(0)), color);
                            }
                            else
                                if (ch1 != ch2) {
                                    color = 'red';
                                    let xstart = (this.grid.getxmin() + index);
                                    let xend = this.trackRef.track.grid.X(index + this.trackRef.track.grid.getxmin());
                                    drawLine(ctx, graph.X(this.grid.X(xstart)), graph.Y(this.grid.Y(0)), graph.X(this.grid.X(xend)), graph.Y(this.trackRef.track.grid.Y(0)), color);
                                }
                        }
                    }

                }
            }
            this.grid.rescale();

            drawLine(ctx, graph.X(this.grid.X(this.xi)), graph.Y(this.grid.Y(0)) + 10, graph.X(this.grid.X(this.xf)), graph.Y(this.grid.Y(0)) + 10, 'magenta', 1, 'round')
            if (trackScreenWidth > 100 && screencell > 0.005) {

                let deg = 0;
                if (this.strand) {
                    if (this.strand === (-1) || this.strand === '-1') {
                        deg = 3.14159;
                    }
                    let increment = (this.xf - this.xi) / 5;
                    for (let incr = this.xi; incr < this.xf - increment; incr += increment) {
                        drawArrowhead(ctx, graph.X(this.grid.X((incr))) + 100, graph.Y((this.grid.Y(-20))), deg, 16, 20, 'rgba(0,20,200,0.3)')
                    }
                }
                if (this.strand >= 0) {
                    this.annotations = this.annotations.sort(function (a, b) { return parseFloat(a.xi) - parseFloat(b.xi) });
                } else {
                    this.annotations = this.annotations.sort(function (a, b) { return parseFloat(b.xi) - parseFloat(a.xi) });
                }

                let i = 1;
                let exonIndex = 0;
                let stopIndex = 0;
                let cstart = 0;
                let t = null;
                for (let a of this.annotations) {

                    a.xf = Math.floor(a.xf);
                    a.xi = Math.floor(a.xi);
                    if (a.type === 'Translation') {
                        stopIndex = Math.abs(Math.floor(a.gxf) - Math.floor(a.gxi));
                        t = a;
                    }
                }

                if (this.showAnnotaions) {
                    for (let a of this.annotations) {

                        a.gxi = Math.floor(a.gxi)
                        a.gxf = Math.floor(a.gxf)
                        a.xi = Math.floor(a.xi)
                        a.xf = Math.floor(a.xf)

                        if (a.type === 'Exon') {
                            a.index = i++;
                            await a.drawPlot(plateTrack, this, ctx);
                            if (screencell > 30 && exonIndex < stopIndex) {
                                if (this.strand < 0) {
                                    if (a.xf > t.xi && a.xi < t.xi) {
                                        cstart = t.xi;
                                        exonIndex = 1;
                                        for (let _i = t.xi - 1; _i >= a.xi; _i--) {
                                            drawString(ctx, '  ' + (exonIndex) + '  ', Math.floor(graph.X(this.grid.X(_i))), graph.Y(this.grid.Y(-0.05)), '', this.detail_ffont6);
                                            exonIndex++;
                                            if (exonIndex > stopIndex)
                                                break;

                                        }
                                    } else if (t.xf < a.xf && t.xf > a.xi) {
                                        for (let _i = a.xf; _i >= t.xf; _i--) {
                                            drawString(ctx, '  ' + (exonIndex) + '  ', Math.floor(graph.X(this.grid.X(_i))), graph.Y(this.grid.Y(-0.05)), 'lightRed', this.detail_ffont6);
                                            exonIndex++;
                                            if (exonIndex > stopIndex)
                                                break;

                                        }
                                    } else {
                                        for (let _i = a.xf; _i >= a.xi; _i--) {
                                            drawString(ctx, '  ' + (exonIndex) + '  ', Math.floor(graph.X(this.grid.X(_i))), graph.Y(this.grid.Y(-0.05)), 'lightRed', this.detail_ffont6);
                                            exonIndex++;
                                            if (exonIndex > stopIndex)
                                                break;

                                        }
                                    }
                                }
                                else {

                                    if (a.xf > t.xi && a.xi < t.xi) {
                                        exonIndex = 1;
                                        for (let _i = t.xi; _i <= a.xf; _i++) {
                                            drawString(ctx, '  ' + (exonIndex) + '  ', Math.floor(graph.X(this.grid.X(_i))), graph.Y(this.grid.Y(-0.05)), 'lightBlue', this.detail_ffont6);
                                            exonIndex++;
                                            if (exonIndex > stopIndex)
                                                break;
                                        }
                                    } else if (t.xf < a.xf && t.xf > a.xi) {
                                        for (let _i = a.xi; _i <= t.xf; _i++) {
                                            drawString(ctx, '  ' + (exonIndex) + '  ', Math.floor(graph.X(this.grid.X(_i))), graph.Y(this.grid.Y(-0.05)), 'lightBlue', this.detail_ffont6);
                                            exonIndex++;
                                            if (exonIndex > stopIndex)
                                                break;

                                        }
                                    } else {
                                        for (let _i = a.xi; _i <= a.xf; _i++) {
                                            drawString(ctx, '  ' + (exonIndex) + '  ', Math.floor(graph.X(this.grid.X(_i))), graph.Y(this.grid.Y(-0.05)), 'lightBlue', this.detail_ffont6);
                                            exonIndex++;
                                            if (exonIndex > stopIndex)
                                                break;

                                        }
                                    }

                                }
                            }
                            let offset = 0;

                            const totalPoints = 3;
                            const interval = Math.abs(a.xf - a.xi) / (totalPoints - 1);
                            if (screencell > 0.5) {
                                for (let i = 1; i < totalPoints - 1; i++) {
                                    let xvalue = a.xi + offset + i * interval;
                                    if (i === 0) {
                                        xvalue = a.xi + offset + i * interval;
                                    }
                                    drawArrowhead(ctx, graph.X(this.grid.X((xvalue))), graph.Y(this.grid.Y(10)), deg, 6, 4, 'rgba(100, 100, 200, 0.5)')
                                    drawArrowhead(ctx, graph.X(this.grid.X((xvalue))), graph.Y(this.grid.Y(10)), deg, 6, 4, 'rgba(100, 100, 200, 0.5)')
                                }
                            }
                        } else {
                            await a.drawPlot(plateTrack, this, ctx);
                        }

                    }
                }

                const groups = {};
                let annot = this.getAnnotationsInRange(twcxs - 10000, twcxf + 10000)
                annot.forEach(annotation => {
                    if (!groups[annotation.name]) {
                        groups[annotation.name] = [];
                    }
                    groups[annotation.name].push(annotation.xi);
                });
                if (this.showArc && typeof groups === 'object' && groups !== null && ctx && graph && this.grid) {
                    const groupNames = Object.keys(groups);
                    groupNames.forEach((name, index) => {
                        const xis = (Array.isArray(groups[name]) ? groups[name].slice() : []).sort((a, b) => a - b);
                        if (xis.length < 2) return;

                        const color = `hsl(${360 * index / groupNames.length}, 100%, 50%, 0.2)`;
                        let randy = 10;

                        for (let i = 0; i < xis.length - 1; i++) {
                            try {
                                const x1Raw = this.grid.X?.(xis[i]);
                                const x2Raw = this.grid.X?.(xis[i + 1]);
                                if (typeof x1Raw !== 'number' || typeof x2Raw !== 'number') continue;

                                const x1 = graph.X(x1Raw);
                                const x2 = graph.X(x2Raw);
                                const radius = (x2 - x1) / 2;

                                if (!isFinite(radius) || radius <= 0) continue;

                                const xCenter = (x1 + x2) / 2;
                                const yBase = this.grid.yi + this.grid.height;
                                const yCenter = graph.Y(yBase);

                                if (!isFinite(xCenter) || !isFinite(yCenter)) continue;

                                ctx.beginPath();
                                ctx.strokeStyle = color;
                                ctx.lineWidth = 1;
                                ctx.arc(xCenter, yCenter, radius, 0, Math.PI, true);
                                ctx.stroke();

                            } catch (err) {
                                console.warn(`Failed to draw arc for group "${name}" at index ${i}:`, err);
                            }
                        }
                    });

                }

                if (this.showPlots) {
                    for (let p of this.plots) {
                        p.draw(graph, this.grid)
                    }
                }
                let y = 0;

                if (ctx)
                    ctx.font = this.detail_ffont7;

                // The ONE place oligos/amplicons get drawn. A second loop further down (the
                // `screencell > 0.3` one, in the else-branch of the per-base detail block)
                // used to draw the very same objects in the SAME frame:
                //   screencell 1-5    both loops called draw()  -> the same graphic twice
                //   screencell 0.3-1  this called drawIcon(), that called draw()
                //                     -> two DIFFERENT graphics on one amplicon, which is the
                //                        magenta/blue rendering sitting on the green/red/
                //                        yellow one
                // That loop is now gone and this covers every band by itself.
                //
                // draw() also runs down to 0.3 px/base rather than 1, so the real rendering
                // survives further out instead of being swapped for the cheap icon partway.
                if (screencell > 0.3) {
                    for (let o of visOligos) {
                        o.showOfftargets = this.showOfftargets;
                        // Unguarded here, deliberately: one compound that throws would take
                        // the whole track's draw with it. Guarded AND reported, like track.js.
                        this.__stashGenomicSite(o);
                        try {
                            o.draw(graph, this.grid, y);
                        } catch (e) {
                            try {
                                const k = ((e && e.message) || ('' + e)) + ' | type=' + (o && o.type);
                                window.__bajaDrawErr = window.__bajaDrawErr || {};
                                if (!window.__bajaDrawErr[k]) {
                                    window.__bajaDrawErr[k] = 1;
                                    console.error('[track-flexi] compound draw failed —', o && o.name,
                                        '(type ' + (o && o.type) + ')', e);
                                }
                            } catch (e2) { }
                        }
                    }
                } else {
                    // Out past 0.3 px/base draw() is never called, so everything it paints --
                    // the compound's color and its labels included -- is this branch's job or
                    // it does not happen. Flagged compounds are collected here and labelled
                    // after the loop, so a label cannot be painted over by a compound drawn
                    // later.
                    const __flagged = [];
                    for (let o of visOligos) {

                        // Below ~0.3 px/base a 16-20mer gapmer is only a pixel or two wide, so
                        // the two end ticks land on the same pixel with nothing between them
                        // and read as a single stray vertical line. Draw the span too, so a
                        // short compound reads as a (small) bar instead.
                        const xa = graph.X(this.grid.X(o.xi));
                        const xb = graph.X(this.grid.X(o.xf));
                        const yy = graph.Y(this.grid.Y(o.y));
                        if (o.highlight__) {
                            graph.drawVerticalLineScreen(xa, yy, 2, o.highlight__, 1)
                            graph.drawVerticalLineScreen(xb, yy, 2, o.highlight__, 1)
                            drawLine(ctx, xa, yy, Math.max(xb, xa + 1), yy, o.highlight__, 1, 'round')
                        }
                        if (o.drawIcon)
                            o.drawIcon(graph, this.grid)
                        else
                            // IN THE COMPOUND'S OWN COLOR. This was a flat grey, so the one
                            // band where the score coloring matters most -- the whole design
                            // on screen at once, which is when you look for the bad ones --
                            // was the band that threw it away. A red compound was grey, and
                            // indistinguishable from a green one.
                            drawLine(ctx, xa, yy, Math.max(xb, xa + 1), yy,
                                (o.color || 'gray'), 1, 'round')
                        // ---- WHERE THE SELECTION IS, WHEN YOU CANNOT SEE THE COMPOUNDS ----
                        // Zoomed out to the whole design a compound is a pixel or two wide, so
                        // a selection of 43 out of 210 is invisible: the count says there is
                        // one and the canvas does not say where. Then the only way to find them
                        // is to zoom in somewhere and hope.
                        //
                        // So a selected compound gets a marker above the row -- a stem and a
                        // caret pointing down at it -- which survives being one pixel wide
                        // because it is drawn at a fixed size rather than scaled with the
                        // compound. Clusters then stand out as a row of carets and the gaps
                        // between them are real information: that is where to zoom to.
                        //
                        // Keyed on o.selected, which flexigraph/gene.js calls the source of
                        // truth for what is selected, rather than on highlight__ -- that one
                        // belongs to the lasso, whose __lassoSelection bookkeeping restores it,
                        // and setting it from elsewhere leaves compounds stuck highlighted.
                        if (o.selected) {
                            try {
                                const mx = Math.round((xa + xb) / 2) + 0.5;
                                const top = yy - 11, tip = yy - 4;
                                ctx.save();
                                ctx.shadowBlur = 0;
                                ctx.strokeStyle = '#ff8c42';     // the selection orange
                                ctx.lineWidth = 1.5;
                                ctx.beginPath();
                                ctx.moveTo(mx, top);
                                ctx.lineTo(mx, tip);
                                ctx.stroke();
                                ctx.beginPath();
                                ctx.moveTo(mx - 3, tip - 3);
                                ctx.lineTo(mx, tip);
                                ctx.lineTo(mx + 3, tip - 3);
                                ctx.stroke();
                                ctx.restore();
                            } catch (e) { try { ctx.restore(); } catch (e2) { } }
                        }
                        if (o.flagReason) __flagged.push({ o: o, x: (xa + xb) / 2, y: yy });
                        // Out here the compound is a pixel or two wide and draws no landing
                        // ring of its own -- draw() is not called at all -- so the track paints
                        // it. At this zoom the ring is the only thing that says where a
                        // just-designed compound landed, whatever modality it is.
                        this.__drawLandingBurst(graph, o, (xa + xb) / 2, yy);
                    }
                    this.__drawFlagLabels(graph, ctx, __flagged);

                }
            } else {
            }
            if ((screencell) > 5) {
                let x_world_start = (graph.X(-100));
                let x_world_end = (graph.width + 200);
                let tx_world_start = Math.floor(this.grid.Xwc(x_world_start - this.grid.xi * 2));
                let tx_world_end = Math.floor(this.grid.Xwc(x_world_end - this.grid.xi * 2));

                tx_world_start = 0;
                tx_world_end = this.sequence.length;

                if (tx_world_end < tx_world_start) {
                    let t = tx_world_end;
                    tx_world_end = tx_world_start;
                    tx_world_start = t;
                }
                if (this.sequence) {
                    let pseq = -1;

                    for (let index = Math.floor(tx_world_start); index < Math.floor(tx_world_end); index++) {

                        let seq_index = Math.floor(index - Math.floor(this.xi));

                        if (seq_index < this.sequence.length && this.sequence[seq_index]) {
                            if (screencell > 30 && screencell > 0.05) {

                                drawString(
                                    ctx,
                                    (this.grid.xmin + seq_index) + '',
                                    graph.X(this.grid.X(Math.floor(index))),
                                    graph.Y(this.grid.Y(-20.0)),
                                    'lightGray',
                                    this.detail_ffont6
                                );

                                drawString(
                                    ctx,
                                    ' ' + (seq_index + 1) + ' ',
                                    graph.X(this.grid.X(Math.floor(index))),
                                    graph.Y(this.grid.Y(-20.0)),
                                    'darkGreen',
                                    this.detail_ffont6
                                );

                                if (this.orf && this.orf.cdsi) {
                                    for (let oor of this.orf.cdsi) {
                                        let color = codon_colors(oor.aa);
                                        if (oor.index === index) {
                                            if (oor.ci === 1) {

                                                drawString(
                                                    ctx,
                                                    oor.aa,
                                                    graph.X(this.grid.X(Math.floor(index) + 0.2)),
                                                    graph.Y(this.grid.Y(0.15)),
                                                    '#' + color,
                                                    this.detail_ffont4
                                                );

                                                drawString(
                                                    ctx,
                                                    (oor.codon_index + 1) + '',
                                                    graph.X(this.grid.X(Math.floor(index) + 0.2)),
                                                    graph.Y(this.grid.Y(0.30)),
                                                    '#' + color,
                                                    this.detail_ffont6
                                                );
                                            }
                                        }
                                    }
                                }

                                const baseFont = (this.highlightIndex > 0 && this.highlightIndex === index)
                                    ? this.detail_ffont_large
                                    : this.detail_ffont;

                                drawString(
                                    ctx,
                                    this.sequence[seq_index],
                                    graph.X(this.grid.X(Math.floor(index) + 0.2)),
                                    graph.Y(this.grid.Y(0.012)),
                                    this.themeColors().seqAlt,
                                    baseFont
                                );

                                let deg = 0;
                                if (this.strand === (-1) || this.strand === '-1') {
                                    deg = 3.14159;
                                }

                            } else {
                                if (this.orf && this.orf.cdsi) {
                                    for (let oor of this.orf.cdsi) {
                                        if (oor.index === index) {
                                            let color = codon_colors(oor.aa);
                                            if (oor.ci === 1) {

                                                drawString(
                                                    ctx,
                                                    oor.aa,
                                                    graph.X(this.grid.X(Math.floor(index) + 0.2)),
                                                    graph.Y(this.grid.Y(0.15)),
                                                    '#' + color,
                                                    this.font
                                                );

                                                drawString(
                                                    ctx,
                                                    (oor.codon_index + 1) + '',
                                                    graph.X(this.grid.X(Math.floor(index) + 0.2)),
                                                    graph.Y(this.grid.Y(0.30)),
                                                    '#' + color,
                                                    this.detail_ffont6
                                                );
                                            }
                                        }
                                    }
                                }

                                let deg = 0;
                                if (this.strand === (-1) || this.strand === '-1') {
                                    deg = 3.14159;
                                }

                                if (seq_index % 100 === 0) {
                                    drawArrowhead(
                                        ctx,
                                        graph.X(this.grid.X(seq_index)),
                                        graph.Y(this.grid.Y(0)),
                                        deg,
                                        6,
                                        4,
                                        'lightGray'
                                    );
                                }

                                drawString(
                                    ctx,
                                    this.sequence[seq_index],
                                    graph.X(this.grid.X(Math.floor(index) + 0.2)),
                                    graph.Y(this.grid.Y(0)),
                                    this.themeColors().seq,
                                    this.ffont
                                );
                            }
                        } else {

                            drawString(
                                ctx,
                                '-',
                                graph.X(this.grid.X(index)),
                                graph.Y(this.grid.Y(0)),
                                'gray',
                                this.detail_ffont6
                            );
                        }

                        for (let o of visOligos) {
                            o.showOfftargets = this.showOfftargets;
                            // The other draw path. See __stashGenomicSite.
                            this.__stashGenomicSite(o);
                            o.drawDetail(graph, this.grid, index, y + 0.15);
                        }

                        let yshiftindex = 0;
                        for (let sid of snpsv) {
                            await sid.draw(graph, this.grid, (0.15 + y) + 0.15 * yshiftindex);
                            await sid.drawDetail(graph, this.grid, index, (0.05 + y) + 0.15 * yshiftindex);
                            yshiftindex += 0.15;
                            if (yshiftindex > 1) {
                                yshiftindex = 0;
                            }
                        }
                    }
                }

            } else {
                if (trackScreenWidth > 40 && screencell > 0.05) {
                    let increment = (this.grid.xmax - this.grid.xmin) / 4;

                    const __TH = this.themeColors();
                    for (let idx = this.grid.xmin; idx < this.grid.xmax; idx += increment) {
                        drawVerticalLine(ctx, graph.X(Math.floor(this.grid.X(idx))), graph.Y(this.grid.Y(0)), graph.screenHeight(this.grid.height), __TH.grid, 1);

                    }
                    // ONE genomic coordinate, centerd over the track, rather than a number on
                    // every gridline. Four of them repeated the same kind of information at four
                    // positions and crowded the top edge, which is also where the caption tab and
                    // the track's layers sit. One says where you are; the gridlines and the tab's
                    // own range say how wide.
                    {
                        const __mid = (this.grid.xmin + this.grid.xmax) / 2;
                        drawString(
                            ctx,
                            Math.floor(__mid) + "",
                            graph.X(this.grid.X(__mid)),
                            graph.Y(this.grid.Y(this.grid.ymax)),
                            __TH.grid,
                            this.detail_ffont7
                        );
                    }

                    if (this.highlight_features) {
                        for (let a of this.annotations) {
                            if (this.highlight_features && this.highlight_features['annotations.' + a.type] != null) {
                                let hl = this.highlight_features['annotations.' + a.type];
                                if (hl) {
                                    // BOTH ENDS AND THE BASELINE GO THROUGH THE GRID. This
                                    // used to pass a raw track coordinate as the right-hand
                                    // edge and a raw 0 as the baseline while the left edge
                                    // was converted, so every highlight on a flexi track was
                                    // painted somewhere off the canvas and the feature looked
                                    // as though it had not been found.
                                    hl(graph, this.grid.X(a.xi), this.grid.X(a.xf), this.grid.Y(0));
                                }
                            }
                        }
                    }

                    if (this.showPlots) {
                        for (let p of this.plots) {
                            p.draw(graph, this.grid)
                        }
                    }

                    let oin = 0;
                    let y = 0;
                    if (ctx) ctx.font = this.detail_ffont7;

                    // The oligo/amplicon loop that used to sit here has been removed: the loop
                    // near the top of draw() already renders every one of these objects, at
                    // every zoom band, and running both drew each of them twice in the same
                    // frame -- as two DIFFERENT graphics between 0.3 and 1 px/base, since the
                    // two loops called different renderers there. See the comment on that loop.
                }

            }

            let oindex = 0;
            if (snpsv.length > 0) {
                let modv = (Math.abs(snpsv.length) / 1000 | 0);

                if (modv === 0) {
                    modv = 1;
                } else
                    modv = Math.ceil(modv / 10) * 10;
                for (let sid of snpsv) {
                    if (oindex % modv === 0) {
                        await sid.draw(graph, this.grid, 0.1)

                    }

                    oindex++;
                }
            }

            if (this.sequence) {
                if (this.markstart != null && this.markstart >= 0 && this.markend != null && this.markend > this.markstart) {
                    let x_world_start = graph.Xwc(0);
                    let x_world_end = graph.Xwc(graph.width);
                    let tx_world_start = this.grid.Xwc(x_world_start - this.grid.xi * 2);
                    let tx_world_end = this.grid.Xwc(x_world_end - this.grid.xi * 2);
                    if (screencell > 30) {
                        for (let index = Math.floor(tx_world_start); index < Math.floor(tx_world_end); index++) {
                            let seq_index = index - Math.floor(this.xi);
                            if (seq_index < this.sequence.length && this.sequence[seq_index]) {
                                drawString(
                                    ctx,
                                    this.sequence[seq_index],
                                    graph.X(this.grid.X(Math.floor(index) + 0.2)),
                                    graph.Y(this.grid.Y(100)),
                                    'purple',
                                    this.detail_ffont4
                                );
                            }
                        }

                    } else if (screencell > 5) {

                        // EVERY SELECTED REGION gets its letters, not only the first: a
                        // second region that is selected and does not look selected is worse
                        // than not being able to select it at all.
                        const __lit = [];
                        for (const __r of this.getSelectedRanges()) {
                            for (let i = Math.floor(__r.start); i < Math.floor(__r.end); i++) __lit.push(i);
                        }
                        for (const index of __lit) {
                            let seq_index = index - Math.floor(this.xi);
                            if (seq_index < this.sequence.length && this.sequence[seq_index]) {

                                drawString(
                                    ctx,
                                    this.sequence[seq_index],
                                    graph.X(this.grid.X(Math.floor(index) + 0.2)),
                                    graph.Y(this.grid.Y(0.012)),
                                    'magenta',
                                    this.ffont
                                );

                            } else {
                                drawString(
                                    ctx,
                                    '',
                                    graph.X(this.grid.X(index)),
                                    graph.Y(this.grid.Y(0)),
                                    'magenta',
                                    this.detail_ffont6
                                );
                            }
                        }

                    }
                    // Zoomed out past the sequence letters there is deliberately NOTHING drawn
                    // across the selection: the two arrow heads mark its ends on their own. The
                    // wide translucent band that used to run between them read as a line joining
                    // the arrows, which is exactly what the arrow-heads-only look is avoiding.
                }
            }

            if (this.markstart != null && this.markend != null && this.markstart >= 0 && this.markend > this.markstart) {
                let midpoint = this.grid.getymin() + ((this.grid.getymax() - this.grid.getymin()) / 2);

                // No bracket lines: the selection window is marked by the two orange arrow
                // heads below the track (drawn further down) and nothing else. Each head is
                // grabbable to resize that edge — see gene.js __hitSelectionArrow().

                drawString(
                    ctx,
                    Math.floor(this.markend - this.markstart) + "",
                    graph.X(this.grid.X(this.markend)),
                    graph.Y(this.grid.Y(50)),
                    'black',
                    this.detail_ffont6
                );

                drawString(
                    ctx,
                    (this.markend - this.markstart) + "",
                    graph.X(this.grid.X((this.grid.X(this.markstart) + this.grid.X(this.markend)) / 2)),
                    graph.Y(this.grid.Y(midpoint)),
                    'black',
                    this.detail_ffont6
                );

                let screenStartX = graph.X(this.grid.X(Math.floor(this.markstart)));
                let screenEndX = graph.X(this.grid.X(this.markend));
                let yPosition = graph.Y(this.grid.Y(-20));
                // Selected-sequence arrow — tropical orange with a soft drop shadow
                // so it pops off the canvas. save/restore keeps the shadow from
                // bleeding onto everything drawn after it.
                ctx.save();
                let arrowheadLength = 15;
                let arrowheadWidth = 7;

                // Arrow HEADS only — no connecting line body. Each head is a grab handle for
                // resizing that edge, so it is drawn to read as a raised, physical control:
                // a cast shadow lifts it off the canvas, a vertical gradient gives the face
                // curvature (lit from above), a dark edge keeps it crisp against pale tracks,
                // and a specular streak along the top sells the highlight.
                const __drawGrabHead = (tipX, dir) => {
                    const L = arrowheadLength, H = arrowheadWidth;
                    ctx.save();
                    // Cast shadow — warm rather than neutral black, so it reads as depth under
                    // an orange object instead of dirt.
                    ctx.shadowColor = 'rgba(120,52,0,0.50)';
                    ctx.shadowBlur = 9;
                    ctx.shadowOffsetX = 0;
                    ctx.shadowOffsetY = 3;
                    const g = ctx.createLinearGradient(0, yPosition - H, 0, yPosition + H);
                    g.addColorStop(0, '#ffc07a');     // lit top
                    g.addColorStop(0.45, '#ff8c2f');  // body
                    g.addColorStop(1, '#dd5f14');     // shaded underside
                    ctx.beginPath();
                    ctx.moveTo(tipX, yPosition);
                    ctx.lineTo(tipX + dir * L, yPosition - H);
                    ctx.lineTo(tipX + dir * L, yPosition + H);
                    ctx.closePath();
                    ctx.fillStyle = g;
                    ctx.fill();
                    // Edge and highlight must not inherit the cast shadow or they smear.
                    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
                    ctx.lineJoin = 'round';
                    ctx.lineWidth = 1.25;
                    ctx.strokeStyle = '#9c4409';
                    ctx.stroke();
                    ctx.beginPath();
                    ctx.moveTo(tipX + dir * (L * 0.20), yPosition - H * 0.26);
                    ctx.lineTo(tipX + dir * (L * 0.84), yPosition - H * 0.70);
                    ctx.lineWidth = 1.5;
                    ctx.lineCap = 'round';
                    ctx.strokeStyle = 'rgba(255,255,255,0.60)';
                    ctx.stroke();
                    ctx.restore();
                };
                __drawGrabHead(screenStartX, 1);    // start head opens to the right
                __drawGrabHead(screenEndX, -1);     // end head opens to the left

                // THE OTHER REGIONS ARE MARKED THE SAME WAY. Drawn here, inside the block
                // that already set up the geometry, so there is one description of what a
                // selected region looks like. The first region's heads are the grabbable
                // ones -- gene.js resizes by markstart/markend -- and these read as the
                // same kind of thing because they are the same kind of thing.
                for (const __r of (this.marks || [])) {
                    if (!__r || !(__r.end > __r.start)) continue;
                    try {
                        __drawGrabHead(graph.X(this.grid.X(Math.floor(__r.start))), 1);
                        __drawGrabHead(graph.X(this.grid.X(__r.end)), -1);
                        drawString(
                            ctx,
                            Math.floor(__r.end - __r.start) + "",
                            graph.X(this.grid.X(__r.end)),
                            graph.Y(this.grid.Y(50)),
                            'black',
                            this.detail_ffont6
                        );
                    } catch (e) { }
                }

                // Deselect button — the same tropical orange as the two heads, on the same
                // line, halfway between them. Dropping a selection had no visible control at
                // all before this; you had to know some other route to it.
                //
                // Geometry is computed HERE, inline, rather than through a method on the
                // track. This block runs mid-draw, after the two heads and before everything
                // below them, so anything that throws in it takes the rest of the pass with
                // it -- and a track handed back through Object.assign / JSON has no guarantee
                // of carrying every method the class declares. The result is recorded on the
                // instance as __selClearBtn so gene.js's __hitSelectionClear() can hit-test
                // the disc that was actually painted instead of recomputing it.
                let __btn = null;
                try {
                    const __R = 8;
                    const __HEAD = 15;                 // arrowheadLength, the inward reach of a head
                    const __gap = Math.abs(screenEndX - screenStartX);
                    if (isFinite(screenStartX) && isFinite(screenEndX) && isFinite(yPosition) && __gap >= (2 * __R)) {
                        // Between the heads when there is room for it, just below the line when
                        // there is not, so a short selection still gets a button.
                        const __fits = __gap >= (2 * __HEAD) + (2 * __R) + 2;
                        __btn = {
                            x: (screenStartX + screenEndX) / 2,
                            y: __fits ? yPosition : (yPosition + __R + 7),
                            r: __R
                        };
                    }
                } catch (e) { console.error('deselect button geometry:', e); }
                this.__selClearBtn = __btn;
                if (__btn) try {
                    const R = __btn.r;
                    const __mid = __btn.x;
                    const __by = __btn.y;
                    ctx.save();
                    ctx.shadowColor = 'rgba(120,52,0,0.50)';
                    ctx.shadowBlur = 9;
                    ctx.shadowOffsetY = 3;
                    const gg = ctx.createLinearGradient(0, __by - R, 0, __by + R);
                    gg.addColorStop(0, '#ffc07a');     // same lit top as the heads
                    gg.addColorStop(0.45, '#ff8c2f');  // same body
                    gg.addColorStop(1, '#dd5f14');     // same shaded underside
                    ctx.beginPath();
                    ctx.arc(__mid, __by, R, 0, Math.PI * 2);
                    ctx.closePath();
                    ctx.fillStyle = gg;
                    ctx.fill();
                    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
                    ctx.lineWidth = 1.25;
                    ctx.strokeStyle = '#9c4409';       // same dark edge as the heads
                    ctx.stroke();
                    // The X itself, in that same dark edge tone so it reads against the orange.
                    const k = R * 0.42;
                    ctx.beginPath();
                    ctx.moveTo(__mid - k, __by - k); ctx.lineTo(__mid + k, __by + k);
                    ctx.moveTo(__mid + k, __by - k); ctx.lineTo(__mid - k, __by + k);
                    ctx.lineWidth = 2;
                    ctx.lineCap = 'round';
                    ctx.strokeStyle = '#9c4409';
                    ctx.stroke();
                    ctx.restore();
                } catch (e) { console.error('deselect button draw:', e); }
                ctx.restore();

                drawString(
                    ctx,
                    "  [" + parseInt(this.markstart) + "]",
                    graph.X(this.grid.X(this.markstart)),
                    graph.Y(this.grid.Y(50)),
                    'navy',
                    this.detail_ffont6
                );

            }

            if (this.targetPhase != null) {

                let fifthpoint = (this.grid.getymax() - this.grid.getymin()) / 5;
                if (this.targetPhase == -1) {
                    drawString(
                        ctx,
                        "Haplotype to target",
                        graph.X((this.grid.xi + this.grid.width + 10)),
                        graph.Y((-1 * fifthpoint)),
                        'blue',
                        this.detail_ffont7
                    );
                } else if (this.targetPhase == 1) {
                    drawString(
                        ctx,
                        "Haplotype to target",
                        graph.X((this.grid.xi + this.grid.width + 10)),
                        graph.Y((fifthpoint)),
                        'blue',
                        this.detail_ffont7
                    );
                }
            }

            // ---- THE TRACK'S TAB ----------------------------------------------------------
            //
            // Drawn for EVERY track, not only the selected one. The name used to be drawn
            // twice and never as a label you could find a track by: once in pale lightBlue a
            // hundred pixels off the track's left edge, out in the margin with nothing to
            // attach it to, and again in flat blue ACROSS THE MIDDLE OF THE TRACK when
            // selected, on top of the sequence. Both are gone; this is the one place a track
            // says what it is.
            //
            // The NAME leads, at 14px bold -- it is what the reader is scanning for. The
            // species, locus, size and description follow at 11px, because they answer the
            // second question, not the first. Selection inverts the tab (see drawTrackTab),
            // so the track being worked on is findable at a glance.
            // DOWN TO A FAR LOWER ZOOM THAN THE DATA NEEDS. This was gated at the same
            // 0.05 px/base as the per-base drawing, so on a whole-gene view -- 27 kb across a
            // 1500px canvas is 0.055, and a second track or a slightly wider window puts it
            // under -- the track's only label vanished exactly when a board full of tracks
            // most needed labelling. The tab describes the track; it is not part of the data
            // and does not thin out with it.
            if (screencell > 0.0005) {
                if (!this.description) {
                    this.description = '';
                }
                const __bits = [];
                if (this.species) __bits.push(this.species);
                // A track with no chromosome still has a name worth showing, so the locus is
                // a part of the detail rather than a condition on drawing the tab at all.
                if (this.chr) {
                    __bits.push('chr' + this.chr + ':' + this.xi + '-' + this.xf);
                    __bits.push(this.getKB() + ' KB');
                }
                let __desc = ('' + (this.description == null ? '' : this.description)).trim();
                // Long gene/transcript descriptions would run the tab off the canvas.
                if (__desc.length > 48) __desc = __desc.slice(0, 47) + '…';
                if (__desc) __bits.push(__desc);
                drawTrackTab(
                    ctx,
                    ('' + (this.name == null ? '' : this.name)).trim(),
                    __bits.join('  ·  '),
                    graph.X((this.grid.xi)),
                    graph.Y(this.grid.Y(this.grid.ymax)),
                    this.themeColors(),
                    !!this.showResizeBar
                );
            }

            if (this.showResizeBar) {
                fillTranslucentRect(
                    ctx,
                    graph.X(this.grid.xi),
                    graph.Y(this.grid.yi + this.grid.height),
                    graph.screenWidth(this.grid.width),
                    graph.screenHeight(this.grid.height)
                );
            }

            if (this.trackRef != null && this.trackRef.track) {
                this.trackRef.track.draw(graph);
            }

            if (this.showOligoMap) {
                for (let o of this.oligos) {
                    graph.drawVerticalLineScreen(
                        graph.X(this.grid.X(o.xi)),
                        graph.Y(this.grid.Y(o.y)),
                        5,
                        "red",
                        2
                    );
                    graph.drawVerticalLineScreen(
                        graph.X(this.grid.X(o.xf)),
                        graph.Y(this.grid.Y(o.y)),
                        5,
                        "magenta",
                        2
                    );
                }
            }

            for (let structure of this.structures) {
                if (!structure.pos || structure.pos.length === 0) {

                } else {
                    if (this.markstart && this.markend && this.markstart >= 0 && this.markend > 0) {
                        if (this.markstart >= (this.xi + structure.xi) && this.markstart < (this.xi + structure.xf)) {
                            structure.highlightRange(this.markstart - this.xi - structure.xi, this.markend - this.xi - structure.xi);
                        } else {
                            structure.highlightRange(-1, -1);
                        }
                    }
                    structure.draw(
                        graph,
                        this,
                        this.grid.X(structure.xi),
                        this.grid.Y(this.grid.yi),
                        this.markstart,
                        this.markend
                    );
                }
            }
            this.drawButtons(ctx, plateTrack)

        }

    }
    let TrackRef = class TrackRef {
        xi;
        xf;
        track;
        map = [];
        genomeMap = [];
        showMismatches = false;
        name;

        constructor(_track, _xi, _xf) {
            this.xi = _xi;
            this.xf = _xf;
            this.name = _track.name;
            this.track = _track;
        }
    }

    resolve({ Track, TrackRef });
});
