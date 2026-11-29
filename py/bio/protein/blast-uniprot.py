"""
BLAST A PEPTIDE AGAINST UNIPROT, through EMBL-EBI's Job Dispatcher.

param(1): JSON. Either
          {"action":"start","sequence":"MKT...","database":"uniprotkb_swissprot",
           "exp":"10","alignments":50,"title":"DNM1"}
          or
          {"action":"poll","job":"ncbiblast-R2026...-p1m"}

Returns JSON.
  start -> {"job":"...", "database":"...", "error":""}
  poll  -> {"status":"QUEUED|RUNNING|FINISHED|FAILED|ERROR|NOT_FOUND",
            "hits":"[...]", "query_len":n, "truncated":false, "note":"", "error":""}

WHY EBI AND NOT A LOCAL BLAST. This is the same service the UniProt website's own BLAST
button submits to, against the same databases, so a search run from the editor and the same
search run on uniprot.org are the same search. A local BLAST would mean shipping and
re-indexing UniProt, and the index would be as old as the last time somebody remembered.

TWO CALLS, NOT ONE. A BLAST against UniProtKB takes anywhere from a few seconds to several
minutes. Holding one HTTP request open for that long means a timeout somewhere in the chain
decides the result, and the job keeps running at EBI with nobody reading it. So this submits
and returns, and the client polls. Each request is short and a slow job is slow rather than
broken.

A CONTACT ADDRESS IS REQUIRED. EBI asks for one on every job -- it is how they reach the
owner of a runaway submission, and anonymous jobs are deprioritized or refused. It is read
from BLAST_CONTACT_EMAIL so the box can carry the address rather than the repository.

EVERY NUMBER HERE IS RECOMPUTED FROM THE ALIGNMENT. The identity and coverage shown by
different BLAST front ends mean subtly different things -- identity over the aligned stretch
or over the whole query, gaps counted or not -- and a percentage whose denominator is
unstated is not a measurement. Where the aligned sequences come back, the matches are
counted here and both denominators are reported. Where they do not, the server's own figure
is passed through and said to be the server's.
"""

import json
import os
import re
import time

from ion import works

try:
    import requests
except Exception:
    requests = None

BASE = "https://www.ebi.ac.uk/Tools/services/rest/ncbiblast"
CONTACT = (os.environ.get("BLAST_CONTACT_EMAIL") or "milton@lajollalabs.com").strip()

# The databases worth offering from a sequence editor. The identifiers are EBI's own; the
# labels are what they are called on the UniProt site, so a person who knows one knows the
# other. Anything not on this list is refused rather than passed through: an unknown value
# comes back from EBI as a job that fails minutes later, which is the worst possible moment
# to find out it was a typo.
DATABASES = {
    "uniprotkb_swissprot": "UniProtKB/Swiss-Prot (reviewed)",
    "uniprotkb": "UniProtKB (Swiss-Prot and TrEMBL)",
    "uniprotkb_trembl": "UniProtKB/TrEMBL (unreviewed)",
    "uniprotkb_human": "UniProtKB Human",
    "uniprotkb_mammals": "UniProtKB Mammals",
    "uniprotkb_vertebrates": "UniProtKB Vertebrates",
    "uniprotkb_rodents": "UniProtKB Rodents",
    "uniprotkb_eukaryota": "UniProtKB Eukaryota",
    "uniprotkb_viruses": "UniProtKB Viruses",
    "uniprotkb_pdb": "UniProtKB PDB",
    "uniprotkb_swissprotsv": "UniProtKB/Swiss-Prot isoforms",
    "uniref90": "UniRef90 clusters",
    "uniref50": "UniRef50 clusters",
    "uniparc": "UniParc (archive)",
    "afdb": "AlphaFold DB",
}
DEFAULT_DB = "uniprotkb_swissprot"

MAX_HITS = 60
TIMEOUT = 45


def fail(msg, **extra):
    out = {"error": msg, "hits": "[]", "status": "ERROR", "job": "", "note": ""}
    out.update(extra)
    works.resolve(out)


def clean_peptide(s):
    """The one-letter residues and nothing else.

    A peptide pasted or read off a track arrives with whitespace, numbers from a ruler and
    sometimes a FASTA header. Everything outside the amino-acid alphabet is dropped, and
    how many characters were dropped is reported, because a sequence that silently lost a
    third of itself still BLASTs and still returns hits.
    """
    raw = str(s or "")
    body = re.sub(r"^\s*>[^\n]*\n", "", raw)
    kept = re.sub(r"[^ACDEFGHIKLMNPQRSTVWYBXZUO]", "", body.upper())
    dropped = len(re.sub(r"\s", "", body)) - len(kept)
    return kept, dropped


