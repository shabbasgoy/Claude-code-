// Looks inside the window of a hub that was started with --remote-debugging-port=<port>, and says
// what is on show: the names on the tab strip, and the programs listed on the Dashboard. Both are
// drawn by the hub's own scripts from what the main program tells them, so seeing them means the
// window is not blank and the pages are talking to the program behind them.
//
//   node scripts/look-at-hub.mjs <port>
//
// Ends with 0 when the tab strip has its tabs and the Dashboard lists every other tab as a program
// to open, and with 1 otherwise. Used by scripts/check-mac-app.sh. Needs Node.js 22 or newer.

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port <= 0) {
  console.error('usage: node scripts/look-at-hub.mjs <port>');
  process.exit(2);
}
if (typeof WebSocket === 'undefined') {
  console.error(`This needs Node.js 22 or newer (this is ${process.version}).`);
  process.exit(2);
}

/** Runs one expression inside a page and gives back its value. */
function ask(page, expression) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('the page did not answer within 5 seconds'));
    }, 5_000);
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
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

const TAB_NAMES = `Array.from(document.querySelectorAll('#tabs .tab'), (tab) => (tab.querySelector('span')?.textContent ?? '').trim())`;
const PROGRAMS = `Array.from(document.querySelectorAll('#cards .card strong'), (name) => (name.textContent ?? '').trim())`;

let pages;
try {
  const answer = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3_000) });
  pages = await answer.json();
} catch {
  console.error(`Nothing answered on port ${port}.`);
  process.exit(1);
}

const pageNamed = (file) => pages.find((page) => typeof page.url === 'string' && page.url.endsWith(`/${file}`));
const strip = pageNamed('chrome.html');
const dashboard = pageNamed('dashboard.html');
let good = true;

let tabs = [];
if (!strip) {
  console.log('Tab strip: not open yet');
  good = false;
} else {
  try {
    tabs = await ask(strip, TAB_NAMES);
    console.log(tabs.length > 0 ? `Tab strip: ${tabs.join(', ')}` : 'Tab strip: no tabs');
    if (tabs.length < 2 || tabs.some((name) => name === '')) good = false;
  } catch (error) {
    console.log(`Tab strip: ${error.message}`);
    good = false;
  }
}

if (!dashboard) {
  console.log('Dashboard: not open yet');
  good = false;
} else {
  try {
    const programs = await ask(dashboard, PROGRAMS);
    console.log(`Dashboard: ${programs.length} programs to open${programs.length > 0 ? ` (${programs.join(', ')})` : ''}`);
    // The Dashboard lists every tab but itself.
    if (programs.length === 0 || programs.length !== tabs.length - 1) good = false;
  } catch (error) {
    console.log(`Dashboard: ${error.message}`);
    good = false;
  }
}

process.exit(good ? 0 : 1);
