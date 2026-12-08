"""identify: the junction rule, exon assembly on both strands, and the swapped-group null. No genome needed."""
import numpy as np
import pandas as pd
import pytest

from bajacrypt_tdp_43.identify import (Junctions, annotate_coverage, annotate_known, assemble, call_released,
                                       identify, read_star, summarize)


def toy(strand="+", noise=0):
    """One gene: annotated junctions in every sample, a cryptic exon at 1201-1300 in loss samples only."""
    rows = [("chr1", 1001, 2000, strand, False, False),      # the annotated intron, skipping the cryptic exon
            ("chr1", 1001, 1200, strand, False, True),       # ends on the novel site left of the exon
            ("chr1", 1301, 2000, strand, True, False),       # starts on the novel site right of it
            ("chr1", 3001, 3500, strand, False, False),      # unrelated annotated junction
            ("chr1", 3001, 3300, strand, False, True)]       # a novel junction seen equally in both groups
    t = pd.DataFrame(rows, columns=["chrom", "start", "end", "strand", "left_novel", "right_novel"])
    R = np.array([[50, 60, 55, 100, 110, 105],
                  [20, 25, 22, noise, 0, 0],
                  [18, 24, 20, 0, 0, 0],
                  [200, 210, 190, 205, 195, 200],
                  [6, 5, 7, 6, 7, 5]], float)
    return Junctions(t, R, [0, 1, 2], [3, 4, 5], total=np.full(6, 1e6))


@pytest.mark.parametrize("strand", ["+", "-"])
def test_cryptic_exon_is_assembled_with_the_right_ends(strand):
    J = toy(strand)
    c = call_released(J)
    assert c.released.tolist() == [False, True, True, False, False]
    E, S = assemble(J, c)
    assert len(E) == 1 and len(S) == 0
    r = E.iloc[0]
    assert (r.exon_start, r.exon_end, r.length) == (1201, 1300, 100)
    assert r.tier == "strict" and r.evidence == "both junctions"
    # the acceptor is on the left junction for plus and on the right one for minus
    assert r.acceptor_junction == ("chr1:1001-1200" if strand == "+" else "chr1:1301-2000")
    # inclusion at the shared annotated site: 67 of 232 reads at the upstream donor in loss, none in control
    assert 0.2 < r.usage_loss < 0.35 and r.usage_control == 0


def test_a_junction_present_in_controls_is_not_released():
    J = toy(noise=15)                     # one control sample carries the upstream junction
    c = call_released(J)
    assert not c.released[1] and c.released[2]
    E, S = assemble(J, c)
    assert len(E) == 0 and len(S) == 1 and S.iloc[0].evidence == "donor only"


def test_swapped_groups_find_nothing_when_release_is_real():
    s = summarize(toy())
    assert s["forward"]["exons"] == 1 and s["reverse"]["exons"] == 0
    assert s["reverse"]["released_junctions"] == 0
    assert not s["directional"]            # two junctions are too few to call a dataset directional


def test_relaxed_rule_tolerates_one_missing_sample_only_with_four_or_more():
    t = pd.DataFrame([("chr1", 1, 100, "+", False, True)], columns=["chrom", "start", "end", "strand", "left_novel", "right_novel"])
    R4 = np.array([[10, 12, 0, 11, 0, 0]], float)
    assert call_released(Junctions(t, R4, [0, 1, 2, 3], [4, 5], total=np.full(6, 1e6))).released[0]
    R3 = np.array([[10, 12, 0, 0, 0]], float)
    assert not call_released(Junctions(t, R3, [0, 1, 2], [3, 4], total=np.full(5, 1e6))).released[0]


def test_known_catalog_convention_is_detected():
    E, _, _ = identify(toy())
    one = annotate_known(E, pd.DataFrame({"chrom": ["chr1"], "strand": ["+"], "start": [1201], "end": [1300]}))
    zero = annotate_known(E, pd.DataFrame({"chrom": ["chr1"], "strand": ["+"], "start": [1200], "end": [1300]}))
    assert one.known.tolist() == ["exact"] and not one.attrs["known_zero_based"]
    assert zero.known.tolist() == ["exact"] and zero.attrs["known_zero_based"]
    near = annotate_known(E, pd.DataFrame({"chrom": ["chr1"], "strand": ["+"], "start": [1250], "end": [1400]}), zero_based=False)
    assert near.known.tolist() == ["overlap"]


