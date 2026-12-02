let screenActions = {
    label: 'Compounds', 'items': [
        {
            label: 'Tile...',
            ionfunction: createIonFunction(async () => {
                graph.setMessage('Select a point on a track')
                exec('baja/manchester/menu/paint-oligos.js', graph)
            })
        },
        {
            label: 'Tile on track variants',
            ionfunction: createIonFunction(async () => {
                if (graph.track.length > 0) {
                    let hasSnpindel = 0;
                    for (let t of graph.track) {
                        if (t.snpindels.length > 0) {
                            hasSnpindel = 1;
                        }
                    }
                    if (hasSnpindel == 1) {
                        graph.setMessage('Choose variant to tile...')
                        await exec('baja/manchester/annotation/paint-oligos-snps.js', graph)
                    } else {
                        graph.setMessage('No variants found')
                    }
                }
            })

        },

        {
            label: 'Draw',
            ionfunction: createIonFunction(async () => {
                if (!graph.props.selected_chemistry) {
                    graph.setMessage('No chemistry selected.')
                    return;
                }
                graph.setMessage('Select location on track')
                exec('baja/manchester/menu/draw-oligos.js', graph)
            })
        },
        {
            label: 'Paste Sequences',
            ionfunction: createIonFunction(async () => {
                showModal({
                    wid: 'card',
                    height: '100%',
                    data: {
                        cards: [
                            [
                                {

                                    'width': '100%',
                                    'component': {
                                        wid: 'menu',
                                        data: {
                                            menus: [
                                                {
                                                    'label': 'Type', 'items': [

                                                        {
                                                            'label': 'Sequences list', 'ionfunction': createIonFunction(async () => {
                                                                let paste_sequences_panel = await exec('baja/chem/paste-sequences-nochem.js', graph)
                                                                await showModal(paste_sequences_panel)

                                                            })
                                                        },
                                                        {
                                                            'label': 'ID | sequences| KD', 'ionfunction': createIonFunction(async () => {
                                                                let paste_sequences_panel = await exec('baja/chem/paste-sequences-nochem.js', graph)
                                                                await showModal(paste_sequences_panel)
                                                            })
                                                        },
                                                    ]
                                                },
                                            ]
                                        }
                                    }

                                }
                            ]]
                    }
                }, 200, 100)

            })
        },
        {

            'label': 'Define synthesis sequence', 'ionfunction': createIonFunction(async () => {

                if (graph.selectedCompounds && graph.selectedCompounds.length > 0) {
                    let seqMode = '';
                    let modify_sequence = {
                        wid: 'card',
                        data: {
                            "style.padding-top": '10px',
                            cards: [
                                [
                                    {
                                        'width': '100%',
                                        'component': {
                                            wid: 'mt-button', data: {
                                                buttons: [
                                                    {
                                                        label: 'Cancel and return to Design', ionFunction: createIonFunction(() => {
                                                            hideAllModal();

                                                            CurrentLayout.clearComponent('mainPanel')
                                                            CurrentLayout.setComponent('mainPanel', genegraph_panel_layout);

                                                        })
                                                    },
                                                ]
                                            }
                                        }
                                    },
                                    {
                                        'title': ' ', 'body': ` `,
                                        'width': '100%',
                                        'component':
                                        {
                                            wid: 'html',
                                            data: `
                                         <font color="red"> NOTE: any modifications to synthesis sequence will require the re-registration </font>
                                        <hr>
                                        <h4>Select a sequence orientation for synthesis:</h4>
                                        `
                                        }
                                    },
                                    {

                                        'title': ' ', 'body': ` `,
                                        'width': '100%',
                                        'component':
                                        {
                                            wid: 'radio-buttons',
                                            data: {
                                                'selected': "0",
                                                'buttons': [
                                                    {
                                                        'label': 'Target sequence', ionfunction: createIon(() => {
                                                            seqMode = "Target sequence";
                                                        }
                                                        )
                                                    }, {
                                                        'label': 'Complement of target sequence', ionfunction: createIon(() => {
                                                            seqMode = "Complement of target sequence";
                                                        }
                                                        ),
                                                    },
                                                    {
                                                        'label': 'Reverse complement of target sequence', ionfunction: createIon(() => {
                                                            seqMode = "Reverse complement of target sequence";
                                                        }
                                                        )
                                                    }
                                                ],
                                            }
                                        }
                                    },

                                    {
                                        'width': '100%',
                                        'component': {
                                            wid: 'mt-button', data: {
                                                buttons: [
                                                    {
                                                        label: 'Apply', ionFunction: createIonFunction(async () => {
                                                            hideAllModal();

                                                            await exec('baja/manchester/apply-synthesis-sequence', graph, seqMode)
                                                            graph.setMessage("All modifications to chemistry and/or seqeunce will require structure registration.")

                                                            CurrentLayout.clearComponent('mainPanel')
                                                            CurrentLayout.setComponent('mainPanel', genegraph_panel_layout);
                                                        })
                                                    },
                                                ]
                                            }
                                        }
                                    },

                                ]]
                        }
                    }

                    CurrentLayout.clearComponent('mainPanel')
                    CurrentLayout.setComponent('mainPanel', modify_sequence);

                } else {
                    graph.setMessage(' No oligos are selected. ')
                }
            })
        },

        {
            label: 'Move oligo (XY)',
            ionfunction: createIonFunction(async () => {
                graph.setMessage('Select a locus on a track')
                exec('baja/manchester/menu/move-oligos.js', graph)
            })
        },
        {
            label: 'Move oligo (Y)',
            ionfunction: createIonFunction(async () => {
                graph.setMessage('Select a locus on a track')
                exec('baja/manchester/menu/move-oligos-vertical.js', graph)
            })
        },
        {
            label: 'View oligo',
            ionfunction: createIonFunction(async () => {
                graph.setMessage('Select a track')
                exec('baja/manchester/menu/find-oligos.js', graph)
            })
        },
        {
            label: 'Select all',
            ionfunction: createIonFunction(async () => {

                // SELECT ALL SAID A NUMBER AND SELECTED NOTHING. setSelectedCompounds assigns
                // this.selectedCompounds and nothing else; what makes a compound selected is its
                // own flag, which the canvas draws from and which syncSelectionWindow rebuilds the
                // selection window from. So this reported Total selected: 210 over a panel showing
                // only whatever had been lassoed, because the lasso is the one path that flags.
                let total = []
                for (let t of graph.track) {
                    for (let o of t.oligos) {
                        total.push({ 'o': o, 't': t })
                    }
                }
                const __did = await exec('baja/chem/select-compounds-set.js', graph, total, {});
                // Counted from the compounds that took the selection, not from the ones gathered.
                graph.setMessage('Total selected: ' + ((__did && __did.drawn) || 0)
                    + ((__did && __did.why) ? ('. ' + __did.why) : ''));
                graph.currentShape = null;
            })
        },
        {
            // THE RED ONES ON THEIR OWN. "Select all" and then unpicking the good ones is the
            // long way round to the question a finished design is usually asked: which of
            // these are flagged. Judged by the colour the drawing uses rather than by a score
            // threshold repeated here, so this row and the canvas cannot disagree about what
            // red means; flagReason covers a compound carrying a warning whose colour was set
            // some other way.
            label: 'Select warnings only (red)',
            ionfunction: createIonFunction(async () => {
                let total = [], seen = 0;
                for (let t of graph.track) {
                    for (let o of t.oligos) {
                        seen++;
                        if (o && (o.color === 'red' || o.flagReason)) total.push({ 'o': o, 't': t });
                    }
                }
                // Through the one selector: assigning the array selects nothing, which is why
                // this reported a count over an unchanged selection window.
                const __did = await exec('baja/chem/select-compounds-set.js', graph, total, {});
                const __n = (__did && __did.drawn) || 0;
                graph.setMessage(__n
                    ? ('Selected ' + __n + ' flagged compound' + (__n === 1 ? '' : 's')
                        + ' of ' + seen + ((__did && __did.why) ? ('. ' + __did.why) : ''))
                    : (total.length
                        ? ('Found ' + total.length + ' flagged compound' + (total.length === 1 ? '' : 's')
                            + ' but none of them took the selection')
                        : ('Nothing is flagged: none of the ' + seen + ' compound'
                            + (seen === 1 ? ' is' : 's are') + ' red')));
            })
        },
        {
            // The same question with every other field attached: score, GC, Tm, length,
            // modality, which fault the scorer named, and a live count so the answer is
            // visible before the selection changes rather than after.
            label: 'Select by criteria\u2026',
            ionfunction: createIonFunction(async () => {
                await exec('baja/manchester/menu/select-compounds-by.js', graph, null);
            })
        },
        {
            // NOT ALLELE-SELECTIVE, DECIDED FROM THE SEQUENCES. A compound whose target is
            // the reference under it binds the wild-type allele exactly as well as the
            // mutant one. The allele_only tick on Select by criteria cannot answer this: it
            // reads a record the allele-selective designer wrote, and a pasted or imported
            // compound has none. This asks the two sequences instead.
            label: 'Select the ones that are not allele-selective\u2026',
            ionfunction: createIonFunction(async () => {
                await exec('baja/manchester/menu/select-compounds-on-reference.js', graph, { mode: 'not_selective' });
            })
        },
        {
            label: 'Select the allele-selective ones\u2026',
            ionfunction: createIonFunction(async () => {
                await exec('baja/manchester/menu/select-compounds-on-reference.js', graph, { mode: 'selective' });
            })
        },
        {
            // GETTING TO THE SELECTION. A count in the panel does not say where, and zoomed
            // out to a whole gene a compound is a pixel or two wide.
            label: 'Zoom to the selected ones\u2026',
            ionfunction: createIonFunction(async () => {
                await exec('baja/manchester/menu/zoom-to-selected-compounds.js', graph);
            })
        },
        {
            // The badge rather than the selection: on a canvas of 210 compounds, which ones
            // discriminate is a thing to SEE, and a selection only says how many.
            label: 'Mark the allele-selective ones (AS)\u2026',
            ionfunction: createIonFunction(async () => {
                await exec('baja/manchester/menu/select-compounds-on-reference.js', graph, { markOnly: true });
            })
        },
        {
            label: 'Clear all',
            ionfunction: createIonFunction(async () => {
                let zoom_to = {
                    wid: 'card',
                    componentRef: 'bottomPanel',
                    data: {
                        height: '800px',
                        cards: [
                            [
                                {
                                    'title': ' ', 'body': ``
                                    ,
                                    'width': '90%',
                                    'component':
                                    {
                                        wid: 'html',
                                        data: '<font color=red> Are you sure you want to remove all compounds? </font>'
                                    }
                                },
                                {
                                    'title': '',
                                    'width': '100%',
                                    'component': {
                                        wid: 'mt-button', data: {
                                            buttons: [
                                                {
                                                    label: 'Yes', ionFunction: createIonFunction(() => {

                                                        let c = 0;
                                                        for (let t of graph.track) {
                                                            t.oligos = []
                                                        }
                                                        graph.setMessage(" Compounds removed from all tracks.");
                                                        hideAllModal();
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
                showModal(zoom_to)

            })
        },
        {
            label: 'Apply compound filtering rule',
            ionfunction: createIonFunction(async () => {
                await exec('baja/manchester/annotation/dynamic-rule-application.js', graph);
            })
        }
    ]
}
