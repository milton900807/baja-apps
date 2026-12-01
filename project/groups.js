function () {

    // NAMED LISTS OF PEOPLE, SO AN ADDRESS IS TYPED ONCE.
    //
    //   const G = await exec('project/groups.js');
    //   const doc = await G.load(user);          // { kind:'groups', groups:[...] }
    //   G.add(doc, 'Screening team');            // -> the new group
    //   G.addMember(doc, id, 'sam@lab.org');     // -> '' or why it was refused
    //   await G.save(user, doc);
    //
    // WHAT A GROUP IS HERE.
    //
    // A list of email addresses under a name, and nothing else. Sharing a project with a group
    // shares it with every address in it; WHICH KIND of sharing that is gets chosen per project,
    // in project/share-how.js -- one project everybody edits, or a copy each.
    //
    // WHAT THE LIST CAN AND CANNOT DO. The server does check it: /share-with writes each
    // member's address into the shared folder's .share file, and /collab/save refuses a caller
    // the list does not name. So it is a real lock on a real file.
    //
    // What it cannot do is prove who is at the door. The only identity a request carries is the
    // address it claims -- /save-user-data reads req.body.user, and /session/whoami answers
    // enforcing:false -- so somebody who knows a member's address could present it. It is a
    // lock that accepts a name rather than a key.
    //
    // No screen says this to the user any more; it was on project/share-how.js and the owner
    // asked for it off, which is his to decide. It stays written here, where the member lists
    // are actually built, so nobody working on this reads a members array and concludes it is
    // proof of anything. Verifying the session is the change that turns the name into a key, and
    // these same lists are what it would then be checked against.
    //
    // THE GROUPS ARE THE OWNER'S OWN FILE, in their own folder, like everything else here. There
    // is no directory of groups and no group that exists independently of somebody's list: a
    // group is one person's address book page.
    return (async () => {
        const FOLDER = 'groups';
        const FILE = 'groups.json';
        const MAX_GROUPS = 40;
        const MAX_MEMBERS = 200;

        // Deliberately loose. A validator that refuses a real address is worse than one that
        // lets a typo through: the typo gets a bounced email and the person tries again, while
        // a refusal leaves them unable to type their colleague's address at all.
        const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
        const cleanEmail = (v) => ('' + (v || '')).trim().toLowerCase();
        const isEmail = (v) => EMAIL.test(cleanEmail(v));

        const EMPTY = () => ({ kind: 'groups', v: 1, groups: [], updated: '' });

        const docOf = (rs) => {
            if (!rs) return null;
            try {
                if (typeof rs === 'string') return JSON.parse(rs);
                if (rs.kind === 'groups') return rs;
                // /load-file returns the parsed document AS the body; a refusal arrives shaped
                // like a wrapper ({msg:'You do not have access...'}), which is why the wrapper
                // fields are still read and why a wrapper without a document is not one.
                const raw = (rs.value != null) ? rs.value : rs.data;
                if (raw == null) return null;
                return (typeof raw === 'string') ? JSON.parse(raw) : raw;
            } catch (e) { return null; }
        };

        const clean = (d) => {
            const out = EMPTY();
            if (!d || typeof d !== 'object') return out;
            out.updated = '' + (d.updated || '');
            const seen = {};
            for (const g of (Array.isArray(d.groups) ? d.groups : []).slice(0, MAX_GROUPS)) {
                if (!g || typeof g !== 'object') continue;
                const name = ('' + (g.name || '')).trim().slice(0, 80);
                if (!name) continue;
                let id = ('' + (g.id || '')).trim() || ('g-' + Math.random().toString(36).slice(2, 9));
                while (seen[id]) id = id + '-2';
                seen[id] = true;
                const members = [];
                for (const m of (Array.isArray(g.members) ? g.members : [])) {
                    const e = cleanEmail(m);
                    // WHAT CANNOT BE AN ADDRESS IS NOT A MEMBER. A file edited by hand, or
                    // written by an older version, can carry anything; keeping it would make the
                    // group report a number of people one of whom can never be sent anything.
                    if (e && isEmail(e) && members.indexOf(e) < 0) members.push(e);
                    if (members.length >= MAX_MEMBERS) break;
                }
                // THE PROJECTS THE GROUP WORKS ON. A project in a group is open to everybody in
                // it: that is what putting it there means. The list is what gets shared to a
                // member who joins later, and what a member leaving is measured against.
                const projects = [];
                for (const x of (Array.isArray(g.projects) ? g.projects : []).slice(0, 60)) {
                    if (!x || typeof x !== 'object') continue;
                    const pth = ('' + (x.path || '')).trim();
                    if (!pth || projects.some((y) => y.path === pth)) continue;
                    projects.push({
                        path: pth,
                        name: ('' + (x.name || (pth.split('/').pop()) || 'project')).slice(0, 120),
                        at: '' + (x.at || ''), by: cleanEmail(x.by)
                    });
                }
                out.groups.push({
                    id: id, name: name, members: members, projects: projects,
                    created: '' + (g.created || ''), updated: '' + (g.updated || '')
                });
            }
            return out;
        };

        // THE PATH THE SERVER UNDERSTANDS, WHICH IS NOT ONE WITH AN EMAIL IN IT.
        //
        // THIS IS THE BUG THAT MADE A GROUP VANISH THE MOMENT IT WAS SAVED. The save worked --
        // /save-user-data builds the folder itself from `user` and `spath` -- but the load asked
        // for '/<the email, URI-encoded>/groups/groups.json', and no such folder exists. A user's
        // folder is named by encodeEmail(), which is AES with a server-side key: a client cannot
        // compute it and must not try.
        //
        // What /load-file does with key:'user' is substitute: a path containing '/myfiles/' has
        // that replaced with the caller's real folder. So '/myfiles/...' is how a client names
        // its own file, and the only other path that works is one the server handed back.
        //
        // The symptom was silence. A missing file answers with a refusal-shaped body, which
        // load() reads as "no groups yet" -- correct for a first run and indistinguishable from
        // asking in the wrong place.
        const path = () => '/myfiles/' + FOLDER + '/' + FILE;

        const load = async (user) => {
            const u = ('' + (user || '')).trim();
            if (!u) return EMPTY();
            try {
                const rs = await POSTJSON({ path: path(), key: 'user', user: u }, host + '/load-file');
                const d = docOf(rs);
                // NO GROUPS YET IS NOT AN ERROR. The first time anybody opens this screen the
                // file does not exist, and the server answers with a refusal-shaped body rather
                // than a document. An empty list is the right answer to "what groups are there"
                // when there are none.
                return clean(d && d.kind === 'groups' ? d : null);
            } catch (e) { return EMPTY(); }
        };

        const save = async (user, d) => {
            const u = ('' + (user || '')).trim();
            if (!u) throw new Error('nobody is signed in');
            const out = clean(d);
            out.updated = new Date().toISOString();
            const rs = await POSTJSON({
                name: FILE, key: 'user', user: u, spath: FOLDER, value: JSON.stringify(out)
            }, host + '/save-user-data');
            if (!rs || !(rs.status === 'saved' || rs.path)) {
                throw new Error((rs && (rs.error || rs.msg || rs.status)) || 'the groups were not saved');
            }
            return out;
        };

        const byId = (d, id) => (d && Array.isArray(d.groups) ? d.groups : [])
            .filter((g) => g.id === id)[0] || null;

        const add = (d, name) => {
            if (!d) return null;
            const nm = ('' + (name || '')).trim().slice(0, 80);
            if (!nm) return null;
            if (!Array.isArray(d.groups)) d.groups = [];
            if (d.groups.length >= MAX_GROUPS) return null;
            const now = new Date().toISOString();
            const g = {
                id: 'g-' + now.replace(/\D/g, '').slice(-10) + '-' + Math.random().toString(36).slice(2, 6),
                name: nm, members: [], projects: [], created: now, updated: now
            };
            d.groups.push(g);
            return g;
        };

        const remove = (d, id) => {
            if (!d || !Array.isArray(d.groups)) return;
            d.groups = d.groups.filter((g) => g.id !== id);
        };

        const rename = (d, id, name) => {
            const g = byId(d, id);
            const nm = ('' + (name || '')).trim().slice(0, 80);
            if (!g || !nm) return false;
            g.name = nm;
            g.updated = new Date().toISOString();
            return true;
        };

        // ONE BOX, SEVERAL ADDRESSES. People paste a line out of a mail client, and that line is
        // comma-separated, or semicolon-separated, or "Name <addr>" repeated. Refusing all of
        // that and asking for one address at a time is the kind of correctness nobody wants.
        // Returns what could not be read, so the screen can say which part failed rather than
        // reporting that something, somewhere, was wrong.
        const parse = (text) => {
            const good = [], bad = [];
            for (const part of ('' + (text || '')).split(/[,;\n\r]+/)) {
                const t = part.trim();
                if (!t) continue;
                // "Sam Okafor <sam@lab.org>" -- take what is in the brackets.
                const m = /<([^>]+)>/.exec(t);
                const e = cleanEmail(m ? m[1] : t);
                if (!e) continue;
                if (isEmail(e)) { if (good.indexOf(e) < 0) good.push(e); }
                else bad.push(t.slice(0, 60));
            }
            return { good: good, bad: bad };
        };

        const addMember = (d, id, text) => {
            const g = byId(d, id);
            if (!g) return 'that group is not there any more';
            const { good, bad } = parse(text);
            if (!good.length) {
                return bad.length
                    ? ('that does not look like an email address: ' + bad.join(', '))
                    : 'type an email address first';
            }
            const added = [];
            for (const e of good) {
                if (g.members.length >= MAX_MEMBERS) break;
                if (g.members.indexOf(e) < 0) { g.members.push(e); added.push(e); }
            }
            g.updated = new Date().toISOString();
            if (!added.length && !bad.length) return 'already in this group';
            return bad.length ? ('added ' + added.length + '; could not read: ' + bad.join(', ')) : '';
        };

        const removeMember = (d, id, email) => {
            const g = byId(d, id);
            if (!g) return;
            const e = cleanEmail(email);
            g.members = g.members.filter((m) => m !== e);
            g.updated = new Date().toISOString();
        };

        // ---- the projects a group works on -----------------------------------------------
        //
        // A project in a group is open to everybody in it, which is the whole point of putting it
        // there. These keep the LIST; granting the access and sending the mail is one call per
        // member to /share-with, which the screens do, because it takes seconds and somebody
        // should be watching it happen.
        const MAX_PROJECTS = 60;

        const hasProject = (g, p) => !!(g && Array.isArray(g.projects)
            && g.projects.some((x) => x.path === ('' + (p || '')).trim()));

        const addProject = (doc, id, p, name, by) => {
            const g = byId(doc, id);
            const pth = ('' + (p || '')).trim();
            if (!g || !pth) return null;
            if (!Array.isArray(g.projects)) g.projects = [];
            if (hasProject(g, pth)) return null;
            if (g.projects.length >= MAX_PROJECTS) return null;
            const row = {
                path: pth,
                name: ('' + (name || '')).trim() || (pth.split('/').pop() || 'project'),
                at: new Date().toISOString(), by: cleanEmail(by)
            };
            g.projects.push(row);
            g.updated = row.at;
            return row;
        };

        // TAKING A PROJECT OUT OF A GROUP DOES NOT TAKE BACK THE ACCESS, and this is the one
        // place to be unambiguous about it. The server grants a share by writing the member's
        // address into the shared folder's .share file, and it has no route that removes one
        // again -- nothing the client can call will un-grant it. So this removes the project from
        // the group's list, which stops it being shared to anybody who joins later, and the
        // screen says in plain words that the people already named keep their access. Saying
        // "removed" and leaving it open would be the worst outcome available.
        const removeProject = (doc, id, p) => {
            const g = byId(doc, id);
            if (!g || !Array.isArray(g.projects)) return null;
            const pth = ('' + (p || '')).trim();
            const row = g.projects.filter((x) => x.path === pth)[0] || null;
            g.projects = g.projects.filter((x) => x.path !== pth);
            g.updated = new Date().toISOString();
            return row;
        };

        // Which groups a project is in, for a screen that has a project and wants to say so.
        const groupsWith = (doc, p) => (doc && Array.isArray(doc.groups) ? doc.groups : [])
            .filter((g) => hasProject(g, p));

        return {
            FOLDER, FILE, MAX_GROUPS, MAX_MEMBERS, MAX_PROJECTS,
            EMPTY, clean, load, save, byId, add, remove, rename,
            addMember, removeMember, parse, isEmail, cleanEmail,
            addProject, removeProject, hasProject, groupsWith
        };
    })();
}
