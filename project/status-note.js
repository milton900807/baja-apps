function () {

    // WHERE A PROJECT HAS GOT TO, AS A FACT AND THEN AS A SENTENCE.
    //
    //   const SN = await exec('project/status-note.js');
    //   const st = SN.build(doc, user);            // the facts, worked out, no model involved
    //   const ch = SN.changed(prev, st);           // what moved since the last time it was saved
    //   const line = await SN.ask(st, ch);         // one sentence, written by a model
    //
    // TWO THINGS, AND THE ORDER MATTERS.
    //
    // build() reads the project and works out where it stands: which positions are filled, what
    // the schedule says, which stage today falls in, what is late. Every figure in it comes from
    // the document, so any of it can be checked against the project page. No model sees the
    // project until this is done.
    //
    // changed() compares that against the status the LAST note was written from, which the note
    // carries with it. That is what "what happened last time" means here: not a model's memory
    // of a conversation and not a guess from timestamps, but the difference between two
    // snapshots of the same facts. A project that gained its primary screen since Tuesday says
    // so because the two snapshots differ, and it would say so with no model at all.
    //
    // ask() hands those two to the model and asks for ONE SENTENCE. The model's whole job is to
    // read the facts aloud; it is given nothing else to work from, it is told the figures are
    // the only figures, and what it returns is stored as a sentence written by a model rather
    // than as something the project measured. Everything it says is in the status object beside
    // it, which is what makes it safe to show at the top of a page.
    //
    // IF THE MODEL IS UNREACHABLE THE FACTS ARE STILL THERE. ask() returns '' and the screens
    // fall back to a line assembled from the status object itself -- plainer, and true.
    return (async () => {
        const DAY = 86400000;
        const PV = await exec('fundraise/plan-view.js');

        const day = (t) => {
            try { const d = new Date(t); return isNaN(+d) ? '' : d.toISOString().slice(0, 10); }
            catch (e) { return ''; }
        };
        const ms = (v) => { const t = Date.parse('' + (v || '')); return isFinite(t) ? t : NaN; };

        // A DATE IN A SENTENCE READS AS A DATE. The status object carries ISO, which is right
        // for a stored fact and wrong in the middle of a line somebody reads: "added 2026-11-01"
        // is a field, "added Nov 1" is English. Built from the parts rather than through a
        // locale, because the parts are already a day in UTC and handing them to a date
        // formatter is how a day ends up reading as the one before.
        const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const niceDay = (ymd) => {
            const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec('' + (ymd || ''));
            if (!m) return '' + (ymd || '');
            const mon = MON[+m[2] - 1];
            if (!mon) return '' + ymd;
            const thisYear = new Date().getUTCFullYear();
            return mon + ' ' + (+m[3]) + (+m[1] === thisYear ? '' : ', ' + m[1]);
        };

        // ---- the facts -------------------------------------------------------------------
        const build = (doc, user) => {
            const d = doc || {};
            const now = Date.now();
            // THE FILES, AND WHAT EACH ONE IS FOR. The role beside a file is where "primary
            // design", "compounds ordered", "primary screen" and the rest live now, so this is
            // one list rather than a list of files and a separate list of positions saying the
            // same thing about them. Names only, never paths: what a file is called is worth
            // saying, where it sits in somebody's account is not.
            const files = (Array.isArray(d.files) ? d.files : []).slice(0, 40).map((f) => ({
                name: ('' + (f.name || (('' + (f.path || '')).split('/').pop()) || '')).trim(),
                role: ('' + (f.role || '')).trim(),
                added: ('' + (f.added || '')).slice(0, 10)
            })).filter((f) => f.name);

            const st = {
                name: ('' + (d.name || '')).trim(),
                state: ('' + (d.status || '')).trim(),
                started: ('' + (d.started || '')).trim(),
                due: ('' + (d.due || '')).trim(),
                // WHAT THE OWNER SAID, which is the one thing here that nothing could be worked
                // out from. A chart says what the dates are and the files say what exists;
                // neither says the assay drifted or that the vendor slipped a week.
                comment: ('' + (d.comment || '')).trim().slice(0, 1200),
                files: files,
                file_count: files.length,
                last_saved: day(ms(d.updated)),
                last_saved_by: ('' + (d.updatedBy || user || '')).trim(),
                today: day(now),
                schedule: null
            };

            // THE SCHEDULE, read through the renderer's own cleaning so this agrees with the
            // chart on the page. A stage the chart will not draw is a stage this does not count.
            const plan = PV.clean(d.plan);
            if (plan) {
                const ph = plan.phases.map((x) => ({
                    name: x.name, part: x.group, done: x.done || 0,
                    start: day(x.start), end: day(x.end),
                    starts: x.start, ends: x.end
                }));
                const running = ph.filter((x) => x.starts <= now && x.ends >= now);
                const next = ph.filter((x) => x.starts > now).sort((a, b) => a.starts - b.starts)[0] || null;
                // LATE MEANS PAST ITS END AND NOT FINISHED. A stage with no progress recorded
                // anywhere on the plan is not late, it is untracked: a forecast records none,
                // and calling every stage of a forecast late would be the model's first
                // sentence on every project that has not started.
                const tracking = ph.some((x) => x.done > 0);
                const late = tracking
                    ? ph.filter((x) => x.ends < now && x.done < 100)
                        .map((x) => ({ name: x.name, end: x.end, done: x.done,
                            days_over: Math.floor((now - x.ends) / DAY) }))
                    : [];
                // MILESTONES, SORTED AND PLACED AGAINST TODAY. A milestone is a date somebody
                // committed to, so which ones have passed and which is next is the thing asked
                // of them -- and a model handed a bare list would have to work that out, which
                // is how a date ends up off by one in a sentence at the top of a page.
                const mil = plan.milestones
                    .map((x) => ({ name: x.name, at: day(x.at), t: +new Date(x.at) }))
                    .filter((x) => isFinite(x.t))
                    .sort((a, b) => a.t - b.t);
                const passed = mil.filter((x) => x.t <= now);
                const ahead = mil.filter((x) => x.t > now);
                st.schedule = {
                    stages: ph.length,
                    from: day(plan.start || (ph[0] && ph[0].starts)),
                    to: day(plan.end || (ph[ph.length - 1] && ph[ph.length - 1].ends)),
                    cost_total: plan.total || 0,
                    currency: plan.currency || 'USD',
                    tracking_progress: tracking,
                    stages_done: ph.filter((x) => x.done >= 100).length,
                    now_running: running.map((x) => ({ name: x.name, done: x.done, end: x.end })),
                    next_up: next ? { name: next.name, start: next.start } : null,
                    late: late,
                    milestones: mil.map((x) => ({ name: x.name, at: x.at })),
                    milestones_passed: passed.map((x) => ({ name: x.name, at: x.at })),
                    milestone_last: passed.length
                        ? Object.assign({}, { name: passed[passed.length - 1].name, at: passed[passed.length - 1].at },
                            { days_ago: Math.floor((now - passed[passed.length - 1].t) / DAY) })
                        : null,
                    milestone_next: ahead.length
                        ? { name: ahead[0].name, at: ahead[0].at,
                            days_away: Math.ceil((ahead[0].t - now) / DAY) }
                        : null
                };
            }
            return st;
        };

        // A STATUS OBJECT READ BACK OFF A SAVED PROJECT, which may have been written by an
        // older version of this file.
        //
        // THIS IS WHAT BROKE THE PROJECTS PAGE. The status object used to carry `files` as a
        // COUNT and a `positions` array beside it; it now carries `files` as a list of
        // {name, role, added} and no positions. Every project saved before that change has the
        // old shape sitting in doc.note.status, and plain() went straight to st.files.slice --
        // "(st.files || []).slice is not a function" -- which threw while drawing the row, took
        // the whole list with it, and left the page on "Reading your folders..." for ever.
        //
        // A stored object is a record written by whatever version was running that day, so
        // every read of one goes through here: a field that is the wrong type is treated as
        // absent rather than trusted into a method call. What cannot be recovered is not
        // invented -- an old status recorded that there were three files and not which three,
        // so the list comes back empty and the sentence says less, which is the right outcome.
        const readStatus = (v) => {
            if (!v || typeof v !== 'object') return null;
            const out = Object.assign({}, v);
            out.files = Array.isArray(v.files)
                ? v.files.filter((f) => f && typeof f === 'object').map((f) => ({
                    name: '' + (f.name || ''), role: '' + (f.role || ''), added: '' + (f.added || '')
                }))
                : [];
            out.file_count = (typeof v.file_count === 'number') ? v.file_count
                : (typeof v.files === 'number' ? v.files : out.files.length);
            out.comment = '' + (v.comment || '');
            const sc = v.schedule;
            if (sc && typeof sc === 'object') {
                out.schedule = Object.assign({}, sc);
                for (const k of ['now_running', 'late', 'milestones', 'milestones_passed']) {
                    out.schedule[k] = Array.isArray(sc[k]) ? sc[k] : [];
                }
            } else { out.schedule = null; }
            // The positions an older version recorded are not carried forward: what a file is
            // for is the role on the file now, and keeping both would be the two-places problem
            // this change removed.
            delete out.positions;
            delete out.positions_filled;
            delete out.positions_total;
            return out;
        };

        // A FILENAME NEVER STANDS ON ITS OWN IN A SENTENCE. A bare name reads as the name of a
        // thing that was done rather than a file that was attached: "SPTLC2-ko-rerun.xlsx" in
        // the middle of a status line looks like a rerun somebody performed, and nothing in the
        // sentence says otherwise. The role is the better qualifier where there is one -- "the
        // compounds file x.csv" says both what it is and what it is for -- and "the file" where
        // there is not.
        //
        // Here as well as in the prompt, because these clauses are what a reader sees whenever
        // the model cannot be reached, and a fallback that reads worse than the thing it stands
        // in for is not a fallback.
        const asFile = (name, role) => {
            const n = ('' + (name || '')).trim();
            if (!n) return '';
            const r = ('' + (role || '')).trim().toLowerCase();
            return r ? ('the ' + r + ' file ' + n) : ('the file ' + n);
        };

        // ---- what moved ------------------------------------------------------------------
        //
        // Plain sentences, not a structural diff: they go to a model, and they are also what a
        // person reads when the model cannot be reached. Only differences that somebody would
        // call a change -- a project whose only difference is the save date has not changed.
        const changed = (prevRaw, nowRaw) => {
            const out = [];
            const p = readStatus(prevRaw), n = readStatus(nowRaw);
            if (!p || !n) return out;

            // FILES, BY NAME. "Added 1 file" was true and useless; which file, and what it is
            // for, is the thing somebody wants from a line saying what happened last time.
            const was = {};
            for (const f of (p.files || [])) was[f.name] = f;
            for (const f of (n.files || [])) {
                const b = was[f.name];
                if (!b) out.push('added ' + asFile(f.name, f.role));
                else if (b.role !== f.role) {
                    out.push(asFile(f.name) + (b.role ? ' changed from ' + b.role.toLowerCase() + ' to ' : ' is now ')
                        + (f.role ? f.role.toLowerCase() : 'unlabeled'));
                }
            }
            const here = (n.files || []).map((f) => f.name);
            for (const f of (p.files || [])) {
                if (here.indexOf(f.name) < 0) out.push('removed ' + asFile(f.name, f.role));
            }

            if (n.state !== p.state) out.push('status changed from ' + (p.state || 'none') + ' to ' + (n.state || 'none'));
            if (n.due !== p.due) out.push(p.due ? ('due date moved from ' + p.due + ' to ' + (n.due || 'none')) : ('due date set to ' + n.due));
            // THE COMMENT ITSELF, not the fact that it changed. It is the owner saying where the
            // work has got to, which is the most informative thing on the page and the thing a
            // sentence about what happened last time most wants to carry.
            if (('' + (n.comment || '')) !== ('' + (p.comment || ''))) {
                out.push(n.comment ? ('the note now says: ' + n.comment) : 'the note was cleared');
            }

            const ps = p.schedule, ns = n.schedule;
            if (ns && !ps) out.push('a schedule was built: ' + ns.stages + ' stages to ' + ns.to);
            else if (!ns && ps) out.push('the schedule was removed');
            else if (ns && ps) {
                if (ns.stages !== ps.stages) out.push('the schedule went from ' + ps.stages + ' to ' + ns.stages + ' stages');
                if (ns.stages_done !== ps.stages_done) out.push('stages finished went from ' + ps.stages_done + ' to ' + ns.stages_done);
                if (ns.to !== ps.to) out.push('the schedule now ends ' + ns.to + ' rather than ' + ps.to);
                if (ns.cost_total !== ps.cost_total) out.push('the cost went from ' + ps.cost_total + ' to ' + ns.cost_total + ' ' + ns.currency);
                const before = {};
                for (const x of (ps.now_running || [])) before[x.name] = x.done;
                for (const x of (ns.now_running || [])) {
                    if (before[x.name] != null && x.done !== before[x.name]) out.push(x.name + ' went from ' + before[x.name] + '% to ' + x.done + '% done');
                }
                // A MILESTONE PASSING IS THE EVENT A PROGRAMME IS MEASURED BY, and it passes by
                // the clock rather than by anybody editing the project, so the diff finds it
                // even on a save that changed nothing else.
                const hadM = (ps.milestones_passed || []).map((x) => x.name);
                for (const x of (ns.milestones_passed || [])) {
                    if (hadM.indexOf(x.name) < 0) out.push('the ' + x.name + ' milestone passed on ' + x.at);
                }
                const nowM = (ns.milestones || []).map((x) => x.name + '@' + x.at);
                for (const x of (ps.milestones || [])) {
                    if (nowM.indexOf(x.name + '@' + x.at) < 0 && (ns.milestones || []).some((y) => y.name === x.name)) {
                        const moved = (ns.milestones || []).filter((y) => y.name === x.name)[0];
                        out.push('the ' + x.name + ' milestone moved from ' + x.at + ' to ' + moved.at);
                    }
                }
            }
            return out.slice(0, 12);
        };

        // ---- the plain sentence, with no model in it --------------------------------------
        //
        // What the screens show when the model cannot be reached, and the thing the model's own
        // sentence has to beat. It is assembled from the status object, so it is never wrong.
        // THE PLAIN LINE, with no model in it. What the screens show when the model cannot be
        // reached, and the thing the model's own sentence has to beat. Assembled from the status
        // object, so it is never wrong.
        //
        // It counts nothing. It used to end "0 of 5 positions filled", which took the most
        // prominent line on the page to report that nothing had happened.
        const plain = (raw) => {
            const st = readStatus(raw);
            if (!st) return '';
            const bits = [];
            const s = st.schedule;
            if (s && s.late.length) {
                const l = s.late[0];
                bits.push(l.name + ' is ' + l.days_over + ' day' + (l.days_over === 1 ? '' : 's')
                    + ' past its end date at ' + l.done + '% done');
            } else if (s && s.now_running.length) {
                const r = s.now_running[0];
                bits.push(r.name + ' is running' + (s.tracking_progress ? ' at ' + r.done + '% done' : '')
                    + ', to ' + niceDay(r.end));
            } else if (s && s.next_up) {
                bits.push(s.next_up.name + ' starts ' + niceDay(s.next_up.start));
            }
            // A MILESTONE IS WHAT A PROGRAMME IS MEASURED BY, so it comes before the files.
            if (s && s.milestone_next) {
                bits.push(s.milestone_next.name + ' in ' + s.milestone_next.days_away
                    + ' day' + (s.milestone_next.days_away === 1 ? '' : 's'));
            } else if (s && s.milestone_last) {
                bits.push(s.milestone_last.name + ' passed ' + niceDay(s.milestone_last.at));
            }
            // The file added most recently, by name and by what it is for. A file added before
            // dates were recorded has none, so it sorts last rather than first: an unknown date
            // is not an old one.
            const latest = (st.files || []).slice().sort((a, b) =>
                (Date.parse(b.added) || 0) - (Date.parse(a.added) || 0))[0];
            if (latest) {
                bits.push(asFile(latest.name, latest.role)
                    + (latest.added ? ' added ' + niceDay(latest.added) : ''));
            }
            // THE OWNER'S OWN NOTE LAST, and only its first sentence: it can run to a paragraph,
            // and this is one line. Last because the clauses before it are the ones nobody has
            // to write.
            if (st.comment) {
                const first = ('' + st.comment).split(/(?<=[.!?])\s/)[0].trim();
                if (first) bits.push(first.replace(/[.!?]+$/, ''));
            }
            // AN EMPTY PROJECT GETS A SHORT TRUE SENTENCE rather than a tally of zeroes.
            if (!bits.length) return 'Nothing recorded yet beyond the name.';
            // THREE CLAUSES AT MOST. Four reads as a list rather than a sentence, and this sits
            // at the top of a page where somebody is deciding whether to read further. The
            // note keeps its place whatever is dropped: it is the one clause nobody could have
            // worked out, so it is never the one that goes.
            const note = st.comment ? bits[bits.length - 1] : null;
            let keep = bits.slice(0, 3);
            if (note && keep.indexOf(note) < 0) keep = bits.slice(0, 2).concat([note]);
            const line = keep.join('; ') + '.';
            // It is a sentence, so it starts like one. The first clause is sometimes a stage
            // name and sometimes a position, and only the second was lower case.
            return line.charAt(0).toUpperCase() + line.slice(1);
        };

        // ---- the sentence a model writes ---------------------------------------------------
        const ask = async (st, ch) => {
            try {
                const em = (typeof EngineMonitor === 'function') ? new EngineMonitor(() => { }) : null;
                const r = await exec('/py/bio/project/status-line.py', em,
                    JSON.stringify(st), JSON.stringify(ch || []));
                const line = ('' + ((r && (r.line || r.text)) || '')).trim();
                return { line: line, model: ('' + ((r && r.model) || '')).trim() };
            } catch (e) {
                // No sentence is not a failure worth stopping a save for. The screens have
                // plain() and the status object, which is the part that had to be right.
                return { line: '', model: '', error: ('' + (e && e.message ? e.message : e)).slice(0, 200) };
            }
        };

        // ---- how it looks, in one place ----------------------------------------------
        //
        // Three screens show this line, so three screens must show it the same way: a project
        // whose summary reads one way in the list and another way on its own page is worse than
        // one with no summary. S is the console shell, passed in rather than loaded here, so
        // the colors are the screen's own.
        //
        // WHAT IT SAYS ABOUT ITSELF IS PART OF IT. This line sits where a reader stops reading
        // and starts believing, so when a model wrote it, it says so, and the figures it was
        // written from are a tap away on the same page. A sentence assembled from the status
        // object itself carries no such mark, because there is nothing to attribute.
        const text = (doc) => {
            const n = (doc && doc.note) || null;
            if (n && ('' + (n.line || '')).trim()) {
                return { line: ('' + n.line).trim(), byModel: n.written_by === 'model',
                    model: '' + (n.model || ''), built: '' + (n.built || ''), status: n.status || null };
            }
            // No sentence: the facts still make one. Either from the status the last save
            // recorded, or worked out now from the document in front of us.
            const st = readStatus(n && n.status);
            const line = plain(st || build(doc || {}, ''));
            return { line: line, byModel: false, model: '', built: (n && n.built) || '', status: st };
        };

        // ONE BAD PROJECT MUST NOT TAKE THE LIST DOWN. This is drawn once per row on the
        // projects page, from documents written by every version this application has had. A
        // throw in here emptied the whole page and left it reading "Reading your folders..."
        // with the real error only in the console -- the worst possible shape for a failure,
        // because the one project at fault is invisible and the ones that are fine are gone too.
        // A row with no summary line is a row; a page with no rows is nothing.
        const banner = (doc, S, opts) => {
            try { return bannerOf(doc, S, opts); } catch (e) { return ''; }
        };

        const bannerOf = (doc, S, opts) => {
            const O = opts || {};
            const t = text(doc);
            if (!t.line) return '';
            const esc = S.esc;
            const mark = t.byModel
                ? ('<span title="Written by a model from this project\u2019s own status, which is '
                    + 'on this page. It reports those figures; it does not measure anything." '
                    + 'style="flex:0 0 auto;font:700 9.5px system-ui;letter-spacing:.08em;'
                    + 'text-transform:uppercase;color:#7fb0c4;border:1px solid rgba(127,176,196,0.4);'
                    + 'border-radius:5px;padding:2px 6px;margin-top:1px;">Summary</span>')
                : '';
            if (O.compact) {
                return '<div style="display:flex;gap:8px;align-items:flex-start;margin-top:7px;">'
                    + mark
                    + '<div style="flex:1 1 auto;min-width:0;font:12.5px/1.5 system-ui;color:#bfe0ec;">'
                    + esc(t.line) + '</div></div>';
            }
            return '<div style="display:flex;gap:10px;align-items:flex-start;padding:13px 15px;'
                + 'border-radius:10px;background:rgba(79,208,230,0.07);'
                + 'border:1px solid rgba(79,208,230,0.22);">'
                + mark
                + '<div style="flex:1 1 auto;min-width:0;">'
                + '<div style="font:14px/1.55 system-ui;color:#dff1f7;">' + esc(t.line) + '</div>'
                + (t.built
                    ? ('<div style="margin-top:4px;font:11px system-ui;color:#6f99ad;">'
                        + esc((t.byModel ? 'Written ' : 'As of ') + (S.ago(t.built) || S.when(t.built)))
                        + (t.byModel && t.model ? esc(' by ' + t.model) : '') + '</div>')
                    : '')
                + '</div></div>';
        };

        return { build, changed, plain, ask, text, banner, readStatus };
    })();
}