def start(cfg):
    seq, dropped = clean_peptide(cfg.get("sequence"))
    if len(seq) < 11:
        # EBI refuses very short protein queries, and a 10-residue BLAST against all of
        # UniProt is noise anyway: it matches thousands of proteins by chance.
        fail("A protein BLAST needs at least 11 residues. This one has %d, and a query that "
             "short matches thousands of proteins by chance even when it means nothing."
             % len(seq))
        return

    db = str(cfg.get("database") or DEFAULT_DB).strip()
    if db not in DATABASES:
        fail("'%s' is not a UniProt database this can search. Choose one of: %s."
             % (db, ", ".join(sorted(DATABASES))))
        return

    if requests is None:
        fail("The server cannot make outbound requests (python-requests is not installed), "
             "so the BLAST was not submitted.")
        return

    form = {
        "email": CONTACT,
        "sequence": seq,
        "program": "blastp",
        "stype": "protein",
        "database": db,
        "task": "blastp",
        "matrix": str(cfg.get("matrix") or "BLOSUM62"),
        "exp": str(cfg.get("exp") or "10"),
        "alignments": str(int(cfg.get("alignments") or 50)),
        "scores": str(int(cfg.get("alignments") or 50)),
        "filter": "F",
        "gapalign": "true",
        "compstats": "F",
        "dropoff": "0",
        "gapopen": "-1",
        "gapext": "-1",
        "align": "0",
    }
    title = str(cfg.get("title") or "").strip()
    if title:
        form["title"] = title[:60]

    works.msg("Submitting %d residues to %s…" % (len(seq), DATABASES[db]))
    try:
        r = requests.post(BASE + "/run/", data=form, timeout=TIMEOUT,
                          headers={"Accept": "text/plain"})
    except Exception as e:
        fail("Could not reach EBI to submit the BLAST: %s" % e)
        return

    body = (r.text or "").strip()
    if r.status_code != 200 or not body:
        # EBI's refusals are readable, so they are passed on rather than replaced by a
        # generic failure: "parameter database is not valid" is the whole answer.
        fail("EBI refused the BLAST (HTTP %d): %s" % (r.status_code, body[:400] or "no reason given"))
        return
    if not re.match(r"^[A-Za-z0-9_.\-]+$", body) or len(body) > 120:
        fail("EBI answered the submission with something that is not a job id: %s" % body[:200])
        return

    note = ""
    if dropped:
        note = ("%d character%s that %s not an amino acid %s dropped from the query."
                % (dropped, "" if dropped == 1 else "s", "was" if dropped == 1 else "were",
                   "was" if dropped == 1 else "were"))
    works.resolve({"job": body, "database": db, "database_label": DATABASES[db],
                   "query_len": len(seq), "note": note, "error": "", "status": "QUEUED"})


def identity_of(hsp):
    """Matches counted from the aligned strings, with both denominators.

    Returns (pct_over_alignment, matches, align_len, source). The server reports an
    identity of its own; it is used only where the aligned sequences are missing, and it is
    labelled as the server's when it is.
    """
    q = str(hsp.get("hsp_qseq") or "")
    h = str(hsp.get("hsp_hseq") or "")
    if q and h and len(q) == len(h):
        matches = sum(1 for a, b in zip(q, h) if a == b and a != "-")
        n = len(q)
        return (100.0 * matches / n if n else 0.0), matches, n, "counted"
    try:
        rep = float(hsp.get("hsp_identity"))
    except Exception:
        return 0.0, 0, 0, "unknown"
    n = int(hsp.get("hsp_align_len") or 0)
    # EBI reports this as a percentage; a value above the alignment length could only be one.
    if n and rep > n:
        return rep, 0, n, "server"
    if n and rep <= n and rep > 100:
        return (100.0 * rep / n), int(rep), n, "server"
    return rep, 0, n, "server"