def test_star_files_round_trip(tmp_path):
    def sj(name, rows):
        p = tmp_path / name
        pd.DataFrame(rows).to_csv(p, sep="\t", header=False, index=False)
        return str(p)
    ann = ["chr1", 1001, 2000, 1, 1, 1, 50, 0, 30]
    up = ["chr1", 1001, 1200, 1, 1, 0, 20, 0, 30]
    dn = ["chr1", 1301, 2000, 1, 1, 0, 18, 0, 30]
    odd = ["chr1", 5000, 5100, 0, 0, 0, 9, 0, 30]            # undefined strand: dropped
    loss = [sj(f"l{i}", [ann, up, dn, odd]) for i in range(3)]
    ctl = [sj(f"c{i}", [ann]) for i in range(3)]
    J = read_star(loss, ctl)
    assert len(J.table) == 3
    E, S, summ = identify(J)
    assert len(E) == 1 and (E.exon_start[0], E.exon_end[0]) == (1201, 1300)
    # the novel junctions share a site with the annotated one, and only the far ends are novel
    t = J.table.set_index(["start", "end"])
    assert not t.loc[(1001, 1200)].left_novel and t.loc[(1001, 1200)].right_novel


def test_coverage_columns_use_the_exon_and_its_flanks():
    class BW:
        def __init__(self, body, side): self.body, self.side = body, side
        def stats(self, chrom, s, e, type="mean"):
            return [self.body if (s, e) == (1200, 1300) else self.side]
    E, _, _ = identify(toy())
    out = annotate_coverage(E, ["a"], ["b"], opener=lambda f: BW(8.0, 2.0) if f == "a" else BW(1.0, 2.0))
    assert out.cov_ratio_loss[0] == pytest.approx(4.0) and out.cov_ratio_control[0] == pytest.approx(0.5)


def test_an_annotated_repressor_exon_needs_include_annotated():
    """STMN2 exon 2a is annotated now. The novelty rule cannot see it; the reads can."""
    J = toy()
    J.table["left_novel"] = False
    J.table["right_novel"] = False
    E, S, summ = identify(J)
    assert len(E) == 0 and summ["forward"]["released_junctions"] == 0
    E, S, summ = identify(J, require_novel=False)
    assert len(E) == 1 and (E.exon_start[0], E.exon_end[0]) == (1201, 1300)
    assert not E.acceptor_novel[0] and not E.donor_novel[0]
    assert summ["annotated_sites_included"] and summ["reverse"]["exons"] == 0


def test_unplaced_scaffolds_are_left_out():
    """A primary-assembly FASTA has no chr9_KI270718v1_random; an exon called there crashed the sequence step."""
    J = toy()
    t = pd.concat([J.table, J.table.assign(chrom="chr9_KI270718v1_random")], ignore_index=True)
    J2 = Junctions(t, np.vstack([J.R, J.R]), [0, 1, 2], [3, 4, 5], total=np.full(6, 1e6))
    assert J2.n_off_main == 5 and set(J2.table.chrom) == {"chr1"}
    E, S, summ = identify(J2)
    assert len(E) == 1 and summ["junctions_on_unplaced_scaffolds_left_out"] == 5


def test_gene_names_prefer_the_same_strand_and_the_nested_gene():
    from bajacrypt_tdp_43.identify import annotate_genes
    genes = pd.DataFrame({"name": ["HOST", "NESTED", "ENSG00000300341", "OTHERSTRAND"], "chrom": "chr1",
                          "strand": ["+", "+", "+", "-"], "start": [100, 1000, 1100, 1000], "end": [9000, 2500, 1400, 2500]})
    E, S, summ = identify(toy(), genes=genes)
    assert E.gene.tolist() == ["NESTED"] and summ["gene_names"]
    E, _, _ = identify(toy("-"), genes=genes)
    assert E.gene.tolist() == ["OTHERSTRAND"]
    far = annotate_genes(pd.DataFrame({"chrom": ["chr2"], "strand": ["+"], "site": [5]}), genes)
    assert far.gene.tolist() == [""]


