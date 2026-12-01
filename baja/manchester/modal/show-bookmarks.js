function (graph, layout) {

    // THE OLD BOOKMARK WINDOW, RETIRED INTO THE PANEL.
    //
    // This used to open the bookmark map in a raw JSON editor: the whole store serialized
    // into a text box, Save parsing the text back and handing the result to
    // graph.setBookmarks. Renaming a view meant editing the serialized grid snapshot around
    // it by hand, and one bad brace took every bookmark on the design with it -- a parse
    // error on Save threw inside the button handler, so nothing was saved and nothing said
    // why. It also carried an empty for-loop over the names and a `jo` object nothing read.
    //
    // Nothing linked to it any more: the Show Bookmark icon in ui/nav-bar.js only sets an
    // icon name, and the open-screen variants reference the same image rather than this
    // file. So rather than keep a second, more dangerous way to edit the same store, it
    // opens the one panel -- which lists the views, flies to one, and saves, renames and
    // deletes them with the graph methods instead of by text surgery.
    //
    // It returns null on purpose. showModal(null) and showWidget(null) are guarded no-ops in
    // lib/core.js, so any caller still written as `showModal(await exec(...))` is unharmed.

    return (async () => {
        await exec('baja/manchester/menu/bookmark-panel.js', graph, layout, { where: 'bottom' });
        return null;
    })();
}
