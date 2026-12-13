"""Which splice boundaries the sequence supports, and how much weight each one carries.

One base of boundary error changes the reading frame, and the frame is what separates an exon
that destroys the message from one that changes the protein. So the boundary is not chosen by
proximity. Every AG and GT within a window of the coverage or junction edge is scored with
BajaSplice, and the pairs are carried forward with weights so the consequence can be
marginalised over them rather than asserted from one guess.
"""
from __future__ import annotations
import os, sys

__all__ = ["candidates", "load_splicenet", "site_probs", "available"]

_STATE = {}

def load_splicenet(libs=()):
    """BajaSplice's splice-site model, or None when its checkpoints are not reachable."""
    if "m" in _STATE:
        return _STATE["m"]
    _STATE["m"] = None
    for lib in list(libs) + [os.path.expanduser("~/baja-apps/py/bajasplice-lib"),
                             os.path.expanduser("~/ml/rbp-splice/src/bajasplice-lib-current"),
                             os.path.expanduser("~/ml/rbp-splice/src/bajasplice-lib")]:
        if os.path.isdir(lib) and lib not in sys.path:
            sys.path.insert(0, lib)
    try:
        import torch
        from bajasplice.scan import load_splicenet as _load
        from bajasplice.genome import one_hot, _BASE
        model, context, device = _load()
        _STATE["m"] = (model, context, device, torch, one_hot, _BASE)
    except Exception as e:
        _STATE["why"] = str(e)
    return _STATE["m"]

def available():
    return load_splicenet() is not None

def why_unavailable():
    return _STATE.get("why", "")

def site_probs(seq):
    """Per-position acceptor and donor probability over a transcript-sense sequence."""
    mm = load_splicenet()
    if mm is None:
        return None, None
    import numpy as np
    model, context, device, torch, one_hot, _BASE = mm
    c2 = context // 2
    codes = _BASE[np.frombuffer(seq.encode(), np.uint8)].astype(np.int64)
    pad = np.concatenate([np.zeros(c2, np.int64), codes, np.zeros(c2, np.int64)])
    x = torch.from_numpy(one_hot(pad)[None]).to(device)
    with torch.no_grad():
        pr = torch.softmax(model(x).float(), 1)[0].cpu().numpy()
    return pr[1, :len(codes)], pr[2, :len(codes)]

def candidates(seq, body_lo, body_hi, win=12, top=6):
    """(acceptor shift, donor shift, weight) for the boundaries the sequence supports.

    seq is transcript sense with the exon body at seq[body_lo:body_hi]. Weight is
    P(acceptor) x P(donor) over the pairs kept, renormalised. Without the splice model the
    weights fall back to proximity, which is a worse ordering and is reported as such.
    """
    acc, don = site_probs(seq)
    a_opts = [d for d in range(-win, win + 1) if seq[body_lo + d - 2:body_lo + d] == "AG"]
    d_opts = [d for d in range(-win, win + 1) if seq[body_hi + d:body_hi + d + 2] == "GT"]
    if not a_opts or not d_opts:
        return []
    if acc is None:
        a_w = {d: 1.0 / (1 + abs(d)) for d in a_opts}
        d_w = {d: 1.0 / (1 + abs(d)) for d in d_opts}
    else:
        a_w = {d: float(acc[body_lo + d - 1]) + 1e-9 for d in a_opts}
        d_w = {d: float(don[body_hi + d]) + 1e-9 for d in d_opts}
    pairs = sorted(((x, y, a_w[x] * d_w[y]) for x in a_opts for y in d_opts), key=lambda t: -t[2])[:top]
    tot = sum(t[2] for t in pairs) or 1.0
    return [(x, y, w / tot) for x, y, w in pairs]
