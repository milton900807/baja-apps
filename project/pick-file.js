function (opts) {

    // PICK A FILE OUT OF MY FILES.
    //
    //   const f = await exec('project/pick-file.js', { hide: wrapEl, title: 'Add a file' });
    //   // -> { name, path } or null when the person closed it
    //
    // The file browser is the Angular widget the editor's Open screen uses
    // (simple-file-browser, rooted at the signed-in account's drive), so the list here is the
    // same list, with the same folders, as everywhere else files are chosen. Writing a second
    // browser would mean a second answer to what a folder is.
    //
    // HIDING THE CONSOLE WHILE IT IS OPEN. A console is a fixed overlay at the top of the
    // z-order and a modal is rendered by the Angular layer underneath it, so a picker opened
    // from a console appears BEHIND it: the screen looks frozen. `hide` is the console's
    // element; it goes away while the picker is up and comes back whichever way the picker
    // closes, including a throw, so the screen cannot be left hidden.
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
            try { if (hide) hide.style.display = prev; } catch (e) { }
            try { hideAllModal(); } catch (e) { }
            resolve(v || null);
        };

        try {
            const user = (typeof getUser === 'function' ? getUser() : '') || '';
            if (!user) { finish(null); return; }
            // The drive's own root for this account, which is what the editor's Open screen
            // passes. A path typed here instead would be a second opinion on where files live.
            const root = O.root || ('/' + user);

            if (hide) hide.style.display = 'none';

            const browser = {
                wid: 'simple-file-browser',
                width: '100%',
                height: '100%',
                data: {
                    showSearch: true,
                    width: '100%',
                    drive: 'user',
                    user: user,
                    root: root,
                    columns: 3,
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

            // FULL SCREEN, AND NOT WRAPPED IN A CARD.
            //
            // The first version put the browser inside a card inside a default-sized dialog,
            // and what came up was a grid of icons with no names under them: the rows had no
            // width to put a file name in, so the one thing the picker exists to show was the
            // thing it dropped. The card bought nothing either -- its title and body were a
            // heading over a file browser that already has a path bar of its own.
            //
            // 'full' is a size showModal actually reads. The numbers it also takes have never
            // been honoured (see app.component.ts), so passing 960 x 680 was asking politely
            // for something nothing was listening for.
            showModal(browser, 'full');

            // CLOSING IT ANY OTHER WAY IS STILL AN ANSWER. The modal has its own close
            // control and Escape, and neither tells this code anything, so a console that
            // waited only for fileClick would stay hidden for good. The modal's host element
            // going away is the signal; polling for it is cheap and needs nothing from the
            // widget layer.
            const start = Date.now();
            const poll = setInterval(() => {
                if (done) { clearInterval(poll); return; }
                // Give the modal a moment to exist before deciding it has gone.
                if (Date.now() - start < 600) return;
                let there = false;
                try {
                    there = !!document.querySelector('simple-file-browser')
                        || !!document.querySelector('.modal, .cdk-overlay-pane, [role="dialog"]');
                } catch (e) { there = true; }
                if (!there) { clearInterval(poll); finish(null); }
            }, 400);
            // Never poll for ever: a layout this does not recognise would otherwise keep a
            // timer running for the life of the page.
            setTimeout(() => { try { clearInterval(poll); } catch (e) { } }, 10 * 60 * 1000);
        } catch (e) {
            try { console.warn('pick-file: ' + e); } catch (e2) { }
            finish(null);
        }
    });
}
