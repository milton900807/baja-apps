function () {

    class Highlighter {
        getTrackHighlighters() {
            return {
                'annotations.Exon': (graph, xs, xf, y) => {

                    graph.drawLine(xs, y, xf, y, 'blue', 100, 'butt')

                    graph.drawVerticalLine(xs, y, 1.13, 'black', 3)
                    graph.drawVerticalLine(xf, y, 1.13, 'black', 3)
                    graph.drawVerticalLine(xs, y, 1.13, 'yellow', 1)
                    graph.drawVerticalLine(xf, y, 1.13, 'yellow', 1)

                },
                'annotations.Intron': (graph, xs, xf, y) => {
                    graph.drawLine(xs, y, xf, y, 'blue', 100, 'butt')
                    graph.drawVerticalLine(xs, y, 1.13, 'black', 3)
                    graph.drawVerticalLine(xf, y, 1.13, 'black', 3)
                    graph.drawVerticalLine(xs, y, 1.13, 'yellow', 1)
                    graph.drawVerticalLine(xf, y, 1.13, 'yellow', 1)
                },

                'annotations.mutation-annotation': (graph, xs, xf, y) => {

                    graph.drawLine(xs, y, xf, y, 'blue', 100, 'butt')

                    graph.drawVerticalLine(xs, y, 1.13, 'magenta', 3)
                    graph.drawVerticalLine(xf, y, 1.13, 'black', 3)

                }, 'annotations.rna-binding': (graph, xs, xf, y) => {

                    graph.drawLine(xs, y, xf, y, 'orange', 6, 'round')

                    graph.drawVerticalLine(xs, y, 1.13, 'lightGray', 1)
                    graph.drawVerticalLine(xf, y, 1.13, 'lightGray', 1)

                },
                // THE POLYADENYLATION SIGNAL IS SIX BASES. At any zoom that shows a whole
                // 3' UTR those six bases are a pixel or two, so a band drawn at its true
                // width is a highlight nobody can see. The band is widened to a floor and
                // the ends are marked, which is the same compromise the sequence ruler
                // makes: the mark says where, the coordinate says how wide.
                'annotations.polyA': (graph, xs, xf, y) => {
                    let a = Math.min(xs, xf);
                    let b = a + Math.max(7, Math.abs(xf - xs));

                    graph.drawLine(a, y, b, y, '#7c3aed', 36, 'butt')

                    graph.drawVerticalLine(a, y, 1.13, '#7c3aed', 2)
                    graph.drawVerticalLine(b, y, 1.13, '#7c3aed', 2)

                },
                'annotations.snp': (graph, xs, xf, y) => {

                    graph.drawLine(xs, y, xf, y, 'green', 60, 'butt')

                    graph.drawVerticalLine(xs, y, 1.13, 'lightGray', 1)
                    graph.drawVerticalLine(xf, y, 1.13, 'lightGray', 1)

                },
            }
        }

    }

    return Highlighter

}
