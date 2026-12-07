#!/usr/bin/env python3
"""Does BajaCLIP's TDP-43 affinity curve have the right shape?

TDP-43's affinity for UG repeats is among the better-characterized RBP
biophysics: it rises with repeat number and saturates. This feeds the model
synthetic (UG)n tracts, n = 0 to 30, spliced into real intronic backgrounds,
and reads predicted TARDBP occupancy back.

Controls, all at matched length:
  shuffled UG   same base composition, repeat structure destroyed
  (CA)n         the antisense repeat
  poly-U, poly-G  is it U content or G content rather than the repeat
Two readouts: a single centered 64 nt window (what the model sees at once) and
the sliding-window maximum over a 400 nt construct (how it is used in practice).

    cd /mnt/c/Users/milto/temp/cryptic_biology
    ~/.venv/bin/python bajaclip_titration.py
    ~/.venv/bin/python bajaclip_titration.py ~/ml/rbp-splice/out_bajaclip_v3/bajaclip_v3.pt

The second form scores another checkpoint and writes bajaclip_titration_<name>.log/.tsv,
so models can be compared side by side.
"""
import os, sys
import numpy as np, pandas as pd, torch
from bajasplice import bajaclip
from bajasplice.bajaclip import load as bc_load, encode as encode_seq, sphere_features

rng = np.random.default_rng(0)
NBG, LONG, SLIDE = 60, 400, 4
# which model: a name the adapter knows (lowfdr, enhanced, ...) or a checkpoint path, e.g. the v3 file
MODEL = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("BAJACLIP_MODEL", bajaclip.DEFAULT_MODEL)
TAG = os.path.splitext(os.path.basename(MODEL))[0]
OUT = "bajaclip_titration" if MODEL == bajaclip.DEFAULT_MODEL else f"bajaclip_titration_{TAG}"
log = open(OUT + ".log", "w")
def say(*a):
    s = " ".join(str(x) for x in a); print(s, flush=True); log.write(s + "\n"); log.flush()

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
def load_any(which):
    """The adapter's loader first; a retrained checkpoint with a wider window (v3, 200 nt) may not go
    through it, so fall back to building the same SphereCNN and reading the checkpoint directly."""
    try:
        return bc_load(which, device)
    except Exception as ex:
        print(f"adapter could not load {which} ({type(ex).__name__}: {str(ex)[:80]}); reading the checkpoint directly", flush=True)
    import torch.nn as nn
    class SphereCNN(nn.Module):
        def __init__(self, n_outputs, sphere_dim=4, vocab_size=5, emb_dim=8):
            super().__init__()
            self.embedding = nn.Embedding(vocab_size, emb_dim)
            self.net = nn.Sequential(
                nn.Conv1d(emb_dim, 128, kernel_size=9, padding=4), nn.BatchNorm1d(128), nn.ReLU(), nn.MaxPool1d(4),
                nn.Conv1d(128, 256, kernel_size=15, padding=7), nn.BatchNorm1d(256), nn.ReLU(), nn.MaxPool1d(4),
                nn.Conv1d(256, 256, kernel_size=21, padding=10), nn.BatchNorm1d(256), nn.ReLU(), nn.AdaptiveMaxPool1d(1))
            self.head = nn.Sequential(nn.Flatten(), nn.Dropout(0.3), nn.Linear(256 + sphere_dim, 128), nn.ReLU(),
                                      nn.Dropout(0.2), nn.Linear(128, n_outputs))
        def forward(self, x, sphere_x):
            x = self.net(self.embedding(x).transpose(1, 2))
            return self.head(torch.cat([torch.flatten(x, 1), sphere_x], dim=1))
    ck = torch.load(os.path.expanduser(which), map_location="cpu", weights_only=False)
    m = SphereCNN(len(ck["proteins"])); m.load_state_dict(ck["model_state_dict"])
    return m.to(device), [str(p) for p in ck["proteins"]], int(ck["max_len"]), ck.get("model_type", ""), list(ck.get("sphere_motifs", []))

model, proteins, WIN, _mt, motifs = load_any(MODEL)
model.eval()
pidx = {p: i for i, p in enumerate(proteins)}
say(f"BajaCLIP model {MODEL}: {len(proteins)} RBPs, window {WIN}, on {device}")
if "TARDBP" not in pidx: raise SystemExit("this model has no TARDBP channel")

W = pd.read_csv("consensus_windows.tsv", sep="\t")
pool = []
for s in W.seq.sample(min(400, len(W)), random_state=0):
    seg = s[:1200]                                   # far upstream of the exon, intronic
    if len(seg) >= LONG and set(seg) <= set("ACGT"): pool.append(seg)
say(f"intronic backgrounds available: {len(pool)}")
BG = [pool[i] for i in rng.choice(len(pool), NBG, replace=True)]

