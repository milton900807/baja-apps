function (graph, genegraph_panel_layout, tracks, runOn) {

    // THE MODEL CATALOGUE, in one place.
    //   let { books, groups } = await exec('baja/ml/models-catalogue.js', graph, L, tracks, runOn)
    //
    // This was the BOOKS array inside baja/ml/models-library.js. It is out here because the
    // library is no longer the only way to reach a model: the track menu lists the same models
    // as a submenu, so a model can be run without going through the reading room first. Two
    // copies of a catalogue drift -- a model added to one and not the other is a model that
    // exists in the shelf and not in the menu, or the reverse -- and neither copy tells you
    // which is out of date.
    //
    // `runOn(title, fn)` is how a book gets its tracks. The caller owns that decision: the
    // library asks which track when several are loaded, the track menu already knows. Every
    // book calls it the same way, so a book does not know or care which one opened it.
    //
    // Every figure and caveat below is taken from the model libraries' own documentation
    // (py/bajair-lib, py/bajaclip-lib, py/bajanmd-lib, py/bajasplice-lib), not estimated here. Where a library
    // states a limitation, it is repeated rather than smoothed over -- a model shelf that only
    // lists capabilities invites people to over-read the output.

    return (async () => {
        const L = genegraph_panel_layout;
        const __onParentTrack = runOn;
    const BOOKS = [
        {
            title: 'Secretion', badge: 'Secretome', ready: true,
            blurb: 'Is the protein secreted, and where is the signal along the sequence?',
            // No picker: the only choice is which training set, and the default is the
            // better one everywhere. The runner reads the track's own reading frame.
            open: () => __onParentTrack('Secretion',
                (list) => exec('baja/bio/protein/secretion-profile.js', graph, L, list, null, 'light_hm')),
            docs: {
                summary: 'Scores whether a protein is secreted from its sequence alone, and draws '
                    + 'the score along the track as a filled curve with a polynomial fitted over it. '
                    + 'The curve answers "if the protein began at this residue, would it look '
                    + 'secreted?", so it peaks over signal peptides and signal anchors.',
                provenance: 'Gradient-boosted trees over 96 sequence features, trained here on 36,681 '
                    + 'human and mouse proteins — Human Protein Atlas secretome for human, UniProt '
                    + 'subcellular location for mouse — with whole homology clusters held out at 30% '
                    + 'identity. Held-out AUROC 0.95, and 0.97 for the larger language-model variant '
                    + 'that is not served here. Runs locally with bundled weights; no service is called.',
                usage: 'Select a sequence range to profile just that part, or run it on the whole '
                    + 'track. Tracks are nucleotide, so the protein is taken from the track\'s own '
                    + 'coding sequence, exon-aware; a track with no CDS is translated in frame 1 and '
                    + 'says so. Needs at least 30 residues. Read the curve as secretory-signal '
                    + 'strength, not destination: ER- and membrane-retained proteins carry the same '
                    + 'N-terminal signal and peak just as high, single-pass receptors score high, and '
                    + 'proteins exported without a signal peptide (Hsp70, ALIX, gasdermin-D) score '
                    + 'near zero.',
                // No chooser on purpose. shelf.js disables Load until a choice list
                // resolves and leaves it disabled, silently, on several paths — an
                // inert green button with no message. The only choice here is which
                // training set, the default is the better one for mammalian tracks,
                // and it is not worth that failure mode.
                links: []
            }
        },
        {
            title: 'RNA–protein coupling', badge: '7 studies', ready: true,
            blurb: 'When this gene\'s mRNA changes, how much does its protein change — and how reliably?',
            open: () => __onParentTrack('RNA–protein coupling',
                (list) => exec('baja/bio/protein/rna-protein-correlation.js', graph, L, list, null)),
            docs: {
                summary: 'Predicts two numbers from the protein and mRNA sequence. TRANSFER is how much '
                    + 'the protein moves when its mRNA moves — the log-log slope of protein on mRNA across '
                    + 'samples — on a normalized scale where the typical gene is 1.0: below 1 the protein '
                    + 'is buffered (ribosomal and complex subunits; RPL5 is 0.27), above 1 it is responsive. '
                    + 'ρ is how reliably protein follows mRNA. Drawn as a bar over the coding exons at the '
                    + 'predicted transfer (the typical gene sits at mid-height), with a line at the MEASURED '
                    + 'transfer where any study quantified the protein. The annotation also gives the gene\'s '
                    + 'mRNA half-life: longer-lived mRNAs carry more protein per mRNA (Spearman 0.31) but '
                    + 'half-life does not change how closely protein follows mRNA.',
                provenance: 'Labels combine 7 paired mRNA/protein studies — CPTAC (10 cancer types), CCLE and '
                    + 'Sanger cell lines, TCGA breast, ovarian (two labs) and colorectal tumours, NCI-60 — '
                    + 'four mass-spec methods. Mass spec compresses protein ratios by different amounts, so '
                    + 'each study\'s slopes are divided by its median gene before combining, weighted by '
                    + 'samples and by how well each study agrees with the rest. 11,039 proteins. The model '
                    + '(ESM-2 3B protein embeddings + protein features + mRNA features: UTR lengths, codon '
                    + 'usage, uORFs, AU-rich and Pumilio elements) reaches Spearman 0.51 for transfer and '
                    + '0.55 for ρ with whole homology clusters held out. Held out one study at a time, it '
                    + 'predicts most studies better than a model trained on CPTAC alone (CCLE ρ 0.55 vs '
                    + '0.51). It is precomputed for every GENCODE v50 protein; an edited or variant protein '
                    + 'is scored live by protein features alone (Spearman 0.33), and the result says which '
                    + 'was used. mRNA half-life: consensus of 49 datasets (Agarwal & Kelley 2022). Runs '
                    + 'locally; no service is called.',
                usage: 'Run it on a protein-coding track, or select a range to score the ORF inside it. The '
                    + 'protein comes from the track\'s own ORF, exon-aware; a track with no ORF is not '
                    + 'scored. Needs at least 30 residues. Where a MEASURED value exists, trust it over the '
                    + 'prediction; the per-study values are in the log, and studies can disagree (NEK1: '
                    + '0.99 in CPTAC tumours, 0.40 in CCLE cell lines). Transfer is relative to the typical '
                    + 'gene, not an absolute fold change: the absolute slope depends on how protein is '
                    + 'measured (a typical gene moves ~0.3 log2 of protein per log2 of mRNA in TMT data). '
                    + 'Flat mRNA cannot move protein, so transfer matters for genes whose mRNA varies.',
                links: [
                    { title: 'CPTAC pan-cancer proteogenomics', url: 'https://proteomics.cancer.gov/programs/cptac',
                      note: 'The largest of the seven paired studies.' },
                    { title: 'ESM-2 protein language model', url: 'https://github.com/facebookresearch/esm',
                      note: 'The protein embeddings behind the full model.' },
                    { title: 'Agarwal & Kelley 2022, human mRNA half-life compendium', url: 'https://doi.org/10.1186/s13059-022-02811-x',
                      note: 'The 54 half-life datasets the consensus is built from.' }
                ]
            }
        },
        {
            title: 'Protein dynamic range', badge: '78 tissues', ready: true,
            blurb: 'How widely does this protein vary between samples of a tissue — predicted from mRNA?',
            // The tissue comes from the picker and is passed straight through to the runner.
            open: (tissue) => __onParentTrack('Protein dynamic range',
                (list) => exec('baja/bio/protein/protein-dynamic-range.js', graph, L, list, null, tissue)),
            docs: {
                summary: 'Predicts how widely the protein\'s level varies between samples of the chosen '
                    + 'tissue: its 5–95% spread as a fold change and its rank among all proteins. Drawn '
                    + 'as a bar over the coding exons at that rank (taller = more variable), a black line '
                    + 'at its MEASURED variability rank where a proteomics study quantified it, and an '
                    + 'annotation naming the tissues where it varies most. CYP3A4, for example, varies '
                    + 'most in intestine, liver and pancreas; splicing factors such as SF3B1 barely vary.',
                provenance: 'A model learned protein range from mRNA range across 7 paired mRNA/protein '
                    + 'studies (42k gene × study rows), keeping mRNA range as the backbone and adding a '
                    + 'shrunk correction from the gene\'s sequence, mRNA level, sample type and platform, '
                    + 'then a monotone calibration. Held out one study at a time it ranks protein '
                    + 'variability better than mRNA range alone in every study (CPTAC 0.84 vs 0.76); per '
                    + 'cancer type, with CPTAC held out of training, 0.62–0.79, better in all 10. It was '
                    + 'run on each tissue\'s own RNA: 10 CPTAC tumour types, 19 DepMap cell-line '
                    + 'lineages and 49 GTEx healthy tissues. Healthy tissues are NOT validated — there '
                    + 'is no matched normal-tissue proteomics here and the model never saw normal tissue.',
                usage: 'Pick a tissue, then run it on a protein-coding track. The gene comes from the '
                    + 'track\'s own ORF (the exact annotated protein) or the track name. Folds are on a '
                    + 'DIA mass-spec scale — what a proteomics experiment would measure, compressed '
                    + 'relative to true biology — so compare ranks across genes and tissues rather than '
                    + 'reading the fold literally. A gene barely expressed in the chosen tissue gets no '
                    + 'range, because what varies there is noise. Tumour ranges include the surrounding '
                    + 'normal tissue, which varies from sample to sample (pancreatic enzymes in PDAC).',
                choice: {
                    label: 'Tissue',
                    note: 'Tumour types and cell-line lineages are validated; healthy tissues are not.',
                    value: 'tumour:brca',
                    empty: 'The tissue list could not be read on this server.',
                    options: async () => {
                        const em = new EngineMonitor(() => { });
                        const res = await exec(window['env']['apiUrl'] + '/py/bio/protein/list-range-tissues.py', em);
                        const rows = JSON.parse((res && res.tissues) || '[]');
                        const group = { tumour: 'Tumour', cell_line: 'Cell lines', normal: 'Healthy' };
                        return rows.map((r) => ({
                            value: r.key,
                            label: (group[r.kind] || r.kind) + ' — ' + r.label.replace(/ cell lines$/, '') + '   (' + r.samples + ')',
                            note: r.kind === 'normal' ? 'GTEx healthy tissue — not validated.' : ('Validated: ' + r.validated + '.')
                        }));
                    }
                },
                links: [
                    { title: 'GTEx Portal', url: 'https://gtexportal.org/home/',
                      note: 'The healthy-tissue RNA the 49 normal-tissue ranges are computed from.' },
                    { title: 'DepMap', url: 'https://depmap.org/portal/',
                      note: 'The cell-line RNA behind the 19 lineage ranges.' }
                ]
            }
        },
        {
            title: 'RNA dynamic range', badge: '78 tissues', ready: true,
            blurb: 'How widely does this gene\'s mRNA vary between samples of a tissue — and does its protein follow?',
            open: (tissue) => __onParentTrack('RNA dynamic range',
                (list) => exec('baja/bio/rna/rna-dynamic-range.js', graph, L, list, null, tissue)),
            docs: {
                summary: 'Shows how widely the gene\'s mRNA varies between samples of the chosen tissue: '
                    + 'its MEASURED 5–95% spread as a fold change and its rank among protein-coding '
                    + 'genes. Drawn as a bar over the transcript\'s exons (UTRs included) at that rank, '
                    + 'with a black line at the protein\'s PREDICTED range rank in the same tissue: bar '
                    + 'well above the line means the protein is buffered against its mRNA\'s swings. '
                    + 'Works on non-coding tracks too (XIST, MALAT1, HOTAIR), by gene name.',
                provenance: 'Measured, not modelled: 5th–95th percentile of log2 expression across each '
                    + 'tissue\'s own samples — 10 CPTAC tumour types (1,022 tumours), 19 DepMap '
                    + 'cell-line lineages (1,684 lines) and 49 GTEx v8 healthy tissues (17,000 '
                    + 'samples). Every gene, coding or not, is ranked against the protein-coding genes '
                    + 'of that tissue. The protein line comes from the Protein dynamic range model '
                    + '(validated for tumours and cell lines, not for healthy tissues).',
                usage: 'Pick a tissue, then run it on a track. A gene counts as barely expressed when '
                    + 'even its highest-expressing samples (95th percentile) are in the bottom 30% of '
                    + 'protein-coding genes there; it then gets no range, because what varies is noise. '
                    + 'This is judged on the high end so that a gene expressed in only some samples '
                    + 'keeps its range: XIST, expressed in women only, spans ~67,000× in lung squamous '
                    + 'cancer. Tumour ranges include the surrounding normal tissue, which varies from '
                    + 'sample to sample. mRNA folds are real measured folds; the protein line is a rank '
                    + '— compare ranks, since mass spec compresses protein ratios.',
                choice: {
                    label: 'Tissue',
                    note: 'All mRNA ranges are measured. The protein line is validated for tumours and cell lines only.',
                    value: 'tumour:brca',
                    empty: 'The tissue list could not be read on this server.',
                    options: async () => {
                        const em = new EngineMonitor(() => { });
                        const res = await exec(window['env']['apiUrl'] + '/py/bio/protein/list-range-tissues.py', em);
                        const rows = JSON.parse((res && res.tissues) || '[]');
                        const group = { tumour: 'Tumour', cell_line: 'Cell lines', normal: 'Healthy' };
                        return rows.map((r) => ({
                            value: r.key,
                            label: (group[r.kind] || r.kind) + ' — ' + r.label.replace(/ cell lines$/, '') + '   (' + r.samples + ')',
                            note: 'mRNA range measured across ' + r.samples + ' samples.'
                        }));
                    }
                },
                links: [
                    { title: 'GTEx Portal', url: 'https://gtexportal.org/home/',
                      note: 'The healthy-tissue RNA behind the 49 normal-tissue ranges.' },
                    { title: 'CPTAC pan-cancer proteogenomics', url: 'https://proteomics.cancer.gov/programs/cptac',
                      note: 'The tumour RNA behind the 10 cancer-type ranges.' }
                ]
            }
        },
        {
            title: 'ASO Target Walk', badge: 'BajaASOWalk', ready: true,
            blurb: 'Where blocking the RNA with an oligo would strengthen an exon.',
            open: () => __onParentTrack('BajaASOWalk',
                (list) => exec('baja/bio/splicing/aso-walk.js', graph, L, list, null, 18)),
            docs: {
                summary: 'Tiles an 18-nt oligo footprint along an exon and its flanks and '
                    + 'reports the positions where blocking the RNA raises the exon\u2019s donor. '
                    + 'The wet experiment it imitates is the standard ASO walk: tile oligos, '
                    + 'measure inclusion, and the positions that raise it are the silencers '
                    + 'worth drugging. ISS-N1 and nusinersen came out of exactly that.',
                provenance: 'BajaSplice (py/bajasplice-lib), running locally with bundled '
                    + 'weights \u2014 no external service is called. The footprint is MASKED '
                    + 'rather than mutated, because an oligo occludes its site rather than '
                    + 'rewriting it; substituting scrambled sequence invents cryptic GTs and '
                    + 'creates elements instead of removing one.',
                usage: 'Select a track with exon annotations. The selected exon is used, or '
                    + 'the one nearest the centre of the view. Candidate positions are drawn '
                    + 'as a layer, labelled with the gain in donor strength in logits; only '
                    + 'footprints above the 90th percentile of the walk are shown.',
                caveats: 'Validated on the one case with a drug attached: masking ISS-N1 takes '
                    + 'SMN2 exon 7\u2019s donor from 0.930 to 0.998, the same mask 34 nt further '
                    + 'in takes it DOWN to 0.812, and ISS-N1 ranks 4th of 311 targetable '
                    + 'footprints. Two limits. Footprints overlapping the splice-site consensus '
                    + 'are excluded, because masking a weak donor\u2019s own context raises the '
                    + 'score while an oligo there would block the donor and cause skipping. And '
                    + 'EXONIC hits are not yet trustworthy: in the validation walk they scored '
                    + 'as high as ISS-N1 with no clean reading, so treat the intronic positions '
                    + 'as candidates and the exonic ones as questions.',
                links: [
                    { title: 'Singh et al., ISS-N1', url: 'https://pubmed.ncbi.nlm.nih.gov/16449646/',
                      note: 'The intronic silencer this method rediscovers blind.' }
                ]
            }
        },
        {
            title: 'RNA Binding Proteins', badge: 'BajaCLIP', ready: true,
            blurb: 'Per-position RBP binding profile across the track.',
            // The chosen protein comes from the page's picker and is passed straight
            // through, so the runner does not ask a second time.
            open: (rbp) => __onParentTrack('BajaCLIP', (list) => exec('baja/bio/rbp/rbp-profile.js', graph, L, list, null, rbp)),
            docs: {
                summary: 'Predicts where an RNA-binding protein footprints on the sequence. A '
                    + 'sphere-CNN scores 64-nt windows for 170 RBPs; sliding that window along the '
                    + 'track gives a per-position binding profile.',
                provenance: 'BajaCLIP (py/bajaclip-lib), running locally with bundled weights — no '
                    + 'external service is called. Trained on CLIP-style binding data.',
                usage: 'Drawn as a coverage-style layer under the track, the same shape as the '
                    + 'RNASeq layers. Run it with a sequence selected to profile just that range.',
                // WHICH PROTEIN, asked here rather than on a screen of its own after Load.
                // Only the proteins the model is actually reliable for are offered -- the
                // table is the held-out AUROC >= 0.90 set that ships with the weights, so
                // the list is the model's own statement about where it can be trusted.
                choice: {
                    label: 'RNA binding protein',
                    // Several at once: one scan scores all 170 heads anyway, so a set costs
                    // what a single protein costs, and each one gets its own layer.
                    multi: true,
                    note: 'Held-out AUROC \u2265 0.90. Pick several with ctrl/shift, or Select all.',
                    value: 'TARDBP',
                    empty: 'The reliable-RBP table could not be read on this server.',
                    options: async () => {
                        const em = new EngineMonitor(() => { });
                        const res = await exec(window['env']['apiUrl'] + '/py/bio/rbp/list-rbps.py', em);
                        const rows = JSON.parse((res && res.rbps) || '[]');
                        return rows.map((r) => ({
                            value: r.name,
                            label: r.name + '   —   AUROC ' + (+r.auroc).toFixed(2),
                            note: r.note || ''
                        }));
                    }
                },
                links: []
            }
        },
        {
            title: 'Splicing — site strength', badge: 'BajaSplice', ready: true, group: 'splicing',
            blurb: 'Donor / acceptor splice-site strength at every position.',
            // The mode is this entry's identity, so pass it: the profile then arms the run
            // directly instead of asking again in its own center menu.
            open: () => __onParentTrack('BajaSplice splice sites', (list) => exec('baja/bio/splicing/splicing-profile.js', graph, L, list, null, 'sites')),
            docs: {
                summary: 'A dilated residual CNN over 2,000 nt of context predicts donor, acceptor '
                    + 'or neither at EVERY position of a pre-mRNA — so it scores sites de novo '
                    + 'rather than only where the annotation already has one.',
                provenance: 'GRCh38 / GENCODE v50, chromosome-disjoint splits (test chr 1/3/5/7/9). '
                    + 'Evaluated over all 397,770,000 positions of the held-out chromosomes, '
                    + 'containing ~56,000 true acceptors and ~56,000 true donors. Reported against '
                    + 'its control, as every task in the report is: a motif-only PWM reaches 0.066 '
                    + 'acceptor PR-AUC while the network reaches 0.935 — a 14-fold gap that is the '
                    + 'context the network adds. The PWM recovers the right consensus; GT and AG '
                    + 'simply occur millions of times genome-wide.',
                usage: 'A per-position score layer under the track; honours a sequence selection. '
                    + 'Because it scores every position, it also finds UNANNOTATED sites — on '
                    + 'held-out TDP-43 cryptic exons it reaches AUC 0.866 against decoys drawn from '
                    + 'the same introns, and recovers the STMN2 cryptic acceptor at rank 6 of 3,621. '
                    + 'IMPORTANT: rank is usable, probability is not. Only 26% of confirmed cryptic '
                    + 'sites exceed a score of 0.5 (against 0.69% of decoys), so screen by ranking a '
                    + 'gene\'s intronic AG/GT positions and taking the top — do not threshold.',
                links: [
                    { title: 'Technical report: BajaSplice', url: 'https://baja.bio/data/BajaSplice-technical-report.pdf',
                      note: 'Every task reported next to the control that decides whether its score means anything — including a negative result the authors kept in.' },
                    { title: 'GENCODE annotation', url: 'https://www.gencodegenes.org/',
                      note: 'The v50 annotation the model is trained and evaluated against.' },
                    { title: 'SpliceAI', url: 'https://github.com/Illumina/SpliceAI',
                      note: 'A widely used deep-learning splice-site predictor — the usual point of comparison.' }
                ]
            }
        },
        {
            title: 'Splicing — PSI', badge: 'BajaSplice', ready: true, group: 'splicing',
            blurb: 'Percent-spliced-in for cassette exons, across 54 tissues.',
            open: () => __onParentTrack('BajaSplice exon inclusion', (list) => exec('baja/bio/splicing/splicing-profile.js', graph, L, list, null, 'psi')),
            docs: {
                summary: 'Given the four splice-site windows of a cassette event and its geometry, '
                    + 'predicts inclusion in each of 54 tissues — how often the exon is kept rather '
                    + 'than skipped.',
                provenance: 'Trained on 663,089 cassette events across 54 GTEx tissues; 196,967 '
                    + 'held-out events. Against its controls: geometry only (length/GC/frame) '
                    + 'reaches 0.670 preferred-AUC, splice-site PWM only 0.684, both together '
                    + '0.749 — the model reaches 0.965. Labels were checked against VastDB, an '
                    + 'independent panel quantified by a different method, agreeing at r = 0.935 on '
                    + 'genuinely alternative exons, which indicates they reflect biology rather '
                    + 'than an artifact of how junctions were counted.',
                usage: 'Runs on the WHOLE track, never a selection: PSI needs the transcript\'s exon '
                    + 'structure, which a cut-out range no longer describes. READ THE ALT-SUBSET '
                    + 'NUMBER, not the overall one: 87.9% of internal exons are constitutive, so an '
                    + 'overall correlation mostly measures constitutive-versus-not. On the 25,792 '
                    + 'test exons with real skipping evidence the model scores r = 0.697, against '
                    + '0.253 for geometry + PWM.',
                links: [
                    { title: 'Technical report: BajaSplice', url: 'https://baja.bio/data/BajaSplice-technical-report.pdf',
                      note: 'Every task reported next to the control that decides whether its score means anything — including a negative result the authors kept in.' },
                    { title: 'VastDB', url: 'https://vastdb.crg.eu/',
                      note: 'The independent quantification the labels were validated against (r = 0.935).' },
                    { title: 'GTEx Portal', url: 'https://gtexportal.org/home/',
                      note: 'The tissue panel the 54-tissue inclusion levels are computed from.' }
                ]
            }
        },
        {
            title: 'Splicing — cis-regulatory windows', badge: 'BajaSplice', ready: true, group: 'splicing',
            blurb: 'Which sequence around a splice site supports it, and which suppresses it.',
            // This one is a CLICK tool, not a whole-track run: it profiles one site, so it
            // needs the user to say which. Passing the targets still lets a track menu skip
            // the "click on a track" step.
            // cis-attribution takes ONE track; the first of the list is the one picked.
            open: () => __onParentTrack('Cis-attribution', (list) => exec('baja/bio/splicing/cis-attribution.js', graph, L, (list[0] || null))),
            docs: {
                summary: 'Takes ONE donor or acceptor and asks what its neighbourhood is doing for '
                    + 'it. Each window of nearby sequence is scrambled in turn and the site '
                    + 'rescored: a fall means the window was holding the site up, a rise means it '
                    + 'was pushing the site down. Drawn as a diverging layer — bars above the line '
                    + 'support the site, bars below suppress it.',
                provenance: 'BajaSplice (py/bajasplice-lib, bajasplice.cis) on the same ctx-2000 '
                    + 'splice-site network. Two design points decide whether the number means '
                    + 'anything, and both are in the implementation rather than left to the user. '
                    + 'The scramble PRESERVES DINUCLEOTIDE COMPOSITION (Altschul-Erikson): '
                    + 'replacing a window with N or with random bases would change GC content too, '
                    + 'and the measured drop would conflate that with the loss of any motif. And '
                    + 'impact is measured in LOG-ODDS, not probability: a confident site sits at '
                    + 'p = 0.999, where losing real support moves the probability by 0.001 while '
                    + 'moving the log-odds by several nats. Measured genome-wide on held-out '
                    + 'chromosomes, 66.5% of an acceptor\'s total impact lies within ±100 nt and '
                    + '83.1% within ±200 nt; for a donor, 46.1% and 89.7%. Both peaks fall on the '
                    + 'EXON side, which is where exonic splicing enhancers act — nothing told the '
                    + 'model that.',
                usage: 'Pick the tool, click a point on a track, then choose the nearest annotated '
                    + 'acceptor or donor (or the clicked position itself, for an unannotated site). '
                    + 'Set the window and bin size in the dialog. IMPORTANT: the model physically '
                    + 'cannot see past ±1000 nt, so a larger window is CLAMPED rather than drawn — '
                    + 'a flat profile out there would read as "no regulatory content" when it means '
                    + '"not measurable". Bar opacity carries confidence (how many standard errors '
                    + 'the effect sits from zero across scrambles); a faint bar is noise, not a '
                    + 'weak effect. And a window with no measured impact is a LOWER BOUND: it says '
                    + 'this network does not use that sequence, not that the sequence does nothing. '
                    + 'Worked case: the UNC13A cryptic donor comes back almost entirely '
                    + 'SUPPRESSED (z = -2.20 against 40 strength-matched controls), which is what a '
                    + 'site being held shut looks like from the sequence side. Do not read that as '
                    + 'the model finding TDP-43: across 6,083 windows in 400 CLIP-covered genes, '
                    + 'suppressive windows are no more likely to carry neuronal TDP-43 binding than '
                    + 'supporting ones (odds 1.23, p = 0.35).',
                links: [
                    { title: 'Technical report: BajaSplice', url: 'https://baja.bio/data/BajaSplice-technical-report.pdf',
                      note: 'The cis-regulatory section gives the distance profile, the receptive-field check and the UNC13A case in full.' },
                    { title: 'Altschul & Erikson, dinucleotide-preserving shuffle', url: 'https://doi.org/10.1093/oxfordjournals.molbev.a040370',
                      note: 'The null this tool scrambles against: composition held fixed, arrangement destroyed.' },
                    { title: 'POSTAR / RBP binding atlases', url: 'http://postar.ncrnalab.org/',
                      note: 'Measured binding, for checking whether a suppressive window has a protein on it.' }
                ]
            }
        },
        {
            title: 'ClinVar splice variants', badge: 'BajaSplice', ready: true, group: 'splicing',
            blurb: 'Which ClinVar variants in this gene move a splice site \u2014 including ones nobody called splice variants.',
            open: () => __onParentTrack('ClinVar splice variants', (list) => exec('baja/bio/splicing/clinvar-splice-variants.js', graph, L, (list[0] || null))),
            docs: {
                summary: 'Takes every ClinVar variant near an annotated splice site of the gene, '
                    + 'scores it reference-against-alternate with the BajaSplice splice-site model, '
                    + 'and draws the ones that move a site. Losses (a site the transcript uses gets '
                    + 'weaker) and gains (a cryptic site appears) are coloured separately, because '
                    + 'they are different mechanisms: one causes exon skipping, the other a competing '
                    + 'junction. THE SCORE IS NOT A PATHOGENICITY CALL AND IT IS NOT \u0394PSI \u2014 it is '
                    + 'the change in splice-site probability, so a high score says the site moves, '
                    + 'not that the patient is affected.',
                provenance: 'BajaSplice ss_ctx2000 \u2014 a SpliceAI-style dilated CNN trained here on '
                    + 'GENCODE v50, test PR-AUC 0.935 acceptor / 0.931 donor \u2014 scored through '
                    + 'bajasplice.variants.delta_score, the same reference-vs-alternate quantity '
                    + 'SpliceAI reports. ClinVar comes from the server\u2019s own VCF. Measured on '
                    + 'TP53: AUC 0.989 separating ClinVar-called splice variants from '
                    + 'missense/synonymous, median \u0394 0.997 against 0.003.',
                usage: 'Pick a threshold and click a track. The default window is 300 nt either side '
                    + 'of an annotated splice site; there is a \u00b12000 nt option for deep-intronic '
                    + 'variants. Candidates are chosen by DISTANCE to a splice site, not by ClinVar\u2019s '
                    + 'own consequence call \u2014 selecting on MC=splice_donor/acceptor can only return '
                    + 'variants already labelled splice variants, which is the opposite of the '
                    + 'question. Substitutions only by default: for an indel the reference and '
                    + 'alternate sequences fall out of register downstream and part of the \u0394 is that '
                    + 'shift rather than a splicing change. A selected sequence narrows the layer. '
                    + 'The interesting output is the variants ClinVar has NOT already annotated as '
                    + 'splice variants: a synonymous or deep-intronic variant scoring high is a '
                    + 'finding, whereas a splice_donor_variant scoring high is a restatement \u2014 the '
                    + 'closing message counts those separately. On the limits: the same validation '
                    + 'that separates splice variants from missense at AUC 0.99 reaches only 0.72 for '
                    + 'pathogenic-versus-benign AMONG splice variants, and there is no \u0394PSI model '
                    + 'here, so how far the isoform ratio actually shifts is not predicted.',
                links: [
                    { title: 'Technical report: BajaSplice', url: 'https://baja.bio/data/BajaSplice-technical-report.pdf',
                      note: 'Architecture, training split and the splice-site benchmarks.' },
                    { title: 'Jaganathan et al., SpliceAI', url: 'https://doi.org/10.1016/j.cell.2018.12.015',
                      note: 'The delta-score formulation this reproduces, and what it does and does not predict.' },
                    { title: 'ClinVar', url: 'https://www.ncbi.nlm.nih.gov/clinvar/',
                      note: 'The variant source; classifications are submitters\u2019, not the model\u2019s.' }
                ]
            }
        },
        {
            title: 'Candidate acceptor sites', badge: 'BajaSplice', ready: true, group: 'splicing',
            blurb: 'Intronic acceptor positions, ranked by splice strength.',
            // RANK, NOT SCORE, AND THAT IS THE WHOLE POINT OF A SEPARATE ENTRY. The site
            // strength book paints a score at every position, and its own report says a
            // threshold on that score does not work: only 26% of confirmed cryptic acceptors
            // clear 0.5, against 0.69% of decoys. What the numbers support is ranking a
            // gene's own intronic positions and reading the top, which is a different VIEW of
            // the same model rather than a different model, so it carries the same badge.
            open: () => __onParentTrack('Candidate acceptor sites', (list) => exec('baja/bio/splicing/acceptor-candidates-view.js', graph, L, list)),
            docs: {
                summary: 'The intronic acceptor positions of this transcript, ranked against each '
                    + 'other by the BajaSplice site model. No score cutoff is applied, because a '
                    + 'cutoff is what the model cannot support: ranking within a gene is.',
                provenance: 'The same network as Splicing \u2014 site strength, scored the same way; '
                    + 'this is a view of it, not a new model. The ranking was measured against 489 '
                    + 'catalogued TDP-43 cryptic acceptors across 436 genes: the true acceptor has '
                    + 'a median rank of 35 of a median 5,263 intronic candidates per gene (top '
                    + '0.7%), the top 25 contains it for about half of genes and the top 10 for '
                    + 'about 29%. Annotated acceptors are excluded, which costs real recall: '
                    + 'roughly a quarter to a third of catalogued cryptic acceptors sit within a '
                    + 'base or two of an annotated edge, and for those genes this returns nothing '
                    + 'useful rather than the right answer.',
                usage: 'A ranked list for ONE named gene, as a screening aid for ASO design \u2014 '
                    + 'not a detector, and not for scanning the genome. Human intron holds roughly '
                    + '28 million acceptor-like positions against about 925 known cryptic '
                    + 'acceptors, so a genome-wide sweep at this precision would return mostly '
                    + 'noise. Read the percentile, which is against this gene\u2019s own intronic '
                    + 'positions; the raw probability is not calibrated and should not be quoted. '
                    + 'Nothing here says the spliceosome WILL use a site: it says the sequence '
                    + 'supports one.',
                links: [
                    { title: 'Technical report: BajaSplice', url: 'https://baja.bio/data/BajaSplice-technical-report.pdf',
                      note: 'Where the rank-not-threshold result comes from: 26% of confirmed cryptic sites above 0.5, against 0.69% of decoys.' },
                    { title: 'Ma et al., TDP-43 cryptic exon compendium', url: 'https://doi.org/10.1038/s41586-022-04424-7',
                      note: 'The catalogued cryptic acceptors the ranking was measured against.' },
                    { title: 'GENCODE annotation', url: 'https://www.gencodegenes.org/',
                      note: 'Supplies the annotated exon edges that are held out of the ranking.' }
                ]
            }
        },
        {
            title: 'Ratio shift', badge: 'BajaCLIP', ready: true, group: 'splicing',
            blurb: 'Blockers that would raise one transcript and localise the other less.',
            // A MODEL OF A PAIR. Everything else on this shelf runs on one transcript, and
            // the design question behind two paralogues on the canvas is about the ratio
            // between them: relieve repression on one, take local translation off the
            // other, with steric blockers that change no sequence. The hard part is not
            // finding sites but finding sites that belong to ONE of the two, which is why
            // it cannot be assembled out of two single-track runs.
            // WHICH TRACK IS RAISED IS NOT GUESSED FROM THE SELECTION ORDER. Two selected
            // tracks are a pair, not a direction, and running them the wrong way round is a
            // different experiment that would look like it worked. The picker asks, and a
            // selection only ever narrows what it asks about.
            open: () => exec('baja/bio/expression/ratio-shift-picker.js', graph, { layout: L }),
            docs: {
                summary: 'Takes two transcripts and shortlists steric blockers that would push '
                    + 'them in opposite directions: over microRNA seed sites and 3\u2019 UTR '
                    + 'repressors on the one to be raised, and over transport-granule and '
                    + 'local-initiation sites on the one whose distal translation is to be '
                    + 'lowered. Every candidate is checked base by base against the other '
                    + 'transcript, which answers two questions at once: which blockers are '
                    + 'aimed at one message, and whether a single shared sequence would do '
                    + 'both ends at the same time.',
                provenance: 'No new model. The repressor and transport sites are BajaCLIP heads '
                    + 'from the reliable set, scored by ranking one head against the other 169 at '
                    + 'the same window; the microRNA sites are canonical seed matches from the '
                    + 'de-targeting list, which is eight microRNAs and not a catalogue. The role '
                    + 'each protein plays, and therefore which arm it can appear on, is a written '
                    + 'table in the module rather than anything the model knows.',
                usage: 'A shortlist to test, on two 3\u2019 UTRs rather than two whole genes. '
                    + 'Nothing here measures either message or says a site is occupied, the '
                    + 'raising arm works only where that microRNA or repressor is present, and '
                    + 'the lowering arm changes WHERE a protein is made more than how much of it '
                    + 'there is: its readout is localisation, not a whole-cell blot. Selectivity '
                    + 'is a mismatch count against the other transcript only, which is not the '
                    + 'transcriptome-wide screen that decides whether an oligo is usable.',
                links: [
                    { title: 'BajaCLIP reliable set', url: 'https://baja.bio/data/BajaSplice-technical-report.pdf',
                      note: 'The heads with held-out AUROC at or above 0.90, which are the only ones this uses.' }
                ]
            }
        },
        {
            title: 'Potential exons', badge: 'BajaSplice', ready: true, group: 'splicing',
            blurb: 'What the candidate acceptors would add, as exons on the track.',
            // THE QUESTION THE ACCEPTOR LAYER RAISES AND DOES NOT ANSWER. A ranked acceptor is
            // half a splice event: it says where an exon could begin and nothing about what it
            // would do. Clicking one arc answers for one site, which is the wrong shape for
            // "of these ten, which ones matter". This closes every candidate with the best
            // donor the same model scores and draws the exons together, coloured by what they
            // would do to the message rather than by the strength of the site.
            open: () => __onParentTrack('Potential exons', (list) => exec('baja/bio/splicing/potential-exons-layer.js', graph, L, list)),
            docs: {
                summary: 'Each of the top candidate acceptors closed into an exon with the '
                    + 'best-scoring donor within cassette-exon distance, translated, and drawn on '
                    + 'the track. Colour is the consequence to the message: in frame, in frame '
                    + 'with a stop NMD would find, or a frameshift.',
                provenance: 'No new model. The acceptors are the Candidate acceptor sites '
                    + 'ranking, the donors are the same BajaSplice site scores, and the frame and '
                    + 'NMD calls come from the machinery the exon screens use, so a frameshift '
                    + 'here means what a frameshift means there.',
                usage: 'A reading aid for the acceptor ranking, not a detector. Every band is a '
                    + 'proposal: no reads say any of these exons is used, and the ranking it '
                    + 'starts from holds the true cryptic site in the top 25 for about half of '
                    + 'genes. The donor is a choice, so read the \u201c?\u201d: a second donor '
                    + 'at the same acceptor often makes a different exon with a different frame.',
                links: [
                    { title: 'Technical report: BajaSplice', url: 'https://baja.bio/data/BajaSplice-technical-report.pdf',
                      note: 'The site model behind both ends of every exon drawn here.' }
                ]
            }
        },
        {
            title: 'Intron retention', badge: 'BajaIR', ready: true, group: 'splicing',
            blurb: 'How retention-prone each intron is, from sequence alone.',
            open: () => __onParentTrack('BajaIR intron retention', (list) => exec('baja/bio/splicing/intron-retention.js', graph, L, list)),
            docs: {
                summary: 'Scores how retention-prone each intron is from sequence alone — no reads '
                    + 'and no expression data. Twenty features: fifteen describing intron geometry '
                    + '(length and GC do most of the work) plus five frozen BajaSplice splice-site '
                    + 'scores.',
                provenance: 'BajaIR (py/bajair-lib), a gradient-boosted model, deliberately free of '
                    + 'torch. The five splice-site scores come from BajaSplice via its adapter. '
                    + 'Held out: AUC 0.83 on well-annotated introns, and 0.63 against VastDB, which '
                    + 'is independent.',
                usage: 'A per-intron score, drawn as a track layer. IMPORTANT: it answers "is this '
                    + 'intron retention-prone in general", NOT "is it retained in this sample" — '
                    + 'sequence is constant across conditions and retention is not, so '
                    + 'condition-specific retention is out of reach by construction. Use the RANK, '
                    + 'not the number: correlation with the actual retention level is about 0.2. '
                    + 'It is a shortlist, not a caller — at the default tier roughly a quarter of '
                    + 'reported introns have measurable retention, which is 6x background but is '
                    + 'not a result to act on singly.',
                links: [
                    { title: 'VastDB', url: 'https://vastdb.crg.eu/',
                      note: 'The independent dataset the 0.63 AUC is measured against.' },
                    { title: 'GENCODE annotation', url: 'https://www.gencodegenes.org/',
                      note: 'Intron definitions come from the annotation, not from reads.' }
                ]
            }
        },
        {
            // LISTED WHERE THE OTHER SPLICING MODELS ARE. This one could only be reached by
            // right-clicking an exon, so the catalogue that lists every splicing model
            // listed every splicing model but this, and it read as having been lost.
            title: 'Cryptic exons', badge: 'Phylon', ready: true, group: 'splicing',
            blurb: 'Stretches of intron as conserved as an exon, which is what a pseudo-exon looks like.',
            open: (chosen) => __onParentTrack('Phylon cryptic exons', (list) => {
                const t = (list && list[0]) || null;
                if (!t) return null;
                // THE SELECTED STRETCH, OR WHAT IS ON SCREEN. This reads a conservation
                // track base by base, so it is scoped rather than run over a whole gene.
                // A selection says exactly which stretch; with none, the window being
                // looked at is the next best statement of "here", and the finder refuses
                // it, visibly, if it is too wide. Requiring a selection made the button do
                // nothing at all for anyone who had not made one.
                let a = null;
                try {
                    const r = (typeof t.selectedRange === 'function') ? t.selectedRange() : null;
                    if (r && r.start != null && r.end != null) a = { xi: r.start, xf: r.end };
                } catch (e) { a = null; }
                if (!a && t.markstart != null && t.markend != null) a = { xi: t.markstart, xf: t.markend };
                if (!a && t.tgraph && t.tgraph.xmin != null && t.tgraph.xmax != null) {
                    a = { xi: t.tgraph.xmin, xf: t.tgraph.xmax };
                }
                return exec('baja/bio/splicing/cryptic-exon-finder.js', graph, t, a || {},
                    { threshold: (chosen != null && chosen !== '') ? +chosen : 0.98 });
            }),
            docs: {
                summary: 'Finds stretches of intron that are as conserved as an exon. Candidates are '
                    + 'cut from canonical splice motifs in the selected window (AG|exon|GT on the '
                    + 'plus strand, AC|exon|CT on the minus, with no reverse complement), scored on '
                    + 'GERP conservation, and everything at or above the threshold is kept; '
                    + 'overlapping hits collapse to the single best one. Each survivor is added to '
                    + 'the track as an annotation.',
                provenance: 'A model over conservation features read from a GERP bigWig: '
                    + 'GRCh38 for human, mm9 for mouse, chosen from the track\u2019s own species. '
                    + 'The conservation file downloads once, which takes several minutes the first '
                    + 'time and says so. Exon-length guardrails of 50 to 1,000 nt.',
                usage: 'Scans the selected stretch, or what is on screen when nothing is selected, '
                    + 'up to about 120 kb; an intron or two at a time is the intended use. What a hit MEANS is that the sequence is conserved like an '
                    + 'exon, not that the spliceosome uses it: pseudo-exons are usually silenced, '
                    + 'and whether one can be switched on is a question for the splice-site and '
                    + 'cis-regulatory models, which score the sites rather than the conservation. '
                    + 'Finding nothing over the threshold is reported as a result, not left as an '
                    + 'empty track.',
                // THE THRESHOLD IS THE EXPERIMENT. At 0.98 a whole gene can come back empty,
                // which reads as "there is nothing here" and means "nothing cleared 0.98".
                // STMN2 is the case that makes this obvious: its cryptic exon is the
                // best-known one there is, and a strict pass over all 55 kb of it returns
                // nothing. Asking for the bar before the run, rather than burying it, is
                // the difference between a tool that answers and one that just says no.
                choice: {
                    label: 'Score threshold',
                    value: '0.98',
                    note: 'The posterior a candidate must reach. Lower it to see what is '
                        + 'there; every hit is still a proposal about conservation, not a '
                        + 'claim the exon is used.',
                    options: [
                        { value: '0.98', label: '0.98 — strict (the default)',
                          note: 'Few hits, and a gene with a known cryptic exon can still come back empty.' },
                        { value: '0.9', label: '0.9 — what is nearly there' },
                        { value: '0.75', label: '0.75 — exploratory' },
                        { value: '0.5', label: '0.5 — everything the model leans toward',
                          note: 'Expect many hits in a long intron; read them as an ordering, not a list of exons.' }
                    ]
                },
                links: [
                    { title: 'GERP++', url: 'http://mendel.stanford.edu/SidowLab/downloads/gerp/',
                      note: 'The constraint score the features are read from.' }
                ]
            }
        },
        {
            title: 'NMD consequence of a cassette exon', badge: 'BajaNMD', ready: true, group: 'splicing',
            blurb: 'Whether including an exon destroys the transcript, or skipping it does — and the oligos that switch it.',
            // Gene-level, like intron retention: the exons come from the annotation, so a
            // sequence selection does not narrow it. Opens its own report rather than
            // writing a track layer, which is why it has no entry in design-report.js's
            // layer-attribution table.
            open: () => __onParentTrack('BajaNMD NMD consequence',
                (list) => exec('baja/bio/splicing/bajanmd.js', graph, L, list)),
            docs: {
                summary: 'For every cassette-eligible exon of the gene, builds both isoforms — exon '
                    + 'in, exon out — translates from the annotated CDS start, and measures how far '
                    + 'the first in-frame stop sits from the last exon-exon junction. Past about 50 nt '
                    + 'that stop reads as premature and the transcript is degraded. So an exon is '
                    + 'NMD_in, a poison exon whose INCLUSION causes decay, or NMD_ex, an essential '
                    + 'exon whose SKIPPING causes decay — or "both", which is no usable switch, or '
                    + '"none". The direction is the whole point and it is opposite for the two '
                    + 'classes: skipping a poison exon RAISES protein, skipping an essential exon '
                    + 'LOWERS it. The same report designs steric-block ASOs against a chosen exon.',
                provenance: 'TWO DIFFERENT KINDS OF THING, deliberately not merged. The NMD call is '
                    + 'NOT A TRAINED MODEL: it is the 50-nt EJC rule applied to the annotation and '
                    + 'the genome, so every verdict is reproducible by hand and there is no '
                    + 'cross-validation to report. The ASO ranking IS model output — each window is '
                    + 'masked to N (an oligo occludes its site, it does not rewrite it) and the '
                    + 'frozen BajaSplice splice-site model re-reads both sites, on logits because a '
                    + 'site at 0.9997 cannot fall measurably on the probability scale. Either site '
                    + 'lost is enough to cause skipping, so the objective is the LARGER of the two '
                    + 'losses. Candidates are screened for specificity through the same '
                    + 'py/sequence/offtarget engine the rest of the app uses — edit distance up to '
                    + '3, both strands, indels — against human_premrna, because a splice-site oligo '
                    + 'straddles the exon-intron boundary and has no site at all in a spliced '
                    + 'reference, where zero hits would mean nothing. BajaNMD (py/bajanmd-lib).',
                usage: 'READ THE AGREEMENT COLUMN, not just the class. The same exon can be ordinary '
                    + 'in one isoform and frameshifting in another, because the reading frame it '
                    + 'lands in differs, so every transcript carrying the exon is evaluated and the '
                    + 'report gives the fraction that agree with the MANE Select call beside it. An '
                    + 'earlier version of this analysis picked one host transcript per exon: checked '
                    + 'against observed inclusion, the exons it called poison sat at ~99% inclusion, '
                    + 'which no real poison exon can do, since the isoform carrying it would be the '
                    + 'one destroyed. Those were minority labels borrowed from a minor isoform. A '
                    + 'split fraction is that warning, so take a unanimous call over a majority one. '
                    + 'Events come from the annotation rather than a precomputed event table, so '
                    + 'nothing here goes stale against a GENCODE release. It does NOT say which '
                    + 'RNA-binding protein acts at a site, and no window is ranked by predicted '
                    + 'binding: tests here found predicted RBP footprints do not localize splicing '
                    + 'regulation.',
                links: [
                    { title: 'Nagy & Maquat, the 50-nt rule', url: 'https://doi.org/10.1016/S0968-0004(98)01208-0',
                      note: 'The stop-to-last-junction distance this applies, and where the threshold comes from.' },
                    { title: 'STK-001 / TANGO on SCN1A', url: 'https://doi.org/10.1126/scitranslmed.aaz6100',
                      note: 'The clinical precedent for skipping a poison exon to raise protein.' },
                    { title: 'GENCODE annotation', url: 'https://www.gencodegenes.org/',
                      note: 'Exons, transcripts, CDS starts and the MANE Select flag all come from here.' }
                ]
            }
        },
        {
            title: 'Uniqueness / repeat gradient', badge: 'k-mer', ready: true,
            blurb: 'Where along the transcript a window of k nt is unique, and where it is a repeat.',
            open: () => __onParentTrack('Uniqueness / repeat gradient',
                (list) => exec('baja/data/uniqueness-gradient.js', graph, L, list)),
            docs: {
                summary: 'For every window of size k (3-30) along the track, scores that are '
                    + 'deliberately not merged before you see them: how repetitive the window is on '
                    + 'its own, how often it occurs anywhere else, and the AU content of the '
                    + 'sequence flanking it. The layer drawn is complexity x uniqueness, so a window '
                    + 'scores well only when it is both locally clean and absent elsewhere, and the '
                    + 'summary names which of the two pulled each low region down. Flanking AU is an '
                    + 'optional third layer and is never folded into the score.',
                provenance: 'NOT A TRAINED MODEL, and it sits in this catalogue as a scorer rather '
                    + 'than a predictor. Nothing here was fitted: the complexity half is composition '
                    + 'entropy, longest homopolymer run, strongest tandem periodicity (chance-'
                    + 'corrected, since random sequence matches position+p a quarter of the time) '
                    + 'and DUST-style triplet redundancy, combined with fixed weights. The '
                    + 'uniqueness half is a count, taken from the same 2-bit off-target indexes '
                    + 'baja-server already builds per species (py/sequence/offtarget), seeded off '
                    + 'their W-mer index rather than by sweeping the reference. There is no '
                    + 'training set, so there is no cross-validation to report and no learned '
                    + 'weighting to inspect. Every number is reproducible by hand from the sequence '
                    + 'and the index.',
                usage: 'ON A 3-PRIME UTR, tick the flanking-AU layer and read it against miRNA '
                    + 'sites: local AU around a seed match is the established determinant of site '
                    + 'efficacy (Grimson 2007), standing in for weaker secondary structure and so '
                    + 'better access to the site. It is NOT the same thing as low complexity, and '
                    + 'the distinction is measurable: across 149 human 3-prime UTRs and 600 '
                    + 'canonical seed matches, flanking AU separates 8mer from 7mer-m8 site contexts '
                    + '(0.599 vs 0.561, p=0.0006) while the complexity composite does not (p=0.12), '
                    + 'because its tandem, homopolymer and DUST terms dilute the compositional '
                    + 'signal. In the same data, seed-match flanks are if anything marginally MORE '
                    + 'complex than matched background positions in the same UTR, so "miRNAs target '
                    + 'low-complexity sites" is not what the sequence says. '
                    + 'Pick the window size to match what you are designing, name the on-target '
                    + 'gene symbol, and tick the species an oligo has to clear. Hits inside that '
                    + 'gene count as on-target, which covers the transcript itself AND its '
                    + 'orthologue in each other species, so a conserved window does not read as a '
                    + 'mouse off-target; speciesOnTarget is then a conservation count. '
                    + 'LIMITS: below k=12 the uniqueness half stops meaning anything, because a '
                    + 'reference of R bases holds any k-mer about R/4^k times by chance -- it is '
                    + 'reported with a warning and the complexity half still reads. Exact mode '
                    + 'counts exact matches only, which is a LOWER BOUND on off-target burden for '
                    + 'an RNase H oligo; the edit-distance mode is the one that answers the design '
                    + 'question, and because it costs about 0.1 s per window per species it is '
                    + 'strided rather than scored at every base. The reference is cDNA, so intronic '
                    + 'and intergenic off-targets are invisible to it. A species whose index this '
                    + 'server has not built is skipped and named in the summary rather than '
                    + 'silently dropped.',
                links: [
                    { title: 'Off-target index service', url: '',
                      note: 'py/sequence/offtarget/README.md -- the 2-bit index this reads, how it is built per species, and the seed-and-verify algorithm the edit-distance mode uses.' },
                    { title: 'Grimson 2007, determinants beyond seed pairing',
                      url: 'https://pubmed.ncbi.nlm.nih.gov/17612493/',
                      note: 'Local AU content near a site as a context determinant of miRNA site efficacy; the +/-30 nt window the AU track uses, and the 1/distance weighting of the context+ local_AU feature.' },
                    { title: 'DUST: low-complexity sequence masking',
                      url: 'https://doi.org/10.1089/cmb.2006.13.1028',
                      note: 'The triplet-redundancy measure the complexity half borrows.' }
                ]
            }
        },
        {
            title: 'Primer design — djPrimer', badge: 'djPrimer', ready: true,
            blurb: 'primer3 designs ranked by predicted assay success, not by design score.',
            // Was track-design-menu.js on graph.track[0]: the Design MENU, opened against the
            // first track on the canvas whatever list this library was handed. Then it passed
            // __targets() like every other book, which from the library menu is nothing, and
            // nothing meant the whole board. Now it runs on the track above it on the path --
            // see __onParentTrack.
            open: () => __onParentTrack('djPrimer', (list) => exec('baja/manchester/ppsets/run-djprimer.js', graph, L, list)),
            docs: {
                summary: 'Designs primer pairs with primer3, then ranks them by how likely each '
                    + 'assay is to actually WORK at the bench. The distinction matters: a design '
                    + 'score tells you a primer pair is well formed, which is not the same thing as '
                    + 'the assay firing. Design with primer3; prioritise with this.',
                provenance: 'Measured on a validation database of over 2,800 primer/probe sets, each '
                    + 'carried through validation across over 300 cell lines — over 100,000 assay '
                    + 'results. Cross-validated GROUPED BY GENE, so no gene is used to predict '
                    + 'itself. The finding: primer3\'s own thermodynamic scores predict validation '
                    + 'success at CHANCE. Amplicon composition and local template structure add '
                    + 'nothing. What lifts the model well above chance is how broadly and highly the '
                    + 'target gene is expressed, taken from public RNA-seq references independent of '
                    + 'the qPCR data. Essentially all of the improvement is expression; the sequence '
                    + 'features contribute almost nothing.',
                usage: 'Places each design on the track as an amplicon carrying its predicted '
                    + 'probability, so the ordering is a triage signal rather than a thermodynamic '
                    + 'one. Used as triage — rank, then drop the lowest quarter before validating — '
                    + 'it avoids roughly half of failed validations while setting aside about one '
                    + 'good assay in ten. A low score on a well-formed primer usually means the '
                    + 'target is not expressed in your sample: a redesign decision made before you '
                    + 'spend reagents. LIMITS, from the whitepaper: it is a prioritiser, not an '
                    + 'oracle — it reorders a queue, it does not certify an assay. Its expression '
                    + 'features are per-gene, so it predicts intrinsic success across a panel rather '
                    + 'than in one specific line. Specificity is not exhausted — off-target priming '
                    + 'needs sequence alignment rather than thermodynamics, and is the likeliest '
                    + 'source of the residual signal the model does not explain. Needs a selected '
                    + 'sequence range to design against.',
                links: [
                    { title: 'White paper: Primer3 scores no better than chance',
                      url: 'https://baja.bio/data/whitepaper-vs-primer3.html',
                      note: 'The full study — how the 2,800-set validation database was analysed, the chance-level result for primer3 scores, and the triage numbers.' },
                    { title: 'primer3', url: 'https://primer3.org/',
                      note: 'The design engine. Still the right tool for generating candidates — djPrimer ranks what it produces.' },
                    { title: 'primer3 manual', url: 'https://primer3.org/manual.html',
                      note: 'What each constraint does, if you need to reason about a rejected design.' }
                ]
            }
        },
        {
            title: 'Linear motifs', badge: 'ELM', ready: true,
            blurb: 'Short recognition motifs on the peptide, and what a variant does to them.',
            // The catalogue slot that said "Peptide -- coming soon". It is filled by the
            // motif layer rather than by a peptide-level scorer, because that is what
            // exists: a scan of the translated sequence against the ELM catalogue,
            // re-ranked, drawn on the codons that encode each hit.
            open: () => __onParentTrack('Linear motifs',
                // No prompt: paint everything the catalogue matches. A cutoff of 0 is
                // read as a score threshold rather than a count, and every candidate
                // scores above 0, so nothing is withheld.
                (list) => exec('baja/bio/protein/slim-motif-layer.js', graph, L, list,
                    { redo: true, minScore: 0 })),
            docs: {
                summary: 'Scans the track\'s own translation against the ELM catalogue of short '
                    + 'linear motifs and draws the hits on the codons that encode them. With a '
                    + 'variant supplied it scans the mutated sequence too and draws, in their own '
                    + 'layers, the motifs the variant CREATES and the ones it DESTROYS.',
                provenance: 'ELM regex classes, re-ranked by a gradient-boosted model trained here '
                    + 'on 110,148 candidate instances from 296 human proteins carrying 616 '
                    + 'annotated positives, using conservation across orthologues, local '
                    + 'conservation contrast, disorder and sequence features. Five-fold '
                    + 'cross-validation grouped by protein: ROC AUC 0.94, average precision 0.30 '
                    + 'against a 0.56% base rate. Runs on the server from staged tables and '
                    + 'weights; with no model present it falls back to ordering by pattern rarity '
                    + 'and says so in the layer\'s own label.',
                usage: 'Run it on a coding track. Most of what it finds is hidden behind a score '
                    + 'threshold on purpose: a protein of any size matches hundreds of motif '
                    + 'patterns by chance, so READ THE SCORE AS AN ORDERING AMONG CANDIDATES, '
                    + 'NEVER as a probability that a motif is real. Use the track menu\'s '
                    + '"With a variant..." entry for gain and loss; variants are protein-space '
                    + 'only (R578C), are never translated from genomic coordinates, and one whose '
                    + 'wild-type residue disagrees with the track is reported rather than drawn. '
                    + 'A GAINED MOTIF\'S SCORE IS AN UPPER BOUND: conservation belongs to the '
                    + 'residue that was replaced and is inherited by the substitution.',
                links: [
                    { title: 'ELM: the Eukaryotic Linear Motif resource',
                      url: 'http://elm.eu.org/',
                      note: 'The motif classes and their annotated instances. The source of both the patterns and the training labels.' }
                ]
            }
        },
        {
            title: 'Variant consequence analysis', badge: 'BajaNMD-variant', ready: true,
            blurb: 'What each variant on the track does to the message, and how much of it the stop it makes destroys.',
            // THE NMD SCORE ON THIS CARD IS LEARNED FROM EXPERIMENTS, and the figures in its
            // provenance are copied from the model's own validation block, not typed in.
            // VARIANT CONSEQUENCE ANALYSIS IS THE SAME MODULE THE VARIANTS MENU RUNS. It is on
            // the shelf as well because that is where someone looks for "what do these
            // variants do", and a second implementation here would be a second answer.
            open: () => __onParentTrack('Variant consequence analysis', async (list) => {
                const said = [];
                let last = null;
                for (const t of (list || [])) {
                    last = await exec('baja/bio/variants/nmd-variant-layer.js', graph, t,
                        { quiet: (list || []).length > 1 });
                    said.push((last && last.ok) ? last.answer
                        : (((t && t.name) || 'That track') + ': ' + ((last && last.why) || 'it did not run') + '.'));
                }
                try { (graph.setResultMessage || graph.setMessage).call(graph, ' ' + said.join(' ') + ' '); } catch (e) { }
                return last;
            }),
            docs: {
                summary: 'Takes every SNP and indel on the track, writes it into the spliced '
                    + 'message, translates from the track\'s own start codon, and reports what '
                    + 'the change is: nonsense, frameshift, missense, synonymous, in-frame, UTR '
                    + 'or intronic. For the ones that move the stop codon it predicts how much '
                    + 'of the transcript is destroyed, and draws that on the track as a layer of '
                    + 'peaks, one over each variant, as tall as the predicted NMD efficiency: 0 '
                    + 'is no decay, 1 is the full decay a stop gets when nothing lets it escape. '
                    + 'The "?" on the layer lists every variant with its consequence, its score, '
                    + 'what the score was made from, and what the old rule tree would have said.',
                provenance: 'TRAINED ON EXPERIMENTS, AND CHECKED ON DATA IT DID NOT SEE. '
                    + 'BajaNMD-variant 1.0 is three small additive models fitted to the deep '
                    + 'mutational scans of Veiner et al. 2026, which moved a stop codon through '
                    + 'each way a premature stop escapes decay and read the RNA left. '
                    + 'START-PROXIMAL: 7,605 stops in 96 genes; held out by whole gene, '
                    + 'R\u00b2 0.494 (rank correlation 0.661) against 0.279 (0.535) for the 150 nt '
                    + 'rule, where the measurement itself repeats at a rank correlation of 0.814. LONG EXON: 893 stops in '
                    + 'one BRCA1 exon rebuilt at nine lengths; leaving one length out, R\u00b2 0.414 '
                    + 'against -0.105 for the 407 nt rule. PENULTIMATE EXON: 445 stops in two '
                    + 'genes; fitted on one and tested on the other, R\u00b2 0.644 against 0.629 for '
                    + 'the 50 nt rule, which is to say NO BETTER THAN THE RULE there. On 2,147 gnomAD '
                    + 'stops where the rule tree and the published deep model NMDetective-AI '
                    + 'disagree, this sides with the deep model on 67%: nearly all of the '
                    + 'long-exon and start-proximal disputes, and none of the 631 where the deep '
                    + 'model predicts escape for a reason position does not explain. '
                    + 'py/bajanmd-lib/bajanmd/variant; the tables the browser evaluates are '
                    + 'baja/bio/variants/nmd-variant-model.js.',
                usage: 'Load variants on a coding track first (Variants, then ClinVar or a VCF). '
                    + 'THE HEIGHT IS A FRACTION OF FULL DECAY, 0 TO 1, measured in reporter '
                    + 'constructs in cultured cells; it is not a probability and it is not a '
                    + 'tissue measurement. A STOP IN THE LAST EXON SCORES 0 BY RULE, because no '
                    + 'experiment in the training data puts one there. Where two of the three '
                    + 'models apply their fractions are multiplied, which is an assumption. The '
                    + 'long-exon curve comes from one gene. SPLICING IS NOT MODELLED: a variant '
                    + 'at a splice site, across an exon boundary or in the start codon is listed '
                    + 'as not read rather than scored 0, and so is one whose reference allele '
                    + 'the track does not agree with. The verdict is for THIS transcript. For an '
                    + 'exon going in or out rather than a variant, use BajaNMD under Splicing.',
                links: [
                    { title: 'Veiner et al. 2026, NMDetective-AI and the mutational scans', url: 'https://github.com/Vejni/NMDetectiveAI',
                      note: 'The experiments this is fitted to, and the deep model it is compared with. MIT licence.' },
                    { title: 'Lindeboom et al. 2019, NMDetective', url: 'https://doi.org/10.1038/s41588-019-0517-5',
                      note: 'The rule tree this replaced, still shown beside each score.' },
                    { title: 'Nagy & Maquat, the 50-nt rule', url: 'https://doi.org/10.1016/S0968-0004(98)01208-0',
                      note: 'Why a stop upstream of the last exon junction is read as premature.' }
                ]
            }
        }
    ];
    // ---- Grouped into libraries, where there is a real group to make ------------------
    // The three splicing models are one body of work on one question -- where the
    // spliceosome acts on this transcript -- and belong behind one card. The rest are each
    // their own category, and a library holding a single book is a click that asks nothing,
    // so they stay at the top level. Grouping is driven by the `group` field on the books
    // rather than by matching titles here, so adding a fourth splicing model is one word.
    const GROUPS = [
        {
            key: 'splicing',
            title: 'Splicing',
            badge: 'BajaSplice / BajaIR',
            subtitle: 'Pick a splicing model',
            blurb: 'Three models over one question — where the spliceosome acts on this '
                + 'transcript: donor / acceptor strength at every position, inclusion level for '
                + 'each exon, and whether an intron is retained.'
        }
    ];

        return { books: BOOKS, groups: GROUPS };
    })();
}
