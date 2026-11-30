function () {
    return {
        'Donor-Splice-Site': createIon((annotation, selectedTrack, graph, genegraph_panel_layout) => {

            return [
                {
                    label: 'Run splice donor model',
                    click: async (xwc, ywc) => {
                        if (!selectedTrack) {
                            graph.setMessage(" No track selected ");
                            return;
                        }
                        let attr_window = 720;
                        let va = await prompt("Window", ["Window"], { "Window": attr_window }, 300, 300)
                        let m = va['Window']
                        if (m === null) {
                            attr_window = 720
                        } else {
                            attr_window = parseInt(m);
                            try {
                                let AttributionLayer = await exec('baja/bio/attribution-layer.js');
                                let donor_attrbution_ht = '/ljacceptor/v1/models/acceptor_attributor:predict';
                                let w = {
                                    wid: 'working',
                                    'message': ' Executing LJSplice...'
                                }
                                CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                                CurrentLayout.setComponent('buttonMenuPanel', {
                                    wid: 'html',
                                    data: ` Depending on the site this can take up to 2 min.`
                                });
                                CurrentLayout.setComponent('labelPanel', w);
                                let attribution_site = annotation.xi;

                                let startIndex = attribution_site - selectedTrack.xi - attr_window;
                                let endIndex = attribution_site - selectedTrack.xi + attr_window;
                                if (startIndex < 0) {
                                    startIndex = 0;
                                }
                                if (endIndex > selectedTrack.sequence.length) {
                                    endIndex = selectedTrack.sequence.length - 1;
                                }
                                let seq = selectedTrack.sequence.slice(startIndex, endIndex);
                                let data = {
                                    "signature_name": "serving_default",
                                    inputs: {
                                        "sequence": [seq],
                                        "xi": [selectedTrack.xi + startIndex],
                                        "xf": [selectedTrack.xi + endIndex],
                                        "strand": ['' + selectedTrack.strand],
                                        "attribution_site": [attribution_site],
                                    }
                                }
                                console.log(data)
                                console.log(donor_attrbution_ht)
                                let res = await POSTJSON(data, donor_attrbution_ht)

                                if (!(res) || (!res.outputs) || (!res.outputs.log_odds_ratios)) {
                                    graph.setError(' Failed to run splicing on the current site ' + attribution_site);
                                    return;
                                }
                                let attribution_scores = res.outputs.log_odds_ratios
                                let attribution_indices = res.outputs.out_indices

                                let layer = new AttributionLayer(annotation.xi + '_don_attribution_', selectedTrack.xi, 0, selectedTrack.xf, 1,
                                    'donor_attribution', attribution_site, attr_window, selectedTrack);
                                let max_exp = Math.max(...attribution_scores.map((s) => Math.floor(s)))
                                if (!max_exp) {
                                    max_exp = 1.
                                }
                                max_exp = max_exp * -2;
                                for (let [i, s] of attribution_indices.map((e, _i) => [e, -1 * attribution_scores[_i]])) {
                                    if (i != -1) {
                                        base = selectedTrack.sequence[i - selectedTrack.xi]

                                        layer.addAttributionPoint(i, s / max_exp, base);
                                    }
                                }
                                if (selectedTrack && layer.compounds.length <= 0) {

                                    let pts = [].concat(layer.apts, layer.tpts, layer.cpts, layer.gpts)
                                    let compounds = await selectedTrack.getOligosInRange(attribution_site - attr_window, attribution_site + attr_window)
                                    for (let c of compounds) {
                                        let cpts = pts.filter(point => point.x >= c.xi && point.x < c.xf);
                                        if (cpts.length > 0) {

                                            let sum = 0;
                                            for (let val of cpts) {
                                                sum -= val.y;
                                            }
                                            sum = parseFloat(sum.toFixed(4));

                                            layer.compounds.push({
                                                id: c.id,
                                                xi: c.xi,
                                                xf: c.xf,
                                                y: c.y,
                                                v: sum
                                            });
                                        }
                                    }

                                    layer.compounds = layer.compounds.sort((a, b) => {
                                        if (a.v < b.v) {
                                            return 1;
                                        }
                                        if (a.v > b.v) {
                                            return -1;
                                        }
                                        return 0;
                                    });
                                }

                                selectedTrack.addLayer(layer);

                                CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                                CurrentLayout.setComponent('buttonMenuPanel', {
                                    wid: 'html',
                                    data: ` Calculation is complete and track-layer ${layer.name} added.`
                                });

                            } catch (exception) {
                                console.log(' Exceptionj trying to run the attribution scrore ' + exception)
                                graph.setError(exception)
                            }
                        }

                    },
                    move: () => {
                        log('')
                    }
                },
                {
                    label: 'New donor site',
                    click: async (xwc, ywc) => {
                        let exons = selectedTrack.getExons();
                        let f = null;
                        for (let exon of exons) {
                            if (!f) {
                                f = exon;
                            }

                            if (selectedTrack.strand < 0) {
                                if (Math.abs(exon.xi - annotation.xi) < Math.abs(f.xi - annotation.xi)) {
                                    f = exon;
                                }
                            } else {
                                if (Math.abs(exon.xf - annotation.xi) < Math.abs(f.xf - annotation.xf)) {
                                    f = exon;
                                }
                            }
                        }
                        if (selectedTrack.strand < 0) {
                            f.setI(annotation.xi + 2)
                        } else {
                            f.setF(annotation.xi - 1);
                        }
                        selectedTrack.removeAnnotationByType('Translation')
                        selectedTrack.generateORF();
                    },
                    move: () => {
                        log('')
                    }
                },
                {
                    label: 'Delete',
                    click: async (xwc, ywc) => {
                        selectedTrack.removeAnnotation(annotation);
                        selectedTrack.generateORF();
                    },
                    move: () => {
                        log('')
                    }
                }

            ]
        }),

        'rna-binding-analysis-menu': createIon((plot, graph, genegraph_panel_layout) => {

            return [
                {
                    label: 'View data',
                    click: async (xwc, ywc) => {
                        let color = 'black'
                        let color_panel = {
                            wid: 'card',
                            data: {
                                cards: [
                                    [
                                        {
                                            'width': '100%',
                                            "style.padding-top": '4px',
                                            "style.border": '1px',
                                            'component':
                                            {
                                                'wid': 'json',
                                                "data": JSON.stringify(plot.getSelectedPoints())

                                            }
                                        },
                                        {
                                            'title': '',
                                            'width': '100%',
                                            'component': {
                                                wid: 'html',
                                                data: `<hr>`
                                            }
                                        },
                                        {
                                            'title': '',
                                            'width': '100%',
                                            'component': {
                                                wid: 'mt-button', data: {
                                                    buttons: [
                                                        {
                                                            label: 'Close', ionFunction: createIonFunction(() => {
                                                                let pts = plot.getSelectedPoints()
                                                                for (let p of pts) {
                                                                    p.rgb = 'rgba(' + color['r'] + ',' + color['g'] + ',' + color['b'] + ',' + color['a'] + ')';
                                                                    p.isSelected = false;
                                                                }
                                                                CurrentLayout.clearComponent('mainPanel')
                                                                CurrentLayout.setComponent('mainPanel', genegraph_panel_layout);

                                                            })
                                                        },
                                                        {
                                                            label: 'Apply', ionFunction: createIonFunction(() => {
                                                                let pts = plot.getSelectedPoints()
                                                                for (let p of pts) {
                                                                    p.rgb = 'rgba(' + color['r'] + ',' + color['g'] + ',' + color['b'] + ',' + color['a'] + ')';
                                                                    p.isSelected = false;
                                                                    console.log('debubg');
                                                                }

                                                                CurrentLayout.clearComponent('mainPanel')
                                                                CurrentLayout.setComponent('mainPanel', genegraph_panel_layout);
                                                            })
                                                        }
                                                    ]
                                                }
                                            }
                                        }

                                    ]
                                ]
                            }
                        }
                        CurrentLayout.clearComponent('mainPanel')
                        CurrentLayout.setComponent('mainPanel', color_panel);
                    },
                    move: () => {
                        log('')
                    }
                },

                {
                    label: 'Assign color',
                    click: async (xwc, ywc) => {

                        let color = 'black'

                        let color_panel = {
                            wid: 'card',
                            data: {
                                cards: [
                                    [
                                        {
                                            'width': '100%',
                                            "style.padding-top": '4px',
                                            "style.border": '1px',
                                            'component':
                                            {
                                                'wid': 'color-chooser',
                                                "data": {
                                                    "selectionListener": createIonFunction((_color) => {

                                                        color = _color['rgb']
                                                    })
                                                }
                                            }
                                        },
                                        {
                                            'title': '',
                                            'width': '100%',
                                            'component': {
                                                wid: 'html',
                                                data: `<hr>`
                                            }
                                        },
                                        {
                                            'title': '',
                                            'width': '100%',
                                            'component': {
                                                wid: 'mt-button', data: {
                                                    buttons: [
                                                        {
                                                            label: 'Close', ionFunction: createIonFunction(() => {
                                                                hideAllModal();
                                                            })
                                                        },
                                                        {
                                                            label: 'Apply', ionFunction: createIonFunction(() => {
                                                                let pts = plot.getSelectedPoints()
                                                                for (let p of pts) {
                                                                    p.rgb = 'rgba(' + color['r'] + ',' + color['g'] + ',' + color['b'] + ',' + color['a'] + ')';
                                                                    p.isSelected = false;
                                                                }

                                                                CurrentLayout.clearComponent('mainPanel')
                                                                CurrentLayout.setComponent('mainPanel', genegraph_panel_layout);
                                                            })
                                                        }
                                                    ]
                                                }
                                            }
                                        }

                                    ]
                                ]
                            }
                        }
                        CurrentLayout.clearComponent('mainPanel')
                        CurrentLayout.setComponent('mainPanel', color_panel);
                    },
                    move: () => {
                        log('')
                    }

                },

            ]
        }),

        'snpindels': createIon((snpindel, selectedTrack, graph, genegraph_panel_layout) => {

            return [
                {
                    label: 'Splice acceptor impact model',
                    click: async (xwc, ywc) => {
                        if (!selectedTrack) {
                            graph.setMessage(" No track selected ");
                            return;
                        }

                        if (true) {
                            alert(" Currently not available")
                            return;
                        }

                        let attr_window = 720;
                        let va = await prompt("Window", ["Window"], { "Window": attr_window }, 300, 300)
                        let m = va['Window']
                        if (m === null) {
                            attr_window = 720
                        } else {
                            attr_window = parseInt(m);
                        }

                        let ac = annotation;
                        let AttributionLayer = await exec('baja/bio/attribution-layer.js');
                        let donor_attrbution_ht = '/ljdonor/v1/models/donor_attributor:predict';
                        let w = {
                            wid: 'working',
                            'message': ' Executing LJSplice...'
                        }
                        CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                        CurrentLayout.setComponent('buttonMenuPanel', {
                            wid: 'html',
                            data: ` Depending on the site this can take up to 2 min.`
                        });
                        CurrentLayout.setComponent('labelPanel', w);
                        let attribution_site = null;

                        if (selectedTrack.strand == 1) {
                            attribution_site = ac.xi;
                        } else {
                            attribution_site = ac.xf;
                        }

                        let startIndex = attribution_site - selectedTrack.xi - attr_window;
                        let endIndex = attribution_site - selectedTrack.xi + attr_window;
                        if (startIndex < 0) {
                            startIndex = 0;
                        }
                        if (endIndex > selectedTrack.sequence.length) {
                            endIndex = selectedTrack.sequence.length - 1;
                        }
                        let seq = selectedTrack.sequence.slice(startIndex, endIndex);
                        let data = {
                            "signature_name": "serving_default",
                            inputs: {
                                "sequence": [seq],
                                "xi": [selectedTrack.xi + startIndex],
                                "xf": [selectedTrack.xi + endIndex],
                                "strand": ['' + selectedTrack.strand],
                                "attribution_site": [attribution_site],
                            }
                        }
                        let res = await POSTJSON(data, donor_attrbution_ht)
                        if (!(res) || (!res.outputs) || (!res.outputs.log_odds_ratios)) {
                            graph.setError(' Failed to run splicing on the current site ' + attribution_site);
                            return;
                        }
                        let attribution_scores = res.outputs.log_odds_ratios
                        let attribution_indices = res.outputs.out_indices
                        let layer = new AttributionLayer(ac.xi + '_acc_attribution_', selectedTrack.xi, 0, selectedTrack.xf, 1, 'acceptor_attribution', attribution_site, attr_window, selectedTrack);
                        let max_exp = Math.max(...attribution_scores.map((s) => Math.floor(s)))
                        if (!max_exp) {
                            max_exp = 1.
                        }
                        max_exp = max_exp * -2;
                        for (let [i, s] of attribution_indices.map((e, _i) => [e, -1 * attribution_scores[_i]])) {
                            if (i != -1) {
                                base = selectedTrack.sequence[i - selectedTrack.xi]

                                layer.addAttributionPoint(i, s / max_exp, base);
                            }
                        }
                        if (selectedTrack && layer.compounds.length <= 0) {

                            let pts = [].concat(layer.apts, layer.tpts, layer.cpts, layer.gpts)
                            let compounds = await selectedTrack.getOligosInRange(attribution_site - attr_window, attribution_site + attr_window)
                            for (let c of compounds) {
                                let cpts = pts.filter(point => point.x >= c.xi && point.x < c.xf);
                                if (cpts.length > 0) {

                                    let sum = 0;
                                    for (let val of cpts) {
                                        sum -= val.y;
                                    }
                                    sum = parseFloat(sum.toFixed(4));

                                    layer.compounds.push({
                                        id: c.id,
                                        xi: c.xi,
                                        xf: c.xf,
                                        y: c.y,
                                        v: sum
                                    });
                                }
                            }
                            layer.compounds = layer.compounds.sort((a, b) => {
                                if (a.v < b.v) {
                                    return -1;
                                }
                                if (a.v > b.v) {
                                    return 1;
                                }
                                return 0;
                            });
                        }
                        selectedTrack.addLayer(layer);

                        CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                        CurrentLayout.setComponent('buttonMenuPanel', {
                            wid: 'html',
                            data: ` Calculation is complete and track-layer ${layer.name} added.`
                        });

                    }

                    ,
                    move: () => {
                        log('')
                    }
                },
                {
                    label: 'Mutate track sequence',
                    click: async (xwc, ywc) => {
                        // the variant itself (this used to pass its phase, which is not a mutation)
                        const __pepBefore = selectedTrack.orf && selectedTrack.orf.sequence;
                        try { graph.pushOntoHistory(); } catch (e) { }
                        selectedTrack.mutateTrackWithSingleMutation(snpindel)
                        await exec('baja/bio/orfs/refresh-orf-after-mutation.js', selectedTrack, graph, __pepBefore);
                    },
                    move: () => {
                        log('')
                    }
                },
                {
                    label: 'Delete',
                    click: async (xwc, ywc) => {
                    },
                    move: () => {
                        log('')
                    }
                },
                {
                    label: 'Delete all other',
                    click: async (xwc, ywc) => {
                        selectedTrack.removeAnnotation(annotation);
                        selectedTrack.generateORF();
                    },
                    move: () => {
                        log('')
                    }
                }

            ]
        })
        ,

        'Acceptor-Splice-Site': createIon((annotation, selectedTrack, graph, genegraph_panel_layout) => {
            return [
                {
                    label: 'Run splice acceptor model',
                    click: async (xwc, ywc) => {
                        if (!selectedTrack) {
                            graph.setMessage(" No track selected ");
                            return;
                        }
                        let attr_window = 720;
                        let va = await prompt("Window", ["Window"], { "Window": attr_window }, 300, 300)
                        let m = va['Window']
                        if (m === null) {
                            attr_window = 720
                        } else {
                            attr_window = parseInt(m);
                        }

                        let ac = annotation;
                        let AttributionLayer = await exec('baja/bio/attribution-layer.js');
                        let donor_attrbution_ht = '/ljdonor/v1/models/donor_attributor:predict';
                        let w = {
                            wid: 'working',
                            'message': ' Executing LJSplice...'
                        }
                        CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                        CurrentLayout.setComponent('buttonMenuPanel', {
                            wid: 'html',
                            data: ` Depending on the site this can take up to 2 min.`
                        });
                        CurrentLayout.setComponent('labelPanel', w);
                        let attribution_site = null;

                        if (selectedTrack.strand == 1) {
                            attribution_site = ac.xi;
                        } else {
                            attribution_site = ac.xf;
                        }

                        let startIndex = attribution_site - selectedTrack.xi - attr_window;
                        let endIndex = attribution_site - selectedTrack.xi + attr_window;
                        if (startIndex < 0) {
                            startIndex = 0;
                        }
                        if (endIndex > selectedTrack.sequence.length) {
                            endIndex = selectedTrack.sequence.length - 1;
                        }
                        let seq = selectedTrack.sequence.slice(startIndex, endIndex);
                        let data = {
                            "signature_name": "serving_default",
                            inputs: {
                                "sequence": [seq],
                                "xi": [selectedTrack.xi + startIndex],
                                "xf": [selectedTrack.xi + endIndex],
                                "strand": ['' + selectedTrack.strand],
                                "attribution_site": [attribution_site],
                            }
                        }

                        let res = await POSTJSON(data, donor_attrbution_ht)

                        if (!(res) || (!res.outputs) || (!res.outputs.log_odds_ratios)) {
                            graph.setError(' Failed to run splicing on the current site ' + attribution_site);
                            return;
                        }

                        let attribution_scores = res.outputs.log_odds_ratios
                        let attribution_indices = res.outputs.out_indices

                        let layer = new AttributionLayer(ac.xi + '_acc_attribution_', selectedTrack.xi, 0, selectedTrack.xf, 1, 'acceptor_attribution', attribution_site, attr_window, selectedTrack);
                        let max_exp = Math.max(...attribution_scores.map((s) => Math.floor(s)))
                        if (!max_exp) {
                            max_exp = 1.
                        }
                        max_exp = max_exp * -2;
                        for (let [i, s] of attribution_indices.map((e, _i) => [e, -1 * attribution_scores[_i]])) {
                            if (i != -1) {
                                base = selectedTrack.sequence[i - selectedTrack.xi]

                                layer.addAttributionPoint(i, s / max_exp, base);
                            }
                        }
                        if (selectedTrack && layer.compounds.length <= 0) {

                            let pts = [].concat(layer.apts, layer.tpts, layer.cpts, layer.gpts)
                            let compounds = await selectedTrack.getOligosInRange(attribution_site - attr_window, attribution_site + attr_window)
                            for (let c of compounds) {
                                let cpts = pts.filter(point => point.x >= c.xi && point.x < c.xf);
                                if (cpts.length > 0) {

                                    let sum = 0;
                                    for (let val of cpts) {
                                        sum -= val.y;
                                    }
                                    sum = parseFloat(sum.toFixed(4));

                                    layer.compounds.push({
                                        id: c.id,
                                        xi: c.xi,
                                        xf: c.xf,
                                        y: c.y,
                                        v: sum
                                    });
                                }
                            }
                            layer.compounds = layer.compounds.sort((a, b) => {
                                if (a.v < b.v) {
                                    return -1;
                                }
                                if (a.v > b.v) {
                                    return 1;
                                }
                                return 0;
                            });
                        }
                        selectedTrack.addLayer(layer);

                        CurrentLayout.clearComponent('buttonMenuPanel|labelPanel')
                        CurrentLayout.setComponent('buttonMenuPanel', {
                            wid: 'html',
                            data: ` Calculation is complete and track-layer ${layer.name} added.`
                        });

                    }

                    ,
                    move: () => {
                        log('')
                    }
                },
                {
                    label: 'New acceptor site',
                    click: async (xwc, ywc) => {

                        let exons = selectedTrack.getExons();
                        let f = null;
                        for (let exon of exons) {
                            if (!f) {
                                f = exon;
                            }

                            if (selectedTrack.strand < 0) {
                                if (Math.abs(exon.xf - annotation.xi) < Math.abs(f.xf - annotation.xi)) {
                                    f = exon;
                                }
                            } else {
                                if (Math.abs(exon.xi - annotation.xi) < Math.abs(f.xi - annotation.xf)) {
                                    f = exon;
                                }
                            }
                        }
                        if (selectedTrack.strand < 0) {
                            f.setF(annotation.xi)
                        } else {
                            f.setI(annotation.xi + 1);
                        }

                        selectedTrack.removeAnnotationByType('Translation')
                        selectedTrack.generateORF();

                    },
                    move: () => {
                        log('')
                    }
                },
                {
                    label: 'Delete',
                    click: async (xwc, ywc) => {
                        selectedTrack.removeAnnotation(annotation);
                        selectedTrack.generateORF();
                    },
                    move: () => {
                        log('')
                    }
                }

            ]
        }),

        'Exon': createIon((annotation, selectedTrack, graph, genegraph_panel_layout, x) => {
            return [

                {
                    label: 'Exon',
                    click: async (xwc, ywc) => {
                        let t = [
                            {
                                label: 'Exon details',
                                click: async (xwc, ywc) => {
                                    if (!selectedTrack) {
                                        graph.setMessage(" No track selected ");
                                        return;
                                    }
                                    // baja/bio/exon-details.js: the editor's standard result
                                    // window, and one measurement of an exon length rather
                                    // than this menu's and the Phylon menu's disagreeing.
                                    await exec('baja/bio/exon-details.js', graph, selectedTrack, annotation);
                                }
                                ,
                                move: () => {
                                    log('')
                                }
                            },

                            {
                                // THE EXON MENU IS WHERE AN EXON WAS JUST CHANGED. Adding
                                // one, extending one to a new acceptor, or deleting one all
                                // move the stop codon, and the protein on screen was worked
                                // out before that. This is the same operation the Sequence
                                // menu carries; it is here because this is the menu open at
                                // the moment the question arises.
                                label: 'Recalculate ORF / peptide',
                                click: async () => {
                                    if (!selectedTrack) { graph.setMessage(' No track selected '); return; }
                                    await exec('baja/bio/orfs/recalculate-orf.js', graph, selectedTrack, {});
                                },
                                move: () => { }
                            },

                            {
                                // SELECT THE EXON'S SEQUENCE, which is what half the other
                                // operations want next: a selection is how the editor says
                                // "over this stretch" to loading variants, running a model,
                                // designing against a region or copying bases out.
                                //
                                // Nothing is awaited here on purpose. A floating menu ends
                                // its session ~80 ms after an item's click returns unless the
                                // item opened another menu, and an async click returns at its
                                // first await (see tools/test/menu-draws-before-await.js).
                                // Selecting is a handful of assignments, so it is done
                                // outright and the menu closes behind it.
                                label: 'Select exon sequence',
                                click: () => {
                                    if (!selectedTrack) { graph.setMessage(' No track selected '); return; }
                                    const lo = Math.min(+annotation.xi, +annotation.xf);
                                    const hi = Math.max(+annotation.xi, +annotation.xf);
                                    if (!isFinite(lo) || !isFinite(hi) || hi <= lo) {
                                        graph.setMessage(' This exon has no span to select '); return;
                                    }
                                    // Replace, do not add: a second selection that left the
                                    // first behind would widen every later "over the
                                    // selection" step without saying so. Same order as
                                    // select_sequence_region in editor-capabilities.js.
                                    try { if (typeof graph.clearSequenceSelections === 'function') graph.clearSequenceSelections(); } catch (e) { }
                                    try { if (typeof selectedTrack.keepOneMark === 'function') selectedTrack.keepOneMark(); } catch (e) { }
                                    selectedTrack.markstart = lo;
                                    selectedTrack.markend = hi;
                                    selectedTrack.showResizeBar = true;
                                    // World coordinates, which is what zoom-to-selection reads:
                                    // a selection made here behaves like one made by dragging.
                                    try {
                                        graph.startX = selectedTrack.tgraph.X(lo);
                                        graph.endX = selectedTrack.tgraph.X(hi);
                                    } catch (e) { }
                                    try { graph.selectedTrack = selectedTrack; } catch (e) { }
                                    try { graph.showSideMenu(null); } catch (e) { }
                                    try { if (graph.wake) graph.wake(); } catch (e) { }
                                    graph.setMessage(' Selected ' + (hi - lo).toLocaleString() + ' nt \u00b7 '
                                        + ((annotation && annotation.name) || 'exon') + ' ');
                                },
                                move: () => { log('') }
                            },

                            {
                                // HOW CONSERVED IS THIS EXON, AND WHICH ORTHOLOGS STILL HAVE IT.
                                // One measurement answers both, which is why they are one item rather
                                // than two: until the alignments are read there is no way to know which
                                // ortholog has this exon, so a "load an ortholog with this exon" item on
                                // its own would have had to guess or to offer the whole species list.
                                //
                                // baja/bio/exon-conservation.js reads Ensembl's own pairwise protein
                                // alignments over this exon's codons. A MEASUREMENT, not a prediction --
                                // and the rows say coverage separately from identity, because an exon
                                // that is 5% identical and an exon that was 95% unaligned are opposite
                                // facts that a single percentage would merge.
                                label: 'Conservation across species',
                                click: async (xwc, ywc) => {
                                    // THE PANEL OPENS BEFORE THE WORK, like its neighbours: a floating
                                    // menu ends its session ~80 ms after an item's click returns unless
                                    // that item opened another menu, and an async click returns to the
                                    // menu system the moment it first awaits. Ensembl aligns each species
                                    // when it is asked, so this one waits the better part of a minute.
                                    if (!selectedTrack) { graph.setMessage(' No track selected '); return; }
                                    const esc = (t) => ('' + t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
                                    // __orderMenu moves any row whose label holds Back / Cancel / Close /
                                    // Done to the bottom as navigation; a zero-width space keeps a
                                    // sentence where it was written.
                                    const plain = (t) => ('' + t).replace(/\b(back|cancel|close|done)\b/gi, (w2) => w2[0] + '\u200b' + w2.slice(1));
                                    const exname = (annotation && annotation.name) || 'this exon';
                                    const title = 'Conservation of ' + exname;
                                    const back = { label: '\u2039 Back', click: () => { graph.showSideMenu(t); }, move: () => { } };
                                    const close = { label: 'Close', click: () => { graph.showSideMenu(null); }, move: () => { } };
                                    graph.showSideMenu([
                                        { type: 'html', label: plain('Working\u2026'),
                                          html: '<div style="padding:2px 0">Asking Ensembl for the orthologs and '
                                              + 'their alignments. Each species is aligned when it is asked for, '
                                              + 'so this usually takes half a minute.</div>' },
                                        { type: 'separator' }, close
                                    ], null, title);

                                    let w = null;
                                    try {
                                        w = await exec('baja/lib/working.js', title,
                                            'Asking Ensembl for the orthologs and their alignments.');
                                    } catch (e) { w = null; }
                                    let r = null, err = null;
                                    // The thrown reason is kept rather than flattened: "could not measure
                                    // this exon" sends a reader looking for a problem the module has
                                    // already named.
                                    try { r = await exec('baja/bio/exon-conservation.js', selectedTrack, annotation, { w: w }); }
                                    catch (e) { r = null; err = ('' + (e && e.message ? e.message : e)); }
                                    if (!r || !r.ok) {
                                        const why = (r && r.reason) || err || 'This exon could not be measured.';
                                        try { if (w) w.fail(why); } catch (e) { }
                                        graph.showSideMenu([{ type: 'html', label: plain(why), html: esc(why) },
                                            { type: 'separator' }, back, close], null, title);
                                        return;
                                    }
                                    try { if (w) w.done(); } catch (e) { }

                                    const pct = (x) => ((Math.round((+x || 0) * 1000) / 10).toFixed(1) + '%');
                                    const colour = (r.delta > 0.02) ? '#15803d' : ((r.delta < -0.02) ? '#c0392b' : '#475569');
                                    const verdict = (r.delta > 0.02) ? 'More conserved than the rest of the gene'
                                        : ((r.delta < -0.02) ? 'Less conserved than the rest of the gene'
                                            : 'As conserved as the rest of the gene');
                                    const chip = '<span style="display:inline-block;padding:2px 9px;border-radius:10px;background:'
                                        + colour + ';color:#fff;font-size:11.5px;font-weight:700">' + esc(verdict) + '</span>';
                                    const head = chip + '<div style="margin-top:8px">' + esc(r.answer) + '</div>'
                                        + '<div style="margin-top:6px;color:#9fc4d4">Exon: ' + pct(r.exon.identity)
                                        + ' identical, ' + pct(r.exon.similarity) + ' identical or conservative. '
                                        + 'Whole protein: ' + pct(r.whole.identity) + ' identical.</div>';

                                    // LOAD THE ORTHOLOG, from the same row that says it has the exon.
                                    // Through load-by-name.js, the one path the editor opens any gene by,
                                    // so an ortholog loaded here is a track like any other and the exon
                                    // matching and the comparison work on it at once. It opens that
                                    // gene's transcript chooser, because which transcript is a question
                                    // only the person can answer.
                                    const loadRow = (sp) => {
                                        const where = (sp.species_common && sp.species_common !== r.species)
                                            ? sp.species_common : '';
                                        const query = where ? (where + ' ' + sp.symbol) : sp.symbol;
                                        const line = (sp.species_common || sp.species) + ' \u00b7 ' + (sp.symbol || '?')
                                            + ' \u00b7 ' + pct(sp.exon_identity) + ' identical over '
                                            + Math.round(sp.coverage * 100) + '% of the exon';
                                        if (!sp.symbol || sp.loadable === false) {
                                            return { type: 'html', label: plain(line + ' (no transcripts here)'),
                                                html: esc(line) + '<div style="font-size:11px;color:#9fc4d4">'
                                                    + 'no transcripts in this editor for '
                                                    + esc(sp.species_common || sp.species || 'that species') + '</div>' };
                                        }
                                        return {
                                            label: line,
                                            click: async () => {
                                                try { graph.showSideMenu(null); } catch (e) { }
                                                try { graph.setMessage('Loading ' + query + ' \u2026', 10); } catch (e) { }
                                                try {
                                                    await exec('baja/manchester/menu/load-by-name.js', graph,
                                                        genegraph_panel_layout, { name: query, kind: 'gene' });
                                                } catch (e) {
                                                    try { graph.setMessage('Could not load ' + query + ': '
                                                        + (e && e.message ? e.message : e), 8); } catch (e2) { }
                                                }
                                            },
                                            move: () => { }
                                        };
                                    };

                                    const has = (r.species_rows || []).filter((x) => x.verdict === 'has it');
                                    const part = (r.species_rows || []).filter((x) => x.verdict === 'partly aligned');
                                    const gone = (r.species_rows || []).filter((x) => x.verdict === 'not aligned here');

                                    const rowsOut = [
                                        { type: 'html', label: plain(verdict + '. ' + r.answer), html: head },
                                        { type: 'separator' },
                                        {
                                            // The trace is drawn by the same file the prompt draws it with,
                                            // so the canvas and this panel cannot disagree.
                                            label: 'Draw the trace on ' + (selectedTrack.name || 'the track'),
                                            click: async () => {
                                                const lo2 = Math.min(+annotation.xi, +annotation.xf);
                                                const hi2 = Math.max(+annotation.xi, +annotation.xf);
                                                try {
                                                    await exec('baja/bio/conservation-layer.js', graph, selectedTrack,
                                                        r.data, { start: lo2, end: hi2 });
                                                } catch (e) {
                                                    try { graph.setMessage('Could not draw the trace: '
                                                        + (e && e.message ? e.message : e), 8); } catch (e2) { }
                                                }
                                            },
                                            move: () => { }
                                        },
                                        { type: 'separator' }
                                    ];
                                    if (has.length) {
                                        rowsOut.push({ label: 'Orthologs that have this exon \u2014 press to load',
                                            header: true });
                                        for (const sp of has) rowsOut.push(loadRow(sp));
                                    }
                                    if (part.length) {
                                        rowsOut.push({ label: 'Only part of the exon aligns', header: true });
                                        for (const sp of part) rowsOut.push(loadRow(sp));
                                    }
                                    if (gone.length) {
                                        rowsOut.push({ label: 'Nothing aligned to this exon', header: true });
                                        for (const sp of gone) rowsOut.push(loadRow(sp));
                                    }
                                    if (!has.length && !part.length) {
                                        rowsOut.push({ type: 'html',
                                            label: plain('No species aligned to this exon.'),
                                            html: 'No species aligned to this exon. That is the result, not a '
                                                + 'failure: it is what a recently gained or fast-diverging exon '
                                                + 'looks like in a protein alignment.' });
                                    }
                                    rowsOut.push({ type: 'separator' });
                                    rowsOut.push({ type: 'html', label: plain(r.note),
                                        html: '<div style="font-size:11px;color:#9fc4d4">' + esc(r.note) + '</div>' });
                                    rowsOut.push({ type: 'separator' });
                                    rowsOut.push(back);
                                    rowsOut.push(close);
                                    graph.showSideMenu(rowsOut, null, title);
                                },
                                move: () => { log('') }
                            },

                            {
                                // Opens its list at once, not on a timer: a floating menu (the one a click on
                                // the exon opens) ends its session ~80 ms after an item's click returns unless
                                // that item opened another menu, so a list opened 100 ms later landed in the
                                // side panel instead of in place.
                                // DRAWS BEFORE IT AWAITS, like its neighbours below. This one looked
                                // correct because it usually is: exon-ai-models.js is nearly always
                                // already loaded by the time anyone opens this menu, so the await
                                // resolves within the same tick and the menu session is still open.
                                // On a cold load it is not, and the item does nothing -- an
                                // intermittent version of the fault the two items below had outright.
                                // CALLED MODELS, NOT AI MODELS: every model in this list is
                                // one, and the prefix said nothing the list did not.
                                'label': 'Models', click: (async () => {
                                    {
                                        graph.showSideMenu([{ type: 'html', label: 'Loading\u2026',
                                                              html: 'Loading the models\u2026' }],
                                                           null, 'Models');

                                        const models = await exec('baja/bio/splicing/exon-ai-models.js',
                                            graph, genegraph_panel_layout, selectedTrack, annotation);

                                        graph.showSideMenu(models);

                                    }

                                })
                            },
                            {
                                // What skipping this exon would do, before doing it: coding or UTR, in frame or
                                // a frameshift, where the stop falls, and whether that mRNA is an NMD target
                                // or is predicted to make protein. Read-only; Remove exon applies the same
                                // analysis (baja/bio/orfs/exon-removal-impact.js), so the two agree.
                                label: 'Predict effect of removing',
                                click: async (xwc, ywc) => {
                                    // THE PANEL OPENS BEFORE THE WORK, not after it. A floating menu ends its
                                    // session ~80 ms after an item's click returns unless that item opened
                                    // another menu, and an async click returns to the menu system the moment
                                    // it first awaits.
                                    // This item awaited exon-removal-impact.js and only then drew, so by the
                                    // time it drew, the session it was drawing into had closed and the item
                                    // looked like it did nothing at all. Opening a placeholder synchronously
                                    // keeps the session alive and gives the click visible feedback; the answer
                                    // replaces it in the same panel. Reached from the side panel there is no
                                    // session to lose, which is why this only ever failed from the exon menu.
                                    if (!selectedTrack) { graph.setMessage(" No track selected "); return; }
                                    const esc = (t) => ('' + t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
                                    // Plain-text labels of the result rows. The menu orderer (gene.js __orderMenu) moves
                                    // any row whose label holds Back / Cancel / Close / Done to the bottom as navigation;
                                    // a zero-width space inside those words keeps a sentence where it was written.
                                    const plain = (t) => ('' + t).replace(/\b(back|cancel|close|done)\b/gi, (w) => w[0] + '\u200b' + w.slice(1));
                                    const title = 'Effect of removing ' + ((annotation && annotation.name) || 'this exon');
                                    const back = { label: '\u2039 Back', click: () => { graph.showSideMenu(t); }, move: () => { } };
                                    const close = { label: 'Close', click: () => { graph.showSideMenu(null); }, move: () => { } };
                                    graph.showSideMenu([
                                        { type: 'html', label: plain('Working\u2026'), html: '<div style="padding:2px 0">Working\u2026</div>' },
                                        { type: 'separator' }, close
                                    ], null, title);
                                    let r = null;
                                    try { r = await exec('baja/bio/orfs/exon-removal-impact.js', selectedTrack, annotation); } catch (e) { r = null; }
                                    if (!r || !r.ok) {
                                        const why = (r && r.reason) || 'Could not assess this exon.';
                                        graph.showSideMenu([{ type: 'html', label: plain(why), html: esc(why) }, { type: 'separator' }, back, close], null, title);
                                        return;
                                    }
                                    const verdict = {
                                        'nmd': ['#c0392b', 'PTC \u2192 NMD predicted'],
                                        'nmd-maybe-escape': ['#d97706', 'PTC \u2192 NMD likely, may be incomplete'],
                                        'nonstop': ['#c0392b', 'No stop \u2192 non-stop decay'],
                                        'escapes': ['#15803d', 'Escapes NMD \u2192 protein expected'],
                                        'as-original': ['#2563eb', 'In frame \u2192 NMD status as the original']
                                    }[r.nmd] || (r.outcome === 'unchanged' ? ['#475569', 'Protein unchanged']
                                        : (r.outcome === 'start-lost' ? ['#c0392b', 'Start codon lost'] : ['#475569', 'See notes']));
                                    const chip = '<span style="display:inline-block;padding:2px 9px;border-radius:10px;background:' + verdict[0]
                                        + ';color:#fff;font-size:11.5px;font-weight:700">' + esc(verdict[1]) + '</span>';
                                    const lens = (r.outcome !== 'start-lost' && r.oldLength)
                                        ? '<div style="margin-top:6px;color:#9fc4d4">Protein: ' + r.oldLength + ' aa \u2192 ' + (r.newLength || 0) + ' aa</div>' : '';
                                    const body = chip
                                        + '<div style="margin-top:8px;font-weight:600">' + esc(r.headline) + '</div>' + lens;
                                    const notes = '<ul style="margin:0 0 0 16px;padding:0">'
                                        + r.lines.map((l) => '<li style="margin:3px 0">' + esc(l) + '</li>').join('') + '</ul>';
                                    const foot = '<div style="font-size:11px;color:#9fc4d4">Translation from the annotated start codon to the first in-frame stop over the remaining exons. '
                                        + 'NMD by the 50\u201355 nt rule, with start-proximal and long-exon exceptions. A prediction, not a measurement.</div>';
                                    const removeItem = (t || []).find((it) => it && it.label === 'Remove exon');
                                    graph.showSideMenu([
                                        { type: 'html', label: plain(verdict[1] + '. ' + r.headline), html: body },
                                        { type: 'separator' },
                                        { type: 'html', label: plain(r.lines.join(' ')), html: notes },
                                        { type: 'html', label: 'A prediction, not a measurement.', html: foot },
                                        { type: 'separator' },
                                        ...(removeItem ? [{ label: 'Remove exon', emphasis: 'danger', click: removeItem.click, move: () => { } }] : []),
                                        back,
                                        close
                                    ], null, title);
                                },
                                move: () => {
                                    log('')
                                }
                            },
                            {
                                // AG SCANNING -- the mechanism a splice-redirection ASO depends on.
                                // Destroy the exon's authentic 3' acceptor and the spliceosome, already
                                // committed to the branch point, scans downstream and splices at the first
                                // AG it meets: the exon keeps its donor and loses its 5' end. This shows
                                // which AG that is, what the exon becomes, and what the protein does, then
                                // applies it.
                                label: 'Redirect acceptor (AG scan)',
                                click: async (xwc, ywc) => {
                                    // THE PANEL OPENS BEFORE THE WORK, for the same reason as Predict effect
                                    // of removing above: a floating menu ends its session ~80 ms after an
                                    // item's click returns unless that item opened another menu, and an async
                                    // click returns to the menu system the moment it first awaits. This item
                                    // awaited ag-scan.js -- which itself loads and awaits
                                    // exon-removal-impact.js -- and only then drew, so by the time it drew,
                                    // the session it was drawing into had closed and the item did nothing at
                                    // all. Reached from the side panel there is no session to lose, which is
                                    // why it only ever failed from the exon menu.
                                    if (!selectedTrack) { graph.setMessage(" No track selected "); return; }
                                    const esc = (t) => ('' + t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
                                    // __orderMenu moves any row whose label holds Back / Cancel / Close / Done
                                    // to the bottom as navigation; a zero-width space keeps a sentence put.
                                    const plain = (t) => ('' + t).replace(/\b(back|cancel|close|done)\b/gi, (w) => w[0] + '\u200b' + w.slice(1));
                                    const title = 'Redirect the acceptor of ' + (annotation.name || 'this exon');
                                    const back = { label: '\u2039 Back', click: () => { graph.showSideMenu(t); }, move: () => { } };
                                    const close = { label: 'Close', click: () => { graph.showSideMenu(null); }, move: () => { } };
                                    const show = async (pick) => {
                                        let r = null, err = null;
                                        // The reason is kept rather than flattened to null. "Could not scan
                                        // this exon" sends the reader looking for a problem the scan has
                                        // already named, and a thrown error names it most precisely of all.
                                        try { r = await exec('baja/bio/splicing/ag-scan.js', selectedTrack, annotation, { pick: pick || 0 }); }
                                        catch (e) { r = null; err = (e && (e.message || e)) || 'unknown error'; }
                                        if (!r || !r.ok) {
                                            const why = (r && r.reason)
                                                || (err ? ('The scan failed: ' + err) : 'Could not scan this exon.');
                                            graph.showSideMenu([{ type: 'html', label: plain(why), html: esc(why) }, { type: 'separator' }, back, close], null, title);
                                            return;
                                        }
                                        const c = r.candidates[r.chosen] || null;
                                        const col = { 'nmd': '#c0392b', 'nmd-maybe-escape': '#d97706', 'nonstop': '#c0392b', 'escapes': '#15803d' }[(r.impact || {}).nmd]
                                            || (c && c.inFrame ? '#15803d' : '#d97706');
                                        const chipText = c ? ((c.inFrame ? 'In frame' : 'Frameshift') + ' \u00b7 \u2212' + c.lost + ' nt') : 'No AG downstream';
                                        const chip = '<span style="display:inline-block;padding:2px 9px;border-radius:10px;background:' + col
                                            + ';color:#fff;font-size:11.5px;font-weight:700">' + esc(chipText) + '</span>';
                                        const lens = (r.impact && r.impact.oldLength)
                                            ? '<div style="margin-top:6px;color:#9fc4d4">Protein: ' + r.impact.oldLength + ' aa \u2192 ' + r.impact.newLength + ' aa</div>' : '';
                                        const body = chip + '<div style="margin-top:8px;font-weight:600">' + esc(r.headline) + '</div>' + lens;
                                        const notes = '<ul style="margin:0 0 0 16px;padding:0">'
                                            + r.lines.map((l) => '<li style="margin:3px 0">' + esc(l) + '</li>').join('') + '</ul>';
                                        const foot = '<div style="font-size:11px;color:#9fc4d4">First-AG rule: with the authentic acceptor blocked, '
                                            + 'the spliceosome splices at the first AG downstream of it. A prediction, not a measurement.</div>';
                                        // The AGs after the first one, in case that one is blocked too.
                                        const alts = r.candidates.map((x, i) => (i === r.chosen) ? null : {
                                            label: 'Use the AG ' + x.lost + ' nt in (' + (x.inFrame ? 'in frame' : 'frameshift') + ')',
                                            click: () => { show(i); }, move: () => { }
                                        }).filter(Boolean);
                                        const applyRow = (mutate) => ({
                                            label: mutate ? 'Apply and mutate the authentic AG' : 'Apply the redirection',
                                            emphasis: mutate ? 'danger' : undefined,
                                            move: () => { },
                                            click: async () => {
                                                graph.showSideMenu(null);
                                                try {
                                                    await exec('baja/bio/splicing/apply-ag-scan.js', selectedTrack, annotation, c,
                                                        { graph: graph, mutate: !!mutate, authentic: r.authentic });
                                                } catch (e) { graph.setMessage(' Could not redirect: ' + (e && e.message ? e.message : e) + ' '); }
                                            }
                                        });
                                        graph.showSideMenu([
                                            { type: 'html', label: plain(chipText + '. ' + r.headline), html: body },
                                            { type: 'separator' },
                                            { type: 'html', label: plain(r.lines.join(' ')), html: notes },
                                            { type: 'html', label: 'A prediction, not a measurement.', html: foot },
                                            { type: 'separator' },
                                            ...(c && c.inExon ? [applyRow(false), applyRow(true)] : []),
                                            ...alts,
                                            back,
                                            close
                                        ], null, title);
                                    };
                                    // Drawn synchronously, before the first await: this is what keeps the
                                    // menu session open, and it also gives the click immediate feedback on a
                                    // scan that has a model load behind it. show() replaces it in place.
                                    graph.showSideMenu([
                                        { type: 'html', label: 'Scanning\u2026', html: 'Scanning downstream for the next AG\u2026' },
                                        { type: 'separator' }, back, close
                                    ], null, title);
                                    await show(0);
                                },
                                move: () => {
                                    log('')
                                }
                            },
                            {
                                // REMOVE THE DONOR AND THE EXON RUNS ON INTO THE NEXT ONE.
                                //
                                // The 5' splice site is the GT at the start of the intron, just
                                // after this exon's last base. Take it out and that intron is no
                                // longer removed: this exon, the intron and the next exon become
                                // one continuous stretch of mRNA. The mirror of Redirect acceptor
                                // above, at the other end of the exon.
                                //
                                // RETENTION IS ONE OUTCOME OF THREE and the panel says so: a
                                // destroyed donor can also send the spliceosome to a cryptic
                                // donor further along, or make the exon skip. This is the
                                // retention arm; Predict effect of removing is the skipping arm.
                                label: 'Remove donor (merge with next exon)',
                                click: async (xwc, ywc) => {
                                    // THE PANEL OPENS BEFORE THE WORK: a floating menu ends its
                                    // session ~80 ms after an item's click returns unless that
                                    // item opened another menu, and an async click returns the
                                    // moment it first awaits.
                                    if (!selectedTrack) { graph.setMessage(' No track selected '); return; }
                                    const esc = (t2) => ('' + t2).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
                                    // __orderMenu moves any row whose label holds Back / Cancel /
                                    // Close / Done to the bottom as navigation; a zero-width space
                                    // keeps a sentence where it was written.
                                    const plain = (t2) => ('' + t2).replace(/\b(back|cancel|close|done)\b/gi, (w2) => w2[0] + '\u200b' + w2.slice(1));
                                    const title = 'Remove the donor of ' + ((annotation && annotation.name) || 'this exon');
                                    const back = { label: '\u2039 Back', click: () => { graph.showSideMenu(t); }, move: () => { } };
                                    const close = { label: 'Close', click: () => { graph.showSideMenu(null); }, move: () => { } };
                                    graph.showSideMenu([
                                        { type: 'html', label: plain('Working\u2026'),
                                          html: '<div style="padding:2px 0">Working out what retaining '
                                              + 'this intron would do\u2026</div>' },
                                        { type: 'separator' }, close
                                    ], null, title);

                                    let r = null, err = null;
                                    try { r = await exec('baja/bio/splicing/donor-merge.js', selectedTrack, annotation, {}); }
                                    catch (e) { r = null; err = ('' + (e && e.message ? e.message : e)); }
                                    if (!r || !r.ok) {
                                        const why = (r && r.reason) || err || 'This donor could not be assessed.';
                                        graph.showSideMenu([{ type: 'html', label: plain(why), html: esc(why) },
                                            { type: 'separator' }, back, close], null, title);
                                        return;
                                    }
                                    const colour = {
                                        'nmd': '#c0392b',
                                        'nmd-maybe-escape': '#d97706',
                                        'nonstop': '#c0392b',
                                        'escapes': '#15803d'
                                    }[r.nmd] || '#475569';
                                    const chip = '<span style="display:inline-block;padding:2px 9px;'
                                        + 'border-radius:10px;background:' + colour + ';color:#fff;'
                                        + 'font-size:11.5px;font-weight:700">' + esc(r.nmdWord) + '</span>';
                                    const frame = '<span style="display:inline-block;margin-left:6px;'
                                        + 'padding:2px 9px;border-radius:10px;background:'
                                        + (r.frame.inFrame ? '#15803d' : '#c0392b')
                                        + ';color:#fff;font-size:11.5px;font-weight:700">'
                                        + (r.frame.inFrame ? 'in frame' : 'frameshift') + '</span>';
                                    const body = chip + frame
                                        + '<div style="margin-top:8px;font-weight:600">' + esc(r.headline) + '</div>'
                                        + (r.donor.intact ? '' : ('<div style="margin-top:6px;color:#d97706">'
                                            + 'The annotated donor reads ' + esc(r.donor.reads)
                                            + ', not GT, on the sequence loaded.</div>'));
                                    const notes = '<ul style="margin:0 0 0 16px;padding:0">'
                                        + r.lines.map((l) => '<li style="margin:3px 0">' + esc(l) + '</li>').join('')
                                        + '</ul>';
                                    const foot = '<div style="font-size:11px;color:#9fc4d4">' + esc(r.note) + '</div>';

                                    const applyWith = (mutate) => async () => {
                                        let out = null;
                                        try {
                                            out = await exec('baja/bio/splicing/apply-donor-merge.js',
                                                selectedTrack, annotation, r,
                                                { mutate: !!mutate, graph: graph });
                                        } catch (e) { out = { ok: false, reason: ('' + (e && e.message ? e.message : e)) }; }
                                        if (!out || !out.ok) {
                                            const why = (out && out.reason) || 'The merge could not be applied.';
                                            graph.showSideMenu([{ type: 'html', label: plain(why), html: esc(why) },
                                                { type: 'separator' }, back, close], null, title);
                                            return;
                                        }
                                        // THE EXON IS GONE AS IT WAS, so there is nothing to go Back
                                        // to: the menu this came from describes a transcript that no
                                        // longer exists. The result stands on its own and closes.
                                        graph.showSideMenu([
                                            { type: 'html', label: plain(out.message), html: esc(out.message) },
                                            { type: 'separator' }, close
                                        ], null, title);
                                    };

                                    graph.showSideMenu([
                                        { type: 'html', label: plain(r.nmdWord + '. ' + r.headline), html: body },
                                        { type: 'separator' },
                                        { type: 'html', label: plain(r.lines.join(' ')), html: notes },
                                        { type: 'html', label: 'A prediction, not a measurement.', html: foot },
                                        { type: 'separator' },
                                        { label: 'Merge the exons', emphasis: 'danger',
                                          click: applyWith(false), move: () => { } },
                                        // The oligo case and the mutant case are different
                                        // experiments: an oligo occupies the site and leaves the
                                        // sequence alone, so mutating is the explicit choice.
                                        { label: 'Merge and mutate the donor GT', emphasis: 'danger',
                                          click: applyWith(true), move: () => { } },
                                        back,
                                        close
                                    ], null, title);
                                },
                                move: () => { log('') }
                            },
                            {
                                // ACCEPTOR COMPETITION: WHAT ELSE COULD BE THIS EXON'S 3' SPLICE SITE.
                                // A site's own score says little; its score against its neighbours says
                                // whether it holds. A 0.4 acceptor with nothing above 0.1 near it is used
                                // every time, and a 0.8 sitting thirty bases from a 0.9 is a site that
                                // shifts.
                                //
                                // Next to Redirect acceptor above on purpose, and they answer different
                                // questions off the same site: AG scanning asks what happens WHEN this
                                // acceptor is destroyed, by the first-AG rule; this asks what is already
                                // competing with it while it is intact, by score.
                                //
                                // SITE STRENGTH, NOT PSI. The model scores how much a position looks like
                                // a 3' splice site, not what fraction of transcripts used it, and the
                                // panel says so under every number.
                                label: 'Acceptor competition (window)',
                                click: async (xwc, ywc) => {
                                    // THE PANEL OPENS BEFORE THE WORK: a floating menu ends its session
                                    // ~80 ms after an item's click returns unless that item opened another
                                    // menu, and an async click returns the moment it first awaits. There
                                    // is a model load behind this one.
                                    if (!selectedTrack) { graph.setMessage(' No track selected '); return; }
                                    const esc = (t2) => ('' + t2).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
                                    // __orderMenu moves any row whose label holds Back / Cancel / Close /
                                    // Done to the bottom as navigation; a zero-width space keeps a
                                    // sentence where it was written.
                                    const plain = (t2) => ('' + t2).replace(/\b(back|cancel|close|done)\b/gi, (w2) => w2[0] + '\u200b' + w2.slice(1));
                                    const title = 'Acceptor competition \u00b7 ' + ((annotation && annotation.name) || 'this exon');
                                    const back = { label: '\u2039 Back', click: () => { graph.showSideMenu(t); }, move: () => { } };
                                    const close = { label: 'Close', click: () => { graph.showSideMenu(null); }, move: () => { } };

                                    const show = async (win) => {
                                        graph.showSideMenu([
                                            { type: 'html', label: plain('Scoring\u2026'),
                                              html: 'Scoring every acceptor position within ' + win.toLocaleString()
                                                  + ' bases of this exon\u2019s acceptor\u2026' },
                                            { type: 'separator' }, close
                                        ], null, title);
                                        let r = null, err = null;
                                        try {
                                            r = await exec('baja/bio/splicing/acceptor-competition.js',
                                                selectedTrack, annotation, { window: win, top: 12 });
                                        } catch (e) { r = null; err = ('' + (e && e.message ? e.message : e)); }
                                        if (!r || !r.ok) {
                                            const why = (r && r.reason) || err || 'This acceptor could not be scored.';
                                            graph.showSideMenu([{ type: 'html', label: plain(why), html: esc(why) },
                                                { type: 'separator' }, back, close], null, title);
                                            return;
                                        }
                                        // FULL SCREEN, NOT A SIDE PANEL. Competition is a
                                        // picture: where the other acceptors are, how far off,
                                        // how tall, and which side of the exon boundary they sit
                                        // on. As a list it read as a contradiction -- "rank 1 of
                                        // 4" above "level with a competing site", neither of them
                                        // saying which site was meant. The panel closes behind it.
                                        try { graph.showSideMenu(null); } catch (e) { }
                                        const made = await exec('baja/bio/splicing/acceptor-competition-view.js',
                                            graph, selectedTrack, annotation, r);
                                        if (!made) {
                                            // The drawing is the answer, so a failure to draw is not
                                            // something to paper over with the numbers alone.
                                            graph.showSideMenu([
                                                { type: 'html', label: plain(r.headline),
                                                  html: esc(r.headline) + '<div style="font-size:11px;'
                                                      + 'color:#9fc4d4;margin-top:6px">The full-screen '
                                                      + 'picture could not be opened, so this is the '
                                                      + 'summary only.</div>' },
                                                { type: 'separator' }, back, close
                                            ], null, title);
                                        }
                                    };

                                    // Drawn synchronously, before the first await, for the same reason as
                                    // the scan above: this is what keeps the menu session open.
                                    graph.showSideMenu([
                                        { type: 'html', label: plain('Scoring\u2026'),
                                          html: 'Scoring the acceptors around this exon\u2026' },
                                        { type: 'separator' }, back, close
                                    ], null, title);
                                    await show(300);
                                },
                                move: () => { log('') }
                            },
                            {
                                label: 'Remove exon',
                                click: async (xwc, ywc) => {

                                    let confirm = await exec('baja/lib/confirm.js', 'Are you sure you want to remove this?', async () => {
                                        selectedTrack.removeAnnotation(annotation);
                                        // Re-translate across the exons that remain. generateORF() alone
                                        // rebuilt the old peptide: it splices the CDS annotations, and the
                                        // CDS piece inside the removed exon was still there.
                                        let r = null;
                                        try { r = await exec('baja/bio/orfs/retranslate-after-exon-change.js', selectedTrack, annotation); } catch (e) { r = null; }
                                        if (!r || !r.handled) {
                                            try { selectedTrack.generateORF(); } catch (e) { }
                                        }
                                        try { if (graph.wake) graph.wake(); } catch (e) { }
                                        if (r && r.message) {
                                            try { graph.setResultMessage ? graph.setResultMessage(' ' + r.message + ' ') : graph.setMessage(' ' + r.message + ' '); } catch (e) { }
                                        }
                                    })
                                    await showModal(confirm)

                                }
                                ,
                                move: () => {
                                    log('')
                                }
                            },
                            {
                                label: 'Set exon donor',
                                click: async (xwc, ywc) => {
                                    let startx = 0;
                                    if (selectedTrack.strand < 0) {
                                        startx = annotation.xi;
                                    }
                                    else {
                                        startx = annotation.xf;
                                    }
                                    if (!selectedTrack) {
                                        graph.setMessage(" No track selected ");
                                        return;
                                    }
                                    setTimeout(() => {
                                        graph.addMouseDownListener(async (x, y) => {

                                            if (selectedTrack.strand < 0) {
                                                let wgx = Math.floor(selectedTrack.tgraph.Xwc(x - selectedTrack.tgraph.xi * 2));
                                                annotation.xi = wgx;
                                            }
                                            else if (selectedTrack.strand < 0) {
                                                let wgx = Math.floor(selectedTrack.tgraph.Xwc(x - selectedTrack.tgraph.xi * 2));
                                                annotation.xf = wgx;
                                            }
                                            setTimeout(() => {
                                                graph.setMessage(" Ctrl+z to undo.", graph.X(x), graph.Y(y) - 30)

                                                graph.setMouseMode('navigate');
                                                selectedTrack.generateORF();

                                            }, 400)
                                        })
                                        graph.addMouseUpListener((x, y) => {

                                        })
                                        graph.addMouseMoveListener((x, y) => {
                                            graph.setMessage(" Click on the new donor site.", graph.X(x), graph.Y(y) - 30)

                                            let ay = graph.Y(selectedTrack.tgraph.Y(annotation.y))
                                            y = graph.Y(y)
                                            if (Math.abs(ay - y) < 100) {
                                                if (selectedTrack.strand < 0) {
                                                    let wgx = Math.floor(selectedTrack.tgraph.Xwc(x - selectedTrack.tgraph.xi * 2));
                                                    annotation.xi = wgx;
                                                }
                                                else {
                                                    let wgx = Math.floor(selectedTrack.tgraph.Xwc(x - selectedTrack.tgraph.xi * 2));
                                                    annotation.xf = wgx;
                                                }
                                            }
                                            else {
                                                if (selectedTrack.strand < 0) {
                                                    annotation.xi = startx;
                                                }
                                                else {
                                                    annotation.xf = startx;
                                                }
                                            }
                                            selectedTrack.generateORF();

                                        })
                                    }, 1000)

                                }
                                ,
                                move: () => {
                                    log('')
                                }
                            },

                            {
                                label: 'Set exon acceptor',
                                click: async (xwc, ywc) => {
                                    let startx = 0;
                                    if (selectedTrack.strand < 0) {
                                        startx = annotation.xf;
                                    }
                                    else {
                                        startx = annotation.xi;
                                    }
                                    if (!selectedTrack) {
                                        graph.setMessage(" No track selected ");
                                        return;
                                    }
                                    setTimeout(() => {
                                        graph.addMouseDownListener(async (x, y) => {

                                            if (selectedTrack.strand < 0) {
                                                let wgx = Math.floor(selectedTrack.tgraph.Xwc(x - selectedTrack.tgraph.xi * 2));
                                                annotation.xf = wgx;
                                            }
                                            else if (selectedTrack.strand < 0) {
                                                let wgx = Math.floor(selectedTrack.tgraph.Xwc(x - selectedTrack.tgraph.xi * 2));
                                                annotation.xi = wgx;
                                            }
                                            setTimeout(() => {
                                                graph.setMessage(" Ctrl+z to undo.", graph.X(x), graph.Y(y) - 30)

                                                graph.setMouseMode('navigate');
                                                selectedTrack.generateORF();

                                            }, 400)
                                        })
                                        graph.addMouseUpListener((x, y) => {

                                        })
                                        graph.addMouseMoveListener((x, y) => {
                                            graph.setMessage(" Click on the new acceptor site.", graph.X(x), graph.Y(y) - 30)
                                            let ay = graph.Y(selectedTrack.tgraph.Y(annotation.y))
                                            y = graph.Y(y)
                                            if (Math.abs(ay - y) < 100) {
                                                if (selectedTrack.strand < 0) {
                                                    let wgx = Math.floor(selectedTrack.tgraph.Xwc(x - selectedTrack.tgraph.xi * 2));
                                                    annotation.xf = wgx;
                                                }
                                                else {
                                                    let wgx = Math.floor(selectedTrack.tgraph.Xwc(x - selectedTrack.tgraph.xi * 2));
                                                    annotation.xi = wgx;
                                                }
                                            }
                                            else {
                                                if (selectedTrack.strand < 0) {
                                                    annotation.xf = startx;
                                                }
                                                else {
                                                    annotation.xi = startx;
                                                }
                                            }
                                            selectedTrack.generateORF();
                                        })
                                    }, 100)

                                }
                                ,
                                move: () => {
                                    log('')
                                }
                            }

                        ]
                        graph.showSideMenu(t)
                    }
                    ,
                    move: () => {
                        log('')
                    }
                },
            ]

        }),

        'Phylon': createIon( async (annotation, selectedTrack, graph, genegraph_panel_layout, x) => {
            let sub = await exec ( 'baja/manchester/menu/phylon-menu', graph, genegraph_panel_layout)
            return [
                {
                    label: 'Phylon',
                    click: async (xwc, ywc) => {

                        graph.showSideMenu(sub);

                    }
                    ,
                    move: () => {
                        log('')
                    }
                }

            ]

        })

    }
}
