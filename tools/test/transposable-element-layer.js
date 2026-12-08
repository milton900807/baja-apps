// A TRANSPOSABLE ELEMENT LAYER CAN BE ASKED FOR IN THE PROMPT.
//
//     node tools/test/transposable-element-layer.js
//
// The repeat track existed and was reachable only from the data-loading toolbar, so there was
// no way to ask for it in words. These pin the capability that makes "add a transposable
// element layer" reach it, and two things about the loader itself that the prompt now exposes.
//
// THE LOOKUP IS GENOMIC AND A SPLICED TRACK IS NOT. An mRNA track renders in local
// coordinates, 0..length, with the introns taken out; its xi and xf are 0 and 8,033, so the
// loader was asking Ensembl for repeats across chr14:0-8,033 -- the start of the chromosome,
// nowhere near the gene -- and drawing what came back onto the transcript as though it
// belonged there. Nothing about that result looks wrong.
//
// AND THE ORIENTATION IS THE POINT. The track labels each element sense or antisense to the
// gene, and read the strand off track.strand, which on a pre-mRNA track is the strand of the
// genomic WINDOW and always plus. On a minus-strand gene every label came out the wrong way
// round, in the one layer whose whole purpose is which way round things sit.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const cap = fs.readFileSync('baja/manchester/menu/editor-capabilities.js', 'utf8');
const rt = fs.readFileSync('baja/data/repeat-track.js', 'utf8');

console.log('the capability exists and is findable from the words people use');
ok(/name: 'load_transposable_elements'/.test(cap), 'the catalogue carries it');
const entry = cap.slice(cap.indexOf("name: 'load_transposable_elements'"),
                        cap.indexOf("name: 'load_protein_motifs'"));
for (const phrase of ['transposable element', 'transposons', 'load repeats', 'Alus', 'SINEs',
                      'LINEs', 'L1 elements', 'repeat elements', 'RepeatMasker']) {
    ok(entry.indexOf(phrase) >= 0, 'the summary names "' + phrase + '", so a planner can match it');
}
ok(/exec\('baja\/data\/repeat-track\.js', graph,\s*genegraph_panel_layout, t\)/.test(entry),
   'and it passes the track, so the loader does not drop into click-a-track mode');
ok(/track: \{/.test(entry), 'it takes a track by name');
ok(/needs: 'track'/.test(entry), 'and needs a track on the canvas');

console.log('what it reports comes from what was drawn');
// Not from the request. A layer that draws nothing and says it worked is the shape of bug
// this codebase keeps finding.
ok(/const n = \+r\.drawn \|\| 0;/.test(entry), 'the count is read off the return');
ok(/if \(!n\) \{/.test(entry), 'and drawing nothing is reported as nothing, with the reason');
ok(/antisenseExonizing/.test(entry), 'the antisense SINE and SVA count is carried into the line');

console.log('a track it cannot look up is refused before the button');
ok(/has no chromosome on it/.test(entry), 'a track with no chromosome says so');
ok(/is a spliced transcript and carries/.test(entry),
   'and a spliced track with no genomic span is sent to the gene track');

console.log('the loader asks across the genomic span, not the local one');
ok(/THE LOOKUP IS GENOMIC, AND A SPLICED TRACK IS NOT/.test(rt), 'the reason is written down');
ok(/const spanOf = \(track\) =>/.test(rt), 'the span is worked out in one place');
ok(/isChildCDNATrack/.test(rt), 'a child track is recognised');
ok(/const a = \+track\.gxi, b = \+track\.gxf;/.test(rt), 'and looked up across its genomic span');
ok(/track\.genomicToLocal\(r\.start\)/.test(rt) && /track\.genomicToLocal\(r\.end\)/.test(rt),
   'with every element mapped back to a local coordinate');
ok(/offTranscript\+\+; continue;/.test(rt),
   'an element the splicing removed is dropped rather than slid to the nearest exon');
ok(/offTranscript \? \(. . \+ offTranscript/.test(rt.replace(/'/g, '.')),
   'and counted, because fewer than expected needs a reason beside it');

console.log('and it labels orientation by the gene strand');
ok(/THE GENE STRAND, NOT THE SLICE STRAND/.test(rt), 'the reason is written down');
ok(/St\.geneStrand\(track\)/.test(rt), 'read through track-strand, which takes it off the annotations');
const strandAt = rt.indexOf('let strand = (+track.strand >= 0) ? 1 : -1;');
ok(strandAt > 0 && rt.indexOf('St.geneStrand(track)') > strandAt,
   'with track.strand kept only as the fallback for a track that has no annotations');

console.log('the toolbar entry still works the way it did');
const tb = fs.readFileSync('baja/data/data-loading-toolbar.js', 'utf8');
ok(/exec\('baja\/data\/repeat-track\.js', graph, genegraph_panel_layout\)/.test(tb),
   'no track passed there, so clicking it still means pick a track');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall passed');
process.exit(fails ? 1 : 0);
