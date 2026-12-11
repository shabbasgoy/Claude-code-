// Loaded into the hub's main process before the hub's own code (electron -r), so that the made-up
// sites, the recorded "open in the normal browser" and the answered questions are in place before the
// hub opens a single page. The hub opens every site tab as it starts, so doing this any later would
// let those first pages reach the real sites.
//
// What to set up comes from SLINGIN_HUB_TEST_SETUP (JSON): the sign-in stores to serve made-up sites
// in, the file the questions are noted in, the downloads folder, and how the made-up sites behave at first.
'use strict';
const { app, dialog, session, shell } = require('electron');
const files = require('node:fs');

const setup = JSON.parse(process.env.SLINGIN_HUB_TEST_SETUP || '{}');
const sites = setup.sites || {};
const globals = globalThis;
globals.__opened = [];
globals.__asked = [];
globals.__answer = 1;
globals.__requests = [];
globals.__agents = [];
globals.__unreachable = sites.unreachable || [];
globals.__leadingOff = sites.leadingOff || [];
globals.__slowToAnswer = sites.slowToAnswer || [];
globals.__redirects = sites.redirects || {};
globals.__objecting = sites.objecting || [];

shell.openExternal = (url) => {
  globals.__opened.push(url);
  return Promise.resolve();
};
dialog.showMessageBoxSync = (...given) => {
  const { message } = given[given.length - 1];
  globals.__asked.push(message);
  if (setup.askedLog) files.appendFileSync(setup.askedLog, `${message}\n`);
  return globals.__answer;
};

function madeUpSite(request) {
  globals.__requests.push(request.url);
  globals.__agents.push(`${request.url} ${request.headers.get('user-agent') || ''}`);
  if (globals.__unreachable.some((prefix) => request.url.startsWith(prefix))) return Response.error();
  if (globals.__leadingOff.some((prefix) => request.url.startsWith(prefix))) {
    return new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/' } });
  }
  const onward = globals.__redirects[request.url];
  if (onward) return new Response(null, { status: 302, headers: { location: onward } });
  const { host, pathname } = new URL(request.url);
  // Two kinds of made-up address that never show a page: a file the site sends, and one that leads off to another site.
  if (pathname.endsWith('.csv')) {
    return new Response('code,quantity\n000001,2\n', {
      headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="export.csv"' },
    });
  }
  if (pathname.startsWith('/leaving/')) {
    return new Response(null, { status: 302, headers: { location: `https://elsewhere.example/${pathname.slice('/leaving/'.length)}` } });
  }
  const slow = globals.__slowToAnswer.some((prefix) => request.url.startsWith(prefix))
    ? '<script>addEventListener("beforeunload", () => { const until = Date.now() + 60000; while (Date.now() < until) { /* busy */ } });</script>'
    : '';
  const objecting = globals.__objecting.some((prefix) => request.url.startsWith(prefix))
    ? '<script>addEventListener("beforeunload", (event) => { event.preventDefault(); event.returnValue = ""; });</script>'
    : '';
  const page = `<!doctype html><meta charset="utf-8"><title>Made-up ${host}</title>
<body><h1 id="where">${host}${pathname}</h1><p><textarea id="notes" rows="3" cols="40"></textarea></p>${slow}${objecting}</body>`;
  return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}

// Registered before the hub's own code runs, so this runs before the hub opens its window.
app.whenReady().then(() => {
  for (const partition of setup.sitePartitions || []) {
    const ses = session.fromPartition(partition);
    ses.protocol.handle('https', madeUpSite);
    // A file a site sends is saved into the test's own folder, so no "save as" window is ever shown.
    ses.on('will-download', (_event, item) => {
      item.setSavePath(`${setup.downloads}/${Date.now()}-${item.getFilename()}`);
    });
  }
  globals.__sitesReady = true;
});
