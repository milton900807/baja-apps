"""
KNOWN ISOFORMS THAT CARRY ONE SPLICE JUNCTION.

param(1): JSON about the junction and its track, sent by the client:
          {gene, transcript, chr, strand, donor, acceptor, kind, psi, annotated,
           donor_exon, acceptor_exon, exons: n, span, skipped_exons: [i, ...],
           exon_table: [{i, start, end, len}]}
param(2): optional extra instructions.

Returns JSON: {"isoforms": "[...]", "note": "...", "model": "...", "error": ""}.

WHAT THIS IS AND WHAT IT IS NOT. The client has an arc: two coordinates and a number from
a splicing model. The question behind it is the one a person asks next -- is this a known
isoform, does it have a name, has anyone written about it -- and that is a question about
the literature and the transcript databases, which is recall, not computation. So it is
asked of a model, and everything that comes back is marked as recall.

NO COORDINATES COME BACK. The client already knows where the junction is; what it does not
know is whether anyone has named it. A model asked for coordinates will produce plausible
ones for a transcript it half remembers, and a plausible coordinate next to a measured one
is indistinguishable from it. So an isoform comes back as an IDENTIFIER and a description:
an Ensembl or RefSeq accession the person can look up, or a name from the literature, and
nothing positional beyond which exons it says are involved.

EVERY ROW CARRIES ITS OWN CONFIDENCE, because "this exact junction is the documented
NMD-inducing isoform of this gene" and "genes in this family often have a skipped exon
here" are different answers and look identical once they are rows in a table.
"""

import json
import os
import re

from ion import works

try:
    import requests
except Exception:
    requests = None

ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY", "")
ANTHROPIC_MODEL = os.environ.get("ANTHROPIC_MODEL") or "claude-opus-5"

MAX_ROWS = 8

SYSTEM = (
    "You are asked about ONE SPLICE JUNCTION in one transcript, and you answer from what "
    "is documented about that gene: named isoforms, transcript accessions, and what the "
    "literature says about them.\n\n"
    "YOU DO NOT RETURN COORDINATES. The client already knows where the junction is. It "
    "does not know whether anyone has named it. Give identifiers that can be looked up -- "
    "an Ensembl transcript ID (ENST...), a RefSeq accession (NM_/NR_/XM_), a MANE Select "
    "designation, or a name used in the literature -- and say which exons each isoform "
    "involves by their ORDINAL in the transcript the user is looking at, never as "
    "positions. An accession you are unsure of is worse than no accession: leave it out "
    "and describe the isoform instead.\n\n"
    "WHAT TO RETURN:\n"
    '{"isoforms":[{"name":"what it is called, under 60 characters",'
    '"accession":"ENST... or NM_... or empty","source":"ensembl|refseq|literature|unsure",'
    '"exons":"which exons of this transcript it involves, in words",'
    '"consequence":"what it does to the protein or the transcript, one sentence",'
    '"why":"what makes you say this isoform carries THIS junction",'
    '"confidence":"high|medium|low"}],'
    '"note":"what you could not answer, and anything the person should check"}\n\n'
    "CONFIDENCE IS NOT POLITENESS. high: this specific junction in this specific gene is "
    "documented and you can name the isoform. medium: the isoform is documented and you "
    "are inferring that this junction is the one it uses. low: you are reasoning from what "
    "is typical for this gene family or this kind of event. If everything you have is low, "
    "return no isoforms and say so in the note: an empty answer is a finding, and a table "
    "of plausible-looking accessions is not.\n\n"
    "A junction the client has already marked as annotated is part of the reference "
    "transcript; say so plainly rather than hunting for an alternative isoform that "
    "carries it.\n\n"
    "AT MOST %d rows. Return JSON only." % MAX_ROWS
)


