"""
THE BLAST ENDPOINT, DRIVEN WITHOUT A NETWORK.

    python3 tools/test/blast-uniprot.py

What matters here is not that it can POST: it is that every number it hands back means what
the column header says it means, and that a response shaped differently from the one this
was written against is REFUSED rather than quietly read as zero hits.

The identity figure is the reason for most of this. Different BLAST front ends report
identity over the aligned stretch or over the whole query, with gaps counted or not, and the
same hit comes out at 99% on one and 61% on the other. This counts the matches from the
aligned strings itself and reports both denominators; the server's own figure is used only
where the strings are missing, and is labelled as the server's when it is.
"""

import json
import sys
import types

FAILS = []


def ok(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        FAILS.append(msg)


# ---- a fake ion.works, and no requests at all ------------------------------------------
class Works(object):
    def __init__(self, param1=None):
        self._p = param1
        self.resolved = None
        self.msgs = []

    def param(self, n):
        return self._p if n == 1 else None

    def msg(self, m):
        self.msgs.append(m)

    def resolve(self, d):
        self.resolved = d


def load(param1=None, requests_stub=False):
    """Run the module top to bottom with a works of our own, and hand back its namespace."""
    w = Works(param1)
    ion = types.ModuleType("ion")
    ion.works = w
    sys.modules["ion"] = ion
    if requests_stub is not False:
        sys.modules["requests"] = requests_stub
    elif "requests" in sys.modules:
        del sys.modules["requests"]
    ns = {"__name__": "blast_uniprot_under_test"}
    src = open("py/bio/protein/blast-uniprot.py").read()
    exec(compile(src, "blast-uniprot.py", "exec"), ns)
    return ns, w


# A response in the shape EBI's ncbiblast JSON actually comes back in.
HSP = {
    "hsp_num": 1, "hsp_bit_score": 1742.2, "hsp_expect": 0.0,
    "hsp_align_len": 10, "hsp_identity": 90.0,
    "hsp_query_from": 1, "hsp_query_to": 10,
    "hsp_hit_from": 1, "hsp_hit_to": 10,
    "hsp_qseq": "MKTAYIAKQR", "hsp_hseq": "MKTAYIAKQK",
}
DOC = {
    "query_len": 20,
    "hits": [{
        "hit_num": 1, "hit_acc": "Q05193", "hit_id": "UNIPROTKB:DYN1_HUMAN",
        "hit_desc": "Dynamin-1", "hit_os": "Homo sapiens", "hit_db": "UNIPROTKB",
        "hit_len": 864, "hit_hsps": [HSP],
    }],
}


def main():
    ns, w = load(json.dumps({"action": "databases"}))

    # ---- the databases it will accept --------------------------------------------------
    ok(w.resolved and not w.resolved.get("error"), "it lists the databases it can search")
    dbs = json.loads(w.resolved["databases"])
    ids = [d["id"] for d in dbs]
    ok("uniprotkb_swissprot" in ids and "uniprotkb" in ids, "UniProtKB and Swiss-Prot are among them")
    ok(w.resolved["default"] == "uniprotkb_swissprot", "and reviewed Swiss-Prot is the default")

    # ---- the query is cleaned, and says what it dropped --------------------------------
    clean = ns["clean_peptide"]
    seq, dropped = clean(">sp|Q05193|DYN1\nMKTA YIAK\n123QR*")
    ok(seq == "MKTAYIAKQR", "a FASTA header, whitespace and numbers come off the query")
    ok(dropped == 4, "and how many characters went is counted, not shrugged off")
    ok(clean("mktayiakqr")[0] == "MKTAYIAKQR", "lower case is still a peptide")

    # ---- identity is COUNTED, not taken on trust ---------------------------------------
    idf = ns["identity_of"]
    pct, matches, alen, src = idf(HSP)
    ok(matches == 9 and alen == 10, "matches are counted from the aligned strings")
    ok(abs(pct - 90.0) < 0.01, "and turned into a percentage over the alignment")
    ok(src == "counted", "and marked as counted rather than reported")

    # A gap is not a match, even where both strands carry one.
    gap = dict(HSP, hsp_qseq="MKT-YIAKQR", hsp_hseq="MKT-YIAKQR")
    p2, m2, a2, _ = idf(gap)
    ok(m2 == 9, "a gap aligned against a gap is not counted as a match")

    # Without the strings, the server's figure is used AND labelled.
    bare = {k: v for k, v in HSP.items() if k not in ("hsp_qseq", "hsp_hseq")}
    p3, m3, a3, s3 = idf(bare)
    ok(s3 == "server", "with no aligned strings the server's own figure is used")
    ok(abs(p3 - 90.0) < 0.01, "at the value it gave")
    ok(idf({})[3] == "unknown", "and a hit with neither is not given an invented identity")

    # ---- the parse ---------------------------------------------------------------------
    parsed, err = ns["parse"](DOC, 60)
    ok(not err, "a well-formed result parses")
    row = parsed["rows"][0]
    ok(row["acc"] == "Q05193", "the accession comes through")
    ok(row["desc"] == "Dynamin-1" and row["organism"] == "Homo sapiens", "with what it is and whose")
    ok(row["identity"] == 90.0 and row["matches"] == 9, "identity over the alignment")
    # Coverage is over the WHOLE QUERY, which is the number that falls when a hit matches
    # one domain well and nothing else. 10 of 20 residues.
    ok(row["coverage"] == 50.0, "coverage is over the whole query, not the alignment")
    ok(row["evalue"] == 0.0 and row["len"] == 864, "e-value and subject length come through")

    # ---- A SHAPE IT DOES NOT KNOW IS REFUSED, NOT READ AS ZERO HITS --------------------
    bad, err2 = ns["parse"]({"query_len": 20, "program": "blastp"}, 60)
    ok(bad is None and "no hit list" in err2,
       "a result with no hit list is refused by name rather than read as no hits")
    ok("The BLAST itself ran" in err2, "and says the search itself was fine")
    # NAMING WHAT DID COME BACK. The JSON shape is the one part of this that could not be
    # checked against the live service, so the first person to meet a different one should
    # not have to go and look: the refusal carries the keys.
    ok("program" in err2 and "query_len" in err2,
       "and lists the keys that were there, so a shape change diagnoses itself")
    empty, err3 = ns["parse"]({"query_len": 20, "hits": []}, 60)
    ok(not err3 and empty["rows"] == [], "and a real empty result is a real empty result")

    # A hit that is not a dict does not take the rest of the list with it.
    mixed, err4 = ns["parse"]({"query_len": 20, "hits": [DOC["hits"][0], "nonsense", DOC["hits"][0]]}, 60)
    ok(not err4 and len(mixed["rows"]) == 2, "one malformed hit does not lose the good ones")

    # A hit with no HSPs at all is reported rather than dropped or crashed on.
    noh, err5 = ns["parse"]({"query_len": 20, "hits": [{"hit_acc": "X", "hit_hsps": []}]}, 60)
    ok(not err5 and noh["rows"][0]["acc"] == "X", "a hit with no alignment still appears")
    ok(noh["rows"][0]["identity"] == 0.0, "with nothing invented for its identity")

    # ---- refusals, before anything is sent ---------------------------------------------
    _, w2 = load(json.dumps({"action": "start", "sequence": "MKTAYIAK"}))
    ok(w2.resolved and "at least 11 residues" in (w2.resolved.get("error") or ""),
       "a query too short to mean anything is refused before it is submitted")

    _, w3 = load(json.dumps({"action": "start", "sequence": "M" * 40, "database": "nr"}))
    ok(w3.resolved and "not a UniProt database" in (w3.resolved.get("error") or ""),
       "an unknown database is refused here rather than failing at EBI minutes later")
    ok("uniprotkb_swissprot" in (w3.resolved.get("error") or ""),
       "and the refusal lists what it will take")

    _, w4 = load(json.dumps({"action": "poll", "job": "../../etc/passwd"}))
    ok(w4.resolved and "not a BLAST job id" in (w4.resolved.get("error") or ""),
       "a job id that is not one is refused")

    _, w5 = load(json.dumps({"action": "wander"}))
    ok(w5.resolved and "start, poll or databases" in (w5.resolved.get("error") or ""),
       "and an action it does not have says which it has")

    # Without python-requests it says so rather than throwing somewhere opaque. Blocked by
    # putting None in sys.modules, which makes the import raise: deleting the entry is not
    # enough, because the real package is still on the path and would be found -- and would
    # then make this test POST to EBI for real.
    _, w6 = load(json.dumps({"action": "start", "sequence": "M" * 40}), requests_stub=None)
    ok(w6.resolved and "outbound requests" in (w6.resolved.get("error") or ""),
       "with no way to make requests it says that, instead of failing obscurely")

    # ---- THE SUBMISSION ITSELF, against a stub that never leaves the process ------------
    class Resp(object):
        def __init__(self, text, code=200):
            self.text = text
            self.status_code = code

        def json(self):
            return json.loads(self.text)

    class Req(types.ModuleType):
        def __init__(self):
            types.ModuleType.__init__(self, "requests")
            self.posted = None
            self.got = []
            self.post_reply = Resp("ncbiblast-R20261128-123456-0001-p1m")
            self.get_replies = []

        def post(self, url, data=None, timeout=None, headers=None):
            self.posted = {"url": url, "data": data}
            return self.post_reply

        def get(self, url, timeout=None, headers=None):
            self.got.append(url)
            return self.get_replies.pop(0)

    rq = Req()
    _, w7 = load(json.dumps({"action": "start", "sequence": "MKTAYIAKQRQISFVKSHFSRQ",
                             "database": "uniprotkb_human", "title": "DNM1"}), requests_stub=rq)
    ok(w7.resolved and not w7.resolved.get("error"), "a good submission is accepted")
    ok(w7.resolved.get("job", "").startswith("ncbiblast-"), "and the job id comes back")
    ok(rq.posted["url"].endswith("/run/"), "posted to EBI's run endpoint")
    d = rq.posted["data"]
    ok(d["program"] == "blastp" and d["stype"] == "protein", "as a protein BLAST")
    ok(d["database"] == "uniprotkb_human", "against the database that was asked for")
    ok("@" in d["email"], "with a contact address, which EBI requires")
    ok(d["sequence"] == "MKTAYIAKQRQISFVKSHFSRQ", "and the peptide itself")
    ok(w7.resolved.get("database_label") == "UniProtKB Human", "named in words for the user")

    # EBI answering with a page instead of a job id is not a job id.
    rq2 = Req()
    rq2.post_reply = Resp("<html>Service unavailable</html>", 200)
    _, w8 = load(json.dumps({"action": "start", "sequence": "M" * 40}), requests_stub=rq2)
    ok(w8.resolved and "not a job id" in (w8.resolved.get("error") or ""),
       "a reply that is not a job id is refused rather than polled forever")

    rq3 = Req()
    rq3.post_reply = Resp("parameter database is not valid", 400)
    _, w9 = load(json.dumps({"action": "start", "sequence": "M" * 40}), requests_stub=rq3)
    ok(w9.resolved and "not valid" in (w9.resolved.get("error") or ""),
       "and EBI's own refusal is passed on, since it is the whole answer")

    # ---- POLLING -----------------------------------------------------------------------
    rq4 = Req()
    rq4.get_replies = [Resp("RUNNING")]
    _, wa = load(json.dumps({"action": "poll", "job": "ncbiblast-X-1-p1m"}), requests_stub=rq4)
    ok(wa.resolved and wa.resolved.get("status") == "RUNNING" and not wa.resolved.get("error"),
       "a running job reports running, which is not an error")

    rq5 = Req()
    rq5.get_replies = [Resp("FINISHED"), Resp(json.dumps(DOC))]
    _, wb = load(json.dumps({"action": "poll", "job": "ncbiblast-X-1-p1m"}), requests_stub=rq5)
    ok(wb.resolved and wb.resolved.get("status") == "FINISHED", "a finished job reports finished")
    hits = json.loads(wb.resolved["hits"])
    ok(len(hits) == 1 and hits[0]["acc"] == "Q05193", "with the hits parsed")
    ok("/result/" in rq5.got[1] and rq5.got[1].endswith("/json"), "fetched as JSON")

    rq6 = Req()
    rq6.get_replies = [Resp("NOT_FOUND")]
    _, wc = load(json.dumps({"action": "poll", "job": "ncbiblast-X-1-p1m"}), requests_stub=rq6)
    ok(wc.resolved and "no longer has that job" in (wc.resolved.get("error") or ""),
       "a job that has aged out of EBI's store says so, which is not the same as failing")

    rq7 = Req()
    rq7.get_replies = [Resp("FINISHED"), Resp("<html>nope</html>")]
    _, wd = load(json.dumps({"action": "poll", "job": "ncbiblast-X-1-p1m"}), requests_stub=rq7)
    ok(wd.resolved and "did not parse as JSON" in (wd.resolved.get("error") or ""),
       "results that are not JSON are named, not read as no hits")

    # ---- the contact address EBI requires ----------------------------------------------
    src = open("py/bio/protein/blast-uniprot.py").read()
    ok("BLAST_CONTACT_EMAIL" in src, "the contact address is read from the environment")
    ok('"email": CONTACT' in src, "and sent on every job, which EBI requires")

    print("\n" + (str(len(FAILS)) + " FAILED" if FAILS else "all passed"))
    return 1 if FAILS else 0


sys.exit(main())
