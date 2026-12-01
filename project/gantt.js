function (opts) {

    // BUILD AND EDIT A PROJECT'S SCHEDULE, AS A GANTT CHART.
    //
    //   const plan = await exec('project/gantt.js', { plan: doc.plan, title: doc.name, hide: wrap });
    //   // -> the plan to keep on the project, or null if the person backed out
    //
    // The fundraising console has had this for a while: stages with durations and costs, drawn
    // on a calendar with milestones as diamonds. A project wants exactly that picture, so this
    // writes the SAME plan object the campaign carries and hands it to the SAME renderer
    // (fundraise/plan-view.js) to draw. There is one definition of what a plan is and one of how
    // a plan looks; a project built here can be attached to a campaign, and a campaign's plan
    // opens here, because neither has its own private shape.
    //
    // WHERE THIS DIFFERS FROM THE FUNDRAISING EDITOR, and why.
    //
    // That editor chains every stage onto the end of the one before it: a campaign is being
    // planned, so nothing has happened yet and "six weeks, then four weeks" is the whole truth.
    // A PROJECT IS PART-DONE. Screening really did start on the 12th, whatever the design stage
    // before it took, and a schedule that silently slides it because an earlier row was edited
    // is telling the person something untrue about their own programme.
    //
    // So a row here may PIN its start date. Left empty it follows the row above, which is the
    // quick way to lay out work that has not happened; filled in, it stays exactly where it is
    // put and the rows after it carry on from whichever end comes later. Both behaviours in one
    // column, and the column says which it is doing.
    //
    // Rows also carry how far along they are. A bar that is 60% filled says more about a
    // programme than a bar sitting on a date range, and nothing else on the project page
    // answers "is this on track".
    //
    // DRAWN AS A FIXED OVERLAY, like every other screen in this corner of the application. The
    // Angular widget layer renders UNDERNEATH these overlays, so a dialog opened from inside one
    // is invisible and its buttons look dead. Learned three times; not again here.

    return new Promise(async (resolve) => {
        const O = opts || {};
        const S = await exec('baja/ui/console-shell.js');
        const PV = await exec('fundraise/plan-view.js');
        const esc = S.esc;
        const user = ('' + ((typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const ID = 'baja-project-gantt';
        const hide = O.hide || null;
        const prevDisp = hide ? hide.style.display : '';
        let done = false;

        const finish = (v) => {
            if (done) return;
            done = true;
            try { const el = document.getElementById(ID); if (el && el.parentNode) el.parentNode.removeChild(el); } catch (e) { }
            try { if (hide) hide.style.display = prevDisp; } catch (e) { }
            resolve(v || null);
        };
        if (hide) hide.style.display = 'none';

        // ---- the numbers ----------------------------------------------------------------
        const WEEK = 7 * 86400000;
        const PARTS = ['Design', 'Synthesis', 'Screening', 'Analysis', 'Regulatory', 'Other'];
        const CUR = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY'];
        const MAX_ROWS = 40;

        const numOf = (v) => {
            if (typeof v === 'number') return isFinite(v) ? v : 0;
            let t = ('' + (v == null ? '' : v)).trim().replace(/[^0-9.kKmM-]/g, '');
            let mult = 1;
            if (/[kK]$/.test(t)) { mult = 1e3; t = t.slice(0, -1); }
            else if (/[mM]$/.test(t)) { mult = 1e6; t = t.slice(0, -1); }
            const n = parseFloat(t);
            return isFinite(n) ? n * mult : 0;
        };
        // Read back the same way it was written: in UTC. Reading a midday-UTC instant as a
        // local date would move the day for anyone far enough east or west, so a date typed
        // into a box and then redrawn into the same box would disagree with itself.
        const ymd = (d) => {
            try { const x = new Date(d); return isNaN(+x) ? '' : x.toISOString().slice(0, 10); }
            catch (e) { return ''; }
        };
        // A STAGE STARTS ON A DAY, NOT AT A MOMENT, but a plan has to carry dates as instants
        // because that is what the shared renderer parses. Midday UTC is the reading that
        // survives the round trip: the stored string's own date is the date that was typed, so
        // a plan is the same schedule wherever it is opened and wherever it was built. Midnight
        // is the trap -- parsed as midnight UTC every date lands on the day before throughout
        // the Americas, which reads as a typo and so never gets reported.
        const atNoon = (s) => {
            const t = Date.parse(('' + (s || '')).trim() + 'T12:00:00Z');
            return isFinite(t) ? t : NaN;
        };
        const thisMonday = () => {
            const d = new Date();
            d.setUTCHours(12, 0, 0, 0);
            d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
            return ymd(d);
        };
        const clampPct = (v) => Math.max(0, Math.min(100, Math.round(numOf(v))));

        const newRow = (over) => Object.assign({
            name: '', part: 'Design', start: '', weeks: 4, cost: 0, done: 0
        }, over || {});

        // The stages a discovery programme actually goes through, in order, so a blank schedule
        // is one press away from being a real one. Durations are a starting point to be argued
        // with, not a claim about anybody's timelines.
        const TEMPLATE = [
            ['Design', 'Design', 3], ['Synthesis', 'Synthesis', 6], ['Primary screen', 'Screening', 4],
            ['Dose-response', 'Screening', 3], ['Analysis', 'Analysis', 3]
        ];

        // ---- the plan this screen opened with --------------------------------------------
        //
        // A plan arriving from the fundraising console has phases with real dates and no rows of
        // its own, so it is read back off the dates. Every row from that direction is pinned: the
        // dates in it are what somebody agreed to, and inferring "this one followed that one"
        // would let the next edit move it.
        const modelFrom = (p) => {
            const base = { name: ('' + (O.title || '')).trim(), currency: 'USD', start: thisMonday(), rows: [], milestones: [] };
            if (!p || typeof p !== 'object') return base;
            const m = p.model;
            if (m && Array.isArray(m.rows)) {
                return {
                    name: '' + (m.name || p.name || base.name),
                    currency: CUR.indexOf('' + (m.currency || '')) >= 0 ? m.currency : (p.currency || 'USD'),
                    start: ymd(atNoon(m.start)) || base.start,
                    rows: m.rows.slice(0, MAX_ROWS).map((r) => newRow({
                        name: '' + (r.name || ''),
                        part: PARTS.indexOf(r.part) >= 0 ? r.part : 'Other',
                        start: ymd(atNoon(r.start)) || '',
                        weeks: Math.max(0, numOf(r.weeks)),
                        cost: Math.max(0, numOf(r.cost)),
                        done: clampPct(r.done)
                    })),
                    milestones: (Array.isArray(m.milestones) ? m.milestones : []).slice(0, 16)
                        .map((x) => ({ name: '' + (x.name || ''), at: ymd(atNoon(x.at)) }))
                };
            }
            const ph = (Array.isArray(p.phases) ? p.phases : [])
                .map((x) => ({ x: x, s: Date.parse(x && x.start), e: Date.parse(x && x.end) }))
                .filter((q) => isFinite(q.s) && isFinite(q.e))
                .sort((a, b) => a.s - b.s);
            if (!ph.length) return base;
            return {
                name: '' + (p.name || base.name),
                currency: CUR.indexOf('' + (p.currency || '')) >= 0 ? p.currency : 'USD',
                start: ymd(ph[0].s),
                rows: ph.slice(0, MAX_ROWS).map((q) => newRow({
                    name: '' + (q.x.name || ''),
                    part: PARTS.indexOf(q.x.group) >= 0 ? q.x.group : 'Other',
                    start: ymd(q.s),
                    weeks: Math.max(0, Math.round((q.e - q.s) / WEEK)),
                    cost: Math.max(0, numOf(q.x.cost)),
                    done: clampPct(q.x.done)
                })),
                milestones: (Array.isArray(p.milestones) ? p.milestones : []).slice(0, 16)
                    .map((x) => ({ name: '' + (x.name || ''), at: ymd(Date.parse(x && x.at)) }))
                    .filter((x) => x.name && x.at)
            };
        };

        // THE ROWS -> THE PLAN. One pass, in the order the rows are listed.
        //
        // An unpinned row starts where the work so far ended; a pinned one starts on its date and
        // the cursor jumps to whichever end is later, so a row pinned early does not drag the
        // rows after it backwards on top of work that is already finished.
        const toPlan = (m) => {
            const phases = [];
            let cursor = atNoon(m.start);
            if (!isFinite(cursor)) cursor = atNoon(thisMonday());
            let first = null, last = null;
            for (const r of m.rows) {
                const nm = ('' + r.name).trim();
                const wks = Math.max(0, numOf(r.weeks));
                if (!nm || !(wks > 0)) continue;
                const pinned = atNoon(r.start);
                const st = isFinite(pinned) ? pinned : cursor;
                const en = st + wks * WEEK;
                phases.push({
                    name: nm, group: r.part,
                    start: new Date(st).toISOString(), end: new Date(en).toISOString(),
                    cost: Math.max(0, numOf(r.cost)), done: clampPct(r.done)
                });
                first = (first == null) ? st : Math.min(first, st);
                last = (last == null) ? en : Math.max(last, en);
                cursor = Math.max(cursor, en);
            }
            const milestones = m.milestones
                .map((x) => ({ name: ('' + x.name).trim(), at: atNoon(x.at) }))
                .filter((x) => x.name && isFinite(x.at))
                .map((x) => ({ name: x.name, at: new Date(x.at).toISOString() }));
            const sums = {};
            for (const p of phases) sums[p.group] = (sums[p.group] || 0) + (p.cost || 0);
            const groups = PARTS.filter((p) => sums[p] > 0).map((p) => ({ name: p, cost: Math.round(sums[p]) }));
            const total = groups.reduce((s, g) => s + g.cost, 0);
            return {
                kind: 'program-plan', v: 1,
                name: ('' + (m.name || '')).trim().slice(0, 140),
                currency: m.currency || 'USD',
                start: first != null ? new Date(first).toISOString() : '',
                end: last != null ? new Date(last).toISOString() : '',
                total: Math.round(total), phases: phases, milestones: milestones, groups: groups,
                built: new Date().toISOString(), source: 'project',
                // The rows as they were typed, so reopening this screen shows the schedule that
                // was built rather than one inferred back out of its own output -- which is what
                // loses the distinction between a pinned date and a followed one.
                model: {
                    v: 2, name: m.name, currency: m.currency, start: m.start,
                    rows: m.rows.map((r) => ({
                        name: r.name, part: r.part, start: r.start,
                        weeks: numOf(r.weeks), cost: numOf(r.cost), done: clampPct(r.done)
                    })),
                    milestones: m.milestones.map((x) => ({ name: x.name, at: x.at }))
                }
            };
        };

        const model = modelFrom(O.plan);

        // ---- the screen -------------------------------------------------------------------
        const A = (id, label, kind) => S.btn(id, label, kind);
        const wrap = S.frame({
            id: ID,
            title: 'Schedule',
            blurb: 'What this project does, in what order, for how long and at what cost.',
            user: user,
            menu: [{ key: 'back', label: 'Back' }],
            // SAVE IS ON THIS SCREEN, not two screens away.
            //
            // It used to offer only "Use this schedule", which handed the plan back to the
            // project console and left it unsaved there -- so the work was done, the chart was
            // right, and nothing on this screen said that closing the tab would lose all of it.
            // The second press was in another place and invisible from here.
            //
            // When the caller can save (it owns the document; this screen does not), Save writes
            // the project and stays put, because a schedule is edited in several passes. Done is
            // the way back once it is written.
            actions: A('g-cancel', 'Cancel')
                + (O.save ? A('g-done', 'Done') : '')
                + A('g-save', O.save ? 'Save' : 'Use this schedule', 'go')
        });
        document.body.appendChild(wrap);
        for (const ev of ['keydown', 'keyup', 'paste', 'cut', 'copy', 'input']) {
            wrap.addEventListener(ev, (e) => { try { e.stopPropagation(); } catch (e2) { } });
        }
        const body = wrap.querySelector('.cs-body');
        const $ = (id) => wrap.querySelector('#' + id);
        const alarm = (msg, bad) => {
            const a = $(ID + '-alarm');
            if (!a) return;
            if (!msg) { a.style.display = 'none'; a.textContent = ''; return; }
            a.style.display = 'block';
            a.style.color = bad ? S.C.bad : '';
            a.textContent = '' + msg;
        };
        S.wireMenu(wrap, ID, (k) => { if (k === 'back') leave(); });
        wrap.addEventListener('keydown', (e) => { if (e && e.key === 'Escape') leave(); });

        const SMALL = 'box-sizing:border-box;background:' + S.C.field + ';color:' + S.C.fieldInk
            + ';border:1px solid rgba(159,195,214,0.28);border-radius:7px;padding:7px 8px;'
            + 'font:13px system-ui;width:100%;';

        // SIX COLUMNS ON A DESKTOP, A STACK OF NAMED FIELDS ON A PHONE.
        //
        // The columns need about 740px between them, so on a phone the row ran off the right
        // edge and took % done and the three buttons with it: a stage could be typed but not
        // moved or removed, and nothing said why. Narrowing them was not the answer -- a date
        // field has a minimum of its own, and six fields at 60px is a row nobody can read.
        //
        // So the row is a grid that the shell stylesheet turns into a block below 760px, and
        // each field carries a label (S.cell) that is hidden while the column heading above is
        // doing that job. The heading row goes with the columns. One markup, two layouts, and
        // nothing here measures the window: a phone turned on its side is a wide screen again
        // the moment it is turned, which a width read once at draw time would miss.
        const COLS = 'grid-template-columns:minmax(120px,1fr) 118px 132px 64px 96px 64px auto;';

        const rowHtml = (r, i) => '<div class="g-row cs-cols" data-i="' + i + '" style="display:grid;'
            + COLS + 'gap:7px;'
            + 'align-items:center;padding:8px;margin-top:7px;border-radius:9px;'
            + 'background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.10);">'
            + S.cell('Stage', '<input class="g-name" data-i="' + i + '" value="' + esc(r.name)
                + '" placeholder="what happens" style="' + SMALL + '">')
            + S.cell('Part', '<select class="g-part" data-i="' + i + '" style="' + SMALL + '">'
                + PARTS.map((p) => '<option' + (p === r.part ? ' selected' : '') + '>' + esc(p) + '</option>').join('')
                + '</select>')
            + S.cell('Starts', '<input class="g-start" data-i="' + i + '" type="date" value="'
                + esc(r.start) + '" style="' + SMALL + '">')
            + S.cell('Weeks', '<input class="g-weeks" data-i="' + i + '" inputmode="decimal" value="'
                + esc(r.weeks) + '" style="' + SMALL + 'text-align:right;">')
            + S.cell('Cost', '<input class="g-cost" data-i="' + i + '" inputmode="decimal" value="'
                + esc(r.cost || '') + '" placeholder="0" style="' + SMALL + 'text-align:right;">')
            + S.cell('% done', '<input class="g-done" data-i="' + i + '" inputmode="numeric" value="'
                + esc(r.done || 0) + '" style="' + SMALL + 'text-align:right;">')
            + '<div class="cs-rowacts" style="display:flex;gap:4px;">'
            + '<button type="button" class="g-up" data-i="' + i + '" title="Move up" style="' + SMALL
            + 'width:auto;cursor:pointer;padding:6px 9px;">↑</button>'
            + '<button type="button" class="g-dn" data-i="' + i + '" title="Move down" style="' + SMALL
            + 'width:auto;cursor:pointer;padding:6px 9px;">↓</button>'
            + '<button type="button" class="g-rm" data-i="' + i + '" title="Remove this stage" style="' + SMALL
            + 'width:auto;cursor:pointer;padding:6px 9px;color:' + S.C.bad + ';">✕</button>'
            + '</div></div>';

        const head = '<div class="cs-cols-head" style="display:grid;' + COLS
            + 'gap:7px;margin-top:14px;padding:0 8px;font:600 10.5px system-ui;letter-spacing:.07em;'
            + 'text-transform:uppercase;color:#5f8599;">'
            + '<div>Stage</div><div>Part</div><div>Starts</div><div style="text-align:right;">Weeks</div>'
            + '<div style="text-align:right;">Cost</div><div style="text-align:right;">% done</div>'
            + '<div style="width:112px;"></div></div>';

        const mileHtml = (x, i) => '<div class="cs-cols" style="display:grid;'
            + 'grid-template-columns:1fr 132px auto;gap:7px;'
            + 'align-items:center;padding:8px;margin-top:7px;border-radius:9px;'
            + 'background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.10);">'
            + S.cell('Milestone', '<input class="g-mname" data-i="' + i + '" value="' + esc(x.name)
                + '" placeholder="what was reached" style="' + SMALL + '">')
            + S.cell('Date', '<input class="g-mat" data-i="' + i + '" type="date" value="'
                + esc(x.at) + '" style="' + SMALL + '">')
            + '<div class="cs-rowacts" style="display:flex;">'
            + '<button type="button" class="g-mrm" data-i="' + i + '" title="Remove" style="' + SMALL
            + 'width:auto;cursor:pointer;padding:6px 9px;color:' + S.C.bad + ';">✕</button>'
            + '</div></div>';

        const draw = () => {
            body.innerHTML = '<div style="flex:1 1 620px;max-width:1100px;">'

                + S.sec('The schedule', { first: true })
                + '<div class="cs-stack" style="display:flex;gap:12px;flex-wrap:wrap;margin-top:12px;">'
                + '<label style="flex:1 1 220px;"><span style="' + S.lbl + '">Name</span>'
                + '<input id="g-name" value="' + esc(model.name) + '" placeholder="what this schedule is for" style="' + S.inp + '"></label>'
                + '<label style="flex:0 0 150px;"><span style="' + S.lbl + '">Starts</span>'
                + '<input id="g-start" type="date" value="' + esc(model.start) + '" style="' + S.inp + '"></label>'
                + '<label style="flex:0 0 110px;"><span style="' + S.lbl + '">Currency</span>'
                + '<select id="g-cur" style="' + S.inp + '">'
                + CUR.map((c) => '<option' + (c === model.currency ? ' selected' : '') + '>' + c + '</option>').join('')
                + '</select></label>'
                + '</div>'

                + S.sec('Stages', {
                    sub: 'Leave <b>Starts</b> empty and a stage follows the one above it, which is the '
                        + 'quick way to lay out work that has not happened. Fill it in and the stage stays '
                        + 'on that date whatever is edited above it, which is what work that already '
                        + 'happened needs.'
                })
                + head
                + '<div id="g-rows">'
                + (model.rows.length ? model.rows.map(rowHtml).join('')
                    : '<div style="margin-top:10px;padding:14px;border-radius:10px;border:1px dashed '
                    + 'rgba(159,195,214,0.3);font:13px/1.6 system-ui;color:' + S.C.dim + ';">'
                    + 'No stages yet. Add them one at a time, or start from the usual sequence and '
                    + 'change what is wrong.</div>')
                + '</div>'
                + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">'
                + A('g-add', 'Add a stage') + A('g-tmpl', 'Start from the usual sequence')
                + '</div>'

                + S.sec('Milestones', {
                    sub: 'A date something was reached, drawn as a diamond on the chart. Typed, not '
                        + 'worked out: a programme’s milestones are the ones somebody committed to.'
                })
                + '<div id="g-miles">'
                + (model.milestones.length ? model.milestones.map(mileHtml).join('')
                    : '<div style="margin-top:10px;font:13px system-ui;color:' + S.C.quiet + ';">None.</div>')
                + '</div>'
                + '<div style="margin-top:12px;">' + A('g-madd', 'Add a milestone') + '</div>'

                + S.sec('The chart')
                + '<div style="margin-top:6px;font:12.5px system-ui;color:' + S.C.quiet + ';" id="g-sum"></div>'
                + '<div id="g-chart" style="margin-top:14px;"></div>'

                + '</div>';
            wire();
            redraw();
        };

        // THE CHART IS REDRAWN ON EVERY KEYSTROKE; THE ROWS ARE NOT. Re-rendering the inputs
        // while somebody is typing in one of them takes the caret with it, so the rows are
        // rebuilt only when their number or order changes, and typing only touches the picture.
        const redraw = () => {
            const plan = toPlan(model);
            const el = $('g-chart');
            const cleaned = PV.clean(plan);
            if (!cleaned) {
                el.innerHTML = '<div style="padding:16px;border-radius:10px;border:1px dashed '
                    + 'rgba(159,195,214,0.3);font:13px/1.6 system-ui;color:' + S.C.dim + ';max-width:62ch;">'
                    + 'Nothing to draw yet. A stage needs a name and a number of weeks before it '
                    + 'can go on the chart.</div>';
            } else {
                // noHead: the name is in the box above, and twice is once too many.
                el.innerHTML = PV.html(cleaned, { noHead: true });
            }
            const n = plan.phases.length;
            $('g-sum').textContent = n
                ? (n + (n === 1 ? ' stage' : ' stages')
                    + (plan.total > 0 ? ' · ' + PV.money(plan.total, plan.currency) : '')
                    + (plan.milestones.length ? ' · ' + plan.milestones.length
                        + (plan.milestones.length === 1 ? ' milestone' : ' milestones') : ''))
                : '';
        };

        const wire = () => {
            $('g-name').oninput = () => { model.name = $('g-name').value; redraw(); };
            $('g-start').onchange = () => { model.start = $('g-start').value; redraw(); };
            $('g-cur').onchange = () => { model.currency = $('g-cur').value; redraw(); };

            const bind = (cls, set) => {
                for (const el of wrap.querySelectorAll('.' + cls)) {
                    const i = +el.getAttribute('data-i');
                    const h = () => { const r = model.rows[i]; if (r) { set(r, el.value); redraw(); } };
                    el.oninput = h; el.onchange = h;
                }
            };
            bind('g-name', (r, v) => { r.name = v; });
            bind('g-part', (r, v) => { r.part = PARTS.indexOf(v) >= 0 ? v : 'Other'; });
            bind('g-start', (r, v) => { r.start = ('' + v).trim(); });
            bind('g-weeks', (r, v) => { r.weeks = Math.max(0, numOf(v)); });
            bind('g-cost', (r, v) => { r.cost = Math.max(0, numOf(v)); });
            bind('g-done', (r, v) => { r.done = clampPct(v); });

            for (const el of wrap.querySelectorAll('.g-up')) {
                el.onclick = () => {
                    const i = +el.getAttribute('data-i');
                    if (i <= 0) return;
                    const t = model.rows[i]; model.rows[i] = model.rows[i - 1]; model.rows[i - 1] = t;
                    draw();
                };
            }
            for (const el of wrap.querySelectorAll('.g-dn')) {
                el.onclick = () => {
                    const i = +el.getAttribute('data-i');
                    if (i >= model.rows.length - 1) return;
                    const t = model.rows[i]; model.rows[i] = model.rows[i + 1]; model.rows[i + 1] = t;
                    draw();
                };
            }
            // Removing a stage is not asked about: nothing outside this screen has changed until
            // the schedule is used, and Cancel throws the lot away.
            for (const el of wrap.querySelectorAll('.g-rm')) {
                el.onclick = () => { model.rows.splice(+el.getAttribute('data-i'), 1); draw(); };
            }

            for (const el of wrap.querySelectorAll('.g-mname')) {
                el.oninput = () => {
                    const x = model.milestones[+el.getAttribute('data-i')];
                    if (x) { x.name = el.value; redraw(); }
                };
            }
            for (const el of wrap.querySelectorAll('.g-mat')) {
                el.onchange = () => {
                    const x = model.milestones[+el.getAttribute('data-i')];
                    if (x) { x.at = el.value; redraw(); }
                };
            }
            for (const el of wrap.querySelectorAll('.g-mrm')) {
                el.onclick = () => { model.milestones.splice(+el.getAttribute('data-i'), 1); draw(); };
            }

            $('g-add').onclick = () => {
                if (model.rows.length >= MAX_ROWS) return;
                model.rows.push(newRow());
                draw();
                // Straight into the new row's name: pressing Add and then having to find where
                // the row went is two actions for one intention.
                try {
                    const all = wrap.querySelectorAll('.g-name');
                    const last = all[all.length - 1];
                    if (last && last.focus) last.focus();
                } catch (e) { }
            };
            $('g-tmpl').onclick = () => {
                for (const t of TEMPLATE) {
                    if (model.rows.length >= MAX_ROWS) break;
                    model.rows.push(newRow({ name: t[0], part: t[1], weeks: t[2] }));
                }
                draw();
            };
            $('g-madd').onclick = () => {
                if (model.milestones.length >= 16) return;
                model.milestones.push({ name: '', at: '' });
                draw();
            };
        };

        // Has anything been typed since the last save? Compared as the plan rather than as the
        // rows, because that is what gets written: moving a row and moving it back is not a
        // change, and a schedule that nags about one it does not have teaches people to ignore
        // the warning.
        const planText = () => { try { return JSON.stringify(toPlan(model).model); } catch (e) { return ''; } };
        let savedText = planText();
        const unsaved = () => !!O.save && planText() !== savedText;

        let leaveArmed = false;
        const leave = () => {
            if (unsaved() && !leaveArmed) {
                leaveArmed = true;
                alarm('There are unsaved changes to the schedule. Press again to leave without '
                    + 'saving, or press Save first.', true);
                try { $('g-cancel').textContent = 'Leave without saving'; } catch (e) { }
                return;
            }
            finish(null);
        };
        $('g-cancel').onclick = leave;

        const emptyPlan = (plan) => !plan.phases.length && !plan.milestones.length;

        const doSave = async () => {
            const plan = toPlan(model);
            // An empty schedule written over a real one would read as the chart having been
            // lost, so it is refused rather than written. Remove the schedule from the project
            // page to get rid of one deliberately.
            if (emptyPlan(plan)) {
                alarm('Nothing to save yet: a stage needs a name and a number of weeks.', true);
                return false;
            }
            const b = $('g-save');
            if (b) { b.disabled = true; b.textContent = 'Saving...'; }
            try {
                await O.save(plan);
                savedText = planText();
                leaveArmed = false;
                try { $('g-cancel').textContent = 'Cancel'; } catch (e) { }
                alarm('');
                if (b) {
                    b.textContent = 'Saved';
                    setTimeout(() => { try { b.textContent = 'Save'; } catch (e) { } }, 1400);
                }
                return true;
            } catch (e) {
                alarm('Not saved: ' + (e && e.message ? e.message : e), true);
                if (b) b.textContent = 'Save';
                return false;
            } finally {
                if (b) b.disabled = false;
            }
        };

        $('g-save').onclick = async () => {
            if (O.save) { await doSave(); return; }
            // No saver: this screen can only hand the plan back, which is what it always did.
            const plan = toPlan(model);
            if (emptyPlan(plan)) { finish(null); return; }
            finish(plan);
        };

        const gd = $('g-done');
        if (gd) gd.onclick = async () => {
            // Done means finished, so it saves what is unsaved rather than asking somebody who
            // has already pressed a button called Done to press another one.
            if (unsaved()) { if (!(await doSave())) return; }
            finish(null);
        };

        draw();
    });
}
