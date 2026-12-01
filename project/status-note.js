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
        const SL = await exec('project/slots.js');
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
            const positions = SL.all(d).map((s) => {
                const p = SL.pathOf(d, s.key);
                return {
                    key: s.key, label: s.label, filled: !!p,
                    file: p ? (('' + p).split('/').pop() || '') : '',
                    filled_on: p ? day(ms(SL.dateOf(d, s.key))) : ''
                };
            });

            const st = {
                name: ('' + (d.name || '')).trim(),
                state: ('' + (d.status || '')).trim(),
                started: ('' + (d.started || '')).trim(),
                due: ('' + (d.due || '')).trim(),
                files: Array.isArray(d.files) ? d.files.length : 0,
                positions: positions,
                positions_filled: positions.filter((x) => x.filled).length,
                positions_total: positions.length,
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
                    milestones: plan.milestones.map((x) => ({ name: x.name, at: day(x.at) }))
                };
            }
            return st;
        };

        // ---- what moved ------------------------------------------------------------------
        //
        // Plain sentences, not a structural diff: they go to a model, and they are also what a
        // person reads when the model cannot be reached. Only differences that somebody would
        // call a change -- a project whose only difference is the save date has not changed.
        const changed = (prev, now) => {
            const out = [];
            if (!prev || typeof prev !== 'object') return out;
            const p = prev, n = now;

            const byKey = {};
            for (const x of (p.positions || [])) byKey[x.key] = x;
            for (const x of (n.positions || [])) {
                const was = byKey[x.key];
                if (!was) { if (x.filled) out.push('added the position ' + x.label + ', filled with ' + x.file); else out.push('added the position ' + x.label); continue; }
                if (x.filled && !was.filled) out.push(x.label + ' was filled with ' + x.file);
                else if (!x.filled && was.filled) out.push(x.label + ' was emptied');
                else if (x.filled && was.filled && x.file !== was.file) out.push(x.label + ' changed from ' + was.file + ' to ' + x.file);
            }
            const gone = (n.positions || []).map((x) => x.key);
            for (const x of (p.positions || [])) if (gone.indexOf(x.key) < 0) out.push('removed the position ' + x.label);

            if (n.state !== p.state) out.push('status changed from ' + (p.state || 'none') + ' to ' + (n.state || 'none'));
            if (n.due !== p.due) out.push(p.due ? ('due date moved from ' + p.due + ' to ' + (n.due || 'none')) : ('due date set to ' + n.due));
            if (n.files !== p.files) {
                const dn = n.files - p.files;
                out.push((dn > 0 ? 'added ' : 'removed ') + Math.abs(dn) + (Math.abs(dn) === 1 ? ' file' : ' files'));
            }

            const ps = p.schedule, ns = n.schedule;
            if (ns && !ps) out.push('a schedule was built: ' + ns.stages + ' stages to ' + ns.to);
            else if (!ns && ps) out.push('the schedule was removed');
            else if (ns && ps) {
                if (ns.stages !== ps.stages) out.push('the schedule went from ' + ps.stages + ' to ' + ns.stages + ' stages');
                if (ns.stages_done !== ps.stages_done) out.push('stages finished went from ' + ps.stages_done + ' to ' + ns.stages_done);
                if (ns.to !== ps.to) out.push('the schedule now ends ' + ns.to + ' rather than ' + ps.to);
                if (ns.cost_total !== ps.cost_total) out.push('the cost went from ' + ps.cost_total + ' to ' + ns.cost_total + ' ' + ns.currency);
                const was = {};
                for (const x of (ps.now_running || [])) was[x.name] = x.done;
                for (const x of (ns.now_running || [])) {
                    if (was[x.name] != null && x.done !== was[x.name]) out.push(x.name + ' went from ' + was[x.name] + '% to ' + x.done + '% done');
                }
            }
            return out.slice(0, 12);
        };

        // ---- the plain sentence, with no model in it --------------------------------------
        //
        // What the screens show when the model cannot be reached, and the thing the model's own
        // sentence has to beat. It is assembled from the status object, so it is never wrong.
        // NOT A COUNT OF POSITIONS. This used to end with "0 of 5 positions filled", which says
        // nothing: the positions are listed in full a few lines further down the same page, each
        // one saying whether it is filled and with what, so a tally of them is a worse copy of
        // something already on screen. "0 of 5" is the emptiest form of it -- it takes a line at
        // the top of the page to report that nothing has happened.
        //
        // What does mean something is the most recent thing that actually happened, named: which
        // position was filled last, and with which file. That is a fact about the project rather
        // than a fact about the layout.
        const plain = (st) => {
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
            // The latest filled position, by the date it was filled. A position filled before
            // dates were recorded has none, so it sorts last rather than first: an unknown date
            // is not an old one.
            const done = (st.positions || []).filter((x) => x.filled);
            const latest = done.slice().sort((a, b) =>
                (Date.parse(b.filled_on) || 0) - (Date.parse(a.filled_on) || 0))[0];
            if (latest) {
                bits.push(latest.label.toLowerCase() + ': ' + (latest.file || 'a file')
                    + (latest.filled_on ? ', added ' + niceDay(latest.filled_on) : ''));
            }
            // AN EMPTY PROJECT GETS A SHORT TRUE SENTENCE rather than a tally of zeroes.
            if (!bits.length) return 'Nothing recorded yet beyond the name.';
            const line = bits.join('; ') + '.';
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
            const st = (n && n.status) || null;
            const line = plain(st || build(doc || {}, ''));
            return { line: line, byModel: false, model: '', built: (n && n.built) || '', status: st };
        };

        const banner = (doc, S, opts) => {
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

        return { build, changed, plain, ask, text, banner };
    })();
}
