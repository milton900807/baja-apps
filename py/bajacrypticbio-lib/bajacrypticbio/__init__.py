"""Cryptic exons repressed by TDP-43.

Two stages, kept separate because neither answers the other's question:

  find      which candidate exons sit in a region          (BajaSplice exon model)
  threshold how much TDP-43 must be lost to release one    (UG tract occupancy)

Splice-site strength does not predict thresholds (|rho| <= 0.12) and occupancy
does not identify exons (adds 0.01 AUC, inside the control-RBP spread), so the
two stages are chained rather than merged.
"""
__version__ = "0.1.0"

from .occupancy import score_sequence, affinity, predicted_threshold, predicted_band, calibration, K_SAT, HILL, LAMBDA  # noqa: F401
from .find import find, score_sites  # noqa: F401
