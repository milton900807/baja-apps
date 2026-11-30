#!/usr/bin/env python
"""How much sequence context does RBP-specific binding prediction need?

Trains the same network on the same windows and labels at a series of context
lengths (default 10 nt to 10,000 nt) and reports held-out RBP specificity for
each, so the only thing that changes between runs is how much sequence the
model is allowed to see.

DESIGN

  rows, labels   a random subset of the bajaclip_v2_prepare.py dataset. Labels
                 stay defined on the central 64 nt core, whatever the context.
  input          the central `context` nt around that core, transcript
                 oriented. Sequence is fetched once at the largest context and
                 cropped for the others.
  network        one architecture for every context: a dilated residual CNN
                 with a ~10,000 nt receptive field (the SpliceAI-10k layout),
                 read out at the core. SphereCNN cannot be used here: it
                 max-pools over the whole input, so with a wide window it no
                 longer knows where the core is. Reading out at the core means
                 extra context can only help by informing the core, which is
                 the question being asked.
  sphere feats   taken from the dataset (computed on the 64 nt core) and held
                 fixed, so they do not change with context either.
  metric         specificity AUROC: an RBP's sites vs sites bound by other
                 RBPs where it was assayed and absent, per RBP then averaged.
                 The epoch is chosen on validation chromosomes (chr2/4); the
                 number reported is on test chromosomes (chr1/3/5/7/9).

"Optimal" is reported two ways: the context with the best test specificity,
and the shortest context within --tolerance of it (usually the one to use).

    cd ~/ml/rbp-splice
    python scripts/context_sweep.py
    python scripts/context_sweep.py --contexts 64 200 400 800 --seeds 3

Finished contexts are skipped on rerun (results in out_context_sweep/sweep.tsv).
The checkpoints are a different architecture from BajaCLIP and do not load
through bajasplice.bajaclip.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

import numpy as np
import pandas as pd
import torch
import torch.nn as nn

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bajaclip_v2_train import metrics  # noqa: E402

CORE = 64
# (kernel, dilation) per residual block: receptive field 1 + 2*sum((k-1)*d) = 10,001 nt
BLOCKS = [(11, 1)] * 4 + [(11, 4)] * 4 + [(21, 10)] * 4 + [(41, 25)] * 4


class ResBlock(nn.Module):
    def __init__(self, ch, k, d):
        super().__init__()
        pad = d * (k - 1) // 2
        self.f = nn.Sequential(
            nn.BatchNorm1d(ch), nn.ReLU(), nn.Conv1d(ch, ch, k, dilation=d, padding=pad),
            nn.BatchNorm1d(ch), nn.ReLU(), nn.Conv1d(ch, ch, k, dilation=d, padding=pad))

    def forward(self, x):
        return x + self.f(x)


class ContextNet(nn.Module):
    """Dilated residual CNN; output is read from the central CORE positions."""

    def __init__(self, n_out, ch=32, sphere_dim=4):
        super().__init__()
        self.emb = nn.Embedding(5, ch, padding_idx=4)        # N contributes nothing
        self.blocks = nn.Sequential(*[ResBlock(ch, k, d) for k, d in BLOCKS])
        self.norm = nn.Sequential(nn.BatchNorm1d(ch), nn.ReLU())
        self.head = nn.Sequential(nn.Dropout(0.2), nn.Linear(ch + sphere_dim, 128), nn.ReLU(),
                                  nn.Linear(128, n_out))

    def forward(self, x, s):
        h = self.norm(self.blocks(self.emb(x).transpose(1, 2)))
        L = h.shape[2]
        lo = max(0, L // 2 - CORE // 2)
        core = h[:, :, lo:lo + min(CORE, L)].mean(2)
        return self.head(torch.cat([core.float(), s], 1))


def fetch_sequences(path, chrom, start, strand, max_ctx):
    """(n, max_ctx) uint8, A C G T N = 0..4, centered on each 64 nt core. Cached."""
    if os.path.exists(path):
        X = np.load(path)
        if X.shape == (len(chrom), max_ctx):
            return X
    from bajasplice.genome import GenomeReader
    g = GenomeReader()
    X = np.empty((len(chrom), max_ctx), dtype=np.uint8)
    for i in range(len(chrom)):
        c = int(start[i]) + CORE // 2                 # 0-based core center
        lo = c - max_ctx // 2
        codes = g.codes(str(chrom[i]), lo + 1, lo + max_ctx, str(strand[i]))
        X[i] = np.where(codes == 0, 4, codes - 1)
        if (i + 1) % 20000 == 0:
            print(f"  fetched {i + 1:,}/{len(chrom):,} sequences at {max_ctx:,} nt", flush=True)
    np.save(path, X)
    return X


def crop(X, ctx):
    lo = X.shape[1] // 2 - ctx // 2
    return X[:, lo:lo + ctx]


def run_context(ctx, X, S, Y, M, bg, tr, va, te, a, device, seed):
    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    Xc = np.ascontiguousarray(crop(X, ctx)) if ctx <= 2000 else crop(X, ctx)
    model = ContextNet(Y.shape[1], a.channels).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=1e-4)
    batch = int(np.clip(a.nt_per_batch // ctx, 8, a.batch_size))
    accum = max(1, a.batch_size // batch)             # keep the effective batch constant
    n_pos = Y[tr].sum(0).astype(np.float64)
    n_neg = (M[tr] & ~Y[tr]).sum(0).astype(np.float64)
    pw = torch.as_tensor(np.clip(n_neg / np.maximum(n_pos, 1), 1, 10), dtype=torch.float32,
                         device=device)
    St = torch.as_tensor(S, dtype=torch.float32)
    amp = device.type == "cuda"

    def forward(idx):
        xb = torch.from_numpy(Xc[np.sort(idx)].astype(np.int64)).to(device, non_blocking=True)
        sb = St[np.sort(idx)].to(device)
        with torch.autocast("cuda", dtype=torch.bfloat16, enabled=amp):
            return model(xb, sb).float()

    @torch.no_grad()
    def predict(rows):
        model.eval()
        out = np.empty((len(rows), Y.shape[1]), dtype=np.float32)
        for i in range(0, len(rows), batch * 2):
            out[i:i + batch * 2] = forward(rows[i:i + batch * 2]).cpu().numpy()
        return out                                     # rows are sorted, so order is kept

    best, best_state, best_epoch, t0 = -1.0, None, 0, time.time()
    for epoch in range(1, a.epochs + 1):
        model.train()
        perm = rng.permutation(tr)
        tot, nb = 0.0, 0
        opt.zero_grad()
        for bi, i in enumerate(range(0, len(perm), batch)):
            idx = np.sort(perm[i:i + batch])
            yb = torch.as_tensor(Y[idx], dtype=torch.float32, device=device)
            mb = torch.as_tensor(M[idx], dtype=torch.float32, device=device)
            loss = nn.functional.binary_cross_entropy_with_logits(
                forward(idx), yb, reduction="none", pos_weight=pw)
            loss = (loss * mb).sum() / mb.sum().clamp_min(1.0)
            (loss / accum).backward()
            if (bi + 1) % accum == 0:
                opt.step()
                opt.zero_grad()
            tot, nb = tot + loss.item(), nb + 1
        macro, _ = metrics(predict(va), Y[va], M[va], bg[va])
        print(f"  context {ctx:>6,}  epoch {epoch}  loss {tot / nb:.4f}  val specificity "
              f"{macro['specificity']:.4f}  ({(time.time() - t0) / 60:.1f} min)", flush=True)
        if macro["specificity"] > best:
            best, best_epoch = macro["specificity"], epoch
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        elif epoch - best_epoch >= a.patience:
            break
    model.load_state_dict(best_state)
    test, _ = metrics(predict(te), Y[te], M[te], bg[te])
    return {"context": ctx, "seed": seed, "best_epoch": best_epoch, "val_specificity": best,
            "test_specificity": test["specificity"], "test_background": test["background"],
            "batch": batch, "minutes": (time.time() - t0) / 60}, best_state


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dataset", default="out_bajaclip_v2/dataset.npz")
    ap.add_argument("--out-dir", default="out_context_sweep")
    ap.add_argument("--contexts", type=int, nargs="+",
                    default=[10, 20, 40, 64, 100, 200, 400, 800, 1600, 3200, 6400, 10000])
    ap.add_argument("--n-train", type=int, default=150000)
    ap.add_argument("--n-val", type=int, default=30000)
    ap.add_argument("--n-test", type=int, default=50000)
    ap.add_argument("--seeds", type=int, default=1, help="repeat each context this many times")
    ap.add_argument("--epochs", type=int, default=8)
    ap.add_argument("--patience", type=int, default=2)
    ap.add_argument("--channels", type=int, default=32)
    ap.add_argument("--batch-size", type=int, default=256, help="effective batch (accumulated)")
    ap.add_argument("--nt-per-batch", type=int, default=400000,
                    help="GPU memory budget: nucleotides per forward pass")
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--tolerance", type=float, default=0.005,
                    help="'shortest good enough' = within this of the best test specificity")
    ap.add_argument("--cpu", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)
    device = torch.device("cpu" if a.cpu or not torch.cuda.is_available() else "cuda")
    torch.backends.cudnn.benchmark = True
    contexts = sorted(set(a.contexts))
    max_ctx = max(contexts)

    # ---- fixed subset of rows, the same for every context
    d = np.load(a.dataset, allow_pickle=True)   # chrom/strand may be stored as object arrays
    split = d["split"]
    rng = np.random.default_rng(0)
    rows = np.sort(np.concatenate([
        rng.choice(np.flatnonzero(split == k), min(nk, int((split == k).sum())), replace=False)
        for k, nk in ((0, a.n_train), (1, a.n_val), (2, a.n_test))]))
    Y, M, bg, S, split = d["Y"][rows], d["M"][rows], d["bg"][rows], d["S"][rows], split[rows]
    assert d["X"].shape[1] == CORE, "use the 64 nt dataset (out_bajaclip_v2), not the 200 nt one"
    tr, va, te = (np.flatnonzero(split == k) for k in (0, 1, 2))
    print(f"{len(rows):,} windows (train {len(tr):,}, val {len(va):,}, test {len(te):,}), "
          f"{Y.shape[1]} RBPs, contexts {contexts}, device {device}")

    tag = f"{len(rows)}_{max_ctx}"
    X = fetch_sequences(os.path.join(a.out_dir, f"seqs_{tag}.npy"), d["chrom"][rows],
                        d["start"][rows], d["strand"][rows], max_ctx)
    lo = max_ctx // 2 - CORE // 2
    agree = float((X[:, lo:lo + CORE] == d["X"][rows]).mean())
    assert agree > 0.98, f"fetched cores disagree with the dataset ({agree:.3f}): geometry is off"

    res_path = os.path.join(a.out_dir, "sweep.tsv")
    res = pd.read_csv(res_path, sep="\t") if os.path.exists(res_path) else pd.DataFrame()
    for ctx in contexts:
        for seed in range(a.seeds):
            if len(res) and ((res["context"] == ctx) & (res["seed"] == seed)).any():
                continue
            row, state = run_context(ctx, X, S, Y, M, bg, tr, va, te, a, device, seed)
            torch.save({"model_state_dict": state, "context": ctx, "channels": a.channels,
                        "proteins": [str(p) for p in d["proteins"]], "blocks": BLOCKS},
                       os.path.join(a.out_dir, f"context_{ctx}_seed{seed}.pt"))
            res = pd.concat([res, pd.DataFrame([row])], ignore_index=True)
            res.sort_values(["context", "seed"]).to_csv(res_path, sep="\t", index=False,
                                                         float_format="%.5g")
            print(f"context {ctx:>6,}: test specificity {row['test_specificity']:.4f}  "
                  f"background {row['test_background']:.4f}  (best epoch {row['best_epoch']}, "
                  f"{row['minutes']:.1f} min)\n", flush=True)

    res = res[res["context"].isin(contexts)]
    g = res.groupby("context")
    summ = pd.DataFrame({"test_specificity": g["test_specificity"].mean(),
                         "sd": g["test_specificity"].std().fillna(0.0),
                         "val_specificity": g["val_specificity"].mean(),
                         "test_background": g["test_background"].mean(),
                         "n_seeds": g.size()})
    best_ctx = int(summ["test_specificity"].idxmax())
    best = float(summ.loc[best_ctx, "test_specificity"])
    enough = int(summ.index[summ["test_specificity"] >= best - a.tolerance].min())
    print(summ.round(4).to_string())
    print(f"\nbest test specificity: {best:.4f} at {best_ctx:,} nt")
    print(f"shortest context within {a.tolerance} of the best: {enough:,} nt")
    if a.seeds == 1:
        print("one seed per context: differences under about 0.005 are within run-to-run noise; "
              "rerun with --seeds 3 on the contexts near the top to separate them")
    with open(os.path.join(a.out_dir, "sweep.json"), "w") as fh:
        json.dump({"best_context": best_ctx, "best_test_specificity": best,
                   "shortest_within_tolerance": enough, "tolerance": a.tolerance,
                   "by_context": summ.round(5).reset_index().to_dict("records")}, fh, indent=2)
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(7, 4))
        ax.errorbar(summ.index, summ["test_specificity"], yerr=summ["sd"], marker="o",
                    color="#2a6fb0", capsize=3)
        ax.axvline(enough, color="0.6", ls="--", lw=1)
        ax.set_xscale("log")
        ax.set_xlabel("sequence context (nt)")
        ax.set_ylabel("RBP specificity AUROC, held-out chromosomes")
        ax.set_title(f"Best {best:.3f} at {best_ctx:,} nt; within {a.tolerance} by {enough:,} nt",
                     fontsize=10)
        ax.grid(alpha=0.3)
        fig.tight_layout()
        fig.savefig(os.path.join(a.out_dir, "context_sweep.png"), dpi=150)
    except ImportError:
        pass


if __name__ == "__main__":
    main()
