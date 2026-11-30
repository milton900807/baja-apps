// "SHARE" THAT SHARED NOTHING.
//
//     node tools/test/share-the-project.js
//
// The editor's Share printed a URL into an infoPrompt:
//
//     <host>/app/manchester/editor?path=/<the owner>/<the owner's path>
//
// That is the owner's own path under the owner's own user name. No copy is made, no access is
// granted, no email is sent, so the link opens for nobody but the person who already had the
// file: whoever it was sent to got a sign-in page or a file-not-found. The one thing it
// looked like it did was the one thing it did not do.
//
// manchester/design-share.js is the dialog the Genome Viewer and the design strategies
// already use. It does both of the things sharing can mean, and it now takes a project.
const fs = require('fs');

let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

const eln = fs.readFileSync('baja/manchester/editor-eln.js', 'utf8');
const share = fs.readFileSync('manchester/design-share.js', 'utf8');

// ---- THE BUTTON OPENS THE DIALOG ----------------------------------------------------
const i = eln.indexOf("'label': 'Share'");
ok(i > 0, 'the editor still has a Share item');
const item = eln.slice(i, i + 5200);
ok(/exec\('manchester\/design-share\.js'\)/.test(item),
    'and it opens the sharing dialog');
ok(!/infoPrompt\("Share link: "/.test(eln),
    'rather than printing a link that opens for nobody else');
ok(/what: 'project'/.test(item) && /ext: '\.baja'/.test(item),
    'as a project, saved under its own extension');
ok(/viewer: 'manchester\/editor'/.test(item),
    'and a public link opens the EDITOR: the Design Viewer can only read a design');

// ---- WHAT IS SHARED IS WHAT IS SAVED --------------------------------------------------
// The alternative is re-serializing the live graph, and the save routine does that by
// nulling the canvas and the mouse listeners and putting them back afterwards. Not something
// to do behind a dialog the user may close.
ok(/textOf: async \(\) =>/.test(item), 'the content is read, not re-serialized');
ok(/'\/load-file'/.test(item), 'from the saved file');
ok(/shared_from/.test(item),
    'following a share pointer, the way every other reader of these files does');
ok(/The project is shared as it was last saved/.test(item),
    'and the dialog says so, because unsaved changes are not in it');
ok(/Save it first, then share/.test(item),
    'with something to do about it when there is nothing saved to read');
// WHAT /load-file ANSWERS WITH is the document, not { value }: it reads the file, inflates it
// when compressed, parses the JSON and returns that as the body. Reading a wrapper that is not
// there reported every saved design as unreadable when it was perfectly good.
ok(!/rs\.value != null \? rs\.value : rs\.data/.test(item),
    'the response is read as the document, not hunted for a wrapper');
// A .baja is stored COMPRESSED. Handing the share the inflated JSON would put a file at the
// recipient's path that the editor cannot open, which would look like sharing having worked.
ok(/compressString/.test(item), 'and a design is compressed again the way the save routine does');
ok(/cannot be undone|could not be prepared for/.test(item),
    'with a refusal rather than a file the editor cannot open when that is not possible');
ok(!/graph\.canvas = null/.test(item), 'nothing on screen is touched to share it');

// ---- THE DIALOG TAKES A PROJECT WITHOUT A SECOND COPY OF ITSELF -------------------------
ok(/return \(doc, name, opts\) => \{/.test(share), 'the dialog takes options');
ok(/const viewerApp = O\.viewer \|\| 'manchester\/viewer'/.test(share),
    'the viewer a public link opens is one of them, defaulting to the old one');
ok(/O\.ext \|\|/.test(share) && /O\.what \|\|/.test(share),
    'so are the extension and the noun, so a design shares exactly as it did');
ok(/const contentOf = async \(\) => \{/.test(share),
    'and the content is fetched when it is needed, not to open a dialog');

// Both buttons have to go through it, or one of them shares an empty file.
const pub = share.slice(share.indexOf("$('ds-public').onclick"), share.indexOf("$('ds-send').onclick"));
ok(/await contentOf\(\)/.test(pub), 'the public link uses it');
const send = share.slice(share.indexOf("$('ds-send').onclick"));
ok(/await contentOf\(\)/.test(send), 'so does sharing with people');
ok(/Nothing was shared: /.test(send),
    'and a failure to read it is said rather than sent as an empty copy');

// ---- THE PUBLIC LINK IS STILL A LINK TO THE COPY ----------------------------------------
// The copy in the owner's public folder is the thing that opens for anyone; the alias is a
// shorter name for it.
ok(/spath: 'public'/.test(share), 'a public share saves a copy in the public folder');
ok(/'\/share-alias'/.test(share), 'and shortens the link to it');

console.log(fails ? ('\n' + fails + ' FAILED') : '\nall good');
process.exit(fails ? 1 : 0);