def parse(doc, want):
    hits = doc.get("hits")
    if not isinstance(hits, list):
        # SAY WHAT WAS THERE INSTEAD. A refusal that only says "I did not recognise this"
        # costs a round trip with whoever hit it to find out what EBI actually sent; naming
        # the keys makes the first person to see this the last one who has to ask.
        try:
            keys = ", ".join(sorted(doc.keys())[:14]) if isinstance(doc, dict) else type(doc).__name__
        except Exception:
            keys = "nothing readable"
        return None, ("EBI returned a result with no hit list in it, so this version does not "
                      "know how to read it. The BLAST itself ran. What came back had: %s."
                      % (keys or "no keys at all"))
    qlen = 0
    try:
        qlen = int(doc.get("query_len") or 0)
    except Exception:
        qlen = 0

    rows = []
    for h in hits[:want]:
        if not isinstance(h, dict):
            continue
        hsps = h.get("hit_hsps") or []
        best = hsps[0] if (isinstance(hsps, list) and hsps and isinstance(hsps[0], dict)) else {}
        pct, matches, alen, src = identity_of(best)
        qf = int(best.get("hsp_query_from") or 0)
        qt = int(best.get("hsp_query_to") or 0)
        cov = (100.0 * (qt - qf + 1) / qlen) if (qlen and qt >= qf > 0) else None
        try:
            ev = float(best.get("hsp_expect"))
        except Exception:
            ev = None
        rows.append({
            "acc": str(h.get("hit_acc") or h.get("hit_id") or "").strip(),
            "id": str(h.get("hit_id") or "").strip(),
            "desc": str(h.get("hit_desc") or h.get("hit_def") or "").strip()[:180],
            "organism": str(h.get("hit_os") or "").strip()[:80],
            "db": str(h.get("hit_db") or "").strip(),
            "len": int(h.get("hit_len") or 0),
            "identity": round(pct, 1),
            "identity_from": src,
            "matches": matches,
            "align_len": alen,
            "coverage": (round(cov, 1) if cov is not None else None),
            "evalue": ev,
            "bits": best.get("hsp_bit_score"),
            "q_from": qf, "q_to": qt,
            "h_from": int(best.get("hsp_hit_from") or 0),
            "h_to": int(best.get("hsp_hit_to") or 0),
            "hsps": len(hsps) if isinstance(hsps, list) else 0,
        })
    return {"rows": rows, "query_len": qlen, "total": len(hits)}, ""


def poll(cfg):
    job = str(cfg.get("job") or "").strip()
    if not re.match(r"^[A-Za-z0-9_.\-]+$", job or ""):
        fail("That is not a BLAST job id, so there is nothing to ask about.")
        return
    if requests is None:
        fail("The server cannot make outbound requests, so the BLAST cannot be checked.")
        return

    try:
        r = requests.get(BASE + "/status/" + job, timeout=TIMEOUT,
                         headers={"Accept": "text/plain"})
        status = (r.text or "").strip().upper()
    except Exception as e:
        fail("Could not reach EBI to check the BLAST: %s" % e, status="ERROR")
        return

    if status in ("QUEUED", "RUNNING"):
        works.resolve({"status": status, "hits": "[]", "job": job, "note": "", "error": ""})
        return
    if status != "FINISHED":
        # NOT_FOUND means the job has aged out of EBI's store, which is a real answer and a
        # different one from a job that failed.
        why = {
            "NOT_FOUND": "EBI no longer has that job. Results are kept for a limited time; "
                         "run the search again.",
            "FAILURE": "The BLAST failed at EBI.",
            "ERROR": "The BLAST errored at EBI.",
        }.get(status, "EBI reported the job as %s." % (status or "nothing at all"))
        fail(why, status=status or "ERROR", job=job)
        return

    try:
        r = requests.get(BASE + "/result/" + job + "/json", timeout=TIMEOUT,
                         headers={"Accept": "application/json"})
    except Exception as e:
        fail("The BLAST finished but its results could not be fetched: %s" % e,
             status="FINISHED", job=job)
        return
    if r.status_code != 200:
        fail("The BLAST finished but EBI would not hand over the results (HTTP %d)."
             % r.status_code, status="FINISHED", job=job)
        return
    try:
        doc = r.json()
    except Exception:
        fail("The BLAST finished but its results did not parse as JSON.",
             status="FINISHED", job=job)
        return

    parsed, err = parse(doc, MAX_HITS)
    if err:
        fail(err, status="FINISHED", job=job)
        return

    note = ""
    if parsed["total"] > len(parsed["rows"]):
        note = ("Showing the top %d of %d hits."
                % (len(parsed["rows"]), parsed["total"]))
    works.msg("%d hit(s)." % len(parsed["rows"]))
    works.resolve({
        "status": "FINISHED",
        "job": job,
        "hits": json.dumps(parsed["rows"]),
        "query_len": parsed["query_len"],
        "total": parsed["total"],
        "truncated": parsed["total"] > len(parsed["rows"]),
        "note": note,
        "error": "",
    })


try:
    CFG = json.loads(str(works.param(1) or "{}")) or {}
except Exception:
    CFG = {}

ACTION = str(CFG.get("action") or "start").strip().lower()
if ACTION == "start":
    start(CFG)
elif ACTION == "poll":
    poll(CFG)
elif ACTION == "databases":
    works.resolve({"databases": json.dumps(
        [{"id": k, "label": v} for k, v in sorted(DATABASES.items(), key=lambda kv: kv[1])]),
        "default": DEFAULT_DB, "error": ""})
else:
    fail("'%s' is not something this can do. It takes start, poll or databases." % ACTION)
