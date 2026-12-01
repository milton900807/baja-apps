function () {

    // WHAT A FILE IS, AND WHAT OPENS IT.
    //
    //   const K = await exec('project/file-kinds.js');
    //   K.of('design.baja')   -> { kind: 'Editor design', app: 'manchester/editor' }
    //   K.open(path)          -> true if it went somewhere, false if nothing here opens it
    //
    // ONE TABLE. A project row's label, whether it offers an Open button, and which app that
    // button goes to are three answers to the same question, and they were being given in two
    // files already -- the console and the dashboard. A third copy was one more place for a
    // new kind of file to be half-added: listed in one screen and not the other.
    //
    // A file nothing here opens is not an error. A PDF or a spreadsheet belongs to a project
    // as much as a design does; it just has no screen in this application, and saying so is
    // better than an Open button that does nothing when it is pressed.
    return (async () => {
        const KINDS = [
            { re: /\.baja$/i, kind: 'Editor design', app: 'manchester/editor' },
            { re: /\.design$/i, kind: 'Design strategy', app: 'manchester/design-viewer' },
            { re: /\.mutmax$/i, kind: 'Mutational matrix', app: 'manchester/mutmatrix-viewer' },
            { re: /\.(genome|karyotype(\.json)?)$/i, kind: 'Genome', app: 'manchester/karyotype' },
            { re: /\.project$/i, kind: 'Project', app: 'project/dashboard' },
            { re: /\.(xlsx|xls|csv|tsv)$/i, kind: 'Spreadsheet', app: '' },
            { re: /\.(png|jpe?g|gif|svg|webp)$/i, kind: 'Image', app: '' },
            { re: /\.pdf$/i, kind: 'PDF', app: '' },
            { re: /\.(txt|md|json)$/i, kind: 'Text', app: '' }
        ];

        const of = (nameOrPath) => {
            const n = '' + (nameOrPath || '');
            for (const k of KINDS) if (k.re.test(n)) return { kind: k.kind, app: k.app };
            return { kind: 'File', app: '' };
        };

        // A NEW TAB, NOT THIS ONE.
        //
        // Opening a file used to replace the project page with the editor. Three things wrong
        // with that: a project is the thing being worked FROM, so leaving it to look at one of
        // its files and then having to find it again is backwards; the editor is slow to load
        // and the project page was free to look at; and in the console it meant unsaved edits
        // would be lost, which is why that button answered "Save the project before opening a
        // file" instead of opening anything.
        //
        // A tab makes all three go away. The project stays exactly as it was, edits and all,
        // and the file opens beside it.
        //
        // Takes a path and nothing else. It used to take a closeFirst callback for taking the
        // calling screen down before navigating; with a tab there is nothing to take down, and
        // leaving the parameter in place would have left four call sites handing over a function
        // that is never run.
        const open = (p) => {
            const path_ = ('' + (p || '')).trim();
            if (!path_) return false;
            const k = of(path_);
            if (!k.app) return false;
            const url = '/app/' + k.app + '?path=' + encodeURIComponent(path_);
            try {
                // noopener: the opened page gets no handle back on this one.
                const w = window.open(url, '_blank', 'noopener');
                if (w) return true;
            } catch (e) { }
            // A BLOCKED POP-UP IS NOT A DEAD BUTTON. Some browsers refuse window.open when they
            // cannot tie it to a gesture they recognise; rather than nothing happening, this
            // one falls back to going there in this tab, which is what it always did.
            try { window.history.pushState({}, '', url); } catch (e) { }
            try { exec(k.app, path_); } catch (e) { return false; }
            return true;
        };

        // WHERE A FILE IS, AS SOMEBODY WOULD SAY IT.
        //
        // A path begins with the account's folder id -- the signed-in address encoded, sixty-four
        // characters of hex -- which is the same on every row and tells the reader nothing. It
        // was being printed in full beside every file in a project:
        //
        //   Editor design · /7587630b9782505f81f2bc7ca3604312ae5da46c99817e851bfd428bf31e64e7/...
        //
        // Three screens needed this and two of them had written it, which is how a third copy
        // gets written. It lives here, with the rest of what a file is, and the others call it.
        //
        // folderOf gives the directory without that root; shortPath gives the whole thing
        // without it, for where the file name matters as well as the folder.
        const folderOf = (full) => {
            const t = '' + (full || '');
            const dir = t.slice(0, t.lastIndexOf('/'));
            const parts = dir.split('/').filter(Boolean);
            if (parts.length) parts.shift();
            return parts.join('/');
        };
        const shortPath = (full) => {
            const t = '' + (full || '');
            const parts = t.split('/').filter(Boolean);
            if (parts.length > 1) parts.shift();
            return parts.join('/');
        };

        return { of, open, KINDS, folderOf, shortPath };
    })();
}
