# THE EXON IS READ IN THE TRANSCRIPT'S DIRECTION, AND THE ANSWER COMES BACK IN THE TRACK'S.
#
#     python tools/test/rbp-direction.py
#
# py/bio/rbp/rbp-direction.py is handed a string in track order and has to work out which
# side of the exon is upstream. On a minus-strand gene that is the HIGH side, and the
# string is one of two things -- the plus-strand genomic slice, or the coding strand laid
# out by ascending x -- which need different handling to become the transcript. Getting
# either wrong does not fail: it scores the wrong strand, or the wrong side of the exon,
# and reports proteins with every appearance of an answer. So a site is planted on a
# known side and the test asks where it was found.
#
# No weights are needed: the model is replaced by one that scores a single protein high
# on a single motif, which is all the geometry needs.
import importlib
import json
import os
import random
import runpy
import sys
import types

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "py", "bajaclip-lib"))

import numpy as np                                    # noqa: E402
from bajaclip import direction                        # noqa: E402

fails = 0


def ok(cond, msg):
    global fails
    print(("  ok   " if cond else "  FAIL ") + msg)
    if not cond:
        fails += 1


MOTIF = "TCTCTCTCTCTC"
TABLE = direction.load_table(include_leans=True)
PROTEINS = sorted({r["rbp"] for r in TABLE}) + ["FILLER%02d" % i for i in range(20)]


class FakeModel:
    """PTBP1 answers to MOTIF and to nothing else; every other head is flat."""
    max_len = 64
    proteins = PROTEINS
    idx = {p.upper(): i for i, p in enumerate(PROTEINS)}

    def score_windows(self, windows, batch_size=1024):
        out = np.full((len(windows), len(PROTEINS)), 0.10, dtype=np.float32)
        # a small fixed spread so ranks are defined without ties deciding anything
        out += np.linspace(0, 0.02, len(PROTEINS), dtype=np.float32)[None, :]
        for i, w in enumerate(windows):
            if MOTIF in w:
                out[i, self.idx["PTBP1"]] = 0.95
        return out


def run(params, v3_installed=True):
    """Run the server script with ion.works and the model loader stubbed."""
    got = {}
    works = types.SimpleNamespace(
        param=lambda i: params.get(i, ""), msg=lambda *a: None, progress=lambda *a: None,
        resolve=lambda d: got.update(d))
    ion = types.ModuleType("ion")
    ion.works = works
    sys.modules["ion"] = ion
    sys.modules["ion.works"] = works
    scan = importlib.import_module("bajaclip.scan")

    def load_model(ckpt=None, device="auto", name="bajaclip_predict.v1"):
        if name == "bajaclip_v3" and not v3_installed:
            raise FileNotFoundError("not installed")
        return FakeModel()
    real = scan.load_model
    scan.load_model = load_model
    try:
        runpy.run_path(os.path.join(ROOT, "py", "bio", "rbp", "rbp-direction.py"),
                       run_name="__main__")
    finally:
        scan.load_model = real
    got["rows"] = json.loads(got.get("rows") or "[]")
    got["regions"] = json.loads(got.get("regions") or "{}")
    return got


def background(n, seed):
    rng = random.Random(seed)
    return [rng.choice("ACGT") for _ in range(n)]


def plant(chars, at_index, text):
    chars[at_index:at_index + len(text)] = list(text)


def revcomp(s):
    return s[::-1].translate(str.maketrans("ACGT", "TGCA"))


XI, N = 5000, 2301
LO, HI = 6000, 6149                       # a 150 nt exon, 1000 nt either side
ptbp1 = lambda rows, region: [r for r in rows if r["rbp"] == "PTBP1" and r["region"] == region]

print("what the table can and cannot supply")
LEANS = [r for r in TABLE if r["tier"] == "leans"]
ok(all(r["eclip"] == "agrees" for r in LEANS),
   "a lean is only kept where the measured eCLIP peaks lean the same way: %d of them" % len(LEANS))
ok(len(LEANS) < 10, "which is what keeps the tier small rather than 150 noisy leans")
skip = [r for r in TABLE if r["block_gives"] == "skip" and r["blockable"]]
keep = [r for r in TABLE if r["block_gives"] == "keep" and r["blockable"]]
ok(len(skip) < len(keep) / 3,
   "blocking to push an exon OUT has far less behind it (%d rows) than blocking to hold it "
   "in (%d): the asymmetry the menu has to admit to" % (len(skip), len(keep)))
ok(all(r["direction"] == "stabilizes" for r in skip)
   and all(r["direction"] == "destabilizes" for r in keep),
   "and each list is the opposite of the goal it serves: block a holder to push out")
ok(all(not r["blockable"] for r in TABLE if r["core"]),
   "no general splicing factor is offered as a site to block")

print("the table the tool reads")
ok(len(TABLE) > 0, "it has called rows: %d" % len(TABLE))
ok(all(r["direction"] in ("stabilizes", "destabilizes") for r in TABLE), "each with a direction")
ok(any(r["rbp"] == "PTBP1" and r["region"] == "up_prox" and r["direction"] == "destabilizes"
       for r in TABLE), "PTBP1 destabilizes from the upstream 300 nt, as the knockdowns showed")
ok(all(r["core"] for r in TABLE if r["rbp"] in ("U2AF1", "U2AF2")),
   "the general splicing factors are marked, so their rows can be read the right way round")
ok(any(r["rbp"] == "RBFOX2" and r["region"] == "down_prox" and r["direction"] == "stabilizes"
       for r in TABLE),
   "RBFOX2 holding an exon in from downstream is present, as the lean eCLIP agrees with")

