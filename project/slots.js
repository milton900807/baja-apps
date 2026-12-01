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

        const SLOTS = [
            {
                key: 'primary', label: 'Primary design',
                note: 'The design this project IS, as opposed to the files that support it.',
                match: /\.(baja|design)$/i, verb: 'Add Design',
                empty: 'No .baja or .design files were found in your folders. Save a design in the '
                    + 'editor first and it will appear here.'
            },
            {
                key: 'compounds', label: 'Compounds ordered',
                note: 'What was actually sent to be made: the IDT or SynOligo order that went out.',
                match: /\.(csv|txt|tsv|xlsx|xls)$/i, verb: 'Add the order',
                empty: 'No order files were found. The compound export writes a CSV; add it here '
                    + 'once it has been saved to your folders.'
            },
            {
                key: 'screen', label: 'Primary screen',
                note: 'The screen these compounds went into, and the one its conclusions rest on.',
                match: ANY, verb: 'Add the screen',
                empty: 'No files were found in your folders.'
            },
            {
                key: 'dose', label: 'Dose-response',
                note: 'The curves: what each compound did across the dose range.',
                match: ANY, verb: 'Add dose-response',
                empty: 'No files were found in your folders.'
            },
            {
                key: 'raw', label: 'Raw results',
                note: 'The data underneath the curves, so a number on this page can be traced back.',
                match: ANY, verb: 'Add raw results',
                empty: 'No files were found in your folders.'
            }
        ];

        const byKey = {};
        for (const s of SLOTS) byKey[s.key] = s;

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
            const slot = byKey[key];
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
            for (const s of SLOTS) if (s.key !== key && pathOf(doc, s.key) === p) put(doc, s.key, '');
            put(doc, key, p);
        };

        const clear = (doc, key) => {
            const p = pathOf(doc, key);
            put(doc, key, '');
            // The file stays in doc.files on purpose, with its role blanked: emptying a position
            // says the file is no longer the answer to that question, not that it has nothing to
            // do with the project.
            if (p && doc && doc.files) {
                const row = doc.files.filter((f) => f.path === p)[0];
                const slot = byKey[key];
                if (row && slot && row.role === slot.label) row.role = '';
            }
        };

        const filled = (doc) => SLOTS.filter((s) => !!pathOf(doc, s.key)).length;

        return { SLOTS, byKey, pathOf, set, clear, filled };
    })();
}
