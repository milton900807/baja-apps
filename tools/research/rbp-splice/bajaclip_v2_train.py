#!/usr/bin/env python
"""Train BajaCLIP v2 on the dataset from bajaclip_v2_prepare.py.

Same SphereCNN, same 64 nt window, same checkpoint format as
rna_binding/train_low_fdr_binding_model.py, so the result loads through
bajasplice.bajaclip (pass the .pt path wherever a model name is accepted).
What changes is the supervision: masked BCE where the mask now includes
cross-RBP negatives and transcribed-but-unbound flank negatives.

Two numbers are tracked on held-out chromosomes, per RBP then averaged:

  specificity AUROC   this RBP's sites vs sites bound by OTHER RBPs where this
                      one was assayed and absent. Every window is a real
                      binding site, so only RBP identity can help. This is the
                      0.698 (lowfdr) figure in bajasplice/bajaclip.py, and the
                      one the model is selected on.
  background AUROC    this RBP's sites vs flank negatives. The old headline
                      number; easy, and not evidence of specificity.

At the end the current lowfdr checkpoint is scored on the same test windows
for the RBPs both models share, so the comparison is like for like.

    python scripts/bajaclip_v2_train.py
    python scripts/bajaclip_v2_train.py --epochs 20 --out out_bajaclip_v2/bajaclip_v2.pt
"""
from __future__ import annotations

import argparse
import json
import os

import numpy as np
import torch
import torch.nn as nn
from sklearn.metrics import roc_auc_score


class SphereCNN(nn.Module):
    """Identical to train_low_fdr_binding_model.SphereCNN (state_dict compatible)."""

    def __init__(self, n_outputs, sphere_dim=4, vocab_size=5, emb_dim=8):
        super().__init__()
        self.embedding = nn.Embedding(vocab_size, emb_dim)
        self.net = nn.Sequential(
            nn.Conv1d(emb_dim, 128, kernel_size=9, padding=4), nn.BatchNorm1d(128), nn.ReLU(),
            nn.MaxPool1d(4),
            nn.Conv1d(128, 256, kernel_size=15, padding=7), nn.BatchNorm1d(256), nn.ReLU(),
            nn.MaxPool1d(4),
            nn.Conv1d(256, 256, kernel_size=21, padding=10), nn.BatchNorm1d(256), nn.ReLU(),
            nn.AdaptiveMaxPool1d(1))
        self.head = nn.Sequential(
            nn.Flatten(), nn.Dropout(0.3), nn.Linear(256 + sphere_dim, 128), nn.ReLU(),
            nn.Dropout(0.2), nn.Linear(128, n_outputs))

    def forward(self, x, sphere_x):
        x = self.net(self.embedding(x).transpose(1, 2))
        return self.head(torch.cat([torch.flatten(x, 1), sphere_x], dim=1))


def load_checkpoint(path, device="cpu"):
    """Load a checkpoint written by this script (any window size) without the
    bundle loader. Returns the same tuple as bajasplice.bajaclip.load."""
    ck = torch.load(path, map_location="cpu", weights_only=False)
    model = SphereCNN(len(ck["proteins"]))
    model.load_state_dict(ck["model_state_dict"])
    return (model.to(device).eval(), list(ck["proteins"]), int(ck["max_len"]),
            ck.get("model_type", "sphere_cnn_low_fdr"), list(ck.get("sphere_motifs", [])))


@torch.no_grad()
def predict(model, X, S, device, batch=8192):
    model.eval()
    out = []
    for i in range(0, len(X), batch):
        xb = torch.as_tensor(X[i:i + batch], dtype=torch.long, device=device)
        sb = torch.as_tensor(S[i:i + batch], dtype=torch.float32, device=device)
        out.append(model(xb, sb).float().cpu().numpy())
    return np.concatenate(out)