print("plus strand: upstream is the low side")
s = background(N, 1)
plant(s, (LO - 150) - XI, MOTIF)          # 150 nt before the exon
d = run({1: "".join(s), 2: XI, 3: "1", 4: "plus", 5: LO, 6: HI})
ok(not d["error"], "it ran: " + str(d["error"]))
hit = ptbp1(d["rows"], "up_prox")
ok(len(hit) == 1 and hit[0]["bound"], "the planted site is found upstream: " + json.dumps(hit))
ok(hit and abs(hit[0]["at"] - (LO - 150)) <= 64, "and placed at the track x it was planted at")
ok(hit and hit[0]["site_lo"] < hit[0]["at"] < hit[0]["site_hi"]
   and hit[0]["site_hi"] - hit[0]["site_lo"] == direction.CORE - 1,
   "with the span an oligo would have to cover, not just the centre: %s to %s"
   % (hit and hit[0]["site_lo"], hit and hit[0]["site_hi"]))
ok(hit and hit[0]["block_gives"] == "keep" and hit[0]["blockable"],
   "PTBP1 pushes exons out from there, so blocking it HOLDS this exon in")
ok(d["n_block_keep"] == 1 and d["n_block_skip"] == 0,
   "and the two goals are counted apart: keep=%s skip=%s" % (d["n_block_keep"], d["n_block_skip"]))
ok(d["rows"][0]["rbp"] == "PTBP1", "a protein predicted to be there is listed first")
ok(d["n_bound"] == 1, "and nothing else is called on a background with one site: %d" % d["n_bound"])
ok(d["model"] == "bajaclip_v3" and not d["model_note"], "scored with the model the table was measured on")

print("minus strand, plus-strand text: upstream is the HIGH side, and the text is complemented")
s = background(N, 2)
plant(s, (HI + 150) - XI, revcomp(MOTIF))
d = run({1: "".join(s), 2: XI, 3: "-1", 4: "plus", 5: LO, 6: HI})
hit = ptbp1(d["rows"], "up_prox")
ok(len(hit) == 1 and hit[0]["bound"], "a site planted on the high side reads as upstream")
ok(hit and abs(hit[0]["at"] - (HI + 150)) <= 76, "and comes back at its own track x: %s" % (hit and hit[0]["at"]))
ok(hit and hit[0]["site_lo"] < hit[0]["site_hi"]
   and hit[0]["site_lo"] <= hit[0]["at"] <= hit[0]["site_hi"],
   "and its span is still low-to-high in track x, though the transcript runs the other way")
s = background(N, 3)
plant(s, (LO - 150) - XI, revcomp(MOTIF))
d = run({1: "".join(s), 2: XI, 3: "-1", 4: "plus", 5: LO, 6: HI})
ok(not ptbp1(d["rows"], "up_prox")[0]["bound"],
   "the same site on the low side is NOT upstream on this strand")

print("minus strand, coding-strand text: reversed, not complemented")
s = background(N, 4)
plant(s, (HI + 150) - XI, MOTIF[::-1])
d = run({1: "".join(s), 2: XI, 3: "-1", 4: "coding", 5: LO, 6: HI})
ok(ptbp1(d["rows"], "up_prox")[0]["bound"], "the stored string is only reversed to become the transcript")
d = run({1: "".join(s), 2: XI, 3: "-1", 4: "plus", 5: LO, 6: HI})
ok(not ptbp1(d["rows"], "up_prox")[0]["bound"],
   "and read as plus-strand text the same site is not there, so the two cases are told apart")

print("a region stops at the neighbouring exon")
s = background(N, 5)
plant(s, (LO - 150) - XI, MOTIF)
d = run({1: "".join(s), 2: XI, 3: "1", 4: "plus", 5: LO, 6: HI, 7: 100, 8: 400})
ok(d["regions"]["up_prox"] == 100 and d["regions"]["up_distal"] == 0,
   "a 100 nt intron leaves 100 nt of upstream region and no distal one: " + json.dumps(d["regions"]))
ok(not ptbp1(d["rows"], "up_prox")[0]["bound"],
   "so a site 150 nt back, which is in the previous exon, is not read as upstream of this one")
ok(d["regions"]["down_prox"] == 300 and d["regions"]["down_distal"] == 100, "and likewise downstream")
ok(all(not r["tested"] for r in d["rows"] if r["region"] == "up_distal"),
   "a region with nothing in it is reported untested, not as unbound")

print("which model answered is said")
d = run({1: "".join(background(N, 6)), 2: XI, 3: "1", 4: "plus", 5: LO, 6: HI}, v3_installed=False)
ok(d["model"] == "bajaclip_predict.v1" and "not installed" in d["model_note"],
   "without the v3 weights it scores with v1 and says so")

print("a refusal says why")
d = run({1: "".join(background(N, 7)), 2: XI, 3: "1", 4: "plus", 5: XI + N + 10, 6: XI + N + 160})
ok("not inside the sequence" in (d["error"] or ""), "an exon outside the sequence: " + str(d["error"]))
d = run({1: "", 2: XI, 3: "1", 4: "plus", 5: LO, 6: HI})
ok(d["error"] == "no sequence provided", "no sequence")

print("the same exon gives the same answer twice")
s = "".join(background(N, 8))
a = run({1: s, 2: XI, 3: "1", 4: "plus", 5: LO, 6: HI})["rows"]
b = run({1: s, 2: XI, 3: "1", 4: "plus", 5: LO, 6: HI})["rows"]
ok(a == b, "the shuffles are seeded")

print("\nall assertions passed" if not fails else "\n%d FAILED" % fails)
sys.exit(1 if fails else 0)
