function () {

    // THE NAMED POSITIONS A PROJECT FILLS.
    //
    //   const SL = await exec('project/slots.js');
    //   SL.SLOTS      the positions, in the order a programme actually goes through them
    //   SL.pathOf(doc, key)    which file fills one, or ''
    //   SL.set(doc, key, path) fill it; also adds the file to doc.files with the role on it
    //   SL.clear(doc, key)     empty it, leaving the file in doc.files
    //
    // WHY POSITIONS AND NOT A DROPDOWN. A project had one special file (the primary design)
    // and everything else was a flat list with a free-text role beside it. But the questions
    // somebody asks of a programme are specific and always the same ones: what was ORDERED,
    // which screen was the real one, where is the dose-response, where is the raw data. A list
    // of nine files with roles typed next to them does not answer those; nine files in named
    // positions do, and an empty position is itself an answer -- it says the thing has not been
    // done yet, which a missing row cannot.
    //
    // THE ORDER IS THE ORDER THE WORK HAPPENS IN: a design, the compounds made from it, the
    // screen they went into, the dose-response that came out, the raw data underneath it. A
    // project page read top to bottom then reads as the history of the programme.
    //
    // A SLOT POINTS AT A FILE IN doc.files; it does not hold a second copy of it. There is one
    // list of what a project is made of, and the slots say which of those files answer which
    // question. Clearing a slot leaves the file in the project, because "this is no longer the
    // primary screen" is not "this file has nothing to do with the project".
    //
    // `match` is what the chooser searches for. It is deliberately loose: an order comes back
    // as a CSV from this application but somebody else's arrives as a spreadsheet, and a chooser
    // that refuses to show a file somebody is looking at is worse than one that shows a few too
    // many.
    return (async () => {
        const ANY = /\.[A-Za-z0-9]+$/;
        // WHAT A RESULT ARRIVES AS. An order, a screen, a dose-response and the raw data
        // underneath them are all tables, and this application exports them as CSV. Other people
        // send spreadsheets. .tsv and .xls are the same two formats under different extensions,
        // so they are in: a chooser that refuses the file somebody is looking straight at is the
        // failure this whole screen was built to avoid, and it has happened twice already.
        const TABLE = /\.(csv|tsv|xlsx|xls)$/i;
        const DESIGN = /\.(baja|design)$/i;

        // WHAT THE SYSTEM FILE PICKER SHOULD OFFER, READ OFF THE SAME PATTERN THAT SEARCHES THE
        // ACCOUNT. The upload control beside the list had a fixed list of text extensions, so the
        // Report position -- which searches the account for PDFs -- opened a picker that would
        // not show a PDF, and anything that did get through was refused for being binary.
        //
        // Derived rather than written out beside each entry: two lists of extensions per position
        // is two lists to forget, and the one that gets forgotten is the one nobody looks at. Add
        // .xlsm to TABLE and the picker offers it the same day.
        //
        // Every pattern in this file is one of two shapes -- \.(a|b|c)$ or \.[A-Za-z0-9]+$ --
        // and anything else falls back to offering everything, which is what ANY means and is
        // never worse than offering nothing.
        const accepts = (match) => {
            const src = '' + ((match && match.source) || '');
            // \.(a|b|c)$ for a position that takes several, \.pdf$ for one that takes one.
            const m = /^\\\.\(([A-Za-z0-9|]+)\)\$$/.exec(src)
                || /^\\\.([A-Za-z0-9]+)\$$/.exec(src);
            if (!m) return { accept: '', wants: '' };
            const exts = m[1].split('|').filter(Boolean);
            if (!exts.length) return { accept: '', wants: '' };
            const list = exts.map((e) => '.' + e.toLowerCase());
            // Said the way somebody would say it, for the line shown when the wrong kind of file
            // is chosen: "a .pdf file", "a .baja or .design file".
            const words = list.length === 1 ? list[0]
                : list.slice(0, -1).join(', ') + ' or ' + list[list.length - 1];
            return { accept: list.join(','), wants: 'a ' + words + ' file' };
        };

        const SLOTS = [
            {
                key: 'primary', label: 'Primary design',
                note: 'The design this project IS, as opposed to the files that support it.',
                match: DESIGN, verb: 'Add Design',
                empty: 'No .baja or .design files were found in your folders. Save a design in the '
                    + 'editor first and it will appear here.'
            },
            {
                key: 'compounds', label: 'Compounds ordered',
                note: 'What was actually sent to be made: the IDT or SynOligo order that went out.',
                match: TABLE, verb: 'Add the order',
                empty: 'No order files were found. The compound export writes a CSV; add it here '
                    + 'once it has been saved to your folders.'
            },
            {
                key: 'screen', label: 'Primary screen',
                note: 'The screen these compounds went into, and the one its conclusions rest on.',
                match: TABLE, verb: 'Add the screen',
                empty: 'No spreadsheets or CSV files were found in your folders.'
            },
            {
                key: 'dose', label: 'Dose-response',
                note: 'The curves: what each compound did across the dose range.',
                match: TABLE, verb: 'Add dose-response',
                empty: 'No spreadsheets or CSV files were found in your folders.'
            },
            {
                key: 'raw', label: 'Raw results',
                note: 'The data underneath the curves, so a number on this page can be traced back.',
                match: TABLE, verb: 'Add raw results',
                empty: 'No spreadsheets or CSV files were found in your folders.'
            }
        ];

        const byKey = {};
        for (const s of SLOTS) byKey[s.key] = s;

        // POSITIONS OF THE PROJECT'S OWN, past the five every programme has.
        //
        // The five above are the questions asked of every programme, which is why they are built
        // in and why an empty one still appears. But a project has steps nobody else's has -- a
        // tox run, an ethics approval, a collaborator's assay -- and a list that cannot hold them
        // sends them to the free-text note on a file row, where nothing reads them.
        //
        // A custom position is the same thing as a built-in one in every respect except that the
        // project carries its label and can delete it. It takes ANY file, because the project
        // knows what kind of file answers its own question and this module does not.
        const CUSTOM_MAX = 12;
        const slug = (s) => ('' + (s || '')).toLowerCase().replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '').slice(0, 32);

        const custom = (doc) => (doc && Array.isArray(doc.extraSlots) ? doc.extraSlots : [])
            .filter((x) => x && x.key && x.label)
            .slice(0, CUSTOM_MAX)
            .map((x) => ({
                key: '' + x.key, label: '' + x.label, custom: true,
                added: '' + (x.added || ''),
                note: ('' + (x.note || '')).trim() || 'Added to this project.',
                match: ANY, verb: 'Add a file',
                empty: 'No files were found in your folders.'
            }));

        // THE WHOLE LIST, built-in first and in their order. Every screen asks for this rather
        // than for SLOTS, so a position added in the console appears on the dashboard without
        // either of them knowing how the other builds its rows.
        // THINGS A PROJECT CARRIES THAT ANSWER NO POSITION, and what they arrive as. A second
        // design, a report, a protocol. They are labels rather than positions: nothing reads
        // them, and a file can carry one without the project claiming it is the screen or the
        // order. Each still names its own file type, because the point of asking what a file is
        // for is to then show the files that could be it.
        //
        // "Data" used to be here and is gone: every table in a programme is already one of the
        // positions -- the order, the screen, the dose-response, the raw results -- so it named
        // nothing the others did not, and a file filed under it was a file nobody could find
        // from the question they were asking.
        const KINDS = [
            {
                key: 'k-design', label: 'Design', kind: true, match: DESIGN, verb: 'Add the design',
                note: 'A design this project is made of that is not the one it IS.',
                empty: 'No .baja or .design files were found in your folders.'
            },
            {
                key: 'k-report', label: 'Report', kind: true, match: /\.pdf$/i, verb: 'Add the report',
                note: 'A written account: a report, a summary, a submission.',
                empty: 'No PDFs were found in your folders.'
            },
            {
                key: 'k-other', label: 'Other', kind: true, match: ANY, verb: 'Add the file',
                note: 'Anything else the project is made of.',
                empty: 'No files were found in your folders.'
            }
        ];

        const all = (doc) => SLOTS.concat(custom(doc));

        // EVERYTHING SOMEBODY CAN ADD, in one list: the positions, then the plain labels. One
        // question -- what is this file for -- so one list, and a dropdown built from it offers
        // exactly what the chooser can then search for.
        const adding = (doc) => all(doc).concat(KINDS);
        const forLabel = (doc, label) => adding(doc).filter((x) => x.label === label)[0] || null;
        const find = (doc, key) => all(doc).filter((s) => s.key === key)[0] || null;

        const addSlot = (doc, label, note) => {
            if (!doc) return null;
            const lab = ('' + (label || '')).trim().slice(0, 60);
            if (!lab) return null;
            if (!Array.isArray(doc.extraSlots)) doc.extraSlots = [];
            if (doc.extraSlots.length >= CUSTOM_MAX) return null;
            // A key is the label slugged, with a number after it when that is taken and a
            // timestamp when the label has no letters in it at all. Two positions sharing a key
            // would share a filled file, so each one gets its own whatever it is called.
            const taken = {};
            for (const s of all(doc)) taken[s.key] = true;
            let base = 'x-' + (slug(lab) || ('' + Date.now()).slice(-6));
            let key = base, n = 2;
            while (taken[key]) key = base + '-' + (n++);
            const row = {
                key: key, label: lab, note: ('' + (note || '')).trim().slice(0, 300),
                // WHEN IT WAS ADDED. A project file records nothing about its own history, so a
                // position that does not write this down cannot say later when it appeared.
                added: new Date().toISOString()
            };
            doc.extraSlots.push(row);
            return row;
        };

        // Removing a position leaves whatever file was in it in doc.files: the position is gone,
        // the file is still part of the project.
        const removeSlot = (doc, key) => {
            if (!doc || !Array.isArray(doc.extraSlots)) return;
            if (byKey[key]) return;              // a built-in position is not the project's to delete
            put(doc, key, '');
            if (doc.slotDates) delete doc.slotDates[key];
            doc.extraSlots = doc.extraSlots.filter((x) => x && x.key !== key);
        };

        // WHEN A POSITION WAS FILLED, written at the moment of filling. A file system records
        // when a FILE last changed, which is a different fact: a design saved this morning may
        // have been the primary design since August, and the project page should say August.
        const dateOf = (doc, key) => '' + (((doc && doc.slotDates) || {})[key] || '');

        // THE PRIMARY DESIGN KEEPS ITS OWN FIELD. doc.primary was written before slots existed
        // and is read by the projects list, the dashboard and the console; moving it under
        // doc.slots would have made every project saved so far look as though it had none.
        const pathOf = (doc, key) => {
            if (!doc) return '';
            if (key === 'primary') return '' + (doc.primary || '');
            return '' + (((doc.slots || {})[key]) || '');
        };

        const put = (doc, key, p) => {
            if (!doc) return;
            if (key === 'primary') { doc.primary = '' + (p || ''); return; }
            if (!doc.slots) doc.slots = {};
            if (p) doc.slots[key] = '' + p;
            else delete doc.slots[key];
        };

        const set = (doc, key, p, name) => {
            if (!doc || !p) return;
            if (!doc.files) doc.files = [];
            const slot = find(doc, key);
            // ONE LIST OF WHAT THE PROJECT IS MADE OF. A file put in a slot is part of the
            // project whether or not it was added to the list first, so it joins the list here
            // rather than existing only as a slot that the file section knows nothing about.
            let row = doc.files.filter((f) => f.path === p)[0];
            if (!row) {
                row = {
                    path: '' + p,
                    name: ('' + (name || '')).trim() || (('' + p).split('/').pop() || 'file'),
                    role: (slot && slot.label) || '', kind: '', note: '',
                    added: new Date().toISOString().slice(0, 10)
                };
                doc.files.push(row);
            }
            if (slot) row.role = slot.label;
            // A file answers one of these questions, not several: the same design as both the
            // primary design and the primary screen is a statement nobody means to make.
            for (const s of all(doc)) {
                if (s.key !== key && pathOf(doc, s.key) === p) {
                    put(doc, s.key, '');
                    if (doc.slotDates) delete doc.slotDates[s.key];
                }
            }
            put(doc, key, p);
            if (!doc.slotDates) doc.slotDates = {};
            doc.slotDates[key] = new Date().toISOString();
        };

        const clear = (doc, key) => {
            const p = pathOf(doc, key);
            put(doc, key, '');
            if (doc && doc.slotDates) delete doc.slotDates[key];
            // The file stays in doc.files on purpose, with its role blanked: emptying a position
            // says the file is no longer the answer to that question, not that it has nothing to
            // do with the project.
            if (p && doc && doc.files) {
                const row = doc.files.filter((f) => f.path === p)[0];
                const slot = find(doc, key);
                if (row && slot && row.role === slot.label) row.role = '';
            }
        };

        const filled = (doc) => all(doc).filter((s) => !!pathOf(doc, s.key)).length;
        const count = (doc) => all(doc).length;

        return {
            SLOTS, KINDS, byKey, ANY, TABLE, DESIGN, CUSTOM_MAX,
            all, adding, forLabel, find, custom, addSlot, removeSlot, dateOf,
            pathOf, set, clear, filled, count, accepts
        };
    })();
}
