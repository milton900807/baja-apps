function (graph, genegraph_panel_layout, selectedTrack) {




    if (!selectedTrack) {
        if (getSelectedTracks() != null && getSelectedTracks().length > 0)
            selectedTrack = getSelectedTracks()[0]
    }


    return new Promise(async (resolve, reject) => {
        graph.clearMouseListeners('baja/manchester/menu/mouse-over-highlight.js');
        graph.showMenu([
            {
                'label': 'Track Details', click: async () => {
                    await exec('baja/manchester/menu/properties.js', graph, selectedTrack)
                    if (isMobile()) {
                        CurrentLayout.clearComponent('mainPanel')
                        CurrentLayout.setComponent('mainPanel', genegraph_panel_layout);

                    }

                }
            },
            {
                'label': 'Complement sequence', click: async () => {
                    var complement = {
                        'C': 'G',
                        'G': 'C',
                        'A': 'T',
                        'T': 'A',
                        'N': 'N',
                        ',': ','
                    }
                    if (selectedTrack) {
                        let sequence = selectedTrack.sequence;
                        selectedTrack.sequence = sequence.replace(/[A,C,T,G,N]/gi, m => complement[m]);
                    }

                    if (isMobile()) {
                        CurrentLayout.clearComponent('mainPanel')
                        CurrentLayout.setComponent('mainPanel', genegraph_panel_layout);

                    }

                }
            }, {
                'label': 'Clear layers', click: async () => {
                    if (selectedTrack) {
                        let confirm = await exec('baja/lib/confirm.js', 'Are you sure you want to remove all layers on this track?', async () => {
                            selectedTrack.track_layers = []
                        })
                        showModal(confirm)
                    }
                }
            },
            {
                label: 'Create mutant track',
                click: (xwc, ywc) => {
                    let seq = selectedTrack.sequence;
                    if (!seq) {
                        prompt(" No sequence found ")
                    } else {
                        let track = selectedTrack.createTrackFromAnnotation('CDNA')
                        track.targetPhase = selectedTrack.targetPhase;
                        graph.track.push(graph.ensureUniqueTrackName ? graph.ensureUniqueTrackName(track) : track);
                        // Data is mirrored from the parent by the per-draw diff sync.
                        try { track.syncFromParent(); } catch (e) { }
                    }
                },
                move: () => {
                    log('move running offtargets....')
                }

            },
            {
                'label': 'Reverse sequence', click: async () => {
                    let confirm = await exec('baja/lib/confirm.js', 'Are you sure you want to reverse the transcript orientation?', async () => {
                        if (selectedTrack) {
                            let sequence = selectedTrack.sequence;
                            selectedTrack.sequence = sequence.split('').reverse().join('');
                        }
                        if (isMobile()) {
                            CurrentLayout.clearComponent('mainPanel')
                            CurrentLayout.setComponent('mainPanel', genegraph_panel_layout);

                        }
                    })
                    showModal(confirm)
                }
            },
            {
                label: 'Show/Hide SNPs',
                click: (xwc, ywc) => {
                    start = -1;
                    end = -1;
                    let tr = selectedTrack
                    tr.showSnpIndels = !tr.showSnpIndels;
                },
                move: () => {
                }
            },
            {
                label: 'Create mRNA',
                click: async (xwc, ywc) => {
                    // One builder, in baja/bio/orfs/make-mrna.js: this was the same twenty
                    // lines in two menus, and the typed command could reach neither.
                    const r = await exec('baja/bio/orfs/make-mrna.js', graph, selectedTrack,
                        'CDNA', genegraph_panel_layout);
                    if (r && r.error) { try { graph.setMessage(r.error, 8); } catch (e) { } }

                }
                ,
                move: () => {
                    log('move running offtargets....')
                }
            }
            ,
            {
                label: `Copy to new track`,
                click: async (xwc, ywc) => {
                    // THE SAME COPY THE Duplicate ITEM MAKES. This used Object.assign, which
                    // copies the track's FIELDS and therefore shares the arrays they point at:
                    // the copy's annotations, oligos, variants and structures were the
                    // original's own lists. Deleting the benign variants from the copy deleted
                    // them from the original, which is the one thing copying a track is for.
                    // The orf had already been noticed and set to null for exactly this reason;
                    // every other collection had the same problem and no such line.
                    //
                    // Track.copyTrack rebuilds each collection and re-points every item's
                    // back-reference at the copy, and baja/bio/copy-track.js puts it on the
                    // canvas and keeps the name unique. One copy, one implementation.
                    if (!selectedTrack) {
                        if (getSelectedTracks() != null && getSelectedTracks().length > 0)
                            selectedTrack = getSelectedTracks()[0]
                    }
                    if (!selectedTrack) { try { graph.setMessage(' No track to copy. '); } catch (e) { } return; }

                    graph.pushOntoHistory();
                    start = -1;
                    end = -1;
                    let r = null;
                    try {
                        r = await exec('baja/bio/copy-track.js', graph, selectedTrack, '', genegraph_panel_layout);
                    } catch (e) {
                        try { graph.setMessage(' Could not copy the track: ' + ((e && (e.message || e)) || 'it failed') + ' '); } catch (e2) { }
                        return;
                    }
                    if (r && r.error) { try { graph.setMessage(' ' + r.error + ' '); } catch (e) { } return; }
                    try { if (graph.wake) graph.wake(); } catch (e) { }
                },
                move: () => {
                }
            },
            {
                label: `Remove track annotations`,
                click: (xwc, ywc) => {
                    graph.pushOntoHistory();
                    selectedTrack.annotations = [];
                },
                move: () => {
                }
            },
            {
                label: `Delete track `,
                click: (xwc, ywc) => {
                    start = -1;
                    end = -1;
                    let removeset = []
                    for (let t = 0; t < graph.track.length; t++) {
                        if (graph.track[t] === selectedTrack && graph.track[t].name === selectedTrack.name) {
                            removeset.push(t);
                        }
                    }
                    for (let r of removeset) {
                        graph.removeTrack(r)
                    }

                },
                move: () => {
                }
            },

        ])

        return resolve()

    })
}
