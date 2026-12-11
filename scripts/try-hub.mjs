// Uses a running hub the way a person would on first opening it, through the window of a hub that
// was started with --remote-debugging-port=<port>:
//
//   1. presses "Run a test order" on the Dashboard and reads the result;
//   2. checks the three practice items it puts on the waiting list, and the count on the tab;
//   3. marks each one as opened and sees the list and the count go back down;
//   4. presses every tab in turn and says what each one shows;
//   5. goes back to the Dashboard;
//   6. times how long each page takes to say whether anything in it is unsaved, which is what the
//      hub asks a page that has been typed or clicked in before it quits.
//
//   node scripts/try-hub.mjs <port> [--seconds-per-tab=45]
//
// Ends with 0 when all of that worked, and with 1 at the first thing that did not. A site that
// cannot be loaded is reported and does not count against the app, unless no site loads at all.
// Nor does a page that is slow to answer in step 6: that is reported so it can be seen.
// The Mail tab is not pressed, because pressing it starts MailCraft on the computer.
// The hub loads every site's first page from the internet as it starts. Nothing is typed or signed in to.
// Used by scripts/check-mac-app.sh. Needs Node.js 22 or newer.

const port = Number(process.argv[2]);
const perTabArg = process.argv.slice(3).find((arg) => arg.startsWith('--seconds-per-tab='));
const SECONDS_PER_TAB = perTabArg ? Number(perTabArg.split('=')[1]) : 45;
if (!Number.isInteger(port) || port <= 0 || !Number.isFinite(SECONDS_PER_TAB) || SECONDS_PER_TAB <= 0) {
  console.error('usage: node scripts/try-hub.mjs <port> [--seconds-per-tab=45]');
  process.exit(2);
}
if (typeof WebSocket === 'undefined') {
  console.error(`This needs Node.js 22 or newer (this is ${process.version}).`);
  process.exit(2);
}

/** The hub's own "could not be loaded" page is written into the address itself. */
const ERROR_PAGE = 'data:text/html';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function stop(why) {
  console.log(why);
  console.log('STOPPED: the app did not do what was asked of it.');
  process.exit(1);
}

/** Every page the hub has open. */
async function openPages() {
  const answer = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3_000) });
  return (await answer.json()).filter((page) => page.type === 'page');
}

/** Runs one expression inside a page and gives back its value. */
function ask(page, expression, seconds = 5) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`the page did not answer within ${seconds} seconds`));
    }, seconds * 1000);
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    });
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== 1) return;
      clearTimeout(timer);
      socket.close();
      if (message.error || message.result?.exceptionDetails) reject(new Error('the page could not be asked'));
      else resolve(message.result?.result?.value);
    });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('the page could not be reached'));
    });
  });
}

/** Asks again and again until the answer passes, and gives back that answer; undefined when time runs out. */
async function until(seconds, look, passes = (value) => Boolean(value)) {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    let seen;
    try {
      seen = await look();
    } catch {
      seen = undefined;
    }
    if (seen !== undefined && passes(seen)) return seen;
    if (Date.now() >= deadline) return undefined;
    await sleep(250);
  }
}

const quoted = (text) => JSON.stringify(text);
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

let pages;
try {
  pages = await openPages();
} catch {
  console.log(`Nothing answered on port ${port}.`);
  process.exit(1);
}
const strip = pages.find((page) => page.url.endsWith('/chrome.html'));
const dashboard = pages.find((page) => page.url.endsWith('/dashboard.html'));
if (!strip || !dashboard) stop('The tab strip and the Dashboard are not both open yet.');

// What the two pages are asked.
const PRACTICE_RESULT = `(document.getElementById('practice-result')?.textContent ?? '').trim()`;
const PRACTICE_ROWS = `document.querySelectorAll('#items li.item[data-practice="true"]').length`;
const ALL_ROWS = `document.querySelectorAll('#items li.item').length`;
const COUNT_ON = (id) =>
  `(() => { const badge = document.querySelector('.tab[data-id=' + ${quoted(quoted(id))} + '] .badge'); return badge && !badge.hidden ? (badge.textContent ?? '').trim() : ''; })()`;
const TABS = `Array.from(document.querySelectorAll('#tabs .tab'), (tab) => ({ id: tab.dataset.id ?? '', name: (tab.querySelector('span')?.textContent ?? '').trim() }))`;
const CHOSEN = `document.querySelector('#tabs .tab[aria-selected="true"]')?.dataset.id ?? ''`;
/** The address of the page the hub has on show, as the hub tells its tab strip; empty for its own pages. */
const ADDRESS_ON_SHOW = `window.hub.getState().then((state) => state.address ?? '')`;
const PRESS = (selector) => `(() => { const found = document.querySelector(${quoted(selector)}); if (!found) return false; found.click(); return true; })()`;

