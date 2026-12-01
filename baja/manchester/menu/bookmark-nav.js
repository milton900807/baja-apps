function (graph, layout) {

    // THE BOOKMARK NAVIGATOR, which is now one face of baja/manchester/menu/bookmark-panel.js
    // rather than a second implementation of it. Two ways in, both unchanged:
    //   - the Bookmarks button in the top row toggles it (open if closed, close if open);
    //   - a design opened from a share auto-opens it when it carries bookmarks, so the
    //     recipient can step through the views the sharer saved.
    //
    // What changed is what it can do. It used to list the names and say so itself -- read
    // only, saving and renaming live in Navigate - Bookmarks -- so the panel you were
    // looking at was not the thing that could save. The panel now saves, renames and
    // deletes, and the same panel can be docked in the bottom panel as a control panel.
    // This file stays because four callers name it (editor.js three times, viewer.js once)
    // and the corner is still the right default place for it.

    return exec('baja/manchester/menu/bookmark-panel.js', graph, layout, { where: 'float' });
}
