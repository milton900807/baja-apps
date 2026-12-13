"""Baja repressor finder.

Takes RNA-seq evidence for an exon that is not in the annotation and answers three questions
about it, each with its own confidence and each traceable to something measured:

    does it destroy the message or change the protein?
        The reading frame decides it, so this is read from sequence and annotation with no
        perturbation data. Several splice boundaries are usually plausible and one base of
        difference flips the answer, so the consequence is marginalised over the boundaries
        BajaSplice scores rather than taken from the nearest dinucleotide.

    how much of the gene runs through it?
        Inclusion against skipping, from junction reads. An exon with no skipping evidence is
        reported as unmeasurable rather than as full inclusion.

    which RBP holds it shut?
        From the knockdown panel where the exon appears in it, from a calibrated sequence
        signature where one exists, and otherwise not at all. "No call" is the usual answer and
        is meant to be.
"""
from .consequence import classify
from .boundaries import candidates
from .attribute import attribute
from .io import from_junctions, from_coverage

__all__ = ["classify", "candidates", "attribute", "from_junctions", "from_coverage", "__version__"]
__version__ = "1.0"