const tabs = await ask(strip, TABS);
const home = tabs[0];
if (!home || tabs.length < 2) stop('The tab strip has no tabs to press.');

// 1. The test order.
if (!(await ask(dashboard, PRESS('#run-practice')))) stop('Test order: the Dashboard has no "Run a test order" button.');
const result = await until(60, () => ask(dashboard, PRACTICE_RESULT), (text) => text !== '' && !text.startsWith('Running'));
const passed = /^All (\d+) steps passed/.exec(result ?? '');
if (!passed) stop(`Test order: ${result ?? 'no result within 60 seconds'}`);
console.log(`Test order: all ${passed[1]} steps passed`);

// 2. What it put on the waiting list, and the count on the tab.
const practice = (await until(10, () => ask(dashboard, PRACTICE_ROWS))) ?? 0;
if (practice === 0) stop('Waiting list: the test order put nothing on it.');
const waiting = await ask(dashboard, ALL_ROWS);
const shown = await until(10, () => ask(strip, COUNT_ON(home.id)), (text) => text === String(waiting));
if (shown === undefined) {
  stop(`Waiting list: ${waiting} waiting, but the ${home.name} tab shows "${await ask(strip, COUNT_ON(home.id))}".`);
}
console.log(`Waiting list: ${plural(practice, 'practice item', 'practice items')}, and the ${home.name} tab shows ${shown}`);

// 3. Mark each practice item as opened.
for (let left = practice; left > 0; ) {
  if (!(await ask(dashboard, PRESS('#items li.item[data-practice="true"] button')))) stop('Waiting list: a practice item has no button.');
  const now = await until(10, () => ask(dashboard, PRACTICE_ROWS), (count) => count < left);
  if (now === undefined) stop('Waiting list: a practice item stayed on the list after it was marked as opened.');
  left = now;
}
const others = await ask(dashboard, ALL_ROWS);
const after = await until(10, () => ask(strip, COUNT_ON(home.id)), (text) => text === (others === 0 ? '' : String(others)));
if (after === undefined) stop(`Waiting list: ${others} waiting, but the ${home.name} tab still shows a count of "${await ask(strip, COUNT_ON(home.id))}".`);
console.log(
  `Marked the ${plural(practice, 'practice item', 'practice items')} as opened; ${others === 0 ? 'nothing is left waiting' : `${plural(others, 'other item is', 'other items are')} still waiting`}`,
);

/** What a page is showing right now: its address, whether it has been read in, and its title. */
async function showing(id) {
  const page = (await openPages()).find((candidate) => candidate.id === id);
  if (!page) return { kind: 'gone' };
  if (page.url.startsWith(ERROR_PAGE)) return { kind: 'error' };
  if (page.url.startsWith('https://') || page.url.startsWith('file://')) {
    const ready = await ask(page, 'document.readyState').catch(() => 'loading');
    if (ready === 'loading') return { kind: 'loading' };
    const title = await ask(page, 'document.title').catch(() => '');
    return { kind: 'page', url: page.url, own: page.url.startsWith('file://'), title: String(title ?? '').trim(), complete: ready === 'complete' };
  }
  return { kind: 'blank' };
}