def parse_json_blob(txt):
    if not txt:
        return None
    m = re.search(r"\{.*\}", txt, re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except Exception:
        return None


def ask(ctx, extra=""):
    if not requests:
        return None, "the server cannot make outbound requests"
    if not ANTHROPIC_API_KEY:
        return None, "no API key is configured on this host"

    exon_table = ctx.get("exon_table") or []
    rows = "\n".join(
        "  exon %s: %s nt" % (e.get("i"), e.get("len"))
        for e in exon_table[:60]
    )
    skipped = ctx.get("skipped_exons") or []
    psi = ctx.get("psi")
    user = (
        "Gene: %s\nTranscript: %s\nChromosome: %s   strand: %s\n"
        "The junction: donor at %s, acceptor at %s, spanning %s nt.\n"
        "Kind, as the splicing model classified it: %s\n"
        "Already in this transcript's annotation: %s\n"
        "Exons the span covers whole: %s\n"
        "Donor is at the end of exon: %s   acceptor is at the start of exon: %s\n"
        "The model's magnitude for it: %s\n"
        "This transcript has %s exons:\n%s\n\n"
        "Which known isoforms of this gene use THIS junction?\n"
        % (ctx.get("gene") or "?", ctx.get("transcript") or "?", ctx.get("chr") or "?",
           ctx.get("strand") or "?", ctx.get("donor"), ctx.get("acceptor"),
           ctx.get("span"), ctx.get("kind") or "unclassified",
           "yes" if ctx.get("annotated") else "no",
           ", ".join(str(s) for s in skipped[:20]) or "none",
           ctx.get("donor_exon") or "unknown", ctx.get("acceptor_exon") or "unknown",
           ("%.2f" % float(psi)) if psi is not None else "not given",
           ctx.get("exons"), rows)
    )
    if extra:
        user += "\nAdditional instructions from the user:\n%s\n" % extra

    try:
        try:
            import claude_usage as _cu
            _cu.bump("isoforms-with-junction")
        except Exception:
            pass
        r = requests.post(
            "https://api.anthropic.com/v1/messages",
            headers={"x-api-key": ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01",
                     "content-type": "application/json"},
            json={"model": ANTHROPIC_MODEL, "max_tokens": 2000, "system": SYSTEM,
                  "messages": [{"role": "user", "content": user}]},
            timeout=120,
        )
        if r.status_code != 200:
            return None, "anthropic %s: %s" % (r.status_code, r.text[:300])
        data = r.json()
        if data.get("stop_reason") == "refusal":
            return None, "the model declined this request"
        txt = "".join(b.get("text", "") for b in (data.get("content") or [])
                      if b.get("type") == "text")
        parsed = parse_json_blob(txt)
        if parsed is None:
            return None, "could not read the answer: %s" % (txt[:200] or "empty")
        return parsed, None
    except Exception as e:
        return None, str(e)


ACC = re.compile(r"^(ENST\d{6,}(\.\d+)?|[NX][MR]_\d{4,}(\.\d+)?)$", re.I)


def clean(parsed):
    """What survives, and why each check is here.

    An accession in the wrong SHAPE is the one fabrication that can be caught without a
    database: ENST and NM_/NR_/XM_ have fixed forms, and a string that is not one of them
    is not an identifier anybody can look up. It is dropped rather than shown, because an
    accession is the part of a row a person will paste into a browser, and one that
    resolves to nothing costs more than the row was worth.
    """
    out = []
    dropped = []
    for r in (parsed.get("isoforms") or [])[:MAX_ROWS]:
        if not isinstance(r, dict):
            continue
        name = str(r.get("name") or "").strip()[:80]
        if not name:
            continue
        acc = str(r.get("accession") or "").strip()
        if acc and not ACC.match(acc):
            dropped.append("%s: the accession given (%s) is not a shape that can be looked up, "
                           "so it was left out" % (name, acc[:24]))
            acc = ""
        conf = str(r.get("confidence") or "").strip().lower()
        if conf not in ("high", "medium", "low"):
            conf = "low"
        out.append({
            "name": name,
            "accession": acc,
            "source": str(r.get("source") or "unsure").strip().lower()[:20],
            "exons": str(r.get("exons") or "").strip()[:160],
            "consequence": str(r.get("consequence") or "").strip()[:240],
            "why": str(r.get("why") or "").strip()[:240],
            "confidence": conf,
        })
    return out, dropped


try:
    ctx = json.loads(str(works.param(1) or "{}")) or {}
except Exception:
    ctx = {}
extra = str(works.param(2) or "").strip()

if not ctx.get("gene") and not ctx.get("transcript"):
    works.resolve({"error": "no gene or transcript was given, so there is nothing to look up",
                   "isoforms": "[]", "note": "", "model": ""})
else:
    works.msg("Asking what is known about this junction in %s…"
              % (ctx.get("gene") or "this gene"))
    parsed, err = ask(ctx, extra)
    if err:
        works.resolve({"error": err, "isoforms": "[]", "note": "", "model": ANTHROPIC_MODEL})
    else:
        rows, dropped = clean(parsed)
        note = str(parsed.get("note") or "").strip()
        if dropped:
            note = (note + "  " if note else "") + " ".join(dropped)
        works.msg("%d isoform(s)." % len(rows))
        works.resolve({
            "isoforms": json.dumps(rows),
            "note": note,
            "model": ANTHROPIC_MODEL,
            "error": "",
        })
