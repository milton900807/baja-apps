"""WHAT THE DIRECTION TABLE HANDS BACK, CHECKED AGAINST THE SHIPPED TSV.

    python3 tools/test/rbp-direction-table.py

bajaclip/direction.py decides which rows of the ENCODE knockdown scan a caller gets to
see, and that decision is what made this screen answer SMN2 exon 7 with "none predicted
here": HNRNPA1 is called in the two upstream regions only, so the one row the question
is about was dropped before the model ran. These assertions run against the real
weights/direction_map.v3.tsv, not a fixture, because a fixture would let the file and
the rule drift apart and the rule is only interesting against this file.

No torch: bajaclip/__init__.py imports the model, and nothing here needs it, so
direction.py is loaded on its own with a stub package around it.
"""
import importlib.util
import os
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.normpath(os.path.join(HERE, "..", "..", "py", "bajaclip-lib"))
TSV = os.path.join(LIB, "bajaclip", "weights", "direction_map.v3.tsv")

pkg = types.ModuleType("bajaclip")
pkg.__path__ = [os.path.join(LIB, "bajaclip")]
sys.modules["bajaclip"] = pkg
weights = types.ModuleType("bajaclip.weights")
weights.direction_path = lambda name="bajaclip_v3": TSV
sys.modules["bajaclip.weights"] = weights

spec = importlib.util.spec_from_file_location(
    "bajaclip.direction", os.path.join(LIB, "bajaclip", "direction.py"))
direction = importlib.util.module_from_spec(spec)
sys.modules["bajaclip.direction"] = direction
spec.loader.exec_module(direction)

fails = 0


def ok(cond, msg):
    global fails
    print(("  ok   " if cond else "  FAIL ") + msg)
    if not cond:
        fails += 1


load_table, raw_lean = direction.load_table, direction.raw_lean

print("which way an auroc leans, in one place")
ok(raw_lean(None) == "", "no auroc is no lean")
ok(raw_lean(0.5) == "" and raw_lean(0.47) == "",
   "inside LEAN_FLOOR of even, nothing is claimed")
ok(raw_lean(0.406) == "destabilizes", "below even is pushing exons out")
ok(raw_lean(0.643) == "stabilizes", "above even is holding them in")

print("the called rows are unchanged by the new parameter")
called = load_table("bajaclip_v3")
leans = load_table("bajaclip_v3", include_leans=True)
full = load_table("bajaclip_v3", include_leans=True, include_uncalled=True)
ok(len(called) == 24, "24 called rows, as the module documents: %d" % len(called))
ok(len(leans) == 28, "4 eCLIP-backed leans on top of them: %d" % len(leans))
ok([(r["rbp"], r["region"], r["tier"]) for r in leans]
   == [(r["rbp"], r["region"], r["tier"]) for r in full if r["tier"] != "uncalled"],
   "and asking for the uncalled rows adds to them without touching them")
ok(all(r["tier"] != "uncalled" for r in leans),
   "no uncalled row arrives unless it was asked for")

print("every tested pair comes back when it is asked for")
with open(TSV) as fh:
    in_file = sum(1 for i, _ in enumerate(fh) if i)
ok(len(full) == in_file,
   "one row per line of the table, uncalled included: %d of %d" % (len(full), in_file))

print("an uncalled row carries no direction and does not look like a candidate")
unc = [r for r in full if r["tier"] == "uncalled"]
ok(len(unc) == in_file - 28, "the rest of the file is uncalled: %d" % len(unc))
ok(all(r["direction"] == "" for r in unc), "none of them has a direction")
ok(all(r["block_gives"] == "" for r in unc),
   "so none of them says what blocking it would do, which is the thing that must not be guessed")
ok(all(r["lean"] == raw_lean(r["auroc"]) for r in full),
   "every row carries which way its auroc leans, called or not")

print("SMN2 exon 7: the row the question is about")
a1 = {r["region"]: r for r in full if r["rbp"] == "HNRNPA1"}
ok(set(a1) == set(direction.REGIONS), "HNRNPA1 is in the table in all five regions")
ok(a1["up_prox"]["tier"] == "single" and a1["up_distal"]["tier"] == "single",
   "called upstream")
ok(a1["down_prox"]["tier"] == "uncalled" and a1["exon"]["tier"] == "uncalled",
   "and NOT called in the exon or the 300 nt downstream, where SMN2 exon 7 is regulated")
ok(a1["down_prox"]["direction"] == "" and a1["down_prox"]["lean"] == "destabilizes",
   "so that row offers a lean toward pushing exons out and no measured direction: %r, %r"
   % (a1["down_prox"]["direction"], a1["down_prox"]["lean"]))
ok(not any(r["rbp"] == "HNRNPA1" and r["region"] == "down_prox" for r in leans),
   "and it is absent from the called-and-leans table, which is why it was never scored")
ok(all(r["tier"] == "uncalled" for r in full if r["rbp"] == "SRSF1"),
   "SRSF1, whose ESE the SMN2 C6T destroys, is uncalled in every region")

print("the two directions are still counted apart")
push = [r for r in called if r["direction"] == "destabilizes"]
hold = [r for r in called if r["direction"] == "stabilizes"]
ok(len(push) == 23 and len(hold) == 1,
   "23 push exons out, 1 holds them in, as the menu says: %d, %d" % (len(push), len(hold)))

print(("\n%d FAILED" % fails) if fails else "\nall assertions passed")
sys.exit(1 if fails else 0)
