#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""One sentence saying where a project stands and what moved since it was last saved.

  let r = await exec('/py/bio/project/status-line.py', em, JSON.stringify(status),
                     JSON.stringify(changed))
  // r = {"status":"OK","line":"...","model":"claude-sonnet-5-5","note":""}

THE FACTS ARE WORKED OUT BEFORE THIS RUNS. project/status-note.js reads the project and
builds the status object: which positions are filled, what the schedule says, which stage
today falls in, what is late, and a list of what differs from the status the last sentence
was written from. Every figure in it came from the project document and can be checked
against the project page.

So this is not analysis. Its whole job is to read those facts aloud in one sentence that a
person can take in at a glance. It is given nothing else: no project files, no history, no
room to work anything out. A number that is not in the status object cannot be in the
sentence, because there is nowhere for it to have come from.

WHY THAT MATTERS MORE THAN THE WRITING. The sentence goes at the top of the project page
and in the list of projects, which is exactly where a reader stops reading and starts
believing. A sentence that rounded "40% done" up to "nearly finished", or that offered an
opinion about whether a programme is going well, would be a model's guess sitting in the
place a measurement goes. The rules below are mostly about not doing that, and the caller
stores what comes back as a sentence written by a model with the status object beside it.

NO SENTENCE IS A FINE ANSWER. An empty line leaves the caller showing its own plain summary,
assembled from the same facts. That is worse writing and never wrong, which is the right way
round for a failure.

param(1): the status object, as JSON
param(2): what changed since the last one, as a JSON array of plain sentences (may be empty)
param(3): model id (optional)
"""
from __future__ import annotations

import json

from ion import works
from claude_chat import Claude as OpenAI, resolve_model

SYS = ("You write one plain sentence saying where a laboratory project stands. You are given "
       "facts that have already been worked out; you report them and never add any of your "
       "own. You return only valid JSON.")

INSTRUCTIONS = """Return JSON: {"line": "<one sentence>", "note": "<why, if the line is empty>"}

You are given STATUS and CHANGED. Write ONE sentence a person can read at a glance at the top
of the project page.

STATUS is where the project stands now, worked out from three things and nothing else:
  schedule  the Gantt chart -- its stages with dates, costs and how far along each is, which
            stage is running now, which is next, which are past their end date unfinished, and
            its milestones placed against today;
  files     what the project is made of, each with what it is for (its role) and when it was
            added;
  comment   what the owner typed about where the work has got to.
CHANGED is what differs since the last time this sentence was written, already in plain words.

RULES

1. ONLY WHAT YOU ARE GIVEN. Every name, number and date in your sentence must appear in
   STATUS or CHANGED. You have no other source. If something is not there, it is not known,
   and an unknown is left out rather than filled in.

2. DO NOT ROUND, SOFTEN OR CHARACTERISE A NUMBER. "70% done" is "70% done", not "nearly
   finished" and not "well advanced". A reader who sees a figure in this sentence must find
   the same figure on the page.

3. NO JUDGEMENT AND NO ADVICE. Not whether the project is going well, not whether it is on
   track beyond what the dates say, not what should happen next. "Screening is 11 days past
   its end date at 40% done" is a fact. "Screening is worryingly behind" is an opinion, and
   "the team should prioritise screening" is advice. Neither belongs here.

4. WHAT MATTERS MOST GOES FIRST. In this order: something in the owner's note that changes
   the picture; a milestone that has just passed or is close; a stage past its end date and
   unfinished; the stage running now; the stage starting next; then what CHANGED says. If
   CHANGED has something a person would want to know, give it the second half of the sentence.

   MILESTONES ARE WHAT A PROGRAMME IS MEASURED BY, and STATUS places them against today for
   you: milestone_next carries days_away and milestone_last carries days_ago, so you never
   have to work a date out. Prefer a milestone to a stage when both would fit.

5. THE LAST TIME. When CHANGED is not empty, the sentence says what moved, in the past tense,
   using the words CHANGED gives. When CHANGED is empty, say nothing about change at all --
   not "no changes", not "unchanged since last save". Just where it stands.

6. ONE SENTENCE, AT MOST 180 CHARACTERS. No preamble, no project name at the front (the page
   already carries it), no trailing advice, no exclamation. A semicolon joining two short
   clauses is fine.