def metrics(logits, Y, M, bg, min_pos=20):
    """Per-RBP specificity and background AUROC; returns (macro dict, per-RBP rows)."""
    bound = Y.any(1)
    rows = []
    for j in range(Y.shape[1]):
        pos = Y[:, j]
        if pos.sum() < min_pos:
            continue
        other = bound & M[:, j] & ~pos          # real sites, this RBP assayed and absent
        back = bg & M[:, j]
        row = {"j": j, "n_pos": int(pos.sum())}
        for name, neg in (("specificity", other), ("background", back)):
            if neg.sum() >= min_pos:
                m = pos | neg
                row[name] = float(roc_auc_score(pos[m], logits[m, j]))
        rows.append(row)
    macro = {k: float(np.mean([r[k] for r in rows if k in r])) if any(k in r for r in rows)
             else float("nan") for k in ("specificity", "background")}
    macro["n_rbps_scored"] = len(rows)
    return macro, rows


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dataset", default="out_bajaclip_v2/dataset.npz")
    ap.add_argument("--out", default="out_bajaclip_v2/bajaclip_v2.pt")
    ap.add_argument("--init-model", default="lowfdr",
                    help="existing checkpoint: source of the sphere motif list and the "
                         "baseline scored at the end. 'none' skips both.")
    ap.add_argument("--warm-start", action="store_true",
                    help="copy shape-compatible weights from --init-model (default: fresh)")
    ap.add_argument("--epochs", type=int, default=15)
    ap.add_argument("--batch-size", type=int, default=1024)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--max-pos-weight", type=float, default=10.0)
    ap.add_argument("--patience", type=int, default=4,
                    help="stop after this many epochs without a better val specificity")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--eval-only", action="store_true",
                    help="skip training; score the checkpoint already at --out")
    ap.add_argument("--cpu", action="store_true")
    a = ap.parse_args()
    torch.manual_seed(a.seed)
    rng = np.random.default_rng(a.seed)
    device = torch.device("cpu" if a.cpu or not torch.cuda.is_available() else "cuda")

    d = np.load(a.dataset, allow_pickle=False)
    X, S, Y, M, split, bg = d["X"], d["S"], d["Y"], d["M"], d["split"], d["bg"]
    proteins = [str(p) for p in d["proteins"]]
    tr, va, te = (np.flatnonzero(split == k) for k in (0, 1, 2))
    print(f"{len(X):,} windows, {len(proteins)} RBPs; train {len(tr):,} val {len(va):,} "
          f"test {len(te):,}; device {device}")

    old = None
    motifs = []
    if a.init_model != "none":
        from bajasplice import bajaclip as bc
        old_model, old_proteins, max_len, mtype, motifs = bc.load(a.init_model, str(device))
        old = (old_model, list(old_proteins), mtype)
        if max_len != X.shape[1]:
            print(f"{a.init_model} takes {max_len} nt and this dataset is {X.shape[1]} nt: "
                  f"skipping its baseline. Rows and labels match the 64 nt dataset, so "
                  f"compare with that run's numbers.")
            old = None

    model = SphereCNN(len(proteins)).to(device)
    if a.warm_start and old is not None:
        dst, n_copied = model.state_dict(), 0
        for k, v in old[0].state_dict().items():
            if k in dst and dst[k].shape == v.shape:
                dst[k] = v.clone()
                n_copied += 1
        model.load_state_dict(dst)
        print(f"warm start: copied {n_copied} tensors")

    Xt = torch.as_tensor(X[tr], dtype=torch.long, device=device)
    St = torch.as_tensor(S[tr], dtype=torch.float32, device=device)
    Yt = torch.as_tensor(Y[tr], dtype=torch.bool, device=device)
    Mt = torch.as_tensor(M[tr], dtype=torch.bool, device=device)
    n_pos = Y[tr].sum(0).astype(np.float64)
    n_neg = (M[tr] & ~Y[tr]).sum(0).astype(np.float64)
    pos_weight = torch.as_tensor(np.clip(n_neg / np.maximum(n_pos, 1), 1, a.max_pos_weight),
                                 dtype=torch.float32, device=device)

    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=1e-4)
    steps = a.epochs * int(np.ceil(len(tr) / a.batch_size))
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=a.lr, total_steps=steps)
    best, best_state, history, best_epoch = -1.0, None, [], 0
    if a.eval_only:
        ck = torch.load(a.out, map_location="cpu", weights_only=False)
        assert list(ck["proteins"]) == proteins, "checkpoint and dataset list different RBPs"
        best_state, best = ck["model_state_dict"], ck.get("best_val_specificity_auroc", float("nan"))
    for epoch in ([] if a.eval_only else range(1, a.epochs + 1)):
        model.train()
        perm = torch.as_tensor(rng.permutation(len(tr)), device=device)
        tot, nb = 0.0, 0
        for i in range(0, len(perm), a.batch_size):
            b = perm[i:i + a.batch_size]
            loss = nn.functional.binary_cross_entropy_with_logits(
                model(Xt[b], St[b]), Yt[b].float(), reduction="none", pos_weight=pos_weight)
            mb = Mt[b].float()
            loss = (loss * mb).sum() / mb.sum().clamp_min(1.0)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            tot, nb = tot + loss.item(), nb + 1
        macro, _ = metrics(predict(model, X[va], S[va], device), Y[va], M[va], bg[va])
        history.append({"epoch": epoch, "train_loss": tot / nb, **macro})
        print(f"epoch {epoch:2d}  loss {tot / nb:.4f}  val specificity "
              f"{macro['specificity']:.3f}  val background {macro['background']:.3f}", flush=True)
        if macro["specificity"] > best:
            best, best_epoch = macro["specificity"], epoch
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        elif epoch - best_epoch >= a.patience:
            print(f"no improvement for {a.patience} epochs; stopping (best epoch {best_epoch})")
            break

    model.load_state_dict(best_state)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    if not a.eval_only:
      torch.save({"model_state_dict": best_state, "proteins": proteins,
                  "max_len": int(X.shape[1]),
                  "model_type": "sphere_cnn_low_fdr", "sphere_motifs": list(motifs),
                  "best_val_specificity_auroc": best,
                  "training_note": "BajaCLIP v2: strand-aware windows; masked BCE with cross-RBP "
                                   "negatives and transcribed flank negatives."}, a.out)

    logits = predict(model, X[te], S[te], device)
    macro, rows = metrics(logits, Y[te], M[te], bg[te])
    report = {"test_v2": macro, "history": history,
              "per_rbp_v2": [{"rbp": proteins[r["j"]], **{k: v for k, v in r.items() if k != "j"}}
                             for r in rows]}
    print(f"\nTEST (chr1/3/5/7/9)  this model: specificity {macro['specificity']:.3f}  "
          f"background {macro['background']:.3f}  over {macro['n_rbps_scored']} RBPs")

    if old is not None:
        old_model, old_proteins, mtype = old
        old_model.to(device).eval()
        with torch.no_grad():
            lo = []
            for i in range(0, len(te), 8192):
                xb = torch.as_tensor(X[te][i:i + 8192], dtype=torch.long, device=device)
                sb = torch.as_tensor(S[te][i:i + 8192], dtype=torch.float32, device=device)
                lo.append((old_model(xb, sb) if str(mtype).startswith("sphere")
                           else old_model(xb)).float().cpu().numpy())
        lo = np.concatenate(lo)
        shared = [p for p in proteins if p in old_proteins]
        new_j = [proteins.index(p) for p in shared]
        old_j = [old_proteins.index(p) for p in shared]
        m_old, _ = metrics(lo[:, old_j], Y[te][:, new_j], M[te][:, new_j], bg[te])
        m_new, _ = metrics(logits[:, new_j], Y[te][:, new_j], M[te][:, new_j], bg[te])
        report["shared_rbps"] = {"n": len(shared), a.init_model: m_old, "v2": m_new}
        print(f"same test windows, {len(shared)} shared RBPs:")
        print(f"  {a.init_model:8s} specificity {m_old['specificity']:.3f}  "
              f"background {m_old['background']:.3f}")
        print(f"  {'v2':8s} specificity {m_new['specificity']:.3f}  "
              f"background {m_new['background']:.3f}")

    with open(os.path.splitext(a.out)[0] + "_report.json", "w") as fh:
        json.dump(report, fh, indent=2)
    print(f"saved {a.out}")

    # the saved file must load through an inference path and agree. The bundle
    # loader is tried first; a window it cannot take falls back to load_checkpoint.
    xb = torch.as_tensor(X[te][:512], dtype=torch.long, device=device)
    sb = torch.as_tensor(S[te][:512], dtype=torch.float32, device=device)
    with torch.no_grad():
        ref = model(xb, sb).float().cpu()
    for name in ("bajasplice.bajaclip", "load_checkpoint"):
        try:
            if name == "bajasplice.bajaclip":
                from bajasplice import bajaclip as bc
                chk_model, chk_proteins, chk_len, _, _ = bc.load(a.out, str(device))
            else:
                chk_model, chk_proteins, chk_len, _, _ = load_checkpoint(a.out, str(device))
            chk_model.to(device).eval()
            with torch.no_grad():
                got = chk_model(xb, sb).float().cpu()
            corr = float(np.corrcoef(got.numpy().ravel(), ref.numpy().ravel())[0, 1])
            assert list(chk_proteins) == proteins and int(chk_len) == X.shape[1] and corr > 0.9999
            print(f"checkpoint loads through {name} (corr {corr:.6f})")
            break
        except Exception as err:
            print(f"checkpoint does NOT load through {name}: {err!r}")


if __name__ == "__main__":
    main()
