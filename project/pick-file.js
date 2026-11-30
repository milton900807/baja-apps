function (opts) {

    // PICK A FILE OUT OF MY FILES.
    //
    //   const f = await exec('project/pick-file.js', { hide: wrapEl, title: 'Add a file' });
    //   // -> { name, path } or null when the person backed out
    //
    // The file browser is the same Angular widget My Files and the editor's Open screen use
    // (simple-file-browser, rooted at the signed-in account's drive), so the list here is the
    // same list, with the same folders, as everywhere else files are chosen. A second browser
    // would be a second answer to what a folder is.
    //
    // A MAXIMISED SCREEN, NOT A DIALOG. This went through showModal twice and came back wrong
    // both times: first as a small card with the file names squeezed out of it entirely, then
    // as a tall narrow strip with the names still missing. A Material dialog sizes itself
    // around its content, and a file browser that is handed no width reports back a grid of
    // icons with nothing to read -- which is the one thing a picker exists to show.
    //
    // So it is drawn the way My Files itself is drawn: clear(), then one card at 100% x 100%
    // with the browser as a row in it. That is the shape this application already has for a
    // screen that fills the window, and the browser is given the whole of it.
    //
    // HIDING THE CONSOLE WHILE IT IS UP. A console is a fixed overlay on the body and this
    // screen is drawn in the widget area underneath it, so without hiding it the picker is
    // behind the console and the screen looks frozen. `hide` is the console's element; it goes
    // away while the picker is up and comes back whichever way the picker ends, including a
    // throw, so the screen cannot be left hidden.
    //
    // Resolves { name, path } for a file, or null. It never opens the file: what a project
    // does with a path is the project's business.

    return new Promise(async (resolve) => {
        const O = opts || {};
        const hide = O.hide || null;
        const prev = hide ? hide.style.display : '';
        let done = false;

        const finish = (v) => {
            if (done) return;
            done = true;
            // The screen goes before the console comes back, or the console is briefly on top
            // of a file browser it has finished with.
            try { clear(); } catch (e) { }
            try { if (hide) hide.style.display = prev; } catch (e) { }
            resolve(v || null);
        };

        try {
            const user = (typeof getUser === 'function' ? getUser() : '') || '';
            if (!user) { finish(null); return; }
            // The drive's own root for this account, which is what My Files passes. A path
            // typed here instead would be a second opinion on where files live.
            const root = O.root || ('/' + user);

            if (hide) hide.style.display = 'none';

            const browser = {
                wid: 'simple-file-browser',
                width: '100%',
                height: '100%',
                data: {
                    width: '100%',
                    drive: 'user',
                    user: user,
                    root: root,
                    columns: 3,
                    showSearch: true,
                    // A folder press stays inside the browser; only a FILE answers the
                    // question this was opened to ask.
                    'ionfunction.cmd': createIonFunction(async () => { }),
                    'ionfunction.fileClick': createIonFunction(async (element) => {
                        const p = ('' + ((element && element.path) || '')).trim();
                        const n = ('' + ((element && element.name) || '')).trim()
                            || (p.split('/').pop() || 'file');
                        if (!p) { finish(null); return; }
                        finish({ name: n, path: p });
                    })
                }
            };

            // THE WAY BACK IS A WIDGET, not a corner of the page. A dialog came with its own
            // close control; a maximised screen does not, and a screen with no way out of it
            // is a screen someone has to reload the page to leave. A button widget's callback
            // is wired by the framework, which is the one kind of click that survives this
            // markup being redrawn.
            const bar = {
                wid: 'button',
                data: {
                    label: '← ' + (O.cancelLabel || 'Back, without picking anything'),
                    ionfunction: createIonFunction(async () => { finish(null); })
                }
            };

            const heading = {
                wid: 'html',
                data: '<div style="font:700 15px Arial;color:#12242c;padding:2px 2px 0;">'
                    + ('' + (O.title || 'Pick a file')).replace(/&/g, '&amp;').replace(/</g, '&lt;')
                    + '</div>'
            };

            clear();
            showWidget({
                wid: 'card',
                width: '100%',
                height: '100%',
                data: {
                    cards: [[
                        { width: '100%', height: 44, component: heading },
                        { width: '100%', height: 52, component: bar },
                        { width: '100%', component: browser }
                    ]]
                }
            });
        } catch (e) {
            try { console.warn('pick-file: ' + e); } catch (e2) { }
            finish(null);
        }
    });
}