def test_only_gencode_and_refseq_make_a_site_annotated():
    """STMN2 exon 2a's acceptor is annotated in CHESS alone; trusting every source removed it before its reads were read."""
    from bajacrypt_tdp_43.identify import SOURCES, _unannotated
    col = pd.Series(["0", "cH38", "aC19,cH38,sG19", "aC19,gC24,rG38", "rG19", None])
    assert _unannotated(col, SOURCES).tolist() == [True, True, True, False, False, True]
    assert _unannotated(col, None).tolist() == [True, False, False, False, False, True]


def thin(n_exons=6, both_groups=False):
    """Exons with one read per loss sample on each junction: clean, and below the per-sample rule."""
    rows, R = [], []
    for k in range(n_exons):
        o = 10000 * (k + 1)
        rows += [("chr1", o + 1, o + 2000, "+", False, False), ("chr1", o + 1, o + 1200, "+", False, True),
                 ("chr1", o + 1301, o + 2000, "+", True, False)]
        cryptic = [1] * 6 + ([1] * 6 if both_groups else [0] * 6)
        R += [[50] * 12, cryptic, cryptic]
    rows.append(("chr1", 900001, 900200, "+", False, True))          # a pooled junction with no partner
    R.append([1] * 6 + [0] * 6)
    t = pd.DataFrame(rows, columns=["chrom", "start", "end", "strand", "left_novel", "right_novel"])
    return Junctions(t, np.array(R, float), list(range(6)), list(range(6, 12)), total=np.full(12, 1e6))


def test_pooled_tier_builds_exons_from_thin_junctions_and_never_reports_one_alone():
    from bajacrypt_tdp_43.identify import choose_pooled
    J = thin()
    E, S, summ = identify(J, min_pooled=0)
    assert len(E) == 0 and len(S) == 0                       # one read per sample: the per-sample rule sees nothing
    assert choose_pooled(J) == 6
    E, S, summ = identify(J)
    assert len(E) == 6 and set(E.tier) == {"pooled"} and len(S) == 0
    assert summ["pooled_min_reads"] == 6 and summ["forward"]["pooled_exons"] == 6 and summ["reverse"]["pooled_exons"] == 0
    assert summ["forward"]["exons"] == 0                     # the strict and relaxed counts are unchanged by the tier


def test_pooled_tier_is_switched_off_when_the_swapped_run_is_as_rich():
    from bajacrypt_tdp_43.identify import choose_pooled
    J = thin()
    half = len(J.table) // 2 // 3 * 3
    J.R[:half] = J.R[:half][:, list(range(6, 12)) + list(range(6))]      # half of the exons belong to the controls
    J.X = J.R.copy()
    assert choose_pooled(J) == 0
    E, S, summ = identify(J)
    assert len(E) == 0 and summ["pooled_min_reads"] == 0
    assert choose_pooled(thin(4)) == 0                       # fewer than five exons is too few to judge


def test_find_is_named_for_what_it_knows_and_the_old_name_still_runs(capsys):
    from bajacrypt_tdp_43.cli import FIND, main
    assert FIND == "find-exon-from-sequence-only"
    for name in (FIND, "find"):
        with pytest.raises(SystemExit) as e:
            main([name])                                  # no --gene or --region
        assert "give --gene or --region" in str(e.value)
    assert f"`find` is now `{FIND}`" in capsys.readouterr().err
    with pytest.raises(SystemExit):
        main(["--help"])
    assert FIND in capsys.readouterr().out


def test_identify_is_now_find_repressor_exons_and_the_old_name_still_runs(capsys):
    from bajacrypt_tdp_43.cli import CALL, main
    assert CALL == "find-repressor-exons"
    for name in (CALL, "identify"):
        with pytest.raises(SystemExit) as e:
            main([name])                                  # no input named
        assert "give --recount3 DIR --study ID" in str(e.value)
    assert f"`identify` is now `{CALL}`" in capsys.readouterr().err
