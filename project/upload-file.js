function (opts) {

    // A FILE OFF THE COMPUTER AND INTO THE ACCOUNT, BYTE FOR BYTE.
    //
    //   const r = await exec('project/upload-file.js', {
    //       file: inputEl.files[0], user: user, to: 'projects', say: (m) => show(m) });
    //   // -> { path, name, bytes }
    //
    // WHY NOT /save-user-data, WHICH IS WHAT EVERYTHING ELSE HERE USES. That route does
    //
    //     fs.writeFileSync(vc, '' + req.body.value)
    //
    // which is a UTF-8 string. A PDF or an .xlsx put through it comes back with the right name
    // and the wrong bytes: it opens as corrupt, or half-opens, and the person finds out later
    // with no idea which step broke it. So the picker refused binaries outright -- which left the
    // Report position asking for a PDF and the uploader beside it refusing one.
    //
    // /upload IS BINARY-SAFE AND WAS ALREADY THERE. multipart, parsed with formidable, written
    // with fs.promises.writeFile/appendFile from a Buffer. With type 'data' it writes under
    // <key>/<encodeEmail(user)>/<path>/<filename>, which is the account's own folder -- the same
    // place /save-user-data writes, reached the same way, so an uploaded PDF is an ordinary file
    // of the account and not a thing in a holding pen.
    //
    // IT TAKES CHUNKS, AND IN ORDER. The route keeps a .part beside the destination and a small
    // .json of how far it has got, appends each chunk, and answers 409 to a chunk that is not the
    // one it expected -- so these go one after another and never in parallel. The last chunk is
    // checked against fileSize before the .part is renamed into place, which is the check that
    // makes a truncated upload fail loudly instead of producing a short file.
    //
    // NOT lib/core.js's uploadLargeFile, WHICH THIS ROUTE WOULD REFUSE. That helper sends fileId
    // and no uploadId or filename, and the route answers "missing upload metadata" to all of it.
    // It predates this version of the route.
    return (async () => {
        const O = opts || {};
        const file = O.file;
        const user = ('' + (O.user || (typeof getUser === 'function' ? getUser() : '') || '')).trim();
        const say = (typeof O.say === 'function') ? O.say : (() => { });
        const host = (window['env'] && window['env']['apiUrl']) || window.location.origin;
        const CHUNK = +O.chunkBytes || (4 * 1024 * 1024);

        if (!file) throw new Error('no file');
        if (!user) throw new Error('nobody is signed in');

        // A NAME THAT CANNOT BE A PATH. The server does path.basename on it as well, but a name
        // is also what gets shown and stored here, so it is cleaned once at the top rather than
        // trusted differently in two places.
        const safe = ('' + (O.name || file.name || '')).replace(/[\\/]/g, '-')
            .replace(/\.\./g, '.').replace(/^\.+/, '').trim().slice(0, 120) || 'upload';
        const to = ('' + (O.to || 'projects')).replace(/^\/+|\/+$/g, '');

        // One id for this upload, so a second attempt at the same file does not append onto the
        // leftovers of the first: the route keys its .part file on this.
        const uploadId = ('' + Date.now()).slice(-9) + '-'
            + Math.random().toString(36).slice(2, 8);

        const total = Math.max(1, Math.ceil(file.size / CHUNK));
        let folder = '';

        for (let i = 0; i < total; i++) {
            const part = file.slice(i * CHUNK, Math.min(file.size, (i + 1) * CHUNK));
            const fd = new FormData();
            fd.append('file', part, safe);
            fd.append('user', user);
            fd.append('type', 'data');
            fd.append('uploadId', uploadId);
            fd.append('filename', safe);
            fd.append('chunkIndex', '' + i);
            fd.append('totalChunks', '' + total);
            fd.append('fileSize', '' + file.size);
            fd.append('path', to);

            if (total > 1) say('Sending ' + safe + ', part ' + (i + 1) + ' of ' + total + '…');
            else say('Sending ' + safe + '…');

            // fetch rather than POSTJSON: this body is multipart, and POSTJSON sets a JSON
            // content type and serializes. The browser must set the multipart boundary itself,
            // so no Content-Type is given here.
            let rs = null;
            try {
                const r = await fetch(host + '/upload', { method: 'POST', body: fd });
                // The route answers its failures as JSON with a `failed` field, including on a
                // 4xx, so the body is read whatever the status says.
                try { rs = await r.json(); } catch (e2) { rs = null; }
                if (!r.ok && !(rs && rs.failed)) {
                    throw new Error('the server answered ' + r.status);
                }
            } catch (e) {
                throw new Error('' + ((e && e.message) || e));
            }
            if (!rs) throw new Error('the server gave no answer for part ' + (i + 1));
            if (rs.failed) throw new Error('' + rs.failed);
            if (rs.folder) folder = '' + rs.folder;

            // The last chunk is the one that renames the .part into place. Anything else is not
            // a finished upload, however much of it is on disk.
            if (i === total - 1 && !rs.completed) {
                throw new Error('the server did not finish the upload');
            }
        }

        if (!folder) throw new Error('the server did not say where it put the file');

        // THE PATH AS THE REST OF THE APPLICATION NAMES ONE: the account's own folder, which is
        // the AES-encoded address the server just told us, and then where inside it.
        const path_ = ('/' + folder + '/' + to + '/' + safe).replace(/\/{2,}/g, '/');
        return { path: path_, name: safe, bytes: file.size };
    })();
}
