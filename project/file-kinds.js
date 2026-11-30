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

        // Going to it is the same move everywhere: take down whatever overlay is on screen,
        // put the path in the URL so a reload lands back on the file, and run the app.
        const open = (p, closeFirst) => {
            const path_ = ('' + (p || '')).trim();
            if (!path_) return false;
            const k = of(path_);
            if (!k.app) return false;
            try { if (typeof closeFirst === 'function') closeFirst(); } catch (e) { }
            try { window.history.pushState({}, '', '/app/' + k.app + '?path=' + encodeURIComponent(path_)); } catch (e) { }
            try { exec(k.app, path_); } catch (e) { return false; }
            return true;
        };

        return { of, open, KINDS };
    })();
}