// 4. Every tab in turn. The hub opens every site as it starts and keeps it open out of sight, so a
//    tab's page is found by the address the hub says it has on show, not by being new.
let loaded = 0;
let notLoaded = 0;
/** The page each tab showed, for step 6. */
const shownBy = [];
/** Pages already found for a tab, so that two tabs on the same address (Website and Admin can be) are told apart. */
const claimed = new Set();
for (const tab of tabs.slice(1)) {
  if (tab.id === 'mail') {
    console.log(`${tab.name} tab: not pressed (pressing it starts MailCraft on this computer)`);
    continue;
  }
  await ask(strip, PRESS(`#tabs .tab[data-id=${quoted(tab.id)}]`));
  if (!(await until(5, () => ask(strip, CHOSEN), (id) => id === tab.id))) stop(`${tab.name} tab: pressing it did not choose it.`);
  // A tab whose first page was sent elsewhere has no address at all: it stays blank.
  const made = await until(SECONDS_PER_TAB, async () => {
    const address = await ask(strip, ADDRESS_ON_SHOW);
    if (!address) return undefined;
    const candidates = (await openPages()).filter((page) => page.url === address);
    return candidates.find((page) => !claimed.has(page.id)) ?? candidates[0];
  });
  if (!made) stop(`${tab.name} tab: stayed blank for ${SECONDS_PER_TAB} seconds. Was its first page sent to the normal browser instead?`);
  claimed.add(made.id);

  const deadline = Date.now() + SECONDS_PER_TAB * 1000;
  let last = { kind: 'blank' };
  let triedAgain = false;
  let settled;
  while (Date.now() < deadline) {
    const now = await showing(made.id);
    // Sign-in pages often pass through an address or two on the way, so wait until the page has
    // finished loading and two looks agree on where it is.
    if (now.kind === 'page' && now.complete && last.kind === 'page' && now.url === last.url) {
      settled = now;
      break;
    }
    if (now.kind === 'error' && !triedAgain) {
      triedAgain = true;
      await ask(strip, PRESS('#reload'));
    }
    last = now;
    await sleep(500);
  }
  // A page that is there to be read but still fetching something (a slow picture, say) has loaded.
  if (!settled && last.kind === 'page') settled = last;
  if (settled) {
    loaded += 1;
    if (!settled.own) shownBy.push({ name: tab.name, id: made.id });
    const title = settled.title.length > 60 ? `${settled.title.slice(0, 57)}…` : settled.title;
    console.log(`${tab.name} tab: showing ${settled.own ? "the hub's own page" : new URL(settled.url).host}${title ? ` ("${title}")` : ''}`);
  } else if (last.kind === 'error') {
    notLoaded += 1;
    console.log(`${tab.name} tab: could not be loaded, and trying again did not help`);
  } else if (last.kind === 'blank') {
    stop(`${tab.name} tab: stayed blank for ${SECONDS_PER_TAB} seconds. Was its first page sent to the normal browser instead?`);
  } else {
    stop(`${tab.name} tab: its page was still not ready after ${SECONDS_PER_TAB} seconds.`);
  }
}
if (notLoaded > 0 && loaded === 0) stop('No site could be loaded at all, which points at the app rather than at one site.');
if (notLoaded > 0) {
  console.log(`${plural(notLoaded, 'tab', 'tabs')} could not be loaded. That is usually the site or the internet connection, not the app.`);
}

// 5. Home again.
await ask(strip, PRESS(`#tabs .tab[data-id=${quoted(home.id)}]`));
if (!(await until(5, () => ask(strip, CHOSEN), (id) => id === home.id))) stop(`${home.name} tab: pressing it did not choose it.`);
console.log(`Back on the ${home.name}`);

// 6. How long each page takes to answer what the hub asks before it quits. The hub only asks pages
//    that have been typed or clicked in, and nothing here has been, so this is the only place a
//    page that is slow to answer can be seen. It is timed and reported, never failed: a page's
//    answer is its site's doing. The question is the hub's own, word for word (a test holds it to that).
const UNSAVED_CHANGES_PROBE = `(() => {
  try {
    const event = document.createEvent('BeforeUnloadEvent');
    event.initEvent('beforeunload', false, true);
    window.dispatchEvent(event);
    return event.defaultPrevented || (typeof event.returnValue === 'string' && event.returnValue !== '');
  } catch {
    return false;
  }
})()`;
const SECONDS_TO_ANSWER = 10;
/** How long a page takes over one expression, in milliseconds; undefined when it does not answer in time. */
async function timed(page, expression) {
  const started = Date.now();
  try {
    await ask(page, expression, SECONDS_TO_ANSWER);
    return Date.now() - started;
  } catch {
    return undefined;
  }
}
if (shownBy.length > 0) {
  console.log('Asked each page what the hub asks a used page before quitting (is anything unsaved?):');
  const stillOpen = await openPages();
  for (const { name, id } of shownBy) {
    const page = stillOpen.find((candidate) => candidate.id === id);
    if (!page) {
      console.log(`  ${name}: its page has gone`);
      continue;
    }
    const sum = await timed(page, '1 + 1');
    const answer = sum === undefined ? undefined : await timed(page, UNSAVED_CHANGES_PROBE);
    if (answer !== undefined) console.log(`  ${name}: answered in ${answer} ms`);
    else if (sum !== undefined) console.log(`  ${name}: no answer in ${SECONDS_TO_ANSWER} seconds (a plain sum took ${sum} ms)`);
    else console.log(`  ${name}: no answer in ${SECONDS_TO_ANSWER} seconds, not even to a plain sum`);
  }
}
console.log('The app did everything it was asked to.');
process.exit(0);
