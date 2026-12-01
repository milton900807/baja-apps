function () {

    // WHAT STATE A PROJECT IS IN, AND IN WHAT ORDER STATES COME.
    //
    //   const ST = await exec('project/states.js');
    //   ST.LIST                 ['Active', 'Potential', 'On hold', 'Complete', 'Deprecated']
    //   ST.read('Planning')     'Potential'      -- what an older document meant
    //   ST.rank('Complete')     3                -- for sorting
    //   ST.tone('Deprecated')   { ink, edge }    -- the one palette for a state
    //
    // ONE LIST. The console's dropdown had it written out, the projects page read the stored
    // string and showed it, and nothing agreed on what the states were -- so sorting by state
    // meant first deciding what the states are.
    //
    // THE ORDER IS LIVE WORK FIRST, DEAD WORK LAST, which is the order somebody scanning the page
    // wants and the reason this is a rank and not the alphabet: alphabetically Active, Complete
    // and Deprecated are the first three, so the top of the list would be where finished and
    // abandoned work goes.
    //
    // OLD DOCUMENTS ARE NOT REWRITTEN. "Planning" and "Stopped" were the words before Potential
    // and Deprecated, and projects saved under them are on disk. read() maps them on the way in,
    // so an old project sorts and reads correctly without anything having to migrate; the new
    // word is written only when somebody next saves that project. Anything unrecognised, which
    // includes a project that never had a state, comes back as '' rather than being forced into
    // one: a guess here is a state nobody chose.
    return (async () => {
        const LIST = ['Active', 'Potential', 'On hold', 'Complete', 'Deprecated'];

        const WAS = {
            'planning': 'Potential',
            'stopped': 'Deprecated',
            'cancelled': 'Deprecated',
            'canceled': 'Deprecated',
            'done': 'Complete',
            'finished': 'Complete',
            'paused': 'On hold',
            'on-hold': 'On hold'
        };

        const read = (v) => {
            const t = ('' + (v || '')).trim();
            if (!t) return '';
            for (const s of LIST) if (s.toLowerCase() === t.toLowerCase()) return s;
            return WAS[t.toLowerCase()] || '';
        };

        // A project with no state sorts under the ones that have one, not above Active.
        const rank = (v) => {
            const s = read(v);
            const i = LIST.indexOf(s);
            return i < 0 ? LIST.length : i;
        };

        // Green for work going on, amber for work that might, grey for work that has stopped
        // whether it finished or not -- the same three the rest of these screens use.
        const TONE = {
            'Active': { ink: '#86efac', edge: 'rgba(34,197,94,0.35)' },
            'Potential': { ink: '#fcd34d', edge: 'rgba(251,191,36,0.4)' },
            'On hold': { ink: '#fcd34d', edge: 'rgba(251,191,36,0.4)' },
            'Complete': { ink: '#93c5fd', edge: 'rgba(59,130,246,0.35)' },
            'Deprecated': { ink: '#cbd5e1', edge: 'rgba(255,255,255,0.14)' }
        };
        const tone = (v) => TONE[read(v)] || { ink: '#cbd5e1', edge: 'rgba(255,255,255,0.14)' };

        return { LIST, read, rank, tone };
    })();
}
