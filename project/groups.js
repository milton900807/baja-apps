function () {

    // NAMED LISTS OF PEOPLE, SO AN ADDRESS IS TYPED ONCE.
    //
    //   const G = await exec('project/groups.js');
    //   const doc = await G.load(user);          // { kind:'groups', groups:[...] }
    //   G.add(doc, 'Screening team');            // -> the new group
    //   G.addMember(doc, id, 'sam@lab.org');     // -> '' or why it was refused
    //   await G.save(user, doc);
    //
    // WHAT A GROUP IS HERE, AND WHAT IT IS NOT.
    //
    // It is a list of email addresses under a name. Sharing a project with a group shares it
    // with every address in it, through the same /share-with that sharing with one person uses:
    // each of them gets their OWN COPY, in their own files, and an email with a link to it.
    //
    // It is NOT access to this project. Their copy is theirs; edits they make do not come back,
    // and edits made here do not reach them. Sharing again sends a fresh copy.
    //
    // THAT DISTINCTION IS NOT A DESIGN PREFERENCE, it is where the server is. The only identity
    // a request carries is the address it claims: /save-user-data reads req.body.user, and
    // /session/whoami answers enforcing:false. A members list checked against a self-declared
    // identity is a lock on an open door -- anybody who knows the address of a group member can
    // present it. So nothing here is written as though it granted anything, and the screens say
    // in plain words that a copy is what gets sent. When the server verifies a session, shared
    // editing becomes a real thing to build, and these same lists are what it will be built on.
    //
    // THE GROUPS ARE THE OWNER'S OWN FILE, in their own folder, like everything else here. There
    // is no directory of groups and no group that exists independently of somebody's list: a
    // group is one person's address book page, which is the only thing it can honestly be while
    // identity is a claim.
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
                out.groups.push({
                    id: id, name: name, members: members,
                    created: '' + (g.created || ''), updated: '' + (g.updated || '')
                });
            }
            return out;
        };

        const path = (user) => '/' + encodeURIComponent(('' + (user || '')).trim())
            + '/' + FOLDER + '/' + FILE;

        const load = async (user) => {
            const u = ('' + (user || '')).trim();
            if (!u) return EMPTY();
            try {
                const rs = await POSTJSON({ path: path(u), key: 'user', user: u }, host + '/load-file');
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
                name: nm, members: [], created: now, updated: now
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

        return {
            FOLDER, FILE, MAX_GROUPS, MAX_MEMBERS,
            EMPTY, clean, load, save, byId, add, remove, rename,
            addMember, removeMember, parse, isEmail, cleanEmail
        };
    })();
}