7. COUNT NOTHING. "3 files", "2 of 5 filled in" and anything like them are banned: a count
   is a worse copy of a list the reader can already see, and at zero it spends the most
   prominent line on the page saying nothing happened. Name the thing instead.

8. THE OWNER'S NOTE (STATUS.comment) IS THE BEST THING YOU HAVE when there is one. It is the
   only part of STATUS that could not be worked out from the rest: a chart gives dates and
   files give artifacts, and neither says the assay drifted or the vendor slipped a week. Use
   its substance, in your own words, and do not quote it back whole -- it may be a paragraph
   and this is one sentence. Never contradict it: if the note says screening is blocked and
   the chart says screening is running, say both, because the person who typed the note knows
   something the chart does not.

9. A FILENAME IS NEVER LEFT TO STAND ON ITS OWN. Say "the file sptlc2.csv", or better the
   role with it -- "the compounds file sptlc2.csv", "the primary screen file run3.xlsx" -- but
   never the bare name. A filename dropped into a sentence reads as the name of a thing that
   was done: "SPTLC2-ko-rerun.xlsx" looks like a rerun somebody performed rather than a
   spreadsheet somebody attached, and the reader cannot tell which from the sentence. The role
   in STATUS.files is what each one is for; use it as the qualifier where there is one, and
   "file" where there is not. This applies to names from CHANGED as well.

10. AN EMPTY PROJECT GETS A SHORT TRUE SENTENCE, not an encouraging one and not a tally of
   zeroes. A project with no files, no schedule and no note: "Nothing recorded yet beyond
   the name." is right.

11. IF YOU CANNOT WRITE A TRUE SENTENCE FROM THESE FACTS, return an empty line and say why in
   note. The caller has a plainer summary of its own and will use that.

STATUS:
%s

CHANGED:
%s
"""


def ask(model: str, status: dict, changed: list) -> dict:
    client = OpenAI()
    prompt = INSTRUCTIONS % (
        json.dumps(status, ensure_ascii=False, indent=1)[:12000],
        json.dumps(changed, ensure_ascii=False, indent=1)[:4000],
    )
    r = client.chat.completions.create(
        model=model,
        temperature=0,
        response_format={"type": "json_object"},
        messages=[{"role": "system", "content": SYS},
                  {"role": "user", "content": prompt}],
    )
    return json.loads(r.choices[0].message.content)


def _one_line(v: object) -> str:
    """One line, bounded, with nothing in it that would break a page.

    A model that returns three sentences or a paragraph has not failed in a way worth
    discarding -- the first sentence is usually the one asked for -- but what gets stored has
    to be one line either way, because it is going into a single row at the top of a list.
    """
    s = " ".join(str(v or "").split())
    if not s:
        return ""
    # No markup: this is inserted as text, and the screens escape it, so a stray tag would be
    # shown rather than run. Dropped anyway so it is not shown either.
    s = s.replace("<", "").replace(">", "")
    if len(s) > 240:
        cut = s[:240]
        stop = max(cut.rfind(". "), cut.rfind("; "))
        s = (cut[:stop + 1] if stop > 60 else cut).strip()
    return s


raw_status = str(works.param(1) or "").strip()
raw_changed = str(works.param(2) or "").strip()
model = resolve_model(str(works.param(3) or "").strip() or "claude-sonnet-5-5")

try:
    status = json.loads(raw_status) if raw_status else {}
except Exception:
    status = {}
try:
    changed = json.loads(raw_changed) if raw_changed else []
except Exception:
    changed = []

if not isinstance(status, dict) or not status:
    works.resolve({"status": "ERROR", "line": "", "model": model,
                   "error": "there was no project status to read"})
elif not isinstance(changed, list):
    changed = []

if isinstance(status, dict) and status:
    try:
        out = ask(model, status, changed[:12])
        line = _one_line(out.get("line"))
        works.resolve({
            "status": "OK",
            "line": line,
            "model": model,
            "note": _one_line(out.get("note"))[:300],
        })
    except Exception as e:
        # The caller falls back to its own plain summary, which is built from these same
        # facts, so a model that cannot be reached costs the writing and nothing else.
        works.resolve({"status": "ERROR", "line": "", "model": model,
                       "error": str(e)[:300]})