def tract(kind, n):
    if n == 0: return ""
    if kind == "UG":   return ("TG" * n)
    if kind == "CA":   return ("CA" * n)
    if kind == "polyU": return "T" * (2 * n)
    if kind == "polyG": return "G" * (2 * n)
    if kind == "shuffUG":
        a = list("TG" * n); rng.shuffle(a); return "".join(a)
    raise ValueError(kind)

def build(bg, ins, length):
    mid = len(bg) // 2
    half = length // 2
    left = bg[mid - half: mid]
    out = left[: len(left) - len(ins) // 2] + ins
    out = out + bg[mid: mid + (length - len(out))]
    return out[:length] if len(out) >= length else out + bg[:length - len(out)]

def score(seqs):
    P = []
    for i in range(0, len(seqs), 512):
        b = seqs[i:i+512]
        X = torch.from_numpy(np.asarray([encode_seq(s, WIN) for s in b], dtype=np.int8).astype(np.int64)).to(device)
        F = torch.from_numpy(np.asarray([sphere_features(s, motifs) for s in b], dtype=np.float32)).to(device)
        with torch.no_grad(): P.append(torch.sigmoid(model(X, F)).float().cpu().numpy())
    return np.concatenate(P)

NS = [0,1,2,3,4,5,6,8,10,12,14,16,20,24,30]
KINDS = ["UG","shuffUG","CA","polyU","polyG"]
say("\n=== single centered window of " + str(WIN) + " nt")
say(f"  {'n (UG units)':<13}{'nt':>4}" + "".join(f"{k:>12}" for k in KINDS))
rows = []
for n in NS:
    cells = []
    for k in KINDS:
        if k != "UG" and n == 0: cells.append(np.nan); continue
        seqs = [build(bg, tract(k, n), WIN) for bg in BG]
        P = score(seqs)
        mu, sd = P.mean(1, keepdims=True), P.std(1, keepdims=True); sd[sd == 0] = np.nan
        v = P[:, pidx["TARDBP"]]
        cells.append(float(np.mean(v)))
        rows.append(dict(mode="window", kind=k, n=n, nt=2*n, raw=float(np.mean(v)),
                         z=float(np.mean(((P - mu) / sd)[:, pidx["TARDBP"]]))))
    say(f"  {n:<13}{2*n:>4}" + "".join(f"{c:>12.4f}" if np.isfinite(c) else f"{'':>12}" for c in cells))

say(f"\n=== sliding-window maximum over a {LONG} nt construct")
say(f"  {'n (UG units)':<13}{'nt':>4}" + "".join(f"{k:>12}" for k in KINDS))
for n in NS:
    cells = []
    for k in KINDS:
        if k != "UG" and n == 0: cells.append(np.nan); continue
        vals = []
        for bg in BG[:30]:
            s = build(bg, tract(k, n), LONG)
            sub = [s[i:i+WIN] for i in range(0, len(s) - WIN + 1, SLIDE)]
            P = score(sub)
            vals.append(P[:, pidx["TARDBP"]].max())
        cells.append(float(np.mean(vals)))
        rows.append(dict(mode="slidemax", kind=k, n=n, nt=2*n, raw=float(np.mean(vals)), z=np.nan))
    say(f"  {n:<13}{2*n:>4}" + "".join(f"{c:>12.4f}" if np.isfinite(c) else f"{'':>12}" for c in cells))

T = pd.DataFrame(rows); T.to_csv(OUT + ".tsv", sep="\t", index=False)
say("\n=== shape of the UG curve")
for mode in ("window", "slidemax"):
    u = T[(T.kind == "UG") & (T["mode"] == mode)].sort_values("n")      # T.mode is a DataFrame method, not the column
    base, top = u.raw.iloc[0] if mode == "window" else u.raw.min(), u.raw.max()
    half = base + 0.5 * (top - base)
    over = u[u.raw >= half]
    n50 = int(over.n.iloc[0]) if len(over) else -1
    say(f"  {mode:<9} floor {base:.4f}, ceiling {top:.4f}, half-maximal at n = {n50} ({2*n50} nt), "
        f"monotone to n=12: {bool((u[u.n<=12].raw.diff().dropna() >= -0.01).all())}")
for mode in ("window", "slidemax"):
    w = T[T["mode"] == mode].pivot(index="n", columns="kind", values="raw")
    gain = (w.CA - w.UG.loc[0]) / (w.UG - w.UG.loc[0])
    say(f"  {mode:<9} (CA)n response as a share of the (UG)n response above the floor: "
        + ", ".join(f"n={n} {gain.loc[n]:.2f}" for n in (6, 10, 16, 24)))
say("\n  the hand-fitted occupancy score put its saturation at 24 nt, which is n = 12")
